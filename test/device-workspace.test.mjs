import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { createGuest, guestModels } from '../src/device-guest.mjs';
import { createDeviceWorkspace } from '../src/device-workspace.mjs';
import { mediaOptions, platformVideo, receiveMedia } from '../src/device-media.mjs';
import { messageResponse, sdkApplication, waitFor } from './sdk-test-helpers.mjs';

const day = '2026-03-01';
async function peer(t, { ai = false, workspace = true } = {}) {
  const requests = [];
  const app = await sdkApplication(t, {
    fetch: async (_url, init) => {
      requests.push(JSON.parse(init.body));
      return messageResponse({ type: 'text', text: '# 阅读记录\n\n读完第三章。' }, 'end_turn');
    },
  });
  const context = app.app.knowledgeBaseHub.resolve('default');
  const status = await app.manager.publicStatus('admin');
  const menu = ai && guestModels(status, { modelScope: 'selected', model: status.models[0].id, effort: 'low' });
  const guest = createGuest({
    context, workspace, ai, status, menu, accessRevision: 7, now: Date.now,
    createTask: (ctx, id, body) => ctx.manager.createTask(id, body),
  });
  t.after(() => guest.close());
  const send = (op, extra = {}) => guest.handle({ op, known: 7, ...extra });
  const completed = () => waitFor(async () => {
    const { work } = await send('poll');
    return work?.state && !['processing', 'uploading'].includes(work.state) ? work : null;
  }, 25_000);
  return { ...app, guest, send, completed, requests, store: context.store };
}

test('workspace commands require a separate current host grant, even if AI is enabled', async t => {
  const { send, requests } = await peer(t, { ai: true, workspace: false });
  for (const op of ['preview', 'templates', 'save', 'upload', 'part', 'finish', 'discard', 'reload', 'frame']) {
    assert.equal((await send(op, { workspace: true, kind: 'diary', date: day, text: '记下来' })).error, 'DENIED');
  }
  assert.equal(requests.length, 0);
});

test('paired diary is append-only, rechecks conflicts, requires a fresh review and rejects replay', async t => {
  const { guest, send, completed, requests, project } = await peer(t);
  const dir = path.join(project.vaultPath, 'daily_doc/日记');
  await fs.mkdir(path.join(dir, '模板'), { recursive: true });
  await fs.writeFile(path.join(dir, '模板/读书.md'), '## 今日阅读\n\n{{content}}');
  const file = path.join(dir, day + '.md');
  const original = '# 早上\r\n第一章\r\n';
  await fs.writeFile(file, original);
  assert.equal((await send('templates', { kind: 'diary', date: day, known: 2 })).error, 'DENIED');
  const { catalog } = await send('templates', { kind: 'diary', date: day });
  assert(catalog.exists);
  assert(catalog.templates.some(row => row.id === 'study'));
  const selected = catalog.templates.find(row => row.name === '读书');
  assert(selected && !JSON.stringify(catalog).includes('daily_doc'));
  const body = { kind: 'diary', date: day, templateId: selected.id, text: '写完第二章。' };
  assert.equal((await send('preview', { ...body, ai: true })).error, 'DENIED');
  assert.equal((await send('preview', { ...body, templateId: '../../foo.md' })).error, 'INPUT');
  assert.equal((await send('preview', body)).work.state, 'processing');
  const work = await completed();
  assert.equal(work.state, 'preview');
  assert.equal(work.draft.template, '读书');
  assert.equal(work.draft.append, true);
  assert(work.draft.prior.startsWith(original));
  assert(!work.draft.content.includes('第一章'));
  assert.equal((await send('poll', { workSeen: work.id })).work, undefined);
  assert.equal((await send('preview', body)).error, 'BUSY');
  const save = { workId: work.id, content: '修改后，读完第二章。', path: 'no.md', draftId: randomUUID() };
  assert.equal((await send('save', save)).error, 'INPUT');
  assert.equal((await send('save', { ...save, confirm: true, known: 6 })).error, 'DENIED');
  assert.equal(await fs.readFile(file, 'utf8'), original);
  await fs.appendFile(file, '中午同步。');
  assert.equal((await send('save', { ...save, confirm: true })).error, 'DRAFT_CONFLICT');
  const reload = (await send('reload', { workId: work.id })).work;
  assert.match(reload.draft.prior, /中午同步/);
  assert.notEqual(reload.id, work.id);
  assert.equal((await send('save', { ...save, confirm: true })).error, 'STALE');
  const next = { ...save, workId: reload.id, confirm: true };
  const receipt = await send('save', next);
  assert.equal(receipt.work.state, 'saved');
  assert.equal(receipt.work.path, 'daily_doc/日记/' + day + '.md');
  assert.equal((await send('save', next)).error, 'STALE');
  assert.equal(await fs.readFile(file, 'utf8'), original + '中午同步。\r\n\r\n修改后，读完第二章。\n');
  await assert.rejects(fs.stat(path.join(project.vaultPath, 'no.md')), { code: 'ENOENT' });
  assert.equal(requests.length, 0);
  guest.close();
  assert.equal((await send('poll')).error, 'CLOSED');
});

test('manual plan keeps completed tasks and notes, and a queued confirmation honors revocation', async t => {
  const { guest, send, completed, project, store } = await peer(t);
  const file = path.join(project.vaultPath, 'daily_doc/计划', day + '.md');
  const original = '# 今天计划\n\n## 任务清单\n- [x] 看完第一章\n\n## 备注\n明天练习。\n';
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, original);
  await send('preview', { kind: 'plan', date: day, text: '回顾笔记\n- 整理参考文献' });
  const { id, draft } = await completed();
  assert.match(draft.content, /- \[x\] 看完第一章\n- \[ \] 回顾笔记\n- \[ \] 整理参考文献[\s\S]+明天练习/);
  let release;
  const paused = store.queueSave(() => new Promise(resolve => { release = resolve; }));
  await waitFor(() => Boolean(release));
  const saving = send('save', { workId: id, content: draft.content, confirm: true });
  guest.close();
  release();
  await paused;
  assert.equal((await saving).error, 'DENIED');
  assert.equal(await fs.readFile(file, 'utf8'), original);
});

test('a paired note uses the authorized model slot, template and effort, and never selects a client path', { timeout: 50_000 }, async t => {
  const { guest, send, completed, requests, manager } = await peer(t, { ai: true });
  const { index, effort } = guest.options();
  const body = { kind: 'scratch', ai: true, templateId: 'reading', text: '读完第三章', model: 'unknown',
    choice: { revision: 7, index, effort } };
  assert.equal((await send('preview', { ...body, choice: { ...body.choice, index: 44 } })).error, 'CHOICE');
  const initial = await send('preview', body);
  assert.equal(initial.work.state, 'processing');
  const { id, draft } = await completed();
  assert.equal(draft.kind, 'scratch');
  assert.equal(draft.template, '读书摘记');
  assert.match(JSON.stringify(requests), /我的理解/);
  assert.equal([...manager.tasks.values()].at(-1).effort.id, effort);
  assert.equal((await send('save', { workId: id, confirm: true, content: draft.content, title: '../x' })).error, 'INPUT');
  assert.equal((await send('discard', { workId: id })).discarded, true);
  assert.equal((await send('poll')).work, undefined);
  assert(![...manager.conversations.values()].some(chat => chat.userId.startsWith('paired:')));
});

test('chunked audio observes order, size, grant and cleanup, and does not call an LLM', async t => {
  const { guest, send, completed, requests, manager } = await peer(t);
  guest.media.audio = { maxBytes: 1_048_576, maxDurationMs: 300_000 };
  const bytes = Buffer.alloc(300_002, 31);
  const metadata = { kind: 'audio', target: 'diary', type: 'audio/webm', bytes: bytes.length };
  const part = (upload, offset, data) => send('part', { upload, offset, data: data.toString('base64') });
  let signal;
  manager.transcribeAudio = async (id, body, abort) => {
    assert.match(id, /^paired:/);
    assert.deepEqual(Buffer.from(body.data, 'base64'), bytes);
    signal = abort;
    return { text: '只回填输入框', secret: 'unused' };
  };
  assert.equal((await send('upload', { ...metadata, bytes: 2_000_000 })).error, 'MEDIA_SIZE');
  assert.equal((await send('upload', { ...metadata, type: 'text/plain' })).error, 'MEDIA_FORMAT');
  const { upload } = await send('upload', metadata);
  const first = bytes.subarray(0, 262144);
  assert.equal((await part(upload, 1, first)).error, 'TRANSFER');
  assert.equal((await part(upload, 0, first)).offset, first.length);
  assert.equal((await part(upload, 0, first)).error, 'TRANSFER');
  assert.equal((await send('finish', { upload })).error, 'TRANSFER');
  await part(upload, first.length, bytes.subarray(first.length));
  await send('finish', { upload });
  const result = await completed();
  assert.equal(result.text, '只回填输入框');
  assert.equal(result.target, 'diary');
  assert(!JSON.stringify(result).includes('unused'));
  assert.equal(requests.length, 0);
  guest.close();
  assert(signal.aborted);
});

test('only platform HTTPS links and exact-size video streams can be processed', async () => {
  assert.equal(platformVideo('https://www.bilibili.com/video/example'), 'https://www.bilibili.com/video/example');
  assert.equal(platformVideo('http://127.0.0.1/local.mp4'), undefined);
  assert.equal(platformVideo('https://invalid.example/v.mp4'), undefined);
  const options = mediaOptions({ videoProcessing: { available: true, maxUploadBytes: 500_000,
    uploadAvailable: true, visionModelIds: ['one'] } }, { rows: [{ model: 'two' }, { model: 'one' }] });
  assert.deepEqual(options.video.models, [1]);
  let removed = false, ended = false;
  const manager = {
    async uploadVideo(id, stream) {
      let bytes = 0;
      try {
        for await (const chunk of stream) bytes += chunk.length;
        return { id: 'host-upload', bytes };
      } finally { ended = true; }
    },
    async deleteVideoUpload(id, upload) { assert.equal(upload, 'host-upload'); removed = true; },
  };
  const controller = new AbortController();
  const transfer = receiveMedia(manager, 'viewer', options, { kind: 'video', name: 'demo.mp4', bytes: 300_000 }, controller.signal);
  for (const offset of [0, 150_000]) {
    await transfer.write({ upload: transfer.id, offset, data: Buffer.alloc(150_000).toString('base64') });
  }
  assert.deepEqual(await transfer.finish(), { uploadId: 'host-upload' });
  controller.abort();
  await delay(1);
  assert(ended && removed);
  ended = false;
  const other = new AbortController();
  const partial = receiveMedia(manager, 'viewer', options, { kind: 'video', name: 'demo.mp4', bytes: 90_000 }, other.signal);
  await partial.write({ upload: partial.id, offset: 0, data: 'AQ==' });
  other.abort();
  await waitFor(() => ended);
});

test('paired video frames remain linked after a rename and can be searched as images', async t => {
  const { store, project } = await peer(t);
  const userId = 'paired:' + randomUUID();
  const buffer = await fs.readFile(new URL('./fixtures/ocr-slide.png', import.meta.url));
  const name = '关键帧-00-00-08.png';
  const created = await store.createDraft({ userId, kind: 'video', content: '# 样片\n\n实验说明',
    attachments: [{ name, kind: 'image', type: 'image/png', buffer }] });
  const manager = { getTask: () => ({ status: 'completed', draftId: created.id }) };
  const desk = createDeviceWorkspace({
    context: { store, manager }, userId,
    createTask: async () => ({ taskId: 'mock-video' }), valid: () => true,
    menu: { rows: [{ model: 'vision' }] }, select: () => ({ index: 0, effort: 'low' }),
    status: { videoProcessing: { available: true, linkAvailable: true,
      visionModelIds: ['vision'], outputs: [{ id: 'notes', label: '详细笔记' }] } },
  });
  t.after(() => desk.close());
  await desk.handle({ op: 'preview', kind: 'video', link: 'https://www.bilibili.com/video/example', videoOutput: 'notes' });
  const { id, draft } = await waitFor(() => desk.view().work?.state === 'preview' ? desk.view().work : null);
  assert.equal(draft.content.trim(), '实验说明');
  assert.deepEqual(draft.images, [{ name, index: 0 }]);
  const act = (op, extra) => desk.handle({ op, workId: id, ...extra });
  assert.equal((await act('frame', { index: 1 })).error, 'INPUT');
  const { frame } = await act('frame', { index: 0 });
  assert.deepEqual(Buffer.from(frame.bytes, 'base64'), buffer);
  const saved = await act('save', { title: '实验记录', content: draft.content, confirm: true });
  assert.equal(saved.work.state, 'saved');
  const file = path.join(project.vaultPath, saved.work.path);
  const content = await fs.readFile(file, 'utf8');
  assert.match(content, /^# 实验记录\n\n实验说明/);
  assert(content.includes('![[assets/实验记录/' + name + ']]'));
  assert.deepEqual(await fs.readFile(path.join(path.dirname(file), 'assets/实验记录', name)), buffer);
  assert.equal((await act('frame', { index: 0 })).error, 'STALE');
  await store.imageText.refresh();
  const matches = await store.keywordSearch('先建立索引');
  assert.equal(matches[0].path, saved.work.path);
  assert.equal(matches[0].passages[0].basis, 'ocr');
  assert.equal((await store.keywordSearch('380'))[0].path, saved.work.path);
});
