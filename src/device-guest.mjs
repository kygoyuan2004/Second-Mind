import { createDeviceWorkspace, workspaceCommands } from './device-workspace.mjs';
import { citedEvidence } from './original/knowledge-evidence.mjs';
import { randomUUID } from 'node:crypto';
import { isInventoryRequest } from './original/knowledge-inventory.mjs';

const finished = new Set(['completed', 'failed', 'cancelled', 'timed_out']);
const cut = (value, max) => typeof value === 'string' ? value.slice(0, max) : '';

function displayAnswer(task) {
  const raw = cut(task.assistantText, 48_000);
  const cited = citedEvidence(task, raw);
  const sources = [];
  const numbers = new Map();
  const text = raw.replace(/〔依据[：:]([a-zA-Z0-9_-]{1,64})〕/gu, (_match, id) => {
    if (!Object.hasOwn(cited, id)) return '〔原文未核验〕';
    if (!numbers.has(id)) {
      if (sources.length === 12) return '';
      const { path, line, quote, basis } = cited[id];
      sources.push({ path: cut(path, 320), line: Number.isSafeInteger(line) ? line : 0, quote: basis === 'image' ? '图片定位 · 未识别到文字' : (basis === 'ocr' ? '图片文字 · ' : '') + cut(quote, 700) });
      numbers.set(id, sources.length);
    }
    return '〔' + numbers.get(id) + '〕';
  }).replace(/〔依据[：:][a-zA-Z0-9_-]*$/u, '');
  return { text, sources };
}

// Only disclose display labels and supported levels. The peer selects a slot
// in this grant, never a provider, private model id, endpoint or credential.
const levels = new Set(['default', 'low', 'medium', 'high', 'xhigh', 'max']);

export function guestModels(status, selection) {
  if (!Array.isArray(status?.models)) return null;
  if (selection.modelCatalogRevision && selection.modelCatalogRevision !== status.modelCatalogRevision) return null;
  const rows = [];
  const seen = new Set();
  for (const item of status.models) {
    if (!item?.id || item.available === false || item.enabled === false || seen.has(item.id)) continue;
    if (selection.modelScope === 'selected' && item.id !== selection.model) continue;
    const efforts = [...new Set((item.efforts || []).filter(id => levels.has(id)))];
    if (!efforts.length) efforts.push('default');
    const initial = efforts.includes(item.defaultEffort) ? item.defaultEffort : efforts[0];
    const raw = cut(item.label || item.shortLabel, 96).replace(/[\u0000-\u001f\u007f]/g, ' ').trim();
    const label = raw && !/(?:https?:\/\/|sk-[a-z0-9_-]{16,})/i.test(raw) ? raw : '模型 ' + (rows.length + 1);
    rows.push({ model: item.id, label, efforts, initial });
    seen.add(item.id);
  }
  const index = rows.findIndex(row => row.model === selection.model);
  if (index === -1) return null;
  const effort = rows[index].efforts.includes(selection.effort) ? selection.effort : rows[index].initial;
  return { rows, index, effort, revision: status.modelCatalogRevision };
}

// The peer never selects a user, vault, tool, file, or conversation.
// Only emit display text. In particular, never forward a raw task, error,
// provider configuration, or event stream to a linked browser.
export function createGuest({ context, createTask, ai, model, effort, modelCatalogRevision, menu, accessRevision, now,
  workspace = false, status, valid = () => true }) {
  const userId = 'paired:' + randomUUID();
  const { manager, store } = context;
  let closed = false;
  let busy = false;
  let lastSearch = -Infinity;
  let turn = 0;
  let taskId = '';
  let conversationId;
  let prompt = '';
  let selected = menu && { index: menu.index, effort: menu.effort };
  function select(choice) {
    if (choice === undefined) return selected;
    if (!menu || choice?.revision !== accessRevision || !Number.isSafeInteger(choice.index) ||
        !menu.rows[choice.index]?.efforts.includes(choice.effort)) return null;
    return { index: choice.index, effort: choice.effort };
  }
  const desk = workspace && createDeviceWorkspace({
    context, userId, createTask, menu: ai ? menu : null, status, select, valid,
  });
  function options() {
    if (!menu || !ai || closed) return undefined;
    return { ...selected, models: menu.rows.map(({ label, efforts, initial }) => ({ label, efforts, initial })) };
  }

  function task() {
    if (!taskId) return null;
    try { return manager.getTask(userId, taskId); }
    catch { return null; }
  }
  function view(seen) {
    const t = task();
    const active = t && !finished.has(t.status);
    if (!t || (!active && seen === turn)) return {};
    return { answer: {
      prompt, turn, state: active ? 'working' : t.status,
      ...(selected ? { choice: { label: menu.rows[selected.index].label, effort: selected.effort } } : {}),
      ...(active || t.status === 'completed' ? displayAnswer(t) : { text: '', sources: [] }),
    } };
  }
  function forget() {
    // The manager excludes guest conversations from its persistent history.
    const record = manager.conversations?.get(conversationId);
    if (record?.userId === userId) manager.conversations.delete(conversationId);
    conversationId = undefined;
    taskId = '';
    prompt = '';
  }
  function close() {
    closed = true;
    if (desk) desk.close();
    if (taskId) {
      try { manager.cancel(userId, taskId); } catch { /* Task has already expired. */ }
    }
    forget();
  }
  async function handle(message) {
    const { op, text, seen, choice } = message;
    if (closed) return { error: 'CLOSED' };
    if (op === 'poll' || op === 'join') return { ...view(seen), ...(desk && desk.view(message.workSeen)) };
    if (busy) return { error: 'BUSY' };
    const active = task();
    if (op === 'cancel') {
      if (active && !finished.has(active.status)) manager.cancel(userId, taskId);
      return view();
    }
    if (active && !finished.has(active.status)) return { error: 'BUSY' };
    if (workspaceCommands.has(op)) {
      if (!desk || message.known !== accessRevision) return { error: 'DENIED' };
      busy = true;
      try { return await desk.handle(message); }
      finally { busy = false; }
    }
    if (desk && desk.running()) return { error: 'BUSY' };
    if (op === 'new') { forget(); return view(); }
    if (!['search', 'ask'].includes(op) || (op === 'ask' && !ai)) return { error: 'DENIED' };
    const input = typeof text === 'string' ? text.trim() : '';
    if (!input || input.length > (op === 'search' ? 150 : 3000)) return { error: 'INPUT' };
    busy = true;
    try {
      if (op === 'search') {
        if (now() - lastSearch < 500) return { error: 'SLOW' };
        lastSearch = now();
        const index = store.imageText;
        const byClue = message.imageClues === true;
        const hits = byClue ? (index?.enabled ? await index.clues(input, { recheck: !store.index?.watching }) : [])
          : await store.keywordSearch(input, { limit: 8, taskMode: 'normal' });
        return {
          ...(index?.status().running ? { imagesPending: true } : {}),
          ...(index?.enabled && index.entries?.size ? { canFindImages: true } : {}),
          ...(byClue ? { imageClues: true } : {}),
          results: hits.slice(0, 8).map(hit => {
            const lines = [...new Set((hit.passages || []).filter(p => p.basis === 'ocr' &&
              Number.isSafeInteger(p.line) && p.line > 0).map(p => p.line))].slice(0, 8);
            return { path: cut(hit.path, 320), snippet: cut(hit.snippet, 700),
              ...(byClue ? { terms: hit.matchedTerms.map(t => cut(t, 32)) } : {}),
              ...(lines.length ? { imageLines: lines } : {}) };
          }),
        };
      }
      const activeChoice = select(choice);
      if (choice !== undefined && !activeChoice) return { error: 'CHOICE' };
      const body = { kind: 'qa', taskMode: 'normal', prompt: input, webSearch: false,
        model: activeChoice ? menu.rows[activeChoice.index].model : model,
        modelCatalogRevision: menu?.revision ?? modelCatalogRevision, effort: activeChoice?.effort ?? effort, conversationId };
      if (isInventoryRequest(body)) return { error: 'INVENTORY' };
      const result = await createTask(context, userId, body);
      selected = activeChoice;
      turn += 1;
      taskId = result.taskId;
      conversationId = result.conversationId;
      prompt = input;
      if (closed) { close(); return { error: 'CLOSED' }; }
      return view();
    } catch (error) {
      if (error?.code === 'MODEL_CATALOG_CHANGED') return { error: 'CATALOG' };
      return { error: op === 'search' ? 'SEARCH' : 'MODEL' };
    } finally {
      busy = false;
    }
  }
  return { close, handle, options, media: desk ? desk.media : undefined };
}
