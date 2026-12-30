import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { recheckQuote } from '../public/knowledge-review.js';
import { unfinishedTasks } from '../public/knowledge-carry.js';
import { briefMarkdown, excerptFinder, reviewMarkdown } from '../public/knowledge-review-format.js';
import { sdkApplication } from './sdk-test-helpers.mjs';
import { readDemoNotes } from '../desktop/demo-vault.mjs';

const example = { path: '调研/访谈纪要.md', line: 3, quote: '已访谈 8 人。', state: 'source', comment: '' };

test('review exports an explicit classification, a stable note path and plain excerpts', () => {
  const state = {
    title: '推理性能',
    items: [example, { ...example, state: 'plan', comment: '待约时间', check: 'verified',
      path: '调研/周一.md', quote: '目标是 12 人。\n![[附件.png]]' }],
    next: '联系其余参与者\n\n确认时间',
  };
  const text = reviewMarkdown(state);
  assert.match(text, /## 待归类\n\n- \[\[调研\/访谈纪要\.md\]\] · 摘录时第 3 行/u);
  assert.ok(!text.includes('已完成'), 'modification time is never evidence of completion');
  assert.match(text, /## 仅计划[\s\S]*第 3 行（已复核）\n  待约时间\n  > 目标是 12 人。/u);
  assert.ok(!text.includes('![[附件.png]]'));
  assert.match(text, /## 下一步\n\n- \[ \] 联系其余参与者\n- \[ \] 确认时间\n$/u);
  assert.equal(reviewMarkdown(state), text);
});

test('brief exports only typed information; a missing comment never reveals a private source', () => {
  const state = { title: '本周回顾', items: [example], next: ' ' };
  assert.equal(briefMarkdown(state), '');
  state.next = '\n确认时间\n  \n';
  state.items.push({ ...example, check: 'verified', state: 'done', comment: '8 / 12' });
  assert.equal(briefMarkdown(state), '# 本周回顾\n\n## 已完成\n\n- 8 / 12\n\n## 下一步\n\n- [ ] 确认时间\n');
  const brief = briefMarkdown({ ...state, title: '', language: 'en', items: [{ ...example, comment: 'Contact *A*' }] });
  assert.equal(brief, '# Notes review\n\n## Notes\n\n- Contact \\*A\\*\n\n## Next steps\n\n- [ ] 确认时间\n');
});

test('review detects moved, missing and ambiguous quotes; stale links never claim a current line', () => {
  assert.deepEqual(recheckQuote(example, '# 推理性能\n已访谈 8 人。'), { check: 'verified', line: 2 });
  assert.deepEqual(recheckQuote(example, '已访谈 8 人。\n\n已访谈 8 人。'), { check: 'verified', line: 3 });
  assert.deepEqual(recheckQuote(example, '已访谈 8 人。\n已访谈 8 人。'), { check: 'missing' });
  assert.deepEqual(recheckQuote(example, '已访谈 12 人。'), { check: 'missing' });
  assert.deepEqual(recheckQuote(example, null), { check: 'unavailable' });
  const text = reviewMarkdown({ title: '', next: '', items: [
    { ...example, check: 'missing', path: '别名#标题.md' }, { ...example, check: 'unavailable', path: 'A|B.md' },
  ] });
  assert.doesNotMatch(text, /第 3 行|\[\[/u);
  assert.match(text, /待核对/u);
});

test('line excerpts show the actual late match without splitting a surrogate pair', () => {
  const original = 'İ'.repeat(702) + '🚲' + ' '.repeat(99) + '[why?] MARKER' + '🚲'.repeat(400);
  const excerpt = excerptFinder('[Why?] marker')(original);
  assert.ok(original.includes(excerpt));
  assert.ok(excerpt.includes('[why?] MARKER'));
  assert.ok(excerpt.length <= 640 && excerpt.isWellFormed());
  assert.equal(excerptFinder('.+')('no match'), '');
  assert.equal(excerptFinder()(' A '.padEnd(1000, ' ')), 'A');
});

test('only unfinished Markdown tasks carry forward, including escaped text on a second export', () => {
  const previous = reviewMarkdown({ title: '旧笔记', items: [example], next: '测量 *首字* #推理\n对比 [[时延]]\n2. 记录结论\n+ 补录' });
  const sample = [
    '---', '- [ ] 别导入属性', '---',
    '```md', '- [ ] 别导入示例', '```',
    '~~~~', '- [ ] 代码', '~~~~', '- [x] 已完成', '> - [ ] 引用',
    previous, '- [ ] 对比 \\[\\[时延\\]\\]', '1. [ ] 周一汇报', '- [X] 完成',
  ].join('\r\n');
  const { tasks, more } = unfinishedTasks(sample);
  assert.deepEqual(tasks, ['测量 *首字* #推理', '对比 [[时延]]', '2. 记录结论', '+ 补录', '周一汇报']);
  assert.equal(more, false);
  assert.equal(unfinishedTasks(Array.from({ length: 31 }, (_, n) => '- [ ] ' + n).join('\n')).tasks.length, 30);
  assert.equal(unfinishedTasks(Array.from({ length: 31 }, (_, n) => '- [ ] ' + n).join('\n')).more, true);
});

test('keyword search shows matching body text before a heading, and still finds heading-only notes', async t => {
  const f = await sdkApplication(t, { config: { llm: { provider: 'disabled' } },
    prepareProject: async project => {
      await fs.writeFile(path.join(project.vaultPath, '周四访谈.md'), '# 访谈进展\n\n已完成 8 人访谈。\n');
      await fs.writeFile(path.join(project.vaultPath, '周一.md'), '# 访谈计划\n\n本周目标。\n');
    } });
  const data = await (await f.call('/api/knowledge/search?q=' + encodeURIComponent('访谈'))).json();
  const first = name => data.results.find(result => result.path === name).passages[0];
  assert.equal(first('周四访谈.md').line, 3);
  assert.equal(first('周四访谈.md').quote, '已完成 8 人访谈。');
  assert.equal(first('周一.md').line, 1);
});

test('explicit inventory gestures cannot fall through to AI when a model is configured', async t => {
  let calls = 0;
  const { call, manager } = await sdkApplication(t, { fetch: async () => { calls++; throw Error('unexpected model'); } });
  const post = body => call('/api/knowledge/tasks', { method: 'POST', body: JSON.stringify({ ...body, requireInventory: true }) });
  assert.equal((await post({ prompt: '总结我的项目' })).status, 400);
  assert.equal((await post({ kind: 'diary', prompt: '列出全部笔记' })).status, 400);
  assert.equal(manager.tasks.size, 0);
  const result = await post({ prompt: '列出上周修改的笔记' });
  assert.equal(result.status, 201);
  assert.ok((await result.json()).inventoryId);
  await Promise.all([...manager.inventoryRuns]);
  assert.equal(calls, 0);
});

async function openBrowser(t, f) {
  const executablePath = process.env.SECOND_MIND_TEST_CHROME || '/usr/bin/google-chrome';
  if (!await fs.access(executablePath).then(() => true, () => false)) {
    t.skip('The browser acceptance binary is unavailable.');
    return null;
  }
  const { chromium } = await import('playwright');
  const browser = await chromium.launch({ executablePath, headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage({ reducedMotion: 'reduce', viewport: { width: 390, height: 844 } });
  page.setDefaultTimeout(7000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  t.after(() => assert.deepEqual(errors, []));
  const split = f.cookie.indexOf('=');
  await page.context().addCookies([{ name: f.cookie.slice(0, split), value: f.cookie.slice(split + 1), url: f.base }]);
  await page.goto(f.base + '/?knowledgeBaseId=default');
  await page.locator('#knowledge-app').waitFor();
  return page;
}

test('without a provider, find a line on mobile, recheck and export it, then preview from inventory', { timeout: 50000 }, async t => {
  let calls = 0;
  const f = await sdkApplication(t, { config: { llm: { provider: 'disabled' } },
    fetch: async () => { calls++; throw Error('unexpected model'); } });
  const page = await openBrowser(t, f);
  if (!page) return;
  const click = selector => page.locator(selector).click();
  const status = page.locator('#knowledge-review [role="status"]');
  const file = path.join(f.project.vaultPath, 'Evidence.md');
  const original = await fs.readFile(file, 'utf8');
  const originalTree = await fs.readdir(f.project.vaultPath, { recursive: true });
  assert.equal(await page.locator('#knowledge-state-title').innerText(), '本库检索');
  assert.equal(await page.locator('#knowledge-app .knowledge-generation-settings').isVisible(), false);
  assert.equal(await page.locator('#knowledge-send').innerText(), '搜原文');
  await page.locator('#knowledge-prompt').fill('sdkmarker');
  await click('#knowledge-send');
  await click('.knowledge-search-result');
  await page.locator('mark.knowledge-cited-passage').waitFor();
  assert.equal(await page.locator('#knowledge-source-path').innerText().then(text => text.includes('第3行')), true);
  await click('#knowledge-clip .clip-main');
  await click('#knowledge-clip .clip-main');
  await click('#knowledge-clip button:has-text("查看回顾")');
  assert.equal(await page.locator('.review-entry').count(), 1);
  await page.selectOption('.review-entry select', 'ongoing');
  await page.fill('.review-entry input', '等待确认');
  await page.fill('#knowledge-review [data-next]', '明天核对原文');
  await fs.writeFile(file, '\r\n' + original.replaceAll('\n', '\r\n'));
  await click('#knowledge-review [data-check]');
  await status.filter({ hasText: '1 / 1 条与当前原文一致' }).waitFor();
  assert.match(await page.locator('.review-backlink').innerText(), /L4$/u);
  const [download] = await Promise.all([page.waitForEvent('download'), click('#knowledge-review [data-download]')]);
  const saved = await fs.readFile(await download.path(), 'utf8');
  assert.match(saved, /## 进行中[\s\S]*\[\[Evidence.md\]\] · 第 4 行（已复核）[\s\S]*等待确认[\s\S]*sdkmarker[\s\S]*- \[ \] 明天核对原文/u);
  await click('.review-format input[value="brief"]');
  const preview = page.locator('#knowledge-review [data-output]');
  assert.equal(await preview.isVisible(), true);
  assert.equal(await preview.inputValue(), '# 笔记回顾\n\n## 进行中\n\n- 等待确认\n\n## 下一步\n\n- [ ] 明天核对原文\n');
  const [brief] = await Promise.all([page.waitForEvent('download'), click('#knowledge-review [data-download]')]);
  assert.ok(brief.suggestedFilename().endsWith('-brief.md'));
  assert.equal(await fs.readFile(await brief.path(), 'utf8'), await preview.inputValue());
  await click('.review-format input[value="full"]');
  assert.equal(await preview.inputValue(), saved);
  await click('#knowledge-review summary');
  const previous = Buffer.from(saved + '- [x] 已完成\n- [ ] 明天核对原文\n- [ ] 复查两个路口\n- [ ] 暂不导入\n');
  const carry = page.locator('#knowledge-review .carryover');
  await carry.locator('input[type=file]').setInputFiles({ name: '上周.md', mimeType: 'text/markdown', buffer: previous });
  await carry.locator('[data-pending]').waitFor();
  assert.equal(await carry.locator('[type=checkbox]').count(), 3);
  await carry.locator('[type=checkbox]').last().uncheck();
  await carry.getByRole('button', { name: '带入 1 条' }).click();
  assert.equal(await page.inputValue('#knowledge-review [data-next]'), '明天核对原文\n复查两个路口');
  await page.setViewportSize({ width: 1280, height: 650 });
  await click('#knowledge-review summary');
  await page.locator('#knowledge-review [data-output]').waitFor();
  // The mobile viewport handler settles on the following animation frame.
  // Check the hit target without automatically scrolling the button into view.
  await page.waitForFunction(() => {
    const button = document.querySelector('#knowledge-review [data-download]');
    const rect = button.getBoundingClientRect();
    return document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2) === button;
  });
  await click('#knowledge-review summary');
  await page.setViewportSize({ width: 390, height: 844 });
  await fs.writeFile(file, '原文已更新');
  await click('#knowledge-review [data-check]');
  await status.filter({ hasText: '0 / 1 条与当前原文一致' }).waitFor();
  assert.match(await page.inputValue('[data-output]'), /待核对/u);
  await click('.review-backlink');
  await page.locator('#knowledge-source-path').filter({ hasText: '无法唯一定位' }).waitFor();
  assert.equal(await page.locator('#knowledge-clip .clip-main').count(), 0);
  await click('#knowledge-source-close');
  await click('#knowledge-review [data-close]');
  await click('#knowledge-find-dialog header button');
  await fs.writeFile(file, original);
  assert.equal(f.manager.tasks.size, 0);
  await page.locator('[data-range="全部"]').click();
  await click('.inventory-preview');
  await click('#knowledge-clip [aria-expanded]');
  await page.locator('.clip-picker input').fill('sdkmarker');
  await click('.clip-lines button');
  await click('#knowledge-clip button:has-text("查看回顾")');
  assert.equal(await page.locator('.review-entry').count(), 2);
  await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { value: undefined }));
  await click('#knowledge-review [data-copy]');
  await status.filter({ hasText: '手动复制' }).waitFor();
  assert.equal(await page.locator('[data-output]').evaluate(e => e.selectionEnd - e.selectionStart === e.value.length), true);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await click('#knowledge-review [data-close]');
  // The test backend has one Vault. Simulate choosing a second listed Vault
  // and then cancelling the unsaved-work prompt before navigating.
  const originalUrl = page.url();
  const dialog = page.waitForEvent('dialog').then(async prompt => {
    const kind = prompt.type();
    await prompt.dismiss();
    return kind;
  });
  const active = await page.evaluate(() => {
    const select = document.querySelector('#knowledge-base-select');
    const id = select.value;
    select.add(new Option('另一个库', 'another'));
    select.value = 'another';
    select.dispatchEvent(new Event('change'));
    return id;
  });
  assert.equal(await dialog, 'beforeunload');
  assert.equal(page.url(), originalUrl);
  assert.ok(active);
  assert.equal(await page.inputValue('#knowledge-base-select'), active);
  await click('#knowledge-review-open');
  assert.equal(await page.locator('.review-entry').count(), 2);
  await click('#knowledge-review [data-close]');
  assert.equal(await fs.readFile(file, 'utf8'), original);
  assert.deepEqual(await fs.readdir(f.project.vaultPath, { recursive: true }), originalTree);
  assert.equal(calls, 0);
});

test('replay saves a single turn by default and includes earlier sources only by choice', { timeout: 35000 }, async t => {
  let calls = 0;
  const f = await sdkApplication(t, {
    config: { llm: { provider: 'disabled' } },
    fetch: async () => { calls++; throw Error('unexpected model'); },
    prepareProject: async project => {
      for (const note of await readDemoNotes()) await fs.writeFile(path.join(project.vaultPath, note.name), note.text);
    },
  });
  const page = await openBrowser(t, f);
  if (!page) return;
  // An explicit index bookmark must load the same set of controls as '/'.
  const index = await page.goto(f.base + '/index.html?knowledgeBaseId=default&sample=review');
  assert.equal(await index.text(), await (await page.request.get(f.base + '/')).text());
  const save = page.locator('[data-save-replay]');
  const preview = page.locator('.answer-preview');
  const markdown = preview.locator('textarea');
  await save.click();
  assert.equal(await preview.locator('label').isVisible(), false);
  assert.ok((await markdown.inputValue()).includes('首字延迟.md'));
  await page.keyboard.press('Escape');
  await page.locator('.study-followup').click();
  await save.click();
  assert.equal(await preview.locator('input').isChecked(), false);
  assert.ok(!(await markdown.inputValue()).includes('首字延迟.md'));
  assert.ok((await markdown.inputValue()).includes('谁来验证'));
  await preview.locator('input').check();
  assert.equal(await preview.locator('[role=status]').innerText(), '2 轮问答 · 4 处引文');
  const both = await markdown.inputValue();
  assert.ok(both.includes('[[首字延迟.md]] · 第 4 行'));
  assert.ok(both.includes('[[投机解码.md]] · 第 5 行'));
  assert.ok(!both.includes('KV Cache.md'));
  assert.ok(await preview.evaluate(el => el.clientWidth >= el.scrollWidth));
  const [download] = await Promise.all([page.waitForEvent('download'), preview.locator('[data-save]').click()]);
  assert.equal(await fs.readFile(await download.path(), 'utf8'), both);
  await preview.locator('[data-close]').click();
  await preview.waitFor({ state: 'detached' });
  assert.ok(await save.evaluate(button => document.activeElement === button));
  await save.click();
  assert.equal(await preview.locator('input').isChecked(), false);
  await page.keyboard.press('Escape');
  await page.locator('[data-replay-source][data-row="4"]').first().click();
  await page.locator('#knowledge-clip .clip-main').click();
  await page.locator('#knowledge-clip button:has-text("查看回顾")').click();
  assert.equal(await page.inputValue('.review-entry select'), 'learning');
  assert.equal(calls, 0);
});

test('docked citations, modal reading and settings preserve the same editable draft', { timeout: 35000 }, async t => {
  let calls = 0;
  const f = await sdkApplication(t, {
    config: { llm: { provider: 'disabled' } },
    fetch: async () => { calls++; throw Error('unexpected model'); },
    prepareProject: async project => {
      for (const note of await readDemoNotes()) await fs.writeFile(path.join(project.vaultPath, note.name), note.text);
    },
  });
  const page = await openBrowser(t, f);
  if (!page) return;
  const field = page.locator('#knowledge-prompt');
  const dock = page.locator('#knowledge-source-dialog[open]:not(:modal)');
  const modal = page.locator('#knowledge-source-dialog:modal');
  const mark = page.locator('mark.knowledge-cited-passage');
  const text = '检查长文首字延迟。下一步把同样一段输入的首字时间和后续的吞吐量分别记下来，再比较两次记录。';
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto(f.base + '/?knowledgeBaseId=default&sample=review');
  await page.locator('[data-replay-source]').first().click();
  await dock.waitFor();
  await mark.filter({ hasText: '预填充' }).waitFor();
  await field.fill(text);
  await page.locator('#sm-citations button').nth(1).click();
  await mark.filter({ hasText: 'Decode' }).waitFor();
  assert.equal(await page.textContent('#sm-citations [aria-pressed="true"]'), '2');
  await page.setViewportSize({ width: 390, height: 844 });
  await modal.waitFor();
  await page.locator('#sm-citations button').first().click();
  await mark.filter({ hasText: '预填充' }).waitFor();
  await page.locator('#knowledge-source-close').click();
  await page.waitForFunction(() => {
    const box = document.querySelector('#knowledge-prompt');
    return box.scrollHeight <= box.clientHeight + 1;
  });
  await page.locator('#knowledge-sidebar-toggle').click();
  assert.equal(await page.evaluate(() => document.activeElement.id), 'knowledge-sidebar-details');
  await page.keyboard.press('Escape');
  await page.locator('#knowledge-sidebar-details').waitFor({ state: 'hidden' });
  assert.equal(await field.inputValue(), text);
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.locator('[data-replay-source]').first().click();
  await dock.waitFor();
  await page.locator('.study-followup').click();
  await dock.waitFor({ state: 'hidden' });
  assert.equal(await page.locator('#sm-citations button').count(), 0);
  assert.equal(await field.inputValue(), text);
  await page.setViewportSize({ width: 390, height: 844 });
  await field.fill('投机解码');
  await field.press('End');
  await field.press('Enter');
  assert.equal(await field.inputValue(), '投机解码\n');
  await field.evaluate(element => element.dispatchEvent(new KeyboardEvent('keydown', {
    key: 'Enter', ctrlKey: true, isComposing: true, bubbles: true, cancelable: true,
  })));
  assert.equal(await page.locator('#knowledge-find-dialog').isVisible(), false);
  await field.press('Control+Enter');
  await page.locator('.knowledge-search-result').first().click();
  await modal.waitFor();
  await mark.waitFor();
  assert.equal(calls, 0);
});

test('composer stays available across modes and a pending submit cannot erase a newer draft', { timeout: 35000 }, async t => {
  const f = await sdkApplication(t);
  const page = await openBrowser(t, f);
  if (!page) return;
  const field = page.locator('#knowledge-prompt');
  const send = page.locator('#knowledge-send');
  await page.setViewportSize({ width: 320, height: 568 });
  for (const kind of ['diary', 'plan', 'scratch', 'video', 'qa']) {
    await page.locator('[data-kind="' + kind + '"]').click();
    const box = await field.boundingBox();
    const button = await send.boundingBox();
    assert.ok(box && box.width > 200 && box.height >= 40, kind);
    assert.ok(button && button.x + button.width <= 320 && button.y + button.height <= 568, kind);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 320);
  }
  await page.setViewportSize({ width: 1280, height: 720 });
  await field.fill('根据 sdkmarker 回答这个问题。');
  let sent = 0;
  const newer = '这是还没发出的下一句。';
  await page.route('**/api/knowledge/tasks*', async route => {
    if (route.request().method() === 'POST') {
      sent++;
      await field.fill(newer);
    }
    await route.continue();
  }, { times: 1 });
  const nextRequest = page.waitForRequest(r => new URL(r.url()).pathname.endsWith('/events'));
  const response = page.waitForResponse(r => new URL(r.url()).pathname === '/api/knowledge/tasks' &&
    r.request().method() === 'POST');
  await field.press('Control+Enter');
  assert.equal((await response).status(), 201);
  await nextRequest;
  assert.equal(sent, 1);
  assert.equal(await field.inputValue(), newer);
});

test('keyword search adds the second picture when background OCR finishes after a partial match', { timeout: 25000 }, async t => {
  const f = await sdkApplication(t, {
    config: { llm: { provider: 'disabled' } },
    prepareProject: async p => {
      await fs.writeFile(path.join(p.vaultPath, '课堂.md'), '# 实验\n![[第一张.png]]\n\n![[第二张.png]]');
      const slide = await fs.readFile(new URL('./fixtures/ocr-slide.png', import.meta.url));
      await fs.writeFile(path.join(p.vaultPath, '第一张.png'), slide);
      await fs.writeFile(path.join(p.vaultPath, '第二张.png'), Buffer.concat([slide, Buffer.of(1)]));
    },
    fetch: async () => { throw Error('unexpected model'); },
  });
  const page = await openBrowser(t, f);
  if (!page) return;
  const index = f.manager.store.imageText;
  // Reset the initial pass even when the browser takes a long time to launch.
  await index.setEnabled(false);
  const started = Promise.withResolvers(), finish = Promise.withResolvers();
  let calls = 0;
  index.recognizer = () => ({
    async read() {
      if (++calls === 2) {
        started.resolve();
        await finish.promise;
      }
      return '课上实验观察记录';
    }, async close() {},
  });
  try {
    await index.setEnabled(true);
    await started.promise;
    await page.fill('#knowledge-prompt', '课上实验观察记录');
    await page.click('#knowledge-send');
    const labels = page.locator('.knowledge-search-result .image-text-label');
    await labels.first().waitFor();
    assert.equal(await labels.count(), 1);
    finish.resolve();
    await labels.nth(1).waitFor();
    assert.deepEqual((await labels.allTextContents()).map(s => Number(s.match(/第 (\d+) 行/u)[1])), [2, 4]);
    assert.equal(calls, 2);
  } finally {
    finish.resolve();
  }
});

test('a reader can try local image clues, inspect an original and return to literal search', { timeout: 30_000 }, async t => {
  const f = await sdkApplication(t, {
    config: { llm: { provider: 'disabled' } },
    prepareProject: async p => {
      await fs.writeFile(path.join(p.vaultPath, '讲义.md'), '# 复习笔记\n![[一张课件.png]]');
      const slide = await fs.readFile(new URL('./fixtures/ocr-slide.png', import.meta.url));
      await fs.writeFile(path.join(p.vaultPath, '一张课件.png'), slide);
    },
    fetch: async () => { throw Error('unexpected model'); },
  });
  const page = await openBrowser(t, f);
  if (!page) return;
  await f.manager.store.imageText.refresh();
  const question = '我的课堂记录里哪里提到了建立索引？';
  await page.fill('#knowledge-prompt', question);
  await page.click('#knowledge-send');
  await page.locator('.knowledge-search-empty').waitFor();
  await page.click('#image-clue-search');
  const clue = page.locator('[data-search-mode="image-clues"]');
  await clue.waitFor();
  assert.match(await clue.textContent(), /第 2 行/u);
  assert.match(await page.locator('.image-clue-info').textContent(), /候选图/u);
  await page.locator('#knowledge-search-input').press('Enter');
  await page.locator('.knowledge-search-empty').waitFor();
  assert.equal(await clue.count(), 0);
  await page.click('#image-clue-search');
  await clue.click();
  await page.waitForFunction(() => document.querySelector('.image-proof img')?.naturalWidth > 0);
});
