// Optional, one-to-one access to a single open knowledge base. The desktop
// backend and its credential always stay on loopback. No discovery broadcast.
import http from 'node:http';
import os from 'node:os';
import { isIPv4 } from 'node:net';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { randomBytes, randomInt, randomUUID, timingSafeEqual } from 'node:crypto';
import nacl from 'tweetnacl';
import qrCode from 'qrcode-generator';
import { createGuest, guestModels } from './device-guest.mjs';

const minute = 60_000;
const assets = new Map([
  ['/link/', ['text/html; charset=utf-8', 'paired.html']],
  ['/link/app.css', ['text/css; charset=utf-8', 'paired.css']],
  ['/link/app.js', ['text/javascript; charset=utf-8', 'paired.js']],
  ['/link/mark.svg', ['image/svg+xml', 'workspace-mark.svg']],
  ['/link/nacl.js', ['text/javascript; charset=utf-8', null]],
]);
const cache = new Map();
function asset(name) {
  const path = name ? new URL('../public/' + name, import.meta.url)
    : createRequire(import.meta.url).resolve('tweetnacl/nacl-fast.min.js');
  if (!cache.has(name)) {
    // Keep the same small asset allowlist as older paired desktop clients.
    const bytes = readFileSync(path);
    cache.set(name, name === 'paired.js'
      ? Buffer.concat([readFileSync(new URL('../public/paired-workspace.js', import.meta.url)), Buffer.from('\n'), bytes])
      : bytes);
  }
  return cache.get(name);
}
function networkOf(ip = '') {
  ip = ip.replace(/^::ffff:/, '');
  if (!isIPv4(ip)) return '';
  const [a, b] = ip.split('.').map(Number);
  if (a === 127) return 'local';
  if (a === 100 && b >= 64 && b <= 127) return 'private';
  if (a === 10 || (a === 172 && b >= 16 && b < 32) || (a === 192 && b === 168)) return 'lan';
  return '';
}

export function deviceAddresses({ origin, desktop, interfaces = os.networkInterfaces(),
  container = existsSync('/.dockerenv') || existsSync('/run/.containerenv') }) {
  const options = [];
  if (!desktop && origin) {
    // Use only the browser's actual existing endpoint. Never trust forwarded
    // addresses or try publishing new Docker ports on the user's behalf.
    const url = new URL(origin);
    const network = networkOf(url.hostname);
    if (url.hostname !== 'localhost' && network !== 'local' &&
        ((url.protocol === 'https:' && url.hostname !== '0.0.0.0') ||
        (url.protocol === 'http:' && ['lan', 'private'].includes(network)))) {
      options.push({ id: 'same', name: '当前服务', address: url.host, secure: url.protocol === 'https:', network });
    }
  }
  if (desktop || (!container && !options.length && (!origin ||
      ['127.0.0.1', '[::1]', 'localhost'].includes(new URL(origin).hostname)))) {
    for (const [name, addresses] of Object.entries(interfaces)) {
      if (/^(?:docker|br-|veth|virbr|vmnet|vboxnet|vEthernet|podman|ztbridge)/i.test(name)) continue;
      for (const { address, internal } of addresses || []) {
        const network = networkOf(address);
        if (!internal && ['lan', 'private'].includes(network) && !options.some(item => item.address === address)) {
          options.push({ id: address, address, network,
            name: /tailscale/i.test(name) ? 'Tailscale' : network === 'private' ? '专用网络' : '局域网' });
        }
      }
    }
    options.sort((a, b) => Number(b.id === 'same') - Number(a.id === 'same') ||
      Number(b.network === 'lan') - Number(a.network === 'lan'));
    options.push({ id: '127.0.0.1', address: '127.0.0.1', network: 'local', name: '仅本机体验' });
  }
  return options;
}

function listen(server, host, port) {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen({ host, port, exclusive: true }, () => {
      server.off('error', reject);
      resolve(server.address().port);
    });
  });
}

function reply(res, status, data = {}, mime = 'application/json; charset=utf-8') {
  if (res.destroyed || res.writableEnded) return;
  res.writeHead(status, {
    'Content-Type': mime, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY',
    'Cross-Origin-Resource-Policy': 'same-origin', 'Cross-Origin-Opener-Policy': 'same-origin',
    'Permissions-Policy': mime.startsWith('text/html') ? 'camera=(), microphone=(self), geolocation=()'
      : 'camera=(), microphone=(), geolocation=()',
    'Content-Security-Policy': "default-src 'none'; connect-src 'self'; script-src 'self'; img-src 'self' data:; media-src blob:; style-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
  });
  res.end(Buffer.isBuffer(data) ? data : JSON.stringify(data));
}

async function readEnvelope(req, maxBytes) {
  const parts = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > maxBytes) throw new Error('LIMIT');
    parts.push(chunk);
  }
  return JSON.parse(Buffer.concat(parts).toString('utf8'));
}

const encode = bytes => Buffer.from(bytes).toString('base64url');
function decode(value, length) {
  if (typeof value !== 'string' || !/^[\w-]+$/.test(value)) throw new Error('INVALID');
  const bytes = Buffer.from(value, 'base64url');
  if ((length && bytes.length !== length) || encode(bytes) !== value) throw new Error('INVALID');
  return bytes;
}
function matches(input, expected) {
  if (!expected || typeof input !== 'string') return false;
  const bytes = Buffer.from(input);
  return bytes.length === Buffer.byteLength(expected) && timingSafeEqual(bytes, Buffer.from(expected));
}
function invitation(url, publicKey, token) {
  const qr = qrCode(0, 'M');
  qr.addData(url + '#' + encode(publicKey) + '.' + token);
  qr.make();
  return qr.createDataURL(6, 24);
}
function comparison(host, peer) {
  const digest = nacl.hash(Buffer.concat([host, peer]));
  return String(Buffer.from(digest).readUInt32BE(0) % 1_000_000).padStart(6, '0');
}

// TweetNaCl box uses a fresh, random nonce for every message in either
// direction. Sequence numbers and direction are authenticated inside the box.
// Plain HTTP still requires a trusted network to load the browser client.
function unpack(session, envelope) {
  const peer = decode(envelope.key, nacl.box.publicKeyLength);
  if (session.peer && !nacl.verify(peer, session.peer)) throw new Error('OTHER_DEVICE');
  if (!session.peer && !nacl.scalarMult(session.keys.secretKey, peer).some(Boolean)) throw new Error('INVALID');
  const plain = nacl.box.open(decode(envelope.box), decode(envelope.nonce, nacl.box.nonceLength),
    peer, session.keys.secretKey);
  if (!plain) throw new Error('INVALID');
  const message = JSON.parse(Buffer.from(plain).toString('utf8'));
  if (message?.dir !== 'request' || !Number.isSafeInteger(message.seq) || message.seq <= session.lastSeq) {
    throw new Error('INVALID');
  }
  return { peer, message };
}
function pack(session, peer, seq, result) {
  const nonce = nacl.randomBytes(nacl.box.nonceLength);
  const plain = Buffer.from(JSON.stringify({ ...result, dir: 'reply', seq }));
  return { nonce: encode(nonce), box: encode(nacl.box(plain, nonce, peer, session.keys.secretKey)) };
}

export function createDeviceLink({ desktop, resolve, createTask, error, now = Date.now, network = {} }) {
  let current;
  let timer;
  let closed = false;
  const fail = (status, message) => { throw error(status, message, 'DEVICE_LINK'); };

  function stop(s = current) {
    if (!s || s !== current) return;
    current = undefined;
    clearInterval(timer);
    s.keys.secretKey.fill(0);
    s.code = s.token = s.qr = '';
    s.guest?.close();
    if (s.listener) {
      s.listener.close();
      s.listener.closeAllConnections();
    }
  }
  function valid(s) {
    if (!s || current !== s) return false;
    // A deadline only belongs to an unapproved invitation. An active device
    // still needs a live, unchanged vault and an explicit grant on this host.
    if (s.phase === 'active' || now() < s.deadline) {
      try {
        const ctx = resolve(s.scope.id);
        if (ctx.knowledgeBaseId === s.scope.id && ctx.manager === s.scope.manager &&
          ctx.store === s.scope.store && ctx.knowledgeBaseRevision === s.scope.revision) return true;
      } catch { /* Disabled or replaced vaults revoke access immediately. */ }
    }
    stop(s);
    return false;
  }
  function summary(s, origin) {
    if (!valid(s)) return { phase: 'off', choices: deviceAddresses({ origin, desktop, ...network }) };
    const info = { phase: s.phase, id: s.id, name: s.context.name, knowledgeBaseId: s.context.knowledgeBaseId, url: s.url, choice: s.choice };
    if (s.phase === 'invite' || s.phase === 'pending') info.seconds = Math.max(0, Math.ceil((s.deadline - now()) / 1000));
    if (s.phase === 'invite') Object.assign(info, { code: s.code, qr: s.qr });
    if (s.phase === 'pending') Object.assign(info, { check: s.check, device: s.device, request: s.request });
    if (s.phase === 'active') Object.assign(info, { ai: s.ai, workspace: s.workspace, device: s.device, accessRevision: s.accessRevision, modelScope: s.modelScope });
    return info;
  }

  async function start(choice, origin, context) {
    const scope = Object.freeze({ id: context.knowledgeBaseId, revision: context.knowledgeBaseRevision,
      store: context.store, manager: context.manager });
    const s = { id: randomUUID(), phase: 'starting', choice, context, scope, keys: nacl.box.keyPair(),
      lastSeq: 0, failures: 0, budget: 0, parts: 0, window: now(), deadline: now() + 5 * minute };
    current = s;
    if (choice.id === 'same') {
      s.origin = origin;
      s.url = origin + '/link/';
    } else {
      s.listener = http.createServer({ requestTimeout: 12_000, headersTimeout: 10_000, maxHeaderSize: 8192 },
        (req, res) => serve(req, res, s));
      s.listener.maxConnections = 24;
      s.listener.keepAliveTimeout = 2000;
      s.listener.setTimeout(15_000, socket => socket.destroy());
      try {
        const port = await listen(s.listener, choice.id, 8790).catch(err => {
          if (err.code !== 'EADDRINUSE' || current !== s) throw err;
          return listen(s.listener, choice.id, 0);
        });
        if (current !== s) {
          s.listener.close();
          fail(409, '连接已结束。');
        }
        s.listener.on('error', () => stop(s));
        s.origin = `http://${choice.id}:${port}`;
        s.url = s.origin + '/';
      } catch {
        stop(s);
        fail(409, '这个网络暂时不可用，请检查连接或换一个地址。');
      }
    }
    s.token = randomBytes(24).toString('base64url');
    s.code = String(randomInt(1_000_000)).padStart(6, '0');
    s.qr = invitation(s.url, s.keys.publicKey, s.token);
    s.phase = 'invite';
    timer = setInterval(() => valid(s), 1000);
    timer.unref();
  }

  async function setAccess(s, body, knowledgeBaseId) {
    const ai = body.ai === true;
    const workspace = body.workspace === true || (body.workspace === undefined && s.workspace === true);
    if (workspace && !s.workspace && resolve(knowledgeBaseId).knowledgeBaseId !== s.scope.id) {
      fail(400, '请先回到共享的知识库再开启写作。');
    }
    // An edit-only change never silently switches the model grant.
    const selection = ai && s.ai ? s.selection : {
      model: body.model, modelCatalogRevision: body.modelCatalogRevision,
      effort: body.effort, modelScope: body.modelScope,
    };
    if (ai && !s.ai && (resolve(knowledgeBaseId).knowledgeBaseId !== s.scope.id ||
        typeof selection.model !== 'string' || !selection.model.trim())) {
      fail(400, '请先在共享的知识库中选择可用模型。');
    }
    let menu, status;
    if (s.phase === 'active' && (!workspace || s.workspace) && (!ai || s.ai)) {
      // Revocation must not depend on model availability or on the selected vault.
      menu = ai ? s.menu : undefined;
      status = workspace ? s.status : undefined;
    } else if (workspace || (ai && selection.modelScope !== undefined)) {
      if (ai && !['available', 'selected'].includes(selection.modelScope)) fail(400, '请选择要共享的模型范围。');
      const revision = s.accessRevision;
      status = await s.context.manager.publicStatus('paired:' + randomUUID());
      if (!valid(s) || s.accessRevision !== revision) fail(409, '授权状态已改变，请重新确认。');
      if (ai) menu = guestModels(status, selection);
      if (ai && !menu) fail(409, '模型列表已更新，请刷新主机页面后重新选择。');
    }
    // End the former AI conversation before changing permissions. This also
    // cancels an in-flight task, including one whose creation is still pending.
    s.guest?.close();
    s.ai = ai;
    s.workspace = workspace;
    s.menu = menu;
    s.status = workspace ? { speechTranscription: status?.speechTranscription, videoProcessing: status?.videoProcessing } : null;
    s.selection = ai ? selection : undefined;
    s.modelScope = s.selection?.modelScope;
    s.accessRevision = (s.accessRevision || 0) + 1;
    const revision = s.accessRevision;
    s.guest = createGuest({ context: s.context, createTask, ai, ...selection, menu, workspace, status,
      accessRevision: revision, now, valid: () => s.accessRevision === revision && valid(s) });
  }

  async function manage(body, knowledgeBaseId, origin) {
    if (closed) fail(503, '工作区正在关闭。');
    valid(current);
    const s = current;
    if (body.action === 'status') return summary(s, origin);
    if (body.action === 'start') {
      if (s) fail(409, '已有连接，请先结束当前共享。');
      const choice = deviceAddresses({ origin, desktop, ...network }).find(item => item.id === body.address);
      if (!choice) fail(400, '请选择本机可用的网络。');
      await start(choice, origin, resolve(knowledgeBaseId));
      return summary(current, origin);
    }
    if (!s || body.id !== s.id) fail(409, '邀请已经过期，请重新生成。');
    if (body.action === 'stop') {
      stop(s);
    } else if (s.phase === 'pending' && body.request === s.request &&
        ['approve', 'deny'].includes(body.action)) {
      if (body.action === 'deny') stop(s);
      else {
        await setAccess(s, body, knowledgeBaseId);
        s.phase = 'active';
        delete s.deadline;
      }
    } else if (body.action === 'access' && s.phase === 'active' && body.accessRevision === s.accessRevision &&
        typeof body.ai === 'boolean' && (body.ai !== s.ai ||
          (typeof body.workspace === 'boolean' && body.workspace !== s.workspace))) {
      await setAccess(s, body, knowledgeBaseId);
    } else fail(409, '请重新核对当前请求。');
    return summary(current, origin);
  }

  async function channel(s, req, res) {
    if (now() - s.window >= 10_000) { s.budget = 0; s.parts = 0; s.window = now(); }
    const large = req.headers['x-second-payload'];
    const max = large === 'part' ? 480_000 : large === 'save' ? 1_500_000 : large === 'write' ? 110_000 : 24_576;
    if (large && (!s.workspace || s.phase !== 'active' || max === 24_576)) return reply(res, 403);
    if (large === 'part' ? ++s.parts > 800 : ++s.budget > 60) return reply(res, 429);
    if (large && s.receiving) return reply(res, 429);
    if (large) s.receiving = true;
    let input;
    try { input = await readEnvelope(req, max); }
    finally { if (large) s.receiving = false; }
    if (!valid(s)) return reply(res, 410);
    const { message, peer } = unpack(s, input);
    if (large && !(large === 'write' ? ['upload', 'preview'].includes(message.op) : large === message.op)) {
      return reply(res, 403);
    }
    const send = result => {
      if (!valid(s)) return reply(res, 410);
      reply(res, 200, pack(s, peer, message.seq, result));
    };
    if (!s.peer) {
      if (message.op !== 'join' || s.phase !== 'invite') return reply(res, 403);
      if (!(matches(message.code, s.code) || matches(message.token, s.token))) {
        const remaining = 5 - ++s.failures;
        send({ error: 'CODE', remaining });
        if (!remaining) {
          s.code = s.token = '';
          res.once('finish', () => stop(s));
          res.once('close', () => stop(s));
        }
        return;
      }
      s.peer = peer;
      s.phase = 'pending';
      s.request = randomUUID();
      s.deadline = now() + 90_000;
      s.token = s.code = s.qr = '';
      s.check = comparison(s.keys.publicKey, peer);
      s.device = ['手机', '平板', '电脑'].includes(message.device) ? message.device : '浏览器';
    }
    s.lastSeq = message.seq;
    if (message.op === 'leave') {
      res.once('finish', () => stop(s));
      res.once('close', () => stop(s));
      send({ phase: 'off' });
      return;
    }
    if (s.phase === 'pending') return send({ phase: 'pending', check: s.check });
    if (s.phase !== 'active') return reply(res, 410);
    const guest = s.guest;
    const result = await guest.handle(message);
    send({ phase: 'active', name: s.context.name, ai: s.ai, workspace: s.workspace, accessRevision: s.accessRevision,
      ...(message.known !== s.accessRevision && s.workspace ? { media: s.guest.media } : {}),
      ...(message.known !== s.accessRevision && s.ai ? { options: s.guest.options() } : {}),
      ...(guest === s.guest ? result : { error: 'DENIED' }) });
  }

  async function serve(req, res, listener = null) {
    const s = current;
    try {
      if (!valid(s) || s.phase === 'starting' || (s.listener ? s !== listener : listener !== null)) {
        return reply(res, 410);
      }
      if (req.headers.host !== new URL(s.origin).host || (req.headers.origin && req.headers.origin !== s.origin)) {
        return reply(res, 403);
      }
      if (listener) {
        const from = networkOf(req.socket.remoteAddress);
        if (!from || (from !== s.choice.network && from !== 'local')) return reply(res, 403);
      }
      const path = req.url;
      if (req.method === 'GET') {
        const resource = assets.get(path === '/' && listener ? '/link/' : path);
        if (resource) return reply(res, 200, asset(resource[1]), resource[0]);
        if (path === '/link/info' && s.phase === 'invite') return reply(res, 200, { key: encode(s.keys.publicKey) });
      }
      if (req.method === 'POST' && path === '/link/channel') {
        if (req.headers.origin !== s.origin || req.headers['x-second-link'] !== '1' ||
            !/^application\/json(?:;|$)/i.test(req.headers['content-type'] || '')) return reply(res, 403);
        return await channel(s, req, res);
      }
      reply(res, 404);
    } catch { reply(res, 400); }
  }
  return { manage, serve, stop: () => stop(), close: () => { closed = true; stop(); } };
}
