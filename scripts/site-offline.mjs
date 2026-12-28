// Pack a blank, network-independent copy at build time. The download is static
// and never contains a visitor's selected notes or the current review.
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { build } from 'esbuild';
import { strToU8, zipSync } from 'fflate';
import { renderTrial } from './site-trial.mjs';

const hash = text => "'sha256-" + createHash('sha256').update(text).digest('base64') + "'";

export async function offlineAssets(root) {
  const load = name => readFile(path.join(root, name), 'utf8');
  const bundle = await build({
    absWorkingDir: root, entryPoints: ['trial.js'], bundle: true, write: false,
    format: 'iife', target: 'es2022', legalComments: 'none',
    banner: { js: "document.documentElement.classList.add('js');" },
  });
  const js = bundle.outputFiles[0].text.replaceAll('\r\n', '\n');
  const css = (await Promise.all(['styles.css', 'trial.css'].map(load))).join('\n').replaceAll('\r\n', '\n');
  if (/<\/script/iu.test(js) || /<\/style/iu.test(css)) throw new Error('Unexpected closing tag in offline source');
  const icon = Buffer.from(await load('favicon.svg')).toString('base64');
  return { js, css, icon, policy: `script-src ${hash(js)}; style-src ${hash(css)}; img-src data:` };
}

export function packageOfflineTrial(language, samples, offline) {
  const name = 'Second-Mind-Review-' + language + '.html';
  const html = renderTrial(language, samples, offline);
  if (/(?:href|src)="(?!#|data:)/u.test(html)) throw new Error('External reference in offline review');
  return zipSync({ [name]: strToU8(html) }, { level: 6, mtime: new Date(2026, 0, 1, 12) });
}
