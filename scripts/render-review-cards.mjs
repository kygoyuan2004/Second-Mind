// Localized Open Graph cards. Check in the JPEGs so a Pages build needs no CJK fonts.
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

import { readFile } from 'node:fs/promises';
const brandIcon = (await readFile(new URL('../site/favicon.svg', import.meta.url))).toString('base64');
const assets = new URL('../docs/assets/', import.meta.url);
const browser = await chromium.launch({ executablePath: process.env.SECOND_MIND_TEST_CHROME || undefined });
try {
  const page = await browser.newPage({ viewport: { width: 1200, height: 630 } });
  for (const language of ['zh', 'en']) {
    const en = language === 'en';
    const t = (zh, english) => en ? english : zh;
    await page.setContent(`<!doctype html><html lang="${language}"><meta charset="utf-8"><style>
      * { box-sizing: border-box; }
      body { margin: 0; padding: 54px 68px; background: #f6f7f4; color: #172934; font: 700 36px/1.2 "Noto Sans CJK SC", sans-serif; }
      header { display: flex; align-items: center; gap: 16px; height: 54px; letter-spacing: -.03em; }
      header span { margin-left: auto; font-size: 23px; font-weight: 500; color: #41555f; letter-spacing: 0; }
      h1 { font: bold ${en ? 64 : 79}px/1.22 Georgia, "Noto Serif CJK SC", serif; letter-spacing: -.047em; margin: 90px 0 30px; white-space: nowrap; }
      em { font-style: normal; background: linear-gradient(transparent 66%, #fef08a 66%, #fef08a 90%, transparent 90%); }
      .foot { font-weight: 500; font-size: 23px; color: #41555f; margin: 45px 0 0; }
      aside { position: absolute; right: 68px; top: 174px; width: 472px; background: white; border: 1.5px solid #c2d0d6; border-radius: 17px; overflow: hidden; box-shadow: 0 8px 0 -3px white, 0 9px 0 -2px #c2d0d6, 0 32px 56px -20px #10325826; }
      aside div { padding: 28px 32px; background: #122f51; color: white; }
      aside span { font-size: 20px; color: #c6dcf6; font-weight: 500; display: block; }
      strong { display: block; font-size: 29px; line-height: 1.45; margin-top: 12px; }
      article { padding: 24px 32px 30px; }
      article b { font-size: 21px; color: #0a58ca; display: block; }
      article p { margin: 16px 0 0; font-size: 24px; line-height: 1.58; font-weight: 500; }
      mark { color: #0b1b2b; background: #fef08a; }
    </style><header><img width="52" height="52" alt="" src="data:image/svg+xml;base64,${brandIcon}">Second Mind<span>${t('Obsidian 知识库问答', 'AI for your Obsidian vault')}</span></header>
    <h1>${t('问自己的笔记，<br>点开看<em>原文</em>。','Ask your notes.<br>Check the <em>source.</em>')}</h1>
    <p class="foot">${t('AI 回答　 /　 逐句核对　 /　 追问', 'AI answers    /    Citations    /    Follow-ups')}</p>
    <aside><div><span>${t('大模型推理笔记','Notes on LLM inference')}</span>
    <strong>${t('等第一个字特别慢，<br>开投机解码有用吗？','Can speculative decoding speed up my first token?')}</strong></div>
    <article><b>${t('[1]　投机解码.md　·　第 5 行','[1]  Speculative decoding.md  ·  L5')}</b>
    <p>${t('投机解码主要优化 Decode 的 TPOT/ITL，<mark>不会明显加速 Prefill。</mark>', 'It mainly reduces time per output token. <mark>It does little for prefill.</mark>')}</p></article></aside></html>`);
    await page.evaluate(() => document.fonts.ready);
    const fits = await page.evaluate(() => {
      const position = document.querySelector('aside').getBoundingClientRect();
      return document.querySelector('h1 em').getBoundingClientRect().right < position.left - 20 &&
        position.bottom <= innerHeight - 20 && document.documentElement.scrollWidth <= innerWidth &&
        document.documentElement.scrollHeight <= innerHeight;
    });
    if (!fits) throw new Error('Invalid social card layout for ' + language);
    await page.screenshot({ path: fileURLToPath(new URL('share-' + language + '.jpg', assets)), quality: 93 });
  }
} finally {
  await browser.close();
}
