// ---
// name: app-cli.mjs
// description: Manage Completion keys on the host or test apps against /v1/chat/completions.
// version: 2.0.0
// updated: 2026.12.25
// ---
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import { constants } from 'node:os';
import { text } from 'node:stream/consumers';
import { parseArgs } from 'node:util';
import { createCompletionHandler, openAppStore } from './app.mjs';
import { AppError, bounded, fail, findWorkspace, jsonRes, validName } from './sandbox.mjs';

const workspace = Boolean(process.env.HIHI_CONTAINER);
const stateDir = process.env.HIHI_STATE_DIR;
const port = Number(process.env.HIHI_REMOTE_PORT || 8765);
const MODEL_RE = /^[\w.-]+\/.+/;
const KEY_RE = /^hihi_v1_[A-Za-z0-9_-]{43}$/;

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

  section('Develop & test');
  if (workspace) row('dev --model P/M -- CMD ...', 'Run with temporary /v1/ and key');
  row('docs', 'Read the /v1/ API guide');
  row(workspace ? 'ask [--stream] [--json]' : 'ask [--key-file FILE] [--url URL]', 'Send a prompt from stdin');
  if (!workspace) row('  --stream | --json', 'Stream SSE or print raw JSON');
  row('  --model ID', 'Optional model (default: locked)');

  if (!workspace) {
    section('Keys & access (Remote Hub)');
    row('pair NAME --container C --model P/M', 'Save a new private key (--out FILE)');
    row('  --persona TEXT', 'Optional system instructions');
    row('  --tunnel', 'Allow named HTTPS tunnel access');
    row('list', 'Show keys and authorised models');
    row('revoke NAME', 'Disable one app key');
    row('revoke --all', 'Disable all app keys');
  }

  section(workspace ? 'Try it' : 'Try it (with Remote Hub running)');
  const example = workspace
    ? ['echo "Hi" | hihi app dev', '--model provider/model', '-- hihi app ask']
    : ['echo "Hi" | hihi app ask', '--key-file ~/.hihi-keys/app.key'];
  console.log('  ' + ink(32, example.join(width > example.join(' ').length + 2 ? ' ' : ' \\\n    ')));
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
  if (!file) fail('Provide --key-file or set HIHI_APP_KEY_FILE.');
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

function pair(db, device, file, grant) {
  const token = 'hihi_v1_' + randomBytes(32).toString('base64url');
  const fd = fs.openSync(file, 'wx', 0o600);
  try {
    fs.writeFileSync(fd, token + '\n');
    if (!db.pair(device, token, grant)) fail('Key already exists. Revoke it before issuing another.');
  } catch (err) {
    fs.unlinkSync(file);
    throw err;
  } finally {
    fs.closeSync(fd);
  }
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
    pair(completion.storage(), 'dev', dir + '/dev.key', grant);
    await runChild(command, url, dir + '/dev.key');
  } finally {
    server.close();
    server.closeAllConnections();
    completion.close();
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  }
}

async function askCommand(o) {
  const keyFile = o['key-file'] ?? process.env.HIHI_APP_KEY_FILE;
  const key = readKey(keyFile);
  const rawUrl = o.url ?? (o['key-file'] ? `http://127.0.0.1:${port}` : process.env.HIHI_APP_URL);
  const baseUrl = normalizeBaseUrl(rawUrl || `http://127.0.0.1:${port}`);
  const prompt = await stdin(32 * 1024);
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
        const parsed = JSON.parse(data);
        if (parsed.error) fail(parsed.error.message || parsed.error.code || 'stream_error');
        const delta = parsed.choices?.[0]?.delta?.content;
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

async function main([cmd, ...args]) {
  if (!cmd || ['help', '--help', '-h'].includes(cmd)) return help();
  if (cmd === 'docs' && !args.length) {
    return process.stdout.write(fs.readFileSync(new URL('APPS.md', import.meta.url)));
  }
  if (!workspace && (!stateDir || !Number.isInteger(port) || port < 1 || port > 65535)) {
    fail('Run through hihi app with a valid port.');
  }
  if (cmd === 'ask') {
    const o = options(args, ['model', ...(workspace ? [] : ['key-file', 'url'])], ['stream', 'json']);
    return askCommand(o);
  }
  if (workspace) {
    if (cmd !== 'dev') fail('Persistent App key operations run on the host.');
    const split = args.indexOf('--');
    if (split < 0 || !args[split + 1]) fail('Usage: hihi app dev --model PROVIDER/MODEL -- COMMAND [ARGS...]');
    const o = options(args.slice(0, split), ['model', 'persona'], []);
    if (!MODEL_RE.test(o.model || '')) fail('Provide --model provider/model.');
    if (o.persona && Buffer.byteLength(o.persona) > 1024) fail('Persona exceeds 1024 bytes.');
    return dev(args.slice(split + 1), { model: o.model, persona: o.persona, tunnel: false });
  }
  const db = openAppStore(stateDir, true);
  try {
    if (cmd === 'pair') {
      const device = name(args[0]);
      const o = options(args.slice(1), ['container', 'model', 'out', 'persona'], ['tunnel']);
      if (!o.out) fail('Provide --out FILE.');
      if (!o.container) fail('Provide --container hihi-cli-NNNNN.');
      if (!MODEL_RE.test(o.model || '')) fail('Provide --model provider/model.');
      if (o.persona && Buffer.byteLength(o.persona) > 1024) fail('Persona exceeds 1024 bytes.');
      const target = (await findWorkspace(o.container, undefined, { fresh: true })).id;
      pair(db, device, o.out, { container: o.container, target, model: o.model, persona: o.persona, tunnel: Boolean(o.tunnel) });
      console.log(`Paired ${device}. Keep the key outside workspaces and source control.`);
    } else if (cmd === 'list' && !args.length) {
      for (const info of db.list()) console.log(JSON.stringify(info));
    } else if (cmd === 'revoke' && args.length === 1) {
      console.log(`Revoked ${db.revoke(args[0] === '--all' ? '--all' : name(args[0]))} key(s).`);
    } else fail('Invalid command. See hihi app help.');
  } finally {
    db.close();
  }
}

main(process.argv.slice(2)).catch((err) => {
  console.error(err instanceof AppError ? err.message : 'App command failed. Check the Hub, container and private key path.');
  process.exitCode = 1;
});
