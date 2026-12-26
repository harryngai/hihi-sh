// ---
// name: app.mjs
// description: Completion option for the hihi Hub: scoped Bearer keys and OpenAI-compatible /v1/ routes.
// version: 2.0.0
// updated: 2026.12.25
// ---
import { createHash, randomUUID } from 'node:crypto';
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
const ALLOWED_ROLES = new Set(['system', 'user', 'assistant']);
const ALLOWED_FIELDS = new Set(['model', 'messages', 'stream', 'temperature', 'max_tokens', 'max_completion_tokens', 'top_p', 'stop', 'user', 'n', 'stream_options']);

const digest = (token) => createHash('sha256').update(token).digest('hex');

export const appBearer = (req) => /^Bearer[ \t]+hihi_v1_/i.test(String(req.headers.authorization || ''));

function privateFile(stateDir, create) {
  const dir = path.join(stateDir, 'apps');
  const file = path.join(dir, 'v1.sqlite');
  if (!create && !fs.existsSync(file)) return null;
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  for (const target of [dir, file]) {
    const st = fs.lstatSync(target, { throwIfNoEntry: false });
    if (!st && target === file) continue;
    if (!(target === dir ? st.isDirectory() : st.isFile()) || st.uid !== process.getuid() || (st.mode & 0o077)) {
      throw new Error('Unsafe App storage permissions');
    }
  }
  return file;
}

// Dev uses :memory: with the exact same schema so no temporary DB or history hits disk.
export function openAppStore(stateDir, create = false) {
  const file = stateDir === ':memory:' ? stateDir : privateFile(stateDir, create);
  if (!file) return null;
  const { DatabaseSync } = process.getBuiltinModule('node:sqlite');
  const db = new DatabaseSync(file);
  if (file !== ':memory:') fs.chmodSync(file, 0o600);
  db.exec(`PRAGMA busy_timeout=1000;
    CREATE TABLE IF NOT EXISTS devices (
      name TEXT PRIMARY KEY,
      id TEXT UNIQUE NOT NULL,
      digest TEXT UNIQUE NOT NULL,
      policy TEXT NOT NULL
    );`);

  const run = (sql, ...args) => db.prepare(sql).run(...args).changes;
  const get = (sql, ...args) => db.prepare(sql).get(...args);
  const all = (sql, ...args) => db.prepare(sql).all(...args);

  return {
    pair(name, token, policy) {
      if (!validName(name)) return false;
      const stored = { capabilities: ['completion'], ...policy };
      return Boolean(run('INSERT OR IGNORE INTO devices(name,id,digest,policy) VALUES(?,?,?,?)', name, randomUUID(), digest(token), JSON.stringify(stored)));
    },
    authenticate(token) {
      const row = get('SELECT id,name,policy FROM devices WHERE digest=?', digest(token));
      return row ? { id: row.id, name: row.name, ...JSON.parse(row.policy) } : null;
    },
    list() {
      return all('SELECT name,id,policy FROM devices ORDER BY name').map((row) => {
        const { target, persona, ...pub } = JSON.parse(row.policy);
        return { name: row.name, id: row.id, ...pub };
      });
    },
    revoke(name) {
      return name === '--all' ? run('DELETE FROM devices') : run('DELETE FROM devices WHERE name=?', name);
    },
    close: () => db.close(),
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
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { status: 400, code: 'invalid_request', message: 'Expected a JSON object.' };
  for (const key of Object.keys(body)) {
    if (!ALLOWED_FIELDS.has(key)) {
      return { status: 400, code: 'unsupported_parameter', message: `Unsupported parameter: ${key}` };
    }
  }
  if (body.n !== undefined && body.n !== 1) return { status: 400, code: 'unsupported_parameter', message: 'Only n=1 is supported.' };
  const stream = body.stream ?? false;
  if (typeof stream !== 'boolean') return { status: 400, code: 'invalid_request', message: 'stream must be a boolean.' };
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

export function createCompletionHandler(stateDir, { tunnel = '', workspacePi = false } = {}) {
  let db = null;
  const active = new Map(); // requestId -> { deviceId, controller }
  const rates = new Map();  // deviceId -> number[] timestamps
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
    const list = (rates.get(deviceId) || []).filter((t) => t > now - 60_000);
    if (list.length >= MAX_PER_MINUTE) {
      rates.set(deviceId, list);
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
    const named =
      Boolean(tunnel) &&
      loopback(req) &&
      `https://${h.host}` === tunnel &&
      Boolean(h['cf-ray']) &&
      Boolean(h['cf-connecting-ip']) &&
      h['x-forwarded-proto'] === 'https';

    // Reject browser Origin headers so long-lived Bearer keys are never embedded in frontend code.
    if (h.origin !== undefined || !(named || isDirectLocalhost(req))) {
      return apiError(res, 403, 'secure_transport_required', 'Use direct localhost or a configured named HTTPS tunnel.');
    }
    const token = BEARER_RE.exec(String(h.authorization || ''))?.[1];
    const device = token && storage()?.authenticate(token);
    if (!device || (named && !device.tunnel) || !(device.capabilities || ['completion']).includes('completion')) {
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

    if (parsed.stream) ensureStream();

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
