import { mountWriting, presentWritingDraft } from './knowledge-writing.js?v=3';
import { mountDevicePanel } from './device-panel.js?v=4';
import { mountWorkspace } from './workspace.js?v=1';
import { studyLesson } from './knowledge-lesson.js?v=2';
import { mountKnowledgeImport } from './study-plan/knowledge-import.js?v=20260922-2';
import { mountInventory } from './knowledge-inventory.js?v=2';
import { attachAnswerPreview, previewAnswer } from './knowledge-answer.js?v=2';
import { recordedAnswer } from './knowledge-review-format.js?v=2';
import { mountReview } from './knowledge-review.js?v=2';
import { enhanceSourceLinks, createSourcePreview } from './knowledge-sources.js?v=20261230-images';
import { filesFromClipboard } from './knowledge-clipboard.js?v=1';

const state = {
  session: null,
  status: null,
  kind: 'qa',
  busy: false,
  taskId: null,
  conversationId: null,
  conversations: [],
  attachments: [],
  uploadRequest: null,
  assistantText: '',
  assistantNode: null,
  processCard: null,
  processSummary: null,
  processList: null,
  processLastKey: '',
  processGenerating: false,
  source: null,
  draft: null,
  recognition: null,
  voiceMode: 'none',
  listening: false,
  voiceStopRequested: false,
  voiceBase: '',
  voiceTranscript: '',
  mediaRecorder: null,
  mediaStream: null,
  mediaChunks: [],
  mediaStartedAt: 0,
  mediaTimer: null,
  transcribing: false,
  formErrorTimer: null,
  searchController: null,
  searchRequestId: 0,
};

const elements = {
  gate: document.querySelector('#knowledge-gate'),
  gateTitle: document.querySelector('#knowledge-gate-title'),
  gateMessage: document.querySelector('#knowledge-gate-message'),
  gateLink: document.querySelector('#knowledge-gate-link'),
  retry: document.querySelector('#knowledge-retry'),
  loginForm: document.querySelector('#knowledge-login-form'),
  username: document.querySelector('#knowledge-username'),
  password: document.querySelector('#knowledge-password'),
  loginError: document.querySelector('#knowledge-login-error'),
  app: document.querySelector('#knowledge-app'),
  sidebar: document.querySelector('.knowledge-sidebar'),
  sidebarToggle: document.querySelector('#knowledge-sidebar-toggle'),
  sidebarDetails: document.querySelector('#knowledge-sidebar-details'),
  modes: document.querySelector('#knowledge-modes'),
  model: document.querySelector('#knowledge-model'),
  effortField: document.querySelector('#knowledge-effort-field'),
  effortControl: document.querySelector('.knowledge-effort-control'),
  effort: document.querySelector('#knowledge-effort'),
  modelDescription: document.querySelector('#knowledge-model-description'),
  taskModeField: document.querySelector('#knowledge-task-mode-field'),
  taskMode: document.querySelector('#knowledge-task-mode'),
  taskModeSegmented: document.querySelector('#knowledge-task-mode-segmented'),
  taskModeOptions: document.querySelector('#knowledge-task-mode-options'),
  taskModeDescription: document.querySelector('#knowledge-task-mode-description'),
  dateField: document.querySelector('#knowledge-date-field'),
  date: document.querySelector('#knowledge-date'),
  videoOutputField: document.querySelector('#knowledge-video-output-field'),
  videoOutput: document.querySelector('#knowledge-video-output'),
  webField: document.querySelector('#knowledge-web-field'),
  webSearch: document.querySelector('#knowledge-web-search'),
  find: document.querySelector('#knowledge-find'),
  findDialog: document.querySelector('#knowledge-find-dialog'),
  list: document.querySelector('#knowledge-list'),
  searchPanel: document.querySelector('#knowledge-search-panel'),
  searchForm: document.querySelector('#knowledge-search-form'),
  searchInput: document.querySelector('#knowledge-search-input'),
  searchResults: document.querySelector('#knowledge-search-results'),
  clearSearch: document.querySelector('#knowledge-clear-search'),
  newConversation: document.querySelector('#knowledge-new-conversation'),
  clearHistory: document.querySelector('#knowledge-clear-history'),
  conversationList: document.querySelector('#knowledge-conversation-list'),
  stateDot: document.querySelector('#knowledge-state-dot'),
  stateTitle: document.querySelector('#knowledge-state-title'),
  stateMessage: document.querySelector('#knowledge-state-message'),
  stop: document.querySelector('#knowledge-stop'),
  transcript: document.querySelector('#knowledge-transcript'),
  form: document.querySelector('#knowledge-form'),
  compactContext: document.querySelector('.knowledge-composer-context'),
  compactKind: document.querySelector('#knowledge-kind-compact'),
  compactKindValue: document.querySelector('#knowledge-kind-compact-value'),
  compactTaskMode: document.querySelector('#knowledge-task-mode-compact'),
  compactTaskModeValue: document.querySelector('#knowledge-task-mode-compact-value'),
  compactModel: document.querySelector('#knowledge-model-compact'),
  compactModelValue: document.querySelector('#knowledge-model-compact-value'),
  compactEffort: document.querySelector('#knowledge-effort-compact'),
  compactEffortValue: document.querySelector('#knowledge-effort-compact-value'),
  compactMenu: document.querySelector('#knowledge-compact-menu'),
  prompt: document.querySelector('#knowledge-prompt'),
  attachments: document.querySelector('#knowledge-attachments'),
  attachmentInput: document.querySelector('#knowledge-attachment-input'),
  attachmentHelp: document.querySelector('#knowledge-attachment-help'),
  attach: document.querySelector('#knowledge-attach'),
  mic: document.querySelector('#knowledge-mic'),
  cancel: document.querySelector('#knowledge-cancel'),
  send: document.querySelector('#knowledge-send'),
  error: document.querySelector('#knowledge-error'),
  draftDialog: document.querySelector('#knowledge-draft-dialog'),
  draftForm: document.querySelector('#knowledge-draft-form'),
  draftTitleField: document.querySelector('#knowledge-draft-title-field'),
  draftTitle: document.querySelector('#knowledge-draft-title'),
  draftTarget: document.querySelector('#knowledge-draft-target'),
  draftContent: document.querySelector('#knowledge-draft-content'),
  draftRendered: document.querySelector('#knowledge-draft-rendered'),
  draftError: document.querySelector('#knowledge-draft-error'),
  draftClose: document.querySelector('#knowledge-draft-close'),
  discardDraft: document.querySelector('#knowledge-discard-draft'),
  saveDraft: document.querySelector('#knowledge-save-draft'),
  sourceDialog: document.querySelector('#knowledge-source-dialog'),
  sourceTitle: document.querySelector('#knowledge-source-title'),
  sourcePath: document.querySelector('#knowledge-source-path'),
  sourceContent: document.querySelector('#knowledge-source-content'),
  sourceClose: document.querySelector('#knowledge-source-close'),
  toast: document.querySelector('#knowledge-toast'),
};

const workspace = mountWorkspace(elements, growPrompt);
const motionTimers = new WeakMap();
const motionFrames = new WeakMap();

function stopOneShotMotion(element, className) {
  if (!element) return;
  const previousFrame = motionFrames.get(element);
  const previousTimer = motionTimers.get(element);
  if (previousFrame !== undefined) window.cancelAnimationFrame(previousFrame);
  if (previousTimer !== undefined) window.clearTimeout(previousTimer);
  element.classList.remove(className);
  motionFrames.delete(element);
  motionTimers.delete(element);
}

function playOneShotMotion(element, className, duration = 280) {
  if (!element) return;
  stopOneShotMotion(element, className);
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
  const frame = window.requestAnimationFrame(() => {
    motionFrames.delete(element);
    element.classList.add(className);
    const timer = window.setTimeout(() => {
      element.classList.remove(className);
      motionTimers.delete(element);
    }, duration);
    motionTimers.set(element, timer);
  });
  motionFrames.set(element, frame);
}

function dispatchUserChange(select, origin) {
  const event = new Event('change', { bubbles: true });
  event.knowledgeUserInitiated = true;
  event.knowledgeChangeOrigin = origin;
  select.dispatchEvent(event);
}

function userInitiatedChange(event) {
  return event.isTrusted || event.knowledgeUserInitiated === true;
}

function commitTaskModeMotion(element, commit) {
  stopOneShotMotion(element, 'is-switching');
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
    commit();
    return;
  }
  void element.offsetWidth;
  element.classList.add('is-switching');
  commit();
  const timer = window.setTimeout(() => {
    element.classList.remove('is-switching');
    motionTimers.delete(element);
  }, 480);
  motionTimers.set(element, timer);
}

const kindCopy = {
  qa: {
    title: '知识问答',
    placeholder: '向知识库提问……',
    state: '输入问题后，系统会先筛选候选，再由 Agent 搜索全库核验来源。',
  },
  diary: {
    title: '日记模式',
    heading: '记下今天的事',
    placeholder: '今天有什么想留下来的？',
    state: '选一个模板，写下这一刻。当天已有日记时，确认后只在末尾追加。',
  },
  plan: {
    title: '计划模式',
    heading: '安排一天的任务',
    placeholder: '说说当天要完成的任务、时间安排和备注……',
    state: '写下待办事项和时间，AI 会整理成任务清单。确认后才会写入 Obsidian。',
  },
  scratch: {
    title: '随心记模式',
    heading: '记下一个想法',
    placeholder: '记录刚学到的内容，也可以添加图片、PDF或文本文件……',
    state: '选一个模板，写下刚学到的内容。可以自己编辑，也可以让 AI 整理成笔记。',
  },
  video: {
    title: '视频整理模式',
    heading: '给视频做笔记',
    placeholder: '粘贴公开视频链接，或上传视频后补充整理要求……',
    state: '上传视频或粘贴公开链接，AI 会根据画面和语音转写生成带时间轴的笔记。处理后会删除原视频。',
  },
};

function hasModel() {
  return state.status?.models?.some(model => model.available !== false);
}

function welcomeMarkup() {
  const settings = `/admin-config.html?knowledgeBaseId=${encodeURIComponent(knowledgeBaseId)}`;
  if (state.kind !== 'qa') {
    const mode = kindCopy[state.kind];
    return `<h2>${mode.heading}</h2><p>${mode.state}</p>
      ${hasModel() ? '' : `<p>${writingMode() ? '自己写无需连接模型。' : '生成草稿需要可用模型。'}<a href="${settings}">配置模型连接</a></p>`}`;
  }
  const sample = new URL(location.href).searchParams.get('sample') === 'review';
  const heading = sample ? (hasModel() ? '问问这三篇笔记' : '试读一次 AI 问答') : hasModel() ? '问问你的笔记' : '先找一段原文';
  if (sample) {
    const connected = hasModel();
    return `<h2>${heading}</h2>
      <p>${connected ? '在下方输入问题，或选一个例子。回答里的引用可以点开核对。' :
        '先点引用核对原句。下方可以直接搜索笔记。'}</p>
      ${connected ? `<div class="knowledge-suggestions study-questions">
        <button type="button" data-study-question>让 AI 总结长文时，等第一个字特别慢。开投机解码有用吗？</button>
        <button type="button" data-prompt="有了 KV Cache，为什么还要投机解码？">有了 KV Cache，为什么还要投机解码？</button>
      </div>` : ''}
      <div data-study-replay></div>
      <div class="knowledge-ranges study-tools">
        <button type="button" data-sample-search>搜原文「投机解码」</button>
        <button type="button" data-range="全部">查看三篇笔记</button>
      </div>
      <p class="knowledge-process-note">示例改编自技术学习笔记。回放和原文搜索均不调用模型。</p>`;
  }
  return `<h2>${heading}</h2>
    <p>${hasModel() ? 'AI 会在选中的知识库里查找资料。点开引文，核对原话或把它摘录到回顾。'
      : `搜索笔记，摘录原文，导出 Markdown 回顾。想让 AI 回答？<a href="${settings}">连接模型</a>`}</p>
    ${hasModel() ? `<div class="knowledge-suggestions">
      <button type="button" data-prompt="从最近的学习笔记里挑一个概念，用自己的话解释，再举一个笔记里的例子。找不到例子时请直接说明。">复习最近学过的概念</button>
      <button type="button" data-prompt="请根据本周的笔记回顾我的进展，区分已完成、进行中和仅计划。也说说哪些材料还没读完。">回顾本周进展</button>
      <button type="button" data-prompt="请从最近的笔记中找出还没解决的问题。接下来可以试什么？">找出待解决的问题</button>
    </div>` : ''}
    <div class="knowledge-start">
      <strong>按修改时间找笔记</strong>
      <div class="knowledge-ranges">
        <button type="button" data-range="本周">本周</button>
        <button type="button" data-range="上周">上周</button>
        <button type="button" data-range="全部">全部笔记</button>
      </div>
    </div>
    <p class="knowledge-process-note">按北京时间列出 Markdown 清单，保留在当前库的历史中。不会读取正文或调用模型。</p>`;
}

function selectedOptionLabel(select) {
  return select.selectedOptions[0]?.textContent || select.value;
}

function selectedModel() {
  return state.status?.models?.find((item) => item.id === elements.model.value);
}

function taskModeDefinitions() {
  const modes = state.status?.taskModes;
  return Array.isArray(modes) && modes.length
    ? modes
    : [{ id: 'normal', label: '普通', description: '默认任务模式。' }];
}

function selectedTaskMode() {
  return taskModeDefinitions().find((item) => item.id === elements.taskMode.value);
}

function syncTaskModeVisualState(options = {}) {
  const modes = taskModeDefinitions();
  const value = selectedTaskMode()?.id || modes[0]?.id || 'normal';
  const index = Math.max(0, modes.findIndex((item) => item.id === value));
  const disabled = state.busy || state.kind !== 'qa' || modes.length < 2;
  const previous = elements.taskModeSegmented?.dataset.taskMode || '';
  if (elements.taskModeSegmented) {
    const commit = () => {
      elements.taskModeSegmented.dataset.taskMode = value;
      elements.taskModeSegmented.style.setProperty('--kb-task-mode-count', String(Math.max(1, modes.length)));
      elements.taskModeSegmented.style.setProperty('--kb-task-mode-index', String(index));
    };
    if (options.animate && previous && previous !== value) commitTaskModeMotion(elements.taskModeSegmented, commit);
    else {
      stopOneShotMotion(elements.taskModeSegmented, 'is-switching');
      commit();
    }
    elements.taskModeSegmented.setAttribute('aria-disabled', String(disabled));
    elements.taskModeSegmented.querySelectorAll('[data-task-mode]').forEach((button) => {
      const selected = button.dataset.taskMode === value;
      button.setAttribute('aria-checked', String(selected));
      button.tabIndex = selected ? 0 : -1;
      button.disabled = disabled;
    });
  }
  elements.taskModeField?.setAttribute('aria-disabled', String(disabled));
  elements.compactTaskMode.dataset.taskMode = value;
  if (options.animate && previous && previous !== value) {
    if (options.compact) playOneShotMotion(elements.compactTaskMode, 'is-changing', 340);
    else stopOneShotMotion(elements.compactTaskMode, 'is-changing');
  } else if (!options.animate) {
    stopOneShotMotion(elements.compactTaskMode, 'is-changing');
  }
}

function renderTaskModeOptions() {
  if (!elements.taskModeOptions) return;
  elements.taskModeOptions.replaceChildren(...taskModeDefinitions().map((item) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'knowledge-task-mode-option';
    button.setAttribute('role', 'radio');
    button.dataset.taskMode = item.id;
    button.textContent = item.label;
    return button;
  }));
  syncTaskModeVisualState();
}

function updateTaskModeUi(options = {}) {
  const qa = state.kind === 'qa';
  if (!qa) elements.taskMode.value = 'normal';
  if (!selectedTaskMode()) elements.taskMode.value = taskModeDefinitions()[0]?.id || 'normal';
  elements.taskMode.disabled = state.busy || !qa || taskModeDefinitions().length < 2;
  elements.compactTaskMode.hidden = !qa;
  elements.compactTaskMode.disabled = state.busy || !qa || taskModeDefinitions().length < 2;
  const taskMode = selectedTaskMode();
  elements.taskModeDescription.textContent = qa
    ? taskMode?.description || ''
    : '当前功能固定使用普通任务模式。';
  syncTaskModeVisualState(options);
}

function effortDefinition(id) {
  return state.status?.efforts?.find((item) => item.id === id);
}

function refreshModelOptionLabels() {
  const compact = window.matchMedia?.('(max-width: 760px)').matches;
  for (const option of elements.model.options) {
    const model = state.status?.models?.find((item) => item.id === option.value);
    if (model) option.textContent = compact ? model.shortLabel || model.label : model.label;
  }
}

function updateModelDescription() {
  const model = selectedModel();
  if (!model) {
    elements.model.title = '';
    elements.modelDescription.textContent = '';
    return;
  }
  const capability = model.capabilityVerified === false
    ? '思考档位依据供应商配置；以连接检查和实际请求结果为准。'
    : '';
  elements.model.title = model.actualModel || model.label;
  elements.modelDescription.textContent = [
    `实际模型 ID：${model.actualModel}`,
    capability,
  ].filter(Boolean).join(' · ');
}

function syncEffortVisualState(options = {}) {
  const value = elements.effort.value || 'default';
  const previous = elements.effortField?.dataset.effort || '';
  if (elements.effortField) elements.effortField.dataset.effort = value;
  elements.compactEffort.dataset.effort = value;
  if (options.animate && previous && previous !== value) {
    playOneShotMotion(elements.effortControl || elements.effortField, 'is-changing', 260);
    if (options.compact) playOneShotMotion(elements.compactEffort, 'is-changing', 260);
    else stopOneShotMotion(elements.compactEffort, 'is-changing');
  } else {
    stopOneShotMotion(elements.effortControl || elements.effortField, 'is-changing');
    stopOneShotMotion(elements.compactEffort, 'is-changing');
  }
}

function updateEffortOptions(preferredValue, options = {}) {
  const model = selectedModel();
  if (!model) {
    elements.effort.replaceChildren();
    updateModelDescription();
    syncEffortVisualState();
    return;
  }
  const effortIds = Array.isArray(model.efforts) && model.efforts.length
    ? model.efforts
    : [model.defaultEffort || 'default'];
  elements.effort.replaceChildren(...effortIds.map((id) => {
    const effort = effortDefinition(id) || { id, label: id };
    const option = document.createElement('option');
    option.value = effort.id;
    option.textContent = effort.id === model.defaultEffort && effortIds.length > 1
      ? `${effort.label}（默认）`
      : effort.label;
    return option;
  }));
  const preferred = String(preferredValue || '');
  elements.effort.value = effortIds.includes(preferred) ? preferred : model.defaultEffort;
  updateModelDescription();
  syncEffortVisualState(options);
}

function syncCompactSettingLabels() {
  elements.compactKindValue.textContent = kindCopy[state.kind].title.replace(/模式$/, '');
  elements.compactTaskModeValue.textContent = selectedTaskMode()?.label || '普通';
  elements.compactTaskMode.dataset.taskMode = selectedTaskMode()?.id || 'normal';
  const model = selectedModel();
  elements.compactModelValue.textContent = model?.shortLabel || model?.label || selectedOptionLabel(elements.model);
  elements.compactEffortValue.textContent = selectedOptionLabel(elements.effort);
  elements.compactEffort.dataset.effort = elements.effort.value || 'default';
}

function compactSettingOptions(setting) {
  if (setting === 'kind') {
    return Object.entries(kindCopy).map(([value, copy]) => ({
      value,
      label: copy.title.replace(/模式$/, ''),
      selected: value === state.kind,
    }));
  }
  const select = setting === 'model'
    ? elements.model
    : setting === 'taskMode'
      ? elements.taskMode
      : elements.effort;
  return [...select.options].map((option) => ({
    value: option.value,
    label: setting === 'model'
      ? state.status?.models?.find((item) => item.id === option.value)?.shortLabel || option.textContent
      : option.textContent,
    selected: option.selected,
  }));
}

function closeCompactMenu() {
  elements.compactMenu.hidden = true;
  elements.compactMenu.replaceChildren();
  delete elements.compactMenu.dataset.setting;
  elements.compactContext.querySelectorAll('[aria-expanded="true"]').forEach((button) => {
    button.setAttribute('aria-expanded', 'false');
  });
}

function openCompactMenu(setting) {
  if (state.busy) return;
  if (!elements.compactMenu.hidden && elements.compactMenu.dataset.setting === setting) {
    closeCompactMenu();
    return;
  }
  closeCompactMenu();
  const options = compactSettingOptions(setting);
  elements.compactMenu.replaceChildren(...options.map((option) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.role = 'option';
    button.dataset.value = option.value;
    button.setAttribute('aria-selected', String(option.selected));
    button.textContent = option.label;
    return button;
  }));
  elements.compactMenu.dataset.setting = setting;
  const names = { kind: '选择模式', taskMode: '选择任务模式', model: '选择模型', effort: '选择思考强度' };
  elements.compactMenu.setAttribute('aria-label', names[setting] || '输入设置选项');
  elements.compactMenu.hidden = false;
  elements.compactContext.querySelector(`[data-compact-setting="${setting}"]`)
    ?.setAttribute('aria-expanded', 'true');
}

function chooseCompactSetting(setting, value) {
  if (setting === 'kind') {
    setKind(value);
  } else {
    const select = setting === 'model'
      ? elements.model
      : setting === 'taskMode'
        ? elements.taskMode
        : elements.effort;
    select.value = value;
    dispatchUserChange(select, 'compact');
  }
  syncCompactSettingLabels();
  closeCompactMenu();
  window.requestAnimationFrame(() => elements.prompt.focus({ preventScroll: true }));
}

let knowledgeBaseId = new URL(location.href).searchParams.get('knowledgeBaseId') || '';
function knowledgeUrl(value) {
  const url = new URL(value, location.origin);
  if (knowledgeBaseId && url.pathname.startsWith('/api/knowledge/')) url.searchParams.set('knowledgeBaseId', knowledgeBaseId);
  return `${url.pathname}${url.search}${url.hash}`;
}
function showKnowledgeConfiguration(status) {
  knowledgeBaseId = status.knowledgeBaseId || knowledgeBaseId;
  const appName = status.appName || 'Second Mind';
  document.title = appName;
  document.querySelector('.knowledge-heading h1').textContent = appName;
  for (const link of document.querySelectorAll('a[href^="/admin-config.html"]')) {
    link.href = `/admin-config.html?knowledgeBaseId=${encodeURIComponent(knowledgeBaseId)}`;
  }
  const selector = document.querySelector('#knowledge-base-select');
  selector.replaceChildren(...(status.knowledgeBases || []).map((kb) => {
    const option = document.createElement('option');
    option.value = kb.knowledgeBaseId;
    option.textContent = kb.name;
    option.selected = kb.knowledgeBaseId === knowledgeBaseId;
    option.disabled = kb.status !== 'ready';
    return option;
  }));
  selector.closest('label').hidden = !selector.options.length;
  selector.onchange = () => {
    const url = new URL(location.href);
    url.searchParams.delete('sample');
    url.searchParams.set('knowledgeBaseId', selector.value);
    // A cancelled navigation must leave the visible vault and active API scope in sync.
    selector.value = knowledgeBaseId;
    location.assign(url);
  };
}

function api(path, options = {}) {
  const method = String(options.method || 'GET').toUpperCase();
  const headers = new Headers(options.headers || {});
  if (!['GET', 'HEAD'].includes(method)) headers.set('x-vaultmind-request', '1');
  if (options.body && !headers.has('content-type')) headers.set('content-type', 'application/json');
  return fetch(knowledgeUrl(path), { credentials: 'same-origin', ...options, method, headers }).then(async (response) => {
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      const rawCode = payload.error || payload.code;
      const code = typeof rawCode === 'string' && /^[A-Z][A-Z0-9_]{0,79}$/.test(rawCode) ? rawCode : '';
      const fallback = ['EPERM', 'EACCES'].includes(code)
        ? '操作系统拒绝了文件访问。请检查知识库和应用数据目录的访问权限。'
        : '服务暂时无法完成请求。';
      const message = payload.message && payload.message !== 'The server could not complete this request.'
        ? payload.message : `${fallback}（HTTP ${response.status}${code ? `，${code}` : ''}）`;
      const error = new Error(message);
      error.status = response.status;
      error.code = code;
      throw error;
    }
    return payload;
  });
}

function uploadVideo(file) {
  return new Promise((resolve, reject) => {
    const query = new URLSearchParams({ name: file.name, type: file.type || 'video/mp4' });
    const request = new XMLHttpRequest();
    state.uploadRequest = request;
    request.open('POST', knowledgeUrl(`/api/knowledge/video-uploads?${query}`));
    request.withCredentials = true;
    request.setRequestHeader('x-vaultmind-request', '1');
    request.setRequestHeader('content-type', file.type || 'application/octet-stream');
    request.upload.addEventListener('progress', (event) => {
      if (!event.lengthComputable) return;
      const percent = Math.min(100, Math.round(event.loaded / event.total * 100));
      setStatus('working', `正在上传视频 ${percent}%`, `${formatBytes(event.loaded)} / ${formatBytes(event.total)}`);
      appendProcessStep('正在上传视频', `${percent}% · ${formatBytes(event.loaded)} / ${formatBytes(event.total)}`, 'video-upload');
    });
    request.addEventListener('load', () => {
      state.uploadRequest = null;
      let payload = {};
      try { payload = JSON.parse(request.responseText || '{}'); } catch {}
      if (request.status >= 200 && request.status < 300) resolve(payload);
      else reject(new Error(payload.message || `视频上传失败（${request.status}）`));
    });
    request.addEventListener('error', () => {
      state.uploadRequest = null;
      reject(new Error('视频上传连接失败。'));
    });
    request.addEventListener('abort', () => {
      state.uploadRequest = null;
      reject(new Error('视频上传已取消。'));
    });
    request.send(file);
  });
}

function firstHttpUrl(value) {
  const match = String(value || '').match(/https?:\/\/[^\s<>"']+/i);
  return match ? match[0].replace(/[，。！？、；：)\]}]+$/u, '') : '';
}

function todayInShanghai() {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(new Date());
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

function applyConfig() {
  const config = window.SITE_CONFIG || {};
  document.querySelectorAll('[data-config]').forEach((node) => {
    const value = config[node.dataset.config];
    if (typeof value === 'string' && value) node.textContent = value;
  });
}

function setGate(title, message, options = {}) {
  elements.gateTitle.textContent = title;
  elements.gateMessage.textContent = message;
  elements.loginForm.hidden = !options.login;
  elements.retry.hidden = !options.retry;
  elements.gateLink.hidden = !options.link;
  elements.gate.hidden = false;
  workspace.leaveConversation();
  elements.app.hidden = true;
  if (options.login) elements.username.focus();
}

function setStatus(kind, title, message) {
  elements.stateDot.className = `knowledge-state-dot ${kind || ''}`.trim();
  elements.stateTitle.textContent = title;
  elements.stateMessage.textContent = message;
}

function setIdleStatus() {
  if (!hasModel()) {
    if (state.kind === 'qa') setStatus('', '本库检索', '未连接模型，可直接搜索和摘录。');
    else setStatus('', '尚未连接模型', '连接模型后可生成草稿。');
    return;
  }
  const message = state.kind === 'qa'
    ? '输入问题后开始检索与核验。'
    : '生成草稿后，可以编辑再保存。';
  setStatus('', '准备就绪', message);
}

function toast(message) {
  elements.toast.textContent = message;
  elements.toast.classList.add('show');
  window.clearTimeout(toast.timer);
  toast.timer = window.setTimeout(() => elements.toast.classList.remove('show'), 2800);
}

function clearFormError() {
  window.clearTimeout(state.formErrorTimer);
  state.formErrorTimer = null;
  elements.error.textContent = '';
}

function setFormError(message, options = {}) {
  clearFormError();
  const text = String(message || '');
  elements.error.textContent = text;
  const clearAfterMs = Number(options.clearAfterMs || 0);
  if (!text || clearAfterMs <= 0) return;
  state.formErrorTimer = window.setTimeout(() => {
    if (elements.error.textContent !== text) return;
    elements.error.textContent = '';
    state.formErrorTimer = null;
    options.onClear?.();
  }, clearAfterMs);
}

function showVoiceError(message) {
  setStatus('error', '口述转写失败', message);
  setFormError(message, {
    clearAfterMs: 4800,
    onClear: () => {
      if (!state.busy && !state.listening && !state.transcribing) {
        setIdleStatus();
      }
    },
  });
  toast(message);
}

function setBusy(value) {
  state.busy = value;
  elements.stop.hidden = !value;
  elements.cancel.hidden = !value;
  elements.send.hidden = value;
  elements.send.disabled = value || (!hasModel() && state.kind !== 'qa' && !writingMode());
  writing.setBusy(value);
  elements.list.disabled = value;
  elements.find.hidden = value || state.kind !== 'qa' || !hasModel();
  document.querySelector('#knowledge-review-open').hidden = value;
  elements.newConversation.disabled = value;
  const visibleConversationCount = state.conversations.filter((conversation) => conversation.kind === state.kind).length;
  elements.clearHistory.disabled = value || visibleConversationCount === 0;
  elements.modes.querySelectorAll('button').forEach((button) => { button.disabled = value; });
  elements.model.disabled = value;
  elements.effort.disabled = value;
  elements.taskMode.disabled = value || state.kind !== 'qa' || taskModeDefinitions().length < 2;
  elements.compactKind.disabled = value;
  elements.compactTaskMode.disabled = value || state.kind !== 'qa' || taskModeDefinitions().length < 2;
  elements.compactModel.disabled = value;
  elements.compactEffort.disabled = value;
  elements.date.disabled = value;
  elements.videoOutput.disabled = value;
  elements.webSearch.disabled = value;
  elements.attach.disabled = value;
  elements.mic.disabled = value || state.transcribing;
  elements.conversationList.querySelectorAll('button').forEach((button) => { button.disabled = value; });
  syncTaskModeVisualState();
}

function knowledgeFileLink(relativePath) {
  return knowledgeUrl(`/api/knowledge/file?path=${encodeURIComponent(relativePath)}`);
}

function openDraftGallery(target, trigger) {
  const frames = Array.from(target.querySelectorAll('button.draft-frame'));
  let index = frames.indexOf(trigger);
  if (index < 0) return;
  const dialog = document.createElement('dialog');
  dialog.className = 'draft-gallery';
  dialog.setAttribute('aria-label', '查看草稿图片');
  const toolbar = document.createElement('div');
  const caption = document.createElement('strong');
  caption.setAttribute('aria-live', 'polite');
  toolbar.append(caption);
  const picture = document.createElement('img');
  function control(label, action) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = label;
    button.addEventListener('click', action);
    toolbar.append(button);
    return button;
  }
  function display(step) {
    index = (index + step + frames.length) % frames.length;
    picture.src = frames[index].querySelector('img').src;
    picture.alt = frames[index].textContent;
    caption.textContent = `${index + 1} / ${frames.length}　${picture.alt}`;
  }
  if (frames.length > 1) {
    control('上一张', () => display(-1));
    control('下一张', () => display(1));
    dialog.addEventListener('keydown', (event) => {
      if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
      event.preventDefault();
      display(event.key === 'ArrowRight' ? 1 : -1);
    });
  }
  const close = control('关闭', () => dialog.close());
  close.autofocus = true;
  dialog.addEventListener('close', () => {
    dialog.remove();
    if (trigger.isConnected) trigger.focus({ preventScroll: true });
  }, { once: true });
  dialog.append(toolbar, picture);
  document.body.append(dialog);
  display(0);
  dialog.showModal();
}

// Generated embeds use the same relative assets/<note>/<file> path before
// and after confirmation. A pending image is served from its draft only.
function noteImageUrl(relativePath, notePath, draft) {
  const name = notePath?.split('/').pop()?.replace(/\.md$/i, '');
  if (!name || !relativePath.startsWith(`assets/${name}/`)) return knowledgeFileLink(relativePath);
  const file = relativePath.slice(`assets/${name}/`.length);
  const index = draft?.attachments?.findIndex((a) => a.kind === 'image' && a.finalName === file) ?? -1;
  if (index >= 0) return knowledgeUrl(`/api/knowledge/drafts/${encodeURIComponent(draft.id)}/images/${index}`);
  return knowledgeFileLink(notePath.slice(0, notePath.lastIndexOf('/') + 1) + relativePath);
}

function showDraftImages(target) {
  for (const image of target.querySelectorAll('img')) {
    const src = image.getAttribute('src') || '';
    if (!src.includes('/api/knowledge/drafts/')) continue;
    const item = image.closest('li');
    if (!item || item.textContent.trim() || item.querySelectorAll('img').length !== 1) continue;
    const name = image.alt.split('/').pop();
    const caption = name.replace(/^关键帧-(\d\d)-(\d\d)-(\d\d)\.jpg$/i, '$1:$2:$3');
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'draft-frame';
    image.alt = '';
    const text = document.createElement('span');
    text.textContent = caption;
    button.setAttribute('aria-haspopup', 'dialog');
    button.setAttribute('aria-label', '放大图片 ' + caption);
    button.addEventListener('click', () => openDraftGallery(target, button));
    function unavailable() {
      button.replaceWith(document.createTextNode(`${caption} · 暂时无法预览`));
    }
    image.addEventListener('error', unavailable, { once: true });
    item.classList.add('draft-frame-item');
    image.replaceWith(button);
    button.append(image, text);
    if (image.complete && !image.naturalWidth) unavailable();
  }
  for (const list of target.querySelectorAll('ul')) {
    if (list.children.length && Array.from(list.children).every((item) => item.classList.contains('draft-frame-item'))) {
      list.classList.add('draft-frames');
    }
  }
}

function renderMarkdown(target, source, basePath = '', evidence = {}) {
  if (!window.YuanAgentRenderer?.render) {
    target.textContent = source;
    return;
  }
  if (window.YuanAgentRenderer.render(target, source)) {
    const draft = target === elements.draftRendered ? state.draft : null;
    const fileUrl = (relative) => noteImageUrl(relative, draft?.targetPath || basePath, draft);
    enhanceSourceLinks(target, { basePath, evidence, knowledgeBaseId, conversationId: state.conversationId, fileUrl, onOpen: openSource });
    if (draft) showDraftImages(target);
  }
}

function resetTranscript() {
  workspace.leaveConversation();
  state.assistantNode = null;
  state.assistantText = '';
  state.processCard = null;
  state.processSummary = null;
  state.processList = null;
  state.processLastKey = '';
  state.processGenerating = false;
  elements.transcript.classList.add('is-welcome');
  elements.transcript.innerHTML = `<div class="knowledge-welcome">${welcomeMarkup()}</div>`;
  elements.transcript.scrollTop = 0;
  bindSuggestions();
}

function removeWelcome() {
  const welcome = elements.transcript.querySelector('.knowledge-welcome');
  if (welcome) {
    workspace.leaveConversation();
    welcome.remove();
  }
  elements.transcript.classList.remove('is-welcome');
}

function scrollTranscript() {
  window.requestAnimationFrame(() => {
    elements.transcript.scrollTop = elements.transcript.scrollHeight;
  });
}

function startProcess(title = '正在分析请求') {
  removeWelcome();
  const details = document.createElement('details');
  details.className = 'knowledge-process';
  details.open = true;
  const summary = document.createElement('summary');
  const indicator = document.createElement('span');
  indicator.className = 'knowledge-process-indicator working';
  indicator.setAttribute('aria-hidden', 'true');
  const copy = document.createElement('span');
  copy.className = 'knowledge-process-summary';
  const heading = document.createElement('strong');
  heading.textContent = '执行过程';
  const status = document.createElement('small');
  status.textContent = title;
  copy.append(heading, status);
  summary.append(indicator, copy);
  const body = document.createElement('div');
  body.className = 'knowledge-process-body';
  const privacy = document.createElement('p');
  privacy.textContent = '这里展示可核验的处理步骤和工具调用，不展示模型的隐藏内部推理。';
  const list = document.createElement('ol');
  list.className = 'knowledge-process-list';
  body.append(privacy, list);
  details.append(summary, body);
  elements.transcript.append(details);
  state.processCard = details;
  state.processSummary = status;
  state.processList = list;
  state.processLastKey = '';
  state.processGenerating = false;
  appendProcessStep('分析请求', kindCopy[state.kind].state, 'analysis');
  scrollTranscript();
}

function appendProcessStep(title, detail = '', key = '') {
  if (!state.processCard) startProcess();
  const normalizedKey = key || `${title}:${detail}`;
  let item = state.processList.lastElementChild;
  if (!item || state.processLastKey !== normalizedKey) {
    item = document.createElement('li');
    const marker = document.createElement('span');
    marker.className = 'knowledge-process-step-dot';
    marker.setAttribute('aria-hidden', 'true');
    const copy = document.createElement('div');
    const heading = document.createElement('strong');
    const description = document.createElement('p');
    copy.append(heading, description);
    item.append(marker, copy);
    state.processList.append(item);
    state.processLastKey = normalizedKey;
    if (state.processList.children.length > 40) state.processList.firstElementChild.remove();
  }
  item.querySelector('strong').textContent = title;
  item.querySelector('p').textContent = detail;
  item.querySelector('p').hidden = !detail;
  state.processSummary.textContent = title;
  scrollTranscript();
}

function completeProcess(success, detail = '') {
  if (!state.processCard) return;
  const indicator = state.processCard.querySelector('.knowledge-process-indicator');
  indicator.className = `knowledge-process-indicator ${success ? 'done' : 'error'}`;
  state.processSummary.textContent = success ? '处理完成' : '处理已结束';
  appendProcessStep(success ? '完成回答' : '任务结束', detail, 'complete');
  if (success) state.processCard.open = false;
}

function appendMessage(role, text, options = {}) {
  if (role === 'user') elements.transcript.querySelector('.study-next-question')?.remove();
  removeWelcome();
  const article = document.createElement('article');
  article.className = `knowledge-message ${role}`;
  const label = document.createElement('div');
  label.className = 'knowledge-message-label';
  label.textContent = role === 'user' ? '我' : '知识库助手';
  const content = document.createElement('div');
  content.className = 'knowledge-message-content';
  if (role === 'assistant') renderMarkdown(content, text, '', options.evidence);
  else content.textContent = text;
  article.append(label, content);
  if (options.draftId) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'knowledge-open-draft';
    button.textContent = '打开待确认草稿';
    button.addEventListener('click', () => loadDraft(options.draftId));
    article.append(button);
  }
  elements.transcript.append(article);
  scrollTranscript();
  return content;
}

function appendNotice(message, type = '') {
  removeWelcome();
  const notice = document.createElement('div');
  notice.className = `knowledge-notice ${type}`.trim();
  notice.textContent = message;
  elements.transcript.append(notice);
  scrollTranscript();
}

function installStudyReplay(root) {
  if (!root || !studyLesson.turns.length) return;
  const node = (tag, text) => {
    const el = document.createElement(tag);
    if (text !== undefined) el.textContent = text;
    return el;
  };
  const box = node('details');
  box.className = 'study-replay';
  box.open = !hasModel();
  box.append(node('summary', 'AI 问答实录节选　·　' + studyLesson.model));
  const content = node('div');
  const renderTurn = (i, focus = false) => {
    if (focus) workspace.leaveConversation();
    const turn = studyLesson.turns[i];
    const heading = node('strong', turn.question);
    heading.tabIndex = -1;
    content.replaceChildren(heading);
    for (const block of turn.blocks) {
      const line = node('p', block.text);
      for (const index of block.refs) {
        const reference = turn.sources[index];
        const link = node('button', '[' + (index + 1) + '] ' + reference.file + ' · L' + reference.line);
        link.dataset.replaySource = reference.file;
        link.dataset.row = String(reference.line);
        link.type = 'button';
        link.addEventListener('click', () => openSource(reference.file, '', reference, link));
        line.append(' ', link);
      }
      content.append(line);
    }
    if (studyLesson.turns.length > 1) {
      const action = node('button', i ? '回到第一问' : '看追问　' + studyLesson.turns[1].question);
      action.type = 'button';
      action.className = 'study-followup';
      action.addEventListener('click', () => renderTurn(i ? 0 : 1, true));
      content.append(action);
    }
    const save = node('button', '保存这次问答实录');
    save.type = 'button';
    save.dataset.saveReplay = '';
    save.setAttribute('aria-haspopup', 'dialog');
    save.addEventListener('click', () => {
      const prior = studyLesson.turns.slice(0, i).map(previous => recordedAnswer(previous));
      previewAnswer(save, recordedAnswer(turn), prior);
    });
    content.append(save);
    if (focus) heading.focus();
  };
  renderTurn(0);
  box.append(content, node('small', '实录来自三篇示例笔记。回放和搜索不调用模型，点引用可核对原句。'));
  root.append(box);
}

function bindSuggestions() {
  installStudyReplay(elements.transcript.querySelector('[data-study-replay]'));
  elements.transcript.querySelector('[data-sample-search]')?.addEventListener('click', () => showSearch('投机解码'));
  for (const button of elements.transcript.querySelectorAll('[data-range]')) {
    button.addEventListener('click', () => {
      const range = button.dataset.range;
      const prompt = range === '全部' ? '列出全部笔记' : `列出${range}修改的笔记`;
      startInventory(prompt, { scope: 'markdown' }).catch(error => setFormError(error.message));
    });
  }
  elements.transcript.querySelectorAll('.knowledge-suggestions button').forEach((button) => {
    const question = button.hasAttribute('data-study-question') ? studyLesson.question : button.dataset.prompt;
    button.addEventListener('click', () => suggestPrompt(question || button.textContent.trim()));
  });
}

function suggestPrompt(prompt) {
  if (state.busy) return;
  if (elements.prompt.value.trim() && !confirm('用推荐问题替换当前输入？')) return;
  elements.prompt.value = prompt;
  growPrompt();
  elements.prompt.focus();
}

function offerFollowUp(prompt, evidence) {
  if (!state.assistantNode || state.kind !== 'qa') return;
  const references = Object.values(evidence || {}).filter(p => p?.path && p.quote);
  if (references.length && state.processCard) {
    const files = new Set(references.map(p => p.path));
    state.processSummary.textContent = `引用 ${files.size} 篇笔记 · ${references.length} 处原文`;
  }
  if (prompt !== studyLesson.question || !studyLesson.turns[1] ||
    new URL(location.href).searchParams.get('sample') !== 'review') return;
  const question = studyLesson.turns[1].question;
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'study-next-question';
  button.dataset.suggestion = '';
  button.textContent = '继续追问　' + question + ' →';
  button.addEventListener('click', () => suggestPrompt(question));
  state.assistantNode.parentElement.append(button);
  scrollTranscript();
}

function setKind(kind, reset = true) {
  if (!kindCopy[kind] || state.busy) return;
  const kindChanged = state.kind !== kind;
  state.kind = kind;
  elements.app.dataset.mode = kind;
  clearFormError();
  updateTaskModeUi();
  syncCompactSettingLabels();
  elements.modes.querySelectorAll('[data-kind]').forEach((button) => {
    button.setAttribute('aria-selected', String(button.dataset.kind === kind));
  });
  elements.dateField.hidden = !['diary', 'plan'].includes(kind);
  writing.activate(kind);
  elements.videoOutputField.hidden = kind !== 'video';
  elements.webField.hidden = kind !== 'qa';
  elements.searchPanel.hidden = kind !== 'qa';
  elements.attach.hidden = false;
  const videoMode = kind === 'video';
  elements.attachmentInput.multiple = !videoMode;
  elements.attachmentInput.accept = videoMode
    ? 'video/mp4,video/quicktime,video/webm,video/x-matroska,video/x-msvideo,video/x-flv,video/x-ms-wmv,video/x-m4v,.mp4,.mov,.webm,.mkv,.avi,.flv,.wmv,.m4v'
    : 'image/jpeg,image/png,image/gif,image/webp,application/pdf,text/*,.json,.js,.mjs,.ts,.tsx,.jsx,.py,.c,.cc,.cpp,.cu,.h,.hpp,.java,.rs,.sh,.sql,.yaml,.yml,.toml,.xml,.csv,.log,.md';
  elements.attach.replaceChildren();
  const attachIcon = document.createElement('span');
  attachIcon.setAttribute('aria-hidden', 'true');
  attachIcon.textContent = '＋';
  elements.attach.append(attachIcon, document.createTextNode(videoMode ? ' 上传视频' : ' 添加文件'));
  elements.attachmentHelp.textContent = videoMode
    ? '支持上传或粘贴链接 · 单个最大 1 GB · 最长 2 小时'
    : '支持粘贴 · 最多 8 个 · 单个 5 MB · 总计 15 MB';
  elements.prompt.required = !videoMode && (!writingMode(kind) || hasModel());
  if (videoMode && !state.status?.videoProcessing?.visionModelIds?.includes(elements.model.value)) {
    const visualModel = state.status?.videoProcessing?.visionModelIds?.find((id) => (
      state.status?.models?.some((model) => model.id === id && model.available !== false)
    ));
    if (visualModel) elements.model.value = visualModel;
    updateEffortOptions();
    syncCompactSettingLabels();
  }
  const keywordOnly = !hasModel() && kind === 'qa';
  elements.app.classList.toggle('without-model', !hasModel());
  elements.app.classList.toggle('keyword-only', keywordOnly);
  elements.prompt.placeholder = keywordOnly ? '输入关键词搜索，或输入「列出昨天修改的笔记」后点列清单' : kindCopy[kind].placeholder;
  elements.send.textContent = writingMode(kind) ? (hasModel() ? 'AI 整理' : '自己写')
    : keywordOnly ? '搜原文' : !hasModel() ? '需连接模型' : kind === 'qa' ? '问 AI' : '生成草稿';
  elements.send.disabled = !hasModel() && !keywordOnly && !writingMode(kind);
  elements.app.querySelector('.knowledge-generation-settings').hidden = !hasModel() && !['diary', 'plan'].includes(kind);
  elements.list.hidden = !keywordOnly;
  elements.find.hidden = kind !== 'qa' || !hasModel();
  if (kindChanged) clearAttachments();
  if (reset) {
    state.conversationId = null;
    resetTranscript();
  }
  setIdleStatus();
  renderConversationList();
}

function conversationTime(value) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '' : new Intl.DateTimeFormat('zh-CN', {
    month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
  }).format(date);
}

function renderConversationList() {
  elements.conversationList.replaceChildren();
  const relevant = state.conversations.filter((conversation) => conversation.kind === state.kind);
  elements.clearHistory.disabled = state.busy || relevant.length === 0;
  if (!relevant.length) {
    const empty = document.createElement('p');
    empty.textContent = '这个模式还没有历史记录。';
    elements.conversationList.append(empty);
    return;
  }
  for (const conversation of relevant) {
    const row = document.createElement('div');
    row.className = 'knowledge-conversation-item';
    row.classList.toggle('active', conversation.id === state.conversationId);
    const open = document.createElement('button');
    open.type = 'button';
    open.className = 'knowledge-conversation-open';
    open.innerHTML = `<strong></strong><small></small>`;
    open.querySelector('strong').textContent = conversation.title || '未命名对话';
    open.querySelector('small').textContent = `${conversationTime(conversation.updatedAt)}${conversation.activeTask ? ' · 运行中' : ''}`;
    open.addEventListener('click', () => openConversation(conversation.id));
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'knowledge-conversation-delete';
    remove.textContent = '×';
    remove.title = '删除聊天记录，不删除知识库文件';
    remove.setAttribute('aria-label', `删除“${conversation.title || '未命名对话'}”聊天记录`);
    remove.addEventListener('click', () => deleteConversation(conversation));
    row.append(open, remove);
    elements.conversationList.append(row);
  }
}

async function loadConversations() {
  try {
    const payload = await api('/api/knowledge/conversations');
    state.conversations = payload.conversations || [];
    renderConversationList();
  } catch (error) {
    elements.conversationList.innerHTML = `<p>${error.message}</p>`;
  }
}

async function openConversation(id) {
  if (state.busy) return;
  try {
    const conversation = await api(`/api/knowledge/conversations/${encodeURIComponent(id)}`);
    workspace.collapseSettings();
    setKind(conversation.kind, false);
    state.conversationId = conversation.kind === 'qa' ? conversation.id : null;
    elements.taskMode.value = conversation.kind === 'qa' ? conversation.taskMode || 'normal' : 'normal';
    if (!selectedTaskMode()) elements.taskMode.value = 'normal';
    updateTaskModeUi();
    if (!conversation.inventoryOnly) elements.model.value = conversation.model;
    const unavailable = !conversation.inventoryOnly && (!selectedModel() || selectedModel().available === false);
    updateEffortOptions(conversation.effort);
    elements.webSearch.checked = Boolean(conversation.webSearch);
    syncCompactSettingLabels();
    resetTranscript();
    let precedingQuestion = '';
    for (const message of conversation.messages || []) {
      if (message.role === 'user') precedingQuestion = message.text;
      const names = message.role === 'user' && message.attachments?.length
        ? `\n\n附件：${message.attachments.join('、')}` : '';
      const content=appendMessage(message.role, `${message.text}${names}`, { draftId: message.draftId, evidence: message.evidence });
      if (message.role === 'assistant' && !message.inventoryId) {
        showRelatedImages(content, message.relatedImages);
        attachAnswerPreview(content, state.conversationId, precedingQuestion, message.text, message.evidence);
        precedingQuestion = '';
      }
      if (message.inventoryId) showInventory(content, message.inventoryId, conversation.id);
    }
    setStatus(unavailable ? 'error' : '', conversation.title, unavailable
      ? '历史记录已保留；该模型当前不可用，请新建对话。'
      : conversation.kind === 'qa' && hasModel() ? '已恢复对话，可以继续追问。' : '已打开历史记录。');
    renderConversationList();
    if (conversation.activeTask) { setBusy(true); connectTask(conversation.activeTask.id, precedingQuestion); }
  } catch (error) {
    toast(error.message);
  }
}

async function deleteConversation(conversation) {
  if (state.busy || !window.confirm(`删除聊天记录“${conversation.title}”吗？知识库文件不会被删除。`)) return;
  try {
    await api(`/api/knowledge/conversations/${encodeURIComponent(conversation.id)}`, { method: 'DELETE' });
    if (state.conversationId === conversation.id) {
      state.conversationId = null;
      resetTranscript();
    }
    await loadConversations();
    toast('聊天记录已删除，知识库文件未受影响。');
  } catch (error) {
    toast(error.message);
  }
}

async function clearCurrentHistory() {
  if (state.busy) return;
  const relevant = state.conversations.filter((conversation) => conversation.kind === state.kind);
  if (!relevant.length) return;
  const mode = kindCopy[state.kind]?.title || '当前模式';
  const confirmed = window.confirm(
    `清空“${mode}”中的 ${relevant.length} 条历史记录吗？此操作不可撤销，但不会删除知识库文件、已保存笔记或草稿。`,
  );
  if (!confirmed) return;
  elements.clearHistory.disabled = true;
  try {
    const result = await api(
      `/api/knowledge/conversations?kind=${encodeURIComponent(state.kind)}`,
      { method: 'DELETE' },
    );
    state.conversationId = null;
    resetTranscript();
    setIdleStatus();
    await loadConversations();
    toast(`已清空 ${Number(result.deletedCount) || 0} 条“${mode}”历史，知识库文件和草稿未受影响。`);
  } catch (error) {
    toast(error.message);
    renderConversationList();
  }
}

function parseEvent(event) {
  try { return JSON.parse(event.data); } catch { return {}; }
}

elements.list.addEventListener('click', async () => {
  const prompt = elements.prompt.value.trim();
  if (!prompt) {
    setFormError('请输入清单范围，例如「列出昨天修改的笔记」。');
    elements.prompt.focus();
    return;
  }
  try {
    await startInventory(prompt, undefined, state.conversationId);
    if (elements.prompt.value.trim() === prompt) elements.prompt.value = '';
  } catch (error) { setFormError(error.message); }
});

async function startInventory(prompt, inventory, conversationId) {
  if (state.busy) throw new Error('请先等待当前任务结束。');
  clearFormError();
  setBusy(true);
  setStatus('working', '正在列出笔记', '只查文件信息，不调用模型。');
  try {
    const result = await api('/api/knowledge/tasks', { method: 'POST',
      body: JSON.stringify({ kind: 'qa', prompt, inventory, conversationId, requireInventory: true }) });
    state.conversationId = result.conversationId;
    state.assistantNode = null;
    state.assistantText = '';
    appendMessage('user', prompt);
    startProcess('正在扫描文件清单');
    connectTask(result.taskId);
  } catch (error) {
    setBusy(false);
    setIdleStatus();
    throw error;
  }
}

function showInventory(content, id, conversationId) {
  return mountInventory(content, { id, conversationId, api, fileUrl: knowledgeFileLink, openSource,
    onRescan: inventory => startInventory('重新扫描文件清单', inventory, conversationId) });
}

function connectTask(taskId, prompt = '') {
  const evidence = {};
  let respondingModel = '';
  state.taskId = taskId;
  state.source?.close();
  if (!state.processCard) startProcess('正在连接知识库 Agent');
  const source = new EventSource(knowledgeUrl(`/api/knowledge/tasks/${encodeURIComponent(taskId)}/events`));
  state.source = source;
  source.addEventListener('state', (event) => {
    const data = parseEvent(event);
    setStatus('working', '正在处理', data.message || '正在处理本次请求。');
    appendProcessStep('任务已开始', data.message || '正在处理本次请求。', 'task-state');
  });
  source.addEventListener('session', (event) => {
    const data = parseEvent(event);
    respondingModel = typeof data.model === 'string' ? data.model : '';
    const detail = [data.model, data.effort && `Effort ${data.effort}`].filter(Boolean).join(' · ');
    appendProcessStep('模型会话已建立', detail, 'session');
  });
  source.addEventListener('thinking', (event) => {
    const data = parseEvent(event);
    const tokens = Number(data.estimatedTokens) > 0 ? ` · 约 ${data.estimatedTokens} tokens` : '';
    appendProcessStep('正在分析与规划', `${data.message || '正在规划下一步。'}${tokens}`, 'thinking');
  });
  source.addEventListener('activity', (event) => {
    const data = parseEvent(event);
    setStatus('working', data.title || '正在检索', data.message || '');
    const key = data.toolName ? `tool:${data.toolName}:${data.stage || ''}` : '';
    appendProcessStep(data.title || '正在调用工具', data.message || '', key);
  });
  source.addEventListener('diagnostic', (event) => {
    const data = parseEvent(event);
    if (data.message) appendProcessStep('运行信息', data.message.slice(0, 500), 'diagnostic');
  });
  source.addEventListener('warning', (event) => {
    const data = parseEvent(event);
    const message = data.message || '任务正在重试。';
    appendProcessStep(data.title || '服务正在重试', message, data.key || 'warning');
    appendNotice(message);
  });
  let inventoryCard=null;
  source.addEventListener('inventory', (event)=>{
    const data=parseEvent(event);
    appendProcessStep('后端文件清单',`已发现 ${data.discovered}／已处理 ${data.processed} · 不读取正文`,'inventory');
    if(!inventoryCard){
      const existing=elements.transcript.querySelector(`[data-inventory-id="${data.inventoryId}"]`);
      if(!existing){state.assistantNode=appendMessage('assistant','');inventoryCard=showInventory(state.assistantNode,data.inventoryId,data.conversationId);}
    } else if(!['queued','scanning','verifying'].includes(data.status)) inventoryCard.refresh();
  });
  source.addEventListener('text', (event) => {
    const delta = parseEvent(event);
    const text = delta.text || '';
    if (!state.processGenerating) {
      appendProcessStep('正在生成回答', '答案会持续排版，完成后执行过程将自动收起。', 'generating');
      state.processGenerating = true;
    }
    if (!state.assistantNode) {
      state.assistantNode = appendMessage('assistant', '');
      if (respondingModel && state.kind === 'qa') {
        state.assistantNode.previousElementSibling.textContent = '知识库助手 · ' + respondingModel;
      }
    }
    state.assistantText += text;
    Object.assign(evidence, delta.evidence);
    renderMarkdown(state.assistantNode, state.assistantText, '', evidence);
    scrollTranscript();
  });
  source.addEventListener('draft_ready', (event) => {
    state.draft = parseEvent(event);
    clearAttachments();
    openDraft(state.draft);
  });
  source.addEventListener('task_error', (event) => {
    const message = parseEvent(event).message || '知识库任务失败。';
    appendNotice(message, 'error');
    completeProcess(false, message);
    setStatus('error', '任务失败', message);
  });
  source.addEventListener('done', (event) => {
    const data = parseEvent(event);
    if (data.evidence && state.assistantNode && !inventoryCard) {
      renderMarkdown(state.assistantNode, state.assistantText, '', data.evidence);
    }
    source.close();
    state.source = null;
    state.taskId = null;
    setBusy(false);
    completeProcess(data.status === 'completed', data.message || '');
    if (data.status === 'completed' && state.kind === 'qa' && !inventoryCard) {
      showRelatedImages(state.assistantNode, data.relatedImages);
      attachAnswerPreview(state.assistantNode, state.conversationId, prompt, state.assistantText, data.evidence || evidence);
      offerFollowUp(prompt, data.evidence || evidence);
    }
    if (data.status === 'cancelled') setIdleStatus();
    else if (data.status === 'completed' && state.kind === 'qa' && Object.keys(data.evidence || evidence).length) {
      setStatus('', '回答完成', '点开引文核对原话，或在下方继续追问。');
    } else setStatus(data.status === 'completed' ? '' : 'error', data.status === 'completed' ? '任务完成' : '任务结束', data.message || '');
    loadConversations();
  });
  source.onerror = () => {
    if (state.busy) setStatus('working', '正在重新连接', '任务仍在服务器运行，正在恢复事件流。');
  };
}

function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function fileAsBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
    reader.onerror = () => reject(new Error(`无法读取 ${file.name}`));
    reader.readAsDataURL(file);
  });
}

function classifyFile(file) {
  const extension = `.${file.name.split('.').pop()?.toLowerCase() || ''}`;
  const imageTypes = new Set(['image/jpeg', 'image/png', 'image/gif', 'image/webp']);
  const textExtensions = new Set(['.json','.js','.mjs','.ts','.tsx','.jsx','.py','.c','.cc','.cpp','.cu','.h','.hpp','.java','.rs','.sh','.sql','.yaml','.yml','.toml','.xml','.csv','.log','.md','.txt']);
  if (imageTypes.has(file.type)) return { kind: 'image', type: file.type };
  if (file.type === 'application/pdf' || extension === '.pdf') return { kind: 'pdf', type: 'application/pdf' };
  if (file.type.startsWith('text/') || textExtensions.has(extension)) return { kind: 'text', type: file.type || 'text/plain' };
  return null;
}

function classifyVideo(file) {
  const extension = `.${file.name.split('.').pop()?.toLowerCase() || ''}`;
  const extensions = new Set(['.mp4', '.mov', '.webm', '.mkv', '.avi', '.flv', '.wmv', '.m4v']);
  if (!file.type.startsWith('video/') && !extensions.has(extension)) return null;
  return { kind: 'video', type: file.type || 'video/mp4' };
}

async function addAttachments(files, imageRequest = null) {
  if (state.kind === 'video') {
    if (files.length !== 1) throw new Error('视频整理一次只能添加一个视频。');
    const file = files[0];
    const classification = classifyVideo(file);
    if (!classification) throw new Error(`${file.name} 不是支持的视频格式。`);
    const limit = Number(state.status?.videoProcessing?.maxUploadBytes || 1024 * 1024 * 1024);
    if (!file.size || file.size > limit) throw new Error(`${file.name} 为空或超过 1 GB。`);
    state.attachments = [{
      id: crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`,
      name: file.name,
      type: classification.type,
      kind: 'video',
      bytes: file.size,
      file,
    }];
    renderAttachments();
    return;
  }
  const limits = state.status.attachmentLimits;
  if (state.attachments.length + files.length > limits.count) throw new Error('每次最多添加 8 个附件。');
  let total = state.attachments.reduce((sum, item) => sum + item.bytes, 0);
  const prepared = [];
  for (const file of files) {
    const classification = classifyFile(file);
    if (!classification) throw new Error(`${file.name} 暂不支持。`);
    if (file.size > limits.bytesPerAttachment) throw new Error(`${file.name} 超过 5 MB。`);
    total += file.size;
    if (total > limits.totalBytes) throw new Error('附件总大小不能超过 15 MB。');
    prepared.push({
      id: crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`,
      name: file.name,
      type: classification.type,
      kind: classification.kind,
      bytes: file.size,
      data: await fileAsBase64(file),
    });
  }
  if (imageRequest) {
    imageRequest.check();
    prepared[0].sourceModelId = imageRequest.model;
  }
  state.attachments.push(...prepared);
  renderAttachments();
}

function renderAttachments() {
  elements.attachments.replaceChildren();
  elements.attachments.hidden = !state.attachments.length;
  for (const attachment of state.attachments) {
    const row = document.createElement('div');
    row.className = 'knowledge-attachment';
    const name = document.createElement('strong');
    name.textContent = attachment.name;
    const size = document.createElement('small');
    size.textContent = formatBytes(attachment.bytes);
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.textContent = '×';
    remove.addEventListener('click', () => {
      state.attachments = state.attachments.filter((item) => item.id !== attachment.id);
      renderAttachments();
    });
    row.append(name, size, remove);
    elements.attachments.append(row);
  }
}

function clearAttachments() {
  state.attachments = [];
  elements.attachmentInput.value = '';
  renderAttachments();
}

function searchMessage(text, className = '') {
  const message = document.createElement('p');
  message.className = className;
  message.textContent = text;
  return message;
}

function highlightTerms(terms) {
  const normalized = (Array.isArray(terms) ? terms : [])
    .map((term) => String(term || '').trim())
    .filter(Boolean);
  const variants = normalized.flatMap((term) => {
    const date = /^(\d{4})-(\d{2})-(\d{2})$/.exec(term);
    if (!date) return [term];
    const [, year, paddedMonth, paddedDay] = date;
    const month = String(Number(paddedMonth));
    const day = String(Number(paddedDay));
    return [
      term,
      `${year}-${month}-${day}`,
      `${year}/${paddedMonth}/${paddedDay}`,
      `${year}/${month}/${day}`,
      `${year}.${paddedMonth}.${paddedDay}`,
      `${year}.${month}.${day}`,
      `${year}年${paddedMonth}月${paddedDay}日`,
      `${year}年${month}月${day}日`,
    ];
  });
  return [...new Set(variants)]
    .sort((left, right) => right.length - left.length);
}

function foldedDisplayMap(value) {
  let folded = '';
  const starts = [];
  const ends = [];
  let offset = 0;
  for (const symbol of String(value || '')) {
    const start = offset;
    offset += symbol.length;
    const normalized = symbol.normalize('NFKC').toLocaleLowerCase('zh-CN');
    folded += normalized;
    for (let index = 0; index < normalized.length; index += 1) {
      starts.push(start);
      ends.push(offset);
    }
  }
  return { folded, starts, ends };
}

function appendHighlightedText(container, value, rawTerms) {
  const text = String(value || '');
  const terms = highlightTerms(rawTerms);
  if (!text || !terms.length) {
    container.append(document.createTextNode(text));
    return;
  }

  const display = foldedDisplayMap(text);
  const foldedTerms = terms
    .map((term) => term.normalize('NFKC').toLocaleLowerCase('zh-CN'))
    .filter(Boolean);
  let foldedCursor = 0;
  let originalCursor = 0;
  while (foldedCursor < display.folded.length) {
    let next = null;
    for (const term of foldedTerms) {
      let index = display.folded.indexOf(term, foldedCursor);
      while (index >= 0) {
        const end = display.ends[index + term.length - 1];
        if (end > originalCursor) break;
        index = display.folded.indexOf(term, index + 1);
      }
      if (index < 0) continue;
      if (!next || index < next.index || (index === next.index && term.length > next.length)) {
        next = { index, length: term.length };
      }
    }
    if (!next) {
      container.append(document.createTextNode(text.slice(originalCursor)));
      break;
    }
    const originalStart = display.starts[next.index] ?? originalCursor;
    const originalEnd = display.ends[next.index + next.length - 1] ?? originalStart;
    if (originalStart > originalCursor) {
      container.append(document.createTextNode(text.slice(originalCursor, originalStart)));
    }
    const mark = document.createElement('mark');
    mark.className = 'knowledge-search-highlight';
    mark.textContent = text.slice(Math.max(originalCursor, originalStart), originalEnd);
    container.append(mark);
    originalCursor = originalEnd;
    foldedCursor = next.index + next.length;
    while (
      foldedCursor < display.folded.length &&
      display.ends[foldedCursor] <= originalCursor
    ) foldedCursor += 1;
  }
  if (!display.folded.length && text) container.append(document.createTextNode(text));
}

function renderSearchResult(result, mode) {
  const pictures = result.passages?.filter(item => item.basis === 'ocr') || [];
  if (!pictures.length) return renderSearchCard(result, mode);
  const body = result.passages.find(item => item.basis !== 'ocr');
  if (body) renderSearchCard({ ...result, snippet: body.quote, passages: [body] }, mode);
  for (const picture of pictures) {
    renderSearchCard({ ...result, heading: picture.headings?.at(-1) || '', snippet: picture.quote.slice(0, 230), passages: [picture] }, mode);
  }
}

function renderSearchCard(result, mode) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'knowledge-search-result';
  button.dataset.searchMode = mode;
  const terms = result.matchedTerms;
  const title = document.createElement('strong');
  appendHighlightedText(title, result.heading || result.name || result.path, terms);
  const file = document.createElement('small');
  appendHighlightedText(file, result.path, terms);
  button.append(title, file);
  if (result.snippet) {
    const snippet = document.createElement('span');
    appendHighlightedText(snippet, result.snippet, terms);
    button.append(snippet);
  }
  const passage = mode === 'keyword' || mode === 'image-clues' ? result.passages?.[0] : undefined;
  if (passage?.basis === 'ocr') {
    const badge = document.createElement('small');
    badge.className = 'image-text-label';
    badge.textContent = '图片文字 · 第 ' + passage.line + ' 行 · 查看原图';
    if (mode === 'image-clues' && terms?.length) badge.textContent += '　匹配「' + terms.slice(0, 3).join('」「') + '」';
    button.prepend(badge);
  }
  button.addEventListener('click', () => openSource(result.path, passage ? '' : result.heading || '', passage, button));
  elements.searchResults.append(button);
}

let waitingForImages;
function abortSearch() {
  waitingForImages = undefined;
  state.searchController?.abort();
  state.searchController = null;
  state.searchRequestId += 1;
}

function clearSearchResults() {
  abortSearch();
  elements.searchResults.replaceChildren(searchMessage('输入关键词后直接返回候选。'));
  if (elements.clearSearch) elements.clearSearch.disabled = true;
}

function renderSemanticSearchAction(query, partial = false) {
  const empty = document.createElement('div');
  empty.className = 'knowledge-search-empty';
  empty.append(searchMessage(partial ? '已搜索正文和当前可用的图片，索引完成后会自动再查一次。'
    : `未找到包含“${query}”的文件。`));
  const button = document.createElement('button');
  button.type = 'button';
  button.id = 'knowledge-semantic-search';
  button.className = 'knowledge-semantic-search kb-action--secondary';
  if (state.status?.embedding?.enabled !== true) {
    empty.append(searchMessage('试试更短的关键词或文件名。当前库尚无可用的语义索引。'));
    elements.searchResults.append(empty);
    return;
  }
  button.textContent = '尝试语义查找';
  button.addEventListener('click', () => runSearch('semantic', query));
  empty.append(button);
  elements.searchResults.append(empty);
}

async function runSearch(mode = 'keyword', requestedQuery = '', afterIndex = false) {
  const query = String(requestedQuery || elements.searchInput.value).trim();
  if (!query) {
    clearSearchResults();
    return;
  }

  state.searchController?.abort();
  waitingForImages = undefined;
  const requestId = state.searchRequestId + 1;
  state.searchRequestId = requestId;
  const controller = new AbortController();
  state.searchController = controller;
  elements.searchResults.replaceChildren(searchMessage(
    mode === 'image-clues' ? '正在本机按关键词查找图片……'
      : mode === 'semantic' ? '正在查找语义相近的文件……' : '正在严格匹配关键词……',
    'knowledge-search-status',
  ));
  if (elements.clearSearch) elements.clearSearch.disabled = false;

  try {
    const parameters = new URLSearchParams({ q: query, limit: '30', mode });
    if (afterIndex && mode === 'image-clues') parameters.set('afterIndex', '1');
    const payload = await api(`/api/knowledge/search?${parameters}`, { signal: controller.signal });
    if (requestId !== state.searchRequestId) return;
    if (payload?.route !== mode) {
      const error = new Error('快速检索工作进程版本未更新，请重启 Agent Worker 后再试。');
      error.code = 'SEARCH_PROTOCOL_MISMATCH';
      throw error;
    }

    elements.searchResults.replaceChildren();
    const results = Array.isArray(payload.results) ? payload.results : [];
    if (mode === 'semantic') {
      const semanticHeader = document.createElement('div');
      semanticHeader.className = 'knowledge-search-semantic-header';
      const semanticTitle = document.createElement('strong');
      semanticTitle.textContent = '语义推荐';
      semanticHeader.append(
        semanticTitle,
        searchMessage('语义推荐，不代表文件包含原关键词。', 'knowledge-search-semantic-note'),
      );
      elements.searchResults.append(semanticHeader);
      if (!results.length) {
        elements.searchResults.append(searchMessage('没有找到语义相近的文件。'));
        return;
      }
    } else {
      // Even a successful first hit can be partial. A second slide may still
      // be in the OCR queue when a match for the first slide is displayed.
      if (payload.imagesPending && elements.findDialog.open) {
        waitingForImages = { query, requestId, mode };
        void reportImages();
        if (results.length) elements.searchResults.append(searchMessage(
          '仍在识别图片，完成后会自动更新这次搜索。', 'knowledge-search-status'));
      }
      if (mode === 'image-clues') {
        const message = results.length
          ? '按部分词语找到 ' + results.length + ' 张候选图，点开原图核对。按回车可重新搜原文。'
          : payload.imagesPending ? '正在识别图片，完成后会自动更新。'
            : '暂时没有图片匹配。可改用图中的名称、数字或两个以上连续的字。';
        elements.searchResults.append(searchMessage(message, 'image-clue-info'));
      } else if (!results.length) {
        renderSemanticSearchAction(query, payload.imagesPending);
        return;
      }
    }

    for (const result of results) renderSearchResult(result, mode);
  } catch (error) {
    if (error.name === 'AbortError' || requestId !== state.searchRequestId) return;
    const message = mode === 'semantic' && (error.status === 503 || error.code === 'SEMANTIC_SEARCH_UNAVAILABLE')
      ? '语义查找当前不可用，请稍后再试。'
      : error.message;
    elements.searchResults.replaceChildren(searchMessage(message, 'knowledge-search-error'));
  } finally {
    if (requestId === state.searchRequestId) state.searchController = null;
  }
}

const ocrPanel = document.querySelector('#image-text-panel');
const ocrStatus = document.querySelector('#image-text-status');
const ocrDetail = document.querySelector('#image-text-detail');
const ocrToggle = document.querySelector('#image-text-toggle');
const ocrRefresh = document.querySelector('#image-text-refresh');
let ocrTimer, ocrRequest = 0;
async function reportImages(action) {
  clearTimeout(ocrTimer);
  const id = ++ocrRequest;
  const context = knowledgeBaseId;
  ocrRefresh.disabled = ocrToggle.disabled = true;
  try {
    const status = await api('/api/knowledge/image-text', action ? {
      method: 'POST', body: JSON.stringify({ action }),
    } : {});
    if (!elements.findDialog.open || context !== knowledgeBaseId || id !== ocrRequest) return;
    document.querySelector('#image-clue-actions').hidden = !status.enabled;
    const missing = status.failed + status.empty + status.unresolved + status.unreadable;
    ocrStatus.textContent = '图片文字 · ' + (!status.enabled ? '已关闭'
      : status.running ? '正在识别 ' + status.processed + ' / ' + status.total
      : status.issue ? '索引未完成，点此重试'
      : status.total ? '已识别 ' + status.recognized + ' / ' + status.total + ' 张'
      : '本机识别') + (missing ? ' · 有未识别项' : '');
    ocrDetail.textContent = !status.enabled ? '开启后会在本机后台识别，首次处理需要一些时间。'
      : status.running ? '索引尚未完成，部分图片可能暂时搜不到。'
      : '没有识别到文字 ' + status.empty + ' 张，识别失败 ' + status.failed + ' 张，未定位的图片引用 '
        + status.unresolved + ' 处，未读取的笔记 ' + status.unreadable + ' 篇。图片最大 12 MB、2000 万像素，笔记最大 2 MB。';
    document.querySelector('#image-text-actions').hidden = state.session?.user?.role !== 'admin';
    ocrToggle.disabled = false;
    ocrToggle.textContent = status.enabled ? '关闭并清除缓存' : '开启图片文字搜索';
    ocrToggle.dataset.action = status.enabled ? 'disable' : 'enable';
    ocrRefresh.hidden = !status.enabled;
    ocrRefresh.disabled = status.running;
    if (status.running) ocrTimer = setTimeout(() => reportImages(), 1400);
    else if (action === 'disable' || (waitingForImages && !status.enabled)) clearSearchResults();
    else if (waitingForImages) {
      const { query, requestId, mode } = waitingForImages;
      waitingForImages = undefined;
      if (status.enabled && state.searchRequestId === requestId && elements.searchInput.value.trim() === query) {
        void runSearch(mode, query, true);
      }
    }
  } catch {
    if (id !== ocrRequest) return;
    ocrStatus.textContent = '图片文字 · 状态暂不可用';
    ocrRefresh.disabled = ocrToggle.disabled = false;
  }
}
document.querySelector('#image-clue-search').addEventListener('click', () => {
  if (!elements.searchInput.value.trim()) {
    clearSearchResults();
    elements.searchResults.replaceChildren(searchMessage('先输入几个线索，例如图上的名称或数字。', 'image-clue-info'));
    elements.searchInput.focus();
    return;
  }
  void runSearch('image-clues');
});
ocrRefresh.addEventListener('click', () => reportImages('refresh'));
ocrToggle.addEventListener('click', () => reportImages(ocrToggle.dataset.action));
elements.findDialog.addEventListener('close', () => {
  ocrRequest++;
  clearTimeout(ocrTimer);
  ocrPanel.open = false;
  document.querySelector('#image-clue-actions').hidden = true;
  abortSearch();
});
function showSearch(query) {
  elements.findDialog.showModal();
  reportImages();
  if (query) {
    elements.searchInput.value = query;
    runSearch('keyword', query);
  }
  elements.searchInput.focus();
  elements.searchInput.select();
}
elements.find.addEventListener('click', () => showSearch());
elements.findDialog.querySelector('button').addEventListener('click', () => elements.findDialog.close());

const review = mountReview({
  openSource, fileUrl: knowledgeFileLink, today: todayInShanghai,
  exampleNotes: new URL(location.href).searchParams.get('sample') === 'review' ? studyLesson.files : [],
});
function showRelatedImages(answer, pictures) {
  if (!answer || !Array.isArray(pictures) || !pictures.length) return;
  const links = document.createElement('div');
  links.className = 'related-note-images';
  const title = document.createElement('span');
  title.textContent = pictures.some(picture => picture?.agentReviewed)
    ? 'Agent 查阅过的配图，点开核对'
    : pictures.some(picture => picture?.partialMatch)
      ? '仅匹配部分词语，可打开原图核对' : '本机找到的相关配图';
  links.append(title);
  for (const picture of pictures) {
    if (!picture?.path || !picture.imageHash || !Number.isSafeInteger(picture.line)) continue;
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = picture.path.split('/').pop() + ' · 第 ' + picture.line + ' 行';
    button.addEventListener('click', () => openSource(picture.path, '', picture, button));
    links.append(button);
  }
  if (links.childElementCount > 1) answer.append(links);
}

function noteImageAction(blob, evidence, current) {
  if (state.kind !== 'qa' || !hasModel()) return null;
  const model = elements.model.value;
  if (!state.status?.videoProcessing?.visionModelIds?.includes(model)) {
    return { hint: '当前模型可用图片文字。要分析图形，请先切换到支持图片输入的模型。' };
  }
  if (blob.size > state.status.attachmentLimits.bytesPerAttachment) return { hint: '原图超过 5 MB，无法直接加入提问。' };
  const check = () => {
    if (!current() || elements.model.value !== model || state.kind !== 'qa') throw Error('提问或模型已变化，请重新打开原图。');
    if (state.busy) throw Error('请等当前回答完成，再把原图加入提问。');
  };
  return {
    hint: '发出提问时，这张原图会一并发送给 ' + selectedOptionLabel(elements.model) + '。',
    async add() {
      check();
      const suffix = blob.type.split('/')[1];
      const file = new File([blob], '笔记图片-第' + evidence.line + '行.' + suffix, { type: blob.type });
      await addAttachments([file], { model, check });
      elements.sourceDialog.close();
      if (elements.findDialog.open) elements.findDialog.close();
      elements.prompt.focus();
      toast('已加入输入框，原图尚未发送。');
    },
  };
}

const sourcePreview = createSourcePreview({
  imageAction: noteImageAction,
  onText: review.sourceReady,
  dialog: elements.sourceDialog,
  title: elements.sourceTitle,
  pathLabel: elements.sourcePath,
  content: elements.sourceContent,
  fileUrl: knowledgeFileLink,
  imageUrl: passage => knowledgeUrl('/api/knowledge/image-source?' + new URLSearchParams({
    note: passage.path, line: passage.line, image: passage.image, hash: passage.imageHash,
  })),
  resolveUrl: (relativePath) => knowledgeUrl(`/api/knowledge/resolve?path=${encodeURIComponent(relativePath)}`),
  render: renderMarkdown,
  contextKey: () => JSON.stringify([knowledgeBaseId, state.session?.user?.id]),
});

function openSource(relativePath, heading = '', evidence, trigger) {
  if (!relativePath) return;
  workspace.presentSource(trigger);
  return sourcePreview.open(relativePath, heading, evidence);
}

const planImport = mountKnowledgeImport({
  container: document.querySelector('#knowledge-plan-import'), textarea: elements.draftContent, api,
  onError: (message) => { elements.draftError.textContent = message; },
});
elements.draftContent.addEventListener('plan-normalized', () => {
  if (!elements.draftRendered.hidden) renderMarkdown(elements.draftRendered, elements.draftContent.value);
});

async function openLinkedSource() {
  const params = new URLSearchParams(window.location.hash.slice(1));
  if (params.has('source') && state.session?.permissions?.useKnowledge) {
    const source = params.get('source');
    const id = params.get('evidence');
    let entry;
    if (id && params.has('conversation')) {
      try {
        const conversation = await api(`/api/knowledge/conversations/${encodeURIComponent(params.get('conversation'))}`);
        entry = conversation.messages.map((m) => m.evidence?.[id]).find((p) => p?.path === source);
      } catch { /* A deleted conversation can still link to the current note. */ }
      if (new URLSearchParams(window.location.hash.slice(1)).toString() !== params.toString()) return;
    }
    openSource(source, params.get('heading') || '', id ? entry || {} : undefined);
  }
}
window.addEventListener('hashchange', openLinkedSource);

const writing = mountWriting({
  api, dateField: elements.dateField, date: elements.date, today: todayInShanghai,
  contextKey: () => JSON.stringify([knowledgeBaseId, state.session?.user?.id]),
  hasModel, notify: toast,
});

function writingMode(kind = state.kind) {
  return kind === 'diary' || kind === 'scratch';
}

let manualDraft = null;
async function editDirectly() {
  if (state.busy || !writingMode()) return;
  const submitted = elements.prompt.value;
  const files = state.attachments.slice();
  const selection = writing.selection();
  const date = state.kind === 'diary' ? elements.date.value : undefined;
  clearFormError();
  if (manualDraft && manualDraft.submitted === submitted && manualDraft.kind === state.kind
    && manualDraft.date === date && manualDraft.selection.templateId === selection.templateId
    && manualDraft.selection.localTemplate === selection.localTemplate
    && manualDraft.files.length === files.length && files.every((f, i) => f === manualDraft.files[i])
    && Date.parse(manualDraft.draft.expiresAt) > Date.now()) {
    openDraft(manualDraft.draft);
    elements.draftTitle.value = manualDraft.title;
    elements.draftContent.value = manualDraft.content;
    elements.draftContent.focus();
    return;
  }
  setBusy(true);
  elements.cancel.hidden = true;
  elements.stop.hidden = true;
  try {
    const draft = await api('/api/knowledge/writing-drafts', {
      method: 'POST',
      body: JSON.stringify({
        kind: state.kind, prompt: submitted, ...selection, date,
        attachments: files.map(({ name, type, data }) => ({ name, type, data })),
      }),
    });
    openDraft(draft);
    manualDraft = { id: draft.id, submitted, files, kind: state.kind, date, selection, draft,
      title: elements.draftTitle.value, content: elements.draftContent.value };
    if (!submitted.trim()) {
      const editor = elements.draftContent;
      const heading = /^#{2,6}[ \t]+[^\r\n]*\n\n/m.exec(editor.value);
      const at = heading ? heading.index + heading[0].length : editor.value.length;
      editor.focus();
      editor.setSelectionRange(at, at);
    }
  } catch (error) {
    setFormError(error.message);
    if (error.code === 'TEMPLATE_UNAVAILABLE') writing.refresh();
  } finally {
    setBusy(false);
  }
}
document.getElementById('writing-direct').addEventListener('click', editDirectly);
for (const input of [elements.draftTitle, elements.draftContent]) {
  input.addEventListener('input', () => {
    if (manualDraft && manualDraft.id === state.draft?.id) {
      manualDraft.title = elements.draftTitle.value;
      manualDraft.content = elements.draftContent.value;
    }
  });
}

function openDraft(draft) {
  state.draft = draft;
  reloadDiary.hidden = true;
  elements.draftTitleField.hidden = !['scratch', 'video'].includes(draft.kind);
  elements.draftTitle.value = draft.title || '';
  elements.draftTarget.textContent = draft.targetPath;
  presentWritingDraft(draft, elements);
  planImport.open(draft);
  elements.discardDraft.disabled = false;
  elements.draftError.textContent = '';
  showDraftView('edit');
  if (!elements.draftDialog.open) elements.draftDialog.showModal();
}

async function loadDraft(id) {
  try { openDraft(await api(`/api/knowledge/drafts/${encodeURIComponent(id)}`)); }
  catch (error) { toast(error.message); }
}

function showDraftView(view) {
  document.querySelectorAll('[data-preview]').forEach((button) => {
    button.setAttribute('aria-pressed', String(button.dataset.preview === view));
  });
  const rendered = view === 'render';
  elements.draftContent.hidden = rendered;
  elements.draftRendered.hidden = !rendered;
  if (rendered) renderMarkdown(elements.draftRendered, elements.draftContent.value);
}

const reloadDiary = document.getElementById('writing-reload');
reloadDiary.addEventListener('click', async () => {
  const id = state.draft?.id;
  if (!id || reloadDiary.disabled || elements.saveDraft.disabled) return;
  reloadDiary.disabled = elements.saveDraft.disabled = elements.discardDraft.disabled = true;
  try {
    const draft = await api(`/api/knowledge/drafts/${encodeURIComponent(id)}/refresh-diary`, { method: 'POST', body: '{}' });
    if (!elements.draftDialog.open || state.draft?.id !== id) return;
    const edited = elements.draftContent.value;
    openDraft(draft);
    elements.draftContent.value = edited;
    if (manualDraft?.id === id) {
      manualDraft.draft = draft;
      manualDraft.content = edited;
    }
    // Keep the refreshed status inside the modal and return focus to the
    // original entry. The reload button is now hidden.
    const original = document.getElementById('writing-original');
    const summary = original.querySelector('summary');
    summary.textContent = '已载入最新日记 · 只读 · 请核对后再确认追加';
    original.open = true;
    summary.focus();
  } catch (error) {
    elements.draftError.textContent = error.message;
  } finally {
    reloadDiary.disabled = elements.saveDraft.disabled = elements.discardDraft.disabled = false;
  }
});

async function saveCurrentDraft() {
  if (!state.draft || elements.saveDraft.disabled) return;
  elements.saveDraft.disabled = true;
  elements.draftError.textContent = '';
  let selection;
  const markPending = (result) => {
    planImport.pending(result);
    elements.saveDraft.textContent = '重试同步 →';
    elements.discardDraft.disabled = true;
  };
  try {
    selection = planImport.prepare();
    planImport.setSaving(true);
    elements.discardDraft.disabled = true;
    const result = selection.retryId ? await planImport.retry(selection.retryId)
      : await api(`/api/knowledge/drafts/${encodeURIComponent(state.draft.id)}/save`, {
        method: 'POST', body: JSON.stringify({
          title: ['scratch', 'video'].includes(state.draft.kind) ? elements.draftTitle.value.trim() : undefined,
          ...(state.draft.writeMode === 'append'
            ? { appendContent: elements.draftContent.value } : { content: elements.draftContent.value }),
          ...selection,
        }),
      });
    if (result.schedule?.status === 'pending') {
      markPending(result); elements.draftError.textContent = result.schedule.message; return;
    }
    elements.draftDialog.close();
    const summary = result.schedule ? `；已加入 ${result.schedule.added} 项，跳过 ${result.schedule.skipped} 项重复安排` : '';
    const appended = state.draft.writeMode === 'append';
    if (manualDraft?.id === state.draft.id) {
      if (elements.prompt.value === manualDraft.submitted) {
        elements.prompt.value = '';
        elements.prompt.style.height = '';
      }
      state.attachments = state.attachments.filter((file) => !manualDraft.files.includes(file));
      renderAttachments();
      manualDraft = null;
    }
    if (state.draft.kind === 'diary') writing.refresh();
    appendNotice(`${appended ? '已追加到日记末尾' : '已保存到'} ${result.path}${summary}`);
    if (writingMode(state.draft.kind)) {
      const open = document.createElement('button');
      open.type = 'button';
      open.className = 'writing-saved';
      open.textContent = state.draft.kind === 'diary' ? '查看完整日记' : '查看已保存的笔记';
      open.addEventListener('click', () => openSource(result.path, '', undefined, open));
      elements.transcript.lastElementChild.append(open);
      scrollTranscript();
    }
    if (result.schedule) {
      const link = document.createElement('a');
      link.href = `/study-plan/daily.html?date=${encodeURIComponent(result.date)}&knowledgeBaseId=${encodeURIComponent(knowledgeBaseId)}`;
      link.textContent = '查看每日安排 ↗'; link.className = 'knowledge-open-draft';
      elements.transcript.append(link);
    }
    toast(appended ? '已追加到日记末尾，原文保持不变。' : `已保存：${result.path}${summary}`);
    state.draft = null;
    await loadConversations().catch((error) => toast(`已保存，但历史列表未刷新：${error.message}`));
  } catch (error) {
    if (error.status === 409) {
      if (state.draft?.writeMode === 'append' && error.code === 'DRAFT_CONFLICT') reloadDiary.hidden = false;
      if (selection?.retryId) {
        planImport.open(state.draft);
        elements.saveDraft.textContent = '确认保存 →';
      }
      planImport.invalidate();
    } else if (selection?.retryId && error.status === 404) {
      planImport.open(state.draft); elements.saveDraft.textContent = '确认保存 →'; elements.discardDraft.disabled = false;
    } else if (selection?.operationId && ![400, 403, 404, 410, 413].includes(error.status)) {
      markPending({ operationId: selection.operationId });
    }
    elements.draftError.textContent = error.message;
  } finally {
    elements.saveDraft.disabled = false;
    planImport.setSaving(false);
    elements.discardDraft.disabled = planImport.hasPending();
  }
}

async function discardCurrentDraft() {
  if (!state.draft || !window.confirm('放弃这份待确认草稿吗？正式知识库文件不会受到影响。')) return;
  try {
    await api(`/api/knowledge/drafts/${encodeURIComponent(state.draft.id)}`, { method: 'DELETE' });
    elements.draftDialog.close();
    if (manualDraft?.id === state.draft.id) manualDraft = null;
    state.draft = null;
    toast('待确认草稿已清理。');
  } catch (error) {
    elements.draftError.textContent = error.message;
  }
}

function isTouchDevice() {
  return window.matchMedia?.('(pointer: coarse)').matches || navigator.maxTouchPoints > 0;
}

function setMicButton(label, active = false) {
  elements.mic.replaceChildren();
  const dot = document.createElement('span');
  dot.setAttribute('aria-hidden', 'true');
  dot.textContent = '●';
  elements.mic.append(dot, document.createTextNode(` ${label}`));
  elements.mic.classList.toggle('knowledge-mic-active', active);
}

function growPrompt() {
  elements.prompt.style.height = 'auto';
  const maximum = Math.max(110, Math.min(300, window.innerHeight * 0.28));
  elements.prompt.style.height = `${Math.min(elements.prompt.scrollHeight, maximum)}px`;
}

function appendVoiceText(text) {
  const clean = String(text || '').trim();
  if (!clean) return;
  const current = elements.prompt.value.trimEnd();
  elements.prompt.value = `${current}${current ? '\n' : ''}${clean}`;
  growPrompt();
  elements.prompt.focus({ preventScroll: true });
}

function blobAsBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || '').split(',')[1] || '');
    reader.onerror = () => reject(new Error('无法读取手机录音。'));
    reader.readAsDataURL(blob);
  });
}

function preferredRecordingType() {
  const types = ['audio/mp4', 'audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus'];
  return types.find((type) => window.MediaRecorder?.isTypeSupported?.(type)) || '';
}

async function transcribeRecording(blob, durationMs) {
  clearFormError();
  state.transcribing = true;
  elements.mic.disabled = true;
  setMicButton('正在转写…');
  setStatus('working', '正在转写口述', '录音仅在服务器临时处理，转写结束后立即删除。');
  try {
    const payload = await api('/api/knowledge/transcribe', {
      method: 'POST',
      body: JSON.stringify({
        type: blob.type || state.mediaRecorder?.mimeType || 'audio/webm',
        data: await blobAsBase64(blob),
        durationMs,
      }),
    });
    appendVoiceText(payload.text);
    clearFormError();
    toast('口述已转成文字，可以继续编辑。');
    setStatus('', '口述已就绪', '口述已填入输入框，确认内容后即可发送。');
  } catch (error) {
    showVoiceError(error.message);
  } finally {
    state.transcribing = false;
    elements.mic.disabled = state.busy;
    setMicButton('开始口述');
  }
}

function finishMediaRecording() {
  window.clearTimeout(state.mediaTimer);
  state.mediaTimer = null;
  state.mediaStream?.getTracks().forEach((track) => track.stop());
  state.mediaStream = null;
  state.listening = false;
  elements.mic.classList.remove('knowledge-mic-active');
}

async function startMediaRecording() {
  clearFormError();
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
    const type = preferredRecordingType();
    const recorder = new MediaRecorder(stream, {
      ...(type ? { mimeType: type } : {}),
      audioBitsPerSecond: 32_000,
    });
    state.mediaStream = stream;
    state.mediaRecorder = recorder;
    state.mediaChunks = [];
    state.mediaStartedAt = Date.now();
    recorder.addEventListener('dataavailable', (event) => {
      if (event.data?.size) state.mediaChunks.push(event.data);
    });
    recorder.addEventListener('stop', async () => {
      const durationMs = Date.now() - state.mediaStartedAt;
      const blob = new Blob(state.mediaChunks, { type: recorder.mimeType || type || 'audio/webm' });
      finishMediaRecording();
      state.mediaChunks = [];
      if (blob.size) await transcribeRecording(blob, durationMs);
      else {
        setMicButton('开始口述');
        toast('没有录到声音，请重试。');
      }
    }, { once: true });
    recorder.addEventListener('error', () => {
      finishMediaRecording();
      setMicButton('开始口述');
      toast('手机录音失败，请检查麦克风权限。');
    });
    recorder.start(1000);
    state.listening = true;
    setMicButton('停止并转写', true);
    setStatus('working', '正在听你口述', '再次点击按钮即可停止并转成文字，最长 5 分钟。');
    state.mediaTimer = window.setTimeout(() => {
      if (recorder.state === 'recording') recorder.stop();
    }, state.status.speechTranscription.maxDurationMs || 300_000);
  } catch (error) {
    finishMediaRecording();
    setMicButton('开始口述');
    const denied = ['NotAllowedError', 'SecurityError'].includes(error.name);
    const message = denied
      ? '麦克风权限被拒绝，请在浏览器的网站设置中允许后重试。'
      : `无法启动手机录音：${error.message || error.name}`;
    showVoiceError(message);
  }
}

function setupRecognition(Recognition) {
  const recognition = new Recognition();
  recognition.lang = 'zh-CN';
  recognition.continuous = !isTouchDevice();
  recognition.interimResults = true;
  recognition.onresult = (event) => {
    let interim = '';
    for (let index = event.resultIndex; index < event.results.length; index += 1) {
      const text = event.results[index][0]?.transcript || '';
      if (event.results[index].isFinal) state.voiceTranscript += text;
      else interim += text;
    }
    const separator = state.voiceBase && !state.voiceBase.endsWith('\n') ? '\n' : '';
    elements.prompt.value = `${state.voiceBase}${separator}${state.voiceTranscript}${interim}`;
    growPrompt();
  };
  recognition.onerror = (event) => {
    state.voiceStopRequested = true;
    const messages = {
      'not-allowed': '麦克风权限被拒绝，请在浏览器的网站设置中允许后重试。',
      'no-speech': '没有听到清晰语音，请靠近麦克风后重试。',
      network: '浏览器语音服务连接失败，请改用手机键盘的麦克风听写。',
    };
    showVoiceError(messages[event.error] || `语音识别失败：${event.error}`);
  };
  recognition.onend = () => {
    if (state.listening && !state.voiceStopRequested && isTouchDevice()) {
      try { recognition.start(); return; } catch { /* finish below */ }
    }
    state.listening = false;
    state.voiceStopRequested = false;
    setMicButton('开始口述');
  };
  state.recognition = recognition;
}

function setupSpeech() {
  const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  const canRecord = Boolean(
    state.status?.speechTranscription?.available &&
    navigator.mediaDevices?.getUserMedia &&
    window.MediaRecorder,
  );
  elements.mic.hidden = false;
  if (canRecord) {
    state.voiceMode = 'recording';
    setMicButton('开始口述');
    return;
  }
  if (Recognition) {
    state.voiceMode = 'recognition';
    setupRecognition(Recognition);
    setMicButton('开始口述');
    return;
  }
  state.voiceMode = 'keyboard';
  setMicButton('键盘听写');
}

function toggleSpeech() {
  if (!state.listening && !state.transcribing) clearFormError();
  if (state.voiceMode === 'recording') {
    if (state.listening && state.mediaRecorder?.state === 'recording') state.mediaRecorder.stop();
    else if (!state.transcribing) startMediaRecording();
    return;
  }
  if (state.voiceMode === 'keyboard') {
    elements.prompt.focus();
    toast('请点击手机键盘上的麦克风图标进行听写。');
    return;
  }
  if (!state.recognition) return;
  if (state.listening) {
    state.voiceStopRequested = true;
    state.recognition.stop();
    return;
  }
  state.voiceBase = elements.prompt.value;
  state.voiceTranscript = '';
  state.voiceStopRequested = false;
  state.listening = true;
  setMicButton('停止口述', true);
  try { state.recognition.start(); }
  catch {
    state.listening = false;
    setMicButton('开始口述');
  }
}

async function initialize() {
  try {
    const session = await api('/api/session');
    state.session = session;
    if (!session.authenticated) {
      setGate('登录 Second Mind', '使用安装时设置的管理员账号和密码。', { login: true });
      return;
    }
    if (!session.permissions?.useKnowledge) {
      setGate('当前账号无权访问', 'Second Mind仅对管理员账号开放。', { link: true });
      return;
    }
    state.status = await api('/api/knowledge/status');
    review.reset();
    showKnowledgeConfiguration(state.status);
    elements.taskMode.replaceChildren(...(state.status.taskModes || [
      { id: 'normal', label: '普通', description: '默认任务模式。' },
    ]).map((item) => {
      const option = document.createElement('option');
      option.value = item.id;
      option.textContent = item.label;
      return option;
    }));
    renderTaskModeOptions();
    elements.model.replaceChildren(...state.status.models.map((item) => {
      const option = document.createElement('option');
      option.value = item.id;
      option.textContent = item.label;
      option.disabled = item.available === false;
      return option;
    }));
    elements.videoOutput.replaceChildren(...(state.status.videoProcessing?.outputs || [
      { id: 'quick', label: '快速摘要' },
      { id: 'detailed', label: '详细笔记' },
      { id: 'timeline', label: '时间轴' },
      { id: 'learning', label: '学习笔记' },
    ]).map((item) => {
      const option = document.createElement('option'); option.value = item.id; option.textContent = item.label; return option;
    }));
    elements.model.value = state.status.models.find((item) => item.id === state.status.defaultModelId && item.available !== false)?.id
      || state.status.models.find((item) => item.available !== false)?.id || '';
    elements.taskMode.value = 'normal';
    refreshModelOptionLabels();
    updateEffortOptions();
    elements.videoOutput.value = 'detailed';
    syncCompactSettingLabels();
    writing.resetDay();
    elements.gate.hidden = true;
    elements.app.hidden = false;
    if (session.user?.role === 'admin') mountDevicePanel({
      api, selection: () => ({
        id: knowledgeBaseId,
        name: state.status.knowledgeBaseName || state.status.vaultLabel || elements.knowledgeBaseSelect?.selectedOptions?.[0]?.textContent,
        model: elements.model.value, effort: elements.effort.value, modelCatalogRevision: state.status.modelCatalogRevision,
        allowedModels: state.status.models.filter(item => item.available !== false).length,
        modelName: state.status.models.find(item => item.id === elements.model.value)?.label || elements.model.value,
      }),
    });
    if (state.voiceMode === 'none') setupSpeech();
    setKind('qa');
    openLinkedSource();
    await loadConversations();
    if (state.status.activeTask) {
      setKind(state.status.activeTask.kind);
      state.conversationId = state.status.activeTask.conversationId;
      elements.taskMode.value = state.status.activeTask.kind === 'qa'
        ? state.status.activeTask.taskMode || 'normal'
        : 'normal';
      updateTaskModeUi();
      if (state.status.activeTask.model) elements.model.value = state.status.activeTask.model;
      updateEffortOptions(state.status.activeTask.effort);
      syncCompactSettingLabels();
      setBusy(true);
      appendNotice('正在恢复运行中的知识库任务。');
      connectTask(state.status.activeTask.id);
    }
  } catch (error) {
    setGate('知识库暂时不可用', error.message, { retry: true });
  }
}

elements.loginForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  elements.loginError.textContent = '';
  try {
    await api('/api/login', {
      method: 'POST',
      body: JSON.stringify({ username: elements.username.value.trim(), password: elements.password.value }),
    });
    elements.password.value = '';
    await initialize();
  } catch (error) {
    elements.loginError.textContent = error.message;
  }
});

elements.retry.addEventListener('click', initialize);
elements.sidebarToggle.addEventListener('click', () => {
  const expanded = !elements.sidebar.classList.contains('mobile-open');
  elements.sidebar.classList.toggle('mobile-open', expanded);
  if (expanded) {
    elements.sidebarDetails.scrollTop = 0;
    elements.sidebarDetails.focus({ preventScroll: true });
  }
  elements.sidebarToggle.setAttribute('aria-expanded', String(expanded));
  elements.sidebarToggle.querySelector('[aria-hidden="true"]').textContent = expanded ? '⌃' : '⌄';
});
elements.modes.addEventListener('click', (event) => {
  const button = event.target.closest('[data-kind]');
  if (button) {
    setKind(button.dataset.kind);
    if (window.matchMedia('(max-width: 760px)').matches) {
      elements.sidebar.classList.remove('mobile-open');
      elements.sidebarToggle.setAttribute('aria-expanded', 'false');
      elements.sidebarToggle.querySelector('[aria-hidden="true"]').textContent = '⌄';
    }
  }
});
elements.newConversation.addEventListener('click', () => {
  if (state.busy) return;
  state.conversationId = null;
  resetTranscript();
  setIdleStatus();
  renderConversationList();
  elements.prompt.focus();
});
elements.clearHistory.addEventListener('click', clearCurrentHistory);
elements.searchForm.addEventListener('submit', (event) => { event.preventDefault(); runSearch(); });
elements.clearSearch?.addEventListener('click', clearSearchResults);
elements.attach.addEventListener('click', () => {
  clearFormError();
  elements.attachmentInput.click();
});
elements.attachmentInput.addEventListener('change', async () => {
  try {
    await addAttachments([...elements.attachmentInput.files]);
    clearFormError();
  } catch (error) {
    setFormError(error.message);
  }
  elements.attachmentInput.value = '';
});
elements.prompt.addEventListener('paste', async (event) => {
  if (!hasModel()) return;
  const files = filesFromClipboard(event.clipboardData);
  if (!files.length) return;

  event.preventDefault();
  if (state.busy) {
    setFormError('当前任务运行中，请结束后再粘贴附件。', { clearAfterMs: 3600 });
    return;
  }
  try {
    await addAttachments(files);
    clearFormError();
    toast(`已从剪贴板添加 ${files.length} 个附件。`);
  } catch (error) {
    setFormError(error.message);
    toast(error.message);
  }
});
elements.mic.addEventListener('click', toggleSpeech);
elements.prompt.addEventListener('input', () => {
  clearFormError();
  growPrompt();
});
elements.model.addEventListener('change', (event) => {
  if (state.kind === 'video' && !state.status?.videoProcessing?.visionModelIds?.includes(elements.model.value)) {
    const visualModel = state.status?.videoProcessing?.visionModelIds?.find((id) => (
      state.status?.models?.some((model) => model.id === id && model.available !== false)
    ));
    if (visualModel) elements.model.value = visualModel;
    toast('视频整理已切换到支持画面理解的 Qwen 模型。');
  }
  updateEffortOptions(undefined, {
    animate: userInitiatedChange(event),
    compact: event.knowledgeChangeOrigin === 'compact',
  });
  syncCompactSettingLabels();
  state.conversationId = null;
  renderConversationList();
});
elements.effort.addEventListener('change', (event) => {
  syncEffortVisualState({
    animate: userInitiatedChange(event),
    compact: event.knowledgeChangeOrigin === 'compact',
  });
  syncCompactSettingLabels();
  state.conversationId = null;
  renderConversationList();
});
elements.taskMode.addEventListener('change', (event) => {
  if (state.kind !== 'qa') elements.taskMode.value = 'normal';
  updateTaskModeUi({
    animate: userInitiatedChange(event),
    compact: event.knowledgeChangeOrigin === 'compact',
  });
  syncCompactSettingLabels();
});
elements.taskModeOptions?.addEventListener('click', (event) => {
  const option = event.target.closest('[data-task-mode]');
  if (!option || option.disabled || state.busy || state.kind !== 'qa') return;
  if (elements.taskMode.value === option.dataset.taskMode) return;
  elements.taskMode.value = option.dataset.taskMode;
  dispatchUserChange(elements.taskMode, 'segmented');
});
elements.taskModeOptions?.addEventListener('keydown', (event) => {
  if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
  const options = [...elements.taskModeOptions.querySelectorAll('[data-task-mode]:not(:disabled)')];
  if (!options.length) return;
  const focused = event.target.closest('[data-task-mode]');
  const currentIndex = Math.max(0, options.indexOf(focused));
  let nextIndex = currentIndex;
  if (event.key === 'Home') nextIndex = 0;
  else if (event.key === 'End') nextIndex = options.length - 1;
  else if (event.key === 'ArrowLeft') nextIndex = (currentIndex - 1 + options.length) % options.length;
  else nextIndex = (currentIndex + 1) % options.length;
  event.preventDefault();
  const next = options[nextIndex];
  next.focus();
  if (elements.taskMode.value !== next.dataset.taskMode) {
    elements.taskMode.value = next.dataset.taskMode;
    dispatchUserChange(elements.taskMode, 'segmented');
  }
});
window.addEventListener('resize', () => {
  refreshModelOptionLabels();
  syncCompactSettingLabels();
});
elements.compactContext.addEventListener('pointerdown', (event) => {
  if (event.target.closest('.knowledge-compact-setting')) event.preventDefault();
});
elements.compactContext.addEventListener('click', (event) => {
  const button = event.target.closest('[data-compact-setting]');
  if (button) openCompactMenu(button.dataset.compactSetting);
});
elements.compactMenu.addEventListener('pointerdown', (event) => event.preventDefault());
elements.compactMenu.addEventListener('click', (event) => {
  const option = event.target.closest('[data-value]');
  if (option) chooseCompactSetting(elements.compactMenu.dataset.setting, option.dataset.value);
});
elements.form.addEventListener('pointerdown', (event) => {
  if (!event.target.closest('.knowledge-composer-context, .knowledge-compact-menu')) closeCompactMenu();
});
elements.webSearch.addEventListener('change', () => { state.conversationId = null; renderConversationList(); });

elements.form.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (state.busy) return;
  const submittedText = elements.prompt.value;
  const enteredPrompt = submittedText.trim();
  if (!hasModel() && writingMode()) return editDirectly();
  if (!hasModel()) {
    if (state.kind !== 'qa') return setFormError('请先连接模型。');
    if (!enteredPrompt) return;
    if (enteredPrompt.length > 200) return setFormError('关键词请控制在 200 字以内。');
    clearFormError();
    showSearch(enteredPrompt);
    return;
  }
  const videoMode = state.kind === 'video';
  const videoAttachment = videoMode ? state.attachments.find((item) => item.kind === 'video') : null;
  const videoUrl = videoMode && !videoAttachment ? firstHttpUrl(enteredPrompt) : '';
  if (!videoMode && !enteredPrompt) return;
  if (videoMode && !videoAttachment && !videoUrl) {
    setFormError('请上传一个视频，或在输入框中粘贴公开视频链接。');
    return;
  }
  if (videoMode && !state.status?.videoProcessing?.available) {
    setFormError('服务器视频处理工具尚未就绪。');
    return;
  }
  if (videoMode && videoUrl && !state.status?.videoProcessing?.linkAvailable) {
    setFormError('服务器视频链接解析工具尚未就绪，请先上传本地视频。');
    return;
  }
  if (state.attachments.some(item => item.sourceModelId && item.sourceModelId !== elements.model.value)) {
    setFormError('加入原图后切换了模型。请切回原模型，或移除这张图片后重新选择。');
    return;
  }
  const prompt = enteredPrompt || '请完整理解并整理这个视频。';
  clearFormError();
  const names = state.attachments.map((attachment) => attachment.name);
  appendMessage('user', `${prompt}${names.length ? `\n\n附件：${names.join('、')}` : ''}`);
  state.assistantNode = null;
  state.assistantText = '';
  startProcess(videoMode ? '正在准备视频整理任务' : '正在启动知识库 Agent');
  setBusy(true);
  setStatus('working', '正在启动', videoMode ? '正在准备视频来源。' : '正在连接知识库 Agent。');
  let uploaded = null;
  try {
    if (videoAttachment) {
      appendProcessStep('开始上传视频', `${videoAttachment.name} · ${formatBytes(videoAttachment.bytes)}`, 'video-upload');
      uploaded = await uploadVideo(videoAttachment.file);
      appendProcessStep('视频上传完成', `${uploaded.name} · ${formatBytes(uploaded.bytes)}`, 'video-upload-complete');
    }
    const result = await api('/api/knowledge/tasks', {
      method: 'POST',
      body: JSON.stringify({
        kind: state.kind,
        prompt,
        taskMode: state.kind === 'qa' ? elements.taskMode.value : 'normal',
        ...writing.selection(),
        date: ['diary', 'plan'].includes(state.kind) ? elements.date.value : undefined,
        model: elements.model.value,
        modelCatalogRevision: state.status.modelCatalogRevision,
        effort: elements.effort.value,
        webSearch: state.kind === 'qa' && elements.webSearch.checked,
        attachments: videoMode
          ? undefined
          : state.attachments.map(({ name, type, data }) => ({ name, type, data })),
        video: videoMode ? (uploaded ? { uploadId: uploaded.id } : { url: videoUrl }) : undefined,
        videoOutput: videoMode ? elements.videoOutput.value : undefined,
        conversationId: state.kind === 'qa' ? state.conversationId : undefined,
      }),
    });
    state.conversationId = state.kind === 'qa' ? result.conversationId : null;
    // A second thought typed while the request starts belongs to the next turn.
    if (elements.prompt.value === submittedText) {
      elements.prompt.value = '';
      elements.prompt.style.height = '';
    }
    clearAttachments();
    connectTask(result.taskId, prompt);
    loadConversations();
  } catch (error) {
    if (uploaded?.id) {
      await api(`/api/knowledge/video-uploads/${encodeURIComponent(uploaded.id)}`, { method: 'DELETE', body: '{}' }).catch(() => {});
    }
    setBusy(false);
    if (error.code === 'TEMPLATE_UNAVAILABLE') writing.refresh();
    completeProcess(false, error.message);
    setStatus('error', '任务未启动', error.message);
    setFormError(error.message);
  }
});

async function cancelTask() {
  if (state.uploadRequest) {
    state.uploadRequest.abort();
    state.uploadRequest = null;
    setBusy(false);
    completeProcess(false, '视频上传已取消。');
    setIdleStatus();
    return;
  }
  if (!state.taskId) return;
  try {
    await api(`/api/knowledge/tasks/${encodeURIComponent(state.taskId)}/cancel`, { method: 'POST', body: '{}' });
  } catch (error) { toast(error.message); }
}
elements.stop.addEventListener('click', cancelTask);
elements.cancel.addEventListener('click', cancelTask);
document.querySelectorAll('[data-preview]').forEach((button) => {
  button.addEventListener('click', () => showDraftView(button.dataset.preview));
});
elements.draftForm.addEventListener('submit', (event) => { event.preventDefault(); saveCurrentDraft(); });
elements.draftClose.addEventListener('click', () => elements.draftDialog.close());
elements.discardDraft.addEventListener('click', discardCurrentDraft);
elements.sourceClose.addEventListener('click', () => elements.sourceDialog.close());

document.querySelector('#year').textContent = String(new Date().getFullYear());
applyConfig();

const MOBILE_KEYBOARD_MIN_DELTA = 120;
let mobileViewportBaseline = Math.round(window.visualViewport?.height || window.innerHeight);
let keyboardFocusSession = false;

function setKeyboardFocusMode(enabled) {
  const changed = document.body.classList.contains('knowledge-keyboard-open') !== enabled;
  document.body.classList.toggle('knowledge-keyboard-open', enabled);
  if (enabled && changed) scrollTranscript();
  if (!enabled) closeCompactMenu();
}

function syncViewportHeight() {
  const height = Math.round(window.visualViewport?.height || window.innerHeight);
  document.documentElement.style.setProperty('--kb-viewport-height', `${height}px`);

  const mobile = window.matchMedia('(max-width: 760px)').matches;
  const promptFocused = document.activeElement === elements.prompt;
  if (!mobile) {
    mobileViewportBaseline = height;
    keyboardFocusSession = false;
    setKeyboardFocusMode(false);
    return;
  }

  if (!keyboardFocusSession) mobileViewportBaseline = height;
  if (promptFocused) keyboardFocusSession = true;

  const keyboardDelta = mobileViewportBaseline - height;
  const keyboardOpen = keyboardFocusSession && keyboardDelta >= Math.max(
    MOBILE_KEYBOARD_MIN_DELTA,
    Math.round(mobileViewportBaseline * 0.16),
  );
  setKeyboardFocusMode(keyboardOpen);

  if (!keyboardOpen && !promptFocused && height >= mobileViewportBaseline - 60) {
    keyboardFocusSession = false;
    mobileViewportBaseline = height;
  }
}

elements.prompt.addEventListener('focus', () => {
  keyboardFocusSession = true;
  elements.sidebar.classList.remove('mobile-open');
  elements.sidebarToggle.setAttribute('aria-expanded', 'false');
  elements.sidebarToggle.querySelector('[aria-hidden="true"]').textContent = '⌄';
  window.requestAnimationFrame(syncViewportHeight);
});
elements.prompt.addEventListener('blur', () => window.setTimeout(syncViewportHeight, 80));
syncViewportHeight();
window.visualViewport?.addEventListener('resize', syncViewportHeight);
window.visualViewport?.addEventListener('scroll', syncViewportHeight);
window.addEventListener('resize', syncViewportHeight);
window.addEventListener('orientationchange', () => {
  keyboardFocusSession = false;
  setKeyboardFocusMode(false);
  window.setTimeout(() => {
    mobileViewportBaseline = Math.round(window.visualViewport?.height || window.innerHeight);
    syncViewportHeight();
  }, 300);
});
window.addEventListener('beforeunload', () => {
  state.searchController?.abort();
  state.source?.close();
  if (state.mediaRecorder?.state === 'recording') state.mediaRecorder.stop();
  state.mediaStream?.getTracks().forEach((track) => track.stop());
});
initialize();
