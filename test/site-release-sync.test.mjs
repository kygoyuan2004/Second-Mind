import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { allReleases, releaseTag } from '../scripts/download-page.mjs';
import { syncReleases } from '../scripts/sync-download-releases.mjs';

const original = JSON.parse(await readFile(new URL('../site/releases.json', import.meta.url)));
const token = 'synthetic-read-only-token';

function fixture() {
  const manifest = structuredClone(original);
  const responses = new Map();
  const waits = [];
  const calls = [];
  for (const edition of allReleases(manifest)) {
    const sums = edition.assets.map(a => a.sha256 + '  ' + a.name + '\n').join('');
    const url = 'https://api.github.com/repos' + new URL(edition.repo).pathname + '/releases/tags/' + releaseTag(edition);
    const assets = edition.assets.map(a => ({
      name: a.name, browser_download_url: a.url, digest: 'sha256:' + a.sha256, size: a.bytes,
    }));
    assets.push({
      name: 'SHA256SUMS.txt', browser_download_url: edition.checksums,
      digest: 'sha256:' + createHash('sha256').update(sums).digest('hex'),
    });
    responses.set(url, JSON.stringify({ tag_name: releaseTag(edition), draft: false, prerelease: edition.id === 'pi-preview', assets }));
    if (edition.id !== 'pi-preview') responses.set(url.split('/tags/')[0] + '/latest', responses.get(url));
    responses.set(edition.checksums, sums);
  }
  async function run(first = [], credential = token, requireLatest = false) {
    await syncReleases(manifest, {
      token: credential, requireLatest,
      fetchImpl: async (url, options) => {
        calls.push({ url, options });
        if (first.length) {
          const result = first.shift();
          if (result instanceof Error) throw result;
          return result;
        }
        return new Response(responses.get(url), { status: responses.has(url) ? 200 : 404 });
      },
      sleep: async ms => waits.push(ms),
    });
  }
  return { manifest, calls, waits, responses, run };
}

test('release metadata authentication is confined to the validated API, never the downloadable files', async () => {
  const { manifest, run, calls, waits } = fixture();
  await run();
  assert.deepEqual(manifest, original);
  assert.equal(calls.length, allReleases(manifest).length * 2);
  for (const { url, options } of calls) {
    assert.ok(!url.includes(token));
    assert.ok(options.signal instanceof AbortSignal);
    if (new URL(url).origin === 'https://api.github.com') {
      assert.equal(options.headers.authorization, 'Bearer ' + token);
      assert.equal(options.redirect, 'error');
    } else {
      assert.equal(options.headers?.authorization, undefined);
      assert.ok(url.endsWith('/SHA256SUMS.txt'));
    }
  }
  assert.deepEqual(waits, []);
});

test('Pages checks both latest stable releases even when older files and checksums are valid', async () => {
  const { run, calls, responses, manifest } = fixture();
  await run([], token, true);
  const latest = calls.filter(call => call.url.endsWith('/releases/latest'));
  assert.equal(latest.length, manifest.editions.length);
  for (const { url } of latest) {
    const actual = responses.get(url);
    responses.set(url, JSON.stringify({ ...JSON.parse(actual), tag_name: 'v99.0.0' }));
    await assert.rejects(run([], token, true), /latest stable release/);
    responses.set(url, actual);
  }
  await run();
});

test('local checks are also supported without credentials', async () => {
  const { run, calls } = fixture();
  await run([], '');
  assert.ok(calls.every(({ options }) => !options.headers?.authorization));
});

test('retries temporary reads, respects retry-after and completes every checksum check', async () => {
  const { run, calls, waits, manifest } = fixture();
  await run([new Response(null, { status: 503 }), new Response(null, { status: 429, headers: { 'retry-after': '6' } })]);
  assert.deepEqual(waits, [1000, 6000]);
  assert.equal(calls.length, allReleases(manifest).length * 2 + 2);
});

test('persistent network failures are bounded and do not expose request details', async () => {
  const { run, calls, waits } = fixture();
  await assert.rejects(run(Array(3).fill(new Error('network details ' + token))), error =>
    error.message.includes('network error') && !error.message.includes(token));
  assert.equal(calls.length, 3);
  assert.deepEqual(waits, [1000, 2000]);
});

test('access denial, missing releases and long backoffs stop without retry', async () => {
  for (const [status, headers] of [[401, {}], [403, {}], [404, {}], [429, { 'retry-after': '120' }]]) {
    const { run, waits, calls } = fixture();
    await assert.rejects(run([new Response(token, { status, headers })]), err =>
      err.message.includes('HTTP ' + status) && !err.message.includes(token));
    assert.deepEqual(waits, []);
    assert.equal(calls.length, 1);
  }
});

test('invalid repository metadata is rejected before a network request', async () => {
  const { manifest, run, calls } = fixture();
  manifest.editions[0].repo = 'https://example.org/project';
  await assert.rejects(run(), /Invalid release metadata/);
  assert.equal(calls.length, 0);
});

test('corrupt checksum files are rejected without retry or rewriting the manifest', async () => {
  const { manifest, run, responses, waits, calls } = fixture();
  responses.set(manifest.editions[0].checksums, 'invalid checksum\n');
  await assert.rejects(run(), { code: 'ERR_ASSERTION' });
  assert.equal(calls.length, 2);
  assert.deepEqual(waits, []);
  assert.deepEqual(manifest, original);
});
