// ---
// name: schedules.mjs
// description: Authenticated Remote API bridge to host schedule/schedule.sh (launchd / cron).
// version: 1.2.0
// updated: 2026.12.28
// ---
import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { execWorkspace } from '../hub/sandbox.mjs';

const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SCHEDULE_SH = path.join(__dirname, '..', 'schedule', 'schedule.sh');
const CFG_DIR = process.env.HIHI_CFG_DIR || path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'hihi');
const STATE_DIR = process.env.HIHI_STATE_DIR || path.join(process.env.XDG_STATE_HOME || path.join(os.homedir(), '.local', 'state'), 'hihi');
const SCHED_CFG_DIR = path.join(CFG_DIR, 'schedules');
const SCHED_STATE_DIR = path.join(STATE_DIR, 'schedules');
const ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,47}$/;
const MODEL_RE = /^[a-zA-Z0-9][a-zA-Z0-9_./:+-]{0,159}$/;
const MAX_PROMPT_BYTES = 128 * 1024;
const MAX_OUTPUT_BYTES = 256 * 1024;
const modelsCache = new Map(); // containerId -> { at, models }

function parseModelList(stdout) {
  const seen = new Set();
  for (const line of String(stdout || '').split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || /^provider\s+model\b/i.test(trimmed)) continue;
    const cols = trimmed.split(/\s+/);
    if (cols.length >= 2) {
      const id = `${cols[0]}/${cols[1]}`;
      if (MODEL_RE.test(id)) seen.add(id);
    }
  }
  return [...seen].sort();
}

function listModelsInContainer(containerId) {
  const cached = modelsCache.get(containerId);
  if (cached && Date.now() - cached.at < 60_000) return Promise.resolve(cached.models);
  return new Promise((resolve) => {
    let out = '';
    let done = false;
    const child = execWorkspace(containerId, ['pi', '--list-models'], { stdio: ['ignore', 'pipe', 'ignore'], timeout: 10_000 });
    const finish = (models) => {
      if (done) return;
      done = true;
      if (models.length) modelsCache.set(containerId, { at: Date.now(), models });
      resolve(models);
    };
    child.stdout?.on('data', (chunk) => {
      if (out.length < 512 * 1024) out += chunk.toString('utf8');
    });
    child.once('error', () => finish([]));
    child.once('close', (code) => finish(code === 0 ? parseModelList(out) : []));
  });
}

function resolveHihiBin() {
  if (process.env.HIHI_BIN && fs.existsSync(process.env.HIHI_BIN)) return process.env.HIHI_BIN;
  const installed = path.join(os.homedir(), '.local', 'bin', 'hihi');
  if (fs.existsSync(installed)) return installed;
  return path.join(__dirname, '..', 'hihi');
}

function scheduleEnv() {
  return {
    PATH: process.env.PATH || '/usr/local/bin:/usr/bin:/bin',
    HOME: process.env.HOME || os.homedir(),
    HIHI_CFG_DIR: CFG_DIR,
    HIHI_STATE_DIR: STATE_DIR,
    HIHI_BIN: resolveHihiBin(),
    HIHI_OWNER: process.env.HIHI_OWNER || '',
  };
}

function parseKvFile(file) {
  const out = {};
  try {
    const raw = fs.readFileSync(file, 'utf8');
    for (const line of raw.split('\n')) {
      const idx = line.indexOf('=');
      if (idx <= 0) continue;
      out[line.slice(0, idx)] = line.slice(idx + 1).replace(/\r$/, '');
    }
  } catch {}
  return out;
}

function readConf(id) {
  if (!ID_RE.test(id)) return null;
  const file = path.join(SCHED_CFG_DIR, `${id}.conf`);
  const st = fs.lstatSync(file, { throwIfNoEntry: false });
  if (!st || !st.isFile()) return null;
  const kv = parseKvFile(file);
  if (kv.ID !== id) return null;
  return {
    id,
    schedule: kv.SCHEDULE || '',
    project: kv.PROJECT_DIR || '',
    promptFile: kv.PROMPT_FILE || '',
    vpn: kv.VPN || '',
    model: kv.MODEL || '',
    out: kv.OUT || '',
    notify: kv.NOTIFY === '1',
    enabled: kv.ENABLED !== '0',
    created: kv.CREATED || '',
  };
}

function readRunState(id) {
  const lockRun = path.join(SCHED_STATE_DIR, `${id}.lock`, 'run');
  let running = false;
  let startedAt = 0;
  try {
    const [pidStr, tsStr] = fs.readFileSync(lockRun, 'utf8').trim().split(/\s+/);
    const pid = Number(pidStr);
    startedAt = Number(tsStr) || 0;
    if (Number.isInteger(pid) && pid > 0) {
      try {
        process.kill(pid, 0);
        running = true;
      } catch {}
    }
  } catch {}
  const last = parseKvFile(path.join(SCHED_STATE_DIR, `${id}.last`));
  return {
    running,
    startedAt,
    lastRun: last.LAST_RUN || '',
    lastExit: last.LAST_EXIT !== undefined && last.LAST_EXIT !== '' ? Number(last.LAST_EXIT) : null,
    durationSec: last.DURATION_SEC !== undefined && last.DURATION_SEC !== '' ? Number(last.DURATION_SEC) : null,
  };
}

export function listSchedules() {
  if (!fs.existsSync(SCHED_CFG_DIR)) return [];
  const tasks = [];
  for (const name of fs.readdirSync(SCHED_CFG_DIR).sort()) {
    if (!name.endsWith('.conf')) continue;
    const id = name.slice(0, -5);
    const cfg = readConf(id);
    if (!cfg) continue;
    tasks.push({ ...cfg, ...readRunState(id) });
  }
  return tasks;
}

function readPromptSafe(cfg) {
  if (!cfg.promptFile) return '';
  try {
    const st = fs.lstatSync(cfg.promptFile);
    if (!st.isFile() || st.size > MAX_PROMPT_BYTES) return '';
    return fs.readFileSync(cfg.promptFile, 'utf8');
  } catch {
    return '';
  }
}

export async function runScheduleCli(args, { cwd, timeout = 15_000 } = {}) {
  return execFileAsync(SCHEDULE_SH, args, {
    cwd: cwd || os.homedir(),
    env: scheduleEnv(),
    timeout,
    maxBuffer: 1024 * 1024,
  });
}

function sanitizeOut(out) {
  const s = String(out || '').trim();
  if (!s) return '';
  if (s.includes('\0') || s.includes('\n') || s.includes('\r')) return null;
  if (s.startsWith('/') || s.split('/').some((seg) => seg === '..')) return null;
  return s;
}

function stripAnsi(s) {
  return String(s || '').replace(/\x1b\[[0-9;]*m/g, '');
}

function expandOutDate(template, date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return String(template || '')
    .replaceAll('%Y', String(date.getFullYear()))
    .replaceAll('%y', String(date.getFullYear()).slice(-2))
    .replaceAll('%m', pad(date.getMonth() + 1))
    .replaceAll('%d', pad(date.getDate()))
    .replaceAll('%H', pad(date.getHours()))
    .replaceAll('%M', pad(date.getMinutes()))
    .replaceAll('%S', pad(date.getSeconds()));
}

function readOutputSafe(cfg) {
  if (!cfg.out || !cfg.project) return { status: 404, error: 'No output file configured.' };
  const last = parseKvFile(path.join(SCHED_STATE_DIR, `${cfg.id}.last`));
  const candidates = [];
  if (last.LAST_RUN) {
    const parsed = new Date(last.LAST_RUN.replace(' ', 'T'));
    if (!Number.isNaN(parsed.getTime())) candidates.push(expandOutDate(cfg.out, parsed));
  }
  candidates.push(expandOutDate(cfg.out, new Date()));

  let realProj;
  try { realProj = fs.realpathSync(cfg.project); }
  catch { return { status: 404, error: 'Project directory not found.' }; }

  for (const candidate of candidates) {
    const resolved = path.isAbsolute(candidate) ? candidate : path.resolve(cfg.project, candidate);
    const lst = fs.lstatSync(resolved, { throwIfNoEntry: false });
    if (!lst) continue;
    if (!lst.isFile() || lst.isSymbolicLink()) return { status: 403, error: 'Unsafe output file path.' };
    let realTarget;
    try { realTarget = fs.realpathSync(resolved); }
    catch { continue; }
    if (!realTarget.startsWith(realProj + path.sep)) return { status: 403, error: 'Output path escapes project directory.' };
    const fd = fs.openSync(realTarget, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
    try {
      const st = fs.fstatSync(fd);
      if (!st.isFile()) return { status: 403, error: 'Output is not a regular file.' };
      const limit = Math.min(st.size, MAX_OUTPUT_BYTES);
      const buf = Buffer.alloc(limit);
      const bytesRead = fs.readSync(fd, buf, 0, limit, 0);
      return {
        status: 200,
        id: cfg.id,
        path: path.relative(realProj, realTarget),
        truncated: st.size > MAX_OUTPUT_BYTES,
        text: buf.toString('utf8', 0, bytesRead),
      };
    } finally {
      fs.closeSync(fd);
    }
  }
  return { status: 404, error: 'Output file not generated yet.' };
}

export async function handleScheduleRequest(req, res, url, { listWorkspaces, jsonRes, readJsonBody }) {
  if (url.pathname === '/api/schedules' && req.method === 'GET') {
    const ws = await listWorkspaces();
    const workspaces = ws.map((w) => ({ name: w.name, workspace: w.workspace, title: w.title, workspaceDisplay: w.workspaceDisplay }));
    return jsonRes(res, 200, { tasks: listSchedules(), workspaces });
  }

  if (url.pathname === '/api/schedules/models' && req.method === 'GET') {
    const project = url.searchParams.get('project') || '';
    const active = await listWorkspaces();
    const match = (project && active.find((w) => w.workspace === project)) || active[0];
    if (!match?.id) return jsonRes(res, 200, { models: [] });
    return jsonRes(res, 200, { models: await listModelsInContainer(match.id) });
  }

  if (url.pathname === '/api/schedules/get' && req.method === 'GET') {
    const id = url.searchParams.get('id') || '';
    const cfg = readConf(id);
    if (!cfg) return jsonRes(res, 404, { error: 'Schedule not found.' });
    return jsonRes(res, 200, { ...cfg, ...readRunState(id), prompt: readPromptSafe(cfg) });
  }

  if (url.pathname === '/api/schedules/logs' && req.method === 'GET') {
    const id = url.searchParams.get('id') || '';
    if (!readConf(id)) return jsonRes(res, 404, { error: 'Schedule not found.' });
    const args = ['logs', id, '-n', '120'];
    if (url.searchParams.get('debug') === '1') args.push('--debug');
    try {
      const { stdout } = await runScheduleCli(args, { timeout: 5000 });
      return jsonRes(res, 200, { id, text: stripAnsi(stdout) });
    } catch (err) {
      const msg = stripAnsi(err?.stderr || '').trim();
      return jsonRes(res, 200, { id, text: msg || 'No logs yet.' });
    }
  }

  if (url.pathname === '/api/schedules/output' && req.method === 'GET') {
    const id = url.searchParams.get('id') || '';
    const cfg = readConf(id);
    if (!cfg) return jsonRes(res, 404, { error: 'Schedule not found.' });
    const result = readOutputSafe(cfg);
    if (result.status !== 200) return jsonRes(res, result.status, { error: result.error });
    return jsonRes(res, 200, { id: result.id, path: result.path, truncated: result.truncated, text: result.text });
  }

  if (url.pathname === '/api/schedules/save' && req.method === 'POST') {
    let body;
    try {
      body = await readJsonBody(req, MAX_PROMPT_BYTES + 16 * 1024);
    } catch {
      return jsonRes(res, 400, { error: 'Invalid or oversized JSON body.' });
    }
    const id = String(body.id || '').trim();
    const schedule = String(body.schedule || '').trim();
    const prompt = String(body.prompt || '');
    const project = String(body.project || '').trim();
    const model = String(body.model || '').trim();
    const out = sanitizeOut(body.out);
    const notify = Boolean(body.notify);

    if (id && !ID_RE.test(id)) return jsonRes(res, 400, { error: 'Invalid schedule ID (letters, digits, _ or -).' });
    if (!schedule || /[\r\n\0]/.test(schedule) || schedule.length > 80) return jsonRes(res, 400, { error: 'Invalid schedule expression.' });
    if (!prompt.trim() || Buffer.byteLength(prompt) > MAX_PROMPT_BYTES) return jsonRes(res, 400, { error: 'Prompt is required (max 128 KiB).' });
    if (model && !MODEL_RE.test(model)) return jsonRes(res, 400, { error: 'Invalid model identifier.' });
    if (out === null) return jsonRes(res, 400, { error: 'Output path must be relative to the project without "..".' });

    const existing = id ? readConf(id) : null;
    const active = await listWorkspaces();
    const allowedProjects = new Set(active.map((w) => w.workspace));
    if (existing?.project) allowedProjects.add(existing.project);
    if (!project || !allowedProjects.has(project)) {
      return jsonRes(res, 403, { error: 'Project must match an active Remote workspace or existing schedule.' });
    }

    // If prompt looks like a path, ensure schedule.sh treats it as inline text rather than reading a host file.
    const args = ['add', schedule];
    const inlineFile = existing && existing.promptFile === path.join(SCHED_CFG_DIR, `${id}.prompt.md`);
    let promptArg = prompt.trim();
    if (!inlineFile && existing?.promptFile && fs.existsSync(existing.promptFile)) {
      const realProj = fs.realpathSync(project);
      const realPrompt = fs.realpathSync(existing.promptFile);
      if (realPrompt.startsWith(realProj + path.sep) && !fs.lstatSync(existing.promptFile).isSymbolicLink()) {
        fs.writeFileSync(existing.promptFile, prompt, 'utf8');
        promptArg = existing.promptFile;
      }
    }
    if (promptArg !== existing?.promptFile && (/^(\.\/|\.\.\/|\/|~\/)/.test(promptArg) || (!/\s/.test(promptArg) && promptArg.endsWith('.md')))) {
      promptArg = ' ' + promptArg;
    }
    args.push(promptArg);
    if (id) args.push('--name', id);
    if (model) args.push('--model', model);
    if (out) args.push('--out', out);
    if (notify) args.push('--notify');

    try {
      const { stdout } = await runScheduleCli(args, { cwd: project });
      const matched = stripAnsi(stdout).match(/scheduled\s+([a-zA-Z0-9_-]+)/);
      return jsonRes(res, 200, { ok: true, id: matched?.[1] || id });
    } catch (err) {
      return jsonRes(res, 400, { error: stripAnsi(err?.stderr || err?.message || 'Failed to save schedule.').trim() });
    }
  }

  if (url.pathname === '/api/schedules/action' && req.method === 'POST') {
    let body;
    try {
      body = await readJsonBody(req, 4096);
    } catch {
      return jsonRes(res, 400, { error: 'Invalid JSON body.' });
    }
    const action = String(body.action || '');
    if (action === 'sync') {
      try {
        await runScheduleCli(['sync']);
        return jsonRes(res, 200, { ok: true });
      } catch (err) {
        return jsonRes(res, 400, { error: stripAnsi(err?.stderr || err?.message || 'Sync failed.').trim() });
      }
    }
    const id = String(body.id || '').trim();
    if (!readConf(id)) return jsonRes(res, 404, { error: 'Schedule not found.' });
    if (action === 'run') {
      const child = spawn(SCHEDULE_SH, ['run', id], { env: scheduleEnv(), stdio: 'ignore', detached: true });
      child.unref();
      return jsonRes(res, 202, { ok: true, id });
    }
    if (!['pause', 'resume', 'rm'].includes(action)) {
      return jsonRes(res, 400, { error: 'Unknown schedule action.' });
    }
    try {
      await runScheduleCli([action, id]);
      return jsonRes(res, 200, { ok: true, id });
    } catch (err) {
      return jsonRes(res, 400, { error: stripAnsi(err?.stderr || err?.message || 'Action failed.').trim() });
    }
  }

  return jsonRes(res, 404, { error: 'Not found.' });
}
