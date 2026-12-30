// Template names and file text are user data. Render them as text only.
export function mountWriting({ api, dateField, date, today, contextKey, hasModel, notify }) {
  const byId = (id) => document.getElementById(id);
  const bar = byId('knowledge-writing-bar');
  const trigger = byId('writing-choose');
  const open = byId('writing-open');
  const types = Array.from(byId('writing-types').querySelectorAll('button'));
  const label = byId('writing-current');
  const hint = byId('writing-hint');
  const dialog = byId('writing-picker');
  const list = byId('writing-list');
  const info = byId('writing-info');
  const file = byId('writing-file');
  const direct = byId('writing-direct');
  const slot = document.createComment('record date');
  dateField.before(slot);
  const dateText = document.createElement('span');
  dateText.id = 'writing-date-label';
  dateText.setAttribute('aria-hidden', 'true');
  dateField.append(dateText);
  const prior = byId('writing-original');
  prior.addEventListener('toggle', () => {
    const text = prior.querySelector('pre');
    if (prior.open) text.scrollTop = text.scrollHeight;
  });
  let mode = '';
  let activeKind = '';
  const preferences = new Map();
  let options = null;
  let selectedId;
  let request;
  let busy = false;
  let todayValue = '';
  let pinnedDate = false;
  const localFiles = new Map();
  const key = (kind = mode) => 'second-mind:writing:' + contextKey() + ':' + kind;
  function storedId() {
    if (preferences.has(key())) return preferences.get(key());
    try { return localStorage.getItem(key()) || undefined; } catch { return undefined; }
  }
  function remember(id) {
    preferences.set(key(), id || undefined);
    try {
      if (id) localStorage.setItem(key(), id);
      else localStorage.removeItem(key());
    } catch { /* Selection still works when storage is blocked. */ }
  }
  function choose(id) {
    selectedId = id;
    if (id !== 'local') {
      localFiles.delete(key());
      remember(id);
    }
    const name = id === 'local' ? localFiles.get(key()).name.slice(0, -3)
      : options.templates.find(entry => entry.id === id)?.name;
    const target = mode === 'diary' ? '日记' : '随心记';
    const changed = mode !== activeKind;
    if (!changed) paint();
    dialog.close();
    if (changed) notify('已选择「' + name + '」，在「' + target + '」中使用。');
  }
  function paint() {
    const local = localFiles.get(key());
    const item = options?.templates.find((entry) => entry.id === selectedId);
    const name = selectedId === 'local' && local ? local.name.slice(0, -3) : item?.name;
    label.textContent = name || '默认模板';
    trigger.setAttribute('aria-label', `选择${mode === 'diary' ? '日记' : '笔记'}模板，当前为${label.textContent}`);
    trigger.title = name || '选择模板';
    const append = mode === 'diary' && options?.exists;
    bar.dataset.append = String(Boolean(append));
    hint.textContent = mode === 'scratch' ? (selectedId === 'local' ? '本次使用本地模板' : item?.description || '')
      : append ? '末尾追加' : options?.exists === false ? '新建日记' : '保存前预览';
    hint.title = append ? '这一天已有日记，确认后把新增内容接到末尾，原文保持不变。' : hint.textContent;
  }
  function renderList() {
    list.replaceChildren();
    const local = localFiles.get(key());
    const items = [...(options?.templates || [])];
    if (local) items.unshift({ id: 'local', source: 'vault', name: local.name.slice(0, -3), description: '本地文件 · 离开页面后清除' });
    for (const [source, title] of [['vault', '我的模板'], ['builtin', '内置模板']]) {
      const group = items.filter((item) => item.source === source);
      if (!group.length) continue;
      const heading = document.createElement('h3');
      heading.textContent = title;
      const grid = document.createElement('div');
      grid.className = 'writing-choices';
      for (const item of group) {
        const button = document.createElement('button');
        button.type = 'button';
        button.dataset.template = item.id;
        button.setAttribute('aria-pressed', String(selectedId === item.id));
        const name = document.createElement('strong');
        name.textContent = item.name;
        const detail = document.createElement('small');
        detail.textContent = item.description;
        button.append(name, detail);
        button.addEventListener('click', () => choose(item.id));
        grid.append(button);
      }
      list.append(heading, grid);
    }
  }
  function paintDay() {
    const [year, month, day] = date.value.split('-').map(Number);
    dateText.textContent = date.value === today() ? `今天 · ${month}月${day}日`
      : day ? `${year}年${month}月${day}日` : '选择日期';
    date.title = dateText.textContent;
  }
  date.addEventListener('input', paintDay);
  // Track the automatic date from login, even when the first diary is opened the next day.
  function resetDay() {
    todayValue = today();
    date.value = todayValue;
    pinnedDate = false;
  }
  function syncDay() {
    const current = today();
    if (!pinnedDate && todayValue && date.value === todayValue && todayValue !== current) date.value = current;
    todayValue = current;
    paintDay();
  }
  async function refresh() {
    request?.abort();
    if (!mode) return;
    if (!dialog.open || activeKind === mode) syncDay();
    const controller = new AbortController();
    request = controller;
    const query = new URLSearchParams({ kind: mode });
    if (mode === 'diary') query.set('date', dialog.open && activeKind !== mode ? today() : date.value);
    info.textContent = '正在读取模板…';
    const timeout = setTimeout(() => controller.abort(), 8000);
    try {
      const result = await api(`/api/knowledge/writing-templates?${query}`, { signal: controller.signal });
      if (controller !== request) return;
      options = result;
      if (selectedId !== 'local' && !options.templates.some((item) => item.id === selectedId)) {
        const missing = Boolean(selectedId);
        if (missing) remember(null);
        selectedId = options.defaultId;
        if (missing) notify('之前的模板已不可用，已切回默认模板。');
      }
      info.textContent = '';
    } catch (error) {
      if (request !== controller) return;
      info.textContent = controller.signal.aborted ? '读取超时，请刷新模板。' : error.message;
    } finally {
      clearTimeout(timeout);
      if (request === controller) {
        if (!dialog.open || activeKind === mode) paint();
        if (dialog.open) renderList();
      }
    }
  }
  function activate(kind) {
    request?.abort();
    request = null;
    mode = ['diary', 'scratch'].includes(kind) ? kind : '';
    activeKind = mode;
    bar.hidden = !mode;
    direct.hidden = !mode || !hasModel();
    if (mode === 'diary') {
      bar.insertBefore(dateField, hint);
      syncDay();
    } else {
      slot.after(dateField);
      date.removeAttribute('title');
    }
    if (!mode) return;
    loadTemplates(mode);
  }
  function loadTemplates(kind) {
    mode = kind;
    const diary = mode === 'diary';
    byId('writing-heading').textContent = '写作模板';
    types.forEach(button => button.setAttribute('aria-pressed', String(button.dataset.writingKind === mode)));
    byId('writing-usage').textContent = diary
      ? '选好后，在「日记」中使用。当天已有日记时，只在末尾追加。'
      : '选好后，在「随心记」中使用。两类模板在当前知识库分别记住。';
    byId('writing-folder').textContent = diary ? 'daily_doc/日记/模板/' : 'daily_doc/随心草稿/模板/';
    options = null;
    selectedId = localFiles.has(key()) ? 'local' : storedId();
    if (dialog.open) list.replaceChildren();
    else paint();
    refresh();
  }
  function showPicker() {
    if (busy || dialog.open) return;
    dialog.showModal();
    byId('writing-card').scrollTop = 0;
    if (!mode) loadTemplates('diary');
    else {
      renderList();
      if (!options) refresh();
    }
  }
  trigger.addEventListener('click', showPicker);
  open.addEventListener('click', showPicker);
  types.forEach(button => button.addEventListener('click', () => {
    if (button.dataset.writingKind !== mode) loadTemplates(button.dataset.writingKind);
  }));
  dialog.addEventListener('close', () => {
    if (!dialog.open && mode !== activeKind) activate(activeKind);
  });
  byId('writing-close').addEventListener('click', () => dialog.close());
  byId('writing-refresh').addEventListener('click', refresh);
  byId('writing-import').addEventListener('click', () => file.click());
  file.addEventListener('change', async () => {
    const chosen = file.files[0];
    file.value = '';
    if (!chosen) return;
    const context = key();
    try {
      if (!/^.{1,180}\.md$/i.test(chosen.name) || chosen.size > 65536) throw new Error();
      const content = new TextDecoder('utf-8', { fatal: true }).decode(await chosen.arrayBuffer());
      if (!content.trim() || content.includes('\0')) throw new Error();
      if (context !== key() || !dialog.open) return;
      localFiles.set(context, { name: chosen.name, content });
      choose('local');
    } catch {
      info.textContent = '请选择非空的 UTF-8 Markdown 文件，大小不超过 64 KB。';
    }
  });
  date.addEventListener('change', () => {
    pinnedDate = date.value !== today();
    if (mode === 'diary') {
      paintDay();
      if (options) options = { ...options, exists: undefined };
      hint.textContent = '检查日期…';
      refresh();
    }
  });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && !busy && mode && !dialog.open) refresh();
  });
  return {
    activate, refresh, resetDay,
    setBusy(value) {
      busy = value;
      trigger.disabled = value;
      open.disabled = value;
      direct.disabled = value;
    },
    selection() {
      if (!mode) return {};
      syncDay();
      return { templateId: selectedId, localTemplate: selectedId === 'local' ? localFiles.get(key()) : undefined };
    },
  };
}

export function presentWritingDraft(draft, elements) {
  const append = draft.writeMode === 'append';
  const prior = document.getElementById('writing-original');
  const preview = elements.draftForm;
  preview.dataset.writing = String(Boolean(draft.templateName));
  preview.querySelector('header h2').textContent = append ? '确认追加到日记末尾' : '检查并保存';
  preview.querySelector('.mini-label').textContent = draft.templateName ? `草稿预览 · ${draft.templateName}` : '草稿预览';
  prior.hidden = !append;
  prior.open = false;
  prior.querySelector('summary').textContent = '查看原日记 · 只读';
  prior.querySelector('pre').textContent = append ? draft.content.slice(0, draft.appendOffset) : '';
  elements.draftContent.value = append ? draft.content.slice(draft.appendOffset) : draft.content || '';
  elements.draftContent.setAttribute('aria-label', append ? '编辑本次新增内容' : '编辑 Markdown 草稿');
  elements.saveDraft.textContent = append ? '确认追加 →' : '确认保存 →';
  preview.scrollTop = 0;
}
