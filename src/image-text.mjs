import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { passageHeadings } from '../public/knowledge-passage.js';
import { openRecognizer, rasterType } from './image-ocr.mjs';

const maxNote = 2 * 1024 * 1024;
const maxImage = 12 * 1024 * 1024;
const extension = /\.(?:jpe?g|png|gif|webp)$/iu;
const normalize = text => text.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
const clean = text => text.normalize('NFKC').replace(/[\u0000-\u0009\u000b-\u001f\u007f]/gu, ' ')
  .replace(/(?<=\p{Script=Han})[ \t]+(?=\p{Script=Han})/gu, '').replace(/\n{2,}/gu, '\n').trim();
const stamp = s => [s.dev, s.ino, s.size, s.ctimeMs, s.mtimeMs].join('/');
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const key = name => name.normalize('NFC').toLowerCase();

function asLocal(raw) {
  let ref = raw.trim().replace(/\\([ ()])/g, '$1');
  if (ref.startsWith('<') && ref.endsWith('>')) ref = ref.slice(1, -1);
  ref = ref.split('#', 1)[0];
  try { ref = decodeURIComponent(ref); } catch { /* Literal percent sign in an Obsidian filename. */ }
  if (!ref || !extension.test(ref) || /[:\\\u0000-\u001f]/.test(ref) || ref.startsWith('//')) return '';
  return ref;
}

// Inline Obsidian and Markdown embeds only. Never fetch remote images. Resolve
// against an allowlisted vault walk, not against arbitrary filesystem paths.
export function imageEmbeds(text) {
  const matches = [];
  let fence, comment = false;
  for (const [i, original] of text.split(/\r?\n/).entries()) {
    if (!original || original.length > 64_000) continue;
    const marker = /^ {0,3}(\x60{3,}|~{3,})/.exec(original)?.[1];
    if (marker) {
      if (!fence) fence = marker;
      else if (marker.startsWith(fence)) fence = '';
      continue;
    }
    if (fence) continue;
    let line = original;
    if (comment) {
      const stop = line.indexOf('-->');
      if (stop === -1) continue;
      line = line.slice(stop + 3);
      comment = false;
    }
    line = line.replace(/<!--.*?-->/g, '');
    const start = line.indexOf('<!--');
    if (start !== -1) { comment = true; line = line.slice(0, start); }
    if (!line.includes('![')) continue;
    line = line.replace(/\x60[^\x60]*\x60/g, '');
    const pattern = /(?<!\\)!\[\[([^\]\r\n]{1,2048})\]\]|(?<!\\)!\[[^\]\r\n]{0,2048}\]\((<[^>]{1,2048}>|(?:\\.|[^()\\]|\([^()\r\n]*\)){1,2048})\)/gu;
    for (const match of line.matchAll(pattern)) {
      const ref = asLocal(match[1]?.split('|', 1)[0] ?? match[2].replace(/\s+["'][^"']*["']\s*$/u, ''));
      if (ref) matches.push({ ref, anchor: match[0], line: i + 1, wiki: Boolean(match[1]) });
    }
  }
  return matches;
}

function lookup(paths) {
  const names = new Map(), exact = new Set(paths);
  for (const name of paths) {
    const base = key(path.posix.basename(name));
    if (!names.has(base)) names.set(base, []);
    names.get(base).push(name);
  }
  return (note, { ref, wiki }) => {
    const relative = path.posix.normalize(path.posix.join(path.posix.dirname(note), ref));
    const root = path.posix.normalize(ref.replace(/^\/+/, ''));
    const order = ref.startsWith('/') ? [root] : wiki && ref.includes('/') ? [root, relative] : [relative, root];
    for (const candidate of order) if (exact.has(candidate)) return candidate;
    const candidates = names.get(key(path.posix.basename(ref))) || [];
    for (const candidate of order) {
      const matches = candidates.filter(file => key(file) === key(candidate));
      if (matches.length === 1) return matches[0];
    }
    // Obsidian's shortest unique link can contain only the trailing
    // directory and the filename. Never guess between duplicate suffixes.
    if (wiki && !ref.startsWith('/') && !ref.split('/').includes('..')) {
      const suffix = '/' + key(root);
      const matches = candidates.filter(file => ('/' + key(file)).endsWith(suffix));
      if (matches.length === 1) return matches[0];
    }
    return undefined;
  };
}

async function read(policy, name, maxBytes, expected) {
  const file = await policy.existingFile(name, { maxBytes });
  const handle = await fs.open(file.target, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
  try {
    const info = await handle.stat();
    if (!info.isFile() || info.size > maxBytes || stamp(info) !== stamp(file.stat) ||
        (expected && stamp(info) !== expected)) throw new Error('File changed');
    const bytes = Buffer.alloc(info.size);
    let used = 0;
    while (used < bytes.length) {
      const { bytesRead } = await handle.read(bytes, used, bytes.length - used, used);
      if (!bytesRead) throw new Error('Short read');
      used += bytesRead;
    }
    if (stamp(await handle.stat()) !== stamp(info)) throw new Error('File changed');
    return { bytes, info };
  } finally {
    await handle.close();
  }
}

function matcher(query, fuzzy) {
  const text = String(query || '').trim().slice(0, 1000);
  const full = normalize(text);
  const exact = [full, ...[...text.matchAll(/[“"'「《]([^”"'」》]{2,200})[”"'」》]/gu)].map(m => normalize(m[1]))].filter(Boolean);
  const terms = text.split(/\s+/u).map(normalize).filter(Boolean);
  const pairs = fuzzy && full.length >= 4 ? [...new Set(Array.from(full.slice(1), (_, i) => full.slice(i, i + 2)))] : [];
  return words => {
    if (full.length < 2 || !words) return;
    for (const token of exact) {
      const at = words.indexOf(token);
      if (at >= 0) return { at, score: 150, terms: [token] };
    }
    if (terms.length > 1 && terms.every(t => words.includes(t))) return { at: words.indexOf(terms[0]), score: 110, terms };
    if (!pairs.length) return;
    const hits = pairs.filter(p => words.includes(p));
    if (hits.length < 3 || hits.length / pairs.length < 0.48) return;
    return { at: words.indexOf(hits[0]), score: 50 + Math.round(40 * hits.length / pairs.length), terms: hits.slice(0, 12) };
  };
}

function excerpt(text, at) {
  let start = 0, offset = 0;
  for (const word of text) {
    if (offset >= at) break;
    offset += normalize(word).length;
    start += word.length;
  }
  return text.slice(Math.max(0, start - 70), start + 520).trim();
}

// Optional, local-only candidate ranking. Exact search remains literal. Never
// use a shared word or a model's proposed synonym as a verified citation.
const clueSegmenter = new Intl.Segmenter('zh', { granularity: 'word' });
const genericClue = /^(?:什么|哪个|那个|如何|怎么|可以|一下|没有|是否|不是|需要|帮我|在哪|我想|图片|截图|找到|哪里|这个|那张|请问|the|what|how|this|that|for|from|with|image|find|where|when|and|are|was|you|can)$/u;

function clueTerms(query, alternatives) {
  const terms = new Map();
  for (const text of [query, ...alternatives]) {
    const words = new Set();
    const pairs = new Set();
    for (const { segment, isWordLike } of clueSegmenter.segment(text)) {
      if (!isWordLike) continue;
      const word = normalize(segment);
      if ([...word].length >= 2 && !genericClue.test(word)) words.add(word);
    }
    // The segmenter can split specialised names in unexpected places.
    // Only form pairs inside a continuous run, never across a word boundary
    // in a Latin name, and keep complete numbers as independent clues.
    for (const run of text.match(/[\p{Script=Han}]{2,}/gu) || []) {
      const chars = Array.from(normalize(run));
      for (let i = 1; i < chars.length; i++) {
        const pair = chars[i - 1] + chars[i];
        if (!genericClue.test(pair)) pairs.add(pair);
      }
    }
    for (const word of [...words, ...pairs]) {
      if (!terms.has(word)) terms.set(word, { word, weight: 1, frequency: 0 });
      if (words.has(word)) {
        terms.get(word).whole = true;
        terms.get(word).weight = 1.25;
      }
      if (terms.size >= 80) return [...terms.values()];
    }
  }
  return [...terms.values()];
}

// Do not promote a candidate on a single shared word, or count overlapping
// pairs twice. A fragment inside a longer word needs a second, nearby anchor
// in both strings. These are retrieval hints, not a claim of semantic identity.
function phraseMatch(query, sample, terms) {
  // Requests like "find the slide and check my notes" can occur nearly
  // verbatim in unrelated tutorials. Keep those words searchable on demand,
  // but require subject matter for an automatic match.
  const subject = query.replace(/(?:核对|查证|笔记|查找|图片|截图|文件名|问题|原图|关键词|关键字|原文|线索|工具|引用|查阅|同义词|近义词)/gu, ' ');
  const gap = (text, a, b) => {
    const x = text.indexOf(a), y = text.indexOf(b);
    if (x < 0 || y < 0) return Infinity;
    const apart = x < y ? y - x - a.length : x - y - b.length;
    return apart < 0 ? Infinity : apart;
  };
  return terms.some(a => a.whole && terms.some(b => {
    if (a.word.includes(b.word) || b.word.includes(a.word)) return false;
    const window = b.whole ? 22 : 4;
    return gap(subject, a.word, b.word) <= window && gap(sample, a.word, b.word) <= window;
  }));
}

function stats() {
  return { total: 0, processed: 0, recognized: 0, cached: 0, empty: 0, failed: 0, unresolved: 0, unreadable: 0 };
}

export class ImageTextIndex {
  constructor({ policy, dataDir, recognizer = openRecognizer }) {
    this.policy = policy;
    this.recognizer = recognizer;
    this.directory = path.join(dataDir, 'image-text-v1');
    this.optOut = path.join(dataDir, 'image-text.disabled');
    this.entries = new Map();
    this.changes = new Set();
    this.reading = new Set();
    this.reads = new AbortController();
    this.recognizing = new Map();
    this.notes = new Map();
    this.counts = stats();
    this.lastScan = 0;
    this.enabled = false;
    this.closed = false;
    this.problem = false;
  }

  async initialize() {
    this.enabled = await fs.lstat(this.optOut).then(() => false, error => error.code === 'ENOENT');
  }

  start() {
    if (!this.enabled || this.closed || this.timer) return;
    this.timer = setTimeout(() => { this.timer = null; void this.refresh(); }, 1500);
    this.timer.unref();
  }

  // Reuse existing directory watchers. Coalesce a paste, the editor's atomic
  // rename and subsequent saves. Ignore ordinary edits to notes without embeds.
  changed(name, event, info, content) {
    if (!this.enabled || this.closed) return;
    if (event === 'observed') {
      // The normal search already stat'ed this note. Catch changes even on
      // shares or hosts where fs.watch has dropped an event or is unavailable.
      if ((!this.lastScan && !this.notes.size) || !/\.md$/iu.test(name)) return;
      const previous = this.notes.get(name);
      if (previous?.stamp === stamp(info)) return;
      if (!previous?.embeds.length && content !== undefined && !content.includes('![')) return;
      if (this.changes.has(name) || this.changes.has('*')) return;
    }
    if (name) {
      try { name = this.policy.assertAllowed(name).relative; } catch { return; }
      if (!extension.test(name) && !/\.md$/iu.test(name)
          && (event !== 'rename' || path.posix.extname(name))) return;
    }
    if (this.changes.size > 64 || !name || (!extension.test(name) && !/\.md$/iu.test(name))) {
      this.changes.clear();
      this.changes.add('*');
    } else if (!this.changes.has('*')) this.changes.add(name);
    this.scheduleChanges();
  }

  scheduleChanges() {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = null;
      if (!this.active) void this.refresh({ observed: true });
    }, 1000);
    this.timer.unref();
  }

  async needsScan(changes, signal) {
    if (!this.lastScan || changes.has('*')) return true;
    for (const file of changes) {
      signal.throwIfAborted();
      if (extension.test(file) || this.notes.get(file)?.embeds.length) return true;
      try {
        const { bytes, info } = await read(this.policy, file, maxNote);
        if (imageEmbeds(bytes.toString('utf8')).length) return true;
        this.notes.set(file, { stamp: stamp(info), embeds: [], changed: info.mtimeMs });
      } catch { /* Deleted or inaccessible note that had no indexed embeds. */ }
    }
    return false;
  }

  async setEnabled(enabled) {
    if (enabled) {
      await fs.rm(this.optOut, { force: true });
      if (!this.enabled) this.reads = new AbortController();
      this.enabled = true;
      void this.refresh();
    } else {
      this.enabled = false;
      clearTimeout(this.timer);
      this.timer = null;
      this.changes.clear();
      this.cancel?.abort();
      this.reads.abort();
      await Promise.allSettled([this.active, ...this.reading]);
      this.entries.clear();
      this.notes.clear();
      this.catalog = undefined;
      this.counts = stats();
      this.lastScan = 0;
      await fs.mkdir(path.dirname(this.optOut), { recursive: true, mode: 0o700 });
      await fs.writeFile(this.optOut, '', { mode: 0o600 });
      await fs.rm(this.directory, { recursive: true, force: true });
    }
  }

  status() {
    return { enabled: this.enabled, running: Boolean(this.active), ...this.counts,
      issue: this.problem, scannedAt: this.lastScan || null };
  }

  async close() {
    this.closed = true;
    clearTimeout(this.timer);
    this.cancel?.abort();
    this.reads.abort();
    await Promise.allSettled([this.active, ...this.reading]);
    this.entries.clear();
    this.notes.clear();
    this.catalog = undefined;
  }

  refresh({ observed = false } = {}) {
    clearTimeout(this.timer);
    this.timer = null;
    if (!this.enabled || this.closed) return Promise.resolve();
    if (!this.active) {
      this.cancel = new AbortController();
      const { signal } = this.cancel;
      const changes = this.changes;
      this.updatingEdits = changes.size > 0 || observed;
      this.changes = new Set();
      this.active = (async () => {
        if (observed && !await this.needsScan(changes, signal)) return;
        const recent = this.catalog && Date.now() - this.catalog.at < 60_000;
        const incremental = observed && changes.size && !changes.has('*') && recent &&
          !this.problem && !this.counts.unreadable;
        this.problem = false;
        try { await this.scan(signal, incremental ? changes : null); }
        finally { this.lastScan = Date.now(); }
      })().catch(() => { if (!signal.aborted) this.problem = true; }).finally(() => {
        this.active = null;
        if (this.changes.size && this.enabled && !this.closed && !this.timer) this.scheduleChanges();
      });
    }
    return this.active;
  }

  async textFor(bytes, hash, recognizer, signal, counts) {
    signal.throwIfAborted();
    const cached = path.join(this.directory, hash + '.txt');
    try {
      const stat = await fs.lstat(cached);
      if (!stat.isFile() || stat.size > 500_000) throw new Error('Invalid cache');
      const text = await fs.readFile(cached, 'utf8');
      if (counts) counts.cached++;
      return text;
    } catch { /* Read locally and rebuild the per-vault cache below. */ }
    // Share a recognition already queued for the same image. A cancelled
    // requester must not cancel a background pass that was waiting for it.
    if (this.recognizing.has(hash)) {
      try {
        const text = await this.recognizing.get(hash);
        if (counts) counts.cached++;
        return text;
      } catch { signal.throwIfAborted(); }
    }
    const active = (async () => {
      const text = clean(await recognizer.read(bytes, signal)).slice(0, 90_000);
      signal.throwIfAborted();
      const tmp = path.join(this.directory, randomUUID() + '.tmp');
      try {
        await fs.mkdir(this.directory, { recursive: true, mode: 0o700 });
        await fs.writeFile(tmp, text, { flag: 'wx', mode: 0o600 });
        await fs.rename(tmp, cached);
      } finally { await fs.rm(tmp, { force: true }).catch(() => {}); }
      return text;
    })();
    this.recognizing.set(hash, active);
    try { return await active; }
    finally { if (this.recognizing.get(hash) === active) this.recognizing.delete(hash); }
  }

  async recognize(file, recognizer, signal, used) {
    const { bytes, info } = await read(this.policy, file, maxImage);
    const hash = digest(bytes);
    used.add(hash);
    const type = rasterType(bytes);
    const text = await this.textFor(bytes, hash, recognizer, signal, this.counts);
    return { stamp: stamp(info), hash, text, type, words: normalize(text) };
  }

  async scan(signal, changes = null) {
    const paths = new Set(), notes = new Set();
    const refs = new Map();
    const snapshot = stats();
    this.counts = snapshot;
    if (changes) {
      // A paste usually notifies both the image and the Markdown note. Only
      // re-open those files. Rebind all short links in memory since a new
      // filename can make a formerly unique Obsidian link ambiguous.
      for (const name of this.catalog.paths) paths.add(name);
      for (const name of this.notes.keys()) notes.add(name);
      for (const file of changes) {
        signal.throwIfAborted();
        try { await this.policy.existingFile(file); }
        catch { return this.scan(signal); } // Deletion, rename, or inaccessible parent.
        if (extension.test(file)) paths.add(file);
        else notes.add(file);
      }
    } else {
      for await (const name of this.policy.walk()) {
        signal.throwIfAborted();
        if (extension.test(name)) paths.add(name);
        else if (/\.md$/iu.test(name)) notes.add(name);
      }
    }
    const resolve = lookup(paths);
    const nextNotes = new Map();
    for (const name of notes) {
      signal.throwIfAborted();
      try {
        let note = this.notes.get(name);
        const trusted = changes && !changes.has(name) && note;
        const file = trusted ? null : await this.policy.existingFile(name, { maxBytes: maxNote });
        if (file && (!note || note.stamp !== stamp(file.stat))) {
          const { stat } = file;
          const { bytes, info } = await read(this.policy, name, maxNote, stamp(stat));
          const source = bytes.toString('utf8');
          const embeds = imageEmbeds(source);
          if (embeds.length) {
            const headings = new Map(embeds.map(ref => [ref.line, []]));
            passageHeadings(source, embeds.at(-1).line, headings);
            for (const ref of embeds) ref.headings = headings.get(ref.line);
          }
          note = { embeds, stamp: stamp(info), changed: stat.mtimeMs };
        }
        nextNotes.set(name, note);
        const refKey = ref => (ref.wiki ? 'wiki:' : 'md:') + ref.ref;
        const priorRefs = changes?.has(name)
          ? new Set(this.notes.get(name)?.embeds.map(refKey)) : null;
        for (const ref of note.embeds) {
          const image = resolve(name, ref);
          // A watch event can be dropped (especially for a new directory).
          // Resolve new references against a fresh listing if the attachment
          // did not arrive with the note. Never guess from a stale basename.
          if (priorRefs && !changes.has(image) && !priorRefs.has(refKey(ref))) {
            return this.scan(signal);
          }
          if (!image) { snapshot.unresolved++; continue; }
          if (!refs.has(image)) refs.set(image, []);
          refs.get(image).push({ name, ...ref, stamp: note.stamp, changed: note.changed });
        }
      } catch { snapshot.unreadable++; }
    }
    this.notes = nextNotes;
    snapshot.total = refs.size;
    const used = new Set();
    for (const image of this.entries.keys()) if (!refs.has(image)) this.entries.delete(image);
    const pending = [...refs].sort(([, a], [, b]) => b[0].changed - a[0].changed);
    if (pending.length) await fs.mkdir(this.directory, { recursive: true, mode: 0o700 });
    const recognizer = this.recognizer();
    try {
      for (const [image, links] of pending) {
        signal.throwIfAborted();
        try {
          let entry = this.entries.get(image);
          const reuse = changes && entry && !changes.has(image) && !links.some(ref => changes.has(ref.name));
          const file = reuse ? null : await this.policy.existingFile(image, { maxBytes: maxImage });
          if (reuse || entry?.stamp === stamp(file.stat)) {
            used.add(entry.hash);
            snapshot.cached++;
          } else {
            this.entries.delete(image);
            entry = await this.recognize(image, recognizer, signal, used);
          }
          this.entries.set(image, { ...entry, links });
          if (entry.text) snapshot.recognized++;
          else snapshot.empty++;
        } catch { this.entries.delete(image); snapshot.failed++; }
        snapshot.processed++;
      }
    } finally { await recognizer.close(); }
    signal.throwIfAborted();
    const saved = changes ? [...this.catalog.used].map(hash => hash + '.txt')
      : await fs.readdir(this.directory).catch(() => []);
    for (const file of saved) {
      if (/^[a-f0-9]{64}\.txt$/.test(file) && !used.has(file.slice(0, -4))) {
        await fs.rm(path.join(this.directory, file), { force: true }).catch(() => {});
      }
    }
    this.catalog = { paths, used, at: changes ? this.catalog.at : Date.now() };
  }

  async valid(name, expected) {
    try {
      const { stat } = await this.policy.existingFile(name);
      return stamp(stat) === expected;
    } catch { return false; }
  }

  async ensure(signal, recheck = false) {
    if (!this.enabled || this.closed) return;
    const changed = this.changes.size > 0;
    if (recheck || !this.lastScan || Date.now() - (this.catalog?.at || this.lastScan) > 60_000) void this.refresh();
    else if (changed) void this.refresh({ observed: true });
    // A question right after a paste may wait briefly for fresh OCR. Never
    // block the main retrieval route on a whole-library backfill.
    if (this.active && (recheck || changed || this.updatingEdits || (!this.lastScan && !this.entries.size))) {
      const deadline = delay(3200, undefined, { signal, ref: false });
      await Promise.race([this.active, deadline]);
      // The current pass may have taken its snapshot before the edit. Give
      // the queued edit one turn within the original wait budget.
      if (!this.active && this.changes.size && this.enabled && !this.closed) {
        await Promise.race([this.refresh({ observed: true }), deadline]);
      }
    }
  }

  async search(query, { signal, fuzzy = false } = {}) {
    await this.ensure(signal);
    if (!this.enabled || this.closed) return [];
    const match = matcher(query, fuzzy);
    const hits = new Map();
    const notes = new Map();
    let stale = false;
    for (const [image, entry] of this.entries) {
      signal?.throwIfAborted();
      const found = match(entry.words);
      if (!found) continue;
      if (!await this.valid(image, entry.stamp)) { stale = true; continue; }
      const quote = excerpt(entry.text, found.at);
      for (const ref of entry.links) {
        if (!notes.has(ref.name)) notes.set(ref.name, await this.valid(ref.name, ref.stamp) ? ref.stamp : null);
        if (notes.get(ref.name) !== ref.stamp) { stale = true; continue; }
        const item = hits.get(ref.name) || {
          path: ref.name, name: path.posix.basename(ref.name), mime: 'text/markdown',
          heading: ref.headings.at(-1) || '', passages: [], lineNumbers: [], matchedTerms: found.terms,
          snippet: '图片文字 · ' + quote.slice(0, 210), score: found.score,
        };
        if (item.score < found.score) {
          item.score = found.score;
          item.matchedTerms = found.terms;
          item.snippet = '图片文字 · ' + quote.slice(0, 210);
          item.heading = ref.headings.at(-1) || '';
        }
        item.passages.push({ path: ref.name, line: ref.line, headings: ref.headings, quote,
          basis: 'ocr', image, anchor: ref.anchor, imageHash: entry.hash, relevance: found.score });
        item.lineNumbers.push(ref.line);
        hits.set(ref.name, item);
      }
    }
    if (stale) void this.refresh();
    const results = [...hits.values()].sort((a, b) => b.score - a.score);
    for (const item of results) {
      item.passages.sort((a, b) => b.relevance - a.relevance || a.line - b.line);
      item.lineNumbers = [...new Set(item.lineNumbers)].sort((a, b) => a - b);
      item.startLine = item.passages[0].line;
      item.endLine = item.startLine;
    }
    return this.enabled && !this.closed ? results : [];
  }

  async clues(query, { alternatives = [], signal, recheck = false } = {}) {
    if (typeof query !== 'string' || query.length > 200 || !query.trim() ||
        !Array.isArray(alternatives) || alternatives.length > 8 ||
        alternatives.some(term => typeof term !== 'string' || !term.trim() || term.length > 24)) {
      throw Error('请使用 200 字以内的问题和至多 8 个短词。');
    }
    signal?.throwIfAborted();
    if (!this.enabled || this.closed) return [];
    const terms = clueTerms(query, alternatives);
    if (!terms.length) return [];
    // Some Chinese technical terms split into single characters. An explicit
    // clue can still be a word if it is present verbatim in the shown text.
    const supplied = alternatives.map(normalize).filter(word => [...word].length >= 2 && !genericClue.test(word));
    await this.ensure(signal, recheck);
    const epoch = this.reads.signal;
    const candidates = [];
    const content = new Map();
    // Count each image only once. Reusing a slide across notes should not
    // increase its relevance or crowd other slides out of the shortlist.
    let position = 0;
    for (const [image, entry] of this.entries) {
      if (++position % 128 === 0) await delay(0, undefined, { signal });
      signal?.throwIfAborted();
      if (epoch.aborted || !this.enabled || this.closed) return [];
      if (!entry.words) continue;
      let group = content.get(entry.hash);
      if (!group) {
        const hits = terms.filter(t => entry.words.includes(t.word));
        for (const term of hits) term.frequency++;
        group = { hits, sources: [], words: entry.words };
        content.set(entry.hash, group);
        if (hits.length) candidates.push(group);
      }
      if (group.hits.length) group.sources.push({ image, entry });
    }
    for (const term of terms) term.weight *= Math.log((content.size + 1) / (term.frequency + 0.5));
    for (const group of candidates) {
      group.hits.sort((a, b) => b.weight - a.weight);
      // Repeated mentions can distinguish two slides on the same topic.
      // Bound their contribution so OCR noise cannot dominate a rare term.
      let relevance = 0;
      for (const { word, weight } of group.hits) {
        const first = group.words.indexOf(word);
        const repeated = group.words.includes(word, first + word.length);
        relevance += weight * (repeated ? 1.35 : 1);
      }
      group.score = relevance / ((80 + group.words.length) ** 0.25);
    }
    candidates.sort((a, b) => b.score - a.score);
    const results = [];
    let stale = false, checked = 0;
    groups: for (const { hits, sources } of candidates) {
      if (results.length >= 6 || epoch.aborted) break;
      for (const { image, entry } of sources) {
        signal?.throwIfAborted();
        if (++checked > 64) break groups;
        if (!await this.valid(image, entry.stamp)) { stale = true; continue; }
        for (const ref of entry.links) {
          if (++checked > 64) break groups;
          if (!await this.valid(ref.name, ref.stamp)) { stale = true; continue; }
          const quote = excerpt(entry.text, entry.words.indexOf(hits[0].word));
          const displayed = normalize(quote.slice(0, 230));
          const present = hits.filter(t => displayed.includes(t.word));
          const words = [...new Set([
            ...present.filter(t => t.whole).map(t => t.word),
            ...supplied.filter(word => displayed.includes(word)),
          ])];
          const matchedTerms = (words.length ? words : present.map(t => t.word)).slice(0, 6);
          // Adjacent fragments of the same word are not independent clues.
          const pair = supplied.length > 0 && phraseMatch(displayed, displayed,
            words.map(word => ({ word, whole: true })));
          results.push({
            path: ref.name, name: path.posix.basename(ref.name), matchedTerms,
            phraseMatch: pair || phraseMatch(normalize(query), displayed, present),
            snippet: quote.slice(0, 230), passages: [{ path: ref.name, line: ref.line,
              headings: ref.headings, quote, basis: 'ocr', image, anchor: ref.anchor, imageHash: entry.hash }],
          });
          continue groups;
        }
      }
    }
    signal?.throwIfAborted();
    if (stale && !epoch.aborted) void this.refresh();
    return this.enabled && !this.closed && !epoch.aborted ? results : [];
  }

  // A targeted read uses the current note, not just a potentially incomplete
  // global OCR index. Re-resolve links with exactly the same vault policy.
  async readNoteImages({ path: name, line, query = '', offset = 0, limit = 3 }, signal) {
    if (!this.enabled || this.closed) throw Error('图片文字识别未开启。');
    if (typeof name !== 'string' || name.length > 4096 || !/\.md$/iu.test(name)
        || typeof query !== 'string' || query.length > 200
        || (line != null && (!Number.isSafeInteger(line) || line < 1))
        || !Number.isSafeInteger(offset) || offset < 0 || !Number.isInteger(limit) || limit < 1 || limit > 4) {
      throw Error('请指定库内 Markdown 笔记、有效行号和 1 至 4 张图片。');
    }
    const operation = this.inspect({ name, line, query, offset, limit },
      signal ? AbortSignal.any([signal, this.reads.signal]) : this.reads.signal);
    this.reading.add(operation);
    try { return await operation; }
    finally { this.reading.delete(operation); }
  }

  async inspect({ name, line, query, offset, limit }, signal) {
    signal.throwIfAborted();
    name = this.policy.assertAllowed(name).relative;
    const { bytes, info } = await read(this.policy, name, maxNote);
    const note = bytes.toString('utf8');
    const lines = note.split(/\r?\n/u);
    const refs = imageEmbeds(note);
    const paths = [];
    if (refs.length) for await (const file of this.policy.walk()) {
      signal.throwIfAborted();
      if (extension.test(file)) paths.push(file);
    }
    const resolve = lookup(paths);
    const match = matcher(query, true);
    const headings = new Map(refs.map(ref => [ref.line, []]));
    if (refs.length) passageHeadings(note, refs.at(-1).line, headings);
    const neighboringText = (n, step) => {
      for (let j = 1; j <= 2; j++) {
        const text = lines[n - 1 + j * step]?.trim();
        if (text && !text.includes('![') && !/data:\S+;base64,/iu.test(text)) return text.slice(0, 160);
      }
      return '';
    };
    const selected = [];
    for (const ref of refs) {
      const image = resolve(name, ref);
      if (!image) continue;
      const titles = headings.get(ref.line).slice(-3).map(t => t.slice(0, 100));
      const before = neighboringText(ref.line, -1), after = neighboringText(ref.line, 1);
      const context = [titles.join(' '), ref.anchor.slice(0, 180), before, after].join(' ');
      const found = match(this.entries.get(image)?.words);
      const score = found?.score || match(normalize(context))?.score || 0;
      selected.push({ ref, image, titles, before, after, score });
    }
    if (line != null) selected.sort((a, b) =>
      Math.abs(a.ref.line - line) - Math.abs(b.ref.line - line) || b.score - a.score);
    else if (query) selected.sort((a, b) => b.score - a.score);
    const slice = selected.slice(offset, offset + limit);
    const items = [];
    const recognizer = this.recognizer();
    try {
      for (const { ref, image, titles, before, after } of slice) {
        signal.throwIfAborted();
        try {
          // Never send raster bytes to a model. A miss during backfill gets
          // its own turn on the same single local recognition worker.
          const file = await read(this.policy, image, maxImage);
          rasterType(file.bytes);
          const hash = digest(file.bytes);
          const prior = this.entries.get(image);
          const text = prior?.hash === hash ? prior.text
            : await this.textFor(file.bytes, hash, recognizer, signal);
          const found = match(normalize(text));
          const quote = text ? excerpt(text, found?.at || 0) : ref.anchor;
          if (!await this.valid(image, stamp(file.info))) throw Error('Image changed');
          items.push({ before, after, passage: { path: name, line: ref.line, headings: titles, quote,
            basis: text ? 'ocr' : 'image', image, imageHash: hash, anchor: ref.anchor } });
        } catch {
          signal.throwIfAborted();
          items.push({ line: ref.line, unavailable: true });
        }
      }
    } finally { await recognizer.close(); }
    signal.throwIfAborted();
    if (!await this.valid(name, stamp(info))) throw Error('笔记有变化，请重新查阅。');
    if (stamp(info) !== this.notes.get(name)?.stamp) this.changed(name, 'change');
    return { path: name, total: selected.length, unresolved: refs.length - selected.length,
      offset, nextOffset: offset + limit < selected.length ? offset + limit : null, items };
  }

  async source({ note, line, image, hash }) {
    if (!this.enabled || this.closed || !Number.isSafeInteger(line) || line < 1 || !/^[a-f0-9]{64}$/.test(hash)) return null;
    try {
      const source = (await read(this.policy, note, maxNote)).bytes.toString('utf8');
      const refs = imageEmbeds(source).filter(ref => ref.line === line);
      if (!refs.length) return null;
      const paths = [];
      for await (const name of this.policy.walk()) if (extension.test(name)) paths.push(name);
      const resolve = lookup(paths);
      if (!refs.some(ref => resolve(note, ref) === image)) return null;
      const { bytes } = await read(this.policy, image, maxImage);
      if (digest(bytes) !== hash || !this.enabled || this.closed) return null;
      return { type: rasterType(bytes), bytes };
    } catch { return null; }
  }
}

// OCR is supplemental. Do not send an image, the full OCR corpus or its cache
// to embedding / reranking providers. Preserve live text passages on overlap.
export function mergeImageHits(results, images, limit = 30) {
  if (!images.length) return results;
  const notes = new Map(results.map(item => [item.path, item]));
  const combined = [];
  for (const image of images) {
    const item = notes.get(image.path);
    if (item?.passages?.some(p => p.basis === 'ocr')) continue;
    const passages = item?.passages || [];
    const lines = [...new Set([...image.lineNumbers, ...(item?.lineNumbers || [])])];
    if (item && image.score < 100) {
      // A possible OCR match should not demote a ranked text hit.
      notes.set(item.path, { ...item, passages: [...passages, ...image.passages], lineNumbers: lines });
      continue;
    }
    combined.push({ ...item, ...image, passages: [...image.passages, ...passages], lineNumbers: lines });
    notes.delete(image.path);
  }
  const exact = combined.filter(item => item.score >= 100);
  const suggested = combined.filter(item => item.score < 100);
  const normal = [...notes.values()];
  return [...exact, ...normal.slice(0, 2), ...suggested, ...normal.slice(2)].slice(0, Math.max(1, Number(limit) || 30));
}
