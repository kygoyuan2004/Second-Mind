import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { knowledgeInternals } from './original/knowledge-store.mjs';
import { mediaOptions, platformVideo, receiveMedia } from './device-media.mjs';

export const workspaceCommands = new Set([
  'templates', 'preview', 'upload', 'part', 'finish', 'save', 'discard', 'reload', 'frame',
]);
const final = new Set(['completed', 'cancelled', 'failed', 'timed_out']);
const safeErrors = new Set([
  'BUSY', 'INPUT', 'CHOICE', 'DENIED', 'MEDIA_SIZE', 'MEDIA_FORMAT', 'MEDIA_UNAVAILABLE',
  'TRANSFER', 'VISUAL', 'LINK', 'INVALID_PLAN_CONTENT', 'DRAFT_CONFLICT', 'DRAFT_EXPIRED',
  'EMPTY_WRITING_INPUT', 'INVALID_DRAFT_CONTENT', 'TEMPLATE_UNAVAILABLE', 'MODEL_CATALOG_CHANGED',
  'SPEECH_NOT_RECOGNIZED', 'SPEECH_UNAVAILABLE', 'SPEECH_TIMEOUT', 'WRITING_FILE_TOO_LARGE',
]);
const fail = code => { throw Object.assign(new Error(code), { code }); };
const reason = (e, fallback) => safeErrors.has(e?.code) ? e.code : fallback;
const dated = (date) => {
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) fail('INPUT');
  return date;
};
const templateId = id => {
  if (id == null || id === '') return undefined;
  if (typeof id !== 'string' || id === 'local' || !/^[a-z0-9-]{1,56}$/.test(id)) fail('INPUT');
  return id;
};

function planText(prepared, prompt) {
  const lines = prompt.split(/\r?\n/).map(row => row.trim()).filter(Boolean).map(row =>
    /^[-*+] \[[ xX]\]\s+/.test(row) ? row : '- [ ] ' + row.replace(/^([-*+]|\d+[.)])\s+/, ''));
  if (!lines.length) fail('INPUT');
  const source = prepared.current || prepared.template;
  const tasks = lines.join('\n');
  if (!prepared.current && /^[-*+] \[ \][ \t]*$/m.test(source)) {
    return source.replace(/^[-*+] \[ \][ \t]*$/m, () => tasks);
  }
  const section = /^##\s+(?:任务清单|今天的安排|待办事项)[ \t]*\r?$/m.exec(source);
  if (!section) return source.trimEnd() + '\n\n## 任务清单\n\n' + tasks + '\n';
  const body = source.slice(section.index + section[0].length);
  const next = body.search(/^#{1,2}\s/m);
  const end = next < 0 ? source.length : section.index + section[0].length + next;
  return source.slice(0, end).trimEnd() + '\n' + tasks + '\n\n' + source.slice(end);
}

function preview(draft) {
  const append = draft.writeMode === 'append';
  const prior = append ? draft.content.slice(0, draft.appendOffset) : '';
  let content = append ? draft.content.slice(draft.appendOffset) : draft.content;
  if (draft.kind === 'video') {
    // Frames are selected by the host. The store rebuilds their references
    // after any rename. Keep managed Markdown out of the editable body.
    content = knowledgeInternals.withAttachmentBlock(content, '', []);
    const heading = '# ' + draft.title + '\n';
    if (content.startsWith(heading) && !/^#\s/m.test(content.slice(heading.length))) {
      content = content.slice(heading.length).trimStart();
    }
  }
  return {
    kind: draft.kind, path: draft.targetPath, title: draft.title, date: draft.date,
    template: draft.templateName, append, prior: prior.slice(-48_000), shortened: prior.length > 48_000,
    content,
    images: draft.kind === 'video' ? draft.attachments.flatMap((item, index) =>
      item.kind === 'image' ? [{ index, name: item.finalName }] : []) : [],
  };
}

// A grant owns one pending operation. Preview handles, transfer handles and
// acknowledgement ids are random and local to the grant. They are never paths.
export function createDeviceWorkspace({ context, userId, createTask, menu, status, select, valid }) {
  const { manager, store } = context;
  const media = mediaOptions(status, menu);
  let job;
  let snapshot;
  let closed = false;
  const alive = item => !closed && job === item && !item.abort.signal.aborted && valid();
  const change = (state, details = {}) => {
    snapshot = { id: randomUUID(), kind: job.kind, state, ...details };
  };
  function view(known) {
    return snapshot && known !== snapshot.id && !closed ? { work: snapshot } : {};
  }
  function forget(item) {
    const chat = manager.conversations?.get(item.chat);
    if (chat?.userId === userId) manager.conversations.delete(item.chat);
  }
  function remove(id) {
    if (id) void store.deleteDraft(userId, id).catch(() => {});
  }
  function cancel(item) {
    if (item.task) {
      try { manager.cancel(userId, item.task); } catch { /* Task has ended. */ }
    }
    forget(item);
    remove(item.draft);
    clearTimeout(item.timer);
    item.abort.abort();
  }
  function clear() {
    if (job) cancel(job);
    job = undefined;
    snapshot = undefined;
  }
  function close() { closed = true; clear(); }
  function stall(item) {
    clearTimeout(item.timer);
    item.timer = setTimeout(() => {
      if (job !== item) return;
      cancel(item);
      change('failed', { error: 'TRANSFER' });
    }, 120_000);
    item.timer.unref();
  }
  function start(kind) {
    if (job && !['failed', 'saved', 'transcribed'].includes(snapshot?.state)) fail('BUSY');
    clear();
    job = { kind, abort: new AbortController() };
    return job;
  }
  async function run(item, body) {
    const made = await createTask(context, userId, body);
    item.task = made.taskId;
    item.chat = made.conversationId;
    if (!alive(item)) cancel(item);
    // Finalization can win a race with revocation. Dispose of late drafts too.
    let task, finalizedAt;
    do {
      task = manager.getTask(userId, item.task);
      // The SDK marks model completion before the asynchronous draft write.
      if (final.has(task.status) && (task.status !== 'completed' || task.draftId ||
          task.events?.some(event => event.type === 'done'))) break;
      if (task.status === 'completed') {
        finalizedAt ??= Date.now();
        if (Date.now() - finalizedAt > 30_000) break;
      }
      await delay(250, undefined, { ref: false });
    } while (true);
    forget(item);
    if (task.status !== 'completed' || !task.draftId || !alive(item)) {
      remove(task.draftId);
      fail('MODEL');
    }
    item.draft = task.draftId;
    return store.getDraft(userId, item.draft);
  }
  async function generate(item, body) {
    if (item.receive) {
      const result = await item.receive.finish();
      if (!alive(item)) return;
      if (item.kind === 'audio') {
        if (!result.text?.trim()) fail('SPEECH_NOT_RECOGNIZED');
        change('transcribed', { text: result.text.trim().slice(0, 40_000), target: item.target });
        return;
      }
      body.video = result;
    }
    let draft;
    if (body.model) draft = await run(item, body);
    else if (body.kind === 'plan') {
      const prepared = await store.prepareDatedDocument('plan', body.date);
      if (!alive(item)) return;
      draft = await store.createDraft({ userId, kind: 'plan', date: prepared.date,
        content: planText(prepared, body.prompt), prepared });
    } else draft = await manager.createWritingDraft(userId, body);
    if (!alive(item)) { remove(draft.id); return; }
    item.draft = draft.id;
    change('preview', { draft: preview(draft) });
  }
  function launch(item, body) {
    clearTimeout(item.timer);
    change('processing');
    void generate(item, body).catch(e => {
      if (alive(item)) change('failed', { error: reason(e,
        item.kind === 'video' ? 'VIDEO' : item.kind === 'audio' ? 'SPEECH' : body.model ? 'MODEL' : 'PREVIEW') });
    }).finally(() => {
      item.receive?.stop();
      forget(item);
    });
  }
  function input(message) {
    const { kind, text = '', ai, videoOutput, link, choice } = message;
    if (!['diary', 'plan', 'scratch', 'video'].includes(kind) || typeof text !== 'string' ||
        text.length > 12_000 || text.includes('\0')) fail('INPUT');
    const body = { kind, prompt: text };
    if (kind === 'diary' || kind === 'plan') body.date = dated(message.date);
    if (kind === 'diary' || kind === 'scratch') body.templateId = templateId(message.templateId);
    if (ai === true || kind === 'video') {
      if (!menu) fail('DENIED');
      const selected = select(choice);
      if (!selected) fail('CHOICE');
      Object.assign(body, { taskMode: 'normal', webSearch: false, model: menu.rows[selected.index].model,
        modelCatalogRevision: menu.revision, effort: selected.effort });
      if (kind !== 'video' && !text.trim()) fail('INPUT');
      if (kind === 'video') {
        if (!media.video) fail('MEDIA_UNAVAILABLE');
        if (!media.video.models.includes(selected.index)) fail('VISUAL');
        if (!media.video.outputs.some(o => o.id === videoOutput)) fail('INPUT');
        body.videoOutput = videoOutput;
        if (message.op !== 'upload') {
          const url = media.video.link && platformVideo(link);
          if (!url) fail('LINK');
          body.video = { url };
        }
      }
    }
    return body;
  }
  async function handle(m) {
    if (closed || !valid()) return { error: 'DENIED' };
    try {
      if (m.op === 'templates') {
        if (!['diary', 'scratch'].includes(m.kind)) fail('INPUT');
        const catalog = await store.writingOptions(m.kind, m.kind === 'diary' ? dated(m.date) : undefined);
        return { catalog: { kind: m.kind, date: catalog.date, exists: catalog.exists, defaultId: catalog.defaultId,
          templates: catalog.templates.map(({ id, name, source, description }) => ({
            id, name, source, detail: source === 'vault' ? '主机知识库' : description,
          })) } };
      }
      if (m.op === 'preview') {
        const body = input(m);
        launch(start(m.kind), body);
        return view();
      }
      if (m.op === 'upload') {
        if (!['audio', 'video'].includes(m.kind)) fail('INPUT');
        const body = m.kind === 'video' ? input(m) : {};
        const item = start(m.kind);
        item.body = body;
        item.target = ['diary', 'scratch', 'plan', 'video'].includes(m.target) ? m.target : 'qa';
        try { item.receive = receiveMedia(manager, userId, media, m, item.abort.signal); }
        catch (e) { clear(); throw e; }
        stall(item);
        change('uploading');
        return { ...view(), upload: item.receive.id };
      }
      const item = job;
      if (!item || !snapshot) fail('STALE');
      if (m.op === 'part' || m.op === 'finish') {
        if (snapshot.state !== 'uploading' || item.receive.id !== m.upload) fail('TRANSFER');
        if (m.op === 'part') {
          const offset = await item.receive.write(m);
          if (!alive(item)) fail('DENIED');
          stall(item);
          return { offset };
        }
        if (!item.receive.complete()) fail('TRANSFER');
        launch(item, item.body);
        return view();
      }
      if (m.workId !== snapshot.id) fail('STALE');
      if (m.op === 'discard') { clear(); return { discarded: true }; }
      if (snapshot.state !== 'preview' || !item.draft) fail('STALE');
      const draft = snapshot.draft;
      if (m.op === 'reload' && draft.append) {
        const result = await store.refreshDiaryDraft(userId, item.draft);
        if (!alive(item)) { remove(item.draft); fail('DENIED'); }
        change('preview', { draft: preview(result) });
        return view();
      }
      if (m.op === 'frame' && draft.images.some(image => image.index === m.index)) {
        const frame = await store.readDraftImage(userId, item.draft, m.index);
        if (frame.bytes.length > 3 * 1024 * 1024) fail('MEDIA_SIZE');
        return { frame: { type: frame.type, bytes: frame.bytes.toString('base64') } };
      }
      if (m.op !== 'save' || m.confirm !== true || typeof m.content !== 'string' ||
          !m.content.trim() || m.content.includes('\0') || Buffer.byteLength(m.content) > 524288) fail('INPUT');
      const changes = draft.append ? { appendContent: m.content } : { content: m.content };
      if (['scratch', 'video'].includes(item.kind) && typeof m.title === 'string') {
        if (!m.title.trim() || m.title.length > 180 || /[\\/\u0000-\u001f]/.test(m.title)) fail('INPUT');
        changes.title = m.title;
      }
      const saved = await store.saveDraft(userId, item.draft, changes, () => alive(item));
      if (!alive(item)) fail('DENIED');
      item.draft = undefined;
      change('saved', { path: saved.path, append: draft.append });
      return view();
    } catch (e) {
      const code = e?.code === 'STALE' ? 'STALE' : reason(e, m.op === 'save' ? 'SAVE' : 'PREVIEW');
      return { error: code };
    }
  }
  return { media, handle, view, close, running: () => ['processing', 'uploading'].includes(snapshot?.state) };
}
