import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { allReleases, checkReleaseManifest, releaseTag } from './download-page.mjs';

class ReleaseReadError extends Error {}

function backoff(response, attempt) {
  const status = response?.status;
  const retryAfter = response?.headers.get('retry-after');
  const exhausted = response?.headers.get('x-ratelimit-remaining') === '0';
  const throttled = status === 429 || (status === 403 && (retryAfter !== null || exhausted));
  if (response && !throttled && status !== 408 && status < 500) return null;
  let wait = 1000 * 2 ** attempt;
  if (retryAfter) {
    const ms = /^\d+$/u.test(retryAfter) ? Number(retryAfter) * 1000 : Date.parse(retryAfter) - Date.now();
    if (!Number.isFinite(ms)) return null;
    wait = Math.max(wait, ms);
  }
  if (exhausted) {
    const reset = Number(response.headers.get('x-ratelimit-reset')) * 1000;
    if (!reset && !retryAfter) return null;
    if (reset) wait = Math.max(wait, reset - Date.now() + 1000);
  } else if (throttled && !retryAfter) {
    wait = 60_000 * 2 ** attempt;
  }
  return wait <= 90_000 ? wait : null;
}

export async function syncReleases(manifest, { checkOnly = true, requireLatest = false, token, fetchImpl = fetch, sleep = delay } = {}) {
  async function read(url, label, options) {
    for (let attempt = 0; ; attempt++) {
      let response;
      try {
        response = await fetchImpl(url, { ...options, signal: AbortSignal.timeout(20_000) });
        if (response.ok) return Buffer.from(await response.arrayBuffer());
        await response.body?.cancel().catch(() => {});
      } catch {
        // An interrupted body read is retryable. Do not print signed URLs or raw network errors.
        if (response?.ok) response = undefined;
      }
      const wait = backoff(response, attempt);
      if (wait === null || attempt === 2) {
        const reason = response ? 'HTTP ' + response.status : 'network error';
        throw new ReleaseReadError(label + ' failed (' + reason + ') after ' + (attempt + 1) + ' attempt(s).');
      }
      await sleep(wait);
    }
  }

  // Validate the fixed repository names, tags and asset URLs before any requests.
  checkReleaseManifest(manifest);
  for (const edition of allReleases(manifest)) {
    // On Pages, a valid checksum for an older release is still a stale download.
    const stable = requireLatest && edition.id !== 'pi-preview';
    const endpoint = stable ? 'latest' : 'tags/' + releaseTag(edition);
    const url = 'https://api.github.com/repos' + new URL(edition.repo).pathname + '/releases/' + endpoint;
    const release = JSON.parse(await read(url, edition.id + ' release metadata', {
      headers: { accept: 'application/vnd.github+json', ...(token ? { authorization: 'Bearer ' + token } : {}) },
      redirect: 'error',
    }));
    if (stable && release.tag_name !== releaseTag(edition)) {
      throw new ReleaseReadError(edition.id + ' no longer points to the latest stable release. Update site/releases.json before deploying.');
    }
    assert.equal(release.tag_name, releaseTag(edition));
    assert.equal(release.draft, false);
    assert.equal(release.prerelease, edition.id === 'pi-preview');
    const files = new Map(release.assets.map(file => [file.name, file]));
    const sums = files.get('SHA256SUMS.txt');
    assert.equal(sums?.browser_download_url, edition.checksums);
    // Exercise the same public asset URL as a visitor. Never attach the workflow token.
    const text = await read(edition.checksums, edition.id + ' checksum file', {});
    assert.equal('sha256:' + createHash('sha256').update(text).digest('hex'), sums.digest);
    const hashes = new Map();
    for (const line of text.toString('utf8').trim().split(/\r?\n/)) {
      const match = /^([a-f0-9]{64}) [ *]([\w.-]+)$/u.exec(line);
      assert.ok(match, 'Malformed checksum line');
      assert.ok(!hashes.has(match[2]), 'Duplicate checksum');
      hashes.set(match[2], match[1]);
    }
    assert.equal(hashes.size, edition.assets.length);
    for (const file of edition.assets) {
      const actual = files.get(file.name);
      const sha = hashes.get(file.name);
      assert.ok(sha && actual?.size > 0, file.name);
      assert.equal(actual.browser_download_url, file.url);
      assert.equal(actual.digest, 'sha256:' + sha, file.name);
      if (checkOnly) {
        assert.equal(file.sha256, sha, file.name);
        assert.equal(file.bytes, actual.size, file.name);
      } else {
        file.sha256 = sha;
        file.bytes = actual.size;
      }
    }
  }
  checkReleaseManifest(manifest, true);
}

async function main() {
  const source = new URL('../site/releases.json', import.meta.url);
  const manifest = JSON.parse(await fs.readFile(source));
  const checkOnly = process.argv.includes('--check');
  await syncReleases(manifest, { checkOnly, requireLatest: process.argv.includes('--latest'), token: process.env.RELEASE_READ_TOKEN });
  if (!checkOnly) await fs.writeFile(source, JSON.stringify(manifest, null, 2) + '\n');
  console.log('Public release files, sizes and SHA-256 records match.');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => {
    const message = error instanceof ReleaseReadError ? error.message : 'Release metadata or checksum validation failed.';
    if (process.env.GITHUB_ACTIONS === 'true') console.error('::error title=Release verification::' + message);
    else console.error(error instanceof ReleaseReadError ? message : error);
    process.exitCode = 1;
  });
}
