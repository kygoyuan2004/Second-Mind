import { copyFile, lstat, mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { offlineAssets, packageOfflineTrial } from './site-offline.mjs';
import { readSamples, renderNotebook, renderTrial } from './site-trial.mjs';
import { checkReleaseManifest, desktopVersion, renderDownload } from './download-page.mjs';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));

export const REPOSITORY_ROOT = path.resolve(SCRIPT_DIR, '..');
export const SITE_SOURCE = path.join(REPOSITORY_ROOT, 'site');
export const SITE_OUTPUT = path.join(REPOSITORY_ROOT, 'dist', 'pages');
export const SCREENSHOT_SOURCE = path.join(REPOSITORY_ROOT, 'docs', 'assets');
export const SITE_BASE = '/Second-Mind/';
export const REQUIRED_SCREENSHOTS = Object.freeze([
  'second-mind-qa.png',
  'second-mind-source.png',
  'second-mind-schedule.png',
  'second-mind-execution.png',
  'second-mind-provider-config.png',
  'second-mind-diary.png',
  'second-mind-plan.png',
  'second-mind-mobile.png',
]);

function compareNames(left, right) {
  if (left.name < right.name) return -1;
  if (left.name > right.name) return 1;
  return 0;
}

async function copyDirectory(source, destination) {
  await mkdir(destination, { recursive: true });
  const entries = (await readdir(source, { withFileTypes: true })).sort(compareNames);

  for (const entry of entries) {
    const sourcePath = path.join(source, entry.name);
    const destinationPath = path.join(destination, entry.name);
    if (entry.isDirectory()) {
      await copyDirectory(sourcePath, destinationPath);
    } else if (entry.isFile()) {
      await copyFile(sourcePath, destinationPath);
    } else {
      throw new Error(`Unsupported entry in site source: ${sourcePath}`);
    }
  }
}

function assertSafeOutputPath() {
  const expected = path.resolve(REPOSITORY_ROOT, 'dist', 'pages');
  if (SITE_OUTPUT !== expected || path.dirname(SITE_OUTPUT) !== path.join(REPOSITORY_ROOT, 'dist')) {
    throw new Error(`Refusing to clean unexpected output path: ${SITE_OUTPUT}`);
  }
}

async function isRegularFile(filename) {
  try {
    return (await stat(filename)).isFile();
  } catch (error) {
    if (error?.code === 'ENOENT') return false;
    throw error;
  }
}

// Ship just the published, localized clips and their matching captions/posters.
async function installRecording(assetOutput, language) {
  const name = 'review-' + language;
  const output = path.join(assetOutput, 'videos');
  await mkdir(output, { recursive: true });
  for (const ext of ['mp4', 'jpg', 'vtt']) {
    const file = name + '.' + ext;
    const source = path.join(SCREENSHOT_SOURCE, 'videos', file);
    if (!(await lstat(source)).isFile()) throw new Error('Missing product recording ' + file);
    await copyFile(source, path.join(output, file));
  }
  const base = SITE_BASE + 'assets/videos/' + name;
  const en = language === 'en';
  const label = en ? 'AI answers with citations in 45 seconds' : '45 秒实录，AI 检索、回答与追问，含普通话合成旁白';
  return `<div class="movie-frame">
          <video controls playsinline preload="none" width="1536" height="960" poster="${base}.jpg" aria-label="${label}">
            <source src="${base}.mp4" type="video/mp4">
            <track kind="captions" srclang="${language}" label="${en ? 'English' : '中文'}" src="${base}.vtt">
          </video>
          <button type="button" class="play-movie interactive" aria-label="${en ? 'Play the 45-second product demo' : '播放 45 秒普通话旁白实录'}">
            <span><i aria-hidden="true"></i>${en ? 'Play demo' : '播放旁白版'} · 0:45</span>
          </button>
        </div>`;
}

const MOVIES = ['slide-search', 'device-writing', 'quick-look', 'demo-citation', 'demo-review', 'demo-draft-schedule', 'demo-writing', 'demo-video-notes', 'full-tour'];

// Copy a fixed list so that test footage and unrelated local files stay private.
async function installVideos(assetOutput) {
  const folder = path.join(SCREENSHOT_SOURCE, 'videos');
  const destination = path.join(assetOutput, 'videos');
  await mkdir(destination, { recursive: true });
  const files = MOVIES.flatMap(title => ['.mp4', '.jpg', '-zh.vtt', '-en.vtt'].map(ext => title + ext));
  files.push('answers-zh.md', 'answers-en.md', 'tour-cover-zh.jpg', 'tour-cover-en.jpg');
  for (const file of files) {
    const source = path.join(folder, file);
    if (!(await lstat(source)).isFile()) throw new Error('Missing recording asset ' + file);
    await copyFile(source, path.join(destination, file));
  }
}

// Let a viewer switch subtitles while a video is still buffering. Include only
// the active page's tracks and the second language of the full tour. Original
// VTT files stay available for native playback without JS and as a fallback.
async function bundledCaptions(directory, language) {
  const names = [...MOVIES, 'device-link', 'review'].map(name => `${name}-${language}.vtt`);
  names.push(language === 'zh' ? 'full-tour-en.vtt' : 'full-tour-zh.vtt');
  const data = {};
  for (const name of names) {
    const bytes = await readFile(path.join(directory, name));
    if (!/^WEBVTT\r?\n/.test(bytes.toString('utf8'))) throw new Error('Invalid captions: ' + name);
    data[name] = bytes.toString('base64');
  }
  // The fixed filenames and base64 text contain no HTML delimiters.
  return `<script id="film-captions" type="application/json">${JSON.stringify(data)}</script>`;
}

export async function buildSite({ log = true } = {}) {
  assertSafeOutputPath();
  await rm(SITE_OUTPUT, { recursive: true, force: true });
  await copyDirectory(SITE_SOURCE, SITE_OUTPUT);
  await writeFile(path.join(SITE_OUTPUT, '.nojekyll'), '', 'utf8');

  const assetOutput = path.join(SITE_OUTPUT, 'assets');
  await mkdir(assetOutput, { recursive: true });
  await installVideos(assetOutput);
  const recordings = path.join(assetOutput, 'videos');
  await mkdir(recordings, { recursive: true });
  for (const name of ['device-link.mp4', 'device-link.jpg', 'device-link-zh.vtt', 'device-link-en.vtt']) {
    const source = path.join(SCREENSHOT_SOURCE, 'pairing', name);
    if (!(await lstat(source)).isFile()) throw new Error('Missing device demo ' + name);
    await copyFile(source, path.join(recordings, name));
  }
  const missingScreenshots = [];

  for (const filename of REQUIRED_SCREENSHOTS) {
    // The development gallery follows the recorded build. Stable release
    // screenshots remain in docs/assets for the published version's manuals.
    const source = path.join(SCREENSHOT_SOURCE, 'preview', filename);
    if (!(await isRegularFile(source))) {
      missingScreenshots.push(filename);
      continue;
    }
    await copyFile(source, path.join(assetOutput, filename));
  }

  const manifest = JSON.parse(await readFile(path.join(SITE_SOURCE, 'releases.json'), 'utf8'));
  checkReleaseManifest(manifest, process.env.SITE_REQUIRE_RELEASES === '1');
  await copyFile(path.join(SCREENSHOT_SOURCE, 'second-mind-hero.png'), path.join(assetOutput, 'second-mind-hero.png'));
  for (const [locale, target] of [['zh-CN', 'download'], ['en', 'en/download']]) {
    const directory = path.join(SITE_OUTPUT, target);
    await mkdir(directory, { recursive: true });
    await writeFile(path.join(directory, 'index.html'), renderDownload(manifest, locale));
  }
  for (const module of ['knowledge-review-format.js', 'knowledge-review-export.js', 'knowledge-carry.js']) {
    await copyFile(path.join(REPOSITORY_ROOT, 'public', module), path.join(assetOutput, module));
  }
  const offline = await offlineAssets(SITE_OUTPUT);
  for (const [language, target] of [['zh', 'try'], ['en', 'en/try']]) {
    const directory = path.join(SITE_OUTPUT, target);
    const samples = await readSamples(language);
    const card = 'share-' + language + '.jpg';
    await copyFile(path.join(SCREENSHOT_SOURCE, card), path.join(assetOutput, card));
    const home = path.join(directory, '..', 'index.html');
    const template = await readFile(home, 'utf8');
    const recording = await installRecording(assetOutput, language);
    const captions = await bundledCaptions(recordings, language);
    await writeFile(home, template
      .replace('<!-- desktop-release -->', () => desktopVersion(manifest))
      .replace('<!-- notebook -->', () => renderNotebook(language, samples))
      .replace('<!-- recording -->', () => recording + '\n' + captions));
    await mkdir(directory, { recursive: true });
    await writeFile(path.join(directory, 'index.html'), renderTrial(language, samples));
    await writeFile(path.join(assetOutput, samples.zipName), samples.archive);
    await writeFile(path.join(assetOutput, 'second-mind-offline-' + language + '.zip'), packageOfflineTrial(language, samples, offline));
  }
  if (log) {
    process.stdout.write(`Built static site at ${path.relative(REPOSITORY_ROOT, SITE_OUTPUT)}\n`);
    if (missingScreenshots.length > 0) {
      process.stderr.write(`Missing release screenshots: ${missingScreenshots.join(', ')}\n`);
    }
  }

  return { missingScreenshots };
}

const invokedPath = process.argv[1] ? path.resolve(process.argv[1]) : '';
if (invokedPath === fileURLToPath(import.meta.url)) {
  await buildSite();
}
