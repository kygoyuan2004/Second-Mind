import { mountCarryover } from './assets/knowledge-carry.js';
import { downloadMarkdown, mountReviewExport } from './assets/knowledge-review-export.js';
import { excerptFinder, maxExcerpts, reviewStates } from './assets/knowledge-review-format.js?v=2';

const language = document.documentElement.lang === 'en' ? 'en' : 'zh';
const t = (zh, en) => language === 'en' ? en : zh;
const get = id => document.getElementById(id);
const reader = get('note-lines');
const selector = get('note-select');
const filter = get('note-filter');
const items = [];
const samples = [...reader.querySelectorAll('[data-note]')].map(article => ({
  path: article.querySelector('h3').textContent,
  text: article.querySelector('pre').textContent,
}));
const projectName = get('reader-title').textContent;
const projectLabel = get('source-label').textContent;
const sampleHint = get('reader-help').textContent;
const title = get('review-title');
const next = get('next-steps');
const message = get('trial-status');
const exported = get('export-status');
const preview = get('export-text');
const choose = get('choose-files');
const more = get('more');
const desk = document.querySelector('.desk');
const switches = [...document.querySelectorAll('.trial-switch button')];
let notes = samples;
let rowSource;
let loading = false;
let initialTitle;
const carry = mountCarryover(document.querySelector('.carryover'), next, language);
const quotes = new WeakMap();
const exporter = mountReviewExport({
  draft: () => ({ items, title: title.value, next: next.value }),
  preview, copy: get('copy-note'), download: get('download-note'), status: exported,
  filename: () => 'Second-Mind-review', language,
});

function el(type, text, className) {
  const node = document.createElement(type);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function button(text, className, handler) {
  const node = el('button', text, className);
  node.type = 'button';
  node.addEventListener('click', handler);
  return node;
}

function setView(view) {
  desk.dataset.view = view;
  switches.forEach(node => node.setAttribute('aria-pressed', String(node.getAttribute('aria-controls') === view)));
}
switches.forEach(node => node.addEventListener('click', () => {
  const view = node.getAttribute('aria-controls');
  setView(view);
  if (desk.getBoundingClientRect().top < 106) desk.scrollIntoView({ block: 'start' });
}));

function canReplace() {
  return !exporter.dirty() || confirm(t('替换当前回顾？未导出的摘录和输入会丢失。', 'Replace this review? Any unexported excerpts and edits will be lost.'));
}

function updateExport() {
  document.querySelectorAll('[data-count]').forEach(node => { node.textContent = items.length; });
  get('clear-trial').disabled = !items.length && !next.value && title.value === initialTitle;
  exporter.refresh();
}

function showSource(item) {
  filter.value = '';
  selector.value = String(notes.findIndex(note => note.path === item.path));
  setView('reader');
  renderLines(item);
  const target = reader.querySelector(`[data-line="${item.line}"]`);
  target?.focus({ preventScroll: true });
  target?.scrollIntoView({ block: 'nearest' });
}

function renderReview() {
  const container = get('excerpts');
  container.replaceChildren();
  if (!items.length) {
    const empty = el('div', undefined, 'empty-review');
    empty.append(el('strong', t('选一句值得留下的原文', 'Choose a passage to keep')),
      el('p', t('它会带着笔记名和行号出现在这里。', 'Its filename and line number will appear here.')));
    container.append(empty);
  }
  for (const item of items) {
    const row = el('article', undefined, 'trial-entry');
    const link = button(`${item.path} · L${item.line}`, 'return-to-line', () => showSource(item));
    const state = el('select');
    state.setAttribute('aria-label', t('归类 ', 'Status for ') + link.textContent);
    for (const [key, name] of Object.entries(reviewStates[language])) state.add(new Option(name, key, false, key === item.state));
    state.addEventListener('change', () => {
      item.state = state.value;
      updateExport();
    });
    const remove = button('×', 'remove-line', () => {
      if (!mayRemove(item)) return;
      items.splice(items.indexOf(item), 1);
      renderReview();
      markSelected();
      (container.querySelector('button') || next).focus({ preventScroll: true });
    });
    remove.setAttribute('aria-label', t('移除 ', 'Remove ') + link.textContent);
    const head = el('div', undefined, 'entry-head');
    head.append(link, state, remove);
    const input = el('input');
    input.type = 'text';
    input.autocomplete = 'off';
    input.maxLength = 240;
    input.value = item.comment;
    input.placeholder = t('加一句备注（可选）', 'Add a comment (optional)');
    input.setAttribute('aria-label', t('备注 ', 'Comment for ') + link.textContent);
    input.addEventListener('input', () => {
      item.comment = input.value;
      updateExport();
    });
    row.append(head, el('blockquote', item.quote), input);
    container.append(row);
  }
  updateExport();
}

function selected(index, line, quote) {
  return items.find(item => item.path === notes[index].path && item.line === line && item.quote === quote);
}

function mayRemove(item) {
  return (!item.comment && item.state === 'source') ||
    confirm(t('也移除这句的归类和备注？', 'Remove the status and comment for this passage?'));
}

function readerHint() {
  if (items.length) return t(`已选 ${items.length} 条。到「我的回顾」中归类、导出。`,
    `${items.length} selected. Open Review to label and export.`);
  if (filter.value.trim()) return t('正在搜全部笔记。点一行即可摘录。', 'Searching all notes. Select a line to keep it.');
  if (notes !== samples) return t('只读本次选择的文件。点一行即可摘录。', 'Read-only. Select a line to add it to your review.');
  if (selector.selectedIndex === 1) return t('第 3 至 5 行解释了首字延迟。点一句保存到回顾。', 'Lines 3 to 5 explain the wait for the first token. Select one to save it.');
  if (selector.selectedIndex === 2) return t('KV Cache 究竟复用了什么？点开第 4 行看看。', 'What does a KV cache reuse? Look at line 4.');
  return sampleHint;
}

function markSelected() {
  get('reader-help').textContent = readerHint();
  for (const row of reader.querySelectorAll('button[data-line]')) {
    const active = Boolean(selected(Number(row.dataset.note), Number(row.dataset.line), quotes.get(row)));
    row.toggleAttribute('data-suggested', !items.length && notes === samples && !filter.value.trim() &&
      row.dataset.note === '0' && row.dataset.line === '5');
    row.setAttribute('aria-pressed', String(active));
    row.querySelector('.line-choice').textContent = active ? '✓' : '+';
  }
}

function toggle(index, line, quote, state = 'source') {
  const item = selected(index, line, quote);
  if (item) {
    if (!mayRemove(item)) return;
    items.splice(items.indexOf(item), 1);
  } else if (items.length >= maxExcerpts) {
    message.textContent = t('最多摘录 30 条，请先导出或移除一条。', 'The review holds 30 excerpts. Export it or remove a passage first.');
    return;
  } else {
    items.push({ path: notes[index].path, line, quote, state, comment: '' });
  }
  message.textContent = '';
  markSelected();
  renderReview();
}

// Iterate rather than materializing an array of every line in a large file.
// Search matches only the displayed excerpt, with a window around a late hit.
function* lines(focus) {
  const term = filter.value.trim();
  const find = excerptFinder(term);
  const active = Number(selector.value);
  for (const [index, note] of notes.entries()) {
    if (!term && index !== active) continue;
    let cursor = 0, number = 0;
    while (cursor < note.text.length) {
      const end = note.text.indexOf('\n', cursor);
      const raw = note.text.slice(cursor, end < 0 ? note.text.length : end).trim();
      cursor = end < 0 ? note.text.length : end + 1;
      number++;
      if (!raw || (focus?.line > 35 && number < focus.line - 6)) continue;
      const quote = number === focus?.line ? focus.quote : find(raw);
      if (!quote) continue;
      yield { index, number, quote, cropped: quote.length < raw.length };
    }
  }
}

function appendLines() {
  let count = 0;
  while (count++ < 40) {
    const result = rowSource.next();
    if (result.done) {
      more.hidden = true;
      if (!reader.childElementCount) reader.append(el('p', t('没有匹配的原文。换一个词或选择其他笔记。', 'No matching passages. Try another word or note.')));
      return;
    }
    const { index, number, quote, cropped } = result.value;
    const row = button(undefined, 'trial-line', () => toggle(index, number, quote));
    if (filter.value.trim()) row.append(el('small', notes[index].path));
    quotes.set(row, quote);
    row.dataset.line = number;
    row.dataset.note = index;
    const body = el('span', quote, 'line-body');
    if (cropped) body.append(el('em', t('仅摘录显示部分', 'Excerpt only')));
    row.append(el('span', String(number).padStart(2, '0'), 'line-index'), body, el('span', '+', 'line-choice'));
    row.querySelector('.line-choice').setAttribute('aria-hidden', 'true');
    reader.append(row);
  }
  more.hidden = false;
}

function renderLines(focus) {
  reader.replaceChildren();
  reader.scrollTop = 0;
  rowSource = lines(focus);
  appendLines();
  markSelected();
}

function loadNotes(batch) {
  notes = batch;
  const demo = notes === samples;
  selector.replaceChildren(...notes.map(({ path }, i) => new Option(path, String(i))));
  get('samples').hidden = demo;
  get('source-label').textContent = demo ? projectLabel : t(`${notes.length} 篇笔记`, `${notes.length} files`);
  get('reader-title').textContent = demo ? projectName : t('我的文件', 'My files');
  carry.reset();
  initialTitle = title.value = demo ? title.defaultValue : t('笔记回顾', 'Notes review');
  filter.value = next.value = message.textContent = '';
  items.length = 0;
  setView('reader');
  renderLines();
  renderReview();
  exporter.reset();
}

async function readFiles(files) {
  const unit = 1024 * 1024;
  if (files.length > 30 || files.reduce((total, file) => total + file.size, 0) > 8 * unit) {
    throw Error(t('一次最多选择 30 篇笔记，共 8 MiB。', 'Choose up to 30 files totaling 8 MiB or less.'));
  }
  const names = new Set();
  const batch = [];
  for (const file of files) {
    if (!/^[^\u0000-\u001f/\\]+\.md$/iu.test(file.name) || file.size > 2 * unit) {
      throw Error(t('请选择每篇不超过 2 MiB 的 .md 文件。', 'Select .md files up to 2 MiB each.'));
    }
    const key = file.name.normalize('NFC').toLowerCase();
    if (names.has(key)) throw Error(t('有同名笔记，请分批选择，以免回链指向错误。', 'Duplicate filenames. Open them separately to avoid ambiguous links.'));
    names.add(key);
    let text;
    try {
      text = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer());
      if (text.includes('\0')) throw Error();
    } catch {
      throw Error(t('无法读取，请选择 UTF-8 文本笔记。', 'Select readable UTF-8 text notes.'));
    }
    batch.push({ path: file.name, text: text.replace(/\r\n?/gu, '\n') });
  }
  return batch;
}

selector.addEventListener('change', () => { filter.value = ''; renderLines(); });
filter.addEventListener('input', () => renderLines());
more.addEventListener('click', () => { appendLines(); markSelected(); });
choose.addEventListener('click', () => get('local-files').click());
get('local-files').addEventListener('change', async event => {
  const files = [...event.target.files];
  event.target.value = '';
  if (!files.length || loading) return;
  loading = choose.disabled = get('samples').disabled = true;
  try {
    const batch = await readFiles(files);
    if (canReplace()) loadNotes(batch);
  } catch (error) {
    message.textContent = error.message;
  } finally {
    loading = choose.disabled = get('samples').disabled = false;
  }
});
get('samples').addEventListener('click', () => { if (canReplace()) loadNotes(samples); });
title.addEventListener('input', updateExport);
next.addEventListener('input', updateExport);
get('clear-trial').addEventListener('click', () => {
  if (!canReplace()) return;
  loadNotes(notes);
  title.focus({ preventScroll: true });
});
loadNotes(samples);

// The replay never sends requests. Only use the bundled samples for its citations.
const turns = [...get('lesson').querySelectorAll('[data-turn]')];
function switchTurn(target) {
  turns.forEach(turn => { turn.hidden = turn !== target; });
}
function openPassage(turn, index) {
  for (const article of turn.querySelectorAll('[data-passage]')) {
    article.hidden = article.dataset.passage !== index;
  }
  for (const link of turn.querySelectorAll('[data-reference]')) {
    if (link.dataset.reference === index) link.setAttribute('aria-current', 'true');
    else link.removeAttribute('aria-current');
  }
  return turn.querySelector('[data-passage]:not([hidden])');
}
function jumpToCitation(turn, index) {
  const target = openPassage(turn, index);
  target.focus({ preventScroll: true });
  target.scrollIntoView({ block: 'nearest' });
}
function usePassage(article, keep) {
  if (loading) return;
  // This is an explicit switch back to the sample workspace. Never target a
  // visitor's own file with a matching name or discard unsaved edits silently.
  if (notes !== samples) {
    if (!confirm(t('返回学习示例？当前文件的摘录和输入会被替换，请先导出需要保留的内容。',
      'Return to the sample? This replaces the current review. Export any work you want to keep first.'))) return;
    loadNotes(samples);
  }
  const index = Number(article.dataset.sample);
  const note = samples[index];
  const line = Number(article.dataset.row);
  const quote = note.text.split('\n')[line - 1].trim();
  if (!keep) {
    showSource({ path: note.path, line, quote });
    const row = reader.querySelector(':focus');
    row?.setAttribute('data-cited', '');
    row?.scrollIntoView({ block: 'center' });
    return;
  }
  if (!selected(index, line, quote)) toggle(index, line, quote, 'learning');
  const entry = selected(index, line, quote);
  if (!entry) {
    message.scrollIntoView({ block: 'center' });
    return;
  }
  setView('selection');
  const field = get('excerpts').querySelectorAll('input')[items.indexOf(entry)];
  if (field) field.focus({ preventScroll: true });
  (field || get('selection')).scrollIntoView({ block: 'center' });
}
const saveLesson = document.querySelector('[data-save-lesson]');
saveLesson.addEventListener('click', () => {
  downloadMarkdown(saveLesson.dataset.saveLesson, 'Second-Mind-QA.md');
});
for (const turn of turns) {
  turn.querySelector('[data-follow]').addEventListener('click', event => {
    const target = turns[Number(event.currentTarget.dataset.follow)];
    switchTurn(target);
    target.querySelector('h2').focus({ preventScroll: true });
    target.scrollIntoView({ block: 'start' });
  });
  for (const link of turn.querySelectorAll('[data-reference]')) {
    link.addEventListener('click', event => {
      if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      jumpToCitation(turn, link.dataset.reference);
    });
  }
  openPassage(turn, turn.querySelector('[data-reference]').dataset.reference);
  for (const article of turn.querySelectorAll('[data-passage]')) {
    article.querySelector('[data-locate]').addEventListener('click', () => usePassage(article, false));
    article.querySelector('[data-keep]').addEventListener('click', () => usePassage(article, true));
  }
}
function followHash() {
  const match = /^#lesson-([01])-line-(\d+)$/u.exec(location.hash);
  if (!match) return;
  const turn = turns[Number(match[1])];
  if (!turn.querySelector(`[data-passage="${match[2]}"]`)) return;
  switchTurn(turn);
  jumpToCitation(turn, match[2]);
}
switchTurn(turns[0]);
followHash();
window.addEventListener('hashchange', followHash);
