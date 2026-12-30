import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import nacl from 'tweetnacl';
import { createDeviceLink, deviceAddresses } from '../src/device-link.mjs';
import { createGuest } from '../src/device-guest.mjs';
import { deviceUrl } from '../desktop/security.mjs';
import { registerEvidence } from '../src/original/knowledge-evidence.mjs';

const loopback = '127.0.0.1';
const interfaces = {
  en0: [{ address: '192.168.10.12' }, { address: 'fe80::1' }],
  tailscale0: [{ address: '100.64.5.8' }],
  docker0: [{ address: '172.17.0.1' }],
  'br-test': [{ address: '172.18.0.1' }],
  wan: [{ address: '203.0.113.12' }],
  lo: [{ address: loopback, internal: true }],
};
const hostError = (status, message) => Object.assign(new Error(message), { status });
const encoded = value => Buffer.from(value).toString('base64url');
const decoded = value => Buffer.from(value, 'base64url');
const clockStart = 1_700_000_000_000;

function fixture(t) {
  let time = clockStart;
  const invocations = [];
  const manager = {
    conversations: new Map(), tasks: new Map(),
    getTask(userId, id) {
      const task = this.tasks.get(id);
      assert.equal(task.userId, userId);
      return task;
    },
    cancel(userId, id) {
      const task = this.getTask(userId, id);
      if (task.status === 'running') task.status = 'cancelled';
    },
  };
  const store = {
    async keywordSearch(query, options) {
      assert.deepEqual(options, { limit: 8, taskMode: 'normal' });
      return [{ path: '延迟.md', snippet: query, internal: 'host only', content: 'entire document' }];
    },
  };
  const ctx = { knowledgeBaseId: 'shared', knowledgeBaseRevision: 1, name: '学习笔记', manager, store };
  const createTask = async (context, userId, body) => {
    assert.equal(context, ctx);
    invocations.push({ userId, body });
    const taskId = 'task-' + invocations.length;
    const conversationId = body.conversationId || 'chat-' + invocations.length;
    const task = { userId, status: 'running', assistantText: '' };
    const cite = registerEvidence(task, { path: '延迟.md', line: 5, quote: '预填充阶段', hidden: 'private' });
    task.assistantText = '这是答案' + cite;
    manager.tasks.set(taskId, task);
    manager.conversations.set(conversationId, { userId });
    return { taskId, conversationId };
  };
  const link = createDeviceLink({
    desktop: true, network: { interfaces }, resolve(id) { assert.equal(id, 'shared'); return ctx; },
    createTask, error: hostError, now: () => time,
  });
  t.after(() => link.close());
  const control = (action, info = {}) => link.manage({ action, ...info }, 'shared', 'http://127.0.0.1:8080');
  const offer = () => control('start', { address: loopback });
  return { link, ctx, control, offer, invocations, manager, createTask, advance(ms) { time += ms; } };
}

async function client(offer) {
  const origin = new URL(offer.url).origin;
  const host = decoded((await (await fetch(origin + '/link/info')).json()).key);
  const pair = nacl.box.keyPair();
  let seq = 0;
  return async (op, payload = {}, large) => {
    const nonce = nacl.randomBytes(nacl.box.nonceLength);
    const plain = Buffer.from(JSON.stringify({ ...payload, dir: 'request', seq: ++seq, op }));
    const response = await fetch(origin + '/link/channel', {
      method: 'POST', headers: { origin, 'x-second-link': '1', 'content-type': 'application/json',
        ...(large ? { 'x-second-payload': large } : {}) },
      body: JSON.stringify({ key: encoded(pair.publicKey), nonce: encoded(nonce),
        box: encoded(nacl.box(plain, nonce, host, pair.secretKey)) }),
    });
    assert.equal(response.status, 200);
    const data = await response.json();
    const result = JSON.parse(Buffer.from(nacl.box.open(decoded(data.box), decoded(data.nonce), host, pair.secretKey)));
    assert.equal(result.seq, seq);
    assert.equal(result.dir, 'reply');
    return result;
  };
}

test('network choices prefer a real LAN and omit virtual bridges, public addresses and wildcards', () => {
  const options = deviceAddresses({ desktop: true, interfaces });
  assert.deepEqual(options.map(item => item.id), ['192.168.10.12', '100.64.5.8', loopback]);
  assert.equal(options[1].name, 'Tailscale');
  const docker = { desktop: false, container: true, interfaces };
  assert.deepEqual(deviceAddresses({ ...docker, origin: 'http://localhost:8788' }), []);
  assert.equal(deviceAddresses({ ...docker, origin: 'http://100.64.5.8:8788' })[0].id, 'same');
  assert.equal(deviceAddresses({ ...docker, origin: 'https://mind.example.test' })[0].secure, true);
  assert.deepEqual(deviceAddresses({ ...docker, origin: 'http://mind.example.test' }), []);
});

test('desktop accepts plain private IP, explicit port or a full temporary address without saving it', async () => {
  assert.equal(await deviceUrl('192.168.0.2'), 'http://192.168.0.2:8790/link/');
  assert.equal(await deviceUrl('100.110.20.1:8788'), 'http://100.110.20.1:8788/link/');
  assert.equal(await deviceUrl('http://10.0.0.2:23312/'), 'http://10.0.0.2:23312/link/');
  assert.equal(await deviceUrl('https://mind.example.test/link/'), 'https://mind.example.test/link/');
  await assert.rejects(deviceUrl('203.0.113.10'));
  await assert.rejects(deviceUrl('192.168.0.2:8888/admin-config.html'));
  await assert.rejects(deviceUrl('https://example.test/link/?invite=1'));
});

test('a dedicated link binds only after opt-in, uses a free fallback port and provides only the reader', async t => {
  const held = http.createServer();
  await new Promise((resolve, reject) => {
    held.once('error', e => e.code === 'EADDRINUSE' ? resolve() : reject(e));
    held.listen(8790, loopback, resolve);
  });
  t.after(() => held.close());
  const { offer, control } = fixture(t);
  assert.equal((await control('status')).phase, 'off');
  await assert.rejects(control('start', { address: '0.0.0.0' }), { status: 400 });
  const invite = await offer();
  assert.notEqual(new URL(invite.url).port, '8790');
  assert.match(invite.code, /^\d{6}$/);
  assert.match(invite.qr, /^data:image\/gif;base64,/);
  assert.equal(invite.seconds, 300);
  const page = await fetch(invite.url);
  assert.match(await page.text(), /连接到你的知识库/u);
  assert.equal(page.headers.get('cache-control'), 'no-store');
  assert.equal(page.headers.has('set-cookie'), false);
  assert.equal((await fetch(invite.url + 'api/session')).status, 404);
  assert.equal((await fetch(invite.url + 'admin-config.html')).status, 404);
  await assert.rejects(offer(), { status: 409 });
  assert.equal((await control('stop', { id: invite.id })).phase, 'off');
});

test('one invitation, explicit approval, no data before approval, and read-only filtering', async t => {
  const { control, offer, invocations } = fixture(t);
  const invitation = await offer();
  const send = await client(invitation);
  const pending = await send('join', { code: invitation.code, device: '手机' });
  assert.equal(pending.phase, 'pending');
  assert.equal(pending.name, undefined);
  const status = await control('status');
  assert.equal(status.check, pending.check);
  assert.equal(status.code, undefined);
  assert.equal(status.qr, undefined);
  const waiting = await send('search', { text: '未确认' });
  assert.equal(waiting.results, undefined);
  await assert.rejects(control('approve', { id: status.id }), { status: 409 });
  await control('approve', { id: status.id, request: status.request });
  const result = await send('search', { text: '预填充' });
  assert.equal(result.name, '学习笔记');
  assert.deepEqual(result.results, [{ path: '延迟.md', snippet: '预填充' }]);
  assert.equal((await send('ask', { text: '提问' })).error, 'DENIED');
  assert.equal(invocations.length, 0);
  assert.equal((await send('leave')).phase, 'off');
  assert.equal((await control('status')).phase, 'off');
});

test('unused and pending invitations expire and rejected devices cannot rejoin', async t => {
  const { control, offer, advance } = fixture(t);
  const first = await offer();
  advance(300000);
  assert.equal((await control('status')).phase, 'off');
  const second = await offer();
  assert.notEqual(first.id, second.id);
  await assert.rejects(control('stop', { id: first.id }), { status: 409 });
  const send = await client(second);
  await send('join', { code: second.code });
  const pending = await control('status');
  assert.equal((await control('deny', { id: second.id, request: pending.request })).phase, 'off');
  const third = await offer();
  const peer = await client(third);
  await peer('join', { code: third.code });
  advance(90000);
  assert.equal((await control('status')).phase, 'off');
});

test('approved devices survive long idle and active periods until a participant ends sharing', async t => {
  const { control, offer, advance } = fixture(t);
  const invite = await offer();
  assert.equal(invite.seconds, 300);
  const session = await client(invite);
  await session('join', { code: invite.code });
  const { request, seconds } = await control('status');
  assert.equal(seconds, 90);
  const active = await control('approve', { id: invite.id, request });
  assert.equal(active.phase, 'active');
  assert.equal('seconds' in active, false);
  for (const minutes of [30, 480, 24 * 60, 7 * 24 * 60]) {
    advance(minutes * 60_000);
    const info = await control('status');
    assert.equal(info.phase, 'active');
    assert.equal('seconds' in info, false);
    assert.equal((await session('poll')).phase, 'active');
    assert.equal((await session('search', { text: '检索' })).results[0].snippet, '检索');
  }
  const grant = await control('access', { id: invite.id, accessRevision: active.accessRevision, ai: true, model: 'host' });
  assert.equal('seconds' in grant, false);
  advance(30 * 24 * 60 * 60_000);
  assert.equal((await session('ask', { text: '一个月后' })).answer.state, 'working');
  assert.equal((await control('stop', { id: invite.id })).phase, 'off');
  assert.equal((await control('status')).phase, 'off');
});

test('authorized follow-ups are scoped, citations have readable text and revocation cancels generation', async t => {
  const { control, offer, invocations, manager } = fixture(t);
  const invite = await offer();
  const send = await client(invite);
  await send('join', { code: invite.code });
  const { request } = await control('status');
  await control('approve', { id: invite.id, request, ai: true, model: 'chosen-by-host', effort: 'low' });
  const a = await send('ask', { text: '首字延迟', model: 'other', webSearch: true, conversationId: 'outside' });
  assert.equal(a.answer.state, 'working');
  assert.equal(a.answer.text, '这是答案〔1〕');
  assert.deepEqual(a.answer.sources, [{ path: '延迟.md', line: 5, quote: '预填充阶段' }]);
  assert.equal('remaining' in a, false);
  const action = invocations[0];
  assert.match(action.userId, /^paired:/);
  assert.deepEqual(action.body, { kind: 'qa', taskMode: 'normal', prompt: '首字延迟', webSearch: false,
    model: 'chosen-by-host', modelCatalogRevision: undefined, effort: 'low', conversationId: undefined });
  assert.equal((await send('ask', { text: '再来一条' })).error, 'BUSY');
  manager.tasks.get('task-1').status = 'completed';
  assert.equal((await send('poll')).answer.state, 'completed');
  assert.equal((await send('poll', { seen: 1 })).answer, undefined);
  await send('ask', { text: '能举个例子吗' });
  assert.equal(invocations[1].body.conversationId, 'chat-1');
  assert.equal(invocations[1].userId, action.userId);
  assert.equal((await send('cancel')).answer.state, 'cancelled');
  await send('new');
  assert.equal(manager.conversations.size, 0);
  await send('ask', { text: '新话题' });
  assert.equal(invocations[2].body.conversationId, undefined);
  await control('stop', { id: invite.id });
  assert.equal(manager.tasks.get('task-3').status, 'cancelled');
  assert.equal(manager.conversations.size, 0);
});

test('a changed knowledge base revokes the current link even if the host tab is not visible', async t => {
  const { control, ctx, offer } = fixture(t);
  const invitation = await offer();
  ctx.knowledgeBaseRevision++;
  assert.equal((await control('status')).phase, 'off');
  await assert.rejects(control('stop', { id: invitation.id }), { status: 409 });
});

test('linked AI continues beyond twenty follow-ups and new conversations without quotas', async t => {
  const { control, offer, manager, invocations, advance } = fixture(t);
  const { id, code, ...invite } = await offer();
  const send = await client(invite);
  await send('join', { code });
  const { request } = await control('status');
  await control('approve', { id, request, ai: true, model: 'host' });
  assert.equal((await send('ask', { text: '列出所有文件' })).error, 'INVENTORY');
  for (let n = 1; n <= 50; n++) {
    advance(1500);
    const result = await send('ask', { text: '问题' + n });
    assert.equal(result.answer.turn, n);
    assert.equal('remaining' in result, false);
    assert.equal(invocations.at(-1).body.conversationId,
      n === 1 || n === 26 ? undefined : n < 26 ? 'chat-1' : 'chat-26');
    manager.tasks.get('task-' + n).status = 'completed';
    const reply = await send('poll');
    assert.equal(reply.answer.state, 'completed');
    assert.equal('remaining' in reply, false);
    if (n === 25) await send('new');
  }
  assert.equal(invocations.length, 50);
  assert.equal((await send('search', { text: '仍可检索' })).results[0].snippet, '仍可检索');
});

test('host can enable, stop and restore AI without another pairing or sharing old context', async t => {
  const { control, offer, manager, invocations } = fixture(t);
  const invite = await offer();
  const send = await client(invite);
  await send('join', { code: invite.code });
  const { id, request } = await control('status');
  const info = await control('approve', { id, request });
  const grant = { id, accessRevision: info.accessRevision, ai: true, model: 'host' };
  await assert.rejects(control('access', { ...grant, model: ' ' }), { status: 400 });
  assert.equal((await send('ask', { text: '问题', ...grant })).error, 'DENIED');
  const active = await control('access', grant);
  assert.equal((await send('poll')).ai, true);
  assert.equal((await send('ask', { text: '问题' })).answer.state, 'working');
  const readOnly = await control('access', { id, accessRevision: active.accessRevision, ai: false });
  assert.equal(manager.tasks.get('task-1').status, 'cancelled');
  assert.equal(manager.conversations.size, 0);
  assert.equal((await send('poll')).answer, undefined);
  assert.equal((await send('ask', { text: '问题' })).error, 'DENIED');
  assert.equal((await send('search', { text: '查找' })).results[0].snippet, '查找');
  await assert.rejects(control('access', grant), { status: 409 });
  await control('access', { ...grant, accessRevision: readOnly.accessRevision });
  assert.equal((await send('ask', { text: '新问题' })).answer.state, 'working');
  assert.notEqual(invocations[0].userId, invocations[1].userId);
  assert.equal(invocations[1].body.conversationId, undefined);
});

test('manual code failures expire one invitation without affecting the next one', async t => {
  const { control, offer } = fixture(t);
  const invitation = await offer();
  const send = await client(invitation);
  for (let left = 4; left >= 0; left--) {
    const result = await send('join', { code: 'invalid' });
    assert.equal(result.error, 'CODE');
    assert.equal(result.remaining, left);
  }
  assert.equal((await control('status')).phase, 'off');
  const next = await offer();
  assert.notEqual(next.id, invitation.id);
  const second = await client(next);
  assert.equal((await second('join', { code: next.code })).phase, 'pending');
});

test('a task that finishes admission after the link closes is cancelled and forgotten', async t => {
  const { ctx, createTask, manager } = fixture(t);
  let resume;
  const pause = new Promise(resolve => { resume = resolve; });
  const guest = createGuest({
    context: ctx, ai: true, now: Date.now, model: 'host',
    createTask: async (...args) => { await pause; return createTask(...args); },
  });
  const admission = guest.handle({ op: 'ask', text: '提问' });
  guest.close();
  resume();
  assert.equal((await admission).error, 'CLOSED');
  assert.equal(manager.tasks.get('task-1').status, 'cancelled');
  assert.equal(manager.conversations.size, 0);
});

function pairedModels() {
  return { modelCatalogRevision: 'fixture-rev', models: [
    { id: 'primary', label: '模型一', efforts: ['low', 'medium'], defaultEffort: 'medium', available: true },
    { id: 'offline', label: '未配置', available: false },
    { id: 'paused', label: '已停用', enabled: false, available: true },
    { id: 'second', label: '模型二', efforts: ['default'], defaultEffort: 'default', available: true },
  ] };
}

test('paired client chooses a model and a supported effort per turn without changing the host preference', async t => {
  const { control, offer, manager, invocations } = fixture(t);
  manager.publicStatus = async () => pairedModels();
  const invite = await offer();
  const send = await client(invite);
  await send('join', { code: invite.code });
  const { request } = await control('status');
  const grant = await control('approve', { id: invite.id, request, ai: true, model: 'primary', effort: 'low',
    modelScope: 'available', modelCatalogRevision: 'fixture-rev' });
  const { options } = await send('poll');
  assert.deepEqual(options, { index: 0, effort: 'low', models: [
    { label: '模型一', efforts: ['low','medium'], initial: 'medium' },
    { label: '模型二', efforts: ['default'], initial: 'default' },
  ] });
  const revision = grant.accessRevision;
  const ask = (index, effort) => send('ask', { text: '继续', known: revision, choice: { revision, index, effort } });
  assert.equal((await ask(1, 'low')).error, 'CHOICE');
  assert.equal((await ask(2, 'low')).error, 'CHOICE');
  assert.equal(invocations.length, 0);
  const first = await ask(1, 'default');
  assert.equal(first.options, undefined);
  assert.deepEqual(first.answer.choice, { label: '模型二', effort: 'default' });
  assert.equal(invocations[0].body.model, 'second');
  manager.tasks.get('task-1').status = 'completed';
  const second = await ask(0, 'medium');
  assert.deepEqual(second.answer.choice, { label: '模型一', effort: 'medium' });
  assert.equal(invocations[1].body.effort, 'medium');
  assert.equal(invocations[1].body.model, 'primary');
  assert.equal(invocations[1].body.conversationId, 'chat-1');
  assert.equal(invocations[1].body.modelCatalogRevision, 'fixture-rev');
  assert.equal((await send('poll')).options.effort, 'medium');
  const revoked = await control('access', { id: invite.id, accessRevision: revision, ai: false });
  assert.equal((await send('poll')).options, undefined);
  assert.equal((await ask(0, 'medium')).error, 'DENIED');
  await control('access', { id: invite.id, accessRevision: revoked.accessRevision, ai: true,
    modelScope: 'selected', model: 'second', effort: 'default' });
  assert.equal((await send('poll')).options.models.length, 1);
  assert.equal((await ask(0, 'medium')).error, 'CHOICE');
  assert.equal(invocations.length, 2);
});

test('a changed model list requires the host to review it before sharing', async t => {
  const { control, offer, manager } = fixture(t);
  manager.publicStatus = async () => pairedModels();
  const invite = await offer();
  const send = await client(invite);
  await send('join', { code: invite.code });
  const { request } = await control('status');
  await assert.rejects(control('approve', { id: invite.id, request, ai: true,
    model: 'primary', modelScope: 'available', modelCatalogRevision: 'previous' }), { status: 409 });
  assert.equal((await control('status')).phase, 'pending');
  await assert.rejects(control('approve', { id: invite.id, request, ai: true,
    model: 'offline', modelScope: 'available' }), { status: 409 });
  assert.equal((await control('status')).phase, 'pending');
});

test('host can grant and revoke workspace live without switching the approved model or disclosing server details', async t => {
  const { control, offer, manager, ctx } = fixture(t);
  const invitation = await offer();
  const send = await client(invitation);
  await send('join', { code: invitation.code, device: '手机' });
  const pending = await control('status');
  const id = pending.id;
  const status = {
    models: [{ id: 'vision', label: 'Approved', efforts: ['medium'] },
      { id: 'second', label: 'Other', efforts: ['high'] }],
    speechTranscription: { available: true, model: 'private/path' },
    videoProcessing: { available: true, uploadAvailable: true, visionModelIds: ['vision', 'second'],
      outputs: [{ id: 'detailed', label: '详细笔记' }], root: 'private/path' },
  };
  manager.publicStatus = async () => status;
  ctx.store.writingOptions = async () => ({
    defaultId: 'daily', templates: [{ id: 'daily', name: '日常记录', source: 'builtin' }],
  });
  const first = await control('approve', { id, request: pending.request, ai: true,
    model: 'vision', modelScope: 'selected', effort: 'medium' });
  assert.equal(first.workspace, false);
  assert.equal((await send('templates', { known: first.accessRevision, kind: 'scratch', workspace: true })).error, 'DENIED');
  const grant = await control('access', { id, ai: true, workspace: true, accessRevision: first.accessRevision,
    modelScope: 'available', model: 'second' });
  const current = await send('poll', { known: first.accessRevision });
  assert.equal(current.workspace, true);
  assert.equal(current.options.models.length, 1);
  assert.equal(current.options.models[0].label, 'Approved');
  assert.deepEqual(current.media.video.models, [0]);
  assert.equal(current.media.audio.maxBytes, 8 * 1024 * 1024);
  assert(!JSON.stringify(current).includes('private/path'));
  assert.equal((await send('templates', { known: first.accessRevision, kind: 'scratch' })).error, 'DENIED');
  assert.equal((await send('templates', { known: grant.accessRevision, kind: 'scratch' })).catalog.defaultId, 'daily');
  const transfer = await send('upload', { kind: 'audio', bytes: 262144, type: 'audio/webm', known: grant.accessRevision });
  assert(transfer.upload);
  const part = await send('part', { upload: transfer.upload, offset: 0, data: Buffer.alloc(262144, 20).toString('base64'),
    known: grant.accessRevision }, 'part');
  assert.equal(part.offset, 262144);
  manager.publicStatus = async () => { throw new Error('The model catalog is temporarily unavailable'); };
  const revoke = await control('access', { id, ai: true, workspace: false, accessRevision: grant.accessRevision });
  assert.equal(revoke.ai, true);
  assert.equal(revoke.workspace, false);
  assert.equal((await send('finish', { known: grant.accessRevision, upload: transfer.upload })).error, 'DENIED');
  const after = await send('poll');
  assert.equal(after.media, undefined);
  assert.equal(after.work, undefined);
  assert.equal(after.options.models[0].label, 'Approved');
});

test('a paired lookup reports partial image results and line numbers without exposing image paths', async t => {
  const { ctx } = fixture(t);
  let running = true;
  ctx.store.imageText = { status: () => ({ running }) };
  ctx.store.keywordSearch = async () => [{ path: '课件.md', snippet: '图片文字 · 演示课件',
    passages: [2, 2, 4].map(line => ({ basis: 'ocr', line, image: 'private.png', imageHash: 'hash' })) }];
  let time = clockStart;
  const guest = createGuest({ context: ctx, ai: false, now: () => time });
  t.after(() => guest.close());
  const message = { op: 'search', text: '课件' };
  const results = [{ path: '课件.md', snippet: '图片文字 · 演示课件', imageLines: [2, 4] }];
  assert.deepEqual(await guest.handle(message), { imagesPending: true, results });
  time += 900;
  running = false;
  assert.deepEqual(await guest.handle(message), { results });
});

test('a paired reader can choose image clues without receiving image data or internal filenames', async t => {
  const { ctx } = fixture(t);
  ctx.store.imageText = {
    enabled: true, entries: new Map([['demo', {}]]), status: () => ({ running: false }),
    async clues(query) {
      assert.equal(query, '实验时的棱镜');
      return [{ path: '光学.md', snippet: '棱镜课件', matchedTerms: ['棱镜'],
        passages: [{ basis: 'ocr', line: 4, image: 'private.png', imageHash: 'hidden' }] }];
    },
  };
  let time = clockStart;
  const guest = createGuest({ context: ctx, ai: false, now: () => time });
  t.after(() => guest.close());
  const message = { op: 'search', imageClues: true, text: '实验时的棱镜' };
  assert.deepEqual(await guest.handle(message), { imageClues: true, canFindImages: true, results: [
    { path: '光学.md', snippet: '棱镜课件', terms: ['棱镜'], imageLines: [4] },
  ] });
  time += 900;
  ctx.store.imageText.enabled = false;
  assert.deepEqual(await guest.handle(message), { imageClues: true, results: [] });
});
