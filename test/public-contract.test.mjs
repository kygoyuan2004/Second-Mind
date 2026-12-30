import assert from 'node:assert/strict';
import { access, readFile } from 'node:fs/promises';
import test from 'node:test';

async function missing(url) {
  try { await access(url); return false; } catch { return true; }
}

test('the workspace keeps the published controls, mark and current stylesheet', async () => {
  const html = await readFile(new URL('../public/knowledge.html', import.meta.url), 'utf8');

  for (const id of [
    'knowledge-gate', 'knowledge-login-form', 'knowledge-app', 'knowledge-modes',
    'knowledge-model', 'knowledge-effort', 'knowledge-task-mode', 'knowledge-transcript',
    'knowledge-form', 'knowledge-prompt', 'knowledge-send', 'knowledge-source-dialog',
    'knowledge-clip', 'knowledge-review', 'knowledge-review-open',
    'writing-open', 'writing-types', 'writing-choose', 'writing-picker', 'writing-direct', 'writing-original',
  ]) {
    assert.match(html, new RegExp(`id=["']${id}["']`), id);
  }
  assert.match(html, /\/styles\.css/);
  assert.match(html, /\/overrides\.css\?v=9/);
  assert.match(html, /\/knowledge\.css\?v=21/);
  assert.match(html, /\/agent-render\.js\?v=2/);
  assert.match(html, /\/knowledge-review\.css\?v=4/);
  assert.match(html, /\/knowledge\.js\?v=20261230-device/);
  assert.match(html, /href="\/workspace\.css\?v=5"/);
  assert.match(html, /class="sm-seal"[^>]*src="\.\/workspace-mark\.svg"/);
  assert.match(html, /<h1>Second Mind<\/h1>/);
  const index = await readFile(new URL('../public/index.html', import.meta.url), 'utf8');
  assert.match(index, /http-equiv="refresh" content="0;url=\.\/knowledge\.html"/);
  assert.doesNotMatch(index, /knowledge-aurora|Second Mind Pi/);
  assert.match(html, /id="sm-citations"/);
  assert.match(html, /aria-keyshortcuts="Control\+Enter Meta\+Enter"/);
  assert.doesNotMatch(html, /\/drive\.html|Yuan Drive/);
  assert.match(html, /href="\/admin-config\.html">配置管理/);
});

test('the original browser client keeps its API, streaming, source and write-preview flows', async () => {
  const source = await readFile(new URL('../public/knowledge.js', import.meta.url), 'utf8');

  assert.match(source, /api\('\/api\/session'/);
  assert.match(source, /api\('\/api\/knowledge\/status'/);
  assert.match(source, /api\('\/api\/knowledge\/tasks'/);
  assert.match(source, /new EventSource\(knowledgeUrl\(/);
  assert.match(source, /api\(`\/api\/knowledge\/drafts\/\$\{encodeURIComponent\(state\.draft\.id\)\}\/save`/);
  assert.match(source, /createSourcePreview\(/);
  assert.match(source, /conversationId: state\.kind === 'qa' \? state\.conversationId : undefined/);
  assert.match(source, /taskMode: state\.kind === 'qa' \? elements\.taskMode\.value : 'normal'/);
  assert.doesNotMatch(source, /PiAgentRuntime|personal_learning_review/);
});

test('the standalone migration intentionally omits Yuan Drive and Home pages', async () => {
  for (const relative of ['drive.html', 'drive.js', 'home.html', 'home.js']) {
    assert.equal(await missing(new URL(`../public/${relative}`, import.meta.url)), true, relative);
  }
});

test('administrator configuration remains permission-gated and secret-safe', async () => {
  const [html, source] = await Promise.all([
    readFile(new URL('../public/admin-config.html', import.meta.url), 'utf8'),
    readFile(new URL('../public/admin-config.js', import.meta.url), 'utf8'),
  ]);

  assert.match(html, /id="embedding-build"/);
  assert.match(html, /type="password"[^>]*autocomplete="new-password"/);
  assert.match(source, /session\.permissions\?\.manageRuntimeConfig !== true/);
  assert.match(source, /const PROVIDER_CONFIG_ENDPOINT = '\/api\/admin\/provider-config'/);
  assert.match(source, /api\('\/api\/admin\/embedding-rebuild'/);
  assert.match(source, /expectedRevision: state\.revision/);
  assert.match(source, /elements\.adminPassword\.value = ''/);
  assert.doesNotMatch(source, /localStorage|sessionStorage|document\.cookie/);
  assert.doesNotMatch(source, /innerHTML|insertAdjacentHTML|document\.write/);
});

test('sample questions can be asked without requesting quotations in the prompt', async () => {
  const client = await readFile(new URL('../public/knowledge.js', import.meta.url), 'utf8');
  const suggestions = Array.from(client.matchAll(/data-prompt="([^"]+)"/gu), match => match[1]);
  const { studyLesson } = await import('../public/knowledge-lesson.js');
  assert.ok(suggestions.length >= 4);
  for (const text of [...suggestions, studyLesson.question, studyLesson.turns[0].question, studyLesson.turns[0].questionEn]) {
    assert.doesNotMatch(text, /(?:附带?|列出)原文|分别引用|Cite each/iu);
  }
  assert.match(suggestions.join('\n'), /哪些材料还没读完/u);
});
