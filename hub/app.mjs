// ---
// name: app.mjs
// description: Completion option for the hihi Hub: scoped Bearer keys (keys.json) and OpenAI-compatible /v1/ routes.
// version: 2.4.0
// updated: 2026.12.30
// ---
import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { AppError, completePi, isDirectLocalhost, jsonRes, loopback, readJsonBody, validName } from './sandbox.mjs';

const MAX_BODY_BYTES = 64 * 1024;
const MAX_MESSAGES = 32;
const MAX_MESSAGE_BYTES = 32 * 1024;
const MAX_ACTIVE_GLOBAL = 4;
const MAX_PER_MINUTE = 12;
const DEADLINE_MS = 120_000;
const KEEPALIVE_MS = 15_000;
const BEARER_RE = /^Bearer (hihi_v1_[A-Za-z0-9_-]{43})$/;
const QUICK_HOST_RE = /^https:\/\/[a-z0-9-]+\.trycloudflare\.com$/i;
const ALLOWED_ROLES = new Set(['system', 'user', 'assistant']);
const ALLOWED_FIELDS = new Set(['model', 'messages', 'stream', 'n']);

const digest = (token) => createHash('sha256').update(token).digest('hex');

export const appBearer = (req) => /^Bearer[ \t]+hihi_v1_/i.test(String(req.headers.authorization || ''));

function privateDir(stateDir) {
  const dir = path.join(stateDir, 'apps');
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const st = fs.lstatSync(dir);
  if (!st.isDirectory() || st.uid !== process.getuid() || (st.mode & 0o077)) {
    throw new Error('Unsafe App storage permissions');
  }
  return dir;
}

function privateFile(stateDir, create) {
  const dir = path.join(stateDir, 'apps');
  const file = path.join(dir, 'keys.json');
  if (!create && !fs.existsSync(file)) return null;
  privateDir(stateDir);
  const st = fs.lstatSync(file, { throwIfNoEntry: false });
  if (st && (!st.isFile() || st.uid !== process.getuid() || (st.mode & 0o077))) {
    throw new Error('Unsafe App storage permissions');
  }
  return file;
}

function writeJsonAtomic(file, value) {
  const tmp = `${file}.${process.pid}.${randomUUID().slice(0, 8)}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2) + '\n', { mode: 0o600 });
  fs.renameSync(tmp, file);
}

// Dev uses :memory: so no temporary keys or metadata ever hit disk.
export function openAppStore(stateDir, create = false) {
  const memory = stateDir === ':memory:';
  let memData = {};
  let cache = { file: '', mtimeMs: -1, size: -1, data: null };

  function readAll() {
    if (memory) return memData;
    const file = privateFile(stateDir, false);
    if (!file) {
      cache = { file: '', mtimeMs: -1, size: -1, data: null };
      return {};
    }
    try {
      const st = fs.statSync(file);
      if (cache.data && cache.file === file && cache.mtimeMs === st.mtimeMs && cache.size === st.size) {
        return cache.data;
      }
      const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
      const data = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
      cache = { file, mtimeMs: st.mtimeMs, size: st.size, data };
      return data;
    } catch {
      return {};
    }
  }

  function writeAll(data) {
    if (memory) {
      memData = data;
      return;
    }
    const file = privateFile(stateDir, true);
    writeJsonAtomic(file, data);
    cache = { file: '', mtimeMs: -1, size: -1, data: null };
  }

  if (!memory && create) privateDir(stateDir);

  return {
    pair(name, token, policy) {
      if (!validName(name)) return false;
      const data = readAll();
      if (Object.hasOwn(data, name)) return false;
      data[name] = {
        id: randomUUID(),
        digest: digest(token),
        capabilities: ['completion'],
        mode: 'https',
        ...policy,
      };
      writeAll(data);
      return true;
    },
    update(name, patch) {
      const data = readAll();
      if (!Object.hasOwn(data, name)) return false;
      data[name] = { ...data[name], ...patch };
      writeAll(data);
      return true;
    },
    get(name) {
      const data = readAll();
      if (!Object.hasOwn(data, name)) return null;
      const { digest: _d, ...rest } = data[name];
      return { name, ...rest };
    },
    findByFolder(folder) {
      if (!folder) return null;
      const data = readAll();
      for (const [name, row] of Object.entries(data)) {
        if (row.folder === folder) {
          const { digest: _d, ...rest } = row;
          return { name, ...rest };
        }
      }
      return null;
    },
    authenticate(token) {
      const target = Buffer.from(digest(token), 'hex');
      const data = readAll();
      for (const [name, row] of Object.entries(data)) {
        if (typeof row?.digest !== 'string' || row.digest.length !== 64) continue;
        const candidate = Buffer.from(row.digest, 'hex');
        if (candidate.length === target.length && timingSafeEqual(candidate, target)) {
          const { digest: _d, ...rest } = row;
          return { name, ...rest };
        }
      }
      return null;
    },
    list() {
      const data = readAll();
      return Object.keys(data)
        .sort()
        .map((name) => {
          const { digest: _d, target: _t, persona: _p, ...pub } = data[name];
          return { name, ...pub };
        });
    },
    revoke(name) {
      const data = readAll();
      if (name === '--all') {
        const count = Object.keys(data).length;
        if (count) writeAll({});
        return count;
      }
      if (!Object.hasOwn(data, name)) return 0;
      delete data[name];
      writeAll(data);
      return 1;
    },
    close() {},
  };
}

function apiError(res, status, code, message = code) {
  const type = status === 401 ? 'authentication_error' : status === 429 ? 'rate_limit_error' : status >= 500 ? 'server_error' : 'invalid_request_error';
  jsonRes(res, status, { error: { message, type, code } });
}

function sseWrite(res, data) {
  if (!res.destroyed && !res.writableEnded) res.write(`data: ${JSON.stringify(data)}\n\n`);
}

function parseCompletionRequest(body, device) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { status: 400, code: 'invalid_request', message: 'Expected a JSON object.' };
  }
  for (const key of Object.keys(body)) {
    if (!ALLOWED_FIELDS.has(key)) {
      return { status: 400, code: 'unsupported_parameter', message: `Unsupported parameter: ${key}` };
    }
  }
  if (body.n !== undefined && body.n !== 1) {
    return { status: 400, code: 'unsupported_parameter', message: 'Only n=1 is supported.' };
  }
  const stream = body.stream ?? false;
  if (typeof stream !== 'boolean') {
    return { status: 400, code: 'invalid_request', message: 'stream must be a boolean.' };
  }
  if (body.model !== undefined) {
    if (typeof body.model !== 'string' || (body.model !== device.model && body.model !== device.name && body.model !== 'default')) {
      return { status: 403, code: 'model_not_allowed', message: 'Requested model is not authorised for this key.' };
    }
  }
  if (!Array.isArray(body.messages) || body.messages.length === 0 || body.messages.length > MAX_MESSAGES) {
    return { status: 400, code: 'invalid_messages', message: `messages must contain 1-${MAX_MESSAGES} entries.` };
  }
  let totalBytes = 0;
  const messages = [];
  for (const item of body.messages) {
    if (!item || typeof item !== 'object' || !ALLOWED_ROLES.has(item.role) || typeof item.content !== 'string') {
      return { status: 400, code: 'invalid_messages', message: 'Each message requires role (system|user|assistant) and text content.' };
    }
    if (!item.content.trim() || item.content.includes('\0')) {
      return { status: 400, code: 'invalid_messages', message: 'Message content cannot be empty or contain null bytes.' };
    }
    totalBytes += Buffer.byteLength(item.content);
    if (totalBytes > MAX_MESSAGE_BYTES) {
      return { status: 400, code: 'invalid_messages', message: 'Total message size exceeds 32 KiB.' };
    }
    messages.push({ role: item.role, content: item.content });
  }
  return { messages, stream };
}

function activeHubQuickUrl(stateDir) {
  if (!stateDir || stateDir === ':memory:') return '';
  try {
    const raw = fs.readFileSync(path.join(stateDir, 'cf.url'), 'utf8').trim().replace(/\/+$/, '').toLowerCase();
    return QUICK_HOST_RE.test(raw) ? raw : '';
  } catch {
    return '';
  }
}

export function createCompletionHandler(stateDir, { tunnel = '', workspacePi = false } = {}) {
  let db = null;
  const active = new Map();
  const rates = new Map();
  const storage = () => (db ??= openAppStore(stateDir, false));

  function abortDevice(deviceId) {
    for (const entry of active.values()) {
      if (entry.deviceId === deviceId) entry.controller.abort(new Error('revoked'));
    }
  }

  function checkLimits(deviceId) {
    for (const entry of active.values()) {
      if (entry.deviceId === deviceId) return { status: 409, code: 'busy', message: 'Another request is already running for this key.' };
    }
    if (active.size >= MAX_ACTIVE_GLOBAL) return { status: 429, code: 'rate_limit', message: 'Hub completion limit reached. Retry shortly.' };
    const now = Date.now();
    for (const [k, timestamps] of rates) {
      const kept = timestamps.filter((t) => t > now - 60_000);
      if (kept.length) rates.set(k, kept);
      else rates.delete(k);
    }
    const list = rates.get(deviceId) || [];
    if (list.length >= MAX_PER_MINUTE) {
      return { status: 429, code: 'rate_limit', message: 'Rate limit exceeded (12 requests/minute).' };
    }
    list.push(now);
    rates.set(deviceId, list);
    return null;
  }

  async function handle(req, res, url) {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    const h = req.headers;
    const reqOrigin = `https://${String(h.host || '').toLowerCase()}`;
    const cfProxied = loopback(req) && Boolean(h['cf-ray']) && Boolean(h['cf-connecting-ip']) && h['x-forwarded-proto'] === 'https';
    const namedGlobal = Boolean(tunnel) && cfProxied && reqOrigin === tunnel.toLowerCase();
    const quick = cfProxied && QUICK_HOST_RE.test(reqOrigin);

    // Reject browser Origin headers so long-lived Bearer keys are never embedded in frontend code.
    if (h.origin !== undefined || !(cfProxied || isDirectLocalhost(req))) {
      return apiError(res, 403, 'secure_transport_required', 'Use direct localhost or an authorised HTTPS tunnel.');
    }
    const token = BEARER_RE.exec(String(h.authorization || ''))?.[1];
    const device = token && storage()?.authenticate(token);
    const deviceHost = device?.hostname ? `https://${String(device.hostname).replace(/^https?:\/\//i, '').replace(/\/+$/, '').toLowerCase()}` : '';
    const hubQuick = quick ? activeHubQuickUrl(stateDir) : '';
    const namedOk = Boolean(device?.tunnel) && !device?.quickTunnel && (namedGlobal || (cfProxied && Boolean(deviceHost) && reqOrigin === deviceHost));
    const quickOk = quick && Boolean(device?.tunnel) && ((Boolean(device?.quickUrl) && device.quickUrl.toLowerCase() === reqOrigin) || (hubQuick === reqOrigin));
    if (!device || (cfProxied && !(namedOk || quickOk)) || !(device.capabilities || ['completion']).includes('completion')) {
      return apiError(res, 401, 'unauthorized', 'Invalid or unauthorised API key.');
    }

    if (req.method === 'GET' && url.pathname === '/v1/models') {
      return jsonRes(res, 200, {
        object: 'list',
        data: [{ id: device.model, object: 'model', created: 0, owned_by: 'hihi' }],
      });
    }

    if (req.method !== 'POST' || url.pathname !== '/v1/chat/completions') {
      return apiError(res, 404, 'not_found', 'Not found.');
    }
    if (url.search || h['content-type']?.split(';')[0].trim() !== 'application/json' || h['content-encoding'] || Number(h['content-length']) > MAX_BODY_BYTES) {
      return apiError(res, 400, 'invalid_request', 'Expected application/json up to 64 KiB.');
    }
    let body;
    try {
      body = await readJsonBody(req, MAX_BODY_BYTES);
    } catch {
      return apiError(res, 400, 'invalid_request', 'Invalid or oversized JSON body.');
    }
    if (storage()?.authenticate(token)?.id !== device.id) {
      return apiError(res, 401, 'unauthorized', 'API key revoked.');
    }

    const parsed = parseCompletionRequest(body, device);
    if (parsed.status) return apiError(res, parsed.status, parsed.code, parsed.message);
    const limited = checkLimits(device.id);
    if (limited) return apiError(res, limited.status, limited.code, limited.message);

    const reqId = `chatcmpl-${randomUUID()}`;
    const created = Math.floor(Date.now() / 1000);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new Error('timeout')), DEADLINE_MS);
    const monitor = setInterval(() => {
      try {
        if (storage()?.authenticate(token)?.id !== device.id) controller.abort(new Error('revoked'));
      } catch {
        controller.abort(new Error('revoked'));
      }
    }, 1000);
    const onDisconnect = () => {
      if (!res.writableEnded) controller.abort(new Error('client_closed'));
    };
    res.once('close', onDisconnect);
    active.set(reqId, { deviceId: device.id, controller });

    let keepalive = null;
    let startedStream = false;
    const ensureStream = () => {
      if (startedStream || res.destroyed || res.writableEnded) return;
      startedStream = true;
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-store',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      });
      res.flushHeaders?.();
      sseWrite(res, {
        id: reqId,
        object: 'chat.completion.chunk',
        created,
        model: device.model,
        choices: [{ index: 0, delta: { role: 'assistant' }, finish_reason: null }],
      });
      keepalive = setInterval(() => {
        if (!res.destroyed && !res.writableEnded) res.write(': keepalive\n\n');
      }, KEEPALIVE_MS);
      keepalive.unref?.();
    };

    try {
      const text = await completePi({
        id: device.target,
        container: device.container,
        model: device.model,
        messages: parsed.messages,
        persona: device.persona,
        signal: controller.signal,
        workspacePi,
        onDelta: parsed.stream
          ? (delta) => {
              ensureStream();
              sseWrite(res, {
                id: reqId,
                object: 'chat.completion.chunk',
                created,
                model: device.model,
                choices: [{ index: 0, delta: { content: delta }, finish_reason: null }],
              });
            }
          : null,
      });
      if (controller.signal.aborted || res.destroyed) return;
      if (parsed.stream) {
        ensureStream();
        sseWrite(res, {
          id: reqId,
          object: 'chat.completion.chunk',
          created,
          model: device.model,
          choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
        });
        res.end('data: [DONE]\n\n');
      } else {
        jsonRes(res, 200, {
          id: reqId,
          object: 'chat.completion',
          created,
          model: device.model,
          choices: [{ index: 0, message: { role: 'assistant', content: text }, finish_reason: 'stop' }],
        });
      }
    } catch (err) {
      if (res.destroyed || res.writableEnded) return;
      const reason = controller.signal.aborted ? controller.signal.reason?.message || 'timeout' : err instanceof AppError ? err.message : 'runtime_error';
      if (startedStream) {
        sseWrite(res, { error: { message: reason, type: 'server_error', code: reason } });
        res.end('data: [DONE]\n\n');
      } else {
        const status = reason === 'revoked' ? 401 : reason === 'timeout' ? 504 : reason === 'container_changed' ? 409 : 502;
        apiError(res, status, reason, reason);
      }
    } finally {
      clearTimeout(timer);
      clearInterval(monitor);
      if (keepalive) clearInterval(keepalive);
      res.off('close', onDisconnect);
      active.delete(reqId);
    }
  }

  return {
    storage,
    handle,
    revokeAll() {
      storage()?.revoke('--all');
      for (const entry of active.values()) entry.controller.abort(new Error('revoked'));
    },
    abortDevice,
    close() {
      for (const entry of active.values()) entry.controller.abort(new Error('shutdown'));
      db?.close();
      db = null;
    },
  };
}
