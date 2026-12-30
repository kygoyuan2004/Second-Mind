import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { strFromU8, unzipSync } from 'fflate';
import { readSamples } from './site-trial.mjs';

const file = (name, data) => ({ name, mimeType: 'text/markdown', buffer: Buffer.from(data) });

async function checkInstaller(page, release) {
  await page.locator('#hero .button.primary').click();
  const target = page.locator('#target-device');
  const preference = page.locator('#target-edition');
  const suggested = page.locator('#suggested-file');
  assert.equal(await suggested.getAttribute('href'), '#downloads');
  assert.equal(await preference.inputValue(), 'pi');
  for (const edition of release.editions) {
    await preference.selectOption(edition.id);
    for (const asset of edition.assets) {
      await target.selectOption([asset.os, asset.arch, asset.format].join('-'));
      if (!asset.sha256) {
        assert.equal(await suggested.getAttribute('href'), '#downloads');
        continue;
      }
      assert.equal(await suggested.getAttribute('href'), asset.url);
      assert.ok((await suggested.innerText()).includes('v' + edition.version));
      assert.ok((await suggested.innerText()).includes(Math.round(asset.bytes / 1_000_000) + ' MB'));
    }
    await target.selectOption('docker');
    assert.equal(await suggested.getAttribute('href'), '#docker-' + edition.id);
    if (edition.id === 'claude') {
      await target.selectOption('macos-arm64-.dmg');
      assert.equal(await suggested.getAttribute('href'), '#docker-claude');
    }
  }
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await page.locator('.download-try a').click();
}

async function checkLesson(page, sample) {
  assert.equal(await page.locator('.lesson-turn:visible').count(), 1);
  for (const [i, references] of [[[1, 4], [0, 5]], [[0, 3], [0, 4]]].entries()) {
    const turn = page.locator(`[data-turn="${i}"]`);
    assert.ok(await turn.isVisible());
    await turn.locator('summary').click();
    assert.ok((await turn.locator('ol li').count()) >= 3);
    await turn.locator('summary').click();
    for (const [j, [n, line]] of references.entries()) {
      const link = turn.locator('[data-reference]').nth(j);
      await link.press('Enter');
      const passage = turn.locator('[data-passage]:visible');
      assert.equal(await passage.getAttribute('data-sample'), String(n));
      assert.equal(await passage.getAttribute('data-row'), String(line));
      assert.equal(await passage.locator('mark').innerText(), sample.notes[n].text.split('\n')[line - 1]);
      assert.equal(await link.getAttribute('aria-current'), 'true');
      assert.ok(await passage.evaluate(node => document.activeElement === node));
      await passage.locator('[data-locate]').click();
      const original = page.locator(`#note-lines [data-line="${line}"]`);
      assert.equal(await original.getAttribute('data-cited'), '');
      assert.equal(await original.locator('.line-body').innerText(), sample.notes[n].text.split('\n')[line - 1]);
    }
    await turn.locator('[data-follow]').click();
  }
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.locator('[data-save-lesson]').click(),
  ]);
  assert.equal(download.suggestedFilename(), 'Second-Mind-QA.md');
  const md = await readFile(await download.path(), 'utf8');
  assert.ok(md.includes('## Question 2') || md.includes('## 第 2 问'));
  for (const [n, i] of [[1, 4], [0, 5], [0, 3], [0, 4]]) {
    assert.ok(md.includes('[[' + sample.notes[n].name + ']]'));
    assert.ok(md.includes(sample.notes[n].text.split('\n')[i - 1]));
  }
  assert.ok(!md.includes(sample.notes[2].name));
  const keep = page.locator('[data-passage]:visible [data-keep]');
  await keep.click();
  assert.equal(await page.locator('.trial-entry').count(), 1);
  assert.equal(await page.inputValue('.trial-entry select'), 'learning');
  await page.fill('.trial-entry input', 'Test the first token');
  await keep.click();
  assert.equal(await page.locator('.trial-entry').count(), 1);
  assert.equal(await page.inputValue('.trial-entry input'), 'Test the first token');
  page.once('dialog', dialog => dialog.accept());
  await page.locator('#clear-trial').click();
  assert.equal(await page.locator('.trial-entry').count(), 0);
}

async function checkTrial(page, { language, mobile, sample }) {
  const en = language === 'en';
  const goReview = async () => {
    if (mobile) await page.locator('[aria-controls="selection"]').click();
  };
  await checkLesson(page, sample);
  const row = page.locator('[data-line="5"]').first();
  const quote = sample.notes[0].text.split('\n')[4];
  await row.waitFor();
  const guide = page.locator('#reader-help');
  const start = await guide.innerText();
  assert.equal(await row.getAttribute('data-suggested'), '');
  await page.selectOption('#note-select', '1');
  assert.notEqual(await guide.innerText(), start);
  assert.equal(await page.locator('[data-suggested]').count(), 0);
  await page.selectOption('#note-select', '0');
  assert.equal(await guide.innerText(), start);
  assert.equal(await row.locator('.line-body').textContent(), quote);
  await row.press('Enter');
  assert.equal(await row.getAttribute('aria-pressed'), 'true');
  await goReview();
  const brief = page.locator('.review-format [value=brief]');
  const full = page.locator('.review-format [value=full]');
  await brief.check();
  assert.equal(await page.isDisabled('#download-note'), true);
  assert.equal(await page.isDisabled('#copy-note'), true);
  assert.equal(await page.inputValue('#export-text'), '');
  await full.check();
  await page.selectOption('.entry-head select', 'done');
  await page.fill('.trial-entry input', en ? 'Distinguish prefill and decoding' : '区分生成与预填充');
  await page.fill('#next-steps', 'Measure TTFT\nCheck the cache');
  page.once('dialog', dialog => dialog.dismiss());
  await page.locator('.trial-entry .remove-line').click();
  assert.equal(await page.locator('.trial-entry input').inputValue(), en ? 'Distinguish prefill and decoding' : '区分生成与预填充');
  await page.locator('.return-to-line').click();
  assert.equal(await row.evaluate(element => document.activeElement === element), true);
  await goReview();
  const [event] = await Promise.all([page.waitForEvent('download'), page.locator('#download-note').click()]);
  const downloaded = await readFile(await event.path(), 'utf8');
  assert.equal(downloaded, await page.inputValue('#export-text'));
  for (const piece of ['[[' + sample.notes[0].name + ']]', quote, en ? 'Line 5' : '第 5 行',
    en ? '## Completed' : '## 已完成', '- [ ] Measure TTFT\n- [ ] Check the cache']) {
    assert.ok(downloaded.includes(piece), piece);
  }
  await brief.check();
  assert.equal(await page.locator('#export-text').isVisible(), true);
  const [briefDownload] = await Promise.all([page.waitForEvent('download'), page.locator('#download-note').click()]);
  const shared = await readFile(await briefDownload.path(), 'utf8');
  assert.ok(briefDownload.suggestedFilename().endsWith('-brief.md'));
  assert.equal(shared, await page.inputValue('#export-text'));
  assert.ok(shared.includes(en ? '## Completed\n\n- Distinguish prefill and decoding' : '## 已完成\n\n- 区分生成与预填充'));
  assert.ok(shared.includes('- [ ] Measure TTFT'));
  for (const piece of [sample.notes[0].name, quote, en ? 'Line 5' : '第 5 行']) assert.ok(!shared.includes(piece));
  await full.check();
  assert.equal(await page.inputValue('#export-text'), downloaded);
  await page.locator('#clear-trial').click();
  await goReview();
  const carry = page.locator('.carryover');
  await carry.locator('[type=file]').setInputFiles(file('last.md', downloaded.replace('- [ ] Check', '- [x] Check')));
  await carry.locator('[data-pending]').waitFor();
  assert.equal(await carry.locator('[type=checkbox]').count(), 1);
  assert.equal(await page.inputValue('#next-steps'), '');
  await carry.locator('[data-pending] button').first().click();
  assert.equal(await page.inputValue('#next-steps'), 'Measure TTFT');

  // A denied clipboard must leave the complete Markdown selected for manual copy.
  await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true }));
  await page.locator('#copy-note').click();
  const exported = page.locator('#export-text');
  await exported.waitFor();
  assert.ok(await exported.evaluate(e => e.value.length > 0 && e.selectionEnd - e.selectionStart === e.value.length));
  const local = page.locator('#local-files');
  const own = file('Local.md', '# Test\r\n\r\n<img src="example.jpg"> ![[file.png]]\r\n' +
    '推理'.repeat(500) + ' HiddenHit 📚\n' + 'line\n'.repeat(55) + 'LastWord');
  // Failed reads and cancelled replacements must not reset the user's work.
  for (const batch of [[file('empty.md', [0])], [file('nonUTF8.md', [255])], [file('large.md', Buffer.alloc(2 * 1024 * 1024 + 1))],
    [file('x.md', 'A'), file('X.md', 'B')], [file('x.txt', 'test')], Array.from({ length: 31 }, (_, n) => file(n + '.md', 'note'))]) {
    await local.setInputFiles(batch);
    await page.waitForFunction(() => !document.getElementById('choose-files').disabled);
    assert.ok(await page.locator('#trial-status').textContent());
    assert.equal(await page.inputValue('#next-steps'), 'Measure TTFT');
  }
  for (const accept of [false, true]) {
    page.once('dialog', dialog => accept ? dialog.accept() : dialog.dismiss());
    await local.setInputFiles(own);
    await page.waitForFunction(() => !document.getElementById('choose-files').disabled);
    assert.equal(await page.inputValue('#next-steps'), accept ? '' : 'Measure TTFT');
  }
  assert.equal(await page.locator('#note-lines img').count(), 0);
  assert.equal(await page.isDisabled('#clear-trial'), true);
  await page.locator('[data-line="3"]').click();
  await page.fill('#note-filter', 'hiddenhit');
  const match = page.locator('[data-line="4"]');
  assert.match(await match.innerText(), /HiddenHit 📚/u);
  await match.click();
  await page.fill('#note-filter', 'lastword');
  await page.locator('[data-line="60"]').click();
  await goReview();
  await page.locator('.return-to-line').last().click();
  assert.equal(await page.locator('[data-line="60"]').getAttribute('aria-pressed'), 'true');
  const result = await exported.inputValue();
  assert.ok(result.includes('[[Local.md]]'));
  assert.ok(result.includes('HiddenHit 📚'));
  assert.ok(!result.includes('<img') || result.includes('\\<img'));
  assert.ok(!result.includes('![[file.png]]'));
  assert.ok(!result.includes('Measure TTFT'));
  page.once('dialog', dialog => dialog.dismiss());
  await page.locator('[data-passage]:visible [data-keep]').click();
  assert.equal(await exported.inputValue(), result);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  assert.deepEqual(await page.evaluate(() => [localStorage.length, sessionStorage.length, document.cookie]), [0, 0, '']);
}

async function checkHome(page, language, sample) {
  const dimensions = await page.evaluate(async () => {
    const card = new Image();
    const canonical = new URL(document.querySelector('meta[property="og:image"]').content);
    card.src = canonical.pathname;
    await card.decode();
    return [card.naturalWidth, card.naturalHeight];
  });
  assert.deepEqual(dimensions, [1200, 630]);
  const tab = page.locator('#day-1');
  assert.equal(await tab.getAttribute('aria-selected'), 'true');
  assert.equal(await page.locator('#quote-1 p').textContent(), sample.notes[0].text.split('\n')[4]);
  await tab.press('ArrowLeft');
  assert.ok(await page.locator('#quote-0').isVisible());
  await page.locator('#day-0').press('End');
  assert.equal(await page.locator('#quote-2 p').textContent(), sample.notes[2].text.split('\n')[3]);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));

  await page.locator('.open-proof').click();
  const proof = page.locator('#proof-dialog');
  assert.ok(await proof.locator('#passage-9').isVisible());
  await proof.locator('[data-inspect="15"]').click();
  assert.ok(await proof.locator('#passage-15').isVisible());
  await proof.locator('.proof-turn:visible .proof-next').click();
  await proof.locator('[data-inspect="27"]').click();
  assert.equal(await proof.locator('output').textContent(), '37 / 1,000 = 3.7%');
  await proof.locator('#misses').press('ArrowRight');
  assert.equal(await proof.locator('output').textContent(), '38 / 1,000 = 3.8%');
  await proof.locator('.proof-close').click();

  const movie = page.locator('.recording video');
  assert.equal(await movie.evaluate(v => v.paused && !v.autoplay && v.preload === 'none'), true);
  assert.ok((await movie.getAttribute('poster')).endsWith('review-' + language + '.jpg'));
  assert.equal(await page.locator('[data-film]').count(), 7);
  // The writing walkthrough spans the same columns as the short films above it.
  const writing = await page.locator('#writing').boundingBox();
  const grid = await page.locator('.short-grid').boundingBox();
  const copy = await page.locator('.writing-copy').boundingBox();
  const watch = await page.locator('.writing-watch').boundingBox();
  const editor = page.locator('.writing-editor');
  assert.equal(await editor.getAttribute('href'), '/Second-Mind/templates/');
  const action = await editor.boundingBox();
  assert.ok(action.y >= watch.y + watch.height - 1 && action.x + action.width <= writing.x + writing.width + 1);
  assert.ok(Math.abs(writing.width - grid.width) < 2);
  assert.ok(copy.x + copy.width <= watch.x + 1 || copy.y + copy.height <= watch.y + 1);
  assert.ok(watch.x + watch.width <= writing.x + writing.width + 1);
  assert.equal(await page.locator('#paired-questions [data-device-time]').count(), 5);
  assert.equal(await page.locator('#paired-workspace [data-device-time]').count(), 6);
  assert(await page.locator('#paired-workspace').isVisible());
  assert(!(await page.locator('#paired-questions').isVisible()));
  await page.locator('#tab-workspace').press('End');
  assert.equal(await page.locator('#tab-clues').getAttribute('aria-selected'), 'true');
  assert.ok(await page.locator('#lecture-index').isVisible());
  const search = page.locator('#slide-query');
  await search.fill('SCAN ９４０');
  assert.ok(await page.locator('#lecture-scan').isVisible());
  assert.ok(!await page.locator('#lecture-index').isVisible());
  await search.fill('索引 940');
  assert.equal(await page.locator('#paired-clues [data-slide-text]:visible').count(), 0);
  assert.equal(await page.locator('#paired-clues [aria-controls]:visible').count(), 0);
  await page.locator('.slide-empty button').click();
  assert.equal(await search.inputValue(), '');
  assert.equal(await page.locator('#paired-clues [aria-controls]:visible').count(), 2);
  await page.locator('#tab-clues').press('Home');
  assert.equal(await movie.evaluate(v => v.muted), false);
  assert.equal(await page.locator('.sound-choice').count(), Number(language === 'zh'));
  if (await movie.evaluate(v => Boolean(v.canPlayType('video/mp4; codecs="avc1.640028"')))) {
    const full = page.locator('#tour-video');
    assert.equal(await full.evaluate(v => v.paused && !v.autoplay && v.preload === 'none'), true);
    assert.equal(await full.locator('track').count(), 2);
    assert.equal(await page.locator('.tour-chapters a').count(), 9);
    // Activating a track should not queue a subtitle download behind a video.
    // Browsers may have already selected the default language on page load.
    const requests = [];
    const watch = req => { if (req.url().endsWith('.vtt')) requests.push(req.url()); };
    page.on('request', watch);
    await page.locator('.tour-chapters [data-tour="126"]').click();
    await page.waitForFunction(() => {
      const v = document.querySelector('#tour-video');
      return v.duration === 168 && v.currentTime >= 126 && v.readyState >= 2 && !v.paused;
    });
    await full.evaluate(v => { for (const track of v.textTracks) track.mode = 'hidden'; });
    await page.waitForFunction(() => Array.from(document.querySelector('#tour-video').textTracks)
      .every(track => track.cues?.length === 44));
    await page.locator('[data-moment="144"]').click();
    await page.waitForFunction(() => document.querySelector('#tour-video').currentTime >= 144);
    assert.equal(await page.locator('.tour-list [aria-current]').getAttribute('data-moment'), '144');
    await page.locator('.tour-close').click();
    await page.waitForFunction(() => document.querySelector('#tour-video').paused);
    await page.locator('[data-seek="20.25"]').click();
    await page.waitForFunction(() => {
      const v = document.querySelector('.recording video');
      return v.currentTime >= 20.25 && v.readyState >= 2 && !v.paused;
    });
    await movie.evaluate(v => v.pause());
    const media = await movie.evaluate(v => [v.videoWidth, v.videoHeight, v.duration, v.currentTime]);
    assert.deepEqual(media.slice(0, 3), [1536, 960, 45]);
    assert.ok(media[3] < 25);
    await movie.evaluate(v => { v.textTracks[0].mode = 'hidden'; });
    await page.waitForFunction(() => document.querySelector('.recording video').textTracks[0].cues?.length >= 12);
    await page.locator('#paired-workspace [data-device-time="44"]').click();
    await page.waitForFunction(() => {
      const v = document.querySelector('#paired-workspace video');
      return v.currentTime >= 44 && v.readyState >= 2 && !v.paused;
    });
    const writingDemo = page.locator('#paired-workspace video');
    assert.equal(await writingDemo.evaluate(v => v.duration), 56);
    await writingDemo.evaluate(v => { v.textTracks[0].mode = 'hidden'; });
    await page.waitForFunction(() => document.querySelector('#paired-workspace video').textTracks[0].cues?.length >= 10);
    await page.locator('#tab-questions').click();
    assert(await writingDemo.evaluate(v => v.paused));
    await page.locator('[data-device-time="21.19"]').click();
    const paired = page.locator('#paired-questions video');
    await page.waitForFunction(() => {
      const v = document.querySelector('#paired-questions video');
      return v.currentTime >= 21.19 && v.readyState >= 2 && !v.paused;
    });
    assert.equal(await paired.evaluate(v => v.duration), 55);
    await page.locator('.writing-watch').click();
    await page.waitForFunction(() => document.querySelector('.film-slot video')?.duration === 44);
    await page.locator('.film-slot video').evaluate(v => { v.textTracks[0].mode = 'showing'; });
    await page.waitForFunction(() => document.querySelector('.film-slot video').textTracks[0].cues?.length === 16);
    page.off('request', watch);
    assert.deepEqual(requests, []);
    // A host can disallow embedded media. Trigger the native error path
    // and check that both the separate track and the selection recover.
    await page.locator('.film-slot track').dispatchEvent('error');
    await page.waitForFunction(lang => {
      const track = document.querySelector('.film-slot track');
      return track.src.endsWith('demo-writing-' + lang + '.vtt') && track.track.mode === 'showing'
        && track.track.cues?.length === 16;
    }, language);
    await page.locator('#short-film button').click();
    await page.waitForFunction(() => !document.querySelector('.film-slot video'));
    await page.locator('.short-grid a').last().click();
    const dialog = page.locator('#short-film');
    await page.waitForFunction(() => document.querySelector('.film-slot video')?.duration === 38);
    await page.waitForFunction(() => document.querySelector('#paired-questions video').paused);
    await dialog.locator('button').click();
    await dialog.waitFor({ state: 'hidden' });
    await page.waitForFunction(() => !document.querySelector('.film-slot video'));

    await page.locator('#tab-clues').click();
    await page.locator('.slide-replay').click();
    await page.waitForFunction(() => {
      const v = document.querySelector('.film-slot video');
      return v?.duration === 24 && !v.paused && v.currentTime > 0;
    });
    await dialog.locator('video').evaluate(v => { v.textTracks[0].mode = 'hidden'; v.currentTime = 14; });
    await page.waitForFunction(() => {
      const v = document.querySelector('.film-slot video');
      return !v.seeking && v.currentTime >= 14 && v.textTracks[0].cues?.length === 7;
    });
    await dialog.locator('button').click();
    await page.waitForFunction(() => !document.querySelector('.film-slot video'));
  }
}

async function disconnect(context) {
  // Playwright's WebKit offline emulation also breaks FileReader and
  // Blob.arrayBuffer() for in-memory data. Deny HTTP(S) at the routing layer
  // there. The request assertions below still reject any attempted connection.
  if (context.browser().browserType().name() === 'webkit') {
    await context.route(/^https?:\/\//u, route => route.abort('internetdisconnected'));
  } else {
    await context.setOffline(true);
  }
}

async function checkOfflineDownload(browser, page, language, sample) {
  const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#offline-download').click()]);
  assert.equal(download.suggestedFilename(), 'second-mind-offline-' + language + '.zip');
  const files = unzipSync(await readFile(await download.path()));
  const name = 'Second-Mind-Review-' + language + '.html';
  assert.deepEqual(Object.keys(files), [name]);
  const dir = await mkdtemp(path.join(os.tmpdir(), 'sm 离线 '));
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
  try {
    await disconnect(context);
    const entry = path.join(dir, name);
    await writeFile(entry, files[name]);
    const offline = await context.newPage();
    offline.setDefaultTimeout(8000);
    const errors = [];
    offline.on('request', req => { if (/^https?:/u.test(req.url())) errors.push(req.url()); });
    offline.on('pageerror', error => errors.push(error.message));
    offline.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
    await offline.goto(pathToFileURL(entry).href);
    assert.ok((await offline.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute('content')).includes("connect-src 'none'"));
    assert.equal(await offline.locator('script[src], link[rel="stylesheet"], a[href^="http"]').count(), 0);
    await checkTrial(offline, { language, mobile: true, sample });
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
    await rm(dir, { recursive: true, force: true });
  }
}

export async function verifyReviewJourneys(browser, origin, release) {
  for (const language of ['zh', 'en']) {
    const sample = await readSamples(language);
    const home = origin + '/Second-Mind/' + (language === 'en' ? 'en/' : '');
    for (const width of [1440, 390, 320]) {
      const context = await browser.newContext({
        viewport: { width, height: 844 }, colorScheme: width === 390 ? 'dark' : 'light',
        reducedMotion: 'reduce', locale: language === 'en' ? 'en-US' : 'zh-CN',
      });
      const page = await context.newPage();
      page.setDefaultTimeout(8000);
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      page.on('request', req => {
        if (req.method() !== 'GET' || (!req.url().startsWith(origin + '/') && !req.url().startsWith('blob:'))) errors.push(req.url());
      });
      if (width === 390) {
        await page.goto(home + '#image-search');
        assert.ok(await page.locator('#slide-guide').isVisible());
        assert.ok(await page.locator('#slide-query').isVisible());
        assert.ok(!await page.locator('#pair-guide').isVisible());
        await page.locator('.short-title [href="#devices"]').click();
        await page.locator('#pair-guide').waitFor();
        assert.ok(!await page.locator('#slide-query').isVisible());
        await page.locator('.short-title [href="#image-search"]').click();
        await page.locator('#slide-query').waitFor();
        await page.locator('.short-title [href="#devices"]').click();
        await page.locator('#pair-guide').waitFor();
      } else {
        await page.goto(home);
      }
      await checkHome(page, language, sample);
      if (width === 390 && language === 'zh') {
        await page.locator('.writing-editor').click();
        await page.waitForURL(origin + '/Second-Mind/templates/');
        await page.locator('[data-kind="日记"]').click();
        assert.equal(await page.locator('#options button').count(), 3);
        await page.locator('#fields input').first().fill('今日进展');
        const [file] = await Promise.all([
          page.waitForEvent('download'), page.locator('#download').click(),
        ]);
        assert.equal(file.suggestedFilename(), '研究进度.md');
        const template = await readFile(await file.path(), 'utf8');
        assert.ok(template.startsWith('# {{date}} 日记\n\n## 今日进展\n\n{{content}}'));
        await page.locator('a.brand').click();
        await page.waitForURL(home + '#writing');
      }
      if (width === 390) await checkInstaller(page, release);
      else await page.locator('#hero .try-now').click();
      await page.waitForURL(home + 'try/');
      await page.waitForLoadState('networkidle');
      await disconnect(context);
      const extra = [];
      page.on('request', req => { if (!req.url().startsWith('blob:')) extra.push(req.url()); });
      await checkTrial(page, { language, mobile: width < 851, sample });
      assert.deepEqual(extra, [], 'no network activity while reviewing local notes');
      assert.deepEqual(errors, []);
      await context.close();
    }
    const staticPage = await browser.newPage({ javaScriptEnabled: false, viewport: { width: 360, height: 844 } });
    await staticPage.goto(home);
    assert.equal(await staticPage.locator('video track[src^="/Second-Mind/assets/videos/"][src$=".vtt"]').count(), 5);
    assert.equal(await staticPage.locator('.device-clips figure:visible video').count(), 2);
    assert.equal(await staticPage.locator('.case-passage:visible').count(), 3);
    await staticPage.locator('#hero .try-now').click();
    await staticPage.waitForURL(home + 'try/');
    await staticPage.locator('#note-lines [data-note]').first().waitFor();
    assert.equal(await staticPage.locator('#note-lines [data-note]:visible').count(), 3);
    assert.ok(await staticPage.locator('noscript').isVisible());
    assert.equal(await staticPage.locator('[data-passage]:visible').count(), 4);
    assert.equal(await staticPage.locator('[data-turn]:visible').count(), 2);
    const response = await staticPage.request.get(origin + '/Second-Mind/assets/' + sample.zipName);
    const files = unzipSync(new Uint8Array(await response.body()));
    assert.equal(Object.keys(files).length, 4);
    assert.ok(files['Second-Mind-Demo/.obsidian/']);
    for (const note of sample.notes) assert.equal(strFromU8(files['Second-Mind-Demo/' + note.name]), note.text);
    await checkOfflineDownload(browser, staticPage, language, sample);
    await staticPage.close();
  }
  console.log('10 review journeys passed, including two recorded turns, four citations, both languages, offline HTML, local-only file handling, carryover and sample ZIPs.');
}
