import fs from 'node:fs/promises';
import path from 'node:path';

// Desktop uses the Node worker and the integer LSTM language model. Keep all
// supported CPU variants and their licenses, omit browser-only bundles and the alternative language model.
// Only process the disposable packaging tree, never the development checkout.
export async function stageImageOcr(backend) {
  const dir = path.resolve(backend);
  if (path.basename(dir) !== 'backend' || dir === process.cwd()) throw new Error('Expected a staging backend');
  const modules = path.join(dir, 'node_modules');
  const core = path.join(modules, 'tesseract.js-core');
  const chinese = path.join(modules, '@tesseract.js-data', 'chi_sim');
  const files = [
    path.join(dir, 'public/paired-workspace.js'), path.join(dir, 'src/image-ocr.mjs'),
    path.join(dir, 'src/device-workspace.mjs'), path.join(dir, 'src/device-media.mjs'),
    path.join(dir, 'src/image-text.mjs'), path.join(dir, 'src/note-image-tool.mjs'),
    path.join(modules, 'image-size/package.json'),
    path.join(modules, 'tesseract.js/src/worker-script/node/index.js'),
    path.join(chinese, '4.0.0_best_int/chi_sim.traineddata.gz'),
    ...['', '-simd', '-relaxedsimd', '-lstm', '-simd-lstm', '-relaxedsimd-lstm'].flatMap(cpu =>
      ['wasm', 'js'].map(ext => path.join(core, 'tesseract-core' + cpu + '.' + ext))),
  ];
  for (const file of files) if (!(await fs.stat(file)).isFile()) throw new Error('Missing runtime file ' + file);
  await fs.rm(path.join(chinese, '4.0.0'), { recursive: true, force: true });
  for (const file of await fs.readdir(core)) {
    if (/^tesseract-core[-\w]*\.wasm\.js$/.test(file)) await fs.rm(path.join(core, file));
  }
}
