import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { sdkApplication } from './sdk-test-helpers.mjs';

const data = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
const frame = { name: '关键帧-00-00-05.png', type: 'image/png', kind: 'image', buffer: data };

test('the current owner can preview a draft frame before confirmation and read the final note afterwards', async (t) => {
  const { app, call, project } = await sdkApplication(t);
  const { store } = app.knowledgeBaseHub.resolve('default');
  const draft = await store.createDraft({ userId: 'admin', kind: 'video', content: '# 分页管理\n\n笔记正文', attachments: [frame] });
  const endpoint = '/api/knowledge/drafts/' + draft.id;
  const image = endpoint + '/images/0';
  const response = await call(image);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-type'), frame.type);
  assert.match(response.headers.get('cache-control'), /no-store/);
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), data);
  assert.equal((await call(image, { method: 'HEAD' })).status, 200);
  assert.equal((await call(endpoint + '/images/1')).status, 404);
  await assert.rejects(fs.access(path.join(project.vaultPath, draft.targetPath)), { code: 'ENOENT' });
  const saved = await call(endpoint + '/save', { method: 'POST', body: JSON.stringify({ content: draft.content }) });
  assert.equal(saved.status, 200);
  assert.equal((await call(image)).status, 404);
  const note = await fs.readFile(path.join(project.vaultPath, draft.targetPath), 'utf8');
  assert.match(note, /!\[\[assets\/分页管理\/关键帧-00-00-05\.png\]\]/);
});

test('draft media follow the same visibility and discard lifecycle as the draft itself', async (t) => {
  const { app, call, base } = await sdkApplication(t);
  const { store } = app.knowledgeBaseHub.resolve('default');
  const create = (userId) => store.createDraft({
    userId, kind: 'scratch', content: '# 草稿附件',
    attachments: [frame, { ...frame, name: 'text.png', buffer: Buffer.from('a text note') }],
  });
  const draft = await create('admin');
  const other = await create('another-owner');
  const root = '/api/knowledge/drafts/';
  const url = root + draft.id + '/images/';
  assert.equal((await fetch(base + url + '0')).status, 401);
  assert.equal((await call(root + other.id + '/images/0')).status, 404);
  assert.equal((await call(url + '1')).status, 404);
  assert.equal((await call(root + draft.id, { method: 'DELETE' })).status, 200);
  assert.equal((await call(url + '0')).status, 404);
});
