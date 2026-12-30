import fs from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { imageSize } from 'image-size';

const require = createRequire(import.meta.url);
const limit = 20_000_000;
const raster = new Map([['png', 'image/png'], ['jpg', 'image/jpeg'], ['webp', 'image/webp'], ['gif', 'image/gif']]);

export function rasterType(bytes) {
  const { width, height, type } = imageSize(bytes);
  if (!raster.has(type) || !width || !height || width > 16384 || height > 16384 || width * height > limit) {
    throw new Error('Unsupported or oversized image');
  }
  return raster.get(type);
}

// One CPU worker at a time across all open vaults. No remote model download,
// language cache, input path or URL. Tesseract receives only validated bytes.
let queue = Promise.resolve();
let worker;
let clients = 0;

async function boot() {
  const t = require('tesseract.js');
  const langPath = path.join(path.dirname(require.resolve('@tesseract.js-data/chi_sim')), '4.0.0_best_int');
  await fs.access(path.join(langPath, 'chi_sim.traineddata.gz'));
  const instance = await t.createWorker('chi_sim', t.OEM.LSTM_ONLY, {
    langPath, cacheMethod: 'none', gzip: true, errorHandler: () => {},
  });
  // Automatic layout separates slide titles and columns from surrounding graphics.
  await instance.setParameters({ tessedit_pageseg_mode: t.PSM.AUTO });
  instance.worker?.on?.('error', () => { if (worker === instance) worker = null; });
  return instance;
}

async function shutdown() {
  const current = worker;
  worker = null;
  await current?.terminate().catch(() => {});
}

async function recognize(bytes, signal) {
  signal.throwIfAborted();
  worker ??= await boot();
  signal.throwIfAborted();
  let timer;
  let rejectPending;
  const cancel = () => rejectPending(new Error('OCR interrupted'));
  try {
    const abort = new Promise((_, reject) => {
      rejectPending = reject;
      timer = setTimeout(cancel, 45_000);
      signal.addEventListener('abort', cancel, { once: true });
    });
    const { data } = await Promise.race([worker.recognize(bytes), abort]);
    const key = line => line.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
    // Solid shapes and arrows sometimes look like one or two characters in
    // sparse mode. Keep the location, but don't present that noise as text.
    const readable = result => {
      const length = key(result.text).length;
      return length && (length >= 4 || result.confidence >= 35) ? result.text : '';
    };
    const primary = readable(data);
    let known = key(primary);
    if (known.length >= 140 && data.confidence >= 60) return primary;
    // A sparse slide may have legible paragraphs while stand-alone labels
    // and numbers were skipped. Keep the primary layout and add unique text.
    const second = await Promise.race([worker.recognize(bytes, { tessedit_pageseg_mode: '11' }), abort]);
    const sparse = readable(second.data);
    if (!known) return sparse;
    const extra = [];
    for (const line of sparse.split('\n')) {
      const token = key(line);
      if (token.length < 2 || known.includes(token)) continue;
      extra.push(line);
      known += '\n' + token;
    }
    return [primary, ...extra].join('\n');
  } catch (e) {
    await shutdown();
    throw e;
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', cancel);
  }
}

export function openRecognizer() {
  clients++;
  let closed = false;
  return {
    read(bytes, signal) {
      if (closed) throw new Error('Recognizer closed');
      const operation = queue.then(() => recognize(bytes, signal));
      queue = operation.catch(() => {});
      return operation;
    },
    async close() {
      if (closed) return;
      closed = true;
      if (--clients === 0) {
        queue = queue.then(() => clients ? undefined : shutdown());
        await queue;
      }
    },
  };
}
