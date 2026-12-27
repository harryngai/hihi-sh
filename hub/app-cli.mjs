// ---
// name: app-cli.mjs
// description: Per-folder setup/on/off/ask CLI for hihi Apps (/v1/chat/completions) and workspace dev.
// version: 2.1.0
// updated: 2026.12.25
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
  return validName(base) ? base : 'app';
};
const shortPath = (p) => {
  const home = process.env.HOME || '';
  return home && p.startsWith(home + '/') ? `~/${p.slice(home.length + 1)}` : p;
};

function help() {
  const width = Number(process.env.COLUMNS) || process.stdout.columns || 80;
  const color = process.stdout.isTTY && !process.env.NO_COLOR && process.env.TERM !== 'dumb';
  const ink = (code, s) => (color ? `\x1b[1;${code}m${s}\x1b[0m` : s);
  const section = (title) => console.log('\n' + ink(36, title));
  const row = (usage, detail) => {
    const column = width >= 72 ? 36 : 22;
    const fits = usage.length + 4 <= column && column + detail.length < width;
    const left = fits ? usage.padEnd(column - 2) : usage + (usage.startsWith(' ') ? '\n      ' : '\n    ');
    const label = left.replace(/^[a-z]+|--[\w-]+/g, (word) => ink(word.startsWith('--') ? 33 : 32, word));
    console.log(`  ${label}${detail}`);
  };

  const scope = workspace ? '[workspace]' : '[host]';
  console.log(`${ink(35, 'hihi app')}  ${ink(36, scope)}${width < 56 ? '\n' : '  '}OpenAI /v1/ completions via Pi`);
  console.log(`Usage: ${ink(32, 'hihi app')} <command> [options]`);

  if (workspace) {
    section('Develop & test');
    row('dev --model P/M -- CMD ...', 'Run with temporary /v1/ and key');
    row('ask [--stream] [--json]', 'Send a prompt from stdin');
    row('docs', 'Read the /v1/ API guide');
    section('Try it');
    const example = ['echo "Hi" | hihi app dev', '--model provider/model', '-- hihi app ask'];
    console.log('  ' + ink(32, example.join(width > example.join(' ').length + 2 ? ' ' : ' \\\n    ')));
    return;
  }

  section('Per-folder lifecycle');
  row('setup [host]', 'Configure this folder and key');
  row('  --model P/M', 'Lock exact provider/model');
  row('  --container C', 'Auto-selected if only one runs');
  row('  --persona TEXT', 'Optional system instructions');
  row('  --tunnel', 'Allow named HTTPS tunnel');
  row('on [NAME]', 'Start access and show endpoint');
  row('  --no-tunnel', 'Localhost only (skip quick URL)');
  row('off [NAME]', 'Stop quick tunnel (keeps key)');

  section('Use & manage');
  row('ask [NAME] [PROMPT]', 'Send a prompt (or pipe stdin)');
  row('  --stream | --json', 'Stream SSE or print raw JSON');
  row('ls [--json]', 'List configured apps');
  row('key [NAME] [--show]', 'Show key path (or raw key)');
  row('revoke [NAME | --all]', 'Disable app key(s)');
  row('pair NAME [opts]', 'Script-friendly key setup');
  row('docs', 'Read the /v1/ API guide');

  section('Try it');
  const tryCmd = ['hihi app setup', '&& hihi app on', '&& hihi app ask "Hello"'];
  console.log('  ' + ink(32, tryCmd.join(width > tryCmd.join(' ').length + 2 ? ' ' : ' \\\n    ')));
}

function options(args, strings, flags) {
  const spec = {};
  for (const key of strings) spec[key] = { type: 'string' };
  for (const key of flags) spec[key] = { type: 'boolean' };
  try {
    const { tokens, values } = parseArgs({ args, options: spec, tokens: true });
    if (tokens.length === Object.keys(values).length) return values;
  } catch {}
  fail('Invalid options. See hihi app help.');
}

const name = (s) => (validName(s) ? s : fail('Invalid name. Use 1-48 ASCII letters, digits, _ or -.'));
const stdin = async (limit) =>
  (await text(bounded(process.stdin, limit, 'Input too large.'))).trim() || fail('Expected text on stdin.');

function readKey(file) {
  if (!file) fail('Provide --key-file or run hihi app setup in this folder.');
  let fd;
  try {
    fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
    const st = fs.fstatSync(fd);
    if (!st.isFile() || st.uid !== process.getuid() || (st.mode & 0o077) || st.size > 100) {
      fail('Use a private hihi App key file (mode 0600).');
    }
    const key = fs.readFileSync(fd, 'utf8').trim();
    if (!KEY_RE.test(key)) fail('Invalid hihi App key format.');
    return key;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

function normalizeBaseUrl(raw) {
  let u;
  try {
    u = new URL(raw);
  } catch {
    fail('Invalid --url or HIHI_APP_URL.');
  }
  const isLoopback = u.protocol === 'http:' && u.hostname === '127.0.0.1' && Boolean(u.port);
  const isHttps = u.protocol === 'https:';
  if ((!isLoopback && !isHttps) || u.search || u.hash || u.username || u.password) {
    fail('Use http://127.0.0.1:<port> or https://<host>.');
  }
  return u.href.replace(/\/+$/, '').replace(/\/v1$/, '');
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
      fail(`App '${deviceName}' already exists. Revoke it first to rotate the key.`);
    }
  } catch (err) {
    fs.rmSync(file, { force: true });
    throw err;
  }
  return token;
}

async function resolveContainer(explicit) {
  if (explicit) return await findWorkspace(explicit, undefined, { fresh: true });
  const list = await workspaces(undefined, { fresh: true });
  if (list.length === 1) return list[0];
  if (!list.length) fail('No running Remote container. Start one with: hihi --remote pi');
  const match = list.find((item) => item.workspace === process.cwd());
  if (match) return match;
  fail(`Multiple Remote containers running (${list.map((c) => c.name).join(', ')}). Pass --container NAME.`);
}

async function ensureHub() {
  const healthUrl = `http://127.0.0.1:${port}/_local/health`;
  const ok = await fetch(healthUrl, { signal: AbortSignal.timeout(1500) }).then((r) => r.ok, () => false);
  if (ok) return;
  const remoteSh = shareDir ? path.join(shareDir, 'remote', 'remote.sh') : '';
  if (!remoteSh || !fs.existsSync(remoteSh)) {
    fail('Remote Hub is not running. Start it with: hihi remote on');
  }
  await execFileAsync(remoteSh, ['_ensure'], {
    env: { ...process.env, HIHI_INTERNAL: '1', HIHI_STATE_DIR: stateDir },
    timeout: 15_000,
  });
}

function isPidAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function stopQuickTunnel(appName) {
  const pf = tunnelPidFile(appName);
  if (fs.existsSync(pf)) {
    const pid = Number(fs.readFileSync(pf, 'utf8').trim());
    if (Number.isInteger(pid) && pid > 1 && isPidAlive(pid)) {
      try {
        process.kill(pid, 'SIGTERM');
      } catch {}
    }
    fs.rmSync(pf, { force: true });
  }
}

async function startQuickTunnel(appName) {
  stopQuickTunnel(appName);
  const hasCloudflared = await execFileAsync('which', ['cloudflared']).then(() => true, () => false);
  if (!hasCloudflared) return '';
  fs.mkdirSync(tunnelDir(), { recursive: true, mode: 0o700 });
  const lf = tunnelLogFile(appName);
  fs.rmSync(lf, { force: true });
  const out = fs.openSync(lf, 'a', 0o600);
  const child = spawn('cloudflared', ['tunnel', '--no-autoupdate', '--url', `http://127.0.0.1:${port}`], {
    stdio: ['ignore', out, out],
    detached: true,
  });
  fs.closeSync(out);
  child.unref();
  fs.writeFileSync(tunnelPidFile(appName), `${child.pid}\n`, { mode: 0o600 });
  for (let i = 0; i < 60; i++) {
    await new Promise((r) => setTimeout(r, 250));
    if (!isPidAlive(child.pid)) break;
    try {
      const log = fs.readFileSync(lf, 'utf8');
      const m = QUICK_URL_RE.exec(log);
      if (m) return m[0];
    } catch {}
  }
  stopQuickTunnel(appName);
  return '';
}

function resolveApp(db, explicitName) {
  if (explicitName) {
    const entry = db.get(name(explicitName));
    return entry || fail(`App '${explicitName}' not found. Run hihi app ls.`);
  }
  const byDir = db.findByFolder(process.cwd());
  return byDir || fail('No app configured for this folder. Run: hihi app setup');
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
  const parsed = parseArgs({
    args: restArgs,
    options: {
      model: { type: 'string' },
      'key-file': { type: 'string' },
      url: { type: 'string' },
      stream: { type: 'boolean' },
      json: { type: 'boolean' },
    },
    allowPositionals: true,
  });
  const o = parsed.values;
  const pos = parsed.positionals;

  let keyFile = o['key-file'] ?? process.env.HIHI_APP_KEY_FILE;
  let prompt = '';
  let rawUrl = o.url ?? process.env.HIHI_APP_URL;

  if (workspace) {
    if (o['key-file'] || o.url) fail('Invalid options inside workspace.');
    prompt = pos.length ? pos.join(' ') : await stdin(32 * 1024);
  } else {
    let targetApp = null;
    if (!keyFile) {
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
      if (!targetApp) fail('No app configured here. Run hihi app setup, or pass --key-file.');
      keyFile = targetApp.keyFile || managedKeyFile(targetApp.name);
    } else {
      prompt = pos.length ? pos.join(' ') : await stdin(32 * 1024);
    }
  }
  if (!prompt.trim()) fail('Expected prompt text or stdin.');

  const key = readKey(keyFile);
  const baseUrl = normalizeBaseUrl(rawUrl || `http://127.0.0.1:${port}`);
  const payload = {
    messages: [{ role: 'user', content: prompt }],
    stream: Boolean(o.stream),
    ...(o.model ? { model: o.model } : {}),
  };
  const res = await fetch(`${baseUrl}/v1/chat/completions`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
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
  const o = options(flagArgs, ['name', 'container', 'model', 'persona', 'out'], ['tunnel']);
  const existing = db.findByFolder(process.cwd());
  const appName = name(o.name || existing?.name || defaultFolderName());
  const ws = await resolveContainer(o.container);

  let model = o.model || existing?.model || '';
  let hostname = hostArg || existing?.hostname || '';
  let useTunnel = Boolean(o.tunnel || hostname || existing?.tunnel);

  if (process.stdin.isTTY && !o.model) {
    const rl = readline.createInterface({ input: process.stdin, output: process.stderr });
    try {
      const m = (await rl.question(`Model (provider/model)${model ? ` [${model}]` : ''}: `)).trim();
      if (m) model = m;
      if (!hostArg) {
        const h = (await rl.question(`Hostname (optional, Enter for local/quick tunnel)${hostname ? ` [${hostname}]` : ''}: `)).trim();
        hostname = h;
        useTunnel = Boolean(h || useTunnel);
      }
    } finally {
      rl.close();
    }
  }
  if (!MODEL_RE.test(model)) fail('Provide --model provider/model.');
  if (o.persona && Buffer.byteLength(o.persona) > 1024) fail('Persona exceeds 1024 bytes.');

  const keyFile = o.out || existing?.keyFile || managedKeyFile(appName);
  const policy = {
    folder: process.cwd(),
    container: ws.name,
    target: ws.id,
    model,
    mode: 'https',
    hostname,
    tunnel: useTunnel,
    ...(o.persona !== undefined ? { persona: o.persona } : existing?.persona ? { persona: existing.persona } : {}),
  };

  let createdToken = '';
  if (db.get(appName)) {
    db.update(appName, { ...policy, keyFile });
    console.log(`Updated app '${appName}' (${ws.name}, ${model}). Existing key kept.`);
  } else {
    createdToken = createKey(db, appName, keyFile, policy);
    console.log(`Configured app '${appName}' (${ws.name}, ${model}).`);
    console.log(`  key file: ${shortPath(keyFile)}`);
    console.log(`  api key:  ${createdToken}`);
    console.log('  (shown once — keep it private and outside source control)');
  }
  if (hostname) console.log(`  host:     https://${hostname.replace(/^https?:\/\//i, '')}/v1`);
  console.log('\nNext: hihi app on');
}

async function onCommand(db, args) {
  let explicit = '';
  let flagArgs = args;
  if (args[0] && !args[0].startsWith('-')) {
    explicit = args[0];
    flagArgs = args.slice(1);
  }
  const o = options(flagArgs, [], ['no-tunnel']);
  const entry = resolveApp(db, explicit);
  const ws = await findWorkspace(entry.container, undefined, { fresh: true });
  if (ws.id !== entry.target) {
    db.update(entry.name, { target: ws.id });
  }
  await ensureHub();

  let quickUrl = '';
  if (!o['no-tunnel'] && !entry.hostname && entry.tunnel !== false) {
    quickUrl = await startQuickTunnel(entry.name);
    db.update(entry.name, { quickUrl: quickUrl || '' });
  } else if (o['no-tunnel']) {
    stopQuickTunnel(entry.name);
    db.update(entry.name, { quickUrl: '' });
  }

  const keyFile = entry.keyFile || managedKeyFile(entry.name);
  console.log(`[hihi-app] ${entry.name} is on`);
  console.log(`  local:    http://127.0.0.1:${port}/v1`);
  if (entry.hostname) console.log(`  host:     https://${entry.hostname.replace(/^https?:\/\//i, '')}/v1`);
  else if (cfUrl && entry.tunnel) console.log(`  tunnel:   ${cfUrl}/v1`);
  if (quickUrl) console.log(`  quick:    ${quickUrl}/v1`);
  console.log(`  model:    ${entry.model}`);
  console.log(`  mode:     ${entry.mode || 'https'} (/v1/chat/completions)`);
  console.log(`  key file: ${shortPath(keyFile)}`);
  console.log(`\nTry: hihi app ask ${entry.name} "Hello"`);
}

function offCommand(db, args) {
  const entry = resolveApp(db, args[0]);
  stopQuickTunnel(entry.name);
  db.update(entry.name, { quickUrl: '' });
  console.log(`[hihi-app] ${entry.name} is off (key kept).`);
}

function listCommand(db, args) {
  const o = options(args, [], ['json']);
  const rows = db.list();
  if (o.json) {
    for (const info of rows) console.log(JSON.stringify(info));
    return;
  }
  if (!rows.length) {
    console.log('No apps configured. Run hihi app setup in a project folder.');
    return;
  }
  console.log(`${'NAME'.padEnd(16)} ${'MODEL'.padEnd(28)} ${'CONTAINER'.padEnd(16)} ${'MODE'.padEnd(8)} FOLDER`);
  for (const r of rows) {
    const mode = r.quickUrl ? 'quick' : r.hostname ? 'tunnel' : r.tunnel ? 'tunnel' : 'local';
    console.log(
      `${r.name.padEnd(16)} ${String(r.model || '').padEnd(28)} ${String(r.container || '').padEnd(16)} ${mode.padEnd(8)} ${shortPath(r.folder || '')}`
    );
  }
}

async function main([cmd, ...args]) {
  if (!cmd || ['help', '--help', '-h'].includes(cmd)) return help();
  if (cmd === 'docs' && !args.length) {
    return process.stdout.write(fs.readFileSync(new URL('APPS.md', import.meta.url)));
  }
  if (!workspace && (!stateDir || !Number.isInteger(port) || port < 1 || port > 65535)) {
    fail('Run through hihi app with a valid port.');
  }
  if (workspace) {
    if (cmd === 'ask') return askCommand(null, args);
    if (cmd !== 'dev') fail('Persistent App operations run on the host.');
    const split = args.indexOf('--');
    if (split < 0 || !args[split + 1]) fail('Usage: hihi app dev --model PROVIDER/MODEL -- COMMAND [ARGS...]');
    const o = options(args.slice(0, split), ['model', 'persona'], []);
    if (!MODEL_RE.test(o.model || '')) fail('Provide --model provider/model.');
    if (o.persona && Buffer.byteLength(o.persona) > 1024) fail('Persona exceeds 1024 bytes.');
    return dev(args.slice(split + 1), { model: o.model, persona: o.persona, tunnel: false });
  }

  const db = openAppStore(stateDir, true);
  try {
    if (cmd === 'setup') return await setupCommand(db, args);
    if (cmd === 'on') return await onCommand(db, args);
    if (cmd === 'off') return offCommand(db, args);
    if (cmd === 'ask') return await askCommand(db, args);
    if (cmd === 'ls' || cmd === 'list') return listCommand(db, args);
    if (cmd === 'key') {
      const explicit = args[0] && !args[0].startsWith('-') ? args[0] : '';
      const o = options(explicit ? args.slice(1) : args, [], ['show']);
      const entry = resolveApp(db, explicit);
      const kf = entry.keyFile || managedKeyFile(entry.name);
      if (o.show) console.log(readKey(kf));
      else console.log(kf);
      return;
    }
    if (cmd === 'pair') {
      const device = name(args[0]);
      const o = options(args.slice(1), ['container', 'model', 'out', 'persona'], ['tunnel']);
      if (!MODEL_RE.test(o.model || '')) fail('Provide --model provider/model.');
      if (o.persona && Buffer.byteLength(o.persona) > 1024) fail('Persona exceeds 1024 bytes.');
      const ws = await resolveContainer(o.container);
      const kf = o.out || managedKeyFile(device);
      createKey(db, device, kf, { container: ws.name, target: ws.id, model: o.model, persona: o.persona, tunnel: Boolean(o.tunnel) });
      console.log(`Paired ${device}. Keep the key outside workspaces and source control.`);
      return;
    }
    if (cmd === 'revoke') {
      if (args.length > 1) fail('Usage: hihi app revoke [NAME|--all]');
      if (args[0] === '--all') {
        for (const row of db.list()) {
          stopQuickTunnel(row.name);
          const mkf = managedKeyFile(row.name);
          if (fs.existsSync(mkf)) fs.rmSync(mkf, { force: true });
        }
        console.log(`Revoked ${db.revoke('--all')} key(s).`);
        return;
      }
      const entry = resolveApp(db, args[0]);
      stopQuickTunnel(entry.name);
      const mkf = managedKeyFile(entry.name);
      if (fs.existsSync(mkf)) fs.rmSync(mkf, { force: true });
      console.log(`Revoked ${db.revoke(entry.name)} key(s).`);
      return;
    }
    fail('Invalid command. See hihi app help.');
  } finally {
    db.close();
  }
}

main(process.argv.slice(2)).catch((err) => {
  console.error(err instanceof AppError ? err.message : 'App command failed. Check the Hub, container and private key path.');
  process.exitCode = 1;
});
