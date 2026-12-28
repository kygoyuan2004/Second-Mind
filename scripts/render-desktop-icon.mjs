// Rasterize the existing site mark for the app window, tray and installer.
// electron-builder also uses this PNG to produce the platform icon formats.
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const mark = await readFile(new URL('../site/favicon.svg', import.meta.url), 'utf8');
const output = fileURLToPath(new URL('../desktop/ui/icon.png', import.meta.url));
const browser = await chromium.launch({ executablePath: process.env.SECOND_MIND_TEST_CHROME || undefined });
try {
  const page = await browser.newPage({ viewport: { width: 1024, height: 1024 } });
  await page.setContent('<!doctype html><style>body{margin:0}svg{display:block;width:100%}</style>' + mark);
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: output, omitBackground: true });
} finally {
  await browser.close();
}
