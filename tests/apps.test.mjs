// ---
// name: apps.test.mjs
// description: Offline checks for hihi api / hihi setup api, /v1/ completions, keys.json and credential isolation.
// version: 2.3.5
// updated: 2026.12.30
// ---
import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import test from 'node:test';
import { startHub } from './fixtures/remote-hub.mjs';

const launcher = fileURLToPath(new URL('../hihi', import.meta.url));
const appCli = fileURLToPath(new URL('../hub/app-cli.mjs', import.meta.url));
const testTimeout = { timeout: 15000 };
const keyFile = (root, name) => join(root, `${name}.key`);
const execFileAsync = promisify(execFile);

function runCli(home, args, { input = '', fixture = false, cwd = home, port = '8765', env: extraEnv = {} } = {}) {
  const env = { HOME: home, PATH: process.env.PATH, HIHI_REMOTE_PORT: String(port), XDG_STATE_HOME: home, ...extraEnv };
  if (fixture) Object.assign(env, { HIHI_STATE_DIR: home, HIHI_OWNER: 'fixture', PATH: home });
  return new Promise((resolve, reject) => {
    const p = execFile(fixture ? process.execPath : launcher, [fixture ? appCli : 'api', ...args], { env, cwd, timeout: 10000 }, (err, stdout, stderr) =>
      err ? reject(Object.assign(err, { stdout, stderr })) : resolve({ stdout, stderr })
    );
    p.stdin.on('error', () => {});
    p.stdin.end(input);
  });
}

async function setup(t) {
  const hub = await startHub({ tunnel: 'https://apps.example.test' });
  t.after(hub.stop);
  const home = dirname(hub.workspace);
  const port = new URL(hub.origin).port;
  const cli = (args, opts) => runCli(home, args, { fixture: true, port, ...opts });
  async function pair(name, ...flags) {
    const project = join(home, 'project-1');
    fs.mkdirSync(project, { recursive: true });
    // Bind against fixture container hihi-cli-00001 by using its workspace path.
    const { stderr } = await cli(['setup', '--name', name, '--out', keyFile(home, name), '--model', 'offline/mock', ...flags], { cwd: project });
    assert.doesNotMatch(stderr, /ExperimentalWarning|SQLite/i);
    const key = fs.readFileSync(keyFile(home, name), 'utf8').trim();
    const call = (path, data, headers = {}) =>
      fetch(hub.origin + path, {
        signal: AbortSignal.timeout(6000),
        method: data === undefined ? 'GET' : 'POST',
        headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', ...headers },
        body: data === undefined ? undefined : JSON.stringify(data),
      });
    return { key, call };
  }
  return { home, hub, port, cli, pair };
}

function rawGet(origin, path, headers) {
  return new Promise((resolve, reject) => {
    const u = new URL(origin);
    const req = http.request({ hostname: u.hostname, port: u.port, path, method: 'GET', headers }, (res) => {
      res.resume();
      res.on('end', () => resolve(res.statusCode));
    });
    req.on('error', reject);
    req.end();
  });
}

test('API help stays plain in pipes and shows only commands available in this environment', async (t) => {
  const home = fs.mkdtempSync(join(tmpdir(), 'hihi-help-'));
  t.after(() => fs.rmSync(home, { force: true, recursive: true }));
  const { stdout: host } = await runCli(home, ['help']);
  assert.match(host, /hihi api\s+Start \/v1\/ API/);
  assert.match(host, /--quick-tunnel/);
  assert.match(host, /--no-tunnel/);
  assert.match(host, /hihi setup api/);
  assert.match(host, /\n\n$/);
  assert.doesNotMatch(host, /\x1b|\bdev\b|\bdocs\b|--container|--url|--key-file/);
  const { stdout } = await execFileAsync(process.execPath, [appCli, '-h'], {
    env: { HOME: home, HIHI_CONTAINER: 'fixture', COLUMNS: '40' },
  });
  assert.match(stdout, /dev --model P\/M/);
  assert.match(stdout, /\n\n$/);
  assert.doesNotMatch(stdout, /\x1b|\bdocs\b|--key-file|--container|\b(setup|revoke)\b/);
  assert.ok(stdout.split('\n').every((line) => line.length < 40));
});

test('per-folder api start, ask, ls, key and revoke work without SQLite warnings', testTimeout, async (t) => {
  const { home, hub, cli } = await setup(t);
  const project = join(home, 'project-1');
  fs.mkdirSync(project, { recursive: true });

  const s = await cli(['--model', 'offline/mock'], { cwd: project });
  assert.match(s.stdout, /configured project-1/);
  assert.match(s.stdout, /hihi_v1_/);
  assert.match(s.stdout, /http:\/\/127\.0\.0\.1:/);
  assert.match(s.stdout, /\n\n$/);
  assert.doesNotMatch(s.stderr, /ExperimentalWarning|SQLite/i);
  assert.deepEqual(fs.readdirSync(project), []);
  assert.equal(fs.statSync(join(home, 'apps', 'keys.json')).mode & 0o777, 0o600);
  assert.equal(fs.statSync(join(home, 'apps', 'keys', 'project-1.key')).mode & 0o777, 0o600);

  const ask = await cli(['ask', 'Hello from folder'], { cwd: project });
  assert.equal(ask.stdout.trim(), 'Pi answer');

  const ls = await cli(['ls'], { cwd: project });
  assert.match(ls.stdout, /^NAME\s+MODEL\s+CONTAINER\s+MODE\s+FOLDER/m);
  assert.match(ls.stdout, /project-1\s+offline\/mock\s+hihi-cli-00001\s+local/);
  assert.doesNotMatch(ls.stdout, /hihi_v1_|digest|target/);

  const rawKey = (await cli(['key'], { cwd: project })).stdout.trim();
  assert.match(rawKey, /^hihi_v1_[A-Za-z0-9_-]{43}$/);
  const keyPath = (await cli(['key', '--path'], { cwd: project })).stdout.trim();
  assert.equal(keyPath, join(home, 'apps', 'keys', 'project-1.key'));

  // Pinning quickUrl only authorises that exact trycloudflare hostname when tunnel is enabled.
  const keysPath = join(home, 'apps', 'keys.json');
  const keys = JSON.parse(fs.readFileSync(keysPath, 'utf8'));
  keys['project-1'].tunnel = true;
  keys['project-1'].quickUrl = 'https://exact-demo.trycloudflare.com';
  fs.writeFileSync(keysPath, JSON.stringify(keys));
  const cfHeaders = (Host) => ({ Authorization: `Bearer ${rawKey}`, Host, 'CF-Ray': 'abc', 'CF-Connecting-IP': '1.2.3.4', 'X-Forwarded-Proto': 'https' });
  assert.equal(await rawGet(hub.origin, '/v1/models', cfHeaders('other-demo.trycloudflare.com')), 401);
  assert.equal(await rawGet(hub.origin, '/v1/models', cfHeaders('exact-demo.trycloudflare.com')), 200);

  // Per-folder named hostnames stay strictly bound to each folder's key.
  const finProject = join(home, 'project-2');
  fs.mkdirSync(finProject, { recursive: true });
  await cli(['setup', 'pet.example.test', '--model', 'offline/mock'], { cwd: project });
  const fin = await cli(['setup', 'fin.example.test', '--model', 'offline/mock'], { cwd: finProject });
  assert.match(fin.stdout, /host\s+https:\/\/fin\.example\.test\/v1\/chat\/completions/);
  const finKey = (await cli(['key'], { cwd: finProject })).stdout.trim();
  const hostReq = (key, Host) => ({ Authorization: `Bearer ${key}`, Host, 'CF-Ray': 'abc', 'CF-Connecting-IP': '1.2.3.4', 'X-Forwarded-Proto': 'https' });
  assert.equal(await rawGet(hub.origin, '/v1/models', hostReq(rawKey, 'pet.example.test')), 200);
  assert.equal(await rawGet(hub.origin, '/v1/models', hostReq(rawKey, 'fin.example.test')), 401);
  assert.equal(await rawGet(hub.origin, '/v1/models', hostReq(finKey, 'fin.example.test')), 200);
  assert.equal(await rawGet(hub.origin, '/v1/models', hostReq(finKey, 'pet.example.test')), 401);

  // --quick-tunnel overrides the named hostname; --no-tunnel disables all tunnels.
  await cli(['setup', '--quick-tunnel', '--model', 'offline/mock'], { cwd: project });
  const cfUrlFile = join(home, 'cf.url');
  fs.writeFileSync(cfUrlFile, 'https://override-demo.trycloudflare.com\n');
  assert.equal(await rawGet(hub.origin, '/v1/models', hostReq(rawKey, 'pet.example.test')), 401);
  assert.equal(await rawGet(hub.origin, '/v1/models', hostReq(rawKey, 'override-demo.trycloudflare.com')), 200);
  await cli(['setup', '--no-tunnel', '--model', 'offline/mock'], { cwd: project });
  assert.equal(await rawGet(hub.origin, '/v1/models', hostReq(rawKey, 'pet.example.test')), 401);
  assert.equal(await rawGet(hub.origin, '/v1/models', hostReq(rawKey, 'override-demo.trycloudflare.com')), 401);
  fs.unlinkSync(cfUrlFile);

  await cli(['revoke', 'project-2']);
  await cli(['revoke'], { cwd: project });
  assert.equal(fs.existsSync(keyPath), false);
  assert.equal(await rawGet(hub.origin, '/v1/models', { Authorization: `Bearer ${rawKey}` }), 401);
});

test('Hub exposes its version and isolates Remote cookies from App Bearer keys', testTimeout, async (t) => {
  const { home, hub, cli, pair } = await setup(t);
  const health = await (await fetch(hub.origin + '/_local/health')).json();
  assert.match(health.version, /^\d+\.\d+\.\d+$/);

  const cookie = await hub.pair();
  const app = await pair('desk');
  assert.equal(fs.statSync(keyFile(home, 'desk')).mode & 0o777, 0o600);
  assert.equal(fs.statSync(join(home, 'apps', 'keys.json')).mode & 0o777, 0o600);

  const { stdout: list } = await cli(['ls', '--json']);
  assert.match(list, /"name":"desk"/);
  assert.doesNotMatch(list, /hihi_v1_|digest|target|persona/);

  // Cookie cannot use /v1/; Bearer cannot use /api/*, /_local/* or /ws (even with a valid cookie).
  assert.equal((await fetch(hub.origin + '/v1/models', { headers: { cookie } })).status, 401);
  assert.equal((await fetch(hub.origin + '/v1/models', { headers: { Authorization: `Bearer ${app.key}`, Origin: hub.origin } })).status, 403);
  assert.equal((await app.call('/api/sessions')).status, 403);
  assert.equal((await app.call('/api/sessions', undefined, { cookie })).status, 403);
  assert.equal((await app.call('/_local/pair', {})).status, 403);

  const wsUrl = hub.origin.replace('http:', 'ws:') + '/ws?container=hihi-cli-00001';
  await once(new WebSocket(wsUrl, { headers: { cookie, Authorization: `Bearer ${app.key}` } }), 'error');

  // Named tunnel requires explicit --tunnel opt-in. Use http.request so Host is actually sent.
  const tunnelHeaders = (key, Host = 'apps.example.test') => ({ Authorization: `Bearer ${key}`, Host, 'CF-Ray': 'abc', 'CF-Connecting-IP': '1.2.3.4', 'X-Forwarded-Proto': 'https' });
  assert.equal(await rawGet(hub.origin, '/v1/models', tunnelHeaders(app.key)), 401);
  const remoteApp = await pair('cloud', '--tunnel');
  assert.equal(await rawGet(hub.origin, '/v1/models', tunnelHeaders(remoteApp.key)), 200);

  // Hub's active trycloudflare.com URL (cf.url) is reused only for keys with --tunnel.
  const cfUrlFile = join(home, 'cf.url');
  fs.writeFileSync(cfUrlFile, 'https://hub-demo.trycloudflare.com\n');
  assert.equal(await rawGet(hub.origin, '/v1/models', tunnelHeaders(app.key, 'hub-demo.trycloudflare.com')), 401);
  assert.equal(await rawGet(hub.origin, '/v1/models', tunnelHeaders(remoteApp.key, 'hub-demo.trycloudflare.com')), 200);
  assert.equal(await rawGet(hub.origin, '/v1/models', tunnelHeaders(remoteApp.key, 'other-demo.trycloudflare.com')), 401);
  fs.unlinkSync(cfUrlFile);
});

test('OpenAI-compatible /v1/ supports models, non-stream, SSE stream, strict validation and isolation', testTimeout, async (t) => {
  const { home, hub, cli, pair } = await setup(t);
  const cookie = await hub.pair();
  const headers = { cookie, origin: hub.origin };

  const sessionsRes = await (await fetch(hub.origin + '/api/sessions', { headers })).json();
  assert.deepEqual(sessionsRes.sessions.map((s) => s.name), ['hihi-cli-00001', 'hihi-cli-00002', 'hihi-cli-00003']);
  assert.ok(sessionsRes.sessions.every((s) => !('id' in s)));
  assert.equal(sessionsRes.sessions[0].workspaceDisplay, '~/project-1');
  assert.match(sessionsRes.hubVersion, /^\d+\.\d+\.\d+$/);

  const app = await pair('pet', '--persona', 'Be brief.');

  const models = await (await app.call('/v1/models')).json();
  assert.deepEqual(models, { object: 'list', data: [{ id: 'offline/mock', object: 'model', created: 0, owned_by: 'hihi' }] });

  // Validation and policy checks (reject silently-ignored params too).
  assert.equal((await app.call('/v1/chat/completions', { model: 'other/model', messages: [{ role: 'user', content: 'hi' }] })).status, 403);
  assert.equal((await app.call('/v1/chat/completions', { messages: [{ role: 'user', content: 'hi' }], tools: [] })).status, 400);
  assert.equal((await app.call('/v1/chat/completions', { messages: [{ role: 'user', content: 'hi' }], functions: [] })).status, 400);
  assert.equal((await app.call('/v1/chat/completions', { messages: [{ role: 'user', content: 'hi' }], temperature: 0.2 })).status, 400);
  assert.equal((await app.call('/v1/chat/completions', { messages: [{ role: 'user', content: 'hi' }], max_tokens: 100 })).status, 400);
  assert.equal((await app.call('/v1/chat/completions', { messages: [{ role: 'user', content: 'hi' }], n: 2 })).status, 400);
  assert.equal((await app.call('/v1/chat/completions', { messages: [] })).status, 400);

  // Run interactive Remote WS and restricted /v1/ call simultaneously on the same workspace.
  const socket = new WebSocket(hub.origin.replace('http:', 'ws:') + '/ws?container=hihi-cli-00001', { headers });
  t.after(() => socket.close());
  const [ready] = await once(socket, 'message');
  assert.equal(JSON.parse(ready.data).type, 'hub_ready');
  const seen = [];
  const completed = new Promise((resolve) => {
    socket.onmessage = ({ data }) => {
      seen.push(JSON.parse(data));
      if (seen.at(-1).type === 'agent_end') resolve();
    };
  });
  socket.send(JSON.stringify({ type: 'prompt', message: 'Run workspace check' }));

  const [res] = await Promise.all([
    app.call('/v1/chat/completions', { model: 'default', messages: [{ role: 'user', content: '/compact\n!not-a-command' }] }),
    completed,
  ]);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.object, 'chat.completion');
  assert.equal(body.model, 'offline/mock');
  assert.equal(body.choices[0].message.content, 'Pi answer');
  assert.equal(body.choices[0].finish_reason, 'stop');
  assert.ok(seen.some((e) => e.type === 'tool_execution_start'));
  assert.doesNotMatch(JSON.stringify(seen), /Pi answer|not-a-command/);

  // Streaming SSE response.
  const streamRes = await app.call('/v1/chat/completions', { messages: [{ role: 'user', content: 'stream me' }], stream: true });
  assert.equal(streamRes.status, 200);
  assert.match(streamRes.headers.get('content-type') || '', /text\/event-stream/);
  const sseText = await streamRes.text();
  assert.match(sseText, /"content":"Pi "/);
  assert.match(sseText, /"content":"answer"/);
  assert.match(sseText, /"finish_reason":"stop"/);
  assert.match(sseText, /data: \[DONE\]/);

  // Replaced container fails closed with HTTP 409 even when stream: true (deferred SSE headers).
  fs.writeFileSync(join(home, 'replaced'), '');
  assert.equal((await app.call('/v1/chat/completions', { messages: [{ role: 'user', content: 'after replace' }] })).status, 409);
  assert.equal((await app.call('/v1/chat/completions', { messages: [{ role: 'user', content: 'after replace' }], stream: true })).status, 409);
  fs.unlinkSync(join(home, 'replaced'));

  await cli(['revoke', 'pet']);
  assert.equal((await app.call('/v1/models')).status, 401);
});

test('workspace dev runs restricted Pi directly, passes /v1/ env and cleans up temp key', testTimeout, async (t) => {
  const project = fs.mkdtempSync(join(tmpdir(), 'hihi-workspace-'));
  t.after(() => fs.rmSync(project, { force: true, recursive: true }));
  fs.symlinkSync(process.execPath, join(project, 'node'));
  fs.symlinkSync(new URL('./fixtures/remote-runtime.mjs', import.meta.url), join(project, 'pi'));
  const env = { HIHI_CONTAINER: 'hihi-cli-12345', PATH: project, HOME: project };
  const run = (...args) => execFileAsync(process.execPath, [appCli, ...args], { cwd: project, env, timeout: 8000 });

  await assert.rejects(run('docs'), /Persistent API/);
  await assert.rejects(run('setup'), /host/);
  await assert.rejects(run('ls'), /host/);

  const childCode = `
    const { execFileSync } = require('node:child_process');
    const out = execFileSync(process.execPath, [${JSON.stringify(appCli)}, 'ask', '--json'], { input: 'hello', timeout: 7000 }).toString();
    const data = JSON.parse(out);
    if (data.choices[0].message.content !== 'Pi answer') process.exit(1);
    process.stdout.write(process.env.HIHI_APP_KEY_FILE);
  `;
  const { stdout } = await run('dev', '--model', 'offline/mock', '--', 'node', '-e', childCode);
  assert.ok(stdout.startsWith('/tmp/hihi-app-') && !fs.existsSync(stdout));

  const p = spawn(process.execPath, [appCli, 'dev', '--model', 'offline/mock', '--', 'node', '-e', 'console.log(process.env.HIHI_APP_KEY_FILE); process.exit(23)'], {
    env, cwd: project,
  });
  let keyPath = '';
  p.stdout.on('data', (c) => (keyPath += c));
  const [code] = await once(p, 'close');
  assert.equal(code, 23);
  assert.ok(keyPath.trim().startsWith('/tmp/hihi-app-') && !fs.existsSync(keyPath.trim()));
});
