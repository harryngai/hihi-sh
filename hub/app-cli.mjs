// ---
// name: app-cli.mjs
// description: Per-folder /v1/ completions CLI (hihi api & hihi setup api) and workspace dev.
// version: 2.3.5
// updated: 2026.12.30
// ---
import { execFile, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import { constants } from 'node:os';
import path from 'node:path';
import readline from 'node:readline/promises';
import { text } from 'node:stream/consumers';
import { parseArgs, promisify } from 'node:util';
import { createCompletionHandler, openAppStore } from './app.mjs';
import { AppError, bounded, fail, findWorkspace, jsonRes, validName, workspaces } from './sandbox.mjs';

const execFileAsync = promisify(execFile);
const workspace = Boolean(process.env.HIHI_CONTAINER);
const stateDir = process.env.HIHI_STATE_DIR;
const shareDir = process.env.HIHI_SHARE_DIR || '';
const port = Number(process.env.HIHI_REMOTE_PORT || 8765);
const cfUrl = String(process.env.HIHI_CF_URL || '').trim().replace(/\/+$/, '');
const MODEL_RE = /^[\w.-]+\/.+/;
const KEY_RE = /^hihi_v1_[A-Za-z0-9_-]{43}$/;
const QUICK_URL_RE = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/i;

const managedKeyFile = (name) => path.join(stateDir, 'apps', 'keys', `${name}.key`);
const tunnelDir = () => path.join(stateDir, 'apps', 'tunnels');
const tunnelPidFile = (name) => path.join(tunnelDir(), `${name}.pid`);
const tunnelLogFile = (name) => path.join(tunnelDir(), `${name}.log`);
const defaultFolderName = () => {
  const base = path.basename(process.cwd()).replace(/[^a-zA-Z0-9_-]+/g, '-').replace(/^[^a-zA-Z0-9]+/, '').slice(0, 48);
  return validName(base) ? base : 'api';
};
const shortPath = (p) => {
  const home = process.env.HOME || '';
  return home && p.startsWith(home + '/') ? `~/${p.slice(home.length + 1)}` : p;
};

const useColor = (stream = process.stdout) => Boolean(stream.isTTY && !process.env.NO_COLOR && process.env.TERM !== 'dumb');
const paint = (code, s, stream = process.stdout) => (useColor(stream) ? `\x1b[1;${code}m${s}\x1b[0m` : s);

function help() {
  const width = Number(process.env.COLUMNS) || process.stdout.columns || 80;
  const ink = (code, s) => paint(code, s);
  const section = (title) => console.log('\n' + ink(36, title));
  const row = (usage, detail) => {
    const column = width >= 72 ? 36 : 22;
    const fits = usage.length + 4 <= column && column + detail.length < width;
    const left = fits ? usage.padEnd(column - 2) : usage + (usage.startsWith(' ') ? '\n      ' : '\n    ');
    const label = left.replace(/^[a-z]+|--[\w-]+/g, (word) => ink(word.startsWith('--') ? 33 : 32, word));
    console.log(`  ${label}${detail}`);
  };

  const scope = workspace ? '[workspace]' : '[host]';
  console.log(`${ink(35, 'hihi api')}  ${ink(36, scope)}${width < 56 ? '\n' : '  '}OpenAI /v1/ completions via Pi`);
  console.log(`Usage: ${ink(32, 'hihi api')} [command] [options]`);

  if (workspace) {
    section('Develop & test');
    row('dev --model P/M -- CMD ...', 'Run with temporary /v1/ and key');
    row('ask [--stream|--json]', 'Send a prompt from stdin');
    section('Try it');
    const example = ['echo "Hi" | hihi api dev', '--model provider/model', '-- hihi api ask'];
    console.log('  ' + ink(32, example.join(width > example.join(' ').length + 2 ? ' ' : ' \\\n    ')));
    console.log('');
    return;
  }

  section('Commands');
  row('hihi api', 'Start /v1/ API for this folder');
  row('  --model P/M', 'Lock exact provider/model');
  row('  --persona TEXT', 'Optional system instructions');
  row('  --tunnel', 'Use named or Hub quick tunnel');
  row('  --quick-tunnel', 'Override named with trycloudflare');
  row('  --no-tunnel', 'Localhost only (disable tunnel)');
  row('ask [name] [prompt]', 'Test /v1/chat/completions');
  row('  --stream | --json', 'Stream SSE or print raw JSON');
  row('ls [--json]', 'List configured API keys');
  row('key [name] [--path]', 'Print raw key (or file path)');

  section('Setup & revoke');
  row('hihi setup api [host]', 'Configure model, key & hostname');
  row('  --tunnel | --quick-tunnel', 'Enable named or quick tunnel');
  row('  --no-tunnel', 'Disable tunnel (keep key)');
  row('hihi setup api revoke [name|--all]', 'Revoke API key(s)');

  section('Try it');
  const tryCmd = ['hihi api', '&& hihi api ask "Hello"'];
  console.log('  ' + ink(32, tryCmd.join(width > tryCmd.join(' ').length + 2 ? ' ' : ' \\\n    ')));
  console.log('');
}

function options(args, strings, flags) {
  const spec = {};
  for (const key of strings) spec[key] = { type: 'string' };
  for (const key of flags) spec[key] = { type: 'boolean' };
  try {
    const { tokens, values } = parseArgs({ args, options: spec, tokens: true });
    if (tokens.length === Object.keys(values).length) return values;
  } catch {}
  fail('Invalid options. See hihi api help.');
}

const name = (s) => (validName(s) ? s : fail('Invalid name. Use 1-48 ASCII letters, digits, _ or -.'));
const stdin = async (limit) =>
  (await text(bounded(process.stdin, limit, 'Input too large.'))).trim() || fail('Expected text on stdin.');

function readKey(file) {
  if (!file) fail('No key configured. Run hihi api in this folder.');
  let fd;
  try {
    fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
    const st = fs.fstatSync(fd);
    if (!st.isFile() || st.uid !== process.getuid() || (st.mode & 0o077) || st.size > 100) {
      fail('Use a private hihi API key file (mode 0600).');
    }
    const key = fs.readFileSync(fd, 'utf8').trim();
    if (!KEY_RE.test(key)) fail('Invalid hihi API key format.');
    return key;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

function writePrivateKey(file, token) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const fd = fs.openSync(file, 'wx', 0o600);
  try {
    fs.writeFileSync(fd, token + '\n');
  } finally {
    fs.closeSync(fd);
  }
}

function createKey(db, deviceName, file, grant) {
  const token = 'hihi_v1_' + randomBytes(32).toString('base64url');
  writePrivateKey(file, token);
  try {
    if (!db.pair(deviceName, token, { ...grant, keyFile: file })) {
      fail(`API key '${deviceName}' already exists. Revoke it first with: hihi setup api revoke ${deviceName}`);
    }
  } catch (err) {
    fs.rmSync(file, { force: true });
    throw err;
  }
  return token;
}

async function resolveFolderContainer() {
  const list = await workspaces(undefined, { fresh: true });
  const match = list.find((item) => item.workspace === process.cwd());
  if (match) return match;
  if (!list.length) fail('No running container for this folder. Start it with: hihi remote');
  fail('No running container for this folder. Run: hihi remote');
}

async function ensureHub() {
  const healthUrl = `http://127.0.0.1:${port}/_local/health`;
  const ok = await fetch(healthUrl, { signal: AbortSignal.timeout(1500) }).then((r) => r.ok, () => false);
  if (ok) return;
  const remoteSh = shareDir ? path.join(shareDir, 'remote', 'remote.sh') : '';
  if (!remoteSh || !fs.existsSync(remoteSh)) {
    fail('Hub is not running. Start it with: hihi start');
  }
  await execFileAsync(remoteSh, ['_ensure'], {
    env: { ...process.env, HIHI_INTERNAL: '1', HIHI_STATE_DIR: stateDir },
    timeout: 15_000,
  });
}

function readHubQuickUrl() {
  try {
    const raw = fs.readFileSync(path.join(stateDir, 'cf.url'), 'utf8').trim().replace(/\/+$/, '');
    return /^https:\/\/[a-z0-9-]+\.trycloudflare\.com$/i.test(raw) ? raw : '';
  } catch {
    return '';
  }
}

async function isOwnedCloudflared(pid) {
  if (!Number.isInteger(pid) || pid <= 1) return false;
  try {
    const { stdout } = await execFileAsync('ps', ['-p', String(pid), '-o', 'command='], { timeout: 2000 });
    return stdout.includes('cloudflared tunnel --no-autoupdate');
  } catch {
    return false;
  }
}

async function stopQuickTunnel(appName) {
  const pf = tunnelPidFile(appName);
  if (!fs.existsSync(pf)) return;
  const pid = Number(fs.readFileSync(pf, 'utf8').trim());
  if (await isOwnedCloudflared(pid)) {
    try { process.kill(pid, 'SIGTERM'); } catch {}
  }
  fs.rmSync(pf, { force: true });
}

function findExecutable(bin) {
  for (const dir of (process.env.PATH || '').split(path.delimiter)) {
    if (!dir) continue;
    const candidate = path.join(dir, bin);
    try {
      fs.accessSync(candidate, fs.constants.X_OK);
      return candidate;
    } catch {}
  }
  return null;
}

async function startQuickTunnel(appName) {
  await stopQuickTunnel(appName);
  const cloudflaredBin = findExecutable('cloudflared');
  if (!cloudflaredBin) fail('cloudflared is required for --quick-tunnel.');
  fs.mkdirSync(tunnelDir(), { recursive: true, mode: 0o700 });
  const lf = tunnelLogFile(appName);
  fs.rmSync(lf, { force: true });
  const out = fs.openSync(lf, 'a', 0o600);
  const child = spawn(cloudflaredBin, ['tunnel', '--no-autoupdate', '--url', `http://127.0.0.1:${port}`], {
    stdio: ['ignore', out, out],
    detached: true,
  });
  fs.closeSync(out);
  child.unref();
  fs.writeFileSync(tunnelPidFile(appName), `${child.pid}\n`, { mode: 0o600 });
  for (let i = 0; i < 60; i++) {
    await new Promise((r) => setTimeout(r, 250));
    if (child.exitCode !== null) break;
    try {
      const m = QUICK_URL_RE.exec(fs.readFileSync(lf, 'utf8'));
      if (m) return m[0];
    } catch {}
  }
  await stopQuickTunnel(appName);
  fail('Timed out waiting for trycloudflare.com URL.');
}

function resolveTunnelFlags(o, fallback) {
  const picked = [o.tunnel, o['no-tunnel'], o['quick-tunnel']].filter(Boolean).length;
  if (picked > 1) fail('Choose only one of --tunnel, --no-tunnel or --quick-tunnel.');
  if (o['no-tunnel']) return { tunnel: false, quickTunnel: false, quickUrl: '' };
  if (o['quick-tunnel']) return { tunnel: true, quickTunnel: true };
  if (o.tunnel) return { tunnel: true, quickTunnel: false, quickUrl: '' };
  return fallback;
}

function resolveApp(db, explicitName) {
  if (explicitName) {
    const entry = db.get(name(explicitName));
    return entry || fail(`API key '${explicitName}' not found. Run: hihi api ls`);
  }
  const byDir = db.findByFolder(process.cwd());
  return byDir || fail('No API configured for this folder. Run: hihi api');
}

async function runChild(command, url, keyFile) {
  const env = { HIHI_APP_URL: url, HIHI_APP_KEY_FILE: keyFile };
  for (const key of ['HOME', 'PATH', 'LANG', 'TERM', 'HIHI_CONTAINER']) {
    if (process.env[key]) env[key] = process.env[key];
  }
  const child = spawn(command[0], command.slice(1), { env, stdio: 'inherit' });
  let timer;
  const stop = (signal) => {
    child.kill(signal);
    timer ??= setTimeout(() => child.kill('SIGKILL'), 2000);
  };
  const signals = ['SIGINT', 'SIGTERM', 'SIGHUP'];
  for (const s of signals) process.on(s, stop);
  try {
    const [code, signal] = await once(child, 'exit');
    process.exitCode = code ?? 128 + constants.signals[signal];
  } finally {
    clearTimeout(timer);
    for (const s of signals) process.off(s, stop);
  }
}

async function dev(command, grant) {
  const completion = createCompletionHandler(':memory:', { workspacePi: true });
  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url || '/', 'http://localhost');
      if (url.pathname.startsWith('/v1/')) return await completion.handle(req, res, url);
      jsonRes(res, 404, { error: { message: 'Not found.', type: 'invalid_request_error', code: 'not_found' } });
    } catch {
      if (res.headersSent) res.destroy();
      else jsonRes(res, 500, { error: { message: 'Request failed.', type: 'server_error', code: 'runtime_error' } });
    }
  });
  let dir;
  try {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const url = `http://127.0.0.1:${server.address().port}`;
    dir = fs.mkdtempSync('/tmp/hihi-app-');
    createKey(completion.storage(), 'dev', dir + '/dev.key', grant);
    await runChild(command, url, dir + '/dev.key');
  } finally {
    server.close();
    server.closeAllConnections();
    completion.close();
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  }
}

async function askCommand(db, restArgs) {
  let parsed;
  try {
    parsed = parseArgs({
      args: restArgs,
      options: {
        stream: { type: 'boolean' },
        json: { type: 'boolean' },
      },
      allowPositionals: true,
    });
  } catch {
    fail('Usage: hihi api ask [name] [prompt] [--stream | --json]');
  }
  const o = parsed.values;
  const pos = parsed.positionals;

  let keyFile = process.env.HIHI_APP_KEY_FILE;
  let prompt = '';
  const baseUrl = (process.env.HIHI_APP_URL || `http://127.0.0.1:${port}`).replace(/\/+$/, '').replace(/\/v1$/, '');

  if (workspace) {
    prompt = pos.length ? pos.join(' ') : await stdin(32 * 1024);
  } else {
    let targetApp = null;
    if (pos.length >= 2 && db.get(pos[0])) {
      targetApp = db.get(pos[0]);
      prompt = pos.slice(1).join(' ');
    } else if (pos.length === 1 && db.get(pos[0]) && !process.stdin.isTTY) {
      targetApp = db.get(pos[0]);
      prompt = await stdin(32 * 1024);
    } else {
      targetApp = db.findByFolder(process.cwd());
      prompt = pos.length ? pos.join(' ') : await stdin(32 * 1024);
    }
    if (!targetApp) fail('No API configured here. Run: hihi api');
    keyFile = targetApp.keyFile || managedKeyFile(targetApp.name);
  }
  if (!prompt.trim()) fail('Expected prompt text or stdin.');

  const key = readKey(keyFile);
  const res = await fetch(`${baseUrl}/v1/chat/completions`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ messages: [{ role: 'user', content: prompt }], stream: Boolean(o.stream) }),
    signal: AbortSignal.timeout(130_000),
    redirect: 'error',
  });
  if (!res.ok) {
    let msg = `HTTP ${res.status}`;
    try {
      const err = await res.json();
      if (err?.error?.message) msg += `: ${err.error.message}`;
    } catch {}
    fail(`Request rejected (${msg}).`);
  }
  const clean = (s) => s.replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, '');
  if (o.stream) {
    const decoder = new TextDecoder();
    let pending = '';
    let gotAny = false;
    for await (const chunk of res.body) {
      pending += decoder.decode(chunk, { stream: true });
      let nl;
      while ((nl = pending.indexOf('\n')) >= 0) {
        const line = pending.slice(0, nl).trim();
        pending = pending.slice(nl + 1);
        if (!line.startsWith('data:')) continue;
        const data = line.slice(5).trim();
        if (data === '[DONE]') break;
        const parsedChunk = JSON.parse(data);
        if (parsedChunk.error) fail(parsedChunk.error.message || parsedChunk.error.code || 'stream_error');
        const delta = parsedChunk.choices?.[0]?.delta?.content;
        if (typeof delta === 'string') {
          gotAny = true;
          process.stdout.write(o.json ? line + '\n' : clean(delta));
        }
      }
    }
    if (gotAny && !o.json) process.stdout.write('\n');
    return;
  }
  const data = await res.json();
  if (o.json) return console.log(JSON.stringify(data));
  const reply = data?.choices?.[0]?.message?.content;
  if (typeof reply !== 'string') fail('Unexpected completion response.');
  console.log(clean(reply));
}

async function setupCommand(db, args) {
  let hostArg = '';
  let flagArgs = args;
  if (args[0] && !args[0].startsWith('-')) {
    hostArg = args[0].trim();
    flagArgs = args.slice(1);
  }
  const o = options(flagArgs, ['name', 'model', 'persona', 'out'], ['tunnel', 'no-tunnel', 'quick-tunnel']);
  const existing = db.findByFolder(process.cwd());
  const appName = name(o.name || existing?.name || defaultFolderName());
  const ws = await resolveFolderContainer();

  let model = o.model || existing?.model || '';
  let hostname = hostArg || existing?.hostname || '';
  const hasExplicitTunnel = Boolean(o.tunnel || o['no-tunnel'] || o['quick-tunnel']);
  let tunnelPolicy = resolveTunnelFlags(o, {
    tunnel: Boolean(hostArg || existing?.tunnel),
    quickTunnel: Boolean(!hostArg && existing?.quickTunnel),
    ...(existing?.quickUrl ? { quickUrl: existing.quickUrl } : {}),
  });

  if (process.stdin.isTTY && !o.model && !hasExplicitTunnel) {
    const rl = readline.createInterface({ input: process.stdin, output: process.stderr });
    try {
      const m = (await rl.question(`Model (provider/model)${model ? ` [${model}]` : ''}: `)).trim();
      if (m) model = m;
      if (!hostArg) {
        const h = (await rl.question(`Hostname (optional, Enter for localhost only)${hostname ? ` [${hostname}]` : ''}: `)).trim();
        hostname = h;
        if (h) tunnelPolicy = { tunnel: true, quickTunnel: false, quickUrl: '' };
      }
    } finally {
      rl.close();
    }
  }
  if (!MODEL_RE.test(model)) fail('Provide --model provider/model.');
  if (o.persona && Buffer.byteLength(o.persona) > 1024) fail('Persona exceeds 1024 bytes.');

  if (!tunnelPolicy.quickTunnel) await stopQuickTunnel(appName);

  const keyFile = o.out || existing?.keyFile || managedKeyFile(appName);
  const policy = {
    folder: process.cwd(),
    container: ws.name,
    target: ws.id,
    model,
    mode: 'https',
    hostname,
    ...tunnelPolicy,
    ...(o.persona !== undefined ? { persona: o.persona } : existing?.persona ? { persona: existing.persona } : {}),
  };

  if (db.get(appName)) {
    db.update(appName, { ...policy, keyFile });
    console.log(`${paint(35, '[hihi-api]')} updated ${paint(32, appName)} (${ws.name}, ${model}). Existing key kept.`);
  } else {
    const createdToken = createKey(db, appName, keyFile, policy);
    console.log(`${paint(35, '[hihi-api]')} configured ${paint(32, appName)} (${ws.name}, ${model})`);
    console.log(`  ${paint(34, 'key file')}  ${shortPath(keyFile)}`);
    console.log(`  ${paint(34, 'api key')}   ${paint(33, createdToken)}`);
    console.log(`  ${paint(33, 'note')}      shown once — keep it private and outside source control`);
  }
  if (policy.quickTunnel) console.log(`  ${paint(34, 'tunnel')}    quick (overrides named hostname)`);
  else if (!policy.tunnel) console.log(`  ${paint(34, 'tunnel')}    off (localhost only)`);
  else if (hostname) console.log(`  ${paint(34, 'host')}      ${paint(36, `https://${hostname.replace(/^https?:\/\//i, '')}/v1/chat/completions`)}`);
  return db.get(appName);
}

async function startCommand(db, args) {
  const o = options(args, ['model', 'persona'], ['tunnel', 'no-tunnel', 'quick-tunnel']);
  let entry = db.findByFolder(process.cwd());
  if (!entry) {
    entry = await setupCommand(db, [
      ...(o.model ? ['--model', o.model] : []),
      ...(o.persona ? ['--persona', o.persona] : []),
      ...(o.tunnel ? ['--tunnel'] : []),
      ...(o['no-tunnel'] ? ['--no-tunnel'] : []),
      ...(o['quick-tunnel'] ? ['--quick-tunnel'] : []),
    ]);
  } else {
    const ws = await findWorkspace(entry.container, undefined, { fresh: true });
    const patch = {};
    if (ws.id !== entry.target) patch.target = ws.id;
    if (o.model) {
      if (!MODEL_RE.test(o.model)) fail('Provide --model provider/model.');
      patch.model = o.model;
    }
    if (o.persona !== undefined) {
      if (Buffer.byteLength(o.persona) > 1024) fail('Persona exceeds 1024 bytes.');
      patch.persona = o.persona;
    }
    const nextTunnel = resolveTunnelFlags(o, null);
    if (nextTunnel) Object.assign(patch, nextTunnel);
    if (Object.keys(patch).length) {
      db.update(entry.name, patch);
      entry = db.get(entry.name);
    }
  }
  await ensureHub();
  const keyFile = entry.keyFile || managedKeyFile(entry.name);
  const activeQuick = readHubQuickUrl();
  let printedTunnel = '';
  let tunnelNote = '';

  if (!entry.tunnel) {
    await stopQuickTunnel(entry.name);
    if (entry.quickUrl) db.update(entry.name, { quickUrl: '' });
    tunnelNote = `off (run ${paint(32, 'hihi api --tunnel')} or ${paint(32, '--quick-tunnel')})`;
  } else if (entry.quickTunnel) {
    printedTunnel = activeQuick || (entry.quickUrl && (await isOwnedCloudflared(Number(fs.existsSync(tunnelPidFile(entry.name)) ? fs.readFileSync(tunnelPidFile(entry.name), 'utf8').trim() : 0))) ? entry.quickUrl : '');
    if (!printedTunnel) {
      printedTunnel = await startQuickTunnel(entry.name);
      db.update(entry.name, { quickUrl: printedTunnel });
    }
  } else {
    await stopQuickTunnel(entry.name);
    if (entry.quickUrl) db.update(entry.name, { quickUrl: '' });
    if (entry.hostname) printedTunnel = `https://${entry.hostname.replace(/^https?:\/\//i, '')}`;
    else if (cfUrl) printedTunnel = cfUrl;
    else if (activeQuick) printedTunnel = activeQuick;
  }

  console.log(`\n${paint(35, '[hihi-api]')} ${paint(32, entry.name)} ready`);
  console.log(`  ${paint(34, 'local')}     ${paint(36, `http://127.0.0.1:${port}/v1/chat/completions`)}`);
  if (printedTunnel) {
    const label = entry.quickTunnel ? 'quick' : entry.hostname ? 'host' : 'tunnel';
    console.log(`  ${paint(34, label.padEnd(9))} ${paint(36, `${printedTunnel}/v1/chat/completions`)}`);
  } else if (tunnelNote) {
    console.log(`  ${paint(34, 'tunnel')}    ${tunnelNote}`);
  }
  console.log(`  ${paint(34, 'base url')}  http://127.0.0.1:${port}/v1  (for OpenAI SDKs)`);
  console.log(`  ${paint(34, 'model')}     ${entry.model}`);
  console.log(`  ${paint(34, 'key file')}  ${shortPath(keyFile)}`);
  console.log(`\nTry: ${paint(32, 'hihi api ask "Hello"')}\n`);
}

function listCommand(db, args) {
  const o = options(args, [], ['json']);
  const rows = db.list();
  if (o.json) {
    for (const info of rows) console.log(JSON.stringify(info));
    return;
  }
  if (!rows.length) {
    console.log('No API keys configured. Run hihi api in a project folder.');
    return;
  }
  console.log(`${paint(36, 'NAME'.padEnd(16))} ${paint(36, 'MODEL'.padEnd(28))} ${paint(36, 'CONTAINER'.padEnd(16))} ${paint(36, 'MODE'.padEnd(8))} ${paint(36, 'FOLDER')}`);
  for (const r of rows) {
    const mode = !r.tunnel ? 'local' : r.quickTunnel ? 'quick' : 'tunnel';
    console.log(
      `${paint(32, r.name.padEnd(16))} ${String(r.model || '').padEnd(28)} ${String(r.container || '').padEnd(16)} ${mode.padEnd(8)} ${shortPath(r.folder || '')}`
    );
  }
  console.log('');
}

async function main([cmd, ...args]) {
  if (cmd === 'help' || cmd === '--help' || cmd === '-h') return help();
  if (!workspace && (!stateDir || !Number.isInteger(port) || port < 1 || port > 65535)) {
    fail('Run through hihi api with a valid port.');
  }
  if (workspace) {
    if (!cmd) return help();
    if (cmd === 'ask') return askCommand(null, args);
    if (cmd !== 'dev') fail('Persistent API operations run on the host.');
    const split = args.indexOf('--');
    if (split < 0 || !args[split + 1]) fail('Usage: hihi api dev --model PROVIDER/MODEL -- COMMAND [ARGS...]');
    const o = options(args.slice(0, split), ['model', 'persona'], []);
    if (!MODEL_RE.test(o.model || '')) fail('Provide --model provider/model.');
    if (o.persona && Buffer.byteLength(o.persona) > 1024) fail('Persona exceeds 1024 bytes.');
    return dev(args.slice(split + 1), { model: o.model, persona: o.persona, tunnel: false });
  }

  const db = openAppStore(stateDir, true);
  try {
    if (!cmd || cmd.startsWith('-')) return await startCommand(db, cmd ? [cmd, ...args] : args);
    if (cmd === 'setup') return void (await setupCommand(db, args));
    if (cmd === 'ask') return await askCommand(db, args);
    if (cmd === 'ls' || cmd === 'list') return listCommand(db, args);
    if (cmd === 'key') {
      const explicit = args[0] && !args[0].startsWith('-') ? args[0] : '';
      const o = options(explicit ? args.slice(1) : args, [], ['path']);
      const entry = resolveApp(db, explicit);
      const kf = entry.keyFile || managedKeyFile(entry.name);
      console.log(o.path ? kf : readKey(kf));
      return;
    }
    if (cmd === 'revoke') {
      if (args.length > 1) fail('Usage: hihi setup api revoke [name|--all]');
      if (args[0] === '--all') {
        for (const row of db.list()) {
          await stopQuickTunnel(row.name);
          const mkf = managedKeyFile(row.name);
          if (fs.existsSync(mkf)) fs.rmSync(mkf, { force: true });
        }
        console.log(`Revoked ${db.revoke('--all')} key(s).`);
        return;
      }
      const entry = resolveApp(db, args[0]);
      await stopQuickTunnel(entry.name);
      const mkf = managedKeyFile(entry.name);
      if (fs.existsSync(mkf)) fs.rmSync(mkf, { force: true });
      console.log(`Revoked ${db.revoke(entry.name)} key(s).`);
      return;
    }
    fail('Invalid command. See hihi api help.');
  } finally {
    db.close();
  }
}

main(process.argv.slice(2)).catch((err) => {
  const msg = err instanceof AppError ? err.message : 'API command failed. Check the Hub, container and private key path.';
  console.error(`${paint(31, '[hihi-api]', process.stderr)} ${msg}\n`);
  process.exitCode = 1;
});
