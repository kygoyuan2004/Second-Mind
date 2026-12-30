import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { temporaryProject } from './helpers.mjs';
import { SdkKnowledgeStore } from '../src/sdk-knowledge-store.mjs';
import { sdkApplication, messageResponse, waitFor } from './sdk-test-helpers.mjs';

const date = '2026-04-05';
const diary = 'daily_doc/日记';
const userId = 'writer';
const put = async (root, relative, value) => {
  const file = path.join(root, relative);
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, value);
  return file;
};

async function isolated(t) {
  const project = await temporaryProject('writing-');
  t.after(() => project.cleanup());
  const store = new SdkKnowledgeStore(project.config, project.config, null);
  await store.initialize();
  return { store, root: project.vaultPath };
}

test('empty vault offers different writing outlines without creating any files', async (t) => {
  const { store, root } = await isolated(t);
  const days = await store.writingOptions('diary', date);
  const notes = await store.writingOptions('scratch');
  assert.equal(days.defaultId, 'daily');
  assert.equal(days.exists, false);
  assert.equal(notes.defaultId, 'free');
  assert.equal(days.templates.length, 6);
  assert.equal(notes.templates.length, 6);
  assert.match((await store.prepareDatedDocument('diary', date, 'study')).template, /2026-04-05 日记[\s\S]*还没弄懂/);
  assert.match((await store.prepareNote('paper', date)).template, /研究问题[\s\S]*方法与证据/);
  await assert.rejects(store.prepareNote('study', date), { code: 'TEMPLATE_UNAVAILABLE' });
  await assert.rejects(store.writingOptions('plan'), { code: 'INVALID_DRAFT_KIND' });
  await assert.rejects(store.writingOptions('diary', '2026-02-30'), { code: 'INVALID_DATE' });
  assert.deepEqual(await fs.readdir(root), []);
});

test('preserves personal defaults, isolates note and diary templates, rejects stale or arbitrary paths', async (t) => {
  const { store, root } = await isolated(t);
  await put(root, `${diary}/模板 1.md`, '# {{date}} 个人\n\n## 今日小事');
  await put(root, `${diary}/模板/旅行.md`, '# {{date:YYYY-MM-DD}} 出游');
  await put(root, `${diary}/2026-04-03.md`, '与模板无关');
  await put(root, 'Templates/笔记/专题.md', '# 专题\n## {{date}}');
  await put(root, '模板/笔记/.私密.md', '隐藏');
  await put(root, '模板/笔记/过大.md', 'a'.repeat(65537));
  store.config.excludedPaths.push('模板/笔记/排除.md');
  await put(root, '模板/笔记/排除.md', '排除');
  if (process.platform !== 'win32') {
    const file = await put(root, '私有.md', '隐藏');
    await fs.symlink(file, path.join(root, '模板/笔记/软链接.md'));
  }
  const days = await store.writingOptions('diary', date);
  assert.equal(days.templates[0].id, days.defaultId);
  assert.equal(days.templates[0].name, '模板 1');
  assert.equal(days.templates.filter((item) => item.source === 'vault').length, 2);
  assert.doesNotMatch(JSON.stringify(days), /今日小事|与模板无关/);
  assert.match((await store.prepareDatedDocument('diary', date)).template, /2026-04-05 个人/);
  const trip = days.templates.find((item) => item.name === '旅行');
  assert.equal((await store.prepareDatedDocument('diary', date, trip.id)).template, '# 2026-04-05 出游');
  const notes = await store.writingOptions('scratch');
  assert.deepEqual(notes.templates.filter((item) => item.source === 'vault').map((item) => item.name), ['专题']);
  const noteId = notes.templates[0].id;
  assert.equal((await store.prepareNote(noteId, date)).template, '# 专题\n## 2026-04-05');
  await fs.rm(path.join(root, 'Templates/笔记/专题.md'));
  for (const invalid of [noteId, trip.id, '../私有.md', '/etc/passwd', {}, 5]) {
    await assert.rejects(store.prepareNote(invalid, date), { code: 'TEMPLATE_UNAVAILABLE' });
  }
  await put(root, '自定义/一周.md', '# YYYY-MM-DD 优先');
  store.config.templates.diary = '自定义/一周.md';
  assert.match((await store.prepareDatedDocument('diary', date)).template, /优先/);
});

test('existing diary stays byte-for-byte at the front even after edits, repeated saves and a new attachment', async (t) => {
  const { store, root } = await isolated(t);
  const old = '\ufeff---\r\ntags: [日记]\r\n---\r\n# 上午\r\n  保留末尾空白   \r\n'
    + '<!-- yuan-knowledge-attachments:start -->\r\n![[assets/2026-04-05/早晨.png]]\r\n<!-- yuan-knowledge-attachments:end -->';
  const target = await put(root, `${diary}/2026-4-5.md`, old);
  await put(root, `${diary}/assets/${date}/早晨.png`, 'first');
  const prepared = await store.prepareDatedDocument('diary', date, 'work');
  assert.equal(prepared.current, old);
  const draft = await store.createDraft({ userId, kind: 'diary', date, prepared,
    content: '---\ntags: changed\n---\n# 2026-04-05 日记\n\n## 完成的事\n\n下午写了笔记。',
    attachments: [{ name: '早晨.png', type: 'image/png', kind: 'image', buffer: Buffer.from('second') }] });
  assert.equal(draft.writeMode, 'append');
  assert.equal(draft.content.slice(0, draft.appendOffset), old + '\r\n\r\n');
  assert.equal(draft.content.slice(draft.appendOffset).startsWith('## 完成的事'), true);
  assert.equal(draft.attachments[0].finalName, '早晨-2.png');
  await assert.rejects(store.saveDraft(userId, draft.id, { content: '替换整篇' }), { status: 409 });
  await assert.rejects(store.saveDraft(userId, draft.id, { appendContent: '' }), { code: 'INVALID_DRAFT_CONTENT' });
  assert.deepEqual(await fs.readFile(target), Buffer.from(old));
  const input = { appendContent: '## 下午\n\n整理了笔记。' };
  const results = await Promise.allSettled([store.saveDraft(userId, draft.id, input), store.saveDraft(userId, draft.id, input)]);
  assert.equal(results.filter((result) => result.status === 'fulfilled').length, 1);
  const after = await fs.readFile(target, 'utf8');
  assert.ok(after.startsWith(old + '\r\n\r\n## 下午\n\n整理了笔记。'));
  assert.equal(after.match(/整理了笔记/g).length, 1);
  assert.equal(after.match(/!\[\[assets/g).length, 2);
  const next = await store.createDraft({ userId, kind: 'diary', date, content: '晚上散步。',
    prepared: await store.prepareDatedDocument('diary', date, 'journal') });
  await store.saveDraft(userId, next.id, { content: next.content });
  assert.equal(await fs.readFile(target, 'utf8'), after + '\r\n晚上散步。\n');
  assert.equal(await fs.stat(path.join(root, diary, date + '.md')).catch(() => null), null);
});

test('changes to the selected day never overwrite edits, including files created with another date spelling', async (t) => {
  const { store, root } = await isolated(t);
  const draftFor = async () => store.createDraft({ userId, kind: 'diary', date, content: '晚上散步',
    prepared: await store.prepareDatedDocument('diary', date) });
  const first = await draftFor();
  const target = await put(root, `${diary}/2026-4-5.md`, '来自手机');
  await assert.rejects(store.saveDraft(userId, first.id), { code: 'DRAFT_CONFLICT' });
  const second = await draftFor();
  await fs.writeFile(target, '来自第二台设备');
  await assert.rejects(store.saveDraft(userId, second.id), { code: 'DRAFT_CONFLICT' });
  assert.equal(await fs.readFile(target, 'utf8'), '来自第二台设备');
  assert.equal((await store.getDraft(userId, second.id)).id, second.id);
  await put(root, `${diary}/${date}.md`, '重复日期');
  await assert.rejects(store.prepareDatedDocument('diary', date), { code: 'DUPLICATE_DIARY' });
});

test('direct requests fill selected templates and append on confirmation without calling a model', async (t) => {
  let calls = 0;
  const { project, call, base } = await sdkApplication(t, { fetch: async () => { calls++; throw new Error('unexpected model call'); } });
  const post = (body, url = '/api/knowledge/writing-drafts') => call(url, { method: 'POST', body: JSON.stringify(body) });
  const list = '/api/knowledge/writing-templates?kind=diary&date=' + date;
  assert.equal((await fetch(base + list)).status, 401);
  assert.equal((await (await call(list)).json()).exists, false);
  const first = await (await post({ kind: 'diary', date, templateId: 'three-lines', prompt: '早上复习了统计学。' })).json();
  assert.equal(first.writeMode, 'create');
  assert.match(first.content, /发生了什么\n\n早上复习了统计学。[\s\S]*我的感受/);
  const target = path.join(project.vaultPath, first.targetPath);
  await assert.rejects(fs.access(target), { code: 'ENOENT' });
  const save = (draft, input) => post(input, `/api/knowledge/drafts/${draft.id}/save`);
  assert.equal((await save(first, { content: first.content })).status, 200);
  assert.equal((await (await call(list)).json()).exists, true);
  const localTemplate = { name: '我的记录.md', content: '---\nx: 1\n---\n# {{date}}\n\n## 晚上\n\n{{content}}\n\n*完*' };
  const again = await (await post({ kind: 'diary', date, templateId: 'local', localTemplate, prompt: '复习 $& 和 $1' })).json();
  assert.equal(again.templateName, '我的记录');
  assert.equal(again.content.slice(again.appendOffset), '## 晚上\n\n复习 $& 和 $1\n\n*完*\n');
  assert.equal((await save(again, { appendContent: again.content.slice(again.appendOffset) })).status, 200);
  assert.equal(await fs.readFile(target, 'utf8'), first.content + '\n## 晚上\n\n复习 $& 和 $1\n\n*完*\n');
  const note = await (await post({ kind: 'scratch', templateId: 'meeting', prompt: '本周讨论' })).json();
  assert.match(note.content, /^# 本周讨论[\s\S]*讨论要点[\s\S]*待办事项/);
  assert.equal((await save(note, { content: note.content, title: '项目例会' })).status, 200);
  assert.match(await fs.readFile(path.join(project.vaultPath, 'daily_doc/随心草稿/项目例会.md'), 'utf8'), /^# 项目例会/);
  assert.equal((await post({ kind: 'plan', date, prompt: 'x' })).status, 400);
  assert.equal((await post({ kind: 'scratch', templateId: 'local', localTemplate: { name: '../file.md', content: 'x' }, prompt: 'x' })).status, 400);
  assert.equal(calls, 0);
});

test('the actual provider request gets the chosen outline and new text, not the old diary', { timeout: 60_000 }, async (t) => {
  const requests = [];
  const { project, call, manager } = await sdkApplication(t, {
    fetch: async (_url, init) => {
      requests.push(String(init.body));
      return messageResponse({ type: 'text', text: '## 今天学了什么\n\n练习了线性回归。' }, 'end_turn');
    },
  });
  const target = await put(project.vaultPath, `${diary}/${date}.md`, '旧日记私有标记 old-entry-801');
  const status = await (await call('/api/knowledge/status')).json();
  const body = { kind: 'diary', date, templateId: 'study', prompt: '练习了线性回归。',
    model: status.models[0].id, effort: 'low' };
  const task = (data) => call('/api/knowledge/tasks', { method: 'POST', body: JSON.stringify(data) });
  const before = manager.conversations.size;
  assert.equal((await task({ ...body, templateId: 'removed' })).status, 409);
  assert.equal(manager.conversations.size, before);
  const response = await task(body);
  assert.equal(response.status, 201);
  const { taskId } = await response.json();
  await waitFor(() => manager.tasks.get(taskId)?.draftId);
  assert.match(requests.join(''), /还没弄懂的地方/);
  assert.match(requests.join(''), /线性回归/);
  assert.doesNotMatch(requests.join(''), /old-entry-801/);
  const draft = await (await call(`/api/knowledge/drafts/${manager.tasks.get(taskId).draftId}`)).json();
  assert.equal(draft.writeMode, 'append');
  assert.equal(draft.templateName, '学习复盘');
  assert.equal(await fs.readFile(target, 'utf8'), '旧日记私有标记 old-entry-801');
});

test('writer reviews the latest original and keeps unsaved edits after an external save', { timeout: 40_000 }, async (t) => {
  const { project, base } = await sdkApplication(t, {
    fetch: async () => { throw Error('Manual editing must not use a model'); },
  });
  const target = await put(project.vaultPath, `${diary}/${date}.md`, '# 早上的记录');
  const { sourceBrowser } = await import('./source-browser-helper.mjs');
  const browser = await sourceBrowser(t, base);
  if (!browser) return;
  const { evaluate, clock } = browser;
  // The workspace can stay on Q&A overnight before the diary is opened for the first time.
  await clock.setFixedTime(new Date('2026-04-04T23:59:58+08:00'));
  const visible = (expression) => waitFor(() => evaluate(expression), 8500);
  await visible(`document.querySelector('#knowledge-login-form')?.hidden === false`);
  await evaluate(`document.querySelector('#knowledge-username').value='admin';
    document.querySelector('#knowledge-password').value='synthetic admin password';
    document.querySelector('#knowledge-login-form').requestSubmit()`);
  await visible(`document.querySelector('#knowledge-app')?.hidden === false`);
  // The common picker is visible on Q&A. Selecting a template leaves the current work untouched.
  await visible(`document.querySelector('#writing-open').getBoundingClientRect().width > 0`);
  await evaluate(`document.querySelector('#knowledge-prompt').value = '未发送的问题';
    document.querySelector('#writing-open').click()`);
  await visible(`document.querySelector('#writing-picker').open && document.querySelector('[data-template="study"]')`);
  await evaluate(`document.querySelector('[data-writing-kind="scratch"]').click()`);
  await visible(`document.querySelector('[data-template="reading"]')`);
  await evaluate(`document.querySelector('[data-template="reading"]').click()`);
  await visible(`!document.querySelector('#writing-picker').open`);
  assert.equal(await evaluate(`document.querySelector('#knowledge-prompt').value`), '未发送的问题');
  assert.equal(await evaluate(`document.querySelector('[data-kind="qa"]').getAttribute('aria-selected')`), 'true');
  await evaluate(`document.querySelector('#knowledge-prompt').value = ''`);
  const selectedDay = () => evaluate(`document.querySelector('#knowledge-date').value`);
  assert.equal(await selectedDay(), '2026-04-04');
  await clock.setFixedTime(new Date('2026-04-05T00:00:02+08:00'));
  await evaluate(`document.querySelector('[data-kind="diary"]').click()`);
  assert.equal(await selectedDay(), date);
  await visible(`document.querySelector('#writing-hint')?.textContent === '末尾追加'`);
  await evaluate(`document.querySelector('#writing-choose').click()`);
  await visible(`document.querySelector('#writing-picker').open && document.querySelector('[data-template="journal"]')`);
  await evaluate(`document.querySelector('[data-template="journal"]').click();
    document.querySelector('#knowledge-prompt').value='晚间';
    document.querySelector('#writing-direct').click()`);
  await visible(`document.querySelector('#knowledge-draft-dialog').open`);
  assert.equal(await evaluate(`document.querySelector('#knowledge-draft-content').value`), '晚间\n');
  await evaluate(`const editor = document.querySelector('#knowledge-draft-content');
    editor.value='没写完的句子';
    editor.dispatchEvent(new Event('input'));
    document.querySelector('#knowledge-draft-close').click()`);
  await visible(`!document.querySelector('#knowledge-draft-dialog').open`);
  await evaluate(`document.querySelector('#writing-direct').click()`);
  await visible(`document.querySelector('#knowledge-draft-dialog').open`);
  assert.equal(await evaluate(`document.querySelector('#knowledge-draft-content').value`), '没写完的句子');
  const latest = '# 早上的记录\n\n中午补充';
  await fs.writeFile(target, latest);
  await evaluate(`document.querySelector('#knowledge-draft-content').value='晚间修订';
    document.querySelector('#knowledge-draft-form').requestSubmit()`);
  await visible(`!document.querySelector('#writing-reload').hidden`);
  assert.equal(await fs.readFile(target, 'utf8'), latest);
  await evaluate(`document.querySelector('#writing-reload').click()`);
  await visible(`document.querySelector('#writing-original').open && document.querySelector('#writing-original pre').textContent.includes('中午补充')`);
  assert.equal(await evaluate(`document.activeElement.matches('#writing-original summary')`), true);
  assert.match(await evaluate(`document.activeElement.textContent`), /已载入最新日记/);
  assert.equal(await evaluate(`document.querySelector('#knowledge-draft-content').value`), '晚间修订');
  assert.equal(await fs.readFile(target, 'utf8'), latest);
  await evaluate(`document.querySelector('#knowledge-draft-form').requestSubmit()`);
  await visible(`!document.querySelector('#knowledge-draft-dialog').open`);
  assert.equal(await fs.readFile(target, 'utf8'), latest + '\n\n晚间修订\n');
  await evaluate(`document.querySelector('#writing-direct').click()`);
  await visible(`document.querySelector('#knowledge-draft-dialog').open`);
  assert.equal(await evaluate(`document.querySelector('#writing-original summary').textContent`), '查看原日记 · 只读');
  await evaluate(`document.querySelector('#knowledge-draft-close').click();
    document.querySelector('[data-kind="scratch"]').click()`);
  await visible(`document.querySelector('#writing-current').textContent === '读书摘记'`);
  await evaluate(`document.querySelector('[data-kind="diary"]').click()`);
  await visible(`document.querySelector('#writing-current').textContent === '自由书写'`);
  await evaluate(`const dateField = document.querySelector('#knowledge-date');
    dateField.value='2026-03-29'; dateField.dispatchEvent(new Event('change'));
    document.querySelector('[data-kind="qa"]').click()`);
  assert.equal(await evaluate(`document.querySelector('#knowledge-writing-bar').hidden`), true);
  // An explicit backdated selection survives the next day change.
  await clock.setFixedTime(new Date('2026-04-06T00:00:02+08:00'));
  await evaluate(`document.querySelector('[data-kind="diary"]').click()`);
  assert.equal(await selectedDay(), '2026-03-29');
});

test('a blank template can be opened before typing and preserves handwritten Markdown', async (t) => {
  const { project, call } = await sdkApplication(t, {
    fetch: async () => { throw Error('A manual draft does not need a model'); },
  });
  const target = await put(project.vaultPath, `${diary}/${date}.md`, '早上');
  const post = (url, body) => call(url, { method: 'POST', body: JSON.stringify(body) });
  const response = await post('/api/knowledge/writing-drafts', { kind: 'diary', date, templateId: 'three-lines' });
  assert.ok(response.ok);
  const draft = await response.json();
  const outline = draft.content.slice(draft.appendOffset);
  assert.match(outline, /发生了什么/);
  const save = (appendContent) => post(`/api/knowledge/drafts/${draft.id}/save`, { appendContent });
  assert.equal((await save(outline)).status, 400);
  assert.equal(await fs.readFile(target, 'utf8'), '早上');
  const edit = '```md\n# Markdown 标题\n  两个空格  \n```';
  assert.equal((await save(edit)).status, 200);
  assert.equal(await fs.readFile(target, 'utf8'), '早上\n\n' + edit + '\n');
});
