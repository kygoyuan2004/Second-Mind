import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { VaultPathPolicy } from '../src/path-policy.mjs';
import { ImageTextIndex, imageEmbeds, mergeImageHits } from '../src/image-text.mjs';
import { needsImageEvidence, findNoteImages, readNoteImages, relatedImages, supplementImages } from '../src/note-image-tool.mjs';
import { candidateContext } from '../src/original/knowledge-agent.mjs';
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

test('a newly pasted image reaches the next search even without filesystem notifications', async t => {
  const { project, call, manager } = await sdkApplication(t, { config: { retrieval: { watch: false } } });
  const index = manager.store.imageText;
  const actual = [];
  index.recognizer = fake(title, actual);
  await index.refresh();
  assert.equal(index.status().total, 0);
  await put(project.vaultPath, image, png);
  await put(project.vaultPath, relative, '# 课堂笔记\n\n![[示意 图.png]]\n');
  const search = async mode => (await (await call('/api/knowledge/search?' + new URLSearchParams({ q: title, mode }))).json()).results;
  assert.deepEqual((await search('hybrid'))[0].lineNumbers, [3]);
  await put(project.vaultPath, relative, '多了一行\n# 课堂笔记\n\n![[示意 图.png]]\n');
  assert.deepEqual((await search('keyword'))[0].lineNumbers, [4]);
  assert.equal(actual.length, 1);
  await put(project.vaultPath, relative, '删除嵌图');
  assert.deepEqual(await search('keyword'), []);
});

test('a manual image clue search catches a new slide without a watcher or preceding text search', async t => {
  const { project, call, manager } = await sdkApplication(t, { config: { retrieval: { watch: false } } });
  const index = manager.store.imageText;
  const calls = [];
  index.recognizer = fake(title, calls);
  await index.refresh();
  assert.equal(index.status().total, 0);
  await put(project.vaultPath, image, png);
  await put(project.vaultPath, relative, '# 课堂\n![[示意 图.png]]\n');
  const look = async extra => (await (await call('/api/knowledge/search?' +
    new URLSearchParams({ mode: 'image-clues', q: '哪里画了棱镜', ...extra }))).json()).results;
  assert.deepEqual((await look())[0]?.passages[0]?.line, 2);
  let scans = 0;
  const previous = index.scan.bind(index);
  index.scan = (...args) => { scans++; return previous(...args); };
  assert.deepEqual((await look({ afterIndex: '1' }))[0]?.passages[0]?.line, 2);
  assert.equal(scans, 0, 'an automatic update should not start another scan');
  await put(project.vaultPath, relative, '# 移动到下面\n\n![[示意 图.png]]\n');
  assert.deepEqual((await look())[0]?.passages[0]?.line, 3);
  assert.equal(calls.length, 1);
});

test('targeted reads return nearby slides even before indexing and never follow a user-supplied image path', async t => {
  const p = await temporaryProject('note-images-');
  const root = p.vaultPath;
  const policy = await new VaultPathPolicy(root, ['私密']).initialize();
  const calls = [];
  const index = new ImageTextIndex({ policy, dataDir: p.dataDir, recognizer: () => ({
    async read(bytes) {
      calls.push(bytes.length);
      return ['', '黄光', '绿光', '蓝光', '紫光'][bytes.at(-1)];
    }, async close() {},
  }) });
  t.after(async () => { await index.close(); await p.cleanup(); });
  await index.initialize();
  const lines = ['# 光栅', '第一组', '![[图 1.png]]', '![[图 2.png]]', '这一组换了角度',
    '![[图 3.png]]', '![[图 4.png]]', '![[图 0.png]]', '![[私密/讲义.png]]',
    '![网页](https://example.test/image.png)', '![[重复.png]]'];
  await put(root, relative, lines.join('\n'));
  for (let i = 0; i < 5; i++) await put(root, '图片/图 ' + i + '.png', Buffer.concat([png, Buffer.from([i])]));
  for (const file of ['甲/重复.png','乙/重复.png','私密/讲义.png']) await put(root, file, png);
  await put(root, '私密/保密.md', lines.join('\n'));
  const ask = args => index.readNoteImages({ path: relative, ...args });
  const first = await ask({ line: 6 });
  assert.equal(first.total, 5);
  assert.equal(first.unresolved, 2);
  assert.equal(first.nextOffset, 3);
  assert.deepEqual(first.items.map(item => item.passage.line), [6, 7, 4]);
  assert.equal(first.items[0].before, '这一组换了角度');
  assert.equal(first.items[0].passage.quote, '蓝光');
  assert.deepEqual(first.items[0].passage.headings, ['光栅']);
  assert.equal(calls.length, 3);
  const next = await ask({ line: 6, offset: 3 });
  assert.equal(next.nextOffset, null);
  assert.equal(next.items.find(i => i.passage.line === 8).passage.basis, 'image');
  assert.equal(calls.length, 5);
  await index.refresh();
  assert.equal(index.status().cached, 5);
  assert.equal((await ask({ query: '紫光', limit: 1 })).items[0].passage.line, 7);
  assert.equal(calls.length, 5);
  for (const path of ['私密/保密.md', '图片/图 1.png', '../课堂.md', '/tmp/非笔记.md', 'https://example.test/doc.md']) {
    await assert.rejects(ask({ path }));
  }
  for (const invalid of [{ line: -1 }, { offset: -1 }, { limit: 5 }, { query: 'a'.repeat(201) }]) await assert.rejects(ask(invalid));
  await index.setEnabled(false);
  await assert.rejects(ask({}));
  await assert.rejects(fs.stat(index.directory), { code: 'ENOENT' });
});

test('disabling image search while an on-demand read is running clears it without recreating the cache', async t => {
  const p = await temporaryProject('image-disable-');
  const policy = await new VaultPathPolicy(p.vaultPath).initialize();
  const start = Promise.withResolvers();
  const index = new ImageTextIndex({ policy, dataDir: p.dataDir, recognizer: () => ({
    async read(_data, signal) {
      start.resolve();
      return new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
    }, async close() {},
  }) });
  t.after(async () => { await index.close(); await p.cleanup(); });
  await index.initialize();
  await put(p.vaultPath, relative, '![[示意 图.png]]');
  await put(p.vaultPath, image, png);
  const aborted = assert.rejects(index.readNoteImages({ path: relative }), { name: 'AbortError' });
  await start.promise;
  await index.setEnabled(false);
  await aborted;
  await assert.rejects(fs.stat(index.directory), { code: 'ENOENT' });
});

test('the agent can inspect adjacent images with no initial text hit, cite their lines and receive no pixels', { timeout: 60_000 }, async t => {
  const toolName = 'mcp__knowledge__ReadNoteImages';
  const requests = [];
  const { call, manager } = await sdkApplication(t, {
    prepareProject: async p => {
      await put(p.vaultPath, relative, '# 课堂练习\n![[示意 图.png]]\n\n![[第二张.png]]');
      await put(p.vaultPath, image, png);
      await put(p.vaultPath, '第二张.png', Buffer.concat([png, Buffer.from([1])]));
    },
    fetch: async (_url, init) => {
      const body = JSON.parse(init.body);
      const data = JSON.stringify(body.messages);
      requests.push({ data, tools: body.tools?.map(tool => tool.name) });
      if (requests.length === 1) return messageResponse({ type: 'tool_use', id: 'slide_read', name: toolName,
        input: { path: relative, line: 2 } }, 'tool_use');
      const ids = [...new Set(data.match(/〔依据：[a-f0-9]{16}〕/gu))];
      return messageResponse({ type: 'text', text: '课件一和二。' + ids.join('') }, 'end_turn');
    },
  });
  const index = manager.store.imageText;
  index.recognizer = () => ({ async read(bytes) { return bytes.length === png.length ? '紫光向左偏折' : '黄光较弱'; }, async close() {} });
  await index.refresh();
  const status = await manager.publicStatus('admin');
  const reply = await call('/api/knowledge/tasks', { method: 'POST', body: JSON.stringify({
    kind: 'qa', prompt: '课堂练习里的两张图讲了什么？', model: status.models[0].id, effort: 'low',
  }) });
  const task = manager.tasks.get((await reply.json()).taskId);
  await waitFor(() => ['completed', 'failed'].includes(task.status));
  assert.equal(task.status, 'completed');
  assert(requests[0].tools.includes(toolName));
  assert.doesNotMatch(requests[0].data, /紫光向左偏折|黄光较弱/);
  assert.match(requests.at(-1).data, /紫光向左偏折/);
  assert.match(requests.at(-1).data, /黄光较弱/);
  assert(requests.every(row => !row.data.includes('iVBORw0KGgo')));
  const citations = [...task.assistantText.matchAll(/〔依据：([a-f0-9]{16})〕/gu)].map(m => task.evidence.get(m[1]));
  assert.deepEqual(citations.filter(c => c?.basis === 'ocr').map(c => c.line), [2, 4]);
});

test('an edit during the first pass is checked within the same search budget, with one OCR per content', async t => {
  const p = await temporaryProject('image-live-');
  const policy = await new VaultPathPolicy(p.vaultPath).initialize();
  const entered = Promise.withResolvers(), finish = Promise.withResolvers();
  const calls = [];
  const index = new ImageTextIndex({ policy, dataDir: p.dataDir, recognizer: () => ({
    async read(bytes) {
      calls.push(bytes.length);
      if (calls.length === 1) {
        entered.resolve();
        await finish.promise;
        return '封面';
      }
      return title;
    }, async close() {},
  }) });
  t.after(async () => { finish.resolve(); await index.close(); await p.cleanup(); });
  await index.initialize();
  await put(p.vaultPath, relative, '![[示意 图.png]]');
  await put(p.vaultPath, image, png);
  void index.refresh();
  await entered.promise;
  await put(p.vaultPath, '后续.png', Buffer.concat([png, Buffer.from([1])]));
  await put(p.vaultPath, relative, '![[示意 图.png]]\n![[后续.png]]');
  index.changed('后续.png', 'rename');
  for (let i = 0; i < 6; i++) index.changed(relative, 'change');
  const search = index.search(title);
  finish.resolve();
  assert.deepEqual((await search)[0].lineNumbers, [2]);
  assert.equal(calls.length, 2);
  assert.equal(index.changes.size, 0);
  assert.equal(index.status().cached, 1);
});

test('targeting requires a unique note or an unambiguous follow-up, never an unrelated attachment', async () => {
  const file = '一年级/Lab—notes.md';
  const image = { path: file, basis: 'image', quote: '![[图.png]]', line: 3, imageHash: 'a', image: '图.png' };
  const calls = [];
  const store = { imageText: { enabled: true, notes: new Map([[file, {}]]),
    async readNoteImages(args) {
      calls.push(args);
      return { items: [{ passage: { ...image, path: args.path } }] };
    } } };
  const conversation = { messages: [{ role: 'assistant', relatedImages: [image] }] };
  const ask = async (prompt, chat, options = {}) => {
    const task = { prompt, kind: 'qa', abortController: new AbortController(), candidates: [], ...options };
    await supplementImages(store, task, chat);
    return task;
  };
  assert.equal((await ask('Lab-notes 的两张配图？')).candidates[0].path, file);
  assert.equal((await ask('Show me the chart in Lab Notes please')).candidates[0].path, file);
  await ask('Lab-notesA 配图');
  await ask('Lab-notes 今天做了什么？');
  await ask('这张图是什么？', conversation, { attachments: [{ kind: 'image' }] });
  await ask('Lab-notes 配图', null, { kind: 'diary' });
  assert.equal(calls.length, 2);
  await ask('那另外一张呢？', conversation);
  assert.equal(calls.at(-1).path, file);
  assert.equal(calls.at(-1).line, 3);
  store.imageText.notes.set('二年级/Lab-notes.md', {});
  assert.equal((await ask('Lab-notes 的配图', conversation)).ambiguousImages, true);
  assert.equal(calls.length, 3);
  const target = await ask('一年级/Lab—notes.md 里的箭头？');
  assert.equal(target.candidates[0].path, file);
  registerEvidence(target, image);
  registerEvidence(target, { ...image });
  assert.deepEqual(relatedImages(store, target, {}), [image]);
  assert.deepEqual(relatedImages(store, target, { x: image }), []);
  const text = { ...image, basis: 'ocr', quote: '实验 · ' + title, imageHash: 'b' };
  const other = await ask('笔记里有“' + title + '”吗');
  registerEvidence(other, text);
  assert.deepEqual(relatedImages(store, other, {}), [text]);
  store.imageText.enabled = false;
  assert.deepEqual(relatedImages(store, other, {}), []);
  assert.equal((await ask('Lab-notes 的配图')).checkedImages, undefined);
});

test('a generic SDK image read is denied before it can reach the model', { timeout: 60_000 }, async t => {
  const requests = [];
  const { call, manager } = await sdkApplication(t, {
    prepareProject: async p => {
      await put(p.vaultPath, image, png);
      await put(p.vaultPath, relative, '![[示意 图.png]]');
    },
    fetch: async (_url, init) => {
      const body = JSON.parse(init.body);
      requests.push(JSON.stringify(body.messages));
      if (requests.length === 1) return messageResponse({ type: 'tool_use', id: 'request_raster',
        name: 'Read', input: { file_path: image } }, 'tool_use');
      return messageResponse({ type: 'text', text: '需要使用笔记图片工具。' }, 'end_turn');
    },
  });
  manager.store.imageText.recognizer = fake();
  const status = await manager.publicStatus('admin');
  const res = await call('/api/knowledge/tasks', { method: 'POST', body: JSON.stringify({
    kind: 'qa', prompt: '课堂笔记写了什么？', model: status.models[0].id, effort: 'low',
  }) });
  const task = manager.tasks.get((await res.json()).taskId);
  await waitFor(() => ['completed', 'failed'].includes(task.status));
  assert.equal(task.status, 'completed');
  assert.equal(requests.length, 2);
  assert.match(requests[1], /图片只能用 ReadNoteImages|原图需要用户主动添加/);
  assert(requests.every(text => !text.includes('iVBORw0KGgo') && !text.includes('"type":"image"')));
});

test('a title-only question checks for a second nearby match during backfill and excludes unrelated slides', async () => {
  const slide = (line, quote) => ({ path: relative, line, quote, basis: 'ocr', imageHash: String(line) });
  const visible = slide(2, title);
  const calls = [];
  const store = { imageText: { enabled: true, status: () => ({ running: true }),
    async readNoteImages(input) {
      calls.push(input);
      return { items: [visible, slide(4, title + '？'), slide(6, '其他主题')].map(passage => ({ passage })) };
    } } };
  const ask = async candidates => {
    const task = { kind: 'qa', prompt: title + '？', candidates, abortController: new AbortController() };
    await supplementImages(store, task);
    return task;
  };
  const hit = { path: relative, passages: [visible] };
  const task = await ask([hit]);
  assert.equal(calls[0].line, 2);
  assert.deepEqual(task.candidates[0].passages.map(p => p.line), [2, 4]);
  await ask([hit, { ...hit, path: '另一篇.md' }]);
  store.imageText.status = () => ({ running: false });
  await ask([hit]);
  assert.equal(calls.length, 1);
});

test('image evidence guidance is scoped to picture questions and actual image matches', () => {
  const store = { imageText: { enabled: true, entries: new Map([['other.png', {}]]) } };
  const task = { kind: 'qa', prompt: '介绍一下光谱', candidates: [] };
  assert.equal(needsImageEvidence(store, task), false);
  assert.equal(needsImageEvidence(store, { ...task, prompt: '帮我找图，光谱是怎样的？' }), true);
  assert.equal(needsImageEvidence(store, { ...task, candidates: [{ passages: [{ basis: 'ocr' }] }] }), true);
  const checked = { ...task, checkedImages: [{ line: 3 }] };
  assert.equal(needsImageEvidence(store, checked), true);
  for (const exception of [{ learningReview: true }, { kind: 'diary' }, { ambiguousImages: true }]) {
    assert.equal(needsImageEvidence(store, { ...checked, ...exception }), false);
  }
  assert.equal(needsImageEvidence({ imageText: { enabled: false } }, checked), false);
});

test('image clues return uncited locations first and require the agent to reopen a matching note', { timeout: 60_000 }, async t => {
  const findTool = 'mcp__knowledge__FindNoteImages';
  const toolName = 'mcp__knowledge__ReadNoteImages';
  const requests = [];
  const { call, manager } = await sdkApplication(t, {
    prepareProject: async p => {
      await put(p.vaultPath, relative, '# 课堂练习\n![[示意 图.png]]\n\n![[第二张.png]]');
      await put(p.vaultPath, image, png);
      await put(p.vaultPath, '第二张.png', Buffer.concat([png, Buffer.from([1])]));
    },
    fetch: async (_url, init) => {
      const body = JSON.parse(init.body);
      const data = JSON.stringify(body.messages);
      requests.push({ data, tools: body.tools?.map(tool => tool.name) });
      if (requests.length === 1) return messageResponse({ type: 'tool_use', id: 'find_slide', name: findTool,
        input: { query: '玻璃折射时光谱的变化', clues: ['紫光', '黄光'] } }, 'tool_use');
      if (requests.length === 2) return messageResponse({ type: 'tool_use', id: 'slide_read', name: toolName,
        input: { path: relative, line: 2 } }, 'tool_use');
      const ids = [...new Set(data.match(/〔依据：[a-f0-9]{16}〕/gu))];
      return messageResponse({ type: 'text', text: '课件一和二。' + ids.join('') }, 'end_turn');
    },
  });
  const index = manager.store.imageText;
  index.recognizer = () => ({ async read(bytes) { return bytes.length === png.length ? '紫光向左偏折' : '黄光较弱'; }, async close() {} });
  await index.refresh();
  const status = await manager.publicStatus('admin');
  const reply = await call('/api/knowledge/tasks', { method: 'POST', body: JSON.stringify({
    kind: 'qa', prompt: '有哪些课件图片说到了玻璃折射时光谱的变化？', model: status.models[0].id, effort: 'low',
  }) });
  const task = manager.tasks.get((await reply.json()).taskId);
  await waitFor(() => ['completed', 'failed'].includes(task.status));
  assert.equal(task.status, 'completed');
  assert(requests[0].tools.includes(toolName));
  assert.doesNotMatch(requests[0].data, /紫光向左偏折|黄光较弱/);
  assert(requests[0].tools.includes(findTool));
  assert.match(requests[0].data, /图中文字用 ReadNoteImages 核对/u);
  assert.doesNotMatch(requests[0].data, /回答前必须用 (?:Read|read_note_lines) 定点读取实际文件|以上是检索候选。先调用 read_note_lines/u);
  assert.match(requests[1].data, /image-clues/);
  assert.match(requests[1].data, /紫光向左偏折/);
  assert.doesNotMatch(requests[1].data, /示意 图\.png|第二张\.png|〔依据：[a-f0-9]{16}〕/u);
  assert.match(requests.at(-1).data, /紫光向左偏折/);
  assert.match(requests.at(-1).data, /黄光较弱/);
  assert(requests.every(row => !row.data.includes('iVBORw0KGgo')));
  const citations = [...task.assistantText.matchAll(/〔依据：([a-f0-9]{16})〕/gu)].map(m => task.evidence.get(m[1]));
  assert.deepEqual(citations.filter(c => c?.basis === 'ocr').map(c => c.line), [2, 4]);
});

test('optional image clues only return verified current locations, dedupe copies and never change exact search', async t => {
  const project = await temporaryProject('image-clues-');
  const { vaultPath: root, dataDir } = project;
  const policy = await new VaultPathPolicy(root, ['私密']).initialize();
  const calls = [];
  const index = new ImageTextIndex({ policy, dataDir, recognizer: fake('折 射率 和棱镜 分光实 验', calls) });
  t.after(async () => { await index.close(); await project.cleanup(); });
  await index.initialize();
  const note = await put(root, relative, '# 课堂记录\n![[插图.png]]\n![[副本.png]]');
  await put(root, '插图.png', png);
  await put(root, '副本.png', png);
  await put(root, '私密/其它.md', '![[插图.png]]');
  await index.refresh();
  const question = '棱镜会产生什么颜色的光带？';
  assert.deepEqual(await index.search(question), []);
  assert.deepEqual(await index.search(question, { fuzzy: true }), []);
  const matches = await index.clues(question);
  assert.equal(matches.length, 1);
  assert.equal(matches[0].path, relative);
  assert.equal(matches[0].passages[0].basis, 'ocr');
  assert(matches[0].matchedTerms.includes('棱镜'));
  assert.equal((await index.clues('光带', { alternatives: ['折射率'] })).length, 1);
  assert.equal(calls.length, 1);
  for (const q of ['不存在的词', '一', '？！', '什么']) assert.deepEqual(await index.clues(q), []);
  await assert.rejects(index.clues('问题', { alternatives: Array(9).fill('候选') }));
  await assert.rejects(index.clues('长'.repeat(201)));
  await assert.rejects(index.clues('查询', { signal: AbortSignal.abort() }), { name: 'AbortError' });
  await fs.writeFile(note, '# 只剩下标题');
  assert.deepEqual(await index.clues(question), []);
  await index.setEnabled(false);
  assert.deepEqual(await index.clues('棱镜'), []);
});

test('image clue search is independent of AI and cannot revive a disabled index', async t => {
  let sent = 0;
  const f = await sdkApplication(t, {
    prepareProject: async p => {
      await put(p.vaultPath, '课件.md', '# 课堂\n![[原图.png]]');
      await put(p.vaultPath, '原图.png', png);
    },
    fetch: async () => { sent++; throw new Error('unexpected network request'); },
  });
  const index = f.manager.store.imageText;
  index.recognizer = fake();
  await index.refresh();
  const look = q => f.call('/api/knowledge/search?' + new URLSearchParams({ q, mode: 'image-clues' }));
  const result = await (await look('能否找一下棱镜示意图？')).json();
  assert.equal(result.route, 'image-clues');
  assert.equal(result.results[0].passages[0].line, 2);
  assert.equal(result.diagnostics.embeddingUsed, false);
  for (const arg of ['', 'a'.repeat(201)]) assert.equal((await look(arg)).status, 400);
  await index.setEnabled(false);
  assert.equal((await look('棱镜')).status, 409);
  assert.equal(sent, 0);
});

test('a coalesced paste only opens the changed note and attachment, and duplicate names invalidate old shortcuts', async t => {
  const project = await temporaryProject('incremental-images-');
  const { vaultPath: root, dataDir } = project;
  const policy = await new VaultPathPolicy(root, ['私密']).initialize();
  const calls = [], opened = [];
  const existing = policy.existingFile.bind(policy), walk = policy.walk.bind(policy);
  let walks = 0;
  policy.existingFile = async (name, opts) => { opened.push(name); return existing(name, opts); };
  policy.walk = async function* (sub) { if (!sub) walks++; yield* walk(sub); };
  const index = new ImageTextIndex({ policy, dataDir, recognizer: fake('光学课件', calls) });
  t.after(async () => { await index.close(); await project.cleanup(); });
  await index.initialize();
  await put(root, '已读/原先.md', '![[笔记配图.png]]');
  await put(root, '图片/笔记配图.png', png);
  await put(root, '普通.md', '# 历史记录');
  await index.refresh();
  assert.equal(walks, 1);
  opened.length = 0;
  await put(root, image, Buffer.concat([png, Buffer.of(2)]));
  await put(root, relative, '# 新的课件\n![[示意 图.png]]');
  for (let i = 0; i < 5; i++) {
    index.changed(image, 'rename');
    index.changed(relative, 'change');
  }
  await index.refresh({ observed: true });
  assert.equal(walks, 1);
  assert.deepEqual(new Set(opened), new Set([relative, image]));
  assert.equal(calls.length, 2);
  assert.equal((await index.search('光学')).length, 2);
  await put(root, '其他/示意 图.png', png);
  index.changed('其他/示意 图.png', 'rename');
  await index.refresh({ observed: true });
  assert.equal(index.status().unresolved, 1);
  assert.deepEqual((await index.search('光学')).map(row => row.path), ['已读/原先.md']);
  await fs.unlink(path.join(root, '其他/示意 图.png'));
  index.changed('其他/示意 图.png', 'rename');
  await index.refresh({ observed: true });
  assert.equal(index.status().unresolved, 0);
  assert.equal((await index.search('光学')).length, 2);
  assert.equal(walks, 2);
  // Notification missing for an attachment created in a new directory.
  await put(root, '新文件夹/课后.png', png);
  await put(root, relative, '![[课后.png]]');
  index.changed(relative, 'change');
  await index.refresh({ observed: true });
  assert.equal(walks, 3);
  assert.equal(index.entries.has('新文件夹/课后.png'), true);
  assert.equal(index.entries.has(image), false);
  assert.equal(index.status().unresolved, 0);
  assert.equal(calls.length, 3);
});

test('alternate phrasing requires two independent clues and a fresh read before automatic inclusion', async t => {
  const project = await temporaryProject('image-phrase-');
  const { vaultPath: root, dataDir } = project;
  const policy = await new VaultPathPolicy(root, []).initialize();
  const index = new ImageTextIndex({ policy, dataDir, recognizer: fake('棱镜演示 光线偏折 课堂实验') });
  t.after(async () => { await index.close(); await project.cleanup(); });
  await index.initialize();
  await put(root, image, png);
  await put(root, relative, '# 演示\n![[示意 图.png]]');
  await index.refresh();
  const ask = async (prompt, values) => {
    const task = { kind: 'qa', candidates: [], prompt, abortController: new AbortController(), ...values };
    await supplementImages({ imageText: index }, task);
    return task;
  };
  const query = '课堂上那次用棱镜研究彩色光带的活动讲了啥？';
  assert.deepEqual(await index.search(query, { fuzzy: true }), []);
  const matched = await ask(query);
  assert.equal(matched.partialImageMatch, true);
  assert.equal(matched.checkedImages[0].line, 2);
  assert.equal(matched.checkedImages[0].basis, 'ocr');
  assert.equal((await ask('棱镜的售价是多少？')).checkedImages, undefined);
  assert.equal((await ask('光线偏离的采购单')).checkedImages, undefined);
  for (const override of [{ kind: 'diary' }, { learningReview: true }, { retrieval: { exhaustive: true } },
    { attachments: [{ kind: 'image' }] }]) assert.equal((await ask(query, override)).checkedImages, undefined);
  const original = index.readNoteImages.bind(index);
  index.readNoteImages = async (args, signal) => {
    await put(root, relative, '# 只有标题');
    return original(args, signal);
  };
  assert.equal((await ask(query)).checkedImages, undefined);
});

test('explicit multi-character clues survive tokenization while nested words cannot raise a weak hint', async t => {
  const p = await temporaryProject('image-terms-');
  const policy = await new VaultPathPolicy(p.vaultPath, []).initialize();
  const index = new ImageTextIndex({ policy, dataDir: p.dataDir, recognizer: fake('实验课件 量子传感器和相角对比') });
  t.after(async () => { await index.close(); await p.cleanup(); });
  await index.initialize();
  await put(p.vaultPath, relative, '# 实验\n![[示意 图.png]]');
  await put(p.vaultPath, image, png);
  await index.refresh();
  const store = { imageText: index };
  const inspect = async clues => {
    const task = { kind: 'qa', prompt: '课堂讨论的图片在哪里？', abortController: new AbortController() };
    const result = await findNoteImages(store, task, { query: '测量示意', clues });
    assert.equal(task.evidence, undefined);
    await readNoteImages(store, task, { path: relative, line: 2 });
    return { terms: result.items[0].terms, related: relatedImages(store, task, {}) };
  };
  const hit = await inspect(['量子', '相角']);
  assert(hit.terms.includes('相角'));
  assert.equal(hit.related[0]?.agentReviewed, true);
  assert.deepEqual((await inspect(['传感器', '传感'])).related, []);
  assert.deepEqual((await inspect(['传感器', '感器', '采购'])).related, []);
  assert.deepEqual((await inspect(['相角', '相角'])).related, []);
});

test('instructions to check a note cannot promote a generic search tutorial to answer evidence', async t => {
  const project = await temporaryProject('image-instructions-');
  const { vaultPath: root, dataDir } = project;
  const policy = await new VaultPathPolicy(root, []).initialize();
  const index = new ImageTextIndex({ policy, dataDir,
    recognizer: fake('课堂问题 笔记的查找方法，核对笔记示例。按关键词查找这几张图片。') });
  t.after(async () => { await index.close(); await project.cleanup(); });
  await index.initialize();
  await put(root, image, png);
  await put(root, relative, '# 示例\n![[示意 图.png]]');
  await index.refresh();
  const store = { imageText: index };
  for (const prompt of ['想知道门票价格，帮忙核对笔记', '笔记中的问题是地铁线路如何设计？',
    '找物理课的波长，试几个关键词查图片文字']) {
    const task = { kind: 'qa', candidates: [], prompt, abortController: new AbortController() };
    await supplementImages(store, task);
    assert.equal(task.checkedImages, undefined);
    assert.equal(task.evidence, undefined);
  }
  // Keep literal searches and explicit requests available for the same words.
  assert.equal((await index.search('核对笔记')).length, 1);
  const task = { kind: 'qa', prompt: '我想找一张讲义图', abortController: new AbortController() };
  const args = { query: '课堂', clues: ['问题', '核对笔记'] };
  assert.equal((await findNoteImages(store, task, args)).items.length, 1);
  assert.equal(task.evidence, undefined);
  assert.deepEqual(relatedImages(store, task, {}), []);
  await readNoteImages(store, task, { path: relative, line: 2 });
  const uncited = relatedImages(store, task, {});
  assert.equal(uncited.length, 1);
  assert.equal(uncited[0].agentReviewed, true);
  assert.equal(uncited[0].line, 2);
  assert.deepEqual(relatedImages(store, task, Object.fromEntries(task.evidence)), []);
  // A lone shared word should not add a suggested image to the answer.
  const weak = { kind: 'qa', prompt: '课堂成绩单在哪里？', abortController: new AbortController() };
  const candidate = await findNoteImages(store, weak, { query: weak.prompt, clues: ['课堂', '成绩单'] });
  assert.equal(candidate.items.length, 1);
  assert.match(candidate.note, /孤立词语/);
  await readNoteImages(store, weak, { path: relative, line: 2 });
  assert.deepEqual(relatedImages(store, weak, {}), []);
  // A changed file at the same location must not inherit the earlier hint.
  const other = { kind: 'qa', prompt: task.prompt, abortController: new AbortController() };
  await findNoteImages(store, other, args);
  await put(root, image, Buffer.concat([png, Buffer.of(4)]));
  await readNoteImages(store, other, { path: relative, line: 2 });
  assert.deepEqual(relatedImages(store, other, {}), []);
  for (const options of [{ kind: 'diary' }, { learningReview: true }, { ambiguousImages: true }]) {
    await assert.rejects(findNoteImages(store, { ...task, ...options }, args));
  }
  task.abortController.abort();
  await assert.rejects(findNoteImages(store, task, args), { name: 'AbortError' });
  await index.setEnabled(false);
  await assert.rejects(findNoteImages(store, { kind: 'qa' }, args));
});

test('a long candidate cannot hide adjacent slides or register material outside the prompt', () => {
  const task = {};
  const slide = line => ({ path: relative, line, headings: [], basis: 'ocr',
    quote: '幻灯片' + line, image, imageHash: String(line).padStart(64, '0') });
  const giant = { ...slide(4), headings: ['过长标题'.repeat(7000)] };
  const prompt = candidateContext([
    { path: relative, passages: [slide(2), giant, slide(6)] },
    { path: '过长笔记.md', snippet: '过长摘要'.repeat(7000), passages: [{ ...slide(8), path: '过长笔记.md' }] },
    { path: '后续笔记.md', passages: [{ ...slide(10), path: '后续笔记.md' }] },
  ], task);
  assert(prompt.length <= 24_000);
  assert.match(prompt, /幻灯片2/u);
  assert.match(prompt, /幻灯片6/u);
  assert.match(prompt, /幻灯片10/u);
  assert.doesNotMatch(prompt, /过长标题|过长摘要|幻灯片4/u);
  const ids = [...prompt.matchAll(/〔依据：([a-f0-9]{16})〕/gu)].map(m => m[1]);
  assert.deepEqual([...task.evidence.keys()], ids);
  assert.deepEqual([...task.evidence.values()].map(p => p.line), [2, 6, 8, 10]);
});
