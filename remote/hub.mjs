// ---
// name: hub.mjs
// description: Zero-dependency HTTP/WebSocket Remote Hub for hihi --remote containers.
// version: 1.17.0
// updated: 2026.12.25
// ---

import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import zlib from 'node:zlib';
import { spawn, execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { buildMatrix } from './qr.mjs';
import { bindVoice, voiceRequest, voiceTarget, listen } from './voice-relay.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.HIHI_REMOTE_PORT || 8765);
const HOST = process.env.HIHI_REMOTE_HOST || '127.0.0.1';
const OWNER = process.env.HIHI_OWNER;
if (!OWNER) throw new Error('Start Remote Hub through hihi');
const STATE_DIR = process.env.HIHI_STATE_DIR || path.join(process.env.HOME || '/tmp', '.local/state/hihi');
const STATE_FILE = path.join(STATE_DIR, 'remote.json');
const LOG_FILE = path.join(STATE_DIR, 'remote.log');
const UI_FILE = path.join(__dirname, 'ui.html');
const AUTH_MODE = (process.env.HIHI_REMOTE_AUTH || 'auto').toLowerCase();
const RAW_CF_URL = (process.env.HIHI_CF_URL || '').trim().replace(/^["']|["']$/g, '').replace(/\/+$/, '');
const CF_URL = RAW_CF_URL ? (/^https?:\/\//i.test(RAW_CF_URL) ? RAW_CF_URL : `https://${RAW_CF_URL}`) : '';

fs.mkdirSync(STATE_DIR, { recursive: true, mode: 0o700 });

let activeLogMonth = '';
const MAX_LOG = 4 * 1024 * 1024;
let logBytes = fs.statSync(LOG_FILE, { throwIfNoEntry: false })?.size || 0;

function archiveLogIfOldMonth(curMonth) {
  try {
    if (!fs.existsSync(LOG_FILE)) return;
    const st = fs.statSync(LOG_FILE);
    if (!st.size) return;
    let fileMonth = '';
    try {
      const fd = fs.openSync(LOG_FILE, 'r');
      const buf = Buffer.alloc(32);
      const n = fs.readSync(fd, buf, 0, buf.length, 0);
      fs.closeSync(fd);
      const m = buf.subarray(0, n).toString('utf8').match(/^\[(\d{4}\.\d{2})/);
      if (m) fileMonth = m[1];
    } catch {}
    if (!fileMonth) {
      const md = new Date(st.mtimeMs);
      fileMonth = `${md.getFullYear()}.${String(md.getMonth() + 1).padStart(2, '0')}`;
    }
    if (st.size > MAX_LOG || (fileMonth && fileMonth !== curMonth)) {
      // Rotate before reading so an oversized legacy log never blocks the event loop.
      const previous = LOG_FILE + '.1';
      fs.renameSync(LOG_FILE, previous);
      logBytes = 0;
      if (st.size <= MAX_LOG) {
        fs.writeFileSync(previous + '.gz', zlib.gzipSync(fs.readFileSync(previous)), { mode: 0o600 });
        fs.unlinkSync(previous);
      }
    }
  } catch {}
}

const containerTitles = new Map();

function logEvent(msg, container = '') {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  const curMonth = `${d.getFullYear()}.${p(d.getMonth() + 1)}`;
  if (activeLogMonth !== curMonth || logBytes > MAX_LOG) {
    archiveLogIfOldMonth(curMonth);
    activeLogMonth = curMonth;
  }
  const ts = `${curMonth}.${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
  const title = container ? (containerTitles.get(container) || '') : '';
  const cTag = container ? ` [${container}]${title ? ` [${title}]` : ''}` : '';
  const line = (`[${ts}] [hihi-remote]${cTag} ${msg}`).replace(/[\x00-\x1f]/g, ' ').slice(0, 1024) + '\n';
  try {
    fs.appendFileSync(LOG_FILE, line, { mode: 0o600 });
    logBytes += Buffer.byteLength(line);
  } catch {
    process.stdout.write(line);
  }
}

const B32_ALPHA = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
function base32Encode(buf) {
  let bits = 0, val = 0, out = '';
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

function base32Decode(str) {
  const clean = String(str || '').toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0, val = 0;
  const bytes = [];
  for (const ch of clean) {
    const idx = B32_ALPHA.indexOf(ch);
    if (idx === -1) continue;
    val = (val << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bytes.push((val >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

function verifyTotp(secretB32, code) {
  const clean = String(code || '').replace(/\s+/g, '');
  if (!/^\d{6}$/.test(clean) || !secretB32) return false;
  const key = base32Decode(secretB32);
  const nowStep = Math.floor(Date.now() / 30000);
  for (let offset = -1; offset <= 1; offset++) {
    const ctr = Buffer.alloc(8);
    ctr.writeBigUInt64BE(BigInt(nowStep + offset));
    const hmac = crypto.createHmac('sha1', key).update(ctr).digest();
    const pos = hmac[hmac.length - 1] & 0x0f;
    const bin = ((hmac[pos] & 0x7f) << 24) | (hmac[pos + 1] << 16) | (hmac[pos + 2] << 8) | hmac[pos + 3];
    const otp = String(bin % 1000000).padStart(6, '0');
    if (crypto.timingSafeEqual(Buffer.from(clean), Buffer.from(otp))) return true;
  }
  return false;
}

function loadState() {
  try {
    const data = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
    if (data && typeof data.secret === 'string' && typeof data.epoch === 'number') {
      data.pairTokens = data.pairTokens || {};
      data.devices = Array.isArray(data.devices) ? data.devices : [];
      data.paired = Boolean(data.paired || data.devices.length > 0);
      data.passkeys = Array.isArray(data.passkeys) ? data.passkeys : [];
      if (!data.totpSecret) {
        data.totpSecret = base32Encode(crypto.randomBytes(20));
        data.totpConfirmed = false;
      }
      data.totpConfirmed = Boolean(data.totpConfirmed);
      return data;
    }
    throw new Error('Invalid Remote Hub state');
  } catch (err) {
    if (err.code !== 'ENOENT') throw new Error('Cannot read remote.json. Preserved original state.', { cause: err });
  }
  const init = {
    secret: crypto.randomBytes(32).toString('hex'),
    epoch: 1,
    paired: false,
    devices: [],
    pairTokens: {},
    totpSecret: base32Encode(crypto.randomBytes(20)),
    totpConfirmed: false,
    passkeys: [],
  };
  saveState(init);
  return init;
}

function summarizeUA(ua = '') {
  const os = /iPhone/i.test(ua) ? 'iPhone'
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
  return `${os} · ${br}`;
}

function saveState(st) {
  const tmp = `${STATE_FILE}.${crypto.randomUUID()}.tmp`;
  try {
    fs.writeFileSync(tmp, JSON.stringify(st, null, 2), { mode: 0o600, flag: 'wx' });
    fs.renameSync(tmp, STATE_FILE);
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}

const state = loadState();

function clearDevices() {
  state.epoch += 1;
  state.paired = false;
  state.devices = [];
  state.pairTokens = {};
  saveState(state);
}
if (process.argv[2] === '--clear-devices') {
  clearDevices();
  process.exit(0);
}

function signPayload(obj) {
  const b64 = Buffer.from(JSON.stringify(obj), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', state.secret).update(b64).digest('base64url');
  return `${b64}.${sig}`;
}

function verifyTokenCookie(cookieHeader) {
  if (!cookieHeader) return false;
  const match = cookieHeader.match(/(?:^|;\s*)hihi_sess=([^;]+)/);
  if (!match) return false;
  const parts = match[1].split('.');
  if (parts.length !== 2) return false;
  const [b64, sig] = parts;
  const expected = crypto.createHmac('sha256', state.secret).update(b64).digest('base64url');
  if (Buffer.byteLength(sig) !== expected.length) return false;
  if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return false;
  try {
    const obj = JSON.parse(Buffer.from(b64, 'base64url').toString('utf8'));
    return obj.epoch === state.epoch && typeof obj.exp === 'number' && Date.now() < obj.exp ? obj : false;
  } catch {
    return false;
  }
}

function clientInfo(req) {
  const dev = summarizeUA(req.headers['user-agent'] || '');
  const ip = String(req.headers['cf-connecting-ip'] || req.socket.remoteAddress || '').replace(/^::ffff:/, '');
  const via = req.headers['cf-ray'] ? 'cf' : (isDirectLocalhost(req) ? 'local' : 'lan');
  const cc = req.headers['cf-ipcountry'] ? ` (${req.headers['cf-ipcountry']})` : '';
  return `${dev} · ${via} ${ip}${cc}`;
}

function isLocalhost(req) {
  const addr = req.socket.remoteAddress || '';
  return addr === '127.0.0.1' || addr === '::1' || addr === '::ffff:127.0.0.1';
}

function isDirectLocalhost(req) {
  const host = String(req.headers.host || '');
  return isLocalhost(req) && /^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/i.test(host) &&
    (!req.headers.origin || req.headers.origin === 'http://' + host) &&
    !req.headers['cf-connecting-ip'] && !req.headers['cf-ray'] && !req.headers['x-forwarded-for'];
}

function voiceOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return false;
  if (isDirectLocalhost(req)) return true;
  return AUTH_MODE !== 'none' && origin.startsWith('https://') && origin === (CF_URL || 'https://' + req.headers.host);
}

function totpRateKey(req, token) {
  const ip = String(req.headers['cf-connecting-ip'] || req.socket.remoteAddress || '').replace(/^::ffff:/, '');
  return `${ip}:${token}`;
}

const totpRates = new Map();
function checkTotpRate(key) {
  const now = Date.now();
  for (const [k, v] of totpRates.entries()) {
    if (now > v.resetAt) totpRates.delete(k);
  }
  const entry = totpRates.get(key);
  if (!entry) return totpRates.size < 1024;
  return entry.fails < 5;
}

function recordTotpFail(key) {
  const now = Date.now();
  const entry = totpRates.get(key);
  if (!entry || now > entry.resetAt) {
    totpRates.set(key, { fails: 1, resetAt: now + 60000 });
  } else {
    entry.fails += 1;
  }
}

const webauthnChallenges = new Map();
function createChallenge(extra = {}) {
  const now = Date.now();
  for (const [k, v] of webauthnChallenges.entries()) {
    if (v.exp < now) webauthnChallenges.delete(k);
  }
  if (webauthnChallenges.size >= 1024) webauthnChallenges.delete(webauthnChallenges.keys().next().value);
  const ch = crypto.randomBytes(32).toString('base64url');
  webauthnChallenges.set(ch, { ...extra, exp: now + 5 * 60 * 1000 });
  return ch;
}

function readJsonBody(req, maxBytes = 65536) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > maxBytes) {
        reject(new Error('too large'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'));
      } catch {
        reject(new Error('invalid json'));
      }
    });
    req.on('error', reject);
  });
}

function readFormBody(req, maxBytes = 4096) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > maxBytes) {
        reject(new Error('too large'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => resolve(new URLSearchParams(Buffer.concat(chunks).toString('utf8'))));
    req.on('error', reject);
  });
}

function getFixedRpId(req) {
  if (CF_URL) {
    try { return new URL(CF_URL).hostname; } catch {}
  }
  const host = String(req.headers.host || '').split(':')[0];
  return host;
}

function isFixedDomainRequest(req) {
  if (!CF_URL) return false;
  try {
    const cfHost = new URL(CF_URL).hostname.toLowerCase();
    const reqHost = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(':')[0].toLowerCase();
    return Boolean(cfHost && reqHost && cfHost === reqHost);
  } catch {
    return false;
  }
}

function needsTotpForPair(req) {
  // Passkey sign-in verifies a separate challenge. A QR alone is not a passkey.
  return !isDirectLocalhost(req) && AUTH_MODE !== 'none';
}

function issueSessionCookie(req, did) {
  const cookieVal = signPayload({ epoch: state.epoch, did, exp: Date.now() + 30 * 24 * 3600 * 1000 });
  const isHttps = req.headers['x-forwarded-proto'] === 'https' || String(req.headers['cf-visitor'] || '').includes('"https"');
  return `hihi_sess=${cookieVal}; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000${isHttps ? '; Secure' : ''}`;
}

async function findContainer(container) {
  const list = await listRemoteContainers();
  const match = list.find((c) => c.name === container);
  return match && match.workspace ? match : null;
}

function sanitizeImportName(name) {
  const clean = path.basename(String(name || '')).replace(/[\r\n\0/\\]/g, '_').trim();
  return !clean || clean === '.' || clean === '..' ? '' : clean;
}

// Stream to a private staging file. The agent must never see a half-uploaded image.
const MAX_IMPORT_BYTES = 32 * 1024 * 1024;

async function* uploadBytes(req) {
  let size = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > MAX_IMPORT_BYTES) {
      req.resume();
      throw new RangeError('upload too large');
    }
    yield chunk;
  }
}

async function importFile(req, res) {
  const fail = (status, error) => jsonRes(res, status, { error });
  const mime = req.headers['content-type']?.split(';')[0];
  if (Number(req.headers['content-length']) > MAX_IMPORT_BYTES) return fail(413, 'File exceeds 32 MiB.');
  let container, name, data;
  if (mime === 'application/octet-stream') {
    container = req.headers['x-hihi-container'];
    try { name = decodeURIComponent(req.headers['x-hihi-filename'] || ''); }
    catch { return fail(400, 'Invalid filename.'); }
    data = uploadBytes(req);
  } else if (mime === 'application/json') {
    // Existing browser tabs may still submit the original JSON payload.
    let body;
    try { body = await readJsonBody(req, MAX_IMPORT_BYTES); }
    catch { return fail(400, 'Invalid or oversized upload.'); }
    const b64 = body?.dataBase64;
    if (typeof b64 !== 'string' || !b64 || b64.length % 4 || /[^A-Za-z0-9+/=]|=[^=]|===/.test(b64)) {
      return fail(400, 'Invalid file data.');
    }
    container = body.container;
    name = body.name;
    data = Buffer.from(b64, 'base64');
  } else return fail(415, 'Unsupported upload format.');

  if (typeof name !== 'string' || !name || name !== sanitizeImportName(name) ||
      /[\x00-\x1f\x7f\u2028-\u202e\u2066-\u2069]/.test(name) || Buffer.byteLength(name) > 255) {
    return fail(400, 'Invalid or too long filename.');
  }
  const match = await findContainer(container);
  if (!match) return fail(404, 'Workspace unavailable. Reconnect and try again.');
  let staged;
  try {
    const parent = workspaceDir(match.workspace, '.hihi');
    const temp = path.join(parent, '.upload-' + crypto.randomUUID());
    const file = await fs.promises.open(temp, 'wx', 0o600);
    staged = temp;
    let size;
    try {
      await file.writeFile(data);
      size = (await file.stat()).size;
    } finally { await file.close(); }
    if (!size) return fail(400, 'File is empty.');
    if (!req.complete || res.destroyed) return;
    if (!verifyTokenCookie(req.headers.cookie)) return fail(401, 'Pairing expired.');
    const base = workspaceDir(match.workspace, '.hihi');
    if (base !== parent) return fail(409, 'Workspace changed.');
    await fs.promises.mkdir(path.join(base, 'import'), { recursive: true, mode: 0o700 });
    const dir = workspaceDir(base, 'import');
    const ext = path.extname(name);
    const stem = path.basename(name, ext);
    for (let i = 1; i <= 999; i++) {
      const finalName = i === 1 ? name : stem + '-' + i + ext;
      const dest = path.join(dir, finalName);
      try {
        await fs.promises.link(temp, dest);
      } catch (err) {
        if (err.code === 'EEXIST') continue;
        throw err;
      }
      logEvent('import (' + size + 'B)', container);
      return jsonRes(res, 200, { ok: true, name: finalName, size, pathInContainer: '/home/hihi/.hihi/import/' + finalName });
    }
    return fail(409, 'Too many files with this name. Rename the file and try again.');
  } catch (err) {
    if (res.destroyed) return;
    if (err instanceof RangeError) return fail(413, 'File exceeds 32 MiB.');
    if (err.code === 'ENOSPC') return fail(507, 'No space left in the workspace.');
    if (err.code === 'ENAMETOOLONG') return fail(400, 'Shorten the filename and try again.');
    return fail(500, 'Cannot save to the workspace import folder.');
  } finally {
    if (staged) await fs.promises.unlink(staged).catch(() => {});
  }
}

function renderTotpPage(t, isErr = false) {
  const border = isErr ? '#f85149' : '#30363d';
  const msg = isErr ? '<p style="color:#f85149">Invalid code. Try again.</p>' : '<p>Enter the 6-digit code from your Authenticator app.</p>';
  return `<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><title>hihi remote · verify</title>
<style>*{box-sizing:border-box}body{font-family:system-ui,sans-serif;background:#0d1117;color:#e6edf3;display:grid;place-items:center;min-height:100dvh;margin:0;padding:24px}form{background:#161b22;border:1px solid #30363d;border-radius:12px;padding:20px;max-width:340px;width:100%;display:flex;flex-direction:column;gap:12px}h2{margin:0;font-size:18px}p{margin:0;color:#8b949e;font-size:13px}input{background:#0d1117;color:#e6edf3;border:1px solid ${border};border-radius:8px;padding:10px 12px;font-size:20px;letter-spacing:4px;text-align:center}button{background:#c084fc;color:#0d1117;border:none;border-radius:8px;padding:10px;font-size:15px;font-weight:600;cursor:pointer}</style>
<form method="post" action="/pair?t=${encodeURIComponent(t)}">
<h2>Verify 2FA Code</h2>
${msg}
<input name="code" inputmode="numeric" pattern="[0-9]{6}" maxlength="6" autocomplete="one-time-code" autofocus required placeholder="000000">
<button type="submit">Continue</button>
</form>`;
}

function listRemoteContainers() {
  return new Promise((resolve) => {
    execFile(
      'docker',
      [
        'ps', '--no-trunc',
        '--filter', 'label=hihi.owner=' + OWNER,
        '--filter', 'label=hihi.remote=1',
        '--format', '{{.Names}}\t{{.Status}}\t{{.Label "hihi.workspace"}}\t{{.ID}}',
      ],
      { timeout: 4000 },
      (err, stdout) => {
        if (err) return resolve([]);
        containerTitles.clear();
        if (!stdout) return resolve([]);
        const items = stdout
          .trim()
          .split('\n')
          .filter(line => /^hihi-cli-\d{5}\t[^\t]*\t\/[^\t]*\t[0-9a-f]{64}$/.test(line))
          .map((line) => {
            const [name, status, workspace, id] = line.split('\t');
            const homeDir = process.env.HOME || '';
            const rawWs = workspace || '';
            const shortWs = !rawWs ? ''
              : rawWs === homeDir ? '~'
              : (homeDir && rawWs.startsWith(`${homeDir}/`)) ? `~/${rawWs.slice(homeDir.length + 1)}`
              : rawWs;
            const title = rawWs ? path.basename(rawWs) : name;
            containerTitles.set(name, shortWs || title);
            return {
              name, id,
              status: status || 'running',
              workspace: rawWs,
              workspaceDisplay: shortWs,
              title,
            };
          });
        resolve(items);
      }
    );
  });
}

// --- Minimal RFC 6455 WebSocket helper ---
function wsSend(socket, text) {
  if (socket.destroyed || !socket.writable) return;
  const payload = Buffer.from(text, 'utf8');
  const len = payload.length;
  if (socket.writableLength + len > MAX_RPC_BYTES) return socket.destroy();
  let header;
  if (len < 126) {
    header = Buffer.alloc(2);
    header[0] = 0x81;
    header[1] = len;
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x81;
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x81;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  socket.write(Buffer.concat([header, payload]));
}

function wsPong(socket, data) {
  if (socket.destroyed || !socket.writable) return;
  const len = Math.min(data.length, 125);
  const header = Buffer.from([0x8a, len]);
  socket.write(Buffer.concat([header, data.subarray(0, len)]));
}

const MAX_WS_PAYLOAD = 2 * 1024 * 1024;
const MAX_RPC_BYTES = 16 * 1024 * 1024;

function attachWsDecoder(socket, onMessage, onClose, audio = false) {
  let buf = Buffer.alloc(0);
  socket.on('data', (chunk) => {
    if (buf.length + chunk.length > MAX_WS_PAYLOAD + 14) {
      socket.destroy();
      return;
    }
    buf = Buffer.concat([buf, chunk]);
    while (buf.length >= 2) {
      const b0 = buf[0];
      const b1 = buf[1];
      const opcode = b0 & 0x0f;
      const masked = (b1 & 0x80) !== 0;
      if (!masked || (b0 & 0xf0) !== 0x80) return socket.destroy();
      let len = b1 & 0x7f;
      let off = 2;
      if (len === 126) {
        if (buf.length < 4) return;
        len = buf.readUInt16BE(2);
        off = 4;
      } else if (len === 127) {
        if (buf.length < 10) return;
        const bigLen = buf.readBigUInt64BE(2);
        if (bigLen > BigInt(MAX_WS_PAYLOAD)) {
          socket.destroy();
          return;
        }
        len = Number(bigLen);
        off = 10;
      }
      if (len > MAX_WS_PAYLOAD || (audio && len > 1600)) {
        socket.destroy();
        return;
      }
      const need = off + (masked ? 4 : 0) + len;
      if (buf.length < need) return;
      let payload = buf.subarray(off + (masked ? 4 : 0), need);
      if (masked) {
        const mask = buf.subarray(off, off + 4);
        const unmasked = Buffer.allocUnsafe(len);
        for (let i = 0; i < len; i++) unmasked[i] = payload[i] ^ mask[i & 3];
        payload = unmasked;
      }
      buf = buf.subarray(need);
      if (opcode === 0x8) {
        socket.end();
        return;
      }
      if (opcode === 0x9) {
        wsPong(socket, payload);
        continue;
      }
      if (audio) {
        if (opcode !== 0x2 || len !== 1600) return socket.destroy();
        onMessage(payload);
      } else if (opcode === 0x1 || opcode === 0x0) {
        onMessage(payload.toString('utf8'));
      }
    }
  });
  socket.once('close', onClose);
  socket.setTimeout(75000, () => socket.destroy());
}

// --- Persistent Pi RPC bridge per container ---
const sessions = new Map();

class PiSession {
  constructor(containerName, id) {
    this.containerName = containerName;
    this.id = id;
    this.clients = new Set();
    this.proc = null;
    this.stdoutBuf = Buffer.alloc(0);
    this.turnStart = 0;
    this.start();
  }

  start() {
    if (this.proc) return;
    logEvent('pi started', this.containerName);
    this.proc = spawn('docker', ['exec', '-i', this.id, 'pi', '--mode', 'rpc'], {
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    this.proc.on('error', () => logEvent('docker exec failed', this.containerName));
    this.proc.stdin.on('error', () => this.proc?.kill());
    this.proc.stdout.on('data', (chunk) => {
      if (this.stdoutBuf.length + chunk.length > MAX_RPC_BYTES) {
        logEvent('RPC response exceeded limit', this.containerName);
        return this.proc?.kill();
      }
      this.stdoutBuf = Buffer.concat([this.stdoutBuf, chunk]);
      let idx;
      while ((idx = this.stdoutBuf.indexOf(0x0a)) !== -1) {
        let lineBuf = this.stdoutBuf.subarray(0, idx);
        this.stdoutBuf = this.stdoutBuf.subarray(idx + 1);
        if (lineBuf.length > 0 && lineBuf[lineBuf.length - 1] === 0x0d) {
          lineBuf = lineBuf.subarray(0, lineBuf.length - 1);
        }
        const line = lineBuf.toString('utf8');
        if (!line) continue;
        this.logActivity(line);
        this.broadcast(line);
      }
    });

    this.proc.stderr.on('data', (chunk) => {
      const msg = chunk.toString('utf8').trim();
      if (msg) {
        logEvent('pi stderr', this.containerName);
        this.broadcast(JSON.stringify({ type: 'hub_stderr', message: msg }));
      }
    });

    this.proc.once('close', (code) => {
      this.proc = null;
      logEvent(`pi stopped (${code ?? '?'})`, this.containerName);
      this.broadcast(JSON.stringify({ type: 'hub_exit', code }));
      if (sessions.get(this.containerName) === this) sessions.delete(this.containerName);
      for (const sock of this.clients) sock.destroy();
    });
  }

  logActivity(line) {
    try {
      const obj = JSON.parse(line);
      if (obj.type === 'agent_start') {
        this.turnStart = Date.now();
        logEvent('agent start', this.containerName);
      } else if (obj.type === 'agent_end' || obj.type === 'agent_settled') {
        const sec = this.turnStart ? ` (${((Date.now() - this.turnStart) / 1000).toFixed(1)}s)` : '';
        this.turnStart = 0;
        logEvent(`agent done${sec}`, this.containerName);
      } else if (obj.type === 'tool_execution_start') {
        logEvent(`tool: ${obj.toolName || 'tool'}`, this.containerName);
      } else if (obj.type === 'tool_execution_end' && obj.isError) {
        logEvent(`tool error: ${obj.toolName || 'tool'}`, this.containerName);
      }

    } catch {}
  }

  broadcast(text) {
    for (const sock of this.clients) {
      wsSend(sock, text);
    }
  }

  sendCommand(rawJsonLine) {
    if (!this.proc || this.proc.stdin.destroyed) return;
    if (this.proc.stdin.writableLength > MAX_WS_PAYLOAD) {
      this.broadcast(JSON.stringify({ type: 'hub_stderr', message: 'Pi is busy. Retry this command.' }));
      return;
    }
    this.proc.stdin.write(rawJsonLine.replace(/\r?\n/g, '') + '\n');
  }

  addClient(sock, device) {
    this.clients.add(sock);
    const voiceChannel = bindVoice(sock, this.id, device);
    wsSend(sock, JSON.stringify({ type: 'hub_ready', container: this.containerName, voiceChannel }));
    // Fetch fresh state, models, and messages from Pi
    this.sendCommand(JSON.stringify({ id: `hub-state-${Date.now()}`, type: 'get_state' }));
    this.sendCommand(JSON.stringify({ id: `hub-models-${Date.now()}`, type: 'get_available_models' }));
    this.sendCommand(JSON.stringify({ id: `hub-msgs-${Date.now()}`, type: 'get_messages' }));
  }

  removeClient(sock) {
    this.clients.delete(sock);
  }
}

function jsonRes(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(data));
}

function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) {
    c ^= b;
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const t = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
  return Buffer.concat([len, t, data, crc]);
}

function buildIconPng(size = 180) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  const bg = [13, 17, 23, 255];
  const fg = [192, 132, 252, 255];
  const cur = [216, 180, 254, 255];
  const seg = (x, y) => {
    const nx = x / size;
    const ny = y / size;
    // Draw 'hi_' mark
    const inHStem = nx >= 0.18 && nx <= 0.27 && ny >= 0.25 && ny <= 0.72;
    const inHTop = nx >= 0.27 && nx <= 0.46 && ny >= 0.43 && ny <= 0.51;
    const inHLeg = nx >= 0.37 && nx <= 0.46 && ny >= 0.43 && ny <= 0.72;
    const inIDot = nx >= 0.55 && nx <= 0.64 && ny >= 0.26 && ny <= 0.35;
    const inIStem = nx >= 0.55 && nx <= 0.64 && ny >= 0.43 && ny <= 0.72;
    if (inHStem || inHTop || inHLeg || inIDot || inIStem) return 1;
    if (nx >= 0.70 && nx <= 0.86 && ny >= 0.64 && ny <= 0.72) return 2;
    return 0;
  };
  for (let y = 0; y < size; y++) {
    const rowOff = y * (size * 4 + 1);
    raw[rowOff] = 0;
    for (let x = 0; x < size; x++) {
      const p = rowOff + 1 + x * 4;
      const t = seg(x, y);
      const c = t === 2 ? cur : (t === 1 ? fg : bg);
      raw[p] = c[0]; raw[p + 1] = c[1]; raw[p + 2] = c[2]; raw[p + 3] = c[3];
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 6; // 8-bit RGBA
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', zlib.deflateSync(raw)),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

const ICON_PNG = buildIconPng(180);
const ICON_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="#0d1117"/><path d="M12 16v30M12 30h14a3 3 0 0 1 3 3v13M38 28v18" fill="none" stroke="#c084fc" stroke-width="5.5" stroke-linecap="round" stroke-linejoin="round"/><circle cx="38" cy="19" r="3.2" fill="#c084fc"/><line x1="45" y1="44" x2="55" y2="44" stroke="#d8b4fe" stroke-width="5.5" stroke-linecap="round"/></svg>`;
const ICON_VER = crypto.createHash('sha256').update(ICON_PNG).update(ICON_SVG).digest('hex').slice(0, 8);
const MANIFEST_JSON = JSON.stringify({
  name: 'hihi remote',
  short_name: 'hihi',
  start_url: '/',
  display: 'standalone',
  background_color: '#0d1117',
  theme_color: '#0d1117',
  icons: [
    { src: `/icon.png?v=${ICON_VER}`, sizes: '180x180', type: 'image/png', purpose: 'any' },
    { src: `/icon.svg?v=${ICON_VER}`, sizes: 'any', type: 'image/svg+xml', purpose: 'any' },
  ],
});

let uiHtmlCache = { mtimeMs: 0, html: '' };
function getUiHtml() {
  const st = fs.statSync(UI_FILE);
  if (st.mtimeMs !== uiHtmlCache.mtimeMs || !uiHtmlCache.html) {
    uiHtmlCache = {
      mtimeMs: st.mtimeMs,
      html: fs.readFileSync(UI_FILE, 'utf8').replaceAll('__ICON_VER__', ICON_VER),
    };
  }
  return uiHtmlCache.html;
}

// A list preview needs the first user message and the latest rename, not
// megabytes of tool output. Skip partial records at either window boundary.
async function sessionText(file, tailOnly = false) {
  const fd = await fs.promises.open(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
  try {
    const st = await fd.stat();
    if (!st.isFile()) throw new Error('not a session file');
    const window = 64 * 1024;
    const read = async (start, n) => {
      const { buffer, bytesRead } = await fd.read(Buffer.alloc(n), 0, n, start);
      return buffer.toString('utf8', 0, bytesRead);
    };
    if (st.size <= 2 * window) return read(0, st.size);
    const tail = await read(st.size - window, window);
    const end = tail.slice(tail.indexOf('\n') + 1);
    if (tailOnly) return end;
    const head = await read(0, window);
    return head.slice(0, head.lastIndexOf('\n') + 1) + end;
  } finally {
    await fd.close();
  }
}

function workspaceDir(workspace, ...parts) {
  let dir = fs.realpathSync(workspace);
  for (const part of parts) {
    dir = path.join(dir, part);
    if (!fs.lstatSync(dir).isDirectory()) throw new Error('unsafe workspace directory');
  }
  return dir;
}

const server = http.createServer((req, res) => {
  handleRequest(req, res).catch(() => {
    if (res.headersSent) res.destroy();
    else jsonRes(res, 500, { error: 'request failed' });
  });
});

async function handleRequest(req, res) {
  const url = new URL(req.url || '/', 'http://localhost');

  // Local-only control endpoints
  if (url.pathname.startsWith('/_local/')) {
    if (!isDirectLocalhost(req)) return jsonRes(res, 403, { error: 'forbidden' });
    res.setHeader('Cache-Control', 'no-store');
    if (url.pathname === '/_local/health') {
      const label = encodeURIComponent(`hihi (${os.hostname()})`);
      const totpUri = `otpauth://totp/${label}?secret=${state.totpSecret}&issuer=hihi`;
      return jsonRes(res, 200, {
        ok: true,
        pid: process.pid,
        port: PORT,
        paired: Boolean(state.paired),
        devices: state.devices || [],
        authMode: AUTH_MODE,
        totpConfirmed: Boolean(state.totpConfirmed),
        totpSecret: state.totpConfirmed ? '' : state.totpSecret,
        totpUri: state.totpConfirmed ? '' : totpUri,
        passkeyCount: (state.passkeys || []).length,
      });
    }
    if (url.pathname === '/_local/pair' && req.method === 'POST') {
      const now = Date.now();
      for (const [k, exp] of Object.entries(state.pairTokens)) {
        if (exp < now) delete state.pairTokens[k];
      }
      if (Object.keys(state.pairTokens).length >= 64) return jsonRes(res, 429, { error: 'too many pending pairings' });
      const token = crypto.randomBytes(16).toString('base64url');
      state.pairTokens[token] = now + 10 * 60 * 1000;
      saveState(state);
      return jsonRes(res, 200, { token });
    }
    if (['/_local/clear-devices', '/_local/revoke'].includes(url.pathname) && req.method === 'POST') {
      const revoke = url.pathname === '/_local/revoke';
      if (revoke) {
        state.secret = crypto.randomBytes(32).toString('hex');
        state.totpSecret = base32Encode(crypto.randomBytes(20));
        state.totpConfirmed = false;
        state.passkeys = [];
      }
      webauthnChallenges.clear();
      totpRates.clear();
      clearDevices();
      logEvent(revoke ? 'all sessions revoked' : 'devices cleared (remote off)');
      for (const s of sessions.values()) {
        for (const sock of s.clients) sock.destroy();
      }
      return jsonRes(res, 200, { ok: true, epoch: state.epoch });
    }
    if (url.pathname === '/_local/qr' && req.method === 'GET') {
      const target = (url.searchParams.get('u') || '').trim();
      if (!/^(https?:\/\/|otpauth:\/\/)/.test(target)) {
        res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Invalid QR target');
        return;
      }
      try {
        const m = buildMatrix(target);
        const size = m.length;
        const pad = 4;
        const full = size + pad * 2;
        let rects = '';
        for (let r = 0; r < size; r++) {
          for (let c = 0; c < size; c++) {
            if (m[r][c] === 1) rects += `<rect x="${c + pad}" y="${r + pad}" width="1" height="1"/>`;
          }
        }
        const escHtml = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
        const label = target.startsWith('otpauth://') ? 'Scan with Authenticator App (2FA)' : 'Scan with Phone Camera';
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><title>hihi QR</title>
<style>body{font-family:system-ui,sans-serif;background:#0d1117;color:#e6edf3;display:grid;place-items:center;min-height:100dvh;margin:0;padding:24px;text-align:center}.card{background:#161b22;border:1px solid #30363d;border-radius:16px;padding:24px;max-width:380px}svg{background:#fff;border-radius:10px;width:280px;height:280px;max-width:100%}code{display:block;margin-top:12px;font-size:12px;color:#8b949e;word-break:break-all}</style>
<div class="card"><h3>${label}</h3><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${full} ${full}" shape-rendering="crispEdges"><rect width="${full}" height="${full}" fill="#fff"/><g fill="#000">${rects}</g></svg><code>${escHtml(target)}</code></div>`);
      } catch (err) {
        res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end(err.message || 'QR error');
      }
      return;
    }
    return jsonRes(res, 404, { error: 'not found' });
  }

  if (url.pathname === '/icon.svg') {
    res.writeHead(200, { 'Content-Type': 'image/svg+xml; charset=utf-8', 'Cache-Control': 'public, max-age=86400' });
    res.end(ICON_SVG);
    return;
  }
  if (url.pathname === '/icon.png') {
    res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=86400' });
    res.end(ICON_PNG);
    return;
  }
  if (url.pathname === '/manifest.webmanifest') {
    res.writeHead(200, { 'Content-Type': 'application/manifest+json; charset=utf-8', 'Cache-Control': 'public, max-age=86400' });
    res.end(MANIFEST_JSON);
    return;
  }

  // Pairing endpoint (with optional TOTP step)
  if (url.pathname === '/pair') {
    if (req.method !== 'GET' && req.method !== 'POST') return jsonRes(res, 405, { error: 'method not allowed' });
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Cache-Control', 'no-store');
    const t = url.searchParams.get('t') || '';
    const exp = state.pairTokens[t];
    if (!t || !Number.isFinite(exp) || Date.now() >= exp) {
      logEvent(`pair fail: invalid/expired token (${clientInfo(req)})`);
      res.writeHead(403, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end('<h2>Pairing token invalid or expired</h2><p>Run <code>hihi remote on</code> on your MacBook to generate a new QR code.</p>');
      return;
    }

    const requireTotp = needsTotpForPair(req);
    if (requireTotp && req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(renderTotpPage(t, false));
      return;
    }

    if (requireTotp && req.method === 'POST') {
      const rKey = totpRateKey(req, t);
      if (!checkTotpRate(rKey)) {
        res.writeHead(429, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end('<h2>Too many attempts</h2><p>Wait 60 seconds and try again.</p>');
        return;
      }
      let form;
      try { form = await readFormBody(req); } catch { form = new URLSearchParams(); }
      if (state.pairTokens[t] !== exp || Date.now() >= exp) return jsonRes(res, 403, { error: 'expired pairing' });
      const code = (form.get('code') || '').trim();
      if (!verifyTotp(state.totpSecret, code)) {
        recordTotpFail(rKey);
        logEvent(`pair fail: bad totp (${clientInfo(req)})`);
        res.writeHead(401, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(renderTotpPage(t, true));
        return;
      }
      totpRates.delete(rKey);
      state.totpConfirmed = true;
    }

    delete state.pairTokens[t];
    state.paired = true;
    const did = crypto.randomBytes(6).toString('hex');
    const nowIso = new Date().toISOString().slice(0, 16).replace('T', ' ').replace(/-/g, '.');
    state.devices = state.devices || [];
    const devLabel = summarizeUA(req.headers['user-agent'] || '');
    state.devices.push({ id: did, label: devLabel, pairedAt: nowIso });
    saveState(state);
    logEvent(`pair ok (${clientInfo(req)})`);
    res.writeHead(302, {
      Location: '/',
      'Set-Cookie': issueSessionCookie(req, did),
    });
    res.end();
    return;
  }

  // Passkey login (fixed domain only, unauthenticated entry)
  if (url.pathname === '/auth/passkey/options' && req.method === 'POST') {
    if (!isFixedDomainRequest(req) || state.passkeys.length === 0) {
      return jsonRes(res, 404, { error: 'passkey unavailable' });
    }
    const rpId = getFixedRpId(req);
    const challenge = createChallenge({ kind: 'auth', rpId });
    return jsonRes(res, 200, {
      challenge,
      rpId,
      timeout: 60000,
      userVerification: 'preferred',
      allowCredentials: state.passkeys.map((pk) => ({ id: pk.id, type: 'public-key' })),
    });
  }

  if (url.pathname === '/auth/passkey/verify' && req.method === 'POST') {
    if (!isFixedDomainRequest(req) || state.passkeys.length === 0) {
      return jsonRes(res, 404, { error: 'passkey unavailable' });
    }
    let body;
    try { body = await readJsonBody(req); } catch { return jsonRes(res, 400, { error: 'bad json' }); }
    try {
      const clientDataBuf = Buffer.from(String(body.clientDataJSON || ''), 'base64url');
      const clientData = JSON.parse(clientDataBuf.toString('utf8'));
      const chEntry = webauthnChallenges.get(clientData.challenge);
      if (!chEntry || chEntry.kind !== 'auth' || Date.now() > chEntry.exp) {
        return jsonRes(res, 403, { error: 'invalid challenge' });
      }
      webauthnChallenges.delete(clientData.challenge);
      if (clientData.type !== 'webauthn.get') return jsonRes(res, 403, { error: 'bad type' });
      if (CF_URL && clientData.origin !== CF_URL) return jsonRes(res, 403, { error: 'bad origin' });

      const pk = state.passkeys.find((p) => p.id === body.id);
      if (!pk) return jsonRes(res, 403, { error: 'unknown credential' });

      const authData = Buffer.from(String(body.authenticatorData || ''), 'base64url');
      const expectedRpHash = crypto.createHash('sha256').update(chEntry.rpId).digest();
      if (authData.length < 37 || !crypto.timingSafeEqual(authData.subarray(0, 32), expectedRpHash)) {
        return jsonRes(res, 403, { error: 'rpId mismatch' });
      }
      if ((authData[32] & 0x01) === 0) return jsonRes(res, 403, { error: 'user not present' });

      const sig = Buffer.from(String(body.signature || ''), 'base64url');
      const clientHash = crypto.createHash('sha256').update(clientDataBuf).digest();
      const signed = Buffer.concat([authData, clientHash]);
      const pubKey = crypto.createPublicKey({ key: Buffer.from(pk.spki, 'base64url'), format: 'der', type: 'spki' });
      const ok = crypto.verify('sha256', signed, pubKey, sig);
      if (!ok) return jsonRes(res, 403, { error: 'invalid signature' });

      state.paired = true;
      const did = `pk-${pk.id.slice(0, 8)}`;
      const nowIso = new Date().toISOString().slice(0, 16).replace('T', ' ').replace(/-/g, '.');
      const devLabel = summarizeUA(req.headers['user-agent'] || '');
      if (!state.devices.some((d) => d.id === did)) {
        state.devices.push({ id: did, label: `${devLabel} · Passkey`, pairedAt: nowIso });
        saveState(state);
      }
      logEvent(`passkey ok (${clientInfo(req)})`);
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Set-Cookie': issueSessionCookie(req, did),
      });
      res.end(JSON.stringify({ ok: true }));
    } catch {
      return jsonRes(res, 400, { error: 'verification failed' });
    }
    return;
  }

  const authed = verifyTokenCookie(req.headers.cookie);
  if (authed && (!state.devices || state.devices.length === 0)) {
    state.paired = true;
    const nowIso = new Date().toISOString().slice(0, 16).replace('T', ' ').replace(/-/g, '.');
    state.devices = [{ id: 'legacy', label: summarizeUA(req.headers['user-agent'] || ''), pairedAt: nowIso }];
    saveState(state);
  }

  if (['/temml.min.js', '/voice.js', '/voice-audio.js', '/pcm-worklet.js'].includes(url.pathname) && req.method === 'GET') {
    if (!authed) return jsonRes(res, 401, { error: 'unauthorized' });
    const source = await fs.promises.readFile(path.join(__dirname, url.pathname.slice(1)));
    res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
    return res.end(source);
  }

  if (url.pathname.startsWith('/api/voice/')) {
    if (!authed) return jsonRes(res, 401, { error: 'unauthorized' });
    if (!voiceOrigin(req)) return jsonRes(res, 403, { error: 'Voice requires a secure paired origin.' });
    return voiceRequest(req, res, url, authed.did, jsonRes);
  }

  if (url.pathname === '/api/sessions') {
    if (!authed) return jsonRes(res, 401, { error: 'unauthorized' });
    const list = await listRemoteContainers();
    return jsonRes(res, 200, { sessions: list.map(({ id, ...item }) => item), importMaxBytes: MAX_IMPORT_BYTES });
  }

  if (url.pathname === '/api/chat-sessions') {
    if (!authed) return jsonRes(res, 401, { error: 'unauthorized' });
    const match = await findContainer(url.searchParams.get('container') || '');
    if (!match) return jsonRes(res, 404, { error: 'container not found' });
    let items = [];
    try {
      const chatDir = workspaceDir(match.workspace, '.chat', 'pi');
      const stats = [];
      for await (const entry of await fs.promises.opendir(chatDir)) {
        if (!entry.isFile() || !entry.name.endsWith('.jsonl')) continue;
        const full = path.join(chatDir, entry.name);
        const st = await fs.promises.lstat(full).catch(() => null);
        if (!st?.isFile()) continue;
        stats.push({ file: entry.name, full, mtimeMs: st.mtimeMs });
        if (stats.length > 25) {
          stats.sort((a, b) => b.mtimeMs - a.mtimeMs);
          stats.pop();
        }
      }
      items = await Promise.all(
        stats
          .sort((a, b) => b.mtimeMs - a.mtimeMs)

          .map(async ({ file, full, mtimeMs }) => {
            let preview = '';
            let name = '';
            try {
              for (const line of (await sessionText(full)).split('\n')) {
                if (!line) continue;
                try {
                  const obj = JSON.parse(line);
                  if (obj.type === 'session_info' && typeof obj.name === 'string') {
                    name = obj.name.trim().slice(0, 120);
                  } else if (!preview && obj.type === 'message' && obj.message && obj.message.role === 'user') {
                    const c = obj.message.content;
                    const txt = typeof c === 'string' ? c : (Array.isArray(c) ? (c.find((p) => p.type === 'text')?.text || '') : '');
                    if (txt) preview = txt.replace(/\s+/g, ' ').trim().slice(0, 60);
                  }
                } catch {}
              }
            } catch {}
            const d = new Date(mtimeMs).toISOString().slice(0, 16).replace('T', ' ').replace(/-/g, '.');
            return {
              file,
              pathInContainer: `/home/hihi/.chat/pi/${file}`,
              mtime: d,
              name,
              preview: preview || '(no preview)',
            };
          })
      );
    } catch {}
    return jsonRes(res, 200, { sessions: items });
  }

  if (url.pathname === '/api/chat-sessions/rename' && req.method === 'POST') {
    if (!authed) return jsonRes(res, 401, { error: 'unauthorized' });
    let body;
    try { body = await readJsonBody(req); } catch { return jsonRes(res, 400, { error: 'bad json' }); }
    const container = String(body.container || '');
    const file = String(body.file || '');
    const nextName = String(body.name || '').trim().slice(0, 120);
    if (!/^[A-Za-z0-9._-]+\.jsonl$/.test(file)) {
      return jsonRes(res, 400, { error: 'invalid session file' });
    }
    const match = await findContainer(container);
    if (!match) return jsonRes(res, 404, { error: 'container not found' });
    try {
      const full = path.join(workspaceDir(match.workspace, '.chat', 'pi'), file);
      const content = await sessionText(full, true);
      let lastId = null;
      const lines = content.trimEnd().split('\n');
      for (let i = lines.length - 1; i >= 0; i--) {
        if (!lines[i]) continue;
        try {
          const obj = JSON.parse(lines[i]);
          if (obj && typeof obj.id === 'string') { lastId = obj.id; break; }
        } catch {}
      }
      const entry = JSON.stringify({
        type: 'session_info',
        id: crypto.randomBytes(4).toString('hex'),
        parentId: lastId,
        timestamp: new Date().toISOString(),
        name: nextName,
      });
      if (!lastId && content.length) return jsonRes(res, 409, { error: 'cannot determine session parent' });
      const prefix = content.length > 0 && !content.endsWith('\n') ? '\n' : '';
      await fs.promises.appendFile(full, `${prefix}${entry}\n`, {
        flag: fs.constants.O_WRONLY | fs.constants.O_APPEND | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK,
      });
      return jsonRes(res, 200, { ok: true, name: nextName });
    } catch {
      return jsonRes(res, 500, { error: 'rename failed' });
    }
  }

  if (url.pathname === '/api/import-file' && req.method === 'POST') {
    if (!authed) return jsonRes(res, 401, { error: 'unauthorized' });
    return importFile(req, res);
  }

  if (url.pathname === '/api/import-file/delete' && req.method === 'POST') {
    if (!authed) return jsonRes(res, 401, { error: 'unauthorized' });
    let body;
    try { body = await readJsonBody(req); } catch { return jsonRes(res, 400, { error: 'bad json' }); }
    const container = String(body.container || '');
    const rawName = sanitizeImportName(body.name);
    if (!rawName) return jsonRes(res, 400, { error: 'invalid filename' });
    const match = await findContainer(container);
    if (!match) return jsonRes(res, 404, { error: 'container not found' });
    try {
      const target = path.join(workspaceDir(match.workspace, '.hihi', 'import'), rawName);
      if (fs.existsSync(target)) fs.unlinkSync(target);
      logEvent('import delete', container);
      return jsonRes(res, 200, { ok: true, name: rawName });
    } catch {
      return jsonRes(res, 500, { error: 'failed to remove file' });
    }
  }

  const MIME_TYPES = {
    '.html': 'text/html; charset=utf-8',
    '.htm': 'text/html; charset=utf-8',
    '.txt': 'text/plain; charset=utf-8',
    '.md': 'text/markdown; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.jsonl': 'text/plain; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.mjs': 'text/javascript; charset=utf-8',
    '.ts': 'text/plain; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.sh': 'text/plain; charset=utf-8',
    '.py': 'text/plain; charset=utf-8',
    '.yml': 'text/yaml; charset=utf-8',
    '.yaml': 'text/yaml; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.gif': 'image/gif',
    '.webp': 'image/webp',
    '.pdf': 'application/pdf',
  };

  function resolveWorkspacePath(workspace, rel) {
    try {
      const rootReal = fs.realpathSync(workspace);
      const clean = String(rel || '').replace(/^\/+/, '');
      const candidate = path.resolve(rootReal, clean);
      const real = fs.realpathSync(candidate);
      if (real === rootReal || real.startsWith(rootReal + path.sep)) {
        return { rootReal, real, rel: path.relative(rootReal, real).replace(/\\/g, '/') };
      }
    } catch {}
    return null;
  }

  if (url.pathname === '/api/files' && req.method === 'GET') {
    if (!authed) return jsonRes(res, 401, { error: 'unauthorized' });
    const container = url.searchParams.get('container') || '';
    const rel = url.searchParams.get('path') || '';
    const match = await findContainer(container);
    if (!match) return jsonRes(res, 404, { error: 'container not found' });
    const resolved = resolveWorkspacePath(match.workspace, rel);
    if (!resolved) return jsonRes(res, 403, { error: 'invalid path' });
    try {
      const entries = [];
      for await (const d of await fs.promises.opendir(resolved.real)) {
        if (d.name === '.git' || d.name === 'node_modules' || (!d.isDirectory() && !d.isFile())) continue;
        entries.push({ name: d.name, type: d.isDirectory() ? 'dir' : 'file', size: 0 });
        if (entries.length > 200) break;
      }
      await Promise.all(entries.filter(e => e.type === 'file').map(async e => {
        const stat = await fs.promises.lstat(path.join(resolved.real, e.name)).catch(() => null);
        if (stat?.isFile()) e.size = stat.size;
      }));
      entries.sort((a, b) => (a.type !== b.type ? (a.type === 'dir' ? -1 : 1) : a.name.localeCompare(b.name)));
      const truncated = entries.length > 200;
      return jsonRes(res, 200, {
        root: match.workspaceDisplay || match.workspace,
        path: resolved.rel,
        entries: entries.slice(0, 200),
        truncated,
      });
    } catch {
      return jsonRes(res, 500, { error: 'failed to list files' });
    }
  }

  if (url.pathname === '/api/file' && req.method === 'GET') {
    if (!authed) return jsonRes(res, 401, { error: 'unauthorized' });
    const container = url.searchParams.get('container') || '';
    const rel = url.searchParams.get('path') || '';
    const download = url.searchParams.get('download') === '1';
    const match = await findContainer(container);
    if (!match) return jsonRes(res, 404, { error: 'container not found' });
    const resolved = resolveWorkspacePath(match.workspace, rel);
    if (!resolved) return jsonRes(res, 403, { error: 'invalid path' });
    try {
      const st = await fs.promises.lstat(resolved.real);
      if (!st.isFile()) return jsonRes(res, 400, { error: 'not a file' });
      const ext = path.extname(resolved.real).toLowerCase();
      const mime = MIME_TYPES[ext] || 'application/octet-stream';
      const base = path.basename(resolved.real).replace(/[^\x20-\x7e]|["\\]/g, '_');
      const encoded = encodeURIComponent(path.basename(resolved.real)).replace(/'/g, '%27');
      res.writeHead(200, {
        'Content-Type': mime,
        'Content-Length': st.size,
        'Content-Disposition': `${download ? 'attachment' : 'inline'}; filename="${base}"; filename*=UTF-8''${encoded}`,
        'Content-Security-Policy': "sandbox; default-src 'none'; style-src 'unsafe-inline'",
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'no-store',
      });
      await pipeline(fs.createReadStream(resolved.real, {
        flags: fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK,
      }), res);
    } catch {
      if (res.headersSent) return res.destroy();
      return jsonRes(res, 500, { error: 'failed to read file' });
    }
    return;
  }

  if (url.pathname === '/api/auth-info') {
    if (!authed) return jsonRes(res, 401, { error: 'unauthorized' });
    return jsonRes(res, 200, {
      passkeyEligible: isFixedDomainRequest(req) && AUTH_MODE !== 'none' && AUTH_MODE !== 'totp',
      passkeyCount: (state.passkeys || []).length,
    });
  }

  if (url.pathname === '/api/passkey/reg-options' && req.method === 'POST') {
    if (!authed) return jsonRes(res, 401, { error: 'unauthorized' });
    if (!isFixedDomainRequest(req)) return jsonRes(res, 400, { error: 'fixed domain required' });
    const rpId = getFixedRpId(req);
    const challenge = createChallenge({ kind: 'reg', rpId });
    return jsonRes(res, 200, {
      challenge,
      rp: { name: 'hihi remote', id: rpId },
      user: { id: Buffer.from('hihi-owner').toString('base64url'), name: 'owner', displayName: 'hihi owner' },
      pubKeyCredParams: [{ type: 'public-key', alg: -7 }],
      authenticatorSelection: { residentKey: 'preferred', userVerification: 'preferred' },
      excludeCredentials: state.passkeys.map((pk) => ({ id: pk.id, type: 'public-key' })),
      timeout: 60000,
    });
  }

  if (url.pathname === '/api/passkey/reg-verify' && req.method === 'POST') {
    if (!authed) return jsonRes(res, 401, { error: 'unauthorized' });
    if (!isFixedDomainRequest(req)) return jsonRes(res, 400, { error: 'fixed domain required' });
    let body;
    try { body = await readJsonBody(req); } catch { return jsonRes(res, 400, { error: 'bad json' }); }
    try {
      const clientData = JSON.parse(Buffer.from(String(body.clientDataJSON || ''), 'base64url').toString('utf8'));
      const chEntry = webauthnChallenges.get(clientData.challenge);
      if (!chEntry || chEntry.kind !== 'reg' || Date.now() > chEntry.exp) {
        return jsonRes(res, 403, { error: 'invalid challenge' });
      }
      webauthnChallenges.delete(clientData.challenge);
      if (clientData.type !== 'webauthn.create') return jsonRes(res, 403, { error: 'bad type' });
      if (CF_URL && clientData.origin !== CF_URL) return jsonRes(res, 403, { error: 'bad origin' });
      if (Number(body.alg) !== -7 || !body.spki || !body.id) {
        return jsonRes(res, 400, { error: 'ES256 public key required' });
      }
      // Validate SPKI DER loads cleanly
      crypto.createPublicKey({ key: Buffer.from(String(body.spki), 'base64url'), format: 'der', type: 'spki' });
      if (!state.passkeys.some((p) => p.id === body.id)) {
        state.passkeys.push({
          id: String(body.id),
          spki: String(body.spki),
          label: summarizeUA(req.headers['user-agent'] || ''),
        });
        saveState(state);
      }
      return jsonRes(res, 200, { ok: true, passkeyCount: state.passkeys.length });
    } catch {
      return jsonRes(res, 400, { error: 'registration failed' });
    }
  }

  if (url.pathname === '/') {
    if (!authed) {
      const canPasskey = isFixedDomainRequest(req) && (state.passkeys || []).length > 0;
      res.writeHead(401, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><title>hihi remote</title>
<style>*{box-sizing:border-box}body{font-family:system-ui,sans-serif;background:#0d1117;color:#e6edf3;display:grid;place-items:center;min-height:100dvh;margin:0;padding:24px;text-align:center}code{background:#161b22;padding:3px 7px;border-radius:6px}.pk-btn{margin-top:14px;background:#c084fc;color:#0d1117;border:none;border-radius:8px;padding:10px 18px;font-size:15px;font-weight:600;cursor:pointer}#pkErr{color:#f85149;font-size:13px;margin-top:8px}</style>
<div><h2>hihi remote</h2><p>${canPasskey ? 'Device not paired. Sign in with Passkey or scan the QR code from <code>hihi remote on</code>.' : 'Device not paired. Run <code>hihi remote on</code> and scan the QR code.'}</p>${canPasskey ? `<button id="pkBtn" class="pk-btn">Sign in with Passkey</button><p id="pkErr"></p>
<script>
const b64uToBuf = s => Uint8Array.from(atob(s.replace(/-/g,'+').replace(/_/g,'/')), c => c.charCodeAt(0));
const bufToB64u = b => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\\+/g,'-').replace(/\\//g,'_').replace(/=+$/,'');
document.getElementById('pkBtn').onclick = async () => {
  const errEl = document.getElementById('pkErr'); errEl.textContent = '';
  try {
    const r = await fetch('/auth/passkey/options', { method: 'POST' });
    const opts = await r.json();
    if (!r.ok) throw new Error(opts.error || 'Failed');
    opts.challenge = b64uToBuf(opts.challenge);
    opts.allowCredentials = (opts.allowCredentials || []).map(c => ({ ...c, id: b64uToBuf(c.id) }));
    const cred = await navigator.credentials.get({ publicKey: opts });
    const vr = await fetch('/auth/passkey/verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: cred.id,
        clientDataJSON: bufToB64u(cred.response.clientDataJSON),
        authenticatorData: bufToB64u(cred.response.authenticatorData),
        signature: bufToB64u(cred.response.signature),
      }),
    });
    const vd = await vr.json();
    if (!vr.ok) throw new Error(vd.error || 'Verification failed');
    location.reload();
  } catch (e) { errEl.textContent = e.message || String(e); }
};
</script>` : ''}</div>`);
      return;
    }
    try {
      const html = getUiHtml();
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store',
        'Permissions-Policy': 'microphone=(self), camera=()', 'X-Frame-Options': 'DENY' });
      res.end(html);
    } catch {
      res.writeHead(500, { 'Content-Type': 'text/plain' });
      res.end('Missing ui.html');
    }
    return;
  }

  res.writeHead(404, { 'Content-Type': 'text/plain' });
  res.end('Not found');
}

server.on('upgrade', (req, socket, head) => {
  socket.on('error', () => socket.destroy());
  upgrade(req, socket, head).catch(() => socket.destroy());
});
async function upgrade(req, socket, head) {
  const url = new URL(req.url || '/', 'http://localhost');
  const auth = verifyTokenCookie(req.headers.cookie);
  const voiceStream = url.pathname === '/api/voice/listen' || url.pathname === '/api/voice/call';
  if ((!voiceStream && url.pathname !== '/ws') || !auth) {
    socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
    socket.destroy();
    return;
  }

  const origin = req.headers.origin;
  if (origin) {
    try {
      const origHost = new URL(origin).hostname.toLowerCase();
      const reqHost = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(':')[0].toLowerCase();
      const cfHost = CF_URL ? new URL(CF_URL).hostname.toLowerCase() : '';
      if (origHost !== reqHost && (!cfHost || origHost !== cfHost)) {
        socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
        socket.destroy();
        return;
      }
    } catch {
      socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
      socket.destroy();
      return;
    }
  }

  const container = url.searchParams.get('container') || '';
  const device = voiceOrigin(req) ? auth.did : null;
  const target = voiceStream ? voiceTarget(url, device) : null;
  if (target?.status) {
    socket.end('HTTP/1.1 ' + target.status + ' Voice unavailable\r\nConnection: close\r\n\r\n');
    return;
  }
  const match = voiceStream ? null : await findContainer(container);
  if ((!voiceStream && !match) || socket.destroyed || !verifyTokenCookie(req.headers.cookie)) {
    socket.write('HTTP/1.1 404 Not Found\r\n\r\n');
    socket.destroy();
    return;
  }

  const key = req.headers['sec-websocket-key'];
  if (!key) {
    socket.destroy();
    return;
  }
  const accept = crypto
    .createHash('sha1')
    .update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11')
    .digest('base64');

  socket.write(
    'HTTP/1.1 101 Switching Protocols\r\n' +
      'Upgrade: websocket\r\n' +
      'Connection: Upgrade\r\n' +
      `Sec-WebSocket-Accept: ${accept}\r\n\r\n`
  );

  if (voiceStream) {
    listen(target, socket, attachWsDecoder, wsSend);
    if (head.length) socket.unshift(head);
    return;
  }

  let session = sessions.get(container);
  if (session && session.id !== match.id) {
    for (const old of session.clients) old.destroy();
    session.proc?.kill();
    session = null;
  }
  if (!session) {
    session = new PiSession(container, match.id);
    sessions.set(container, session);
  }
  const devLabel = clientInfo(req);
  logEvent(`client connected (${devLabel})`, container);
  session.addClient(socket, device);

  attachWsDecoder(
    socket,
    (msg) => {
      try {
        const parsed = JSON.parse(msg);
        if (parsed.type === 'hub_ping') {
          wsSend(socket, JSON.stringify({ type: 'hub_pong' }));
          return;
        }
        if (parsed.type === 'prompt' || parsed.type === 'steer' || parsed.type === 'bash') {
          logEvent(`${parsed.type} in`, container);
          const echo = JSON.stringify({
            type: 'hub_user_msg',
            kind: parsed.type === 'bash' ? 'bash' : 'prompt',
            text: parsed.type === 'bash' ? (parsed.command || '') : (parsed.message || ''),
          });
          for (const sock of session.clients) {
            if (sock !== socket) wsSend(sock, echo);
          }
        } else if (parsed.type === 'set_model') {
          logEvent(`model -> ${parsed.provider || ''}/${parsed.modelId || ''}`, container);
        } else if (parsed.type === 'set_thinking_level') {
          logEvent(`effort -> ${parsed.level || ''}`, container);
        } else if (parsed.type === 'abort') {
          logEvent('abort', container);
        }
        session.sendCommand(msg);
      } catch {}
    },
    () => {
      logEvent(`client disconnected (${devLabel})`, container);
      session.removeClient(socket);
    }
  );
  if (head.length) socket.unshift(head);
}

function shutdown() {
  server.close();
  server.closeAllConnections();
  for (const session of sessions.values()) {
    for (const socket of session.clients) socket.destroy();
    session.proc?.kill();
  }
  setTimeout(() => process.exit(1), 3000).unref();
}
process.once('SIGTERM', shutdown);
process.once('SIGINT', shutdown);
server.listen(PORT, HOST, () => {
  logEvent(`hub listening on http://${HOST}:${PORT}`);
});
