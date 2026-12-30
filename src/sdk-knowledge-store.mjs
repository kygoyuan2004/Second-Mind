import { ImageTextIndex, mergeImageHits } from './image-text.mjs';
import { VaultPathPolicy } from './path-policy.mjs';
import { isToolCache } from './path-policy.mjs';
import { markPublicMessage } from './public-errors.mjs';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { KnowledgeStore, knowledgeInternals } from './original/knowledge-store.mjs';
import { VaultStore as LegacyDraftStore } from './vault-store.mjs';

const STARTER_PLAN = '# YYYY-MM-DD 计划\n\n## 任务清单\n\n- [ ] \n\n## 备注\n';

export class SdkKnowledgeStore extends KnowledgeStore {
  constructor(config, legacyConfig, index) {
    super({ root: config.vaultPath, draftRoot: config.draftDir,
      auditFile: config.auditFile, index, requireStructure: false });
    this.config = config;
    this.readPolicy = new VaultPathPolicy(config.vaultPath, config.excludedPaths);
    this.imageText = new ImageTextIndex({ policy: this.readPolicy, dataDir: config.dataDir });
    index?.setVaultChangeListener?.((...args) => this.imageText.changed(...args));
    this.legacyConfig = legacyConfig;
    this.recoveryRoot = path.join(config.dataDir, 'recovery');
  }

  async initialize() {
    await this.readPolicy.initialize();
    await this.imageText.initialize();
    return super.initialize();
  }

  async keywordSearch(query, options = {}) {
    const results = await super.keywordSearch(query, options);
    if (options.textOnly) return results;
    const hits = await this.imageText.search(query, { signal: options.signal });
    return mergeImageHits(results, hits, options.limit);
  }

  async search(query, options = {}) {
    const results = await super.search(query, { ...options, textOnly: true });
    if (options.textOnly) return results;
    const hits = await this.imageText.search(query, { signal: options.signal, fuzzy: true });
    return mergeImageHits(results, hits, options.limit);
  }

  async hybridSearch(query, options = {}) {
    const base = await super.hybridSearch(query, { ...options, textOnly: true });
    const hits = await this.imageText.search(query, { signal: options.signal, fuzzy: true });
    if (!hits.length) return base;
    return { ...base, results: mergeImageHits(base.results, hits, options.limit || (base.exhaustive ? Infinity : 30)) };
  }

  async assertPathNoSymlinks(relative) {
    if (relative.split('/').some(isToolCache)) {
      throw markPublicMessage(Object.assign(new Error('工具缓存目录不属于可读取的笔记。'), { status: 403, code: 'VAULT_PATH_EXCLUDED' }));
    }
    return super.assertPathNoSymlinks(relative);
  }

  async findDatedTarget(kind, date) {
    try { return await super.findDatedTarget(kind, date); }
    catch (error) {
      if (error.code !== 'ENOENT') throw error;
      const { canonical } = knowledgeInternals.parseDate(date);
      return { date: canonical, relative: `${this.paths[kind]}/${canonical}.md`, exists: false };
    }
  }

  async prepareDatedDocument(kind, date, templateId, localTemplate) {
    if (kind === 'diary') return super.prepareDatedDocument(kind, date, templateId, localTemplate);
    const target = await this.findDatedTarget(kind, date);
    await this.assertPathNoSymlinks(this.templates[kind]);
    let template;
    try { template = await fs.readFile(path.join(this.root, this.templates[kind]), 'utf8'); }
    catch (error) { if (error.code !== 'ENOENT') throw error; template = STARTER_PLAN; }
    const current = target.exists ? await fs.readFile((await this.existingFile(target.relative)).target, 'utf8') : '';
    return { ...target, template: template.replaceAll('YYYY-MM-DD', target.date), current,
      sourceHash: target.exists ? crypto.createHash('sha256').update(current).digest('hex') : null };
  }

  // Images in an unsaved note still live in its private staging directory.
  // Only public indices are accepted. Temporary filenames never leave the store.
  async readDraftImage(userId, id, index) {
    const { directory, draft } = await this.readDraft(userId, id);
    const image = draft.attachments?.[index];
    const missing = () => Object.assign(new Error('这张草稿图片无法预览。'), {
      status: 404, code: 'DRAFT_IMAGE_NOT_FOUND',
    });
    if (!Number.isSafeInteger(index) || index < 0 || image?.kind !== 'image'
        || !/^(?:image\/(?:jpeg|png|webp|gif))$/.test(image.type)
        || !/^\d+-[0-9a-f-]{36}\.bin$/i.test(image.tempName)) throw missing();
    try {
      const file = path.join(directory, image.tempName);
      const stat = await fs.lstat(file);
      if (!stat.isFile() || stat.size !== image.bytes || stat.size > 16 * 1024 * 1024) throw missing();
      const handle = await fs.open(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
      try {
        const opened = await handle.stat();
        if (opened.ino !== stat.ino || opened.dev !== stat.dev || !opened.isFile()) throw missing();
        const bytes = await handle.readFile();
        const signature = {
          'image/jpeg': () => bytes.subarray(0, 3).toString('hex') === 'ffd8ff',
          'image/png': () => bytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a',
          'image/webp': () => bytes.toString('latin1', 0, 4) === 'RIFF' && bytes.toString('latin1', 8, 12) === 'WEBP',
          'image/gif': () => /^GIF8[79]a$/.test(bytes.toString('latin1', 0, 6)),
        };
        if (bytes.length !== image.bytes || !signature[image.type]()) throw missing();
        return { type: image.type, bytes };
      } finally { await handle.close(); }
    } catch (error) {
      if (['ENOENT', 'ELOOP'].includes(error.code)) throw missing();
      throw error;
    }
  }

  async saveDraftSerial(userId, id, changes = {}, canCommit) {
    let record;
    try { record = await this.readDraft(userId, id); }
    catch (error) {
      if (changes.operationId && error.status === 404) return super.saveDraftSerial(userId, id, changes, canCommit);
      throw error;
    }
    const { draft } = record;
    if (draft.legacyDraft) {
      // Compatibility is restricted to old drafts. New generation and search
      // always use the original SDK implementation.
      this.legacyStores ||= new Map();
      if (!this.legacyStores.has(draft.kind)) {
        const legacyStore = new LegacyDraftStore({ ...this.legacyConfig,
          // Confirmation needs only this draft's original allowed directory.
          // An unrelated missing diary/plan directory must not block a scratch save.
          paths: { [draft.kind]: this.legacyConfig.paths[draft.kind] }, templates: {},
          dataDir: this.config.dataDir, draftDir: this.draftRoot,
          recoveryDir: this.recoveryRoot, auditFile: this.auditFile, autoCreateVaultPaths: false,
        }, { index: this.index });
        await legacyStore.ready;
        this.legacyStores.set(draft.kind, legacyStore);
      }
      return this.legacyStores.get(draft.kind).saveDraft(userId, id, changes);
    }
    const { clean, target } = this.resolve(draft.targetRelative);
    const allowed = this.paths[draft.kind];
    if (!allowed || !clean.startsWith(`${allowed}/`)) throw Object.assign(new Error('草稿目标不在允许写入的目录中。'), { code: 'KNOWLEDGE_WRITE_DENIED', status: 403 });
    const parent = path.dirname(clean);
    await this.assertPathNoSymlinks(parent);
    await fs.mkdir(path.dirname(target), { recursive: true, mode: 0o750 });
    await this.assertPathNoSymlinks(parent);
    const previous = await this.existingFile(draft.targetRelative).catch((error) => {
      if (error.code === 'FILE_NOT_FOUND') return null; throw error;
    });
    if (previous) {
      const directory = path.join(this.recoveryRoot, crypto.randomUUID());
      await fs.mkdir(directory, { recursive: true, mode: 0o700 });
      const content = await fs.readFile(previous.target);
      await fs.writeFile(path.join(directory, 'before.md'), content, { flag: 'wx', mode: 0o600 });
      await fs.writeFile(path.join(directory, 'metadata.json'), JSON.stringify({
        version: 1, targetPath: draft.targetRelative, draftId: id, userId,
        createdAt: new Date().toISOString(), sha256: crypto.createHash('sha256').update(content).digest('hex'),
      }), { flag: 'wx', mode: 0o600 });
    }
    return super.saveDraftSerial(userId, id, changes, canCommit);
  }
}
