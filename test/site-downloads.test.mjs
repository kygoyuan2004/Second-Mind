import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { checkReleaseManifest, desktopVersion } from '../scripts/download-page.mjs';

test('Mac download labels must point to the file for the named CPU', async () => {
  const manifest = JSON.parse(await readFile(new URL('../site/releases.json', import.meta.url)));
  checkReleaseManifest(manifest);
  const mac = manifest.editions.find(e => e.id === 'pi').assets.filter(file => file.os === 'macos');
  assert.equal(mac.length, 2);
  [mac[0].arch, mac[1].arch] = [mac[1].arch, mac[0].arch];
  assert.throws(() => checkReleaseManifest(manifest), /does not match its platform and architecture/);
});

test('a preview has its own release tag, image and port', async () => {
  const manifest = JSON.parse(await readFile(new URL('../site/releases.json', import.meta.url)));
  const stable = manifest.editions.find(edition => edition.id === 'pi');
  const [major, minor, patch] = stable.version.split('.').map(Number);
  const next = [major, minor, patch + 1].join('.');
  const preview = JSON.parse(JSON.stringify(stable).replaceAll(stable.version, next)
    .replaceAll('/v' + next, '/preview-v' + next).replace(':v' + next, ':preview-v' + next));
  manifest.preview = { ...preview, id: 'pi-preview', name: 'Pi Agent Preview', port: 8789 };
  checkReleaseManifest(manifest, true);
  const archived = JSON.parse(JSON.stringify(manifest.preview).replaceAll(next, stable.version));
  assert.throws(() => checkReleaseManifest({ ...manifest, preview: archived }), /newer than stable/);
  for (const field of ['release', 'checksums', 'image', 'port']) {
    const changed = structuredClone(manifest);
    changed.preview[field] = stable[field];
    assert.throws(() => checkReleaseManifest(changed), /Invalid release metadata/);
  }
  delete manifest.preview;
  checkReleaseManifest(manifest, true);
});

test('the home page groups matching stable versions without hiding different versions', () => {
  const editions = [{ name: 'Claude SDK', version: '1.0.0' }, { name: 'Pi Agent', version: '1.0.0' }];
  assert.equal(desktopVersion({ editions }), 'v1.0.0');
  editions[1].version = '1.1.0';
  assert.equal(desktopVersion({ editions }), 'Claude SDK v1.0.0 · Pi Agent v1.1.0');
});
