// Standalone CLI. Use a throwaway loopback server and the exact notes in the trial.
import { randomBytes } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { temporaryProject } from '../test/helpers.mjs';
import { readDemoNotes } from '../desktop/demo-vault.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const project = await temporaryProject('sm-review-');
let app;

try {
  // Discard inherited provider and deployment settings before importing the app.
  for (const key of Object.keys(process.env)) {
    if (!/^(?:PATH|HOME|LANG|TMPDIR|TMP|TEMP|LD_LIBRARY_PATH|SECOND_MIND_TEST_CHROME|XDG_CACHE_HOME|TZ|SystemRoot|USERPROFILE|DISPLAY|XAUTHORITY)$/iu.test(key)) {
      delete process.env[key];
    }
  }
  process.env.VAULTMIND_ENV_FILE = path.join(project.root, '.env');
  await writeFile(process.env.VAULTMIND_ENV_FILE, '');
  await mkdir(path.join(project.vaultPath, '.obsidian'));
  const notes = await readDemoNotes();
  for (const { name, text } of notes) await writeFile(path.join(project.vaultPath, name), text);

  const { createConfig } = await import('../src/config.mjs');
  const { startApplication } = await import('../src/bootstrap.mjs');
  const auth = { username: 'demo', password: randomBytes(12).toString('hex'), sessionSecret: randomBytes(32).toString('hex') };
  const config = createConfig({
    ...project.config, host: '127.0.0.1', port: 0, auth, vaultLabel: '大模型推理笔记',
    publicDir: path.join(root, 'public'), retrieval: { watch: false },
    llm: { provider: 'disabled' }, embedding: { provider: 'disabled' }, webSearch: { enabled: false },
  });
  let calls = 0;
  app = await startApplication({ config, dependencies: {
    sdkFetch: async () => { calls++; throw new Error('No model calls in the demo'); },
  } });
  const origin = 'http://127.0.0.1:' + app.port;

  console.log(`\n临时示例库   ${origin}/?sample=review\n账号   ${auth.username}\n本次临时密码   ${auth.password}`);
  console.log('打开 AI 问答实录 → 点回答里的引文 → 核对笔记或摘录。这里仅回放示例，不调用模型。');
  console.log('只使用示例数据。按 Ctrl+C 停止并移除此临时库，导出的文件会保留。');
  await new Promise(resolve => {
    process.once('SIGINT', resolve);
    process.once('SIGTERM', resolve);
  });
  if (calls) throw new Error('Unexpected model request during demo');
} finally {
  if (app) {
    await app.knowledgeBaseHub.close();
    app.server.closeAllConnections?.();
    await new Promise(resolve => app.server.close(resolve));
  }
  await project.cleanup();
}
