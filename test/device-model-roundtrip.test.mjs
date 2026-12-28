import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { createGuest, guestModels } from '../src/device-guest.mjs';
import { runtimeConfigInternals } from '../src/runtime-config-registry.mjs';
import { messageResponse, sdkApplication, waitFor } from './sdk-test-helpers.mjs';

async function prepareProject({ dataDir }) {
  const runtime = path.join(dataDir, 'runtime');
  const models = ['qwen3.8-max-0902', 'qwen4-max'].map((actualModel, i) => ({
    id: 'choice-' + i, actualModel, displayName: 'Choice ' + i, shortLabel: 'Choice ' + i,
    connectionId: 'fixture', requestProfile: 'anthropic-standard', enabled: true, description: '',
    efforts: ['low', 'medium', ...(i ? ['high'] : []), 'xhigh'], defaultEffort: 'xhigh',
  }));
  // Match managed storage on Windows (private ACLs) as well as POSIX file modes.
  await runtimeConfigInternals.atomicPrivateJson(path.join(runtime, 'runtime-config.json'), {
    version: 2, revision: 'test-device-configuration', updatedAt: '2026-01-01T00:00:00.000Z',
    connections: [{ id: 'fixture', label: 'Fixture', protocol: 'anthropic-messages', providerId: 'bailian',
      apiBase: 'https://dashscope.aliyuncs.com/apps/anthropic', authMode: 'x-api-key', apiKey: 'synthetic-sdk-provider-key' }],
    models, defaultModelId: models[0].id,
    embedding: { provider: 'disabled', apiKey: null },
    webSearch: { enabled: false, provider: 'bailian-mcp', providers: {
      'bailian-mcp': { apiKey: null, extractFallbackEnabled: false }, 'tavily-rest': { apiKey: null, extractFallbackEnabled: false },
    } },
  }, { encrypted: true });
}

test('paired Q&A carries history across allowed model and effort switches on the installed agent', { timeout: 60_000 }, async t => {
  const calls = [];
  const { app, manager } = await sdkApplication(t, {
    prepareProject,
    fetch: async (_, init) => {
      const request = JSON.parse(init.body);
      calls.push({ model: request.model, effort: request.output_config?.effort, text: JSON.stringify(request.messages) });
      return messageResponse({ type: 'text', text: '测试回复' + calls.length }, 'end_turn');
    },
  });
  const status = await manager.publicStatus('admin');
  const menu = guestModels(status, { model: status.models[0].id, effort: 'medium', modelScope: 'available',
    modelCatalogRevision: status.modelCatalogRevision });
  assert.equal(menu.rows.length, 2);
  const tasks = [];
  const guest = createGuest({
    context: app.knowledgeBaseHub.resolve('default'), ai: true, accessRevision: 3, menu, now: Date.now,
    createTask: async (ctx, userId, input) => {
      const { result } = await app.knowledgeBaseHub.createTask(ctx.knowledgeBaseId, userId, input);
      tasks.push(ctx.manager.tasks.get(result.taskId));
      return result;
    },
  });
  t.after(() => guest.close());
  async function ask(index, effort, text) {
    const start = await guest.handle({ op: 'ask', text, choice: { index, effort, revision: 3 } });
    assert.equal(start.error, undefined);
    assert.equal(start.answer.choice.effort, effort);
    const task = tasks.at(-1);
    await waitFor(() => ['completed', 'failed', 'timed_out', 'cancelled'].includes(task.status));
    assert.equal(task.status, 'completed');
    await waitFor(() => !manager.taskRegistry.active?.has?.(task.userId));
    assert.equal(task.effort.id, effort);
    const view = await guest.handle({ op: 'poll' });
    assert.equal(view.answer.choice.label, menu.rows[index].label);
  }
  await ask(1, 'high', '解释术语，为这次讨论取名晨光。');
  await ask(0, 'low', '基于前文给出两个例子。');
  await ask(0, 'medium', '继续，用一句话概括。');
  assert.equal(new Set(tasks.map(task => task.conversationId)).size, 1);
  assert.deepEqual(calls.map(c => c.model), ['qwen4-max', 'qwen3.8-max-0902', 'qwen3.8-max-0902']);
  assert.deepEqual(calls.map(c => c.effort), ['high', 'low', 'medium']);
  assert.ok(calls[1].text.includes('晨光') && calls[1].text.includes('测试回复1'));
  assert.ok(calls[2].text.includes('给出两个例子') && calls[2].text.includes('测试回复2'));
  assert.equal((await manager.publicStatus('admin')).defaultModelId, status.defaultModelId);
  const { conversationId } = tasks[0];
  assert.equal(manager.conversations.get(conversationId).effortId, 'medium');
  assert.equal(manager.conversations.get(conversationId).sdkSessionId, null);
  assert.ok(tasks.every(task => task.pairedChat));
  await assert.rejects(manager.createTask(tasks[0].userId, {
    kind: 'qa', model: menu.rows[1].model, effort: 'medium', conversationId,
    modelCatalogRevision: 'old-revision', prompt: '过期配置',
  }), { code: 'MODEL_CATALOG_CHANGED' });
  assert.equal(calls.length, 3);
  guest.close();
  assert.equal(manager.conversations.has(conversationId), false);
});

test('the new selection behavior leaves the host SDK session bound to its original configuration', async t => {
  const { manager } = await sdkApplication(t, { prepareProject });
  const { models, modelCatalogRevision } = await manager.publicStatus('admin');
  const body = { kind: 'qa', prompt: '只回答状态。', model: models[0].id, effort: 'low', modelCatalogRevision };
  const { taskId, conversationId } = await manager.createTask('admin', body);
  await waitFor(() => manager.tasks.get(taskId)?.status === 'completed');
  const session = manager.conversations.get(conversationId).sdkSessionId;
  assert.ok(session);
  await assert.rejects(manager.createTask('admin', {
    ...body, conversationId, effort: 'medium',
  }), { code: 'CONVERSATION_NOT_FOUND' });
  await assert.rejects(manager.createTask('admin', {
    ...body, conversationId, model: models[1].id,
  }), { code: 'CONVERSATION_CONFIGURATION_CHANGED' });
  assert.equal(manager.conversations.get(conversationId).sdkSessionId, session);
});
