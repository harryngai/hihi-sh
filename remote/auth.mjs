// ---
// name: auth.mjs
// description: Zero-dependency TOTP, CBOR/COSE WebAuthn Passkeys, stateful opaque hashed sessions, CSRF, localhost guard, and scoped Bearer auth.
// version: 1.0.0
// updated: 2026.12.30
// upstream: hihi-local-web/template/lib/auth.mjs
// ---
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const B32_ALPHA = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const DEFAULT_SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const PAIR_TTL_MS = 10 * 60 * 1000;
const MAX_PENDING_PAIRS = 64;
const CHALLENGE_TTL_MS = 5 * 60 * 1000;
const MAX_PENDING_CHALLENGES = 512;
const MAX_RATE_KEYS = 1024;
const TOTP_RATE_LIMIT = 5;
const PASSKEY_RATE_LIMIT = 10;
const RATE_WINDOW_MS = 60 * 1000;

export function sha256Hex(value) {
  return crypto.createHash('sha256').update(String(value)).digest('hex');
}

export function sha256Buf(value) {
  return crypto.createHash('sha256').update(value).digest();
}

export function safeEqualHex(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  if (!/^[a-f0-9]+$/i.test(a) || !/^[a-f0-9]+$/i.test(b) || a.length !== b.length) return false;
  return crypto.timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));
}

export function base32Encode(buf) {
  let bits = 0;
  let val = 0;
  let out = '';
  for (const b of buf) {
    val = (val << 8) | b;
    bits += 8;
    while (bits >= 5) {
      out += B32_ALPHA[(val >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += B32_ALPHA[(val << (5 - bits)) & 31];
  return out;
}

export function base32Decode(str) {
  const clean = String(str || '').toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0;
  let val = 0;
  const bytes = [];
  for (const ch of clean) {
    const idx = B32_ALPHA.indexOf(ch);
    if (idx === -1) continue;
    val = (val << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bytes.push((val >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

export function computeTotp(secretB32, counter) {
  const key = base32Decode(secretB32);
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(counter), 0);
  const hmac = crypto.createHmac('sha1', key).update(msg).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const bin = ((hmac[offset] & 0x7f) << 24) | (hmac[offset + 1] << 16) | (hmac[offset + 2] << 8) | hmac[offset + 3];
  return String(bin % 1_000_000).padStart(6, '0');
}

export function generateTotp(secretB32, timeMs = Date.now()) {
  return computeTotp(secretB32, Math.floor(timeMs / 30_000));
}

export function verifyTotp(secretB32, code, timeMs = Date.now(), window = 1) {
  const clean = String(code || '').replace(/\s+/g, '');
  if (!/^\d{6}$/.test(clean) || !secretB32) return false;
  const step = Math.floor(timeMs / 30_000);
  let matched = false;
  for (let delta = -window; delta <= window; delta++) {
    const expected = computeTotp(secretB32, step + delta);
    if (crypto.timingSafeEqual(Buffer.from(clean, 'utf8'), Buffer.from(expected, 'utf8'))) {
      matched = true;
    }
  }
  return matched;
}

function b64uDecode(input) {
  const norm = String(input || '').replace(/-/g, '+').replace(/_/g, '/');
  const pad = norm.length % 4 ? '='.repeat(4 - (norm.length % 4)) : '';
  return Buffer.from(norm + pad, 'base64');
}

function b64uEncode(buf) {
  return Buffer.from(buf).toString('base64url');
}

// Minimal deterministic RFC 8949 CBOR decoder for WebAuthn attestationObject and COSE_Key.
export function decodeCbor(buf, offset = 0) {
  const view = Buffer.isBuffer(buf) ? buf : Buffer.from(buf);

  function readLen(ai, pos) {
    if (ai < 24) return { len: ai, next: pos };
    if (ai === 24) {
      if (pos + 1 > view.length) throw new Error('CBOR truncated');
      return { len: view.readUInt8(pos), next: pos + 1 };
    }
    if (ai === 25) {
      if (pos + 2 > view.length) throw new Error('CBOR truncated');
      return { len: view.readUInt16BE(pos), next: pos + 2 };
    }
    if (ai === 26) {
      if (pos + 4 > view.length) throw new Error('CBOR truncated');
      return { len: view.readUInt32BE(pos), next: pos + 4 };
    }
    if (ai === 27) {
      if (pos + 8 > view.length) throw new Error('CBOR truncated');
      const big = view.readBigUInt64BE(pos);
      if (big > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('CBOR integer overflow');
      return { len: Number(big), next: pos + 8 };
    }
    throw new Error('Unsupported CBOR length');
  }

  function decodeAt(pos) {
    if (pos >= view.length) throw new Error('Unexpected end of CBOR');
    const initial = view.readUInt8(pos++);
    const major = initial >> 5;
    const ai = initial & 0x1f;
    if (major === 0) {
      const { len, next } = readLen(ai, pos);
      return { value: len, next };
    }
    if (major === 1) {
      const { len, next } = readLen(ai, pos);
      return { value: -1 - len, next };
    }
    if (major === 2) {
      const { len, next } = readLen(ai, pos);
      if (next + len > view.length) throw new Error('CBOR bytes truncated');
      return { value: view.subarray(next, next + len), next: next + len };
    }
    if (major === 3) {
      const { len, next } = readLen(ai, pos);
      if (next + len > view.length) throw new Error('CBOR text truncated');
      return { value: view.subarray(next, next + len).toString('utf8'), next: next + len };
    }
    if (major === 4) {
      const { len, next } = readLen(ai, pos);
      let p = next;
      const arr = [];
      for (let i = 0; i < len; i++) {
        const item = decodeAt(p);
        arr.push(item.value);
        p = item.next;
      }
      return { value: arr, next: p };
    }
    if (major === 5) {
      const { len, next } = readLen(ai, pos);
      let p = next;
      const map = new Map();
      for (let i = 0; i < len; i++) {
        const k = decodeAt(p);
        const v = decodeAt(k.next);
        map.set(k.value, v.value);
        p = v.next;
      }
      return { value: map, next: p };
    }
    if (major === 7) {
      if (ai === 20) return { value: false, next: pos };
      if (ai === 21) return { value: true, next: pos };
      if (ai === 22) return { value: null, next: pos };
      if (ai === 23) return { value: undefined, next: pos };
    }
    throw new Error(`Unsupported CBOR major type ${major}`);
  }

  return decodeAt(offset);
}

export function coseKeyToPublicKey(coseInput) {
  const map = coseInput instanceof Map ? coseInput : decodeCbor(coseInput).value;
  if (!(map instanceof Map)) throw new Error('COSE key must be a CBOR map');
  const kty = map.get(1);
  const alg = map.get(3);

  // EC2 P-256 (ES256)
  if (kty === 2 && alg === -7 && map.get(-1) === 1) {
    const x = map.get(-2);
    const y = map.get(-3);
    if (!x || !y || x.length !== 32 || y.length !== 32) {
      throw new Error('Invalid ES256 coordinate length');
    }
    const jwk = {
      kty: 'EC',
      crv: 'P-256',
      x: b64uEncode(x),
      y: b64uEncode(y),
    };
    return {
      alg: -7,
      jwk,
      keyObject: crypto.createPublicKey({ key: jwk, format: 'jwk' }),
    };
  }

  // RSA (RS256)
  if (kty === 3 && alg === -257) {
    const n = map.get(-1);
    const e = map.get(-2);
    if (!n || !e) throw new Error('Invalid RS256 key parameters');
    const jwk = {
      kty: 'RSA',
      n: b64uEncode(n),
      e: b64uEncode(e),
    };
    return {
      alg: -257,
      jwk,
      keyObject: crypto.createPublicKey({ key: jwk, format: 'jwk' }),
    };
  }

  throw new Error(`Unsupported COSE key (kty=${kty}, alg=${alg})`);
}

export function parseAuthData(authData) {
  const buf = Buffer.isBuffer(authData) ? authData : Buffer.from(authData);
  if (buf.length < 37) throw new Error('authenticatorData too short');
  const rpIdHash = buf.subarray(0, 32);
  const flags = buf.readUInt8(32);
  const signCount = buf.readUInt32BE(33);
  const up = Boolean(flags & 0x01);
  const uv = Boolean(flags & 0x04);
  const at = Boolean(flags & 0x40);
  let credentialId = null;
  let cosePublicKey = null;

  if (at) {
    if (buf.length < 55) throw new Error('attested credential data truncated');
    const idLen = buf.readUInt16BE(53);
    const idEnd = 55 + idLen;
    if (idEnd >= buf.length) throw new Error('credentialId truncated');
    credentialId = buf.subarray(55, idEnd);
    const decoded = decodeCbor(buf, idEnd);
    cosePublicKey = buf.subarray(idEnd, decoded.next);
  }

  return { rpIdHash, flags, up, uv, at, signCount, credentialId, cosePublicKey };
}

export function isLoopbackAddress(addr) {
  const clean = String(addr || '');
  return clean === '127.0.0.1' || clean === '::1' || clean === '::ffff:127.0.0.1';
}

export function isDirectLocalhost(req) {
  const h = req?.headers || {};
  const host = String(h.host || '');
  if (!isLoopbackAddress(req?.socket?.remoteAddress || '')) return false;
  if (!/^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/i.test(host)) return false;
  if (h['cf-ray'] || h['cf-connecting-ip'] || h['x-forwarded-for'] || h['x-forwarded-proto'] || h.forwarded) {
    return false;
  }
  if (h.origin && h.origin !== `http://${host}`) return false;
  return true;
}

function isPrivateLanAddress(addr) {
  const clean = String(addr || '').replace(/^::ffff:/, '');
  if (/^10\./.test(clean)) return true;
  if (/^192\.168\./.test(clean)) return true;
  if (/^172\.(1[6-9]|2\d|3[0-1])\./.test(clean)) return true;
  if (/^169\.254\./.test(clean)) return true;
  if (/^(fe80:|fc|fd)/i.test(clean)) return true;
  return false;
}

export function isDirectLan(req) {
  const h = req?.headers || {};
  if (h['cf-ray'] || h['cf-connecting-ip'] || h['x-forwarded-for'] || h['x-forwarded-proto'] || h.forwarded) {
    return false;
  }
  const addr = req?.socket?.remoteAddress || '';
  return isLoopbackAddress(addr) || isPrivateLanAddress(addr);
}

export function isHttpsRequest(req, configuredOrigin = '') {
  const h = req?.headers || {};
  if (req?.socket?.encrypted) return true;
  if (String(h['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase() === 'https') return true;
  if (String(h['cf-visitor'] || '').includes('"https"')) return true;
  if (h['cf-connecting-ip'] || h['cf-ray']) return true;
  if (configuredOrigin && /^https:\/\//i.test(configuredOrigin)) {
    try {
      const cfgHost = new URL(configuredOrigin).hostname.toLowerCase();
      const reqHost = String(h.host || '').split(':')[0].toLowerCase();
      if (cfgHost && reqHost && cfgHost === reqHost) return true;
    } catch {}
  }
  return false;
}

export function requestOrigin(req, configuredOrigin = '') {
  const h = req?.headers || {};
  if (configuredOrigin) {
    try {
      const cfg = new URL(configuredOrigin);
      const reqHost = String(h.host || '').split(':')[0].toLowerCase();
      if (reqHost && reqHost === cfg.hostname.toLowerCase()) return cfg.origin;
    } catch {}
  }
  const proto = isHttpsRequest(req, configuredOrigin) ? 'https' : 'http';
  const host = String(h.host || '127.0.0.1');
  return `${proto}://${host}`;
}

export function verifySameOrigin(req, configuredOrigin = '') {
  const h = req?.headers || {};
  const sfs = String(h['sec-fetch-site'] || '').toLowerCase();
  if (sfs && sfs !== 'same-origin' && sfs !== 'none') return false;

  const allowed = new Set([requestOrigin(req, configuredOrigin)]);
  if (configuredOrigin) {
    try {
      allowed.add(new URL(configuredOrigin).origin);
    } catch {}
  }

  const origin = h.origin;
  if (!origin || origin === 'null') {
    if (sfs === 'same-origin') return true;
    const referer = h.referer;
    if (referer) {
      try {
        return allowed.has(new URL(referer).origin);
      } catch {
        return false;
      }
    }
    return isDirectLocalhost(req);
  }

  try {
    return allowed.has(new URL(origin).origin);
  } catch {
    return false;
  }
}

export const isSameOrigin = verifySameOrigin;

export function parseCookies(cookieHeader) {
  const out = Object.create(null);
  const raw = String(cookieHeader || '');
  for (const part of raw.split(';')) {
    const eq = part.indexOf('=');
    if (eq <= 0) continue;
    const key = part.slice(0, eq).trim();
    const val = part.slice(eq + 1).trim();
    if (key) out[key] = val;
  }
  return out;
}

export function extractBearerToken(req) {
  const header = String(req?.headers?.authorization || '').trim();
  const m = header.match(/^Bearer[ \t]+(\S+)$/i);
  return m ? m[1] : null;
}

export function summarizeUA(ua = '') {
  const dev = /iPhone/i.test(ua) ? 'iPhone'
    : /iPad/i.test(ua) ? 'iPad'
    : /Android/i.test(ua) ? 'Android'
    : /Macintosh|Mac OS/i.test(ua) ? 'Mac'
    : /Windows/i.test(ua) ? 'Windows'
    : /Linux/i.test(ua) ? 'Linux'
    : 'Device';
  const br = /CriOS|Chrome/i.test(ua) && !/Edg/i.test(ua) ? 'Chrome'
    : /FxiOS|Firefox/i.test(ua) ? 'Firefox'
    : /Safari/i.test(ua) ? 'Safari'
    : /Edg/i.test(ua) ? 'Edge'
    : 'Browser';
  return `${dev} · ${br}`;
}

function ensurePrivateDir(dirPath) {
  fs.mkdirSync(dirPath, { recursive: true, mode: 0o700 });
  const st = fs.lstatSync(dirPath);
  if (st.isSymbolicLink() || !st.isDirectory()) {
    throw new Error(`Refusing non-directory state path: ${dirPath}`);
  }
  try {
    fs.chmodSync(dirPath, 0o700);
  } catch {}
}

export function writeJsonAtomic(filePath, data, mode = 0o600) {
  const dir = path.dirname(filePath);
  ensurePrivateDir(dir);
  const tmp = path.join(dir, `.${path.basename(filePath)}.${process.pid}.${crypto.randomUUID().slice(0, 8)}.tmp`);
  const payload = `${JSON.stringify(data, null, 2)}\n`;
  const fd = fs.openSync(tmp, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_NOFOLLOW, mode);
  try {
    fs.writeFileSync(fd, payload, 'utf8');
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  try {
    fs.renameSync(tmp, filePath);
    try {
      fs.chmodSync(filePath, mode);
    } catch {}
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}

function normalizeLoadedState(raw) {
  let changed = false;
  const st = {
    version: 2,
    totpSecret: typeof raw?.totpSecret === 'string' && raw.totpSecret ? raw.totpSecret : base32Encode(crypto.randomBytes(20)),
    totpConfirmed: Boolean(raw?.totpConfirmed),
    passkeys: Array.isArray(raw?.passkeys) ? raw.passkeys : [],
    sessions: Array.isArray(raw?.sessions) ? raw.sessions.filter((s) => s && typeof s.digest === 'string') : [],
    bearerTokens: Array.isArray(raw?.bearerTokens)
      ? raw.bearerTokens
      : (Array.isArray(raw?.intakeTokens) ? raw.intakeTokens : []),
  };
  if (raw?.version !== 2) changed = true;
  if (!raw?.totpSecret) changed = true;
  if ('pairTokens' in (raw || {}) || 'secret' in (raw || {})) changed = true;
  if (Array.isArray(raw?.intakeTokens) && !Array.isArray(raw?.bearerTokens)) changed = true;
  return { state: st, changed };
}

function passkeyPublicKey(pk) {
  if (pk.jwk && typeof pk.jwk === 'object') {
    return crypto.createPublicKey({ key: pk.jwk, format: 'jwk' });
  }
  // Legacy SPKI DER base64url passkey compatibility (read-only on login; never accepted on registration).
  if (typeof pk.spki === 'string' && pk.spki) {
    return crypto.createPublicKey({ key: b64uDecode(pk.spki), format: 'der', type: 'spki' });
  }
  throw new Error('Passkey has no valid public key');
}

export function createAuthStore({
  stateDir,
  stateFile = '',
  origin = '',
  issuer = 'local-web',
  cookieName = 'local_web_sess',
  userId = 'owner',
  userName = 'owner',
  displayName = 'Owner',
  sessionTtlMs = DEFAULT_SESSION_TTL_MS,
  bearerPrefix = '',
  userVerification = 'preferred',
  requireTotpOnLocalhost = false,
  authMode = 'auto',
  localTrust = false,
} = {}) {
  if (!stateDir && !stateFile) throw new Error('stateDir or stateFile is required');
  const resolvedDir = path.resolve(stateDir || path.dirname(stateFile));
  const resolvedFile = path.resolve(stateFile || path.join(resolvedDir, 'auth.json'));
  ensurePrivateDir(resolvedDir);

  const configuredOrigin = String(origin || '').trim().replace(/\/+$/, '');
  const requireUv = userVerification === 'required';
  const strictLocal = authMode === 'strict' || Boolean(requireTotpOnLocalhost);

  let state;
  if (fs.existsSync(resolvedFile)) {
    const st = fs.lstatSync(resolvedFile);
    if (st.isSymbolicLink() || !st.isFile() || (st.mode & 0o077) !== 0) {
      throw new Error('Unsafe auth storage permissions (expected regular file mode 0600)');
    }
    const raw = JSON.parse(fs.readFileSync(resolvedFile, 'utf8'));
    const normalized = normalizeLoadedState(raw);
    state = normalized.state;
    if (normalized.changed) writeJsonAtomic(resolvedFile, state, 0o600);
  } else {
    state = {
      version: 2,
      totpSecret: base32Encode(crypto.randomBytes(20)),
      totpConfirmed: false,
      passkeys: [],
      sessions: [],
      bearerTokens: [],
    };
    writeJsonAtomic(resolvedFile, state, 0o600);
  }

  // Pairing tokens live strictly in memory as SHA-256 digests.
  const pairTokens = new Map();
  const challenges = new Map();
  const rateLimits = new Map();

  function persist() {
    writeJsonAtomic(resolvedFile, state, 0o600);
  }

  function pruneExpired() {
    const now = Date.now();
    for (const [k, v] of pairTokens) if (v.exp <= now) pairTokens.delete(k);
    for (const [k, v] of challenges) if (v.exp <= now) challenges.delete(k);
    for (const [k, v] of rateLimits) if (v.resetAt <= now) rateLimits.delete(k);
    const before = state.sessions.length;
    state.sessions = state.sessions.filter((s) => !s.expiresAt || Date.parse(s.expiresAt) > now);
    if (state.sessions.length !== before) persist();
  }

  function checkRate(key, limit) {
    pruneExpired();
    const entry = rateLimits.get(key);
    if (!entry) return rateLimits.size < MAX_RATE_KEYS;
    return entry.fails < limit;
  }

  function recordFail(key) {
    const now = Date.now();
    const entry = rateLimits.get(key);
    if (!entry || entry.resetAt <= now) {
      rateLimits.set(key, { fails: 1, resetAt: now + RATE_WINDOW_MS });
    } else {
      entry.fails += 1;
    }
  }

  function rateKey(req, bucket, extra = '') {
    const ip = String(req?.headers?.['cf-connecting-ip'] || req?.socket?.remoteAddress || 'unknown').replace(/^::ffff:/, '');
    return extra ? `${bucket}:${ip}:${extra}` : `${bucket}:${ip}`;
  }

  function getRpInfo(req) {
    if (configuredOrigin) {
      try {
        const cfg = new URL(configuredOrigin);
        const reqHost = String(req?.headers?.host || '').split(':')[0].toLowerCase();
        if (isDirectLocalhost(req) && !isHttpsRequest(req, configuredOrigin) && reqHost !== cfg.hostname.toLowerCase()) {
          const host = String(req.headers.host || '127.0.0.1');
          return { rpId: host.split(':')[0].toLowerCase(), origin: `http://${host}` };
        }
        return { rpId: cfg.hostname.toLowerCase(), origin: cfg.origin };
      } catch {}
    }
    const host = String(req?.headers?.host || 'localhost');
    const proto = isHttpsRequest(req, configuredOrigin) ? 'https' : 'http';
    return { rpId: host.split(':')[0].toLowerCase(), origin: `${proto}://${host}` };
  }

  function isPasskeyDomain(req) {
    if (configuredOrigin) {
      try {
        const cfgHost = new URL(configuredOrigin).hostname.toLowerCase();
        const reqHost = String(req?.headers?.host || '').split(':')[0].toLowerCase();
        if (cfgHost === reqHost) return true;
        return false;
      } catch {
        return false;
      }
    }
    return isDirectLocalhost(req) || isHttpsRequest(req, configuredOrigin);
  }

  function activeCookieName(req) {
    return isHttpsRequest(req, configuredOrigin) ? `__Host-${cookieName}` : cookieName;
  }

  function buildSessionCookie(token, req) {
    const name = activeCookieName(req);
    const secure = isHttpsRequest(req, configuredOrigin) ? '; Secure' : '';
    const maxAge = Math.floor(sessionTtlMs / 1000);
    return `${name}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secure}`;
  }

  function buildClearSessionCookie(req) {
    const name = activeCookieName(req);
    const secure = isHttpsRequest(req, configuredOrigin) ? '; Secure' : '';
    return `${name}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${secure}`;
  }

  function extractSessionToken(reqOrCookieHeader) {
    const header = typeof reqOrCookieHeader === 'string'
      ? reqOrCookieHeader
      : reqOrCookieHeader?.headers?.cookie;
    const cookies = parseCookies(header);
    return cookies[`__Host-${cookieName}`] || cookies[cookieName] || null;
  }

  function createSession(label = 'Browser') {
    pruneExpired();
    const token = crypto.randomBytes(32).toString('base64url');
    const now = Date.now();
    const row = {
      id: crypto.randomUUID(),
      digest: sha256Hex(token),
      label: String(label || 'Browser').slice(0, 80),
      createdAt: new Date(now).toISOString(),
      lastSeenAt: new Date(now).toISOString(),
      expiresAt: new Date(now + sessionTtlMs).toISOString(),
    };
    state.sessions.push(row);
    persist();
    return { token, session: row };
  }

  function needsTotpForPair(req) {
    if (authMode === 'none') return false;
    if (strictLocal) return true;
    // Direct 127.0.0.1 and direct LAN (no proxy/CF headers) pair by single-use token only.
    // Named Tunnel and Quick Tunnel traffic always require TOTP.
    return !isDirectLocalhost(req) && !isDirectLan(req);
  }

  const store = {
    cookieName,
    origin: configuredOrigin,
    bearerPrefix,
    stateFile: resolvedFile,
    get state() {
      return state;
    },
    isPasskeyDomain,
    getRpInfo,
    needsTotpForPair,
    buildSessionCookie,
    buildClearSessionCookie,
    createSession,
    hasAnyBearerHeader(req) {
      return Boolean(extractBearerToken(req));
    },
    verifySession(reqOrCookieHeader) {
      pruneExpired();
      const raw = extractSessionToken(reqOrCookieHeader);
      if (!raw || raw.length < 16) return null;
      const target = sha256Hex(raw);
      let matched = null;
      for (const row of state.sessions) {
        if (safeEqualHex(row.digest, target)) matched = row;
      }
      if (!matched) return null;
      return {
        id: matched.id,
        label: matched.label,
        createdAt: matched.createdAt,
        lastSeenAt: matched.lastSeenAt,
        expiresAt: matched.expiresAt,
      };
    },
    checkRequestAuth(req) {
      const session = store.verifySession(req);
      if (session) return { ok: true, method: 'cookie', session };
      if (localTrust && isDirectLocalhost(req)) {
        return { ok: true, method: 'local-trust', session: { id: 'local', label: 'Localhost' } };
      }
      return { ok: false, method: null, session: null };
    },
    listSessions() {
      pruneExpired();
      return state.sessions.map(({ id, label, createdAt, lastSeenAt, expiresAt }) => ({
        id,
        label,
        createdAt,
        lastSeenAt,
        expiresAt,
      }));
    },
    revokeSession(req) {
      const raw = extractSessionToken(req);
      if (!raw) return false;
      const target = sha256Hex(raw);
      const before = state.sessions.length;
      state.sessions = state.sessions.filter((s) => !safeEqualHex(s.digest, target));
      if (state.sessions.length !== before) {
        persist();
        return true;
      }
      return false;
    },
    revokeSessionById(id) {
      const before = state.sessions.length;
      state.sessions = state.sessions.filter((s) => s.id !== id);
      if (state.sessions.length !== before) {
        persist();
        return true;
      }
      return false;
    },
    revokeAll({ resetTotp = false, resetPasskeys = false, revokeBearer = false } = {}) {
      const clearedSessions = state.sessions.length;
      state.sessions = [];
      pairTokens.clear();
      challenges.clear();
      rateLimits.clear();
      if (resetTotp) {
        state.totpSecret = base32Encode(crypto.randomBytes(20));
        state.totpConfirmed = false;
      }
      if (resetPasskeys) state.passkeys = [];
      if (revokeBearer) state.bearerTokens = [];
      persist();
      return { ok: true, clearedSessions, resetTotp, resetPasskeys, revokeBearer };
    },
    createPairToken() {
      pruneExpired();
      if (pairTokens.size >= MAX_PENDING_PAIRS) {
        throw new Error('Too many pending pairing tokens');
      }
      const token = crypto.randomBytes(32).toString('base64url');
      const exp = Date.now() + PAIR_TTL_MS;
      pairTokens.set(sha256Hex(token), { exp });
      return { token, expiresAt: new Date(exp).toISOString() };
    },
    hasValidPairToken(token) {
      pruneExpired();
      if (!token) return false;
      const entry = pairTokens.get(sha256Hex(token));
      return Boolean(entry && entry.exp > Date.now());
    },
    redeemPairToken(token, code, req, label = '') {
      pruneExpired();
      const rKey = rateKey(req, 'pair', token || '');
      if (!checkRate(rKey, TOTP_RATE_LIMIT)) {
        return { ok: false, status: 429, error: 'Too many attempts. Wait 60 seconds.' };
      }
      if (!token) {
        return { ok: false, status: 400, error: 'Missing pairing token.' };
      }
      const digest = sha256Hex(token);
      const entry = pairTokens.get(digest);
      if (!entry || entry.exp <= Date.now()) {
        recordFail(rKey);
        return { ok: false, status: 401, error: 'Invalid or expired pairing token.' };
      }
      if (needsTotpForPair(req)) {
        if (!verifyTotp(state.totpSecret, code)) {
          recordFail(rKey);
          return { ok: false, status: 401, error: 'Invalid authenticator code.' };
        }
        state.totpConfirmed = true;
      }
      pairTokens.delete(digest);
      rateLimits.delete(rKey);
      const devLabel = label || summarizeUA(req?.headers?.['user-agent'] || '');
      const { token: sessionToken, session } = createSession(devLabel);
      return {
        ok: true,
        sessionToken,
        session,
        cookie: buildSessionCookie(sessionToken, req),
      };
    },
    createPasskeyRegistrationOptions(req) {
      pruneExpired();
      if (challenges.size >= MAX_PENDING_CHALLENGES) {
        throw new Error('Too many pending WebAuthn challenges');
      }
      const { rpId, origin: expectedOrigin } = getRpInfo(req);
      const challenge = b64uEncode(crypto.randomBytes(32));
      challenges.set(challenge, {
        kind: 'register',
        rpId,
        origin: expectedOrigin,
        exp: Date.now() + CHALLENGE_TTL_MS,
      });
      return {
        challenge,
        rp: { name: issuer, id: rpId },
        user: {
          id: b64uEncode(Buffer.from(userId, 'utf8')),
          name: userName,
          displayName,
        },
        pubKeyCredParams: [
          { alg: -7, type: 'public-key' },
          { alg: -257, type: 'public-key' },
        ],
        timeout: 60_000,
        attestation: 'none',
        excludeCredentials: state.passkeys.map((pk) => ({ id: pk.id, type: 'public-key' })),
        authenticatorSelection: {
          residentKey: 'preferred',
          userVerification,
        },
      };
    },
    verifyPasskeyRegistration(payload, req) {
      pruneExpired();
      let clientData;
      try {
        const clientDataBuf = b64uDecode(payload?.clientDataJSON || payload?.response?.clientDataJSON);
        clientData = JSON.parse(clientDataBuf.toString('utf8'));
      } catch {
        return { ok: false, status: 400, error: 'Malformed clientDataJSON' };
      }
      const ch = challenges.get(clientData.challenge);
      if (!ch || ch.kind !== 'register' || ch.exp <= Date.now()) {
        return { ok: false, status: 403, error: 'Invalid or expired passkey challenge' };
      }
      challenges.delete(clientData.challenge);

      if (clientData.type !== 'webauthn.create') {
        return { ok: false, status: 400, error: 'Invalid WebAuthn type' };
      }
      if (clientData.origin !== ch.origin) {
        return { ok: false, status: 403, error: 'Origin mismatch' };
      }

      const attB64 = payload?.attestationObject || payload?.response?.attestationObject;
      if (!attB64) {
        return { ok: false, status: 400, error: 'attestationObject is required' };
      }

      let parsed;
      try {
        const attObj = decodeCbor(b64uDecode(attB64)).value;
        if (!(attObj instanceof Map)) throw new Error('Invalid attestationObject');
        const authData = attObj.get('authData');
        if (!authData) throw new Error('Missing authData');
        parsed = parseAuthData(authData);
      } catch (err) {
        return { ok: false, status: 400, error: err.message };
      }

      if (!crypto.timingSafeEqual(parsed.rpIdHash, sha256Buf(ch.rpId))) {
        return { ok: false, status: 403, error: 'RP ID hash mismatch' };
      }
      if (!parsed.up || !parsed.at || !parsed.credentialId || !parsed.cosePublicKey) {
        return { ok: false, status: 400, error: 'Missing attested credential data' };
      }
      if (requireUv && !parsed.uv) {
        return { ok: false, status: 403, error: 'User verification required' };
      }

      let keyInfo;
      try {
        keyInfo = coseKeyToPublicKey(parsed.cosePublicKey);
      } catch (err) {
        return { ok: false, status: 400, error: err.message };
      }

      const credId = b64uEncode(parsed.credentialId);
      if (payload?.id && payload.id !== credId) {
        return { ok: false, status: 400, error: 'Credential ID mismatch' };
      }
      if (state.passkeys.some((pk) => pk.id === credId)) {
        return { ok: false, status: 409, error: 'Passkey already registered' };
      }

      const pk = {
        id: credId,
        alg: keyInfo.alg,
        jwk: keyInfo.jwk,
        signCount: parsed.signCount,
        label: String(payload?.label || summarizeUA(req?.headers?.['user-agent'] || '')).slice(0, 60),
        createdAt: new Date().toISOString(),
      };
      state.passkeys.push(pk);
      persist();
      return { ok: true, id: pk.id, label: pk.label, createdAt: pk.createdAt };
    },
    createPasskeyLoginOptions(req) {
      pruneExpired();
      if (state.passkeys.length === 0) return null;
      if (challenges.size >= MAX_PENDING_CHALLENGES) {
        throw new Error('Too many pending WebAuthn challenges');
      }
      const { rpId, origin: expectedOrigin } = getRpInfo(req);
      const challenge = b64uEncode(crypto.randomBytes(32));
      challenges.set(challenge, {
        kind: 'login',
        rpId,
        origin: expectedOrigin,
        exp: Date.now() + CHALLENGE_TTL_MS,
      });
      return {
        challenge,
        rpId,
        timeout: 60_000,
        userVerification,
        allowCredentials: state.passkeys.map((pk) => ({ id: pk.id, type: 'public-key' })),
      };
    },
    verifyPasskeyLogin(payload, req) {
      pruneExpired();
      const rKey = rateKey(req, 'passkey');
      if (!checkRate(rKey, PASSKEY_RATE_LIMIT)) {
        return { ok: false, status: 429, error: 'Too many authentication attempts. Wait 60 seconds.' };
      }

      let clientDataBuf;
      let clientData;
      try {
        clientDataBuf = b64uDecode(payload?.clientDataJSON || payload?.response?.clientDataJSON);
        clientData = JSON.parse(clientDataBuf.toString('utf8'));
      } catch {
        recordFail(rKey);
        return { ok: false, status: 400, error: 'Malformed clientDataJSON' };
      }

      const ch = challenges.get(clientData.challenge);
      if (!ch || ch.kind !== 'login' || ch.exp <= Date.now()) {
        recordFail(rKey);
        return { ok: false, status: 403, error: 'Invalid or expired passkey challenge' };
      }
      challenges.delete(clientData.challenge);

      if (clientData.type !== 'webauthn.get' || clientData.origin !== ch.origin) {
        recordFail(rKey);
        return { ok: false, status: 403, error: 'Origin or type mismatch' };
      }

      const credId = String(payload?.id || payload?.rawId || '');
      const pk = state.passkeys.find((item) => item.id === credId);
      if (!pk) {
        recordFail(rKey);
        return { ok: false, status: 403, error: 'Unknown passkey credential' };
      }

      let authDataBuf;
      let parsed;
      try {
        authDataBuf = b64uDecode(payload?.authenticatorData || payload?.response?.authenticatorData);
        parsed = parseAuthData(authDataBuf);
      } catch (err) {
        recordFail(rKey);
        return { ok: false, status: 400, error: err.message };
      }

      if (!crypto.timingSafeEqual(parsed.rpIdHash, sha256Buf(ch.rpId)) || !parsed.up) {
        recordFail(rKey);
        return { ok: false, status: 403, error: 'Invalid authenticatorData' };
      }
      if (requireUv && !parsed.uv) {
        recordFail(rKey);
        return { ok: false, status: 403, error: 'User verification required' };
      }

      const sigBuf = b64uDecode(payload?.signature || payload?.response?.signature);
      const signed = Buffer.concat([authDataBuf, sha256Buf(clientDataBuf)]);
      let verified = false;
      try {
        const pubKey = passkeyPublicKey(pk);
        verified = crypto.verify('sha256', signed, pubKey, sigBuf);
      } catch {
        verified = false;
      }
      if (!verified) {
        recordFail(rKey);
        return { ok: false, status: 403, error: 'Invalid passkey signature' };
      }

      // Strict anti-rollback: if either stored or asserted signCount is non-zero, assert must advance.
      const prevCount = Number(pk.signCount || 0);
      if (prevCount > 0 || parsed.signCount > 0) {
        if (parsed.signCount <= prevCount) {
          recordFail(rKey);
          return { ok: false, status: 403, error: 'Passkey signCount did not advance' };
        }
        pk.signCount = parsed.signCount;
        persist();
      }

      rateLimits.delete(rKey);
      const { token: sessionToken, session } = createSession(pk.label || 'Passkey');
      return {
        ok: true,
        sessionToken,
        session,
        cookie: buildSessionCookie(sessionToken, req),
      };
    },
    createBearerToken(label = 'Client') {
      if (!bearerPrefix) throw new Error('bearerPrefix is not configured');
      const token = `${bearerPrefix}${crypto.randomBytes(32).toString('base64url')}`;
      const row = {
        id: crypto.randomUUID(),
        label: String(label || 'Client').slice(0, 80),
        digest: sha256Hex(token),
        createdAt: new Date().toISOString(),
        lastUsedAt: null,
      };
      state.bearerTokens.push(row);
      persist();
      return { id: row.id, label: row.label, token, createdAt: row.createdAt };
    },
    revokeBearerToken(idOrAll) {
      const before = state.bearerTokens.length;
      if (idOrAll === 'all' || idOrAll === '--all') {
        state.bearerTokens = [];
      } else {
        state.bearerTokens = state.bearerTokens.filter((t) => t.id !== idOrAll);
      }
      const removed = before - state.bearerTokens.length;
      if (removed > 0) persist();
      return removed;
    },
    verifyBearer(req) {
      if (!bearerPrefix) return null;
      if (req?.headers?.origin) return null;
      const token = extractBearerToken(req);
      if (!token || !token.startsWith(bearerPrefix)) return null;
      const target = sha256Hex(token);
      let matched = null;
      for (const row of state.bearerTokens) {
        if (safeEqualHex(row.digest, target)) matched = row;
      }
      if (!matched) return null;
      matched.lastUsedAt = new Date().toISOString();
      persist();
      return { id: matched.id, label: matched.label };
    },
    healthInfo(port) {
      pruneExpired();
      const label = encodeURIComponent(`${issuer} (${os.hostname()})`);
      const totpUri = `otpauth://totp/${label}?secret=${state.totpSecret}&issuer=${encodeURIComponent(issuer)}`;
      return {
        ok: true,
        pid: process.pid,
        ...(port !== undefined ? { port } : {}),
        origin: configuredOrigin,
        paired: state.sessions.length > 0,
        sessionCount: state.sessions.length,
        passkeyCount: state.passkeys.length,
        totpConfirmed: Boolean(state.totpConfirmed),
        totpSecret: state.totpConfirmed ? '' : state.totpSecret,
        totpUri: state.totpConfirmed ? '' : totpUri,
        bearerTokenCount: state.bearerTokens.length,
      };
    },
    authInfo() {
      pruneExpired();
      return {
        totpConfirmed: Boolean(state.totpConfirmed),
        passkeys: state.passkeys.map(({ id, label, createdAt, alg }) => ({
          id,
          label,
          createdAt,
          legacySpki: !alg,
        })),
        sessions: store.listSessions(),
        bearerTokens: state.bearerTokens.map(({ id, label, createdAt, lastUsedAt }) => ({
          id,
          label,
          createdAt,
          lastUsedAt: lastUsedAt || null,
        })),
      };
    },
  };

  return store;
}

export class AuthManager {
  constructor(options = {}) {
    this._store = createAuthStore(options);
    for (const key of Object.keys(this._store)) {
      if (key === 'state' || key in AuthManager.prototype) continue;
      this[key] = this._store[key];
    }
  }
  get state() {
    return this._store.state;
  }
  getRpId(req) {
    return this._store.getRpInfo(req).rpId;
  }
  isPasskeyDomain(req) {
    return this._store.isPasskeyDomain(req);
  }
  createPairToken() {
    return this._store.createPairToken().token;
  }
  hasValidPairToken(token) {
    return this._store.hasValidPairToken(token);
  }
  needsTotpForPair(req) {
    return this._store.needsTotpForPair(req);
  }
  completePair(req, token, totpCode, label = '') {
    return this._store.redeemPairToken(token, totpCode, req, label);
  }
  getRegistrationOptions(req) {
    return this._store.createPasskeyRegistrationOptions(req);
  }
  verifyRegistration(req, body) {
    return this._store.verifyPasskeyRegistration(body, req);
  }
  getAuthOptions(req) {
    return this._store.createPasskeyLoginOptions(req);
  }
  verifyAuth(req, body) {
    return this._store.verifyPasskeyLogin(body, req);
  }
  verifySession(req) {
    return this._store.verifySession(req);
  }
  checkRequestAuth(req) {
    return this._store.checkRequestAuth(req);
  }
  revokeSession(req) {
    return this._store.revokeSession(req);
  }
  revokeAll(opts) {
    return this._store.revokeAll(opts ?? { resetTotp: true, resetPasskeys: true, revokeBearer: true });
  }
  getLocalHealth(port) {
    return this._store.healthInfo(port);
  }
  getAuthInfo() {
    return this._store.authInfo();
  }
}
