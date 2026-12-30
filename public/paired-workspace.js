'use strict';
// Served together with paired.js. No extra origins, frames or desktop bridge.
function pairedWorkspace({ el, editor, command, notice, updateInput, errors, choice, select }) {
  const tabs = Array.from(el('workspace-tabs').querySelectorAll('button'));
  const dates = new Map();
  const drafts = new Map();
  const templates = new Map();
  const titles = { diary: '写日记', plan: '安排计划', scratch: '写随心记', video: '整理视频' };
  const hints = {
    diary: '选好日期和日记模板，写下今天的事。',
    plan: '每行一项任务，也可以让 AI 帮你安排时间。',
    scratch: '选择笔记模板，记录想法、阅读摘记或会议要点。',
    video: '选择视频和输出格式，主机将提取画面、语音和时间轴。',
  };
  const placeholders = { diary: '今天发生了什么？', plan: '明天 9 点阅读论文\n下午整理实验数据',
    scratch: '写下此刻的想法…', video: '希望重点整理什么？（选填）' };
  const messages = {
    TRANSFER: '传输中断，请重新选择文件或重试。',
    MEDIA_SIZE: '文件太大或时长超过主机限制，请先截取需要的部分。',
    MEDIA_FORMAT: '不支持这个格式，请换用常见的录音或视频文件。',
    MEDIA_UNAVAILABLE: '主机的媒体组件尚未准备好，请先在主机设置中安装。',
    VISUAL: '主机需授权支持图片输入的模型，请在主机检查模型配置。',
    LINK: '请输入受支持的视频平台 HTTPS 链接，或选择本地视频。',
    DRAFT_CONFLICT: '原文件已有更新。请核对最新内容后再保存。',
    DRAFT_EXPIRED: '预览已过期，请保留你的修改，返回重新生成。',
    EMPTY_WRITING_INPUT: '请在模板里写下本次内容。',
    INVALID_DRAFT_CONTENT: '内容不能为空，且不能超过 512 KB。',
    WRITING_FILE_TOO_LARGE: '原日记或模板过大，请先在主机上处理。',
    TEMPLATE_UNAVAILABLE: '这个模板已变动，请刷新后重新选择。',
    INVALID_PLAN_CONTENT: '请只保留一份 Markdown 计划，去掉外层代码块后重试。',
    MODEL_CATALOG_CHANGED: '主机模型已变化，请重新授权 AI。',
    SPEECH: '转写失败，请检查主机的语音模型，或换一段清晰的录音。',
    SPEECH_NOT_RECOGNIZED: '没有识别到清晰语音，请重新录音。',
    SPEECH_UNAVAILABLE: '主机还没有准备好语音组件。', SPEECH_TIMEOUT: '这段录音转写超时，请缩短后重试。',
    VIDEO: '视频整理失败，请检查视频是否可播放，以及主机的语音组件和视觉模型。',
    PREVIEW: '未能生成预览，请检查日期、模板或主机状态。', SAVE: '保存失败，请检查标题或主机的写入权限。',
    STALE: '预览已更新，请刷新页面后重新核对。', INPUT: '请检查输入内容、日期和标题。',
    MODEL: '整理失败，请在主机检查模型、额度和网络。',
  };
  const form = el('composer');
  const film = el('movie');
  const picker = el('template');
  const modal = el('draft');
  const voice = el('dictation');
  const today = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' }).format(new Date());
  let tool = 'qa', allowed = false, media = {}, ai = false, hasModels = false, seen, current;
  let filmFile, objectURL, activeCatalog, transfer, recording, clock, generation = 0;
  let waiting = false, isWorking = false, ready = false;
  let loadingCatalog, catalogTimer;
  const writing = () => tool !== 'qa';
  const video = () => tool === 'video';
  const withTemplate = () => tool === 'diary' || tool === 'scratch';
  const running = () => Boolean(transfer) || ['uploading', 'processing'].includes(current?.state);
  const accepts = index => !video() || Boolean(media.video?.models.includes(index));
  function error(code) {
    const text = messages[code] || errors[code] || '暂时无法完成，请重试。';
    if (modal.open) {
      el('draft-error').hidden = false;
      el('draft-error').textContent = text;
      el('rebase').hidden = code !== 'DRAFT_CONFLICT' || !current?.draft?.append;
    } else if (voice.open) el('voice-info').textContent = text;
    else if (writing() || messages[code]) notice(text);
    else return false;
    return true;
  }
  function releaseVideo() {
    if (objectURL) {
      film.pause();
      film.removeAttribute('src');
      film.load();
      URL.revokeObjectURL(objectURL);
    }
    objectURL = filmFile = undefined;
    film.hidden = true;
    el('file-name').textContent = '';
    el('video-file').value = '';
    el('remove-video').hidden = true;
    el('video-link').hidden = !media.video?.link;
  }
  function resetPreview() {
    el('discard-changes').close();
    el('frame-view').close();
    clearFrame();
    modal.close();
    el('draft-content').value = el('draft-title').value = '';
    el('draft-path').textContent = el('prior').querySelector('pre').textContent = '';
    el('still').removeAttribute('src');
    el('still').hidden = el('expand-still').hidden = true;
    selectedFrame = undefined;
    el('image-list').replaceChildren();
    el('rebase').hidden = el('draft-error').hidden = true;
  }
  function close() {
    generation++;
    if (transfer) transfer.cancel = true;
    clearTimeout(catalogTimer);
    transfer = current = seen = activeCatalog = loadingCatalog = null;
    waiting = isWorking = ready = ai = allowed = false;
    stopMic(true);
    releaseVideo();
    resetPreview();
    voice.close();
    media = {};
    el('work-message').textContent = el('outline').textContent = '';
    el('video-link').value = '';
    picker.replaceChildren();
    el('output').replaceChildren();
    drafts.clear();
    dates.clear();
    templates.clear();
  }
  function grant(result, first) {
    const previous = tool;
    const oldText = editor.value;
    const kept = !first && result.workspace && allowed;
    const choices = new Map(templates);
    const texts = new Map(drafts);
    close();
    if (kept) {
      for (const [key, value] of choices) templates.set(key, value);
      for (const [key, value] of texts) drafts.set(key, value);
    }
    if (previous === 'qa' || kept) drafts.set(previous, oldText);
    allowed = result.workspace === true;
    media = result.media || {};
    ai = Boolean(result.ai);
    hasModels = Boolean(result.options?.models?.length);
    for (const { id, label } of media.video?.outputs || []) {
      el('output').add(new Option(label, id));
    }
    if (media.video?.outputs.some(o => o.id === 'detailed')) el('output').value = 'detailed';
    el('pick-video').hidden = !media.video?.upload;
    el('video-link').hidden = !media.video?.link;
    switchTool(allowed ? previous : 'qa', true);
  }
  function switchTool(next, restoring = false) {
    if (!restoring && (next === tool || waiting || running() || isWorking || modal.open)) return;
    if (!restoring) {
      drafts.set(tool, editor.value);
      if (tool === 'plan' || tool === 'diary') dates.set(tool, el('day').value);
      notice('');
    }
    tool = next;
    film.pause();
    editor.value = drafts.get(tool) || '';
    el('work-message').hidden = true;
    el('reader').dataset.tool = tool;
    el('writing').hidden = !writing();
    el('messages').hidden = writing();
    el('intro').hidden = writing() || el('messages').childElementCount > 0;
    el('reset').hidden = writing();
    el('scroll').scrollTop = 0;
    for (const tab of tabs) tab.setAttribute('aria-pressed', String(tab.dataset.tool === tool));
    el('day').value = dates.get(tool) || today();
    paintDate();
    el('task-title').textContent = titles[tool] || '';
    el('task-hint').textContent = !allowed ? '请在主机打开「连接设备」，勾选「我的设备 · 写作与媒体」。授权后这里就可以使用，无需重新配对。'
      : video() && !ai ? '请在主机的「连接设备」中同时勾选「允许使用 AI」。'
      : video() && !media.video ? messages.MEDIA_UNAVAILABLE
      : video() && !media.video.models.length ? messages.VISUAL : hints[tool] || '';
    el('fields').hidden = !allowed || video();
    el('date-row').hidden = tool === 'scratch';
    el('template-row').hidden = el('refresh-templates').hidden = !withTemplate();
    el('template-name').textContent = tool === 'diary' ? '日记模板' : '笔记模板';
    el('outline').hidden = !allowed || !withTemplate();
    el('film').hidden = !video() || !media.video?.models.length;
    if (video() && media.video?.models.length && !accepts(choice()?.index)) select(media.video.models[0]);
    if (video() && media.video) {
      if (!filmFile) el('file-name').textContent = '最大 ' + Math.ceil(media.video.maxBytes / 1048576) +
        ' MB · 最长 ' + Math.round(media.video.maxSeconds / 60) + ' 分钟';
      film.hidden = !objectURL;
    } else film.hidden = true;
    activeCatalog = null;
    ready = !withTemplate();
    if (allowed && withTemplate()) {
      picker.replaceChildren();
      el('outline').textContent = '正在读取主机模板…';
      if (restoring) setTimeout(loadCatalog, 0);
      else loadCatalog();
    }
    updateInput();
  }
  async function loadCatalog() {
    if (!allowed || !withTemplate()) return;
    const date = el('day').value;
    clearTimeout(catalogTimer);
    // Repeated date events must not disable the preview button again after
    // the corresponding template picker has already become usable.
    if (loadingCatalog?.kind === tool && loadingCatalog.date === date) return;
    if (waiting) { catalogTimer = setTimeout(loadCatalog, 120); return; }
    ready = false;
    el('outline').textContent = '正在读取主机模板…';
    const request = { kind: tool, date };
    loadingCatalog = request;
    try {
      const loaded = await command('templates', request);
      if (loadingCatalog === request && !loaded && !ready) {
        el('outline').textContent = '请检查日期，或点右侧刷新模板。';
      }
    } finally {
      if (loadingCatalog === request) loadingCatalog = null;
    }
  }
  function catalog(data) {
    if (!allowed || tool !== data.kind || (data.date && data.date !== el('day').value)) return;
    activeCatalog = data;
    picker.replaceChildren();
    for (const source of ['vault', 'builtin']) {
      const items = data.templates.filter(item => item.source === source);
      if (!items.length) continue;
      const group = document.createElement('optgroup');
      group.label = source === 'vault' ? '我的模板' : '内置模板';
      for (const item of items) group.append(new Option(item.name, item.id));
      picker.append(group);
    }
    const preferred = templates.get(tool);
    picker.value = data.templates.some(item => item.id === preferred) ? preferred : data.defaultId;
    ready = true;
    outline();
  }
  function outline() {
    const selected = activeCatalog?.templates.find(item => item.id === picker.value);
    if (!selected) return;
    templates.set(tool, picker.value);
    el('outline').textContent = tool === 'diary' && activeCatalog.exists
      ? '已有日记 · 确认后追加到末尾，保留原文。'
      : selected.source === 'vault' ? '使用主机知识库中的模板，保存前可以编辑。' : selected.detail || '';
  }
  function sync({ working, sending, hasAI, selectable }) {
    waiting = sending;
    isWorking = working;
    const pending = running();
    const frozen = working || sending || pending;
    const useAI = hasAI && selectable;
    const blocked = writing() && (!allowed || (video() && !media.video?.models.length));
    form.hidden = blocked;
    editor.required = !writing();
    editor.readOnly = pending && current?.kind !== 'audio';
    editor.rows = writing() && !video() ? 4 : 2;
    el('modes').hidden = writing();
    el('direct').hidden = !writing() || video() || !useAI;
    el('make').hidden = !writing();
    el('voice').disabled = frozen;
    el('voice').title = allowed ? '语音转写' : '了解如何开启语音转写';
    el('operation').hidden = !pending;
    el('stop-work').disabled = Boolean(transfer?.cancel) || (sending && !transfer);
    el('progress').hidden = !transfer;
    for (const tab of tabs) tab.disabled = frozen;
    for (const id of ['template', 'day', 'pick-video', 'video-link', 'remove-video', 'output', 'refresh-templates',
      'rebase', 'save', 'back', 'choose-model', 'choose-effort']) el(id).disabled = frozen;
    if (writing()) {
      el('send').hidden = el('cancel').hidden = true;
      el('ai-settings').hidden = !useAI;
      editor.maxLength = 12000;
      editor.placeholder = placeholders[tool];
      editor.setAttribute('aria-label', titles[tool]);
      el('make').textContent = video() ? '整理视频' : useAI ? 'AI 整理' : '预览';
      el('make').disabled = el('direct').disabled = frozen || !ready;
      el('usage').textContent = blocked ? '仍可切回问答搜索笔记' : '先预览，确认后保存到主机知识库';
    } else {
      editor.setAttribute('aria-label', '提问或搜索');
      if (pending) for (const id of ['ask', 'search', 'send', 'reset']) el(id).disabled = true;
    }
    el('usage').hidden = pending;
  }
  for (const tab of tabs) tab.onclick = () => switchTool(tab.dataset.tool);
  function paintDate() {
    const [year, month, day] = el('day').value.split('-').map(Number);
    el('day-display').textContent = !day ? '选择日期'
      : (el('day').value === today() ? '今天 · ' : year + '年') + month + '月' + day + '日';
  }
  el('day').oninput = paintDate;
  el('day').onchange = () => { paintDate(); if (withTemplate()) loadCatalog(); };
  picker.onchange = outline;
  el('refresh-templates').onclick = loadCatalog;
  el('pick-video').onclick = () => el('video-file').click();
  el('remove-video').onclick = () => { releaseVideo(); updateInput(); };
  el('video-file').onchange = () => {
    const file = el('video-file').files[0];
    if (!file || !media.video) return;
    if (!file.size || file.size > media.video.maxBytes) return error('MEDIA_SIZE');
    releaseVideo();
    filmFile = file;
    objectURL = URL.createObjectURL(file);
    film.src = objectURL;
    film.hidden = false;
    el('file-name').textContent = file.name + ' · ' + (file.size / 1048576).toFixed(1) + ' MB';
    el('remove-video').hidden = false;
    el('video-link').hidden = true;
    el('video-link').value = '';
  };
  function submit(manual = false) {
    if (!allowed || !writing() || waiting || running() || !ready) return;
    if (editor.value.length > 12_000) return notice('请先将内容精简到 12000 字以内。');
    if (!video() && !manual && ai && hasModels && !editor.value.trim()) return notice('请输入内容，或点「自己写」打开空白模板。');
    if (tool === 'plan' && !editor.value.trim()) return notice('请先写下一项任务。');
    const payload = { kind: tool, text: editor.value, ai: !manual && ai && hasModels, choice: choice() };
    if (tool === 'diary' || tool === 'plan') {
      if (!el('day').value) return notice('请选择日期。');
      payload.date = el('day').value;
    }
    if (withTemplate()) payload.templateId = picker.value;
    if (video()) {
      payload.videoOutput = el('output').value;
      if (filmFile) {
        if (film.duration > media.video.maxSeconds && Number.isFinite(film.duration)) return error('MEDIA_SIZE');
        return upload(filmFile, payload);
      }
      payload.link = el('video-link').value.trim();
      if (!payload.link) return notice('请先选择视频或填写公开视频链接。');
    }
    el('work-message').hidden = true;
    command('preview', payload);
  }
  el('direct').onclick = () => submit(true);
  function base64(bytes) {
    let text = '';
    for (let i = 0; i < bytes.length; i += 16384) text += String.fromCharCode(...bytes.subarray(i, i + 16384));
    return btoa(text);
  }
  async function upload(file, info) {
    if (!allowed || running() || waiting) return;
    const parts = media.partBytes;
    if (!parts || !file.size || file.size > media[info.kind].maxBytes) return error('MEDIA_SIZE');
    const send = transfer = { cancel: false };
    el('progress').value = 0;
    el('operation-text').textContent = '准备上传…';
    el('work-message').hidden = true;
    updateInput();
    try {
      const start = await command('upload', { name: file.name, type: file.type, bytes: file.size, ...info });
      if (!start?.upload || transfer !== send) return;
      const id = start.upload;
      for (let offset = 0; offset < file.size && !send.cancel;) {
        const chunk = new Uint8Array(await file.slice(offset, offset + parts).arrayBuffer());
        if (send.cancel) break;
        const response = await command('part', { upload: id, offset, data: base64(chunk) });
        if (response?.offset !== offset + chunk.length) throw new Error('TRANSFER');
        offset = response.offset;
        const progress = Math.floor(offset / file.size * 100);
        el('progress').value = progress;
        el('operation-text').textContent = '正在上传 ' + progress + '%';
      }
      if (send.cancel) await discard();
      else if (transfer === send) {
        const done = await command('finish', { upload: id });
        if (!done) throw new Error('TRANSFER');
        if (send.cancel && transfer === send) await discard();
      }
    } catch {
      if (transfer === send && current?.state === 'uploading') await discard();
      if (transfer === send) error('TRANSFER');
    } finally {
      if (transfer === send) { transfer = null; updateInput(); }
    }
  }
  async function discard() {
    if (!seen) return;
    const result = await command('discard', { workId: seen });
    if (result?.discarded) {
      current = seen = null;
      resetPreview();
      updateInput();
    }
  }
  el('stop-work').onclick = () => {
    if (transfer) { transfer.cancel = true; updateInput(); }
    else discard();
  };
  function receive(work) {
    if (!allowed || !work || work.id === seen) return;
    const previous = current;
    current = work;
    seen = work.id;
    const target = work.kind === 'audio' ? work.target : work.kind;
    if (target && target !== tool && work.state !== 'saved') switchTool(target, true);
    if (work.state === 'processing' || work.state === 'uploading') {
      if (!transfer || work.state === 'processing') {
        el('operation-text').textContent = work.state === 'uploading' ? '上次上传未完成，请取消后重试。'
          : work.kind === 'audio' ? '主机正在转写语音…' : work.kind === 'video' ? '正在提取画面、转写和整理…' : '正在生成草稿…';
      }
    } else if (work.state === 'transcribed') {
      const before = editor.value;
      const value = before + (before && !before.endsWith('\n') ? '\n' : '') + work.text;
      if (!writing() && value.length > 150 && ai && editor.maxLength === 150) {
        setTimeout(() => el('ask').click(), 0);
      }
      editor.value = value;
      if (value.length > editor.maxLength) notice('转写内容超过当前输入长度，请整理后再提交。');
      else el('usage').textContent = '转写已填入，可以修改后再提交';
      editor.scrollTop = editor.scrollHeight;
      // Acknowledge after rendering, so refresh does not insert the same words again.
      setTimeout(() => { if (seen === work.id && !waiting) void discard(); }, 0);
    } else if (work.state === 'failed') {
      error(work.error);
    } else if (work.state === 'preview') {
      const draft = work.draft;
      const reloading = previous?.state === 'preview' && modal.open;
      el('draft-heading').textContent = draft.append ? '确认追加到日记末尾' : '检查并保存';
      const target = ['scratch', 'video'].includes(draft.kind) ? draft.path.replace(/[^/]+$/, '') : draft.path;
      el('draft-path').textContent = (draft.template ? draft.template + ' · ' : '') + target;
      el('prior').hidden = !draft.append;
      el('prior').open = draft.append && reloading;
      el('prior').querySelector('pre').textContent = (draft.shortened ? '仅显示末尾片段\n' : '') + draft.prior;
      el('title-row').hidden = !['scratch', 'video'].includes(draft.kind);
      el('draft-title').value = draft.title || '';
      if (!reloading) el('draft-content').value = draft.content;
      el('save').textContent = draft.append ? '确认追加' : '确认保存';
      el('edit-label').textContent = draft.append ? '本次新增' : '内容';
      el('rebase').hidden = true;
      el('draft-error').hidden = !reloading;
      if (reloading) el('draft-error').textContent = '已载入最新原文，请重新确认。';
      el('images').hidden = !draft.images.length;
      el('image-list').replaceChildren();
      for (const [i, image] of draft.images.entries()) {
        const button = document.createElement('button');
        button.type = 'button';
        const parts = /关键帧-(\d+)-(\d\d)-(\d\d)\./u.exec(image.name);
        const stamp = parts ? parts.slice(Number(parts[1]) ? 1 : 2).join(':') : '';
        const seconds = parts ? Number(parts[1]) * 3600 + Number(parts[2]) * 60 + Number(parts[3]) : null;
        button.textContent = stamp || '画面 ' + (i + 1);
        button.setAttribute('aria-pressed', 'false');
        button.addEventListener('click', async () => {
          const result = await command('frame', { workId: work.id, index: image.index });
          if (!result?.frame || !modal.open || work.id !== seen) return;
          el('still').src = 'data:' + result.frame.type + ';base64,' + result.frame.bytes;
          selectedFrame = { stamp, seconds };
          for (const sibling of el('image-list').children) sibling.setAttribute('aria-pressed', String(sibling === button));
          el('still').alt = '视频关键帧 ' + button.textContent;
          el('still').hidden = el('expand-still').hidden = false;
        });
        el('image-list').append(button);
      }
      if (!modal.open) modal.showModal();
      modal.scrollTop = 0;
    } else if (work.state === 'saved') {
      resetPreview();
      if (tool === work.kind) {
        editor.value = '';
        drafts.delete(tool);
        if (video()) { releaseVideo(); el('video-link').value = ''; }
        el('work-message').textContent = (work.append ? '已追加到 ' : '已保存到 ') + work.path;
        el('work-message').hidden = false;
        if (tool === 'diary') setTimeout(loadCatalog, 0);
      }
    }
  }
  let selectedFrame;
  function clearFrame() {
    const video = el('replay');
    video.pause();
    if (video.hasAttribute('src')) { video.removeAttribute('src'); video.load(); }
    video.hidden = true;
    el('full-still').removeAttribute('src');
  }
  el('expand-still').onclick = () => {
    if (!selectedFrame) return;
    el('frame-time').textContent = '关键帧 ' + selectedFrame.stamp;
    el('full-still').src = el('still').src;
    el('full-still').hidden = false;
    el('play-from-frame').hidden = !objectURL || selectedFrame.seconds == null;
    el('frame-view').showModal();
  };
  el('play-from-frame').onclick = () => {
    if (!objectURL || !selectedFrame) return;
    const video = el('replay');
    video.src = objectURL;
    video.currentTime = selectedFrame.seconds;
    video.hidden = false;
    el('full-still').hidden = el('play-from-frame').hidden = true;
    video.play().catch(() => { /* The native controls remain available. */ });
  };
  el('frame-close').onclick = () => el('frame-view').close();
  el('frame-view').onclose = clearFrame;
  el('prior').ontoggle = () => {
    const text = el('prior').querySelector('pre');
    if (el('prior').open) text.scrollTop = text.scrollHeight;
  };
  el('rebase').onclick = () => command('reload', { workId: seen });
  function backToEditor() {
    if (waiting || current?.state !== 'preview') return;
    const edited = el('draft-content').value !== current.draft.content.replace(/\r\n?/g, '\n') ||
      (!el('title-row').hidden && el('draft-title').value !== (current.draft.title || ''));
    if (edited) el('discard-changes').showModal();
    else void discard();
  }
  el('back').onclick = backToEditor;
  modal.oncancel = event => { event.preventDefault(); backToEditor(); };
  el('keep-editing').onclick = () => el('discard-changes').close();
  el('drop-draft').onclick = () => {
    el('discard-changes').close();
    if (!waiting) void discard();
  };
  el('save').onclick = async () => {
    if (waiting || current?.state !== 'preview') return;
    const payload = { workId: seen, content: el('draft-content').value, confirm: true };
    if (!el('title-row').hidden) payload.title = el('draft-title').value;
    if (!payload.content.trim() || payload.title?.trim() === '') return error('INPUT');
    el('draft-error').hidden = true;
    const result = await command('save', payload);
    if (!result && modal.open && el('draft-error').hidden) {
      el('draft-error').textContent = '正在核对保存结果，请稍候。';
      el('draft-error').hidden = false;
      command('poll');
    }
  };

  const canRecord = () => window.isSecureContext && navigator.mediaDevices?.getUserMedia && window.MediaRecorder;
  function stopMic(cancel) {
    clearInterval(clock);
    const active = recording;
    if (!active) return;
    if (cancel) active.cancel = true;
    if (active.recorder?.state === 'recording') active.recorder.stop();
    for (const track of active.stream?.getTracks() || []) track.stop();
    recording = null;
    el('pick-audio').disabled = false;
    el('record').disabled = false;
  }
  const format = file => {
    const type = file.type.split(';')[0].toLowerCase();
    if (/^audio\/(webm|ogg|mp4|mpeg|wav|x-wav|aac|3gpp)$/.test(type)) return type;
    const ext = file.name.split('.').pop().toLowerCase();
    return { wav: 'audio/wav', aac: 'audio/aac', m4a: 'audio/mp4', mp3: 'audio/mpeg',
      mp4: 'audio/mp4', '3gp': 'audio/3gpp', webm: 'audio/webm', ogg: 'audio/ogg' }[ext];
  };
  function transcribe(blob, type, durationMs = 0) {
    if (!allowed || !media.audio) return;
    if (!type) return error('MEDIA_FORMAT');
    if (!blob.size || blob.size > media.audio.maxBytes || durationMs > media.audio.maxDurationMs) return error('MEDIA_SIZE');
    voice.close();
    upload(blob, { kind: 'audio', type, target: tool, durationMs });
  }
  for (const id of ['audio-file', 'audio-capture']) {
    el(id).onchange = () => {
      const file = el(id).files[0];
      el(id).value = '';
      if (file) transcribe(file, format(file));
    };
  }
  el('voice').onclick = () => {
    const ready = allowed && media.audio;
    el('record').hidden = el('pick-audio').hidden = !ready;
    el('record').textContent = canRecord() ? '开始录音' : '用系统录音';
    el('record').disabled = el('pick-audio').disabled = false;
    el('voice-info').textContent = !allowed ? '请在主机的「连接设备」中勾选「我的设备 · 写作与媒体」，即可在这里转写录音。'
      : !media.audio ? messages.SPEECH_UNAVAILABLE + '可先用键盘自带的听写。'
      : (canRecord() ? '录音结束后发给主机转写，文字将填入输入框。' : '当前浏览器无法直接使用麦克风。可用系统录音或选取已有录音。')
        + '单次最长 ' + Math.round(media.audio.maxDurationMs / 60000) + ' 分钟，最大 ' + Math.round(media.audio.maxBytes / 1048576) + ' MB。';
    voice.showModal();
  };
  el('voice-close').onclick = () => { stopMic(true); voice.close(); };
  voice.oncancel = () => stopMic(true);
  el('pick-audio').onclick = () => el('audio-file').click();
  el('record').onclick = async () => {
    if (!canRecord()) return el('audio-capture').click();
    if (recording) { stopMic(false); return; }
    const active = recording = { cancel: false };
    const grant = generation;
    el('pick-audio').disabled = el('record').disabled = true;
    try {
      const stream = active.stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
      if (active.cancel || !voice.open || generation !== grant) {
        stream.getTracks().forEach(track => track.stop());
        return;
      }
      const chunks = [];
      const recorder = active.recorder = new MediaRecorder(stream);
      const started = performance.now();
      const limit = media.audio.maxDurationMs;
      let size = 0;
      recorder.ondataavailable = ({ data }) => {
        if (active.cancel || !data.size) return;
        size += data.size;
        if (size > media.audio.maxBytes) { stopMic(true); error('MEDIA_SIZE'); return; }
        chunks.push(data);
      };
      recorder.onerror = () => { stopMic(true); error('SPEECH'); };
      recorder.onstop = () => {
        if (active.cancel || generation !== grant) return;
        if (recording === active) stopMic(false);
        const type = (recorder.mimeType || chunks[0]?.type || '').split(';')[0];
        transcribe(new Blob(chunks, { type }), type, Math.min(limit, Math.round(performance.now() - started)));
      };
      recorder.start(1000);
      el('record').disabled = false;
      el('record').textContent = '停止并转写';
      el('voice-info').textContent = '正在录音…';
      clock = setInterval(() => {
        const elapsed = performance.now() - started;
        el('voice-info').textContent = '正在录音 · ' + Math.floor(elapsed / 1000) + ' 秒';
        if (elapsed >= limit - 250) stopMic(false);
      }, 250);
    } catch {
      if (active.cancel) return;
      stopMic(true);
      el('voice-info').textContent = '无法开始录音，请允许麦克风访问，或选择已有录音。';
    }
  };
  window.addEventListener('pagehide', () => stopMic(true));
  return { writing, grant, receive, sync, catalog, error, submit, accepts, running, close, seen: () => seen };
}
