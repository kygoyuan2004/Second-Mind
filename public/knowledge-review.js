import { locatePassage } from './knowledge-passage.js?v=2';
import { mountCarryover } from './knowledge-carry.js?v=1';
import { mountReviewExport } from './knowledge-review-export.js?v=2';
import { excerptFinder, maxExcerpts, reviewStates } from './knowledge-review-format.js?v=2';

const maxBytes = 2 * 1024 * 1024;

export function recheckQuote(item, text) {
  if (text === null) return { check: 'unavailable' };
  const match = locatePassage(text, item.quote, item.line);
  return match ? { check: 'verified', line: match.line } : { check: 'missing' };
}

async function readNote(url, signal) {
  const response = await fetch(url, { credentials: 'same-origin', cache: 'no-store', signal });
  const type = response.headers.get('content-type') || '';
  const size = Number(response.headers.get('content-length'));
  if (!response.ok || !type.startsWith('text/') || !response.body || size > maxBytes) {
    await response.body?.cancel();
    return null;
  }
  // A proxy may use chunked transfer or compress the file. Bound decoded bytes
  // even when Content-Length is absent or describes only the compressed stream.
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let bytes = 0;
  let text = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    bytes += value.byteLength;
    if (bytes > maxBytes) {
      await reader.cancel();
      return null;
    }
    text += decoder.decode(value, { stream: true });
  }
  return (text + decoder.decode()).replace(/\r\n/gu, '\n');
}

function element(tag, text, css) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (css) node.className = css;
  return node;
}

function action(label, click, css) {
  const button = element('button', label, css);
  button.type = 'button';
  button.addEventListener('click', click);
  return button;
}

// No localStorage or background sync. Only the current document owns excerpts.
export function mountReview({ openSource, fileUrl, today, exampleNotes = [] }) {
  const dialog = document.querySelector('#knowledge-review');
  const trigger = document.querySelector('#knowledge-review-open');
  const sourceTools = document.querySelector('#knowledge-clip');
  const list = dialog.querySelector('[data-items]');
  const message = dialog.querySelector('[role="status"]');
  const title = dialog.querySelector('[data-title]');
  const next = dialog.querySelector('[data-next]');
  const output = dialog.querySelector('[data-output]');
  const check = dialog.querySelector('[data-check]');
  const copy = dialog.querySelector('[data-copy]');
  const download = dialog.querySelector('[data-download]');
  const clear = dialog.querySelector('[data-clear]');
  const items = [];
  let verification = null;
  const carry = mountCarryover(dialog.querySelector('.carryover'), next);
  const summary = output.closest('details');

  const exporter = mountReviewExport({
    draft: () => ({ items, title: title.value, next: next.value }),
    preview: output, copy, download, status: message, filename: () => 'Second-Mind-' + today(),
  });

  function update() {
    trigger.textContent = items.length ? `回顾 (${items.length})` : '回顾';
    check.disabled = !items.length || Boolean(verification);
    clear.disabled = !items.length && !next.value && !title.value;
    exporter.refresh(Boolean(verification));
  }

  function render() {
    list.replaceChildren();
    if (!items.length) {
      list.append(element('li', '从搜索结果、回答引文或文件清单打开笔记，选一句原文加入回顾。', 'review-empty'));
    }
    for (const item of items) {
      const row = element('li', undefined, 'review-entry');
      const head = element('div', undefined, 'review-entry-head');
      const link = action(`${item.path} · L${item.line}`, () => openSource(item.path, '', item), 'review-backlink');
      const select = element('select');
      select.setAttribute('aria-label', '归类 ' + item.path);
      for (const [key, name] of Object.entries(reviewStates.zh)) select.add(new Option(name, key, false, key === item.state));
      select.addEventListener('change', () => { item.state = select.value; update(); });
      const remove = action('移除', () => {
        items.splice(items.indexOf(item), 1);
        render();
        message.textContent = '已从回顾移除，原笔记未改动。';
        (list.querySelector('button') || title).focus();
      }, 'review-remove');
      remove.disabled = link.disabled = Boolean(verification);
      head.append(link, select, remove);
      row.append(head, element('blockquote', item.quote));
      const comment = element('input');
      comment.type = 'text';
      comment.maxLength = 240;
      comment.autocomplete = 'off';
      comment.placeholder = '用自己的话记一句（可选）';
      comment.setAttribute('aria-label', '备注 ' + item.path);
      comment.value = item.comment;
      comment.addEventListener('input', () => { item.comment = comment.value; update(); });
      row.append(comment);
      if (item.check) {
        const status = { verified: '上次复核时与原文一致', missing: '原文已变或无法唯一定位，保留旧摘录。', unavailable: '无法读取或超过 2 MiB，保留旧摘录。' };
        row.append(element('small', status[item.check], item.check === 'verified' ? 'review-ok' : 'review-warn'));
      }
      list.append(row);
    }
    update();
  }

  function cancelCheck() {
    verification?.abort();
    verification = null;
  }

  function reset() {
    cancelCheck();
    items.length = 0;
    carry.reset();
    title.value = next.value = '';
    exporter.reset();
    render();
  }

  function show() {
    message.textContent = '';
    render();
    if (!dialog.open) dialog.showModal();
  }

  trigger.addEventListener('click', show);
  dialog.querySelector('[data-close]').addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => {
    if (!dialog.open) { cancelCheck(); carry.reset(); }
  });
  summary.addEventListener('toggle', () => {
    if (summary.open) summary.scrollIntoView({ block: 'nearest' });
  });
  for (const input of [title, next]) input.addEventListener('input', update);
  clear.addEventListener('click', () => {
    if (confirm('清空本页的摘录、备注和下一步？不会修改任何原笔记。')) reset();
  });
  check.addEventListener('click', async () => {
    const task = new AbortController();
    verification = task;
    render();
    try {
      // Read each distinct file once. Keep only one file in memory at a time.
      const paths = new Set(items.map(item => item.path));
      let index = 0;
      for (const path of paths) {
        message.textContent = `正在复核 ${++index} / ${paths.size} 篇笔记…`;
        const request = new AbortController();
        const stop = () => request.abort();
        task.signal.addEventListener('abort', stop, { once: true });
        const timeout = setTimeout(stop, 12_000);
        const text = await readNote(fileUrl(path), request.signal).catch(() => null);
        clearTimeout(timeout);
        task.signal.removeEventListener('abort', stop);
        if (task.signal.aborted) return;
        for (const item of items.filter(item => item.path === path)) Object.assign(item, recheckQuote(item, text));
      }
      const verified = items.filter(item => item.check === 'verified').length;
      message.textContent = `${verified} / ${items.length} 条与当前原文一致。${verified < items.length ? '请检查标注的旧摘录。' : ''}`;
    } finally {
      if (verification === task) { verification = null; render(); check.focus(); }
    }
  });
  // Only expose the clip action after the authenticated source has loaded.
  // A stale citation must never be copied under the old line number.
  function sourceReady(source) {
    sourceTools.replaceChildren();
    sourceTools.hidden = !source || !/\.(?:md|txt)$/iu.test(source.path);
    if (sourceTools.hidden) return;
    const { path, text, match } = source;
    const feedback = element('span');
    feedback.setAttribute('role', 'status');
    const controls = element('div', undefined, 'clip-controls');
    const picker = element('div', undefined, 'clip-picker');
    picker.hidden = true;
    function add({ quote, line }) {
      const existing = items.some(entry => entry.path === path && entry.line === line && entry.quote === quote);
      if (!existing && items.length >= maxExcerpts) {
        feedback.textContent = `最多摘录 ${maxExcerpts} 条，请先导出或移除一条。`;
        return;
      }
      if (!existing) {
        items.push({ path, line, quote, state: exampleNotes.includes(path) ? 'learning' : 'source', comment: '' });
        render();
      }
      feedback.textContent = existing ? '这句已在回顾中。' : `已加入第 ${line} 行。`;
      open.textContent = `查看回顾 (${items.length})`;
      picker.hidden = true;
      choose.setAttribute('aria-expanded', 'false');
      open.focus({ preventScroll: true });
    }
    if (match) controls.append(action('摘录高亮原文', () => add(match), 'clip-main'));
    const choose = action(match ? '另选一行' : '选择原文摘录', () => {
      picker.hidden = !picker.hidden;
      choose.setAttribute('aria-expanded', String(!picker.hidden));
      if (picker.hidden) return;
      if (!picker.childElementCount) {
        const filter = element('input');
        filter.type = 'search';
        filter.autocomplete = 'off';
        filter.maxLength = 120;
        filter.placeholder = '在当前笔记中筛选原文';
        filter.setAttribute('aria-label', filter.placeholder);
        const results = element('div', undefined, 'clip-lines');
        // Incremental scan avoids creating a DOM node for every line of a long note.
        let cursor, number;
        function more() {
          const find = excerptFinder(filter.value);
          let count = 0;
          while (cursor < text.length && count < 40) {
            const end = text.indexOf('\n', cursor);
            const raw = text.slice(cursor, end < 0 ? text.length : end).trim();
            cursor = end < 0 ? text.length : end + 1;
            const line = ++number;
            const quote = find(raw);
            if (!quote) continue;
            const valid = Boolean(locatePassage(raw, quote, 1));
            const pick = action(`L${line}  ${quote}${quote.length < raw.length ? ' …（仅摘录显示部分）' : ''}`,
              () => add({ quote, line }));
            if (!valid) { pick.disabled = true; pick.title = '本行存在重复片段，无法唯一定位。'; }
            results.append(pick);
            count++;
          }
          if (!results.childElementCount) results.append(element('p', '没有匹配的原文。'));
          load.hidden = cursor >= text.length;
        }
        const load = action('更多原文', more);
        function search() {
          cursor = number = 0;
          results.replaceChildren();
          more();
          results.scrollTop = 0;
        }
        filter.addEventListener('input', search);
        picker.append(filter, results, load);
        search();
      }
      picker.querySelector('input').focus();
    });
    choose.setAttribute('aria-expanded', 'false');
    const open = action(`查看回顾 (${items.length})`, () => {
      sourceTools.closest('dialog').close();
      show();
    });
    controls.append(choose, open, feedback);
    sourceTools.append(controls, picker);
  }
  return { sourceReady, reset };
}
