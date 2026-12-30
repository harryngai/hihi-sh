// ---
// name: hub.mjs
// description: Zero-dependency HTTP/WebSocket Remote Hub for hihi remote containers.
// version: 2.11.0
// updated: 2026.12.30
// ---

import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { pipeline } from 'node:stream/promises';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { createAuthStore, summarizeUA, verifySameOrigin } from './auth.mjs';
import { createBrandAssets, createFreshnessChecker, handleLocalControl, isImplicitBrandPath, readFormBody, stealthDrop } from './local-server.mjs';
import { appBearer, createCompletionHandler } from '../hub/app.mjs';
import { attachWsDecoder, findWorkspace, isDirectLocalhost, jsonRes, MAX_WS_PAYLOAD, openPi, readJsonBody, requestBytes, workspaces, wsSend } from '../hub/sandbox.mjs';
import { handleScheduleRequest } from './schedules.mjs';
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
const SCHEDULE_UI_FILE = path.join(__dirname, 'schedule.html');
const USAGE_UI_FILE = path.join(__dirname, 'usage.html');
const OG_IMAGE_FILE = path.join(__dirname, 'og-image.png');
const USAGE_FILE = path.join(STATE_DIR, 'usage', 'usage.jsonl');
const AUTH_MODE = (process.env.HIHI_REMOTE_AUTH || 'auto').toLowerCase();
const RAW_CF_URL = (process.env.HIHI_CF_URL || '').trim().replace(/^["']|["']$/g, '').replace(/\/+$/, '');
const CF_URL = RAW_CF_URL ? (/^https?:\/\//i.test(RAW_CF_URL) ? RAW_CF_URL : `https://${RAW_CF_URL}`) : '';
const HUB_VERSION = (() => {
  try { return fs.readFileSync(path.join(__dirname, '..', 'VERSION'), 'utf8').trim() || 'unknown'; }
  catch { return 'unknown'; }
})();
const checkStaleCode = createFreshnessChecker({
  dirs: [
    { dir: __dirname, prefix: 'remote' },
    { dir: path.join(__dirname, '..', 'hub'), prefix: 'hub' },
  ],
});
const completion = createCompletionHandler(STATE_DIR, {
  tunnel: AUTH_MODE !== 'none' && HOST === '127.0.0.1' ? CF_URL : '',
});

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

const auth = createAuthStore({
  stateDir: STATE_DIR,
  stateFile: STATE_FILE,
  origin: CF_URL,
  issuer: 'hihi',
  cookieName: 'hihi_sess',
  userId: 'hihi-owner',
  userName: 'owner',
  displayName: 'hihi owner',
  authMode: AUTH_MODE,
  requireTotpOnLocalhost: false,
});

function clearDevices() {
  auth.revokeAll({ resetTotp: false, resetPasskeys: false, revokeBearer: false });
}
if (process.argv[2] === '--clear-devices') {
  clearDevices();
  process.exit(0);
}

function verifyTokenCookie(cookieHeader) {
  const sess = auth.verifySession(cookieHeader);
  return sess ? { did: sess.id, ...sess } : false;
}

function clientInfo(req) {
  const dev = summarizeUA(req.headers['user-agent'] || '');
  const ip = String(req.headers['cf-connecting-ip'] || req.socket.remoteAddress || '').replace(/^::ffff:/, '');
  const via = req.headers['cf-ray'] ? 'cf' : (isDirectLocalhost(req) ? 'local' : 'lan');
  const cc = req.headers['cf-ipcountry'] ? ` (${req.headers['cf-ipcountry']})` : '';
  return `${dev} · ${via} ${ip}${cc}`;
}

function voiceOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return false;
  if (isDirectLocalhost(req)) return true;
  return AUTH_MODE !== 'none' && origin.startsWith('https://') && origin === (CF_URL || 'https://' + req.headers.host);
}

function isFixedDomainRequest(req) {
  if (!CF_URL) return false;
  try {
    const cfHost = new URL(CF_URL).hostname.toLowerCase();
    const reqHost = String(req.headers.host || '').split(':')[0].toLowerCase();
    return Boolean(cfHost && reqHost && cfHost === reqHost);
  } catch {
    return false;
  }
}

function isAllowedOrigin(req) {
  return verifySameOrigin(req, CF_URL);
}

function needsTotpForPair(req) {
  return auth.needsTotpForPair(req);
}

function workspaceInfo(item) {
  const homeDir = process.env.HOME || '';
  const rawWs = item.workspace || '';
  const shortWs = !rawWs ? ''
    : rawWs === homeDir ? '~'
    : (homeDir && rawWs.startsWith(`${homeDir}/`)) ? `~/${rawWs.slice(homeDir.length + 1)}`
    : rawWs;
  const title = rawWs ? path.basename(rawWs) : item.name;
  containerTitles.set(item.name, shortWs || title);
  return { ...item, workspaceDisplay: shortWs, title };
}

const findContainer = (container) => findWorkspace(container, undefined, { fresh: true }).then(workspaceInfo, () => null);

function sanitizeImportName(name) {
  const clean = path.basename(String(name || '')).replace(/[\r\n\0/\\]/g, '_').trim();
  return !clean || clean === '.' || clean === '..' ? '' : clean;
}

// Stream to a private staging file. The agent must never see a half-uploaded image.
const MAX_IMPORT_BYTES = 32 * 1024 * 1024;

async function importFile(req, res) {
  const fail = (status, error) => jsonRes(res, status, { error });
  const mime = req.headers['content-type']?.split(';')[0];
  if (Number(req.headers['content-length']) > MAX_IMPORT_BYTES) return fail(413, 'File exceeds 32 MiB.');
  let container, name, data;
  if (mime === 'application/octet-stream') {
    container = req.headers['x-hihi-container'];
    try { name = decodeURIComponent(req.headers['x-hihi-filename'] || ''); }
    catch { return fail(400, 'Invalid filename.'); }
    data = requestBytes(req, MAX_IMPORT_BYTES);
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

function renderTotpPage(t, isErr = false, needTotp = true) {
  const border = isErr ? '#f85149' : '#30363d';
  const msg = needTotp
    ? (isErr ? '<p style="color:#f85149">Invalid code. Try again.</p>' : '<p>Enter the 6-digit code from your Authenticator app.</p>')
    : '<p>Confirm pairing for this local browser.</p>';
  const input = needTotp
    ? `<input name="code" inputmode="numeric" pattern="[0-9]{6}" maxlength="6" autocomplete="one-time-code" autofocus required placeholder="000000">`
    : '';
  return `<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><title>hihi remote · verify</title>
<style>*{box-sizing:border-box}body{font-family:system-ui,sans-serif;background:#0d1117;color:#e6edf3;display:grid;place-items:center;min-height:100dvh;margin:0;padding:24px}form{background:#161b22;border:1px solid #30363d;border-radius:12px;padding:20px;max-width:340px;width:100%;display:flex;flex-direction:column;gap:12px}h2{margin:0;font-size:18px}p{margin:0;color:#8b949e;font-size:13px}input{background:#0d1117;color:#e6edf3;border:1px solid ${border};border-radius:8px;padding:10px 12px;font-size:20px;letter-spacing:4px;text-align:center}button{background:#c084fc;color:#0d1117;border:none;border-radius:8px;padding:10px;font-size:15px;font-weight:600;cursor:pointer}</style>
<form method="post" action="/pair?t=${encodeURIComponent(t)}">
<h2>${needTotp ? 'Verify 2FA Code' : 'Pair This Browser'}</h2>
${msg}
${input}
<button type="submit">Continue</button>
</form>`;
}

async function listRemoteContainers() {
  try {
    const items = await workspaces(undefined, { fresh: false });
    containerTitles.clear();
    return items.map(workspaceInfo);
  } catch {
    return [];
  }
}

// --- Persistent Pi RPC bridge per container ---
const sessions = new Map();
const IDLE_SESSION_MS = 10 * 60 * 1000;

class PiSession {
  constructor(sessionKey, containerName, id, workspace = '') {
    this.sessionKey = sessionKey;
    this.containerName = containerName;
    this.id = id;
    this.workspace = workspace;
    this.clients = new Set();
    this.turnStart = 0;
    this.busy = false;
    this.activeSessionFile = '';
    this.activeSessionPath = '';
    this.idleTimer = null;
    this.startProc();
  }

  startProc() {
    const { child, output, send } = openPi({ id: this.id, interactive: true });
    this.proc = child;
    this.send = send;
    logEvent('pi started', this.containerName);
    child.on('error', () => logEvent('docker exec failed', this.containerName));
    this.forward(output, child).catch(() => {
      if (this.proc !== child) return;
      logEvent('RPC response failed or exceeded limit', this.containerName);
      child.kill();
    });

    child.stderr.on('data', (chunk) => {
      if (this.proc !== child) return;
      const msg = chunk.toString('utf8').trim();
      if (msg) {
        logEvent('pi stderr', this.containerName);
        this.broadcast(JSON.stringify({ type: 'hub_stderr', message: msg }));
      }
    });

    child.once('close', (code) => {
      if (this.proc !== child) return;
      this.proc = null;
      this.replacement?.finish(false);
      this.clearIdle();
      logEvent(`pi stopped (${code ?? '?'})`, this.containerName);
      this.broadcast(JSON.stringify({ type: 'hub_exit', code }));
      if (sessions.get(this.sessionKey) === this) sessions.delete(this.sessionKey);
      for (const sock of this.clients) sock.destroy();
    });
  }

  reload(reqId) {
    if (this.busy) {
      this.broadcast(JSON.stringify({
        id: reqId,
        type: 'response',
        command: 'reload',
        success: false,
        error: 'Pi is busy. Wait for the current turn to finish.',
      }));
      return;
    }
    const prevProc = this.proc;
    const prevFile = this.activeSessionFile;
    const prevPath = this.activeSessionPath;
    this.clearIdle();
    this.busy = false;
    this.turnStart = 0;
    this.startProc();
    try { prevProc?.kill(); } catch {}
    logEvent('pi reloaded', this.containerName);

    let canRestore = false;
    if (prevPath && prevFile && SESSION_FILE_RE.test(prevFile) && this.workspace) {
      try {
        const full = path.join(workspaceDir(this.workspace, '.chat', 'pi'), prevFile);
        canRestore = fs.lstatSync(full).isFile();
      } catch {}
    }
    if (canRestore) {
      this.sendCommand({ id: `hub-reload-sw-${Date.now()}`, type: 'switch_session', sessionPath: prevPath });
      this.sendCommand({ id: `hub-models-${Date.now()}`, type: 'get_available_models' });
    } else {
      this.activeSessionFile = '';
      this.activeSessionPath = '';
      this.sendCommand({ id: `hub-state-${Date.now()}`, type: 'get_state' });
      this.sendCommand({ id: `hub-models-${Date.now()}`, type: 'get_available_models' });
      this.sendCommand({ id: `hub-msgs-${Date.now()}`, type: 'get_messages' });
    }
    this.broadcast(JSON.stringify({ id: reqId, type: 'response', command: 'reload', success: true }));
  }

  clearIdle() {
    if (this.idleTimer) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
  }

  scheduleIdle() {
    this.clearIdle();
    if (this.clients.size > 0 || this.busy || !this.proc) return;
    this.idleTimer = setTimeout(() => {
      if (this.clients.size === 0 && !this.busy && this.proc) {
        logEvent('pi idle timeout', this.containerName);
        this.proc.kill();
      }
    }, IDLE_SESSION_MS);
    this.idleTimer.unref?.();
  }

  async forward(output, child) {
    for await (const line of output) {
      if (this.proc !== child) break;
      this.logActivity(line);
      this.broadcast(line);
    }
  }

  logActivity(line) {
    try {
      const obj = JSON.parse(line);
      if (obj.type === 'response' && obj.command === 'new_session' && obj.id && obj.id === this.replacement?.id) {
        this.replacement.finish(obj.success && !obj.data?.cancelled);
      } else if (obj.type === 'agent_start') {
        this.busy = true;
        this.clearIdle();
        this.turnStart = Date.now();
        logEvent('agent start', this.containerName);
      } else if (obj.type === 'agent_end' || obj.type === 'agent_settled') {
        this.busy = false;
        const sec = this.turnStart ? ` (${((Date.now() - this.turnStart) / 1000).toFixed(1)}s)` : '';
        this.turnStart = 0;
        logEvent(`agent done${sec}`, this.containerName);
        this.scheduleIdle();
      } else if (obj.type === 'tool_execution_start') {
        logEvent(`tool: ${obj.toolName || 'tool'}`, this.containerName);
      } else if (obj.type === 'tool_execution_end' && obj.isError) {
        logEvent(`tool error: ${obj.toolName || 'tool'}`, this.containerName);
      } else if (obj.type === 'response' && obj.command === 'get_state' && obj.success && typeof obj.data?.sessionFile === 'string') {
        this.activeSessionPath = obj.data.sessionFile;
        this.activeSessionFile = path.basename(obj.data.sessionFile);
      }

    } catch {}
  }

  broadcast(text) {
    for (const sock of this.clients) {
      wsSend(sock, text);
    }
  }

  replaceForDeletion(file) {
    if (this.replacement || !this.proc?.stdin.writable || this.activeSessionFile !== file) return false;
    // Pi's new_session settles the aborted turn before acknowledging the switch.
    // Keep the old file marked open until then, including on cancellation or timeout.
    return new Promise(resolve => {
      const id = `delete-${crypto.randomUUID()}`;
      const timer = setTimeout(() => finish(false), 30000);
      const finish = ok => {
        clearTimeout(timer);
        this.replacement = null;
        if (!ok || this.activeSessionFile !== file) return resolve(false);
        this.activeSessionPath = this.activeSessionFile = '';
        resolve(true);
      };
      this.replacement = { id, finish };
      try { this.send({ id, type: 'new_session' }); } catch { finish(false); }
    });
  }

  sendCommand(command) {
    if (!this.proc?.stdin.writable) return;
    if (this.proc.stdin.writableLength > MAX_WS_PAYLOAD) {
      this.broadcast(JSON.stringify({ type: 'hub_stderr', message: 'Pi is busy. Retry this command.' }));
      return;
    }
    if (command?.type === 'switch_session' && typeof command.sessionPath === 'string') {
      this.activeSessionPath = command.sessionPath;
      this.activeSessionFile = path.basename(command.sessionPath);
    } else if (command?.type === 'new_session') {
      this.activeSessionPath = '';
      this.activeSessionFile = '';
    }
    this.send(command);
  }

  addClient(sock, device) {
    this.clearIdle();
    this.clients.add(sock);
    const voiceChannel = bindVoice(sock, this.id, device);
    wsSend(sock, JSON.stringify({ type: 'hub_ready', container: this.containerName, voiceChannel }));
    // Fetch fresh state, models, and messages from Pi
    this.sendCommand({ id: `hub-state-${Date.now()}`, type: 'get_state' });
    this.sendCommand({ id: `hub-models-${Date.now()}`, type: 'get_available_models' });
    this.sendCommand({ id: `hub-msgs-${Date.now()}`, type: 'get_messages' });
  }

  removeClient(sock) {
    this.clients.delete(sock);
    this.scheduleIdle();
  }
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
function tabIcon(mark) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="#c084fc"/><g fill="none" stroke="#0d1117" stroke-width="7" stroke-linecap="round" stroke-linejoin="round">${mark}</g></svg>`;
}
const ICON_SVG = tabIcon('<path d="M11 15v32M11 30h12q4 0 4 4v13M38 30v17M38 17v1M47 46h7"/>');
const SCHEDULE_ICON = tabIcon('<rect x="12" y="16" width="40" height="36" rx="5"/><path d="M22 11v10M42 11v10M12 30h40"/>');
const USAGE_ICON = tabIcon('<path stroke-width="10" stroke-linecap="butt" d="M16 51V34M32 51V13M48 51V24"/>');
const OG_IMAGE_PNG = fs.readFileSync(OG_IMAGE_FILE);
const brandAssets = createBrandAssets({ appSlug: 'hihi-remote' });
const ICON_SVG_URL = brandAssets.register('icon.svg', ICON_SVG, 'image/svg+xml; charset=utf-8', 'icon.svg');
const SCHEDULE_ICON_URL = brandAssets.register('icon-schedule.svg', SCHEDULE_ICON, 'image/svg+xml; charset=utf-8', 'icon-schedule.svg');
const USAGE_ICON_URL = brandAssets.register('icon-usage.svg', USAGE_ICON, 'image/svg+xml; charset=utf-8', 'icon-usage.svg');
const ICON_PNG_URL = brandAssets.register('icon.png', ICON_PNG, 'image/png', 'icon.png');
const OG_IMAGE_URL = brandAssets.register('og-image.png', OG_IMAGE_PNG, 'image/png', 'og-image.png');
const MANIFEST_JSON = JSON.stringify({
  name: 'hihi remote',
  short_name: 'hihi',
  start_url: '/chat',
  display: 'standalone',
  background_color: '#0d1117',
  theme_color: '#0d1117',
  icons: [
    { src: ICON_PNG_URL, sizes: '180x180', type: 'image/png', purpose: 'any' },
    { src: ICON_SVG_URL, sizes: 'any', type: 'image/svg+xml', purpose: 'any' },
  ],
});
const MANIFEST_URL = brandAssets.register('manifest.webmanifest', MANIFEST_JSON, 'application/manifest+json; charset=utf-8', 'manifest.webmanifest');

function requestOrigin(req) {
  if (CF_URL) return CF_URL;
  const rawProto = String(req.headers['x-forwarded-proto'] || 'http').split(',')[0].trim().toLowerCase();
  const proto = rawProto === 'https' ? 'https' : 'http';
  const host = String(req.headers.host || 'localhost').trim();
  return `${proto}://${host}`;
}

function applyBrandTokens(html, req) {
  return html
    .replaceAll('__ICON_SVG_URL__', ICON_SVG_URL)
    .replaceAll('__SCHEDULE_ICON_URL__', SCHEDULE_ICON_URL)
    .replaceAll('__USAGE_ICON_URL__', USAGE_ICON_URL)
    .replaceAll('__ICON_PNG_URL__', ICON_PNG_URL)
    .replaceAll('__OG_IMAGE_URL__', OG_IMAGE_URL)
    .replaceAll('__MANIFEST_URL__', MANIFEST_URL)
    .replaceAll('__ORIGIN__', requestOrigin(req));
}

let uiHtmlCache = { mtimeMs: 0, html: '' };
function getUiHtml(req) {
  const st = fs.statSync(UI_FILE);
  if (st.mtimeMs !== uiHtmlCache.mtimeMs || !uiHtmlCache.html) {
    uiHtmlCache = {
      mtimeMs: st.mtimeMs,
      html: fs.readFileSync(UI_FILE, 'utf8'),
    };
  }
  return applyBrandTokens(uiHtmlCache.html, req);
}

const SESSION_FILE_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*\.jsonl$/;
const MAX_EXPORT_MARKDOWN_CHARS = 8 * 1024 * 1024;

function openSessions(containerId, file) {
  return [...sessions.values()].filter(s => s.id === containerId && s.proc && s.activeSessionFile === file);
}

function extractSessionText(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .filter((p) => p && p.type === 'text' && typeof p.text === 'string' && p.text)
    .map((p) => p.text)
    .join('\n');
}

async function exportSessionMarkdown(full, file) {
  const fd = await fs.promises.open(full, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
  try {
    const st = await fd.stat();
    if (!st.isFile()) {
      const err = new Error('not a session file');
      err.code = 'EINVAL';
      throw err;
    }
    let name = '';
    let firstUser = '';
    const sections = [];
    let totalChars = 0;
    let truncated = false;
    const pushSection = (roleLabel, text) => {
      const trimmed = text.trim();
      if (!trimmed || truncated) return;
      const block = `## ${roleLabel}\n\n${trimmed}`;
      if (totalChars + block.length > MAX_EXPORT_MARKDOWN_CHARS) {
        truncated = true;
        sections.push('_Export truncated due to size limit._');
        return;
      }
      sections.push(block);
      totalChars += block.length;
    };

    const stream = fd.createReadStream({ encoding: 'utf8', autoClose: false });
    const rl = createInterface({ input: stream, crlfDelay: Infinity });
    try {
      for await (const line of rl) {
        if (!line.trim()) continue;
        let obj;
        try { obj = JSON.parse(line); } catch { continue; }
        if (!obj || typeof obj !== 'object') continue;
        if (obj.type === 'session_info' && typeof obj.name === 'string') {
          name = obj.name.trim().slice(0, 120);
        } else if (obj.type === 'message' && obj.message) {
          const role = obj.message.role;
          if (role !== 'user' && role !== 'assistant') continue;
          const txt = extractSessionText(obj.message.content).trim();
          if (!txt) continue;
          if (!firstUser && role === 'user') firstUser = txt.replace(/\s+/g, ' ').slice(0, 60);
          pushSection(role === 'user' ? 'User' : 'Assistant', txt);
        } else if (obj.type === 'custom_message' && obj.customType === 'agy' && obj.display !== false) {
          const txt = extractSessionText(obj.content).trim();
          if (obj.details?.role === 'prompt') {
            const promptText = txt.replace(/^>\s?/, '').trim();
            if (!firstUser && promptText) firstUser = promptText.replace(/\s+/g, ' ').slice(0, 60);
            pushSection('User', promptText);
          } else {
            const replyText = typeof obj.details?.response === 'string' && obj.details.response.trim()
              ? obj.details.response
              : txt;
            pushSection('Assistant', replyText);
          }
        }
      }
    } finally {
      rl.close();
      stream.destroy();
    }

    const dateLabel = new Date(st.mtimeMs).toISOString().slice(0, 10).replace(/-/g, '.');
    const baseStem = file.replace(/\.jsonl$/, '');
    const title = name || firstUser || baseStem;
    const safeName = name
      ? name.replace(/[\\/:*?"<>|\x00-\x1f]/g, '').replace(/\s+/g, '-').replace(/^\.+/, '').slice(0, 80)
      : '';
    const filename = `${safeName || baseStem}.md`;
    const body = sections.length ? sections.join('\n\n---\n\n') : '_No messages in this session._';
    const markdown = `# ${title} (${dateLabel})\n\n${body}\n`;
    return { filename, title, markdown };
  } finally {
    await fd.close();
  }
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

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url || '/', 'http://localhost');
    if (url.pathname.startsWith('/v1/')) return await completion.handle(req, res, url);
    if (appBearer(req)) return jsonRes(res, 403, { error: 'App-only authorization' });
    await handleRequest(req, res, url);
  } catch {
    if (res.headersSent) res.destroy();
    else jsonRes(res, 500, { error: 'request failed' });
  }
});

async function readUsageSummary(daysParam, projectFilter) {
  const empty = () => ({ input: 0, output: 0, cache_read: 0, cache_write: 0, thinking: 0, total: 0, cost: 0, calls: 0 });
  const add = (b, r) => {
    b.input += Number(r.input) || 0;
    b.output += Number(r.output) || 0;
    b.cache_read += Number(r.cache_read) || 0;
    b.cache_write += Number(r.cache_write) || 0;
    b.thinking += Number(r.thinking) || 0;
    b.total += Number(r.total) || 0;
    b.cost += Number(r.cost) || 0;
    b.calls += 1;
  };
  const now = Date.now();
  const dayMs = 86400000;
  const days = daysParam === 'all' ? null : Math.max(1, Math.min(365, parseInt(daysParam || '14', 10) || 14));
  const today = empty();
  const week = empty();
  const all = empty();
  const totals = empty();
  const bySource = {};
  const byProject = {};
  const byModel = {};
  const allProjects = new Set();
  const dailyMap = new Map();

  if (days) {
    for (let i = days - 1; i >= 0; i--) {
      const d = new Date(now - i * dayMs).toISOString().slice(0, 10);
      dailyMap.set(d, { date: d, pi: 0, agy: 0, total: 0, calls: 0, cost: 0 });
    }
  }

  if (!fs.existsSync(USAGE_FILE)) {
    return { days: days ?? 'all', project: projectFilter || '', totals, today, week, all, daily: [...dailyMap.values()], bySource: [], byProject: [], byModel: [], projects: [] };
  }

  const stream = fs.createReadStream(USAGE_FILE, { encoding: 'utf8' });
  const rl = createInterface({ input: stream, crlfDelay: Infinity });
  try {
    for await (const line of rl) {
      if (!line.trim()) continue;
      let r;
      try { r = JSON.parse(line); } catch { continue; }
      const p = String(r.project || 'unknown');
      allProjects.add(p);
      if (projectFilter && p !== projectFilter) continue;

      const ts = Date.parse(r.ts || '');
      const age = Number.isFinite(ts) ? now - ts : Infinity;
      add(all, r);
      if (age <= dayMs) add(today, r);
      if (age <= 7 * dayMs) add(week, r);

      if (days && age > days * dayMs) continue;
      add(totals, r);

      const s = String(r.source || 'unknown');
      const prov = s === 'agy' ? 'agy' : String(r.provider || 'unknown');
      const m = `${prov}/${String(r.model || 'unknown')}`;
      add((bySource[s] ||= empty()), r);
      add((byProject[p] ||= empty()), r);
      add((byModel[m] ||= empty()), r);

      if (Number.isFinite(ts)) {
        const key = new Date(ts).toISOString().slice(0, 10);
        let row = dailyMap.get(key);
        if (!row) {
          row = { date: key, pi: 0, agy: 0, total: 0, calls: 0, cost: 0 };
          dailyMap.set(key, row);
        }
        const t = Number(r.total) || 0;
        if (s === 'agy') row.agy += t;
        else row.pi += t;
        row.total += t;
        row.calls += 1;
        row.cost += Number(r.cost) || 0;
      }
    }
  } finally {
    rl.close();
    stream.destroy();
  }

  const sortMap = (obj) => Object.entries(obj).map(([name, stats]) => ({ name, ...stats })).sort((a, b) => b.total - a.total);
  const daily = [...dailyMap.values()].sort((a, b) => a.date.localeCompare(b.date));
  return {
    days: days ?? 'all',
    project: projectFilter || '',
    totals,
    today,
    week,
    all,
    daily,
    bySource: sortMap(bySource),
    byProject: sortMap(byProject),
    byModel: sortMap(byModel),
    projects: [...allProjects].sort(),
  };
}

async function handleRequest(req, res, url) {

  // Local-only control endpoints
  if (url.pathname.startsWith('/_local/')) {
    return handleLocalControl(req, res, url, {
      auth,
      port: PORT,
      getHealthExtra: () => ({
        version: HUB_VERSION,
        ...checkStaleCode(),
        devices: auth.listSessions().map((s) => ({ id: s.id, label: s.label, pairedAt: s.createdAt })),
        authMode: AUTH_MODE,
      }),
      onRevoke: () => {
        completion.revokeAll();
        logEvent('all sessions revoked');
        for (const s of sessions.values()) {
          for (const sock of s.clients) sock.destroy();
        }
      },
      onCustom: async (creq, cres, curl) => {
        if (curl.pathname === '/_local/clear-devices' && creq.method === 'POST') {
          clearDevices();
          logEvent('devices cleared (hub stopped)');
          for (const s of sessions.values()) {
            for (const sock of s.clients) sock.destroy();
          }
          jsonRes(cres, 200, { ok: true });
          return true;
        }
        return false;
      },
    });
  }

  // Stealth-drop implicit browser favicon paths; serve only content-hashed brand assets.
  if (isImplicitBrandPath(url.pathname)) {
    stealthDrop(req, res, { mode: 'destroy' });
    return;
  }
  if (brandAssets.serve(req, res, url.pathname)) return;

  // Pairing endpoint (GET renders form with zero side effects; POST redeems once)
  if (url.pathname === '/pair') {
    if (req.method !== 'GET' && req.method !== 'POST') return jsonRes(res, 405, { error: 'method not allowed' });
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Cache-Control', 'no-store');
    const t = url.searchParams.get('t') || '';
    const needTotp = needsTotpForPair(req);

    if (req.method === 'GET') {
      if (!t || !auth.hasValidPairToken(t)) {
        logEvent(`pair fail: invalid/expired token (${clientInfo(req)})`);
        res.writeHead(403, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end('<h2>Pairing token invalid or expired</h2><p>Run <code>hihi start</code> on your host to generate a new QR code.</p>');
        return;
      }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(renderTotpPage(t, false, needTotp));
      return;
    }

    if (!isAllowedOrigin(req)) return jsonRes(res, 403, { error: 'invalid origin' });
    let form;
    try { form = await readFormBody(req); } catch { form = new URLSearchParams(); }
    const token = t || (form.get('t') || '').trim();
    const code = (form.get('code') || '').trim();
    const result = auth.redeemPairToken(token, code, req);
    if (!result.ok) {
      logEvent(`pair fail (${result.status}): ${result.error} (${clientInfo(req)})`);
      res.writeHead(result.status, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(renderTotpPage(token, true, needTotp));
      return;
    }
    logEvent(`pair ok (${clientInfo(req)})`);
    res.writeHead(302, {
      Location: '/chat',
      'Set-Cookie': result.cookie,
    });
    res.end();
    return;
  }

  // Passkey login (fixed domain only, unauthenticated entry)
  if (url.pathname === '/auth/passkey/options' && req.method === 'POST') {
    if (!isAllowedOrigin(req)) return jsonRes(res, 403, { error: 'invalid origin' });
    if (!isFixedDomainRequest(req) || auth.state.passkeys.length === 0) {
      return jsonRes(res, 404, { error: 'passkey unavailable' });
    }
    return jsonRes(res, 200, auth.createPasskeyLoginOptions(req));
  }

  if (url.pathname === '/auth/passkey/verify' && req.method === 'POST') {
    if (!isAllowedOrigin(req)) return jsonRes(res, 403, { error: 'invalid origin' });
    if (!isFixedDomainRequest(req) || auth.state.passkeys.length === 0) {
      return jsonRes(res, 404, { error: 'passkey unavailable' });
    }
    let body;
    try { body = await readJsonBody(req); } catch { return jsonRes(res, 400, { error: 'bad json' }); }
    const result = auth.verifyPasskeyLogin(body, req);
    if (!result.ok) return jsonRes(res, result.status, { error: result.error });
    logEvent(`passkey ok (${clientInfo(req)})`);
    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Set-Cookie': result.cookie,
    });
    res.end(JSON.stringify({ ok: true }));
    return;
  }

  const authed = verifyTokenCookie(req.headers.cookie);

  if (['/ui.css', '/ui.js', '/temml.min.js', '/voice.js', '/voice-audio.js', '/pcm-worklet.js'].includes(url.pathname) && req.method === 'GET') {
    if (!authed) return jsonRes(res, 401, { error: 'unauthorized' });
    const source = await fs.promises.readFile(path.join(__dirname, url.pathname.slice(1)));
    const mime = url.pathname.endsWith('.css') ? 'text/css; charset=utf-8' : 'text/javascript; charset=utf-8';
    res.writeHead(200, { 'Content-Type': mime, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
    return res.end(source);
  }

  if (url.pathname.startsWith('/api/voice/')) {
    if (!authed) return jsonRes(res, 401, { error: 'unauthorized' });
    if (!voiceOrigin(req)) return jsonRes(res, 403, { error: 'Voice requires a secure paired origin.' });
    return voiceRequest(req, res, url, authed.did, jsonRes);
  }

  if (url.pathname.startsWith('/api/') && req.method === 'POST' && !url.pathname.startsWith('/api/voice/')) {
    if (!authed) return jsonRes(res, 401, { error: 'unauthorized' });
    if (!isAllowedOrigin(req)) return jsonRes(res, 403, { error: 'invalid origin' });
  }

  if (url.pathname.startsWith('/api/schedules')) {
    if (!authed) return jsonRes(res, 401, { error: 'unauthorized' });
    return handleScheduleRequest(req, res, url, { listWorkspaces: listRemoteContainers, jsonRes, readJsonBody, getStaleStatus: checkStaleCode });
  }

  if (url.pathname === '/schedule' || url.pathname === '/schedule/') {
    if (!authed) {
      res.writeHead(302, { Location: '/chat', 'Cache-Control': 'no-store' });
      res.end();
      return;
    }
    try {
      const html = applyBrandTokens(await fs.promises.readFile(SCHEDULE_UI_FILE, 'utf8'), req);
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Frame-Options': 'DENY' });
      res.end(html);
    } catch {
      res.writeHead(500, { 'Content-Type': 'text/plain' });
      res.end('Missing schedule.html');
    }
    return;
  }

  if (url.pathname === '/api/usage') {
    if (!authed) return jsonRes(res, 401, { error: 'unauthorized' });
    const days = url.searchParams.get('days') || '14';
    const project = url.searchParams.get('project') || '';
    const summary = await readUsageSummary(days, project);
    return jsonRes(res, 200, { ...summary, ...checkStaleCode() });
  }

  if (url.pathname === '/usage' || url.pathname === '/usage/') {
    if (!authed) {
      res.writeHead(302, { Location: '/chat', 'Cache-Control': 'no-store' });
      res.end();
      return;
    }
    try {
      const html = applyBrandTokens(await fs.promises.readFile(USAGE_UI_FILE, 'utf8'), req);
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Frame-Options': 'DENY' });
      res.end(html);
    } catch {
      res.writeHead(500, { 'Content-Type': 'text/plain' });
      res.end('Missing usage.html');
    }
    return;
  }

  if (url.pathname === '/api/sessions') {
    if (!authed) return jsonRes(res, 401, { error: 'unauthorized' });
    const list = await listRemoteContainers();
    return jsonRes(res, 200, { sessions: list.map(({ id, ...item }) => item), importMaxBytes: MAX_IMPORT_BYTES, hubVersion: HUB_VERSION, ...checkStaleCode() });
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
    if (!SESSION_FILE_RE.test(file)) {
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

  if (url.pathname === '/api/chat-sessions/export' && req.method === 'GET') {
    if (!authed) return jsonRes(res, 401, { error: 'unauthorized' });
    const container = url.searchParams.get('container') || '';
    const file = url.searchParams.get('file') || '';
    if (!SESSION_FILE_RE.test(file)) {
      return jsonRes(res, 400, { error: 'invalid session file' });
    }
    const match = await findContainer(container);
    if (!match) return jsonRes(res, 404, { error: 'container not found' });
    try {
      const full = path.join(workspaceDir(match.workspace, '.chat', 'pi'), file);
      const exported = await exportSessionMarkdown(full, file);
      return jsonRes(res, 200, exported);
    } catch (err) {
      if (err?.code === 'ENOENT') return jsonRes(res, 404, { error: 'session not found' });
      if (err?.code === 'ELOOP' || err?.code === 'EINVAL') return jsonRes(res, 400, { error: 'invalid session file' });
      return jsonRes(res, 500, { error: 'export failed' });
    }
  }

  if (url.pathname === '/api/chat-sessions/delete' && req.method === 'POST') {
    if (!authed) return jsonRes(res, 401, { error: 'unauthorized' });
    let body;
    try { body = await readJsonBody(req); } catch { return jsonRes(res, 400, { error: 'bad json' }); }
    const container = String(body.container || '');
    const file = String(body.file || '');
    if (!SESSION_FILE_RE.test(file)) {
      return jsonRes(res, 400, { error: 'invalid session file' });
    }
    const match = await findContainer(container);
    if (!match) return jsonRes(res, 404, { error: 'container not found' });
    try {
      const full = path.join(workspaceDir(match.workspace, '.chat', 'pi'), file);
      const st = await fs.promises.lstat(full);
      if (!st.isFile()) return jsonRes(res, 400, { error: 'invalid session file' });
      const open = openSessions(match.id, file);
      if (open.length) {
        if (body.replaceOpen !== true) return jsonRes(res, 409, { error: 'This chat is open.' });
        const switched = await Promise.all(open.map(s => s.replaceForDeletion(file)));
        if (!switched.every(Boolean)) return jsonRes(res, 409, { error: 'Could not switch chats. Chat not deleted.' });
        const current = await fs.promises.lstat(full);
        if (current.dev !== st.dev || current.ino !== st.ino) return jsonRes(res, 409, { error: 'Chat file changed. Refresh and retry.' });
      }
      if (openSessions(match.id, file).length) return jsonRes(res, 409, { error: 'Chat reopened. Refresh and retry.' });
      await fs.promises.unlink(full);
      logEvent('chat session delete', container);
      return jsonRes(res, 200, { ok: true, file });
    } catch (err) {
      if (err?.code === 'ENOENT') return jsonRes(res, 404, { error: 'session not found' });
      return jsonRes(res, 500, { error: 'delete failed' });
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
      const st = await fs.promises.lstat(target);
      if (!st.isFile()) return jsonRes(res, 400, { error: 'invalid filename' });
      await fs.promises.unlink(target);
      logEvent('import delete', container);
      return jsonRes(res, 200, { ok: true, name: rawName });
    } catch (err) {
      if (err?.code === 'ENOENT') return jsonRes(res, 200, { ok: true, name: rawName });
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
      passkeyCount: auth.state.passkeys.length,
    });
  }

  if (url.pathname === '/api/auth/logout' && req.method === 'POST') {
    if (!authed) return jsonRes(res, 401, { error: 'unauthorized' });
    auth.revokeSession(req);
    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Set-Cookie': auth.buildClearSessionCookie(req),
    });
    res.end(JSON.stringify({ ok: true }));
    return;
  }

  if (url.pathname === '/api/passkey/reg-options' && req.method === 'POST') {
    if (!authed) return jsonRes(res, 401, { error: 'unauthorized' });
    if (!isFixedDomainRequest(req)) return jsonRes(res, 400, { error: 'fixed domain required' });
    return jsonRes(res, 200, auth.createPasskeyRegistrationOptions(req));
  }

  if (url.pathname === '/api/passkey/reg-verify' && req.method === 'POST') {
    if (!authed) return jsonRes(res, 401, { error: 'unauthorized' });
    if (!isFixedDomainRequest(req)) return jsonRes(res, 400, { error: 'fixed domain required' });
    let body;
    try { body = await readJsonBody(req); } catch { return jsonRes(res, 400, { error: 'bad json' }); }
    const result = auth.verifyPasskeyRegistration(body, req);
    if (!result.ok) return jsonRes(res, result.status, { error: result.error });
    return jsonRes(res, 200, { ok: true, passkeyCount: auth.state.passkeys.length });
  }

  if (url.pathname === '/') {
    if (isDirectLocalhost(req)) {
      res.writeHead(302, { Location: '/chat', 'Cache-Control': 'no-store' });
      res.end();
      return;
    }
    // Drop unlinked root requests so Cloudflare returns 502 Bad Gateway.
    stealthDrop(req, res, { mode: 'destroy' });
    return;
  }

  if (url.pathname === '/chat' || url.pathname === '/chat/') {
    if (!authed) {
      const canPasskey = isFixedDomainRequest(req) && auth.state.passkeys.length > 0;
      const origin = requestOrigin(req);
      res.writeHead(401, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="theme-color" content="#0d1117"><meta name="apple-mobile-web-app-capable" content="yes"><meta name="mobile-web-app-capable" content="yes"><meta name="apple-mobile-web-app-status-bar-style" content="default"><meta name="apple-mobile-web-app-title" content="hihi"><link rel="icon" type="image/svg+xml" href="${ICON_SVG_URL}"><link rel="apple-touch-icon" href="${ICON_PNG_URL}"><link rel="manifest" href="${MANIFEST_URL}"><meta name="description" content="Private remote workspace for hihi chat, schedule and usage."><meta property="og:type" content="website"><meta property="og:site_name" content="hihi remote"><meta property="og:title" content="hihi remote"><meta property="og:description" content="Private remote workspace for hihi chat, schedule and usage."><meta property="og:image" content="${origin}${OG_IMAGE_URL}"><meta property="og:image:type" content="image/png"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630"><meta property="og:image:alt" content="hihi remote — chat, schedule and usage."><meta name="twitter:card" content="summary_large_image"><meta name="twitter:title" content="hihi remote"><meta name="twitter:description" content="Private remote workspace for hihi chat, schedule and usage."><meta name="twitter:image" content="${origin}${OG_IMAGE_URL}"><meta name="twitter:image:alt" content="hihi remote — chat, schedule and usage."><title>hihi remote</title>
<style>*{box-sizing:border-box}body{font-family:system-ui,sans-serif;background:#0d1117;color:#e6edf3;display:grid;place-items:center;min-height:100dvh;margin:0;padding:24px;text-align:center}code{background:#161b22;padding:3px 7px;border-radius:6px}.pk-btn{margin-top:14px;background:#c084fc;color:#0d1117;border:none;border-radius:8px;padding:10px 18px;font-size:15px;font-weight:600;cursor:pointer}#pkErr{color:#f85149;font-size:13px;margin-top:8px}</style></head><body>
<div><h2>hihi remote</h2><p>${canPasskey ? 'Device not paired. Sign in with Passkey or scan the QR code from <code>hihi start</code>.' : 'Device not paired. Run <code>hihi start</code> and scan the QR code.'}</p>${canPasskey ? `<button id="pkBtn" class="pk-btn">Sign in with Passkey</button><p id="pkErr"></p>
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
</script>` : ''}</div></body></html>`);
      return;
    }
    try {
      const html = getUiHtml(req);
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store',
        'Permissions-Policy': 'microphone=(self), camera=()', 'X-Frame-Options': 'DENY' });
      res.end(html);
    } catch {
      res.writeHead(500, { 'Content-Type': 'text/plain' });
      res.end('Missing ui.html');
    }
    return;
  }

  if (isDirectLocalhost(req)) {
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('Not found');
    return;
  }
  req.socket.destroy();
}

server.on('upgrade', (req, socket, head) => {
  socket.on('error', () => socket.destroy());
  if (appBearer(req)) return socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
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
      const reqHost = String(req.headers.host || '').split(':')[0].toLowerCase();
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

  const rawTab = url.searchParams.get('tab') || '';
  const tab = /^[a-zA-Z0-9_-]{1,48}$/.test(rawTab) ? rawTab : '';
  const sessionKey = tab ? `${container}:${tab}` : container;
  // Drop stale sessions if this container name was replaced with a new ID.
  for (const [k, s] of sessions.entries()) {
    if (s.containerName === container && s.id !== match.id) {
      for (const old of s.clients) old.destroy();
      s.proc?.kill();
      sessions.delete(k);
    }
  }
  let session = sessions.get(sessionKey);
  if (!session) {
    session = new PiSession(sessionKey, container, match.id, match.workspace);
    sessions.set(sessionKey, session);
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
        if (session.replacement && !parsed.type?.startsWith('get_') && parsed.type !== 'abort') {
          wsSend(socket, JSON.stringify({ type: 'response', command: parsed.type, id: parsed.id, success: false, error: 'Switching chats. Please retry.' }));
          return;
        }
        if (parsed.type === 'hub_reload') {
          session.reload(typeof parsed.id === 'string' ? parsed.id : `reload-${Date.now()}`);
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
        session.sendCommand(parsed);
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
  completion.close();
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
