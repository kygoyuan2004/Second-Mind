import { briefMarkdown, reviewMarkdown } from './knowledge-review-format.js?v=2';

// The app and the standalone trial must agree on exactly what a button exports.
// The selected version is always visible, even with the preview collapsed.
export function mountReviewExport({ draft, preview, copy, download, status, filename, language = 'zh' }) {
  const t = (zh, en) => language === 'en' ? en : zh;
  const personal = () => reviewMarkdown({ ...draft(), language });
  const details = preview.closest('details');
  const initial = { message: status.textContent, copy: copy.textContent, download: download.textContent };
  let saved = '';
  let defaultTitle = '';
  let busy = false;
  let notice = '';

  function announce(message) {
    notice = message;
    status.textContent = message;
  }

  const field = document.createElement('fieldset');
  field.className = 'review-format';
  const legend = document.createElement('legend');
  legend.className = 'sr-only';
  legend.textContent = t('导出内容', 'Export format');
  field.append(legend);
  function option(text, value) {
    const label = document.createElement('label');
    const input = document.createElement('input');
    input.type = 'radio';
    input.name = 'review-format';
    input.value = value;
    label.append(input, text);
    field.append(label);
    return input;
  }
  const full = option(t('自用版 · 带出处', 'Personal · with sources'), 'full');
  const brief = option(t('精简版 · 不附原文', 'Brief · no excerpts'), 'brief');
  const hint = document.createElement('p');
  hint.className = 'brief-hint';
  hint.hidden = true;
  full.checked = true;
  details.before(field, hint);

  function refresh(blocked = busy) {
    busy = blocked;
    const data = draft();
    const text = brief.checked ? briefMarkdown({ ...data, language }) : personal();
    if (preview.value !== text && status.textContent === notice) announce(initial.message);
    if (preview.value !== text) preview.value = text;
    hint.hidden = !brief.checked;
    if (brief.checked) {
      hint.textContent = text
        ? t('只保留标题、归类后的备注和下一步。分享前请检查这些文字。精简版不保存原始摘录。',
          'Keeps your title, labeled comments and next steps. Check these before sharing. Export a personal copy to keep excerpts.')
        : t('请先给摘录写一句备注，或填写下一步。精简版不会自动引用原文。',
          'Write a comment or a next step first. A brief never fills in an excerpt for you.');
    }
    copy.textContent = brief.checked ? t('复制精简版', 'Copy brief') : initial.copy;
    download.textContent = brief.checked ? t('下载精简版 .md', 'Save brief .md') : initial.download;
    download.disabled = copy.disabled = busy || (brief.checked ? !text : !data.items.length && !data.next.trim());
  }
  field.addEventListener('change', () => {
    announce(initial.message);
    refresh();
    details.open = true;
  });
  copy.addEventListener('click', async () => {
    const text = preview.value;
    const wasBrief = brief.checked;
    try {
      await navigator.clipboard.writeText(text);
      if (preview.value !== text || wasBrief !== brief.checked) return;
      if (!wasBrief || text === personal()) saved = text;
      announce(wasBrief ? t('已复制精简版。', 'Copied brief.') : t('已复制，可粘贴到 Obsidian。', 'Copied. Paste into Obsidian.'));
    } catch {
      if (preview.value !== text || wasBrief !== brief.checked) return;
      details.open = true;
      preview.focus();
      preview.select();
      announce(t('已选中 Markdown，请手动复制。', 'Markdown selected. Copy it manually.'));
    }
  });
  download.addEventListener('click', () => {
    const text = preview.value;
    downloadMarkdown(text, filename() + (brief.checked ? '-brief.md' : '.md'));
    if (!brief.checked || text === personal()) saved = text;
    announce(t('已请求下载，请检查保存位置。', 'Check your downloads for the saved file.'));
  });

  function dirty() {
    const data = draft();
    return Boolean(data.items.length || data.title !== defaultTitle || data.next.trim()) && personal() !== saved;
  }
  window.addEventListener('beforeunload', event => {
    if (!dirty()) return;
    event.preventDefault();
    event.returnValue = true;
  });

  function reset() {
    defaultTitle = draft().title;
    saved = personal();
    full.checked = true;
    details.open = false;
    announce(initial.message);
    refresh(false);
  }
  reset();
  return { refresh, dirty, reset };
}

export function downloadMarkdown(text, name) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/markdown;charset=utf-8' }));
  const link = document.createElement('a');
  link.download = name;
  link.href = url;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}
