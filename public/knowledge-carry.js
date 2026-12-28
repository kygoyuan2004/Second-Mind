// Bring unfinished work into a new review without saving any notes in the browser.
// This intentionally handles Markdown checkboxes, not every task-plugin dialect.
const taskLimit = 30;

export function unfinishedTasks(markdown) {
  const tasks = new Set();
  let frontmatter = false;
  let fence = '';
  let cursor = 0;
  while (cursor < markdown.length) {
    const end = markdown.indexOf('\n', cursor);
    const line = markdown.slice(cursor, end < 0 ? markdown.length : end).trimEnd();
    if (!cursor && line === '---') frontmatter = true;
    else if (frontmatter && /^(---|\.\.\.)$/u.test(line)) frontmatter = false;
    cursor = end < 0 ? markdown.length : end + 1;
    if (frontmatter) continue;
    const delimiter = /^ {0,3}(`{3,}|~{3,})(.*)$/u.exec(line);
    if (fence) {
      if (delimiter?.[1].startsWith(fence) && !delimiter[2].trim()) fence = '';
      continue;
    }
    if (delimiter) { fence = delimiter[1]; continue; }
    const match = /^ {0,3}(?:[-*+]|\d+[.)])[ \t]+\[ \][ \t]+(.+)$/u.exec(line);
    if (!match) continue;
    // Undo Markdown escapes inserted by reviewMarkdown. The UI only uses text nodes.
    const item = match[1].trim().replace(/\\([\\`*_[\]{}<>!|~$^#=])/gu, '$1')
      .replace(/^\\([+-])(?=\s)/u, '$1').replace(/^(\d+)\\([.)])(?=\s)/u, '$1$2');
    if (item) tasks.add(item);
    if (tasks.size > taskLimit) return { tasks: [...tasks].slice(0, taskLimit), more: true };
  }
  return { tasks: [...tasks], more: false };
}

export function mountCarryover(container, next, language = 'zh') {
  const t = (zh, en) => language === 'en' ? en : zh;
  const picker = container.querySelector('input[type=file]');
  const choose = container.querySelector('button');
  const preview = container.querySelector('[data-pending]');
  const notice = container.querySelector('[data-carry-notice]');
  let revision = 0;
  let refreshTasks;
  next.addEventListener('input', () => refreshTasks?.());

  function reset() {
    revision++;
    refreshTasks = null;
    picker.value = '';
    preview.replaceChildren();
    preview.hidden = true;
    choose.disabled = false;
    notice.textContent = '';
  }

  function present({ tasks, more }) {
    if (!tasks.length) {
      notice.textContent = t('没有找到未完成的 Markdown 待办（- [ ]）。', 'No open Markdown tasks (- [ ]) found.');
      return;
    }
    const boxes = tasks.map(text => {
      const label = document.createElement('label');
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.checked = true;
      label.append(box, text);
      preview.append(label);
      return box;
    });
    const add = document.createElement('button');
    const cancel = document.createElement('button');
    add.type = cancel.type = 'button';
    cancel.textContent = t('取消', 'Cancel');
    const selection = () => {
      const existing = new Set(next.value.split('\n').map(line => line.trim()));
      return tasks.filter((text, i) => boxes[i].checked && !existing.has(text));
    };
    function refresh() {
      const selected = selection();
      const merged = [next.value.trimEnd(), ...selected].filter(Boolean).join('\n');
      const tooLong = merged.length > next.maxLength;
      notice.textContent = tooLong
        ? t('超出下一步的字数限制，请少选几项。', 'Select fewer tasks to fit the field.')
        : more ? t('仅列出前 30 条未完成待办。', 'Showing the first 30 open tasks.')
          : t('仅带入勾选的待办，自动忽略重复项。', 'Choose tasks to add. Duplicates are skipped.');
      add.disabled = tooLong || !selected.length;
      add.textContent = t(`带入 ${selected.length} 条`, `Add ${selected.length}`);
      return { merged, count: selected.length };
    }
    add.addEventListener('click', () => {
      const { merged, count } = refresh();
      if (add.disabled) return;
      next.value = merged;
      next.dispatchEvent(new Event('input', { bubbles: true }));
      reset();
      notice.textContent = t(`已带入 ${count} 条待办。`, `Added ${count} tasks.`);
      next.focus();
    });
    cancel.addEventListener('click', () => { reset(); choose.focus(); });
    for (const box of boxes) box.addEventListener('change', refresh);
    refreshTasks = refresh;
    preview.append(add, cancel);
    preview.hidden = false;
    refresh();
    boxes[0].focus();
  }

  choose.addEventListener('click', () => picker.click());
  picker.addEventListener('change', async () => {
    const file = picker.files[0];
    if (!file) return;
    reset();
    const current = revision;
    choose.disabled = true;
    try {
      if (!/\.md$/iu.test(file.name) || file.size > 2 * 1024 * 1024) throw Error();
      const text = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer());
      if (current !== revision) return;
      if (text.includes('\0')) throw Error();
      present(unfinishedTasks(text.replace(/\r\n?/gu, '\n')));
    } catch {
      if (current === revision) notice.textContent = t('请选择不超过 2 MiB 的 UTF-8 Markdown 文件。', 'Choose a UTF-8 .md file up to 2 MiB.');
    } finally {
      if (current === revision) choose.disabled = false;
    }
  });
  return { reset };
}
