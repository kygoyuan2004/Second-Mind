import { createDeviceLink } from './device-link.mjs';
import { inventoryError, isInventoryRequest } from './original/knowledge-inventory.mjs';
import { StudyPlanStore } from './original/study-plan-store.mjs';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { SessionManager, requireWriteGuard } from './auth.mjs';
import { BailianWebSearchClient } from './bailian-web-search-client.mjs';
import { BailianResponsesExtractor } from './bailian-responses-extractor.mjs';
import { createConfig, validateRuntimeConfig } from './config.mjs';
import { EmbeddingClient } from './embedding-client.mjs';
import { KnowledgeBaseHub } from './knowledge-base-hub.mjs';
import { KnowledgeBaseRegistry } from './knowledge-base-registry.mjs';
import { createKnowledgeBaseContext } from './knowledge-base-runtime.mjs';
import {
  buildRegisteredProviderConfigPatch,
  ProviderValidationStageStore,
  SIMPLIFIED_PROVIDER_SCHEMA_VERSION,
  toSimplifiedProviderConfig,
  ValidationCredentialStore,
} from './provider-config-dto.mjs';
import { SdkModelRuntime } from './sdk-runtime.mjs';
import { isInside, mimeTypeFor } from './path-policy.mjs';
import { markPublicMessage, publicError } from './public-errors.mjs';
import { RuntimeWebExtractFallback, RuntimeWebSearchClient } from './runtime-services.mjs';
import { SafeWebReader } from './safe-web-reader.mjs';

const APP_DIR = path.dirname(fileURLToPath(import.meta.url));
const EMBEDDING_REBUILD_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

function httpError(status, message, code = 'REQUEST_ERROR') {
  const error = new Error(message);
  error.status = status;
  error.code = code;
  return markPublicMessage(error);
}

const WEB_VALIDATION_CAUSE = /^[A-Z][A-Z0-9_]{0,79}$/u;
const MODEL_VALIDATION_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/u;

function safeWebValidationCause(value, fallback) {
  const candidate = String(value || '').trim();
  return WEB_VALIDATION_CAUSE.test(candidate) ? candidate : fallback;
}

function safeModelValidationResults(input) {
  return input.slice(0, 64).map((entry) => {
    const modelId = String(entry?.modelId || '').trim();
    if (entry?.ok === true) {
      return {
        modelId: MODEL_VALIDATION_ID.test(modelId) ? modelId : 'unknown',
        ok: true,
        code: '',
        message: '',
      };
    }
    const failure = publicError(entry, {
      fallbackCode: 'LLM_VALIDATION_REQUEST_FAILED',
      fallbackMessage: 'Model connection validation failed. Review the provider settings and try again.',
    });
    return {
      modelId: MODEL_VALIDATION_ID.test(modelId) ? modelId : 'unknown',
      ok: false,
      ...failure,
    };
  });
}

function managedWebValidationError(stageInput, causeInput) {
  const stage = stageInput === 'extract' ? 'extract' : 'search';
  const code = stage === 'extract'
    ? 'WEB_EXTRACT_VALIDATION_FAILED'
    : 'WEB_SEARCH_VALIDATION_FAILED';
  const causeCode = safeWebValidationCause(causeInput, code);
  const error = httpError(
    400,
    stage === 'extract'
      ? `Web extraction validation failed (${causeCode}).`
      : `Web Search validation failed (${causeCode}).`,
    code,
  );
  // Only bounded machine codes cross the admin API boundary. Provider error
  // messages may contain endpoints, account details, or credentials and must
  // never be forwarded to the browser.
  error.validationStage = stage;
  error.causeCode = causeCode;
  return error;
}

function securityHeaders() {
  return {
    'Content-Security-Policy': [
      "default-src 'self'",
      "img-src 'self' data: blob:",
      "frame-src 'self' blob:",
      "style-src 'self'",
      "style-src-attr 'unsafe-inline'",
      "script-src 'self'",
      "connect-src 'self'",
      "object-src 'none'",
      "base-uri 'self'",
      "frame-ancestors 'none'",
      "form-action 'self'",
    ].join('; '),
    'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Permissions-Policy': 'camera=(), microphone=(self), geolocation=()',
    'Cross-Origin-Opener-Policy': 'same-origin',
  };
}

function json(res, status, value, headers = {}) {
  const payload = Buffer.from(JSON.stringify(value));
  res.writeHead(status, {
    ...securityHeaders(),
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': payload.length,
    'Cache-Control': 'no-store',
    ...headers,
  });
  res.end(payload);
}

async function readJson(req, limit) {
  const chunks = [];
  let bytes = 0;
  for await (const chunk of req) {
    bytes += chunk.length;
    if (bytes > limit) throw httpError(413, 'Request body is too large.', 'BODY_TOO_LARGE');
    chunks.push(chunk);
  }
  if (!chunks.length) return {};
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { throw httpError(400, 'Request body must be valid JSON.', 'INVALID_JSON'); }
}

function staticMime(filename) {
  const extension = path.extname(filename).toLowerCase();
  return ({
    '.html': 'text/html; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.mjs': 'text/javascript; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.woff2': 'font/woff2',
    '.woff': 'font/woff',
    '.ttf': 'font/ttf',
  })[extension] || 'application/octet-stream';
}

function streamFileResponse(res, target, headers, createReadStream = fs.createReadStream) {
  return new Promise((resolve, reject) => {
    let stream;
    try {
      stream = createReadStream(target);
    } catch {
      reject(httpError(404, 'File is no longer available.', 'FILE_UNAVAILABLE'));
      return;
    }
    let opened = false;
    let settled = false;
    const cleanup = () => {
      stream.off('open', onOpen);
      stream.off('error', onError);
      res.off('finish', onFinish);
      res.off('close', onClose);
    };
    const settle = (callback) => {
      if (settled) return;
      settled = true;
      cleanup();
      callback();
    };
    const onFinish = () => settle(resolve);
    const onClose = () => {
      if (!stream.destroyed) stream.destroy();
      settle(resolve);
    };
    const onError = () => {
      if (!opened && !res.headersSent) {
        if (!stream.destroyed) stream.destroy();
        settle(() => reject(httpError(404, 'File is no longer available.', 'FILE_UNAVAILABLE')));
        return;
      }
      // Stream errors can embed absolute host/Vault paths. Log only a fixed
      // machine code after headers have already crossed the wire.
      console.error('[second-mind] FILE_STREAM_FAILED');
      if (!res.destroyed) res.destroy();
      settle(resolve);
    };
    const onOpen = () => {
      if (settled) return;
      opened = true;
      try {
        res.writeHead(200, headers);
        stream.pipe(res);
      } catch {
        onError();
      }
    };
    stream.once('open', onOpen);
    stream.once('error', onError);
    res.once('finish', onFinish);
    res.once('close', onClose);
  });
}

async function serveStatic(req, res, publicDir, pathname, createReadStream = fs.createReadStream) {
  let decoded;
  try { decoded = decodeURIComponent(pathname); }
  catch { throw httpError(400, 'URL is invalid.', 'INVALID_URL'); }
  // Bookmarks and proxies may request index.html explicitly. Keep the
  // workspace, query parameters and in-page links identical for both URLs.
  const file = decoded.replace(/^\/+/, '');
  const relative = decoded === '/' || file === 'index.html' ? 'knowledge.html' : file;
  if (!relative || relative.split('/').some((part) => !part || part === '.' || part === '..' || part.startsWith('.'))) {
    throw httpError(404, 'Page not found.', 'NOT_FOUND');
  }
  const target = path.resolve(publicDir, relative);
  if (!isInside(publicDir, target)) throw httpError(404, 'Page not found.', 'NOT_FOUND');
  const stat = await fsp.stat(target).catch((error) => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
  if (!stat?.isFile()) throw httpError(404, 'Page not found.', 'NOT_FOUND');
  const [realPublicDir, realTarget] = await Promise.all([
    fsp.realpath(publicDir),
    fsp.realpath(target),
  ]);
  if (!isInside(realPublicDir, realTarget)) throw httpError(404, 'Page not found.', 'NOT_FOUND');
  const headers = {
    ...securityHeaders(),
    'Content-Type': staticMime(target),
    'Content-Length': stat.size,
    // The browser UI and the task contract are deployed together. Revalidate
    // every static asset on refresh so a cached client cannot keep submitting
    // an older contract to a newly restarted backend.
    'Cache-Control': 'no-cache, must-revalidate',
  };
  if (req.method === 'HEAD') {
    res.writeHead(200, headers);
    return res.end();
  }
  return streamFileResponse(res, realTarget, headers, createReadStream);
}

async function resolveThroughExistingAncestor(targetInput) {
  const target = path.resolve(targetInput);
  let cursor = target;
  while (true) {
    const stat = await fsp.lstat(cursor).catch((error) => {
      if (error.code === 'ENOENT') return null;
      throw error;
    });
    if (stat) {
      const real = await fsp.realpath(cursor);
      return path.resolve(real, path.relative(cursor, target));
    }
    const parent = path.dirname(cursor);
    if (parent === cursor) return target;
    cursor = parent;
  }
}

async function assertStateOutsideVault(config, additionalPaths = []) {
  const vault = path.resolve(config.vaultPath);
  const statePaths = [
    config.dataDir, config.indexDir, config.draftDir,
    config.recoveryDir || path.join(config.dataDir, 'recovery'),
    config.conversationFile, config.auditFile,
    ...additionalPaths.filter(Boolean),
  ].map((item) => path.resolve(item));
  if (statePaths.some((item) => isInside(vault, item))) {
    throw new Error('DATA_DIR, index, drafts, conversations, and audit files must be outside VAULT_PATH.');
  }
  const realVault = await fsp.realpath(vault);
  const resolvedStatePaths = await Promise.all(statePaths.map(resolveThroughExistingAncestor));
  if (resolvedStatePaths.some((item) => isInside(realVault, item))) {
    throw new Error('Application state resolves inside VAULT_PATH through a symbolic link.');
  }
}

function runtimeConfigurationUnavailable() {
  throw httpError(
    503,
    'Runtime configuration management is not enabled on this deployment.',
    'RUNTIME_CONFIG_UNAVAILABLE',
  );
}

function requireAdministrator(user) {
  if (user?.role !== 'admin') {
    throw httpError(403, 'Administrator access is required.', 'ADMIN_REQUIRED');
  }
}

function reauthenticateAdministrator(sessions, user, body, req, config) {
  if (sessions.desktopAuthorized(req) && user?.role === 'admin') return;
  const password = typeof body?.adminPassword === 'string' ? body.adminPassword : '';
  if (!password) {
    throw httpError(
      400,
      'The current administrator password is required.',
      'ADMIN_PASSWORD_REQUIRED',
    );
  }
  const authenticated = sessions.authenticate(
    user.username,
    password,
    req,
    config.trustProxy,
  );
  if (authenticated.id !== user.id || authenticated.role !== 'admin') {
    throw httpError(403, 'Administrator confirmation failed.', 'ADMIN_CONFIRMATION_FAILED');
  }
}

function requireEmbeddingRebuildId(value) {
  if (typeof value !== 'string' || !EMBEDDING_REBUILD_ID.test(value)) {
    throw httpError(
      400,
      'Embedding rebuild ID is invalid.',
      'INVALID_EMBEDDING_REBUILD_ID',
    );
  }
  return value;
}

function sanitizedIndexStatus(index) {
  const status = index?.status?.() || {};
  if (status.active) return status;
  const embedding = status.embedding || {};
  return {
    state: status.available === true ? 'ready' : 'starting',
    active: {
      revision: String(status.generation || 'unbuilt'),
      available: status.available === true,
      generation: String(status.generation || 'unbuilt'),
      files: Math.max(0, Number(status.files) || 0),
      chunks: Math.max(0, Number(status.chunks) || 0),
      embeddedChunks: Math.max(0, Number(status.embeddedChunks) || 0),
      lexicalAvailable: status.lexicalAvailable === true,
      semanticAvailable: status.semanticAvailable === true,
      embedding: {
        provider: String(embedding.provider || 'disabled'),
        model: embedding.model ? String(embedding.model) : null,
        dimensions: Number(embedding.dimensions) || null,
      },
    },
    pending: null,
    lastAttempt: status.lastError
      ? { status: 'failed', errorCode: String(status.lastError.code || 'KNOWLEDGE_INDEX_ERROR') }
      : null,
  };
}

async function runtimeConfigurationResponse(runtimeConfig, index) {
  const snapshot = await runtimeConfig.refresh();
  const indexStatus = sanitizedIndexStatus(index);
  return {
    ...snapshot,
    source: snapshot.source || (
      snapshot.models?.some((model) => model.inherited === false) ? 'managed' : 'settings'
    ),
    index: indexStatus,
    rebuild: indexStatus.pending || indexStatus.lastAttempt || { status: 'idle' },
  };
}

async function providerConfigurationResponse(runtimeConfig, index) {
  const runtime = await runtimeConfigurationResponse(runtimeConfig, index);
  const simplified = toSimplifiedProviderConfig(runtimeConfig.runtimeSnapshot());
  return {
    ...simplified,
    stale: runtime.stale === true,
    ...(runtime.staleCode ? { staleCode: runtime.staleCode } : {}),
    webSearch: runtime.webSearch,
    embedding: runtime.embedding,
    index: runtime.index,
    rebuild: runtime.rebuild,
    capabilities: {
      validationReceipts: true,
      transactionalWebSearch: true,
      branding: true,
      automaticEmbeddingDimensions: true,
    },
  };
}

async function validateManagedRuntimeCandidate(snapshot, services) {
  const enabledModels = Array.isArray(snapshot?.models)
    ? snapshot.models.filter((model) => model.enabled !== false)
    : [];
  const llm = enabledModels.length
    ? await services.llmRouter.validateAllEnabled(snapshot, { concurrency: 2 })
    : { checked: 0 };
  const web = await validateManagedWebCandidate(snapshot, services);
  return { llmModels: llm.checked, ...web };
}

async function validateManagedWebCandidate(snapshot, services) {
  if (snapshot?.webSearch?.enabled !== true) {
    return { webSearch: false, extraction: false };
  }
  let searchLease;
  let extractLease;
  try {
    try {
      searchLease = await services.webSearch.acquireForTask({ runtimeSnapshot: snapshot });
    } catch (error) {
      throw managedWebValidationError('search', error?.code || 'WEB_SEARCH_ACQUIRE_FAILED');
    }
    const status = searchLease.publicStatus?.() || {};
    if (status.enabled !== true || status.configured !== true) {
      throw managedWebValidationError('search', 'WEB_SEARCH_NOT_CONFIGURED');
    }
    let result;
    try {
      result = await searchLease.searchMany(['OpenAI official website'], {
        resultCount: 1,
        maxResultsPerDomain: 1,
      });
    } catch (error) {
      throw managedWebValidationError('search', error?.code || 'WEB_SEARCH_REQUEST_FAILED');
    }
    if ((result?.errors || []).length || !(result?.attempts || []).some((item) => item.status === 'completed')) {
      throw managedWebValidationError(
        'search',
        result?.errors?.[0]?.code || 'WEB_SEARCH_REQUEST_FAILED',
      );
    }
    const extractEnabled = snapshot.webSearch.extractFallbackEnabled === true;
    if (!extractEnabled) {
      return { webSearch: true, extraction: false };
    }
    const source = (result.results || result.evidenceCandidates || [])[0];
    if (!source?.url) {
      throw managedWebValidationError('extract', 'WEB_EXTRACT_SOURCE_MISSING');
    }
    try {
      extractLease = await services.responsesExtractor.acquireForTask({ runtimeSnapshot: snapshot });
    } catch (error) {
      throw managedWebValidationError('extract', error?.code || 'WEB_EXTRACT_ACQUIRE_FAILED');
    }
    const extractStatus = extractLease.publicStatus?.() || {};
    if (extractStatus.enabled !== true || extractStatus.configured !== true) {
      throw managedWebValidationError('extract', 'WEB_EXTRACT_NOT_CONFIGURED');
    }
    let extracted;
    try {
      extracted = await extractLease.extract({
        sources: [{ ...source, id: 'W1' }],
        sourceIds: ['W1'],
        goal: 'Confirm the page title and purpose.',
        anchors: ['OpenAI'],
      });
    } catch (error) {
      throw managedWebValidationError('extract', error?.code || 'WEB_EXTRACT_REQUEST_FAILED');
    }
    if ((extracted?.errors || []).length || !(extracted?.attempts || []).some((item) => item.status === 'completed')) {
      throw managedWebValidationError(
        'extract',
        extracted?.errors?.[0]?.code || 'WEB_EXTRACT_REQUEST_FAILED',
      );
    }
    return { webSearch: true, extraction: true };
  } finally {
    await Promise.resolve(extractLease?.close?.()).catch(() => {});
    await Promise.resolve(searchLease?.close?.()).catch(() => {});
  }
}

export async function createApp(configInput, dependencies = {}) {
  const config = configInput || createConfig();
  const createReadStream = dependencies.createReadStream || fs.createReadStream;
  const runtimeConfig = dependencies.runtimeConfig || null;
  const runtimeOptions = dependencies.embeddingRuntimeOptions || {};
  let knowledgeBaseRegistry = dependencies.knowledgeBaseRegistry || null;
  // Custom systemd launchers can provide managed models without going through
  // bootstrap.mjs. Give those deployments the same registry while retaining
  // the existing singleton's exact data, index, profile and conversation paths.
  if (!knowledgeBaseRegistry && runtimeConfig && config.runtimeManagedProviders === true) {
    const allowedRoots = String(process.env.KNOWLEDGE_BASE_ALLOWED_ROOTS || config.vaultPath)
      .split(path.delimiter).filter(Boolean)
      .map((root, index) => ({ id: `vaults-${index + 1}`, path: root, label: `知识库目录 ${index + 1}` }));
    knowledgeBaseRegistry = new KnowledgeBaseRegistry({
      managedFile: path.join(config.dataDir, 'runtime', 'knowledge-bases.json'),
      stateDir: config.dataDir, allowedRoots,
      privateStatePaths: [runtimeConfig.managedFile, runtimeConfig.settingsFile,
        runtimeOptions.activeProfileFile, runtimeOptions.slotsRoot].filter(Boolean),
      legacy: {
        knowledgeBaseId: config.knowledgeBaseId || 'default', name: config.vaultLabel,
        vaultPath: config.vaultPath, dataDir: config.dataDir, indexDir: config.indexDir,
        draftDir: config.draftDir, recoveryDir: config.recoveryDir,
        conversationFile: config.conversationFile, auditFile: config.auditFile,
        piSessionDir: config.pi?.sessionDir,
        embeddingProfileFile: runtimeOptions.activeProfileFile,
        embeddingSlotsRoot: runtimeOptions.slotsRoot,
      },
    });
    await knowledgeBaseRegistry.ready;
  }
  const privateStatePaths = [
    runtimeConfig?.settingsFile,
    runtimeConfig?.managedFile,
    runtimeConfig?.lastKnownGoodFile,
    knowledgeBaseRegistry?.managedFile,
    knowledgeBaseRegistry?.previousFile,
    runtimeOptions.activeProfileFile,
    runtimeOptions.slotsRoot,
  ];
  if (!knowledgeBaseRegistry) await assertStateOutsideVault(config, privateStatePaths);
  if (runtimeConfig?.ready) await runtimeConfig.ready;
  const llmRouter = dependencies.llmRouter || (
    runtimeConfig
      ? new SdkModelRuntime({
          registry: runtimeConfig,
          stateDir: path.join(config.dataDir, 'sdk-validation'),
          ...(dependencies.runtimeLlmOptions || {}),
        })
      : null
  );
  const providerValidationCredentials = dependencies.providerValidationCredentials ||
    new ValidationCredentialStore();
  const providerValidationStages = dependencies.providerValidationStages ||
    new ProviderValidationStageStore();
  const webSearch = dependencies.webSearch || (
    runtimeConfig
      ? new RuntimeWebSearchClient(runtimeConfig, config.webSearch)
      : new BailianWebSearchClient(config.webSearch)
  );
  const webReader = dependencies.webReader || new SafeWebReader(config.webReader);
  const responsesExtractor = dependencies.responsesExtractor || (
    runtimeConfig
      ? new RuntimeWebExtractFallback(runtimeConfig, {
          bailianConfig: config.responsesFallback,
          tavilyConfig: {
            enabled: true,
            timeoutMs: config.responsesFallback?.timeoutMs,
            maxResponseBytes: config.responsesFallback?.maxResponseBytes,
            maxOutputChars: config.webReader?.pageMaxChars,
            webSearch: config.webSearch,
          },
        })
      : new BailianResponsesExtractor(config.responsesFallback)
  );
  let embedding = dependencies.embedding || null;
  let index = dependencies.index || null;
  let embeddingRuntime = dependencies.embeddingRuntime || null;
  let store = dependencies.store || null;
  let conversations = dependencies.conversations || null;
  let manager = dependencies.manager || null;
  let knowledgeBaseHub = dependencies.knowledgeBaseHub || null;

  if (knowledgeBaseRegistry) {
    knowledgeBaseHub ||= new KnowledgeBaseHub({
      registry: knowledgeBaseRegistry,
      createContext: dependencies.knowledgeBaseContextFactory || ((entry) => createKnowledgeBaseContext(
        config,
        entry,
        {
          ...dependencies,
          runtimeConfig,
          llmRouter,
          webSearch,
          webReader,
          responsesExtractor,
        },
      )),
    });
    await knowledgeBaseHub.ready;
    const hubStatus = knowledgeBaseHub.publicStatus();
    const preferred = hubStatus.knowledgeBases.find((item) => (
      item.knowledgeBaseId === hubStatus.defaultKnowledgeBaseId && item.status === 'ready'
    )) || hubStatus.knowledgeBases.find((item) => item.status === 'ready');
    if (preferred) {
      const context = knowledgeBaseHub.resolve(preferred.knowledgeBaseId);
      ({ embedding, index, embeddingRuntime, store, conversations, manager } = context);
    }
  } else if (!manager || !store || !index) {
    const context = await createKnowledgeBaseContext(config, {
      knowledgeBaseId: config.knowledgeBaseId || 'default', revision: 'default',
      name: config.vaultLabel, rootPath: config.vaultPath,
      state: { ...config },
    }, { ...dependencies, runtimeConfig });
    ({ embedding, index, embeddingRuntime, store, conversations, manager } = context);
  }
  const sessions = dependencies.sessions || new SessionManager(config.auth);
  const initialization = { ready: false, error: null };
  const ready = (async () => {
    if (knowledgeBaseHub) {
      await knowledgeBaseHub.ready;
      if (knowledgeBaseHub.publicStatus().readyCount < 1) {
        throw httpError(503, 'No enabled knowledge base is ready.', 'NO_READY_KNOWLEDGE_BASE');
      }
    } else {
      await manager.ready;
      await assertStateOutsideVault(config, privateStatePaths);
    }
    initialization.ready = true;
    return true;
  })();
  ready.catch((error) => {
    initialization.error = error;
    console.error('[second-mind] INITIALIZATION_FAILED', error.code || error.name);
  });
  if (!knowledgeBaseHub) await assertStateOutsideVault(config, privateStatePaths);

  const singletonKnowledgeBaseId = String(config.knowledgeBaseId || 'default');
  const singletonKnowledgeBaseRevision = String(config.knowledgeBaseRevision || 'legacy');
  function requestKnowledgeBaseId(url, body = null) {
    const queryId = String(url.searchParams.get('knowledgeBaseId') || '').trim();
    const bodyId = body && Object.hasOwn(body, 'knowledgeBaseId')
      ? String(body.knowledgeBaseId || '').trim()
      : '';
    if (queryId && bodyId && queryId !== bodyId) {
      throw httpError(400, 'Knowledge-base selections conflict.', 'KNOWLEDGE_BASE_SELECTION_CONFLICT');
    }
    return bodyId || queryId;
  }
  function resolveKnowledgeContext(id = '') {
    if (knowledgeBaseHub) return knowledgeBaseHub.resolve(id);
    const requested = String(id || singletonKnowledgeBaseId).trim().toLowerCase();
    if (requested !== singletonKnowledgeBaseId.toLowerCase()) {
      throw httpError(404, 'Knowledge base was not found.', 'KNOWLEDGE_BASE_NOT_FOUND');
    }
    return {
      knowledgeBaseId: singletonKnowledgeBaseId,
      knowledgeBaseRevision: singletonKnowledgeBaseRevision,
      name: config.vaultLabel,
      config,
      embedding,
      index,
      embeddingRuntime,
      store,
      conversations,
      manager,
    };
  }
  function contextIdentity(context) {
    return {
      knowledgeBaseId: context.knowledgeBaseId || singletonKnowledgeBaseId,
      knowledgeBaseRevision: context.knowledgeBaseRevision || singletonKnowledgeBaseRevision,
      knowledgeBaseName: context.name || context.config?.vaultLabel || config.vaultLabel,
    };
  }
  function publicKnowledgeBases() {
    if (knowledgeBaseHub) return knowledgeBaseHub.publicStatus();
    const status = index?.status?.() || {};
    const readyState = initialization.ready && status.available === true;
    return {
      revision: singletonKnowledgeBaseRevision,
      stale: false,
      defaultKnowledgeBaseId: singletonKnowledgeBaseId,
      readyCount: readyState ? 1 : 0,
      enabledCount: 1,
      knowledgeBases: [{
        knowledgeBaseId: singletonKnowledgeBaseId,
        name: config.vaultLabel,
        enabled: true,
        default: true,
        revision: singletonKnowledgeBaseRevision,
        status: readyState ? 'ready' : initialization.error ? 'failed' : 'starting',
        retrieval: {
          ready: readyState,
          mode: status.semanticAvailable ? 'hybrid' : status.lexicalAvailable ? 'keyword' : 'unavailable',
          documentCount: Math.max(0, Number(status.files) || 0),
        },
      }],
    };
  }
  function withContextIdentity(value, context) {
    return { ...value, ...contextIdentity(context) };
  }

  // Keep independent queues, receipts and events for each mounted knowledge store.
  const schedules = new WeakMap();
  function scheduleFor(context) {
    let schedule = schedules.get(context.store);
    if (!schedule) {
      schedule = new StudyPlanStore({ root: path.join(context.config.dataDir, 'study-plans'), knowledgeStore: context.store });
      schedules.set(context.store, schedule);
    }
    return schedule;
  }

  const deviceLink = createDeviceLink({
    desktop: Boolean(config.auth.desktopToken), resolve: resolveKnowledgeContext, error: httpError,
    createTask: async (context, peerId, input) => {
      if (!knowledgeBaseHub) return context.manager.createTask(peerId, input);
      const created = await knowledgeBaseHub.createTask(context.knowledgeBaseId, peerId, input);
      return created.result;
    },
  });

  const desktopActivity = { active: 0, closing: false };
  const server = http.createServer(async (req, res) => {
    let trackedDesktopOperation = false;
    try {
      sessions.requireDesktop(req);
      if (desktopActivity.closing) throw httpError(503, 'Application is shutting down.', 'APPLICATION_CLOSING');
      if (config.auth.desktopToken && !['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
        desktopActivity.active += 1;
        trackedDesktopOperation = true;
      }
      const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
      const pathname = url.pathname;

      if (pathname === '/health/live' && req.method === 'GET') {
        return json(res, 200, { status: 'ok' });
      }
      if (pathname === '/health/ready' && req.method === 'GET') {
        const bases = publicKnowledgeBases();
        const readerStatus = webReader.publicStatus?.() || {};
        const isReady = initialization.ready && bases.readyCount > 0;
        return json(res, isReady ? 200 : 503, {
          status: initialization.error ? 'failed' : isReady ? 'ready' : 'starting',
          retrieval: { ready: isReady },
          webReading: {
            enabled: readerStatus.enabled === true,
            pdfAvailable: readerStatus.pdfAvailable === true,
          },
          ...(initialization.error ? { error: 'INITIALIZATION_FAILED' } : {}),
        });
      }

      if (!config.auth.desktopToken && pathname.startsWith('/link/')) return await deviceLink.serve(req, res);
      if (pathname.startsWith('/api/')) requireWriteGuard(req);

      if (pathname === '/api/login' && req.method === 'POST') {
        const body = await readJson(req, 64 * 1024);
        const user = sessions.authenticate(body.username, body.password, req, config.trustProxy);
        return json(res, 200, { ok: true, user: { username: user.username, role: user.role } }, {
          'Set-Cookie': sessions.cookie(user),
        });
      }
      if (pathname === '/api/logout' && req.method === 'POST') {
        if (sessions.user(req)?.role === 'admin') deviceLink.stop();
        return json(res, 200, { ok: true }, { 'Set-Cookie': sessions.clearCookie() });
      }
      if (pathname === '/api/session' && req.method === 'GET') {
        const user = sessions.user(req);
        return json(res, 200, {
          authenticated: Boolean(user),
          authRequired: !config.auth.desktopToken,
          authMode: config.auth.desktopToken ? 'desktop' : 'password',
          user: user ? { username: user.username, role: user.role } : null,
          permissions: user ? {
            useKnowledge: true,
            manageRuntimeConfig: Boolean(runtimeConfig),
            manageKnowledgeBases: Boolean(knowledgeBaseRegistry && knowledgeBaseHub),
          } : null,
        });
      }

      const user = pathname.startsWith('/api/') ? sessions.require(req) : null;
      const userId = user?.id;

      if (pathname === '/api/knowledge/device-link' && req.method === 'POST') {
        requireAdministrator(user);
        const body = await readJson(req, 8192);
        if (!body || typeof body.action !== 'string') throw httpError(400, '请选择连接操作。');
        return json(res, 200, await deviceLink.manage(body, requestKnowledgeBaseId(url), req.headers.origin));
      }

      if (pathname === '/api/admin/knowledge-bases' && req.method === 'GET') {
        requireAdministrator(user);
        if (!knowledgeBaseRegistry || !knowledgeBaseHub) {
          throw httpError(
            503,
            'Knowledge-base registry management is not enabled on this deployment.',
            'KNOWLEDGE_BASE_REGISTRY_UNAVAILABLE',
          );
        }
        await knowledgeBaseHub.refresh();
        const administrative = knowledgeBaseRegistry.administrativeSnapshot();
        const statusById = new Map(knowledgeBaseHub.publicStatus().knowledgeBases.map((item) => [
          item.knowledgeBaseId,
          { status: item.status, retrieval: item.retrieval, ...(item.errorCode ? { errorCode: item.errorCode } : {}) },
        ]));
        return json(res, 200, {
          ...administrative,
          knowledgeBases: administrative.knowledgeBases.map((item) => ({
            ...item,
            ...(statusById.get(item.knowledgeBaseId) || {}),
          })),
        });
      }
      if (pathname === '/api/admin/knowledge-bases' && req.method === 'PUT') {
        requireAdministrator(user);
        if (!knowledgeBaseRegistry || !knowledgeBaseHub) {
          throw httpError(
            503,
            'Knowledge-base registry management is not enabled on this deployment.',
            'KNOWLEDGE_BASE_REGISTRY_UNAVAILABLE',
          );
        }
        const body = await readJson(req, 128 * 1024);
        reauthenticateAdministrator(sessions, user, body, req, config);
        const allowed = new Set(['adminPassword', 'expectedRevision', 'knowledgeBases']);
        if (Object.keys(body).some((name) => !allowed.has(name))) {
          throw httpError(400, 'Knowledge-base configuration contains an unsupported field.',
            'INVALID_KNOWLEDGE_BASE_CONFIG');
        }
        const submitted = Array.isArray(body.knowledgeBases) ? body.knowledgeBases : [];
        await knowledgeBaseHub.updateRegistry({
          expectedRevision: body.expectedRevision,
          knowledgeBases: submitted,
        }, { expectedRevision: body.expectedRevision });
        const administrative = knowledgeBaseRegistry.administrativeSnapshot();
        const statusById = new Map(knowledgeBaseHub.publicStatus().knowledgeBases.map((item) => [
          item.knowledgeBaseId,
          { status: item.status, retrieval: item.retrieval, ...(item.errorCode ? { errorCode: item.errorCode } : {}) },
        ]));
        return json(res, 200, {
          ...administrative,
          knowledgeBases: administrative.knowledgeBases.map((item) => ({
            ...item,
            ...(statusById.get(item.knowledgeBaseId) || {}),
          })),
        });
      }

      if (pathname === '/api/admin/provider-config' && req.method === 'GET') {
        requireAdministrator(user);
        if (!runtimeConfig) runtimeConfigurationUnavailable();
        const context = resolveKnowledgeContext(requestKnowledgeBaseId(url));
        return json(res, 200, await providerConfigurationResponse(runtimeConfig, context.index));
      }
      if (pathname === '/api/admin/provider-config/validate' && req.method === 'POST') {
        requireAdministrator(user);
        if (!runtimeConfig || !llmRouter) runtimeConfigurationUnavailable();
        const body = await readJson(req, 64 * 1024);
        reauthenticateAdministrator(sessions, user, body, req, config);
        const {
          adminPassword: _password,
          validateConnectionId: rawValidateConnectionId,
          validateProviderIndex: rawValidateProviderIndex,
          validationStageId: rawValidationStageId,
          ...submittedInput
        } = body;
        const validationStageId = String(rawValidationStageId || '').trim();
        const validateConnectionId = rawValidateConnectionId === undefined
          ? ''
          : String(rawValidateConnectionId || '').trim();
        const hasProviderIndex = rawValidateProviderIndex !== undefined;
        const validateProviderIndex = hasProviderIndex ? Number(rawValidateProviderIndex) : -1;
        if (validateConnectionId && hasProviderIndex) {
          throw httpError(400, 'Only one provider validation target may be supplied.',
            'INVALID_PROVIDER_VALIDATION_TARGET');
        }
        if (validateConnectionId && !/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/u.test(validateConnectionId)) {
          throw httpError(400, 'The provider validation target is invalid.',
            'INVALID_PROVIDER_VALIDATION_TARGET');
        }
        if (hasProviderIndex && (!Number.isSafeInteger(validateProviderIndex) ||
          validateProviderIndex < 0 || validateProviderIndex >= 16)) {
          throw httpError(400, 'The provider validation target is invalid.',
            'INVALID_PROVIDER_VALIDATION_TARGET');
        }
        await runtimeConfig.refresh();
        const current = runtimeConfig.runtimeSnapshot();
        let candidate;
        let staged = null;
        let input = submittedInput;
        if (validationStageId) {
          const allowed = new Set(['schemaVersion', 'expectedRevision']);
          if (Object.keys(submittedInput).some((name) => !allowed.has(name))) {
            throw httpError(400, 'A staged validation cannot include a replacement candidate.',
              'INVALID_PROVIDER_VALIDATION_STAGE');
          }
          if (submittedInput.schemaVersion !== SIMPLIFIED_PROVIDER_SCHEMA_VERSION) {
            throw httpError(409, 'The provider configuration client schema is unsupported.',
              'PROVIDER_CONFIG_CLIENT_UPGRADE_REQUIRED');
          }
          staged = providerValidationStages.resume({
            token: validationStageId,
            adminId: user.id,
            currentRevision: current.revision,
          });
          candidate = {
            patch: staged.candidate,
            candidateDigest: staged.candidateDigest,
            idAssignments: [],
          };
          input = {
            schemaVersion: submittedInput.schemaVersion,
            expectedRevision: submittedInput.expectedRevision,
          };
        } else {
          candidate = buildRegisteredProviderConfigPatch(submittedInput, current);
        }
        const preview = await runtimeConfig.previewUpdate(candidate.patch, {
          expectedRevision: input.expectedRevision,
        });
        let targetConnectionId = validateConnectionId;
        if (hasProviderIndex) {
          targetConnectionId = String(candidate.patch.connections?.[validateProviderIndex]?.id || '');
          if (!targetConnectionId) {
            throw httpError(400, 'The selected provider connection was not found.',
              'PROVIDER_VALIDATION_TARGET_NOT_FOUND');
          }
        }
        const validatedConnectionIds = new Set(staged?.connectionIds || []);
        const enabledModels = preview.models.filter((model) => model.enabled !== false);
        if (targetConnectionId && !preview.connections.some((entry) => entry.id === targetConnectionId)) {
          throw httpError(400, 'The selected provider connection was not found.',
            'PROVIDER_VALIDATION_TARGET_NOT_FOUND');
        }
        const targetModels = targetConnectionId
          ? enabledModels.filter((model) => model.connectionId === targetConnectionId)
          : [];
        if (targetConnectionId && !targetModels.length) {
          throw httpError(400, 'The selected provider has no enabled model.',
            'MODEL_VALIDATION_TARGET_EMPTY');
        }
        const requestedModels = targetConnectionId
          ? (validatedConnectionIds.has(targetConnectionId) ? [] : targetModels)
          : enabledModels.filter((model) => !validatedConnectionIds.has(model.connectionId));
        let validation;
        try {
          validation = requestedModels.length
            ? await llmRouter.validateAllEnabled(preview, {
                concurrency: 2,
                modelIds: requestedModels.map((model) => model.id),
              })
            : { ok: true, checked: 0, results: [] };
        } catch (error) {
          if (Array.isArray(error?.results)) {
            const failure = publicError(error, {
              fallbackCode: 'LLM_VALIDATION_FAILED',
              fallbackMessage: 'Model validation failed. Review the provider settings and try again.',
            });
            return json(res, 422, {
              ok: false,
              error: failure.code,
              message: failure.message,
              results: safeModelValidationResults(error.results),
            });
          }
          throw error;
        }
        // A card-level check never validates WebSearch and cannot itself
        // commit. It stages the exact secret-bearing candidate so a later
        // all-provider check can skip this connection without asking the
        // browser to retain or resend its key.
        if (targetConnectionId) {
          await runtimeConfig.previewUpdate(candidate.patch, {
            expectedRevision: input.expectedRevision,
          });
          const stage = validationStageId
            ? providerValidationStages.add({
                token: validationStageId,
                adminId: user.id,
                currentRevision: current.revision,
                connectionId: targetConnectionId,
              })
            : providerValidationStages.issue({
                adminId: user.id,
                baseRevision: input.expectedRevision,
                candidate: candidate.patch,
                candidateDigest: candidate.candidateDigest,
                connectionId: targetConnectionId,
              });
          return json(res, 200, {
            ok: true,
            scope: {
              kind: 'provider',
              connectionId: targetConnectionId,
              ...(hasProviderIndex ? { providerIndex: validateProviderIndex } : {}),
            },
            validationStageId: stage.token,
            expiresAt: stage.expiresAt,
            results: validation.results.length
              ? validation.results
              : targetModels.map((model) => ({
                  modelId: model.id,
                  ok: true,
                  code: '',
                  message: '',
                  cached: true,
                })),
            webSearch: { skipped: true },
            idAssignments: candidate.idAssignments,
          });
        }
        let webValidation;
        try {
          webValidation = await validateManagedWebCandidate(preview, {
            webSearch,
            responsesExtractor,
          });
        } catch (error) {
          const stage = error?.validationStage === 'extract' ? 'extract' : 'search';
          const code = stage === 'extract'
            ? 'WEB_EXTRACT_VALIDATION_FAILED'
            : 'WEB_SEARCH_VALIDATION_FAILED';
          const causeCode = safeWebValidationCause(error?.causeCode || error?.code, code);
          const provider = ['bailian-mcp', 'tavily-rest'].includes(preview?.webSearch?.provider)
            ? preview.webSearch.provider
            : 'unknown';
          return json(res, 422, {
            ok: false,
            error: code,
            message: stage === 'extract'
              ? `Web Search passed, but the selected extraction fallback failed validation (${causeCode}).`
              : `The selected Web Search provider failed validation (${causeCode}).`,
            results: validation.results,
            webSearch: {
              ok: false,
              provider,
              stage,
              code,
              causeCode,
              searchPassed: stage === 'extract',
            },
          });
        }
        // The connectivity probes may take long enough for another browser tab
        // to commit a newer configuration. Re-run the non-mutating CAS preview
        // before issuing a bearer receipt so a stale candidate can never be
        // committed after it was tested against an older base revision.
        await runtimeConfig.previewUpdate(candidate.patch, {
          expectedRevision: input.expectedRevision,
        });
        const resultByModelId = new Map(validation.results.map((entry) => [entry.modelId, entry]));
        for (const model of enabledModels) {
          if (validatedConnectionIds.has(model.connectionId) && !resultByModelId.has(model.id)) {
            resultByModelId.set(model.id, {
              modelId: model.id,
              ok: true,
              code: '',
              message: '',
              cached: true,
            });
          }
        }
        const combinedResults = enabledModels.map((model) => resultByModelId.get(model.id)).filter(Boolean);
        const receipt = providerValidationCredentials.issue({
          adminId: user.id,
          baseRevision: input.expectedRevision,
          candidate: candidate.patch,
          candidateDigest: candidate.candidateDigest,
        });
        if (validationStageId) providerValidationStages.revoke(validationStageId);
        return json(res, 200, {
          ok: true,
          validationId: receipt.token,
          expiresAt: receipt.expiresAt,
          results: combinedResults,
          webSearch: { ok: true, ...webValidation },
          idAssignments: candidate.idAssignments,
        });
      }
      if (pathname === '/api/admin/provider-config' && req.method === 'PUT') {
        requireAdministrator(user);
        if (!runtimeConfig) runtimeConfigurationUnavailable();
        const body = await readJson(req, 64 * 1024);
        const context = resolveKnowledgeContext(requestKnowledgeBaseId(url, body));
        reauthenticateAdministrator(sessions, user, body, req, config);
        const allowed = new Set([
          'schemaVersion', 'expectedRevision', 'validationId', 'branding', 'adminPassword',
          'knowledgeBaseId',
        ]);
        if (Object.keys(body).some((name) => !allowed.has(name))) {
          throw httpError(400, 'Provider configuration contains an unsupported field.',
            'INVALID_PROVIDER_CONFIG');
        }
        if (body.schemaVersion !== SIMPLIFIED_PROVIDER_SCHEMA_VERSION) {
          throw httpError(409, 'The provider configuration client schema is unsupported.',
            'PROVIDER_CONFIG_CLIENT_UPGRADE_REQUIRED');
        }
        const expectedRevision = String(body.expectedRevision || '').trim();
        let patch;
        if (body.validationId) {
          await runtimeConfig.refresh();
          patch = providerValidationCredentials.claim({
            token: body.validationId,
            adminId: user.id,
            currentRevision: runtimeConfig.runtimeSnapshot().revision,
          });
        } else {
          patch = { schemaVersion: 2, expectedRevision };
        }
        if (body.branding !== undefined) patch.branding = body.branding;
        if (!body.validationId && body.branding === undefined) {
          throw httpError(400, 'Validate provider changes before saving.',
            'PROVIDER_VALIDATION_REQUIRED');
        }
        await runtimeConfig.update(patch, { expectedRevision });
        return json(res, 200, await providerConfigurationResponse(runtimeConfig, context.index));
      }

      if (pathname === '/api/admin/runtime-config' && req.method === 'GET') {
        requireAdministrator(user);
        if (!runtimeConfig) runtimeConfigurationUnavailable();
        const context = resolveKnowledgeContext(requestKnowledgeBaseId(url));
        return json(res, 200, await runtimeConfigurationResponse(runtimeConfig, context.index));
      }
      if (pathname === '/api/admin/runtime-config' && req.method === 'PUT') {
        requireAdministrator(user);
        if (!runtimeConfig) runtimeConfigurationUnavailable();
        const body = await readJson(req, 64 * 1024);
        const context = resolveKnowledgeContext(requestKnowledgeBaseId(url, body));
        reauthenticateAdministrator(sessions, user, body, req, config);
        const { adminPassword: _password, knowledgeBaseId: _knowledgeBaseId, ...patch } = body;
        if (Object.hasOwn(patch, 'embedding') && context.index.status?.().pending) {
          throw httpError(
            409,
            'Embedding configuration cannot change while an index rebuild is running.',
            'INDEX_REBUILD_IN_PROGRESS',
          );
        }
        await runtimeConfig.update(patch, {
          expectedRevision: patch.expectedRevision,
          beforeCommit: (candidate) => validateManagedRuntimeCandidate(candidate, {
            llmRouter,
            webSearch,
            responsesExtractor,
          }),
        });
        return json(res, 200, await runtimeConfigurationResponse(runtimeConfig, context.index));
      }
      if (pathname === '/api/admin/embedding-rebuild' && req.method === 'POST') {
        requireAdministrator(user);
        if (!runtimeConfig) runtimeConfigurationUnavailable();
        const body = await readJson(req, 64 * 1024);
        const context = resolveKnowledgeContext(requestKnowledgeBaseId(url, body));
        const selectedIndex = context.index;
        const selectedEmbeddingRuntime = context.embeddingRuntime;
        if (!selectedEmbeddingRuntime) runtimeConfigurationUnavailable();
        reauthenticateAdministrator(sessions, user, body, req, config);
        if (body.action === 'cancel') {
          const allowed = new Set(['action', 'adminPassword', 'rebuildId', 'knowledgeBaseId']);
          if (Object.keys(body).some((name) => !allowed.has(name))) {
            throw httpError(
              400,
              'Embedding cancellation contains an unsupported option.',
              'UNSUPPORTED_REBUILD_OPTION',
            );
          }
          const rebuildId = requireEmbeddingRebuildId(body.rebuildId);
          const runtimeStatus = selectedEmbeddingRuntime.publicStatus?.() || selectedIndex.status?.() || {};
          const pending = runtimeStatus.pending;
          if (!pending || pending.id !== rebuildId) {
            throw httpError(
              404,
              'Embedding rebuild was not found.',
              'INDEX_REBUILD_NOT_FOUND',
            );
          }
          if (['commit_barrier', 'switching'].includes(String(pending.phase || ''))) {
            throw httpError(
              409,
              'Embedding rebuild can no longer be cancelled safely.',
              'INDEX_REBUILD_NOT_CANCELLABLE',
            );
          }
          if (selectedEmbeddingRuntime.cancel(rebuildId) !== true) {
            throw httpError(
              409,
              'Embedding rebuild can no longer be cancelled safely.',
              'INDEX_REBUILD_NOT_CANCELLABLE',
            );
          }
          return json(res, 202, {
            ok: true,
            cancellation: { id: rebuildId, status: 'cancelling' },
            ...(await runtimeConfigurationResponse(runtimeConfig, selectedIndex)),
          });
        }
        if (body.action !== 'validate-and-build') {
          throw httpError(400, 'Embedding rebuild action is invalid.', 'INVALID_REBUILD_ACTION');
        }
        if (selectedIndex.status?.().pending) {
          throw httpError(
            409,
            'Another embedding index rebuild is already running.',
            'INDEX_REBUILD_IN_PROGRESS',
          );
        }
        const expectedRevision = String(body.expectedRevision || '');
        const shouldDetectDimensions = Boolean(body.embedding) &&
          body.embedding?.provider !== 'disabled' &&
          !Object.hasOwn(body.embedding || {}, 'dimensions');
        const updated = await runtimeConfig.update({
          expectedRevision,
          embedding: body.embedding,
        }, {
          expectedRevision,
          beforeCommit: shouldDetectDimensions
            ? async (candidate) => ({
                embeddingDimensions: await selectedEmbeddingRuntime.detectDimensions(candidate.embedding),
              })
            : undefined,
        });
        let rebuild;
        try {
          rebuild = await selectedEmbeddingRuntime.startRebuild(updated.revision);
        } catch (error) {
          // The desired private configuration is durable, but the active
          // index remains untouched. Tell the client to reload that state.
          error.configurationSaved = true;
          throw error;
        }
        const response = await runtimeConfigurationResponse(runtimeConfig, selectedIndex);
        return json(res, 202, { ...response, rebuild });
      }

      if (pathname === '/api/knowledge/bases' && req.method === 'GET') {
        return json(res, 200, publicKnowledgeBases());
      }

      if (pathname.startsWith('/api/knowledge/') && !initialization.ready) {
        if (initialization.error) {
          throw httpError(503, 'Knowledge service initialization failed. Check server logs.', 'INITIALIZATION_FAILED');
        }
        throw httpError(503, 'Knowledge service is still initializing.', 'INITIALIZATION_PENDING');
      }

      if (pathname === '/api/knowledge/status' && req.method === 'GET') {
        const context = resolveKnowledgeContext(requestKnowledgeBaseId(url));
        return json(res, 200, {
          ...withContextIdentity(await context.manager.publicStatus(userId), context),
          knowledgeBases: publicKnowledgeBases().knowledgeBases,
        });
      }
      if (pathname === '/api/knowledge/writing-templates' && req.method === 'GET') {
        const context = resolveKnowledgeContext(requestKnowledgeBaseId(url));
        const options = await context.store.writingOptions(url.searchParams.get('kind'), url.searchParams.get('date'));
        return json(res, 200, withContextIdentity(options, context));
      }
      if (pathname === '/api/knowledge/writing-drafts' && req.method === 'POST') {
        const body = await readJson(req, config.limits.jsonBodyBytes);
        const context = resolveKnowledgeContext(requestKnowledgeBaseId(url, body));
        const draft = await context.manager.createWritingDraft(userId, body);
        return json(res, 201, withContextIdentity(draft, context));
      }
      if (pathname === '/api/knowledge/image-text' && ['GET', 'POST'].includes(req.method)) {
        const context = resolveKnowledgeContext(requestKnowledgeBaseId(url));
        const index = context.store.imageText;
        if (!index) throw httpError(503, '当前知识库暂不支持图片文字搜索。', 'OCR_UNAVAILABLE');
        if (req.method === 'POST') {
          requireAdministrator(user);
          const body = await readJson(req, 2048);
          if (body.action === 'refresh') void index.refresh();
          else if (body.action === 'enable' || body.action === 'disable') await index.setEnabled(body.action === 'enable');
          else throw httpError(400, '请选择有效的图片索引操作。', 'OCR_ACTION');
        }
        // A freshly opened workspace may still be waiting for its startup timer.
        // Start the same scan now so a visible status panel keeps polling.
        const progress = index.status();
        if (progress.enabled && !progress.running && !progress.scannedAt) void index.refresh();
        return json(res, 200, withContextIdentity(index.status(), context));
      }
      if (pathname === '/api/knowledge/image-source' && req.method === 'GET') {
        const context = resolveKnowledgeContext(requestKnowledgeBaseId(url));
        const info = await context.store.imageText?.source({
          note: url.searchParams.get('note') || '', line: Number(url.searchParams.get('line')),
          image: url.searchParams.get('image') || '', hash: url.searchParams.get('hash') || '',
        });
        if (!info) throw httpError(409, '图片或原笔记已变动，请重新搜索后核对。', 'OCR_SOURCE_CHANGED');
        res.writeHead(200, { ...securityHeaders(), 'Cache-Control': 'no-store', 'Content-Type': info.type,
          'X-Content-Type-Options': 'nosniff', 'Content-Length': info.bytes.length });
        return res.end(info.bytes);
      }
      if (pathname === '/api/knowledge/search' && req.method === 'GET') {
        const context = resolveKnowledgeContext(requestKnowledgeBaseId(url));
        const mode = url.searchParams.get('mode') || 'keyword';
        if (mode === 'image-clues') {
          const query = (url.searchParams.get('q') || '').trim();
          if (!query || query.length > 200) throw httpError(400, '请输入 200 字以内的图片线索。', 'INVALID_SEARCH_QUERY');
          const index = context.store.imageText;
          if (!index?.enabled) throw httpError(409, '请先开启图片文字搜索。', 'OCR_DISABLED');
          // This route bypasses ordinary text search and its file change checks.
          const recheck = !context.store.index?.watching && url.searchParams.get('afterIndex') !== '1';
          const results = await index.clues(query, { recheck });
          return json(res, 200, { route: mode, query, results, ...contextIdentity(context),
            imagesPending: Boolean(index.status().running),
            diagnostics: { embeddingUsed: false, rerankerUsed: false } });
        }
        if (!['keyword', 'semantic', 'hybrid'].includes(mode)) {
          throw httpError(400, 'Search mode is invalid.', 'INVALID_SEARCH_MODE');
        }
        const query = url.searchParams.get('q') || '';
        const searchOptions = { limit: url.searchParams.get('limit') || 30, taskMode: 'normal' };
        const result = mode === 'keyword'
          ? { route: 'keyword', query: query.trim(),
              results: await context.store.keywordSearch(query, searchOptions),
              ...(context.store.imageText?.status().running ? { imagesPending: true } : {}),
              diagnostics: { liveScan: true, embeddingUsed: false, rerankerUsed: false } }
          : mode === 'semantic'
            ? await context.store.semanticSearch(query, searchOptions)
            : await context.store.hybridSearch(query, searchOptions);
        return json(res, 200, {
          ...result,
          ...contextIdentity(context),
          results: result.results.map(({ content, vector, tokens, ...item }) => item),
        });
      }
      if (pathname === '/api/knowledge/resolve' && req.method === 'GET') {
        const context = resolveKnowledgeContext(requestKnowledgeBaseId(url));
        const result = await context.store.resolveSource(url.searchParams.get('path') || '');
        return json(res, result.candidates ? 409 : 200, {
          ...result,
          ...(result.candidates ? { error: 'SOURCE_AMBIGUOUS', message: '找到多个同名来源，请选择完整路径。' } : {}),
          ...contextIdentity(context),
        });
      }

      if (pathname === '/api/knowledge/file' && ['GET', 'HEAD'].includes(req.method)) {
        const context = resolveKnowledgeContext(requestKnowledgeBaseId(url));
        const file = await context.store.existingFile(url.searchParams.get('path') || '');
        const headers = {
          ...securityHeaders(),
          'Content-Type': file.mime || mimeTypeFor(file.relative),
          'Content-Length': file.stat.size,
          'Cache-Control': 'no-store',
          'Content-Disposition': file.mime === 'application/octet-stream' ? 'attachment' : 'inline',
        };
        if (req.method === 'HEAD') {
          res.writeHead(200, headers);
          return res.end();
        }
        return streamFileResponse(res, file.target, headers, createReadStream);
      }
      if (pathname === '/api/knowledge/conversations' && req.method === 'GET') {
        const context = resolveKnowledgeContext(requestKnowledgeBaseId(url));
        return json(res, 200, {
          ...contextIdentity(context),
          conversations: context.manager.listConversations(userId).map((item) => (
            withContextIdentity(item, context)
          )),
        });
      }
      if (pathname === '/api/knowledge/conversations' && req.method === 'DELETE') {
        const context = resolveKnowledgeContext(requestKnowledgeBaseId(url));
        return json(res, 200, withContextIdentity(
          await context.manager.clearConversations(userId, url.searchParams.get('kind')),
          context,
        ));
      }
      const conversationMatch = /^\/api\/knowledge\/conversations\/([^/]+)$/.exec(pathname);
      if (conversationMatch && req.method === 'GET') {
        const context = resolveKnowledgeContext(requestKnowledgeBaseId(url));
        return json(res, 200, withContextIdentity(
          context.manager.getConversation(userId, decodeURIComponent(conversationMatch[1])),
          context,
        ));
      }
      if (conversationMatch && req.method === 'DELETE') {
        const context = resolveKnowledgeContext(requestKnowledgeBaseId(url));
        return json(res, 200, withContextIdentity(
          await context.manager.deleteConversation(userId, decodeURIComponent(conversationMatch[1])),
          context,
        ));
      }
      const inventoryMatch=/^\/api\/knowledge\/inventories\/([^/]+)(?:\/(cancel))?$/.exec(pathname);
      if(inventoryMatch) {
        const context=resolveKnowledgeContext(requestKnowledgeBaseId(url));
        const [,id,action]=inventoryMatch, conversationId=url.searchParams.get('conversationId');
        if(!action && req.method==='GET') return json(res,200,withContextIdentity(await context.manager.getInventory(userId,id,conversationId,url.searchParams.get('cursor') || ''),context));
        if(action==='cancel' && req.method==='POST') return json(res,200,withContextIdentity(await context.manager.cancelInventory(userId,id,conversationId),context));
      }
      if (['/api/knowledge/tasks','/api/knowledge/inventories'].includes(pathname) && req.method === 'POST') {
        const body = await readJson(req, config.limits.jsonBodyBytes);
        const requestedKnowledgeBaseId = requestKnowledgeBaseId(url, body);
        const { knowledgeBaseId: _knowledgeBaseId, ...taskBody } = body;
        // An explicit file-list action must never fall through to a paid model,
        // even if another tab has just configured one.
        if (taskBody.requireInventory === true && !isInventoryRequest(taskBody)) {
          throw inventoryError('请只描述清单范围，例如「列出上周修改的笔记」。按内容查找请用「搜原文」。');
        }
        if(pathname.endsWith('/inventories')) {
          for(const key of ['root','path','cwd']) if(Object.hasOwn(body,key)) throw httpError(400,'根目录由服务器决定。');
          Object.assign(taskBody,{kind:'qa',prompt:body.prompt || '文件清单',inventory:{scope:body.scope,start:body.start,end:body.end,timeZone:body.timeZone,allTime:body.allTime}});
        }
        let context;
        let result;
        if (knowledgeBaseHub) {
          ({ context, result } = await knowledgeBaseHub.createTask(
            requestedKnowledgeBaseId,
            userId,
            taskBody,
          ));
        } else {
          context = resolveKnowledgeContext(requestedKnowledgeBaseId);
          result = await context.manager.createTask(userId, taskBody);
        }
        return json(res, 201, withContextIdentity(result, context));
      }
      const taskMatch = /^\/api\/knowledge\/tasks\/([^/]+)(?:\/(events|cancel))?$/.exec(pathname);
      if (taskMatch) {
        const [, taskId, action] = taskMatch;
        const context = resolveKnowledgeContext(requestKnowledgeBaseId(url));
        if (!action && req.method === 'GET') {
          return json(res, 200, withContextIdentity(
            context.manager.publicTask(context.manager.getTask(userId, taskId)),
            context,
          ));
        }
        if (action === 'events' && req.method === 'GET') {
          return context.manager.subscribe(userId, taskId, req, res);
        }
        if (action === 'cancel' && req.method === 'POST') {
          return json(res, 200, withContextIdentity(context.manager.cancel(userId, taskId), context));
        }
      }
      if (pathname.startsWith('/api/knowledge/schedule/')) {
        const context = resolveKnowledgeContext(requestKnowledgeBaseId(url));
        const schedule = scheduleFor(context);
        await schedule.ready;
        const route = pathname.slice('/api/knowledge/schedule/'.length);
        if (route === 'state' && req.method === 'GET') return json(res, 200, await schedule.get(userId));
        if (route === 'events' && req.method === 'POST') return json(res, 200, await schedule.mutate(userId, 'save', await readJson(req)));
        const retry = /^operations\/([a-f0-9-]{36})\/retry$/.exec(route);
        if (retry && req.method === 'POST') return json(res, 200, await schedule.retry(userId, retry[1]));
        throw httpError(404, '日程操作不存在。', 'PLAN_ROUTE_NOT_FOUND');
      }
      const draftImage = /^\/api\/knowledge\/drafts\/([a-f0-9-]{36})\/images\/(0|[1-9]\d{0,2})$/i.exec(pathname);
      if (draftImage && ['GET', 'HEAD'].includes(req.method)) {
        const context = resolveKnowledgeContext(requestKnowledgeBaseId(url));
        const { type, bytes } = await context.store.readDraftImage(userId, draftImage[1], Number(draftImage[2]));
        res.writeHead(200, {
          ...securityHeaders(), 'Content-Type': type, 'Content-Length': bytes.length,
          'Cache-Control': 'private, no-store', 'Cross-Origin-Resource-Policy': 'same-origin',
        });
        return res.end(req.method === 'HEAD' ? undefined : bytes);
      }
      const draftMatch = /^\/api\/knowledge\/drafts\/([^/]+)(?:\/(save|schedule-preview|refresh-diary))?$/.exec(pathname);
      if (draftMatch) {
        const [, draftId, action] = draftMatch;
        let body = null;
        if (action && req.method === 'POST') body = await readJson(req, MAX_SAFE_DRAFT_BODY);
        const context = resolveKnowledgeContext(requestKnowledgeBaseId(url, body));
        if (!action && req.method === 'GET') {
          return json(res, 200, withContextIdentity(await context.store.getDraft(userId, draftId), context));
        }
        if (!action && req.method === 'DELETE') {
          return json(res, 200, withContextIdentity(await context.store.deleteDraft(userId, draftId), context));
        }
        if (action === 'refresh-diary' && req.method === 'POST') {
          return json(res, 200, withContextIdentity(await context.store.refreshDiaryDraft(userId, draftId), context));
        }
        if (action === 'schedule-preview' && req.method === 'POST') {
          return json(res, 200, await scheduleFor(context).preview(userId, draftId, body));
        }
        if (action === 'save' && req.method === 'POST') {
          const { knowledgeBaseId: _knowledgeBaseId, ...draftChanges } = body;
          return json(res, 200, withContextIdentity(
            await (draftChanges.previewId || draftChanges.operationId ? scheduleFor(context) : context.store).saveDraft(userId, draftId, draftChanges),
            context,
          ));
        }
      }
      if (pathname === '/api/knowledge/video-uploads' && req.method === 'POST') {
        const context = resolveKnowledgeContext(requestKnowledgeBaseId(url));
        return json(res, 201, withContextIdentity(await context.manager.uploadVideo(userId, req, {
          name: url.searchParams.get('name') || '',
          type: url.searchParams.get('type') || req.headers['content-type'] || '',
        }), context));
      }
      const videoUploadMatch = /^\/api\/knowledge\/video-uploads\/([^/]+)$/.exec(pathname);
      if (videoUploadMatch && req.method === 'DELETE') {
        const context = resolveKnowledgeContext(requestKnowledgeBaseId(url));
        return json(res, 200, withContextIdentity(
          await context.manager.deleteVideoUpload(userId, videoUploadMatch[1]), context));
      }
      if (pathname === '/api/knowledge/transcribe' && req.method === 'POST') {
        const body = await readJson(req, config.limits.jsonBodyBytes);
        const context = resolveKnowledgeContext(requestKnowledgeBaseId(url, body));
        return json(res, 200, withContextIdentity(await context.manager.transcribeAudio(userId, body), context));
      }
      if (pathname.startsWith('/api/')) throw httpError(404, 'API route not found.', 'NOT_FOUND');
      if (!['GET', 'HEAD'].includes(req.method)) throw httpError(405, 'Method not allowed.', 'METHOD_NOT_ALLOWED');
      return await serveStatic(req, res, config.publicDir, pathname, createReadStream);
    } catch (error) {
      if (res.headersSent) {
        res.end();
        return;
      }
      const candidateStatus = Number(error?.status);
      const status = Number.isSafeInteger(candidateStatus) && candidateStatus >= 400 && candidateStatus <= 599
        ? candidateStatus
        : 500;
      const failure = publicError(error, {
        fallbackCode: 'SERVER_ERROR',
        fallbackMessage: 'The server could not complete this request.',
      });
      if (status >= 500) console.error('[second-mind]', failure.code);
      return json(res, status, {
        error: failure.code,
        message: failure.message,
        ...(error.configurationSaved === true ? { configurationSaved: true } : {}),
      });
    } finally {
      if (trackedDesktopOperation) desktopActivity.active -= 1;
    }
  });
  server.once('close', deviceLink.close);
  server.requestTimeout = 180_000;
  server.headersTimeout = 65_000;
  server.keepAliveTimeout = 5_000;
  return {
    server,
    deviceLink,
    desktopActivity,
    config,
    manager,
    index,
    store,
    conversations,
    webReader,
    responsesExtractor,
    runtimeConfig,
    embeddingRuntime,
    providerValidationCredentials,
    providerValidationStages,
    knowledgeBaseRegistry,
    knowledgeBaseHub,
    ready,
    initialization,
  };
}

const MAX_SAFE_DRAFT_BODY = 600 * 1024;

export async function startServer(options = {}) {
  const config = validateRuntimeConfig(options.config || createConfig());
  // Bind health endpoints before a large initial index finishes. Every other
  // route remains unavailable until the complete authenticated app is ready.
  const initializing = (req, res) => {
    const live = req.method === 'GET' && req.url?.split('?')[0] === '/health/live';
    securityHeaders(res);
    return json(res, live ? 200 : 503, live ? { ok: true, status: 'starting' }
      : { error: 'INITIALIZING', message: 'Second Mind is initializing.' });
  };
  const server = http.createServer(initializing);
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(config.port, config.host, resolve);
  });
  let app;
  try {
    app = await createApp(config, options.dependencies);
    server.removeListener('request', initializing);
    for (const listener of app.server.listeners('request')) server.on('request', listener);
    server.once('close', app.deviceLink.close);
  } catch (error) {
    await new Promise((resolve) => server.close(resolve));
    throw error;
  }
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : config.port;
  console.log(`${config.appName} listening on http://${config.host}:${port}`);
  console.log(`Vault: ${config.vaultLabel} (${config.sync.displayName})`);
  return { ...app, server, host: config.host, port };
}

const launchedDirectly = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (launchedDirectly) {
  import('./bootstrap.mjs').then(({ startApplication }) => startApplication()).then((app) => {
    const close = async () => {
      app.deviceLink?.close();
      if (app.knowledgeBaseHub) await app.knowledgeBaseHub.close();
      else await app.manager.close();
      await new Promise((resolve) => app.server.close(resolve));
    };
    process.once('SIGINT', () => close().finally(() => process.exit(0)));
    process.once('SIGTERM', () => close().finally(() => process.exit(0)));
  }).catch((error) => {
    const failure = publicError(error, {
      fallbackCode: 'STARTUP_FAILED',
      fallbackMessage: 'Second Mind could not start. Check the configuration and filesystem permissions.',
    });
    console.error('[second-mind]', failure.code, failure.message);
    process.exitCode = 1;
  });
}

export const serverInternals = {
  readJson,
  serveStatic,
  streamFileResponse,
  securityHeaders,
  assertStateOutsideVault,
  requireEmbeddingRebuildId,
  safeModelValidationResults,
};
