import { renderLesson } from './site-lesson.mjs';
import { lstat, readFile } from 'node:fs/promises';
import { demoFiles, demoFolder } from '../desktop/demo-vault.mjs';
import { strToU8, zipSync } from 'fflate';

const base = '/Second-Mind/';
const origin = 'https://kygoyuan2004.github.io';
const escape = text => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
const files = {
  zh: demoFiles,
  en: ['Speculative decoding.md', 'First token.md', 'KV cache.md'],
};

export async function readSamples(language) {
  // Never enumerate a real Vault or include any hidden application settings.
  const entries = { [demoFolder + '/.obsidian/']: new Uint8Array() };
  const notes = [];
  for (const name of files[language]) {
    const file = new URL(`../desktop/review-notes/${language}/${name}`, import.meta.url);
    const info = await lstat(file);
    if (!info.isFile() || info.size > 8192) throw new Error('Invalid sample note ' + name);
    const text = (await readFile(file, 'utf8')).replaceAll('\r\n', '\n');
    entries[demoFolder + '/' + name] = strToU8(text);
    notes.push({ name, text });
  }
  // ZIP dates are local wall-clock values. Keep the build independent of time zone.
  const archive = zipSync(entries, { level: 0, mtime: new Date(2026, 0, 1, 12) });
  return { archive, notes, zipName: `second-mind-demo-${language}.zip` };
}


// Read the actual files used by the trial and the ZIP, so the evidence stays in sync.
export function renderNotebook(language, { notes }) {
  const en = language === 'en';
  const t = (zh, english) => en ? english : zh;
  const passages = [
    { note: notes[1], line: 5, label: t('首字延迟', 'First token'), focus: 'Prefill' },
    { note: notes[0], line: 5, label: t('投机解码', 'Speculation'), focus: 'Decode' },
    { note: notes[2], line: 4, label: t('KV 缓存', 'KV cache'), focus: 'KV Cache' },
  ];
  const tabs = passages.map(({ label }, i) =>
    `<button type="button" role="tab" id="day-${i}" aria-selected="${i === 1}" tabindex="${i === 1 ? 0 : -1}" aria-controls="quote-${i}">${label}</button>`
  );
  const quotes = passages.map(({ note, line, focus }, i) => {
    const text = note.text.split('\n')[line - 1];
    if (!text) throw new Error('Missing sample passage in ' + note.name);
    const first = text.match(/^.*?[。.]|^.*$/u)[0];
    return `<div class="case-passage" id="quote-${i}" role="tabpanel" aria-labelledby="day-${i}" tabindex="0">
      <p><mark>${escape(first)}</mark>${escape(text.slice(first.length))}</p>
      <div class="case-passage-foot"><span>${escape(note.name)} · ${t('第 ' + line + ' 行', 'Line ' + line)}</span><strong>${focus}</strong></div>
    </div>`;
  });
  return `<article class="field-notes lesson-card" data-tabs aria-labelledby="case-title">
    <div class="lesson-question">
      <div class="case-label"><span>${t('知识库问答','Ask your notes')}</span><span>${t('大模型推理笔记','Notes on LLM inference')}</span></div>
      <h2 id="case-title">${t('让 AI 总结长文，第一个字要等很久。开投机解码有用吗？', 'My AI takes ages to start a summary. Will speculative decoding help?')}</h2>
      <div class="lesson-track" aria-hidden="true"><div><span>${t('读长文', 'Read')}</span><i></i></div><div><b>${t('首字', 'Start')}</b></div><div><i></i><span>${t('逐步输出','Generate')}</span></div></div>
    </div>
    <div class="field-paper">
      <p class="case-conclusion">${t('通常帮助不大。长文要先读完才能开始回答。投机解码更适合加快后面的逐字输出。', 'Probably not. It speeds up generation. Check whether the delay is in reading the input or writing the answer.')}</p>
      <div class="tablist day-tabs" role="tablist" aria-label="${t('核对三篇示例原文', 'Check the three sample notes')}">${tabs.join('\n')}</div>
      ${quotes.join('\n')}
    </div>
  </article>`;
}

export function renderTrial(language, { notes, zipName, archive }, offline) {
  const en = language === 'en';
  const t = (zh, english) => en ? english : zh;
  const home = base + (en ? 'en/' : '');
  const other = base + (en ? '' : 'en/') + 'try/';
  const canonical = origin + home + 'try/';
  const title = t('AI 问答实录与引文核对 | Obsidian 学习笔记 | Second Mind', 'Explore AI answers and citations | Second Mind for Obsidian');
  const description = t('沿 AI 回答点开引用，核对笔记中的原话。还可以选自己的 Markdown，手动摘录和导出。这里是实录回放，不会把文件发给模型。',
    'Replay an AI answer, open its sources, and save a study note. Bring your own Markdown for manual excerpts. No model call or uploads in the browser.');
  const assetPolicy = offline?.policy || "script-src 'self'; style-src 'self'; img-src 'self'";
  const sampleLink = offline ? 'data:application/zip;base64,' + Buffer.from(archive).toString('base64') : base + 'assets/' + zipName;
  return `<!DOCTYPE html>
<html lang="${t('zh-CN', 'en')}">
<head>
  <meta charset="utf-8">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; ${assetPolicy}; connect-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'">
  <meta name="referrer" content="no-referrer">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${title}</title>
  <meta name="description" content="${description}">
  ${offline ? `<link rel="icon" href="data:image/svg+xml;base64,${offline.icon}">
  <style>${offline.css}</style>` : `<link rel="canonical" href="${canonical}">
  <link rel="alternate" hreflang="zh-CN" href="${origin + base}try/">
  <link rel="alternate" hreflang="en" href="${origin + base}en/try/">
  <link rel="alternate" hreflang="x-default" href="${origin + base}try/">
  <meta property="og:type" content="website">
  <meta property="og:site_name" content="Second Mind">
  <meta property="og:locale" content="${t('zh_CN','en_US')}">
  <meta property="og:title" content="${title}">
  <meta property="og:description" content="${description}">
  <meta property="og:url" content="${canonical}">
  <meta property="og:image" content="${origin + base}assets/share-${language}.jpg"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630"><meta property="og:image:type" content="image/jpeg"><meta name="twitter:card" content="summary_large_image">
  <meta property="og:image:alt" content="${t('Second Mind · 问自己的笔记，点开看原文。','Second Mind · Ask your notes. Check the source.')}">
  <meta name="color-scheme" content="light dark">
  <link rel="icon" href="${base}second-mind-book-16.png" type="image/png" sizes="16x16">
  <link rel="icon" href="${base}second-mind-book-32.png" type="image/png" sizes="32x32">
  <link rel="apple-touch-icon" href="${base}second-mind-book-180.png" sizes="180x180">
  <link rel="stylesheet" href="${base}styles.css">
  <link rel="stylesheet" href="${base}trial.css">
  <script src="${base}site.js" defer></script>
  <script type="module" src="${base}trial.js"></script>`}
</head>
<body class="trial" spellcheck="false">
  <a class="skip-link" href="#main">${t('跳到主要内容','Skip to the review')}</a>
  <header>
    <nav class="shell nav" aria-label="${t('主导航','Main navigation')}">
      ${offline ? `<a class="brand" href="#main"><img class="mark" width="32" height="32" src="data:image/svg+xml;base64,${offline.icon}" alt="Second Mind" aria-hidden="true"><strong>Second Mind</strong></a>
      <a class="offline-help" href="#trial-more">${t('离线版 · 使用说明','Offline · Help')}</a>` : `<a class="brand" href="${home}"><img class="mark" width="32" height="32" src="${base}second-mind-book-180.png" alt="Second Mind" aria-hidden="true"><strong>Second Mind</strong></a>
      <button type="button" class="nav-toggle" aria-expanded="false" aria-controls="nav-links">${t('菜单','Menu')} ☰</button>
      <div class="nav-links" id="nav-links">
        <a href="${home}">${t('首页','Home')}</a>
        <a href="${home}#demos">${t('演示视频','Demos')}</a>
        <a href="${home}download/">${t('下载应用','Download app')}</a>
        <a href="${other}" hreflang="${t('en','zh-CN')}" lang="${t('en','zh-CN')}">${t('English','中文')}</a>
      </div>`}
    </nav>
  </header>
  <main id="main" class="shell">
    ${renderLesson(language, notes)}
    <section id="study" class="trial-intro" data-sync-key="trial-intro" aria-labelledby="try-heading">
      <div>
        <h2 id="try-heading">${t('把原句留作','Save a ')}<mark>${t('学习卡片','study note')}</mark></h2>
        <p>${t('选一句、记下理解，再把带出处的笔记保存为 Markdown。','Choose a line, add a thought and save the result as Markdown.')}</p>
      </div>
      <div class="trial-files">
        <a class="subtle" href="#lesson">${t('回到问答 ↑','Back to the answer ↑')}</a>
        <input id="local-files" type="file" accept=".md" multiple hidden>
        <button type="button" class="button interactive" id="choose-files">${t('选择我的 .md 文件','Choose my .md files')}</button>
        <button type="button" class="subtle" id="samples" hidden>${t('返回示例','Restore samples')}</button>
        <small class="interactive">${t('仅在本页内存中处理，不上传，不调用模型。','In this tab only. No uploads or AI calls.')}</small>
        ${offline ? '' : `<small><a id="offline-download" href="${base}assets/second-mind-offline-${language}.zip" download>${t('下载离线工具（ZIP）','Download the offline tool (ZIP)')}</a> · ${t('仅含工具与示例','Only the tool and samples')}</small>`}
      </div>
    </section>
    <div id="trial-status" role="status" aria-live="polite"></div>
    <div class="trial-switch interactive">
      <button type="button" aria-pressed="true" aria-controls="reader">${t('读笔记','Notes')}</button>
      <button type="button" aria-pressed="false" aria-controls="selection">${t('我的回顾','Review')} <span data-count>0</span></button>
    </div>
    <div class="desk" data-view="reader">
      <section class="trial-panel" id="reader" data-sync-key="reader" aria-labelledby="reader-title">
        <div class="pane-header">
          <h2 id="reader-title">${t('大模型推理笔记','Inference notes')}</h2>
          <span id="source-label">${t('示例库 · 3 篇','3 sample notes')}</span>
        </div>
        <div id="note-selector" class="interactive">
          <label class="sr-only" for="note-select">${t('选择笔记','Choose a note')}</label>
          <select id="note-select"></select>
          <label class="sr-only" for="note-filter">${t('搜索所有笔记','Search all notes')}</label>
          <input autocomplete="off" id="note-filter" type="search" maxlength="120" placeholder="${t('搜全部笔记','Search all notes')}">
        </div>
        <p id="reader-help" aria-live="polite" class="interactive">${t('点第 5 行，把投机解码的适用范围带进学习卡片。','Select line 5 to save the limit of speculative decoding.')}</p>
        <div class="reader-lines" id="note-lines">
          ${notes.map(({ name, text }) => `<article data-note><h3>${escape(name)}</h3><pre>${escape(text)}</pre></article>`).join('\n          ')}
        </div>
        <button type="button" class="subtle" id="more" hidden>${t('查看更多原文','Show more lines')}</button>
      </section>
      <section class="trial-panel interactive" id="selection" data-sync-key="selection" aria-labelledby="selection-title">
        <div class="pane-header">
          <h2 id="selection-title">${t('我的回顾','My review')} <span data-count>0</span></h2>
          <button type="button" id="clear-trial" disabled>${t('清空','Clear')}</button>
        </div>
        <label class="sr-only" for="review-title">${t('回顾标题','Review title')}</label>
        <input type="text" autocomplete="off" id="review-title" maxlength="90" value="${t('首字与续写 · 学习卡片','First token vs. generation')}">
        <div id="excerpts"></div>
        <div class="carryover">
          <label for="next-steps">${t('下一步','Next steps')}</label>
          <input type="file" accept=".md" hidden>
          <button type="button" title="${t('选择一份 .md，在本页挑选未勾选的待办','Select open checkboxes from a local .md file')}">${t('从旧笔记带入待办','Bring in open tasks')}</button>
          <span data-carry-notice aria-live="polite"></span>
          <div data-pending hidden></div>
        </div>
        <textarea autocomplete="off" id="next-steps" rows="2" maxlength="2400" placeholder="${t('每行一项，导出为待办','One task per line')}"></textarea>
        <details>
          <summary>${t('预览 Markdown','Preview Markdown')}</summary>
          <textarea autocomplete="off" id="export-text" rows="7" aria-label="Markdown" readonly></textarea>
        </details>
        <div class="export-actions">
          <button class="button primary" type="button" id="download-note" disabled>${t('下载回顾 .md','Download .md')}</button>
          <button class="button" type="button" id="copy-note" disabled>${t('复制 Markdown','Copy Markdown')}</button>
        </div>
        <p id="export-status" role="status">${t('刷新或离开页面前请导出。','Export before refreshing or leaving this page.')}</p>
      </section>
    </div>
    <noscript><p>${t('互动摘录需要 JavaScript。你仍可阅读示例，或下载示例库。','Enable JavaScript to select passages. You can still read or download the sample notes.')}</p></noscript>
    ${offline ? `<section class="trial-after" aria-labelledby="trial-more">
      <div><h2 id="trial-more">${t('离线使用，下周接着做','Review offline, then pick up next week')}</h2>
      <p>${t('本页不联网。请在离开前下载自用版，下次双击同一份 HTML，选择「从旧笔记带入待办」。','This file works offline. Save a personal copy before leaving. Next time, open this HTML file and use “Bring in open tasks”.')}</p></div>
    </section>` : `<section class="trial-after" data-sync-key="trial-after" aria-labelledby="trial-more">
      <div>
        <h2 id="trial-more">${t('想在整个库里提问？','Ready to ask your whole vault?')}</h2>
        <p>${t('桌面版可检索整个知识库。接入自己的模型后，还能追问、查看引文和审阅计划草稿。','The app searches your entire vault. Connect your own model for follow-ups, citations and editable plan drafts.')}</p>
      </div>
      <a href="${home}download/" class="button primary">${t('选择下载版本','Choose a download')}</a>
    </section>`}
    <details class="trial-about">
      <summary>${t('示例库与文件处理说明','Sample vault and file handling')}</summary>
      <p>${t('可一次选择最多 30 篇 UTF-8 Markdown，每篇不超过 2 MiB，合计不超过 8 MiB。只读取你选择的文件，按纯文本显示。文件名用于回链，不含电脑目录。遇到同名笔记请分批处理。','Choose up to 30 UTF-8 Markdown files, 2 MiB each and 8 MiB total. Only selected files are read as text. Links use filenames without local folders. Open identically named files in separate batches.')}</p>
      <p>${t('最多摘录 30 条。每行只摘录所显示的部分，过长时会标记。行号对应打开文件时的内容。归类由你决定。','Keep up to 30 excerpts. Long lines are marked and clipped to the visible portion. Line numbers reflect the file when opened. You assign the status.')}</p>
      <p>${t('下次打开时，可用「从旧笔记带入待办」选择上一篇 .md，勾选要继续的事项。只展示前 30 条未完成的 Markdown 待办，加入前可检查。','Next time, choose “Bring in open tasks” to pick items from your previous .md review. Check the first 30 open Markdown tasks before adding them.')}</p>
      ${offline ? '' : `<p>${t('离线版 ZIP 解压后，双击其中的 HTML 即可断网使用。离线工具不包含你在本页选的文件和编辑内容。','Unzip the offline tool and open the HTML file in your browser. It does not include your selected files or current edits.')}</p>`}
      <a download="${zipName}" href="${sampleLink}">${t('下载这三篇示例笔记（ZIP）','Download the three sample notes (ZIP)')}</a>
    </details>
  </main>
${offline ? `<script>${offline.js}</script>` : ''}
</body>
</html>
`;
}
