// Explicit GUI integration suite: node --test test/desktop-shell.electron.mjs
// Linux needs DISPLAY (for example Xvfb); Windows exercises native DPAPI.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { _electron } from 'playwright';
import { expect } from '@playwright/test';

const appRoot = fileURLToPath(new URL('..', import.meta.url));
const packagedExecutable = process.env.SECOND_MIND_PACKAGED_EXECUTABLE;
const useSystemKeyring = process.platform === 'linux' && process.env.SECOND_MIND_TEST_SYSTEM_KEYRING === '1';

async function mockServer(t, title) {
  const requests = [];
  const server = http.createServer((request, response) => {
    requests.push({ url: request.url, headers: request.headers });
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    response.end(`<!doctype html><html><head><title>${title}</title></head><body><h1>${title}</h1><script>document.cookie='remote=${title}; path=/';</script></body></html>`);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { url: `http://127.0.0.1:${server.address().port}/`, requests, close: () => { server.closeAllConnections(); return new Promise((resolve) => server.close(resolve)); } };
}

test('Electron shell runs the real local backend, isolates remote connections, and preserves background execution', { timeout: 120_000 }, async (t) => {
  const build = path.join(appRoot, 'build');
  await fs.mkdir(build, { recursive: true });
  await fs.rm(path.join(build, 'desktop-local-smoke.png'), { force: true });
  const fixture = await fs.mkdtemp(path.join(build, 'electron-smoke-'));
  let application;
  let first;
  let second;
  t.after(async () => {
    if (application) await application.close().catch(() => {});
    await first?.close();
    await second?.close();
    await fs.rm(fixture, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });
  const vault = path.join(fixture, '中文 知识库');
  await fs.mkdir(path.join(vault, '.obsidian'), { recursive: true });
  await fs.writeFile(path.join(vault, '测试笔记.md'), '# 桌面测试\n\n这是关键词检索与文件路径测试。\n');
  await fs.writeFile(path.join(vault, '课堂投影片.md'), '# 第二组\n\n![[课件.png]]\n');
  await fs.copyFile(new URL('./fixtures/ocr-slide.png', import.meta.url), path.join(vault, '课件.png'));
  first = await mockServer(t, 'Server A');
  second = await mockServer(t, 'Server B');
  const env = { ...process.env, SECOND_MIND_DESKTOP_STATE_ROOT: path.join(fixture, 'state') };
  if (packagedExecutable) {
    env.LOCALAPPDATA = path.join(fixture, 'local-app-data');
    env.XDG_CONFIG_HOME = path.join(fixture, 'desktop-config');
    env.XDG_CACHE_HOME = path.join(fixture, 'desktop-cache');
  }
  delete env.ELECTRON_RUN_AS_NODE;
  const sandboxed = process.env.SECOND_MIND_TEST_SANDBOX === '1';
  application = await _electron.launch({
    chromiumSandbox: sandboxed,
    ...(packagedExecutable ? { executablePath: path.resolve(packagedExecutable) } : {}),
    args: [...(process.platform === 'linux' ? [...(sandboxed ? [] : ['--no-sandbox']), '--disable-gpu', ...(useSystemKeyring ? ['--password-store=gnome-libsecret'] : [])] : []), ...(packagedExecutable ? [] : [appRoot])],
    env,
    timeout: 30_000,
  });
  if (sandboxed) assert.equal(await application.evaluate(({ app }) => app.commandLine.hasSwitch('no-sandbox')), false);
  const page = await application.firstWindow();
  await page.waitForLoadState('domcontentloaded');
  assert.equal(await page.locator('h1').textContent(), '你的知识，随时继续。');
  assert.equal(await page.locator('#use-local-button').isDisabled(), true);
  await expect(page.locator('#create-demo-button')).toBeVisible();
  await expect(page.locator('#vault-empty strong')).toContainText('第一个字');
  await expect(page.locator('#vault-empty')).toContainText('连接模型后可以自己问');
  await expect(page.locator('#create-demo-button')).toBeInViewport();
  const release = JSON.parse(await fs.readFile(path.join(appRoot, 'package.json'), 'utf8'));
  await expect(page.locator('#version')).toHaveText(`Second Mind ${release.version} · Claude SDK`);
  await page.screenshot({ path: path.join(build, 'desktop-first-run.png') });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await application.evaluate(async ({ dialog, safeStorage }, { selectedPath, useSystemKeyring }) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [selectedPath] });
    if (useSystemKeyring) {
      if (!safeStorage.isEncryptionAvailable() || safeStorage.getSelectedStorageBackend() !== 'gnome_libsecret') {
        throw new Error('The isolated Secret Service keyring is unavailable');
      }
    } else if (process.platform !== 'win32') {
      // Test-only, ephemeral encryption avoids reading/writing a developer's
      // system keyring. Production main has no injection or plaintext fallback.
      const crypto = process.getBuiltinModule('node:crypto');
      const key = crypto.randomBytes(32);
      safeStorage.isEncryptionAvailable = () => true;
      safeStorage.getSelectedStorageBackend = () => 'test-memory';
      safeStorage.encryptString = (value) => {
        const iv = crypto.randomBytes(12);
        const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
        const encrypted = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
        return Buffer.concat([iv, cipher.getAuthTag(), encrypted]);
      };
      safeStorage.decryptString = (value) => {
        const decipher = crypto.createDecipheriv('aes-256-gcm', key, value.subarray(0, 12));
        decipher.setAuthTag(value.subarray(12, 28));
        return Buffer.concat([decipher.update(value.subarray(28)), decipher.final()]).toString('utf8');
      };
    }
  }, { selectedPath: vault, useSystemKeyring });
  await page.locator('#choose-vault-button').click();
  await page.waitForFunction(() => document.querySelector('#use-local-button').disabled === false);
  const grant = await page.evaluate(() => window.secondMindDesktop.getState()).then((state) => state.preferences.vaults[0]);
  assert.equal(grant.path, vault);
  await page.locator('#use-local-button').click();
  await expect.poll(async () => { const state = await page.evaluate(() => window.secondMindDesktop.getState()); return state.backend.state === 'ready' && state.mode === 'local' && !state.operation; }, { timeout: 60_000 }).toBe(true).catch(async (error) => {
    throw new Error(`Local workspace did not open: ${JSON.stringify(await page.evaluate(() => window.secondMindDesktop.getState()))}`, { cause: error });
  });
  const localState = await page.evaluate(() => window.secondMindDesktop.getState());
  assert.equal(localState.mode, 'local');
  assert.equal(localState.home, false);
  assert.equal(JSON.stringify(localState).includes('token'), false);
  const localPage = application.windows().find((candidate) => candidate !== page && candidate.url().startsWith(localState.backend.origin));
  assert.ok(localPage, 'local business page is attached');
  await localPage.waitForLoadState('domcontentloaded');
  const session = await localPage.evaluate(async () => (await fetch('/api/session')).json());
  assert.equal(session.authenticated, true);
  // Verify the actual workspace served by this installation, including old bookmarks.
  // A working login alone did not catch releases shipping the previous UI.
  await expect(localPage.locator('.knowledge-heading h1')).toHaveText('Second Mind');
  await expect(localPage.locator('.knowledge-heading .sm-seal')).toBeVisible();
  await expect(localPage.locator('#sm-theme')).toBeVisible();
  await expect(localPage.locator('#knowledge-new-conversation')).toBeVisible();
  await expect(localPage.locator('#knowledge-prompt')).toBeInViewport({ ratio: 0.9 });
  await expect(localPage.locator('#knowledge-send')).toBeInViewport();
  await expect(localPage.locator('#knowledge-review-open')).toBeVisible();
  const assets = ['knowledge.html', 'workspace.css', 'workspace.js', 'workspace-mark.svg', 'knowledge-writing.js', 'device-panel.js'];
  const servedWorkspace = await localPage.evaluate(async (names) => {
    const result = {};
    for (const name of [...names, '', 'index.html']) {
      const response = await fetch('/' + name, { cache: 'no-store' });
      if (!response.ok) throw new Error('Missing workspace asset ' + name + ': ' + response.status);
      result[name] = await response.text();
    }
    const mark = document.querySelector('.knowledge-heading .sm-seal');
    await mark.decode();
    if (!mark.naturalWidth || !getComputedStyle(document.documentElement).getPropertyValue('--rail').trim()) {
      throw new Error('Workspace icon or stylesheet did not render');
    }
    return result;
  }, assets);
  for (const [entry, body] of Object.entries(servedWorkspace)) {
    const source = !entry || entry === 'index.html' ? 'knowledge.html' : entry;
    const expected = await fs.readFile(path.join(appRoot, 'public', source), 'utf8');
    assert.ok(body === expected, 'Desktop served stale workspace contents at /' + entry);
  }
  assert.equal(await localPage.evaluate(() => typeof window.secondMindDesktop), 'undefined');
  assert.equal(await localPage.evaluate(() => document.cookie.includes('vaultmind_session')), false);
  await localPage.evaluate(async () => { await Promise.all(document.getAnimations().filter((animation) => Number.isFinite(animation.effect?.getComputedTiming().endTime)).map((animation) => animation.finished.catch(() => {}))); });
  await localPage.screenshot({ path: path.join(build, 'desktop-local-content-smoke.png'), animations: 'disabled' });
  const composite = await application.evaluate(async ({ desktopCapturer }) => {
    const isolatedDisplay = process.platform === 'linux';
    const sources = await desktopCapturer.getSources({ types: [isolatedDisplay ? 'screen' : 'window'], thumbnailSize: { width: 1440, height: 1000 } });
    const source = isolatedDisplay ? sources[0] : sources.find((item) => item.name.startsWith('Second Mind'));
    if (!source || source.thumbnail.isEmpty()) return null;
    return source.thumbnail.toPNG().toString('base64');
  }).catch(() => null);
  if (composite) await fs.writeFile(path.join(build, 'desktop-local-smoke.png'), Buffer.from(composite, 'base64'));
  else t.diagnostic('Native composed-window screenshot unavailable in this desktop session; per-view screenshots were recorded. This does not verify visible interactive desktop presentation.');
  const unauthenticated = await fetch(`${localState.backend.origin}/api/session`);
  assert.equal(unauthenticated.status, 401);

  // An already open desktop can offer a link without reloading the draft.
  // A separate ephemeral partition acts as the second device on loopback.
  await localPage.fill('#knowledge-prompt', '保留这一行草稿');
  await localPage.click('#writing-open');
  await localPage.click('[data-writing-kind="scratch"]');
  await localPage.click('[data-template="reading"]');
  await expect(localPage.locator('#knowledge-prompt')).toHaveValue('保留这一行草稿');
  // Use the shipped offline OCR worker and data, including packaged builds.
  await expect(localPage.locator('#knowledge-send')).toHaveText('搜原文');
  await localPage.fill('#knowledge-prompt', '先建立索引');
  await localPage.click('#knowledge-send');
  await expect(localPage.locator('#image-text-status')).toContainText('已识别 1 / 1', { timeout: 30000 });
  await localPage.locator('.image-text-label').first().click();
  await expect.poll(() => localPage.locator('.image-proof img').evaluate(img => img.naturalWidth)).toBe(960);
  await expect(localPage.locator('.image-proof')).toContainText('关键词查找');
  await localPage.keyboard.press('Escape');
  await localPage.keyboard.press('Escape');
  await localPage.fill('#knowledge-prompt', '保留这一行草稿');
  await page.locator('#connections-button').click();
  await page.locator('#host-devices').click();
  await expect(localPage.locator('#pd-off')).toBeVisible({ timeout: 10000 });
  await expect(localPage.locator('#knowledge-prompt')).toHaveValue('保留这一行草稿');
  await localPage.selectOption('#pd-address', '127.0.0.1');
  await localPage.click('#pd-start');
  await expect(localPage.locator('#pd-invite')).toBeVisible();
  const readerUrl = new URL(await localPage.locator('#pd-url').innerText());
  const pairingCode = (await localPage.locator('#pd-code').innerText()).replace(/\s/g, '');
  assert.equal(readerUrl.hostname, '127.0.0.1');
  assert.notEqual(readerUrl.origin, localState.backend.origin);
  await page.locator('#connections-button').click();
  await page.fill('#device-address', readerUrl.host);
  await page.click('#join-device');
  await expect.poll(() => application.windows().some(win => win.url().startsWith(readerUrl.origin))).toBeTruthy();
  const guest = application.windows().find(win => win.url().startsWith(readerUrl.origin));
  await guest.fill('#code', pairingCode);
  await guest.click('#join');
  await expect(guest.locator('#check')).toBeVisible();
  const comparison = await guest.locator('#check').innerText();
  assert.equal(await guest.evaluate(() => typeof window.secondMindDesktop), 'undefined');
  await page.click('#connections-button');
  await page.click('#use-local-button');
  await expect(localPage.locator('#pd-compare')).toHaveText(comparison, { timeout: 8000 });
  await expect(localPage.locator('#pd-ai')).not.toBeChecked();
  await expect(localPage.locator('#pd-workspace')).not.toBeChecked();
  await localPage.check('#pd-workspace');
  await localPage.click('#pd-approve');
  await expect(localPage.locator('#pd-active')).toBeVisible();
  await page.click('#connections-button');
  await page.click('#back-device');
  await expect(guest.locator('#reader')).toBeVisible({ timeout: 8000 });
  await expect(guest.locator('#ask')).toBeHidden();
  await guest.fill('#query', '关键词检索');
  await guest.click('#send');
  await expect(guest.locator('.source').first()).toContainText('测试笔记.md');
  await guest.screenshot({ path: path.join(build, 'desktop-paired.png') });
  await guest.click('[data-tool="diary"]');
  await guest.selectOption('#template', 'three-lines');
  await guest.fill('#query', '配对设备写作测试');
  await expect(guest.locator('#make')).toHaveText('预览');
  await guest.click('#make');
  await expect(guest.locator('#draft[open]')).toBeVisible();
  await expect(guest.locator('#draft-content')).toHaveValue(/配对设备写作测试/);
  await guest.click('#save');
  await expect(guest.locator('#work-message')).toContainText('已保存到');
  const receipt = (await guest.locator('#work-message').innerText()).replace(/^已保存到 /, '');
  assert.match(await fs.readFile(path.join(vault, receipt), 'utf8'), /配对设备写作测试/);
  await guest.click('#leave');
  await page.click('#connections-button');
  await page.click('#use-local-button');
  await expect(localPage.locator('#pd-off')).toBeVisible({ timeout: 8000 });
  await localPage.click('#pd-close');
  assert.deepEqual((await page.evaluate(() => window.secondMindDesktop.getState())).preferences.connections, []);
  await localPage.fill('#knowledge-prompt', '');

  const selectedKnowledgeBase = await localPage.locator('#knowledge-base-select').inputValue();
  assert.ok(selectedKnowledgeBase && selectedKnowledgeBase !== 'default', 'desktop generated registry ID is selected');
  // Fresh desktop workspaces have no provider. Exercise the real loopback
  // backend, file link, captured line and Electron save path before setup.
  const exportPath = path.join(fixture, '回顾 导出.md');
  await application.evaluate(({ app, dialog }, { fixture, exportPath }) => {
    app.setPath('downloads', fixture);
    dialog.testSaveChoices = [];
    dialog.showSaveDialogSync = (_window, options) => {
      dialog.testSaveChoices.push(options.defaultPath);
      return dialog.testSaveChoices.length > 1 ? exportPath : undefined;
    };
  }, { fixture, exportPath });
  await expect(localPage.locator('#knowledge-send')).toHaveText('搜原文');
  await localPage.fill('#knowledge-prompt', '关键词检索');
  await localPage.click('#knowledge-send');
  await localPage.locator('.knowledge-search-result').first().click();
  await localPage.click('#knowledge-clip .clip-main');
  await localPage.locator('#knowledge-clip button:has-text("查看回顾")').click();
  const review = localPage.locator('#knowledge-review');
  await review.locator('[data-check]').click();
  await expect(review.locator('.review-ok')).toBeVisible();
  const readChoices = () => application.evaluate(({ dialog }) => dialog.testSaveChoices);
  await review.locator('[data-download]').click();
  await expect.poll(readChoices).toHaveLength(1);
  assert.match(path.basename((await readChoices())[0]), /^Second-Mind-\d{4}-\d\d-\d\d\.md$/u);
  await assert.rejects(fs.access(exportPath), { code: 'ENOENT' });
  await review.locator('[data-download]').click();
  await expect.poll(readChoices).toHaveLength(2);
  await expect.poll(() => fs.readFile(exportPath, 'utf8').catch(() => ''), { timeout: 8000 })
    .toContain('[[测试笔记.md]] · 第 3 行（已复核）');
  await review.locator('[data-close]').click();
  await localPage.click('#knowledge-find-dialog header button');
  assert.equal(await fs.readFile(path.join(vault, '测试笔记.md'), 'utf8'), '# 桌面测试\n\n这是关键词检索与文件路径测试。\n');
  const adminLink = localPage.locator('.knowledge-drive-back');
  await expect(adminLink).toHaveAttribute('href', `/admin-config.html?knowledgeBaseId=${encodeURIComponent(selectedKnowledgeBase)}`);
  await adminLink.click();
  await localPage.waitForURL(/\/admin-config\.html\?knowledgeBaseId=/);
  assert.equal(new URL(localPage.url()).searchParams.get('knowledgeBaseId'), selectedKnowledgeBase);
  await expect(localPage.locator('.confirmation-card')).toBeHidden();
  await localPage.goto(`${localState.backend.origin}/`);
  const pdfFrameUrl = await localPage.evaluate(() => {
    const blob = new Blob(['%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\n%%EOF'], { type: 'application/pdf' });
    const url = URL.createObjectURL(blob);
    const frame = document.createElement('iframe');
    frame.id = 'desktop-pdf-smoke';
    frame.src = url;
    document.body.append(frame);
    return url;
  });
  await expect.poll(() => localPage.frames().some((frame) => frame.url() === pdfFrameUrl), { timeout: 10_000 }).toBe(true);

  await page.evaluate(() => window.secondMindDesktop.showHome());
  const a = await page.evaluate((url) => window.secondMindDesktop.saveConnection({ name: '测试服务器 A', url, trustedHttp: true }), first.url);
  await page.evaluate((id) => window.secondMindDesktop.connect(id), a.id);
  const remoteA = application.windows().find((candidate) => candidate.url() === first.url);
  assert.ok(remoteA);
  assert.equal(await remoteA.evaluate(() => typeof window.secondMindDesktop), 'undefined');
  assert.equal((await page.evaluate(() => window.secondMindDesktop.getState())).backend.state, 'ready');
  assert.ok(first.requests.length > 0);
  assert.ok(first.requests.every(({ headers }) => !headers['x-secondmind-desktop-token'] && !String(headers.cookie).includes('vaultmind_session')));
  assert.equal(await page.locator('#connection-warning').isVisible(), true);

  await page.evaluate(() => window.secondMindDesktop.showHome());
  const b = await page.evaluate((url) => window.secondMindDesktop.saveConnection({ name: '测试服务器 B', url, trustedHttp: true }), second.url);
  await page.evaluate((id) => window.secondMindDesktop.connect(id), b.id);
  assert.ok(second.requests.every(({ headers }) => !String(headers.cookie).includes('remote=Server A')));
  await page.evaluate(() => window.secondMindDesktop.showHome());
  await page.locator('#use-local-button').click();
  await expect.poll(async () => (await page.evaluate(() => window.secondMindDesktop.getState())).mode).toBe('local');
  assert.equal((await page.evaluate(() => window.secondMindDesktop.getState())).backend.origin, localState.backend.origin);
  await application.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close());
  assert.equal(await application.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isVisible()), false);
  await application.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].show());
  assert.equal((await page.evaluate(() => window.secondMindDesktop.getState())).backend.state, 'ready');
  assert.deepEqual(errors, []);
  await page.evaluate(() => window.secondMindDesktop.showHome());
  await page.screenshot({ path: path.join(build, 'desktop-connections-smoke.png') });

  const anotherVault = path.join(fixture, '第二个 Vault');
  await fs.mkdir(path.join(anotherVault, '.obsidian'), { recursive: true });
  await fs.writeFile(path.join(anotherVault, '独立笔记.md'), '# 第二个知识库\n');
  await application.evaluate(({ dialog }, selectedPath) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [selectedPath] }); }, anotherVault);
  const anotherGrant = await page.evaluate(() => window.secondMindDesktop.chooseVault());
  assert.equal((await page.evaluate(() => window.secondMindDesktop.getState())).preferences.vaults.length, 2);
  await page.evaluate((id) => window.secondMindDesktop.removeVault(id), grant.id);
  const remainingState = await page.evaluate(() => window.secondMindDesktop.getState());
  assert.deepEqual(remainingState.preferences.vaults.map((item) => item.id), [anotherGrant.id]);
  assert.equal(remainingState.backend.state, 'ready');
  await fs.access(path.join(vault, '测试笔记.md'));
  await page.evaluate((id) => window.secondMindDesktop.removeVault(id), anotherGrant.id);
  const stoppedState = await page.evaluate(() => window.secondMindDesktop.getState());
  assert.equal(stoppedState.backend.state, 'stopped');
  assert.equal(stoppedState.preferences.vaults.length, 0);
  assert.equal(stoppedState.home, true);
  await fs.access(path.join(anotherVault, '独立笔记.md'));

  // Start over with the bundled sample, using only a temporary parent.
  await application.evaluate(({ dialog }) => {
    dialog.showOpenDialog = async () => ({ canceled: true, filePaths: [] });
  });
  await page.evaluate(() => window.secondMindDesktop.createDemo());
  assert.equal((await page.evaluate(() => window.secondMindDesktop.getState())).preferences.vaults.length, 0);
  await application.evaluate(({ dialog }, selectedPath) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [selectedPath] });
  }, await fs.realpath(fixture));
  await page.locator('#create-demo-button').click();
  await expect.poll(async () => {
    const state = await page.evaluate(() => window.secondMindDesktop.getState());
    return state.mode === 'local' && !state.operation && !state.home;
  }, { timeout: 40_000 }).toBe(true);
  const demoState = await page.evaluate(() => window.secondMindDesktop.getState());
  const demo = application.windows().find(candidate => candidate.url().startsWith(demoState.backend.origin));
  assert.equal(demoState.preferences.vaults.length, 1);
  assert.equal(demoState.preferences.vaults[0].path, path.join(await fs.realpath(fixture), 'Second-Mind-Demo'));
  await expect(demo.locator('[data-sample-search]')).toBeVisible();
  await demo.screenshot({ path: path.join(build, 'desktop-review-guide.png'), animations: 'disabled' });
  // A configured model puts live questions first. The recording stays collapsed.
  const live = await demo.locator('[data-study-question]').isVisible();
  assert.equal(await demo.locator('.study-replay').evaluate(box => box.open), !live);
  if (live) {
    await expect(demo.locator('#knowledge-send')).toHaveText('问 AI');
    await demo.locator('.study-replay summary').click();
  }
  await expect(demo.locator('.study-replay strong')).toContainText('总结长文');
  await demo.locator('.study-followup').click();
  await expect(demo.locator('.study-replay strong')).not.toContainText('总结长文');
  await demo.locator('.study-followup').click();
  await demo.locator('[data-replay-source="投机解码.md"][data-row="5"]').first().click();
  await expect(demo.locator('mark.knowledge-cited-passage')).toContainText('投机解码');
  await demo.locator('#knowledge-source-close').click();
  await demo.locator('[data-sample-search]').click();
  await expect(demo.locator('.knowledge-search-result').filter({ hasText: '投机解码.md' }).first()).toBeVisible();
  await demo.locator('#knowledge-find-dialog header button').click();
  await page.evaluate(() => window.secondMindDesktop.showHome());
  await page.evaluate(id => window.secondMindDesktop.removeVault(id), demoState.preferences.vaults[0].id);
  await fs.access(path.join(fixture, 'Second-Mind-Demo', '投机解码.md'));
  assert.deepEqual(errors, []);
});
