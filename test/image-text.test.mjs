import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { VaultPathPolicy } from '../src/path-policy.mjs';
import { ImageTextIndex, imageEmbeds, mergeImageHits } from '../src/image-text.mjs';
import { registerEvidence } from '../src/original/knowledge-evidence.mjs';
import { temporaryProject } from './helpers.mjs';
import { messageResponse, sdkApplication, waitFor } from './sdk-test-helpers.mjs';

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
const title = '光在棱镜中为什么会分散';
const relative = '课程/讲义.md';
const image = '课程/assets/讲义/示意 图.png';
async function put(root, name, data) {
  const file = path.join(root, name);
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, data);
  return file;
}
function fake(text = title, calls = []) {
  return () => ({
    async read(bytes) { calls.push(bytes.length); return text; },
    async close() {},
  });
}

test('only local inline references are candidates, with correct 1-based line numbers', () => {
  const source = [
    '# 笔记', '![[导图.png|300]]', '![补充](<附件/示意 图.jpg>)', '![绘图](fig%201.webp "说明")',
    '![外部](https://example.test/a.png)', '![[资料.pdf]]', '![外部](//example.test/a.gif)',
    '\x60![[inline.png]]\x60', '\x60\x60\x60md', '![[code.png]]', '\x60\x60\x60',
    '<!-- ![[comment.png]] -->', '\\![[escaped.png]]', '![图](只读/图(1).png)', '普通文字 [[导图.png]]',
  ].join('\r\n');
  assert.deepEqual(imageEmbeds(source).map(item => [item.line, item.ref]), [
    [2, '导图.png'], [3, '附件/示意 图.jpg'], [4, 'fig 1.webp'], [14, '只读/图(1).png'],
  ]);
});

test('a cache is vault-local, covers repeated images, and cannot resurrect hidden, stale or ambiguous links', async t => {
  const project = await temporaryProject('image-text-');
  const { vaultPath: root, dataDir } = project;
  const policy = await new VaultPathPolicy(root, ['私密']).initialize();
  const calls = [];
  const index = new ImageTextIndex({ policy, dataDir, recognizer: fake('光 在 棱 镜 中 为 什 么 会 分 散？', calls) });
  t.after(async () => { await index.close(); await project.cleanup(); });
  await index.initialize();
  const note = await put(root, relative, '# 物理\n\n![[示意 图.png|600]]\n\n![图](assets/讲义/示意%20图.png)\n![[重复.png]]\n![[私密/s.png]]\n');
  const file = await put(root, image, png);
  for (const name of ['甲/重复.png', '乙/重复.png', '私密/s.png', '.hidden/private.jpg']) await put(root, name, png);
  await put(root, '私密/hidden.md', '![[示意 图.png]]');
  await index.refresh();
  assert.deepEqual(calls, [png.length]);
  assert.equal(index.status().unresolved, 2);
  assert.equal(index.status().recognized, 1);
  const hits = await index.search(title);
  assert.equal(hits.length, 1);
  assert.equal(hits[0].path, relative);
  assert.deepEqual(hits[0].lineNumbers, [3, 5]);
  assert.equal(hits[0].passages[0].basis, 'ocr');
  const external = await index.search('我学过“' + title + '”吗？', { fuzzy: true });
  assert.equal(external.length, 1);
  const quote = hits[0].passages[0];
  const src = { note: relative, image, hash: quote.imageHash, line: 3 };
  assert.deepEqual((await index.source(src)).bytes, png);
  assert.equal(await index.source({ ...src, line: 2 }), null);
  assert.equal(await index.source({ ...src, image: '甲/重复.png' }), null);
  assert.equal(await index.source({ ...src, image: '../private.png' }), null);
  const retry = new ImageTextIndex({ policy, dataDir, recognizer: fake('应命中缓存', calls) });
  try {
    await retry.initialize();
    await retry.refresh();
    assert.equal(retry.status().cached, 1);
    assert.equal((await retry.search(title)).length, 1);
    assert.deepEqual(calls, [png.length]);
  } finally { await retry.close(); }
  await fs.writeFile(file, Buffer.from('changed'));
  assert.deepEqual(await index.search(title), []);
  await index.refresh();
  assert.equal(index.status().failed, 1);
  assert.equal(await index.source(src), null);
  await fs.writeFile(file, png);
  await index.refresh();
  await fs.writeFile(note, '# 已删除引用');
  assert.deepEqual(await index.search(title), []);
  assert.equal(await index.source(src), null);
  await index.refresh();
  assert.equal(index.status().total, 0);
  assert.deepEqual(await fs.readdir(index.directory), []);
});

test('linked images cannot displace the original note or masquerade as verified Markdown text', () => {
  const text = { path: 'a.md', line: 2, quote: title, headings: [] };
  const same = { ...text, basis: 'ocr', image: 'a.png', imageHash: 'one' };
  const another = { ...same, image: 'b.png' };
  const task = {};
  const ids = [text, same, another].map(item => registerEvidence(task, item));
  assert.equal(new Set(ids).size, 3);
  const merged = mergeImageHits([{ path: text.path, passages: [text] }, { path: 'b.md' }],
    [{ path: text.path, passages: [same], lineNumbers: [2], score: 150 }]);
  assert.equal(merged.length, 2);
  assert.deepEqual(merged[0].passages, [same, text]);
});

test('image text reaches search and both the model prompt and citation, but never sends the image', { timeout: 60_000 }, async t => {
  let marker;
  const { call, manager, project } = await sdkApplication(t, {
    prepareProject: async p => {
      await put(p.vaultPath, relative, '# 物理\n![[示意 图.png]]');
      await put(p.vaultPath, image, png);
    },
    fetch: async (_url, init) => {
      const body = JSON.stringify(JSON.parse(init.body).messages);
      assert(!body.includes(png.toString('base64')));
      const row = body.match(/〔依据：[a-f0-9]{16}〕[^〕]{0,90}图片文字[^〕]{0,90}光在棱镜中为什么会分散/);
      marker = row?.[0].split('〕')[0];
      return messageResponse({ type: 'text', text: '这张图片里有记录。' + marker + '〕' }, 'end_turn');
    },
  });
  const ocr = manager.store.imageText;
  ocr.recognizer = fake();
  await ocr.refresh();
  for (const mode of ['hybrid', 'keyword']) {
    const result = await (await call('/api/knowledge/search?' + new URLSearchParams({ q: title, mode }))).json();
    assert.equal(result.results[0].path, relative);
    assert.match(result.results[0].snippet, /图片文字/);
    assert.equal(result.results[0].passages[0].basis, 'ocr');
  }
  const source = '/api/knowledge/image-source?' + new URLSearchParams({ note: relative, image, line: '2',
    hash: createHash('sha256').update(png).digest('hex') });
  const response = await call(source);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), png);
  const status = await manager.publicStatus('admin');
  const result = await call('/api/knowledge/tasks', { method: 'POST', body: JSON.stringify({
    prompt: '笔记里有“' + title + '”吗', kind: 'qa', model: status.models[0].id, effort: 'low',
  }) });
  const { taskId } = await result.json();
  const task = manager.tasks.get(taskId);
  await waitFor(() => ['completed', 'failed'].includes(task.status));
  assert.equal(task.status, 'completed');
  assert(marker);
  assert.equal(task.evidence.get(marker.split('：')[1]).image, image);
  const off = await call('/api/knowledge/image-text', { method: 'POST', body: JSON.stringify({ action: 'disable' }) });
  assert.equal((await off.json()).enabled, false);
  assert.deepEqual(await ocr.search(title), []);
  assert.equal((await call(source)).status, 409);
  await assert.rejects(fs.stat(ocr.directory), { code: 'ENOENT' });
  assert.equal(await fs.readFile(path.join(project.vaultPath, relative), 'utf8'), '# 物理\n![[示意 图.png]]');
});

test('unique partial wiki paths and headings resolve once per note, with exact matches ahead of related slides', async t => {
  const project = await temporaryProject('slides-');
  const { vaultPath: root, dataDir } = project;
  const policy = await new VaultPathPolicy(root, []).initialize();
  const index = new ImageTextIndex({ policy, dataDir, recognizer: () => ({
    async read(bytes) { return bytes.length === png.length ? '光在棱镜中有时会分散' : title; },
    async close() {},
  }) });
  t.after(async () => { await index.close(); await project.cleanup(); });
  await index.initialize();
  await put(root, relative, '# 讲座\n## 第一部分\n![[讲义/示意 图.png]]\n## 第二部分\n![[另一页.png]]\n![[不唯一/插图.png]]');
  await put(root, image, png);
  await put(root, '附件/另一页.png', Buffer.concat([png, Buffer.from('two')]));
  for (const name of ['一/不唯一/插图.png', '二/不唯一/插图.png', '其他/示意 图.png']) await put(root, name, png);
  await index.refresh();
  assert.equal(index.status().unresolved, 1);
  const [note] = await index.search(title, { fuzzy: true });
  assert.equal(note.startLine, 5);
  assert.deepEqual(note.passages.map(p => [p.line, p.headings]), [
    [5, ['讲座', '第二部分']], [3, ['讲座', '第一部分']],
  ]);
  const keyword = await index.search(title);
  assert.deepEqual(keyword[0].lineNumbers, [5]);
  const fuzzy = { ...note, score: 70 };
  const main = [{ path: relative, snippet: '摘要', passages: [{ basis: 'read' }] }, { path: 'b.md' }];
  const merged = mergeImageHits(main, [fuzzy]);
  assert.equal(merged[0].snippet, '摘要');
  assert.equal(merged[0].passages[0].basis, 'read');
  assert.equal(merged[0].passages[1].basis, 'ocr');
});
