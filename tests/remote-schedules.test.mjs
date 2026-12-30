// ---
// name: remote-schedules.test.mjs
// description: Offline checks for /chat entry, remote Bad Gateway drop, /schedule UI/API and hihi-schedule proposals.
// version: 1.9.1
// updated: 2026.12.30
// ---
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import test from 'node:test';
import { startHub } from './fixtures/remote-hub.mjs';

const execFileAsync = promisify(execFile);
const helper = fileURLToPath(new URL('../container/cli.scripts/hihi-schedule', import.meta.url));
const schedulesMod = fileURLToPath(new URL('../remote/schedules.mjs', import.meta.url));

function rawGet(origin, path, headers = {}) {
  return new Promise((resolve, reject) => {
    const u = new URL(origin);
    const req = http.request({ hostname: u.hostname, port: u.port, path, method: 'GET', headers }, (res) => {
      let body = '';
      res.on('data', (c) => (body += c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body }));
    });
    req.on('error', reject);
    req.end();
  });
}

test('Remote drops / and unknown paths for proxied traffic while serving /chat and /schedule', async (t) => {
  const hub = await startHub({ tunnel: 'https://remote.example.test' });
  t.after(hub.stop);

  // Direct localhost / redirects to /chat; unauthenticated /chat returns 401.
  const localRoot = await rawGet(hub.origin, '/');
  assert.equal(localRoot.status, 302);
  assert.equal(localRoot.headers.location, '/chat');
  assert.equal((await rawGet(hub.origin, '/chat')).status, 401);

  // Implicit browser favicon paths always stealth-drop, even on direct localhost.
  for (const blocked of ['/favicon.ico', '/apple-touch-icon.png', '/apple-touch-icon-precomposed.png']) {
    await assert.rejects(() => rawGet(hub.origin, blocked), `expected stealth drop for ${blocked}`);
  }
  // Unhashed generic branding paths are no longer registered (404 on localhost, stealth-dropped when proxied).
  for (const oldPath of ['/icon.svg', '/icon.png', '/manifest.webmanifest', '/og-image.png']) {
    assert.equal((await rawGet(hub.origin, oldPath)).status, 404, `expected 404 for unhashed ${oldPath}`);
  }

  // Unauthenticated /chat login page includes content-hashed app-specific branding and share metadata.
  const unauthChat = await rawGet(hub.origin, '/chat');
  assert.equal(unauthChat.status, 401);
  const svgMatch = unauthChat.body.match(/href="(\/hihi-remote-icon-[a-f0-9]{10}\.svg)"/);
  const pngMatch = unauthChat.body.match(/href="(\/hihi-remote-icon-[a-f0-9]{10}\.png)"/);
  const manifestMatch = unauthChat.body.match(/href="(\/hihi-remote-manifest-[a-f0-9]{10}\.webmanifest)"/);
  const ogMatch = unauthChat.body.match(/property="og:image" content="https:\/\/remote\.example\.test(\/hihi-remote-og-image-[a-f0-9]{10}\.png)"/);
  assert.ok(svgMatch && pngMatch && manifestMatch && ogMatch, 'expected content-hashed branding URLs');
  const manifest = await rawGet(hub.origin, manifestMatch[1]);
  assert.equal(manifest.status, 200);
  assert.equal(JSON.parse(manifest.body).start_url, '/chat');
  const ogImg = await rawGet(hub.origin, ogMatch[1]);
  assert.equal(ogImg.status, 200);
  assert.equal(ogImg.headers['content-type'], 'image/png');
  assert.equal((await rawGet(hub.origin, svgMatch[1])).status, 200);
  assert.equal((await rawGet(hub.origin, pngMatch[1])).status, 200);

  // Unauthenticated /schedule redirects to /chat; /api/schedules returns 401.
  const unauthSched = await rawGet(hub.origin, '/schedule');
  assert.equal(unauthSched.status, 302);
  assert.equal(unauthSched.headers.location, '/chat');
  assert.equal((await rawGet(hub.origin, '/api/schedules')).status, 401);

  // Proxied (Cloudflare) requests to / and unknown paths drop the socket (Bad Gateway at edge).
  const cfHeaders = { Host: 'remote.example.test', 'CF-Ray': 'abc', 'CF-Connecting-IP': '1.2.3.4', 'X-Forwarded-Proto': 'https' };
  await assert.rejects(() => rawGet(hub.origin, '/', cfHeaders));
  await assert.rejects(() => rawGet(hub.origin, '/does-not-exist', cfHeaders));

  // Pairing redirects to /chat and unlocks /chat and /schedule.
  const cookie = await hub.pair();
  const chat = await rawGet(hub.origin, '/chat', { cookie });
  assert.equal(chat.status, 200);
  assert.match(chat.body, /href="\/ui\.css"/);
  assert.match(chat.body, /src="\/ui\.js"/);
  assert.match(chat.body, /href="\/schedule"/);
  const uiCss = await rawGet(hub.origin, '/ui.css', { cookie });
  assert.equal(uiCss.status, 200);
  const uiJs = await rawGet(hub.origin, '/ui.js', { cookie });
  assert.equal(uiJs.status, 200);
  assert.match(uiJs.body, /attachScheduleProposals/);
  assert.equal((await rawGet(hub.origin, '/ui.js')).status, 401);
  assert.match(chat.body, /<span>Schedule<\/span>/);
  assert.match(chat.body, /href="\/hihi-remote-icon-[a-f0-9]{10}\.svg"/);
  assert.match(chat.body, /href="\/hihi-remote-icon-[a-f0-9]{10}\.png"/);
  assert.match(chat.body, /href="\/hihi-remote-manifest-[a-f0-9]{10}\.webmanifest"/);
  assert.match(chat.body, /property="og:image" content="https:\/\/remote\.example\.test\/hihi-remote-og-image-[a-f0-9]{10}\.png"/);

  const sched = await rawGet(hub.origin, '/schedule', { cookie });
  assert.equal(sched.status, 200);
  assert.match(sched.body, /hihi · schedule/);
  assert.doesNotMatch(sched.body, /hihi · schedules/);
  assert.match(sched.body, /href="\/hihi-remote-icon-schedule-[a-f0-9]{10}\.svg"/);
  assert.match(sched.body, /href="\/hihi-remote-icon-[a-f0-9]{10}\.png"/);
  assert.match(sched.body, /href="\/hihi-remote-manifest-[a-f0-9]{10}\.webmanifest"/);
  assert.match(sched.body, /property="og:image" content="https:\/\/remote\.example\.test\/hihi-remote-og-image-[a-f0-9]{10}\.png"/);
  assert.doesNotMatch(sched.body, /__ICON_SVG_URL__|__SCHEDULE_ICON_URL__|__USAGE_ICON_URL__|__ICON_PNG_URL__|__MANIFEST_URL__|__OG_IMAGE_URL__|__ORIGIN__/);

  const usage = await rawGet(hub.origin, '/usage', { cookie });
  assert.equal(usage.status, 200);
  assert.match(usage.body, /hihi · usage/);
  assert.match(usage.body, />Schedule<\/a>/);
  assert.match(usage.body, /href="\/hihi-remote-icon-usage-[a-f0-9]{10}\.svg"/);
  assert.match(usage.body, /href="\/hihi-remote-icon-[a-f0-9]{10}\.png"/);
  assert.match(usage.body, /href="\/hihi-remote-manifest-[a-f0-9]{10}\.webmanifest"/);
  assert.match(usage.body, /property="og:image" content="https:\/\/remote\.example\.test\/hihi-remote-og-image-[a-f0-9]{10}\.png"/);
  assert.doesNotMatch(usage.body, /__ICON_VER__|__ORIGIN__/);

  const icons = new Set();
  for (const page of [chat, sched, usage]) {
    const path = page.body.match(/href="(\/hihi-remote-icon(?:-[a-z]+)?-[a-f0-9]{10}\.svg)"/)[1];
    const icon = await rawGet(hub.origin, path);
    assert.equal(icon.status, 200);
    assert.match(icon.body, /fill="#c084fc"/);
    icons.add(icon.body);
  }
  assert.equal(icons.size, 3);
  assert.match(sched.body, /<select id="fProvider">/);
  assert.match(sched.body, /<select id="fModel" disabled>/);
  assert.match(sched.body, /<select id="fThinking">/);
  assert.match(sched.body, /<input type="checkbox" id="logMd">/);
  assert.doesNotMatch(sched.body, /Provider \(optional\)/);

  // /api/schedules/models returns models list cleanly (fixture returns empty/valid array without error).
  const modelsRes = await rawGet(hub.origin, '/api/schedules/models', { cookie });
  assert.equal(modelsRes.status, 200);
  assert.ok(Array.isArray(JSON.parse(modelsRes.body).models));

  // /api/schedules returns tasks and active workspaces.
  const listRes = await rawGet(hub.origin, '/api/schedules', { cookie });
  assert.equal(listRes.status, 200);
  const data = JSON.parse(listRes.body);
  assert.deepEqual(data.tasks, []);
  assert.ok(data.workspaces.some((w) => w.workspace === hub.workspace));

  // Rejects cross-origin POST (CSRF protection) and arbitrary host paths not tied to an active workspace.
  const csrfSave = await fetch(hub.origin + '/api/schedules/save', {
    method: 'POST',
    headers: { cookie, origin: 'https://evil.test', 'Content-Type': 'application/json' },
    body: JSON.stringify({ id: 'evil', schedule: 'daily', project: hub.workspace, prompt: 'hi' }),
  });
  assert.equal(csrfSave.status, 403);

  const badSave = await fetch(hub.origin + '/api/schedules/save', {
    method: 'POST',
    headers: { cookie, origin: hub.origin, 'Content-Type': 'application/json' },
    body: JSON.stringify({ id: 'evil', schedule: 'daily', project: '/tmp', prompt: 'hi' }),
  });
  assert.equal(badSave.status, 403);
});

test('schedules.mjs manages add, pause, resume, logs and rm through real schedule.sh', async (t) => {
  const root = fs.mkdtempSync(join(tmpdir(), 'hihi-sched-api-'));
  t.after(() => fs.rmSync(root, { force: true, recursive: true }));
  const binDir = join(root, 'bin');
  const proj = join(root, 'project');
  const cfgDir = join(root, 'cfg');
  const stateDir = join(root, 'state');
  fs.mkdirSync(binDir);
  fs.mkdirSync(proj);
  const cronFile = join(root, 'crontab.txt');
  const execBin = join(root, 'exec-bin');
  // /tmp may be mounted noexec; invoke real schedule.sh via process.env overrides and fake PATH in /home/hihi/.cache only if needed.
  const cacheBin = fs.mkdtempSync('/home/hihi/.cache/hihi-sched-bin.');
  t.after(() => fs.rmSync(cacheBin, { force: true, recursive: true }));
  fs.writeFileSync(join(cacheBin, 'uname'), '#!/bin/sh\necho Linux\n', { mode: 0o755 });
  fs.writeFileSync(
    join(cacheBin, 'crontab'),
    `#!/usr/bin/env bash
if [ "\${1:-}" = "-l" ]; then
  if [ -f "${cronFile}" ]; then cat "${cronFile}"; else echo 'no crontab for test' >&2; exit 1; fi
  exit 0
fi
cat "$1" > "${cronFile}"
`,
    { mode: 0o755 }
  );
  fs.writeFileSync(join(cacheBin, 'hihi'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  void binDir;
  void execBin;

  const oldEnv = { ...process.env };
  process.env.PATH = `${cacheBin}:${oldEnv.PATH}`;
  process.env.HIHI_CFG_DIR = cfgDir;
  process.env.HIHI_STATE_DIR = stateDir;
  process.env.HIHI_BIN = join(cacheBin, 'hihi');
  t.after(() => {
    for (const k of ['PATH', 'HIHI_CFG_DIR', 'HIHI_STATE_DIR', 'HIHI_BIN']) {
      if (oldEnv[k] === undefined) delete process.env[k];
      else process.env[k] = oldEnv[k];
    }
  });

  const { handleScheduleRequest } = await import(`${schedulesMod}?t=${Date.now()}`);
  const { jsonRes, readJsonBody } = await import('../hub/sandbox.mjs');
  const call = async (method, urlPath, body) => {
    const req = {
      method,
      headers: { 'content-type': 'application/json' },
      iterator: async function* () {
        if (body !== undefined) yield Buffer.from(JSON.stringify(body));
      },
    };
    let status = 200;
    let payload = '';
    const res = {
      writeHead(code) { status = code; },
      end(data) { payload = String(data || ''); },
    };
    await handleScheduleRequest(req, res, new URL('http://localhost' + urlPath), {
      listWorkspaces: async () => [{ name: 'hihi-cli-00001', workspace: proj, title: 'project', workspaceDisplay: '~/project' }],
      jsonRes,
      readJsonBody,
    });
    return { status, data: JSON.parse(payload) };
  };

  const saved = await call('POST', '/api/schedules/save', {
    id: 'digest',
    schedule: 'daily',
    project: proj,
    model: 'openai-codex/gpt-6.3-astra',
    thinking: 'high',
    out: 'reports/%Y%m%d.md',
    prompt: 'Summarize changes.',
  });
  assert.equal(saved.status, 200, JSON.stringify(saved.data));
  assert.equal(saved.data.id, 'digest');
  assert.match(fs.readFileSync(cronFile, 'utf8'), /hihi-schedule:digest/);

  const badEffort = await call('POST', '/api/schedules/save', {
    id: 'bad-effort',
    schedule: 'daily',
    project: proj,
    thinking: 'turbo',
    prompt: 'hi',
  });
  assert.equal(badEffort.status, 400);

  const list1 = await call('GET', '/api/schedules');
  assert.equal(list1.data.tasks.length, 1);
  assert.equal(list1.data.tasks[0].enabled, true);
  assert.equal(list1.data.tasks[0].thinking, 'high');

  const got = await call('GET', '/api/schedules/get?id=digest');
  assert.equal(got.data.prompt.trim(), 'Summarize changes.');
  assert.equal(got.data.thinking, 'high');

  // Cross-project schedule ID collision must be rejected (409) without overwriting.
  const otherProj = join(root, 'other-project');
  fs.mkdirSync(otherProj);
  const reqOther = {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    iterator: async function* () {
      yield Buffer.from(JSON.stringify({ id: 'digest', schedule: 'daily', project: otherProj, prompt: 'Overwrite!' }));
    },
  };
  let clashStatus = 200;
  let clashBody = '';
  await handleScheduleRequest(
    reqOther,
    { writeHead(code) { clashStatus = code; }, end(data) { clashBody = String(data || ''); } },
    new URL('http://localhost/api/schedules/save'),
    {
      listWorkspaces: async () => [
        { name: 'hihi-cli-00001', workspace: proj, title: 'project', workspaceDisplay: '~/project' },
        { name: 'hihi-cli-00002', workspace: otherProj, title: 'other', workspaceDisplay: '~/other-project' },
      ],
      jsonRes,
      readJsonBody,
    }
  );
  assert.equal(clashStatus, 409, clashBody);
  assert.equal((await call('GET', '/api/schedules/get?id=digest')).data.prompt.trim(), 'Summarize changes.');

  assert.equal((await call('POST', '/api/schedules/action', { action: 'pause', id: 'digest' })).status, 200);
  assert.doesNotMatch(fs.readFileSync(cronFile, 'utf8'), /hihi-schedule:digest/);
  assert.equal((await call('GET', '/api/schedules')).data.tasks[0].enabled, false);

  assert.equal((await call('POST', '/api/schedules/action', { action: 'resume', id: 'digest' })).status, 200);
  assert.match(fs.readFileSync(cronFile, 'utf8'), /hihi-schedule:digest/);
  assert.equal((await call('GET', '/api/schedules')).data.tasks[0].enabled, true);
  assert.equal((await call('GET', '/api/schedules')).data.tasks[0].thinking, 'high');

  assert.equal((await call('POST', '/api/schedules/action', { action: 'rm', id: 'digest' })).status, 200);
  assert.equal((await call('GET', '/api/schedules')).data.tasks.length, 0);
});

test('hihi-schedule emits a validated proposal block for Remote approval', async () => {
  const { stdout } = await execFileAsync(process.execPath, [helper, '0 9 * * 1-5', 'Check status', '--name', 'morning-check', '--model', 'openai/gpt-5-mini', '--thinking', 'medium', '--out', 'reports/%Y%m%d.md', '--notify']);
  const m = stdout.match(/```hihi-schedule\n([\s\S]+?)\n```/);
  assert.ok(m, stdout);
  const parsed = JSON.parse(m[1]);
  assert.deepEqual(parsed, {
    id: 'morning-check',
    schedule: '0 9 * * 1-5',
    prompt: 'Check status',
    model: 'openai/gpt-5-mini',
    thinking: 'medium',
    out: 'reports/%Y%m%d.md',
    notify: true,
  });
  await assert.rejects(() => execFileAsync(process.execPath, [helper, 'bad-cron', 'hi']));
  await assert.rejects(() => execFileAsync(process.execPath, [helper, 'daily', 'hi', '--name', 'bad/name']));
  assert.equal(dirname(helper).endsWith('container/cli.scripts'), true);
});

test('Remote isolates PiSession per tab on the same container while sharing identical tab IDs', async (t) => {
  const hub = await startHub();
  t.after(hub.stop);
  const cookie = await hub.pair();
  const wsBase = hub.origin.replace('http:', 'ws:') + '/ws?container=hihi-cli-00001';
  const connect = async (tab) => {
    const ws = new WebSocket(`${wsBase}&tab=${tab}`, { headers: { cookie, origin: hub.origin } });
    t.after(() => ws.close());
    const events = [];
    ws.onmessage = ({ data }) => events.push(JSON.parse(data));
    await once(ws, 'open');
    return { ws, events };
  };
  const a1 = await connect('tab-alpha-1');
  const b1 = await connect('tab-beta-2');
  const a2 = await connect('tab-alpha-1');
  await new Promise((r) => setTimeout(r, 120));
  a1.events.length = b1.events.length = a2.events.length = 0;

  a1.ws.send(JSON.stringify({ type: 'prompt', message: 'only-for-alpha' }));
  await new Promise((r) => setTimeout(r, 200));

  assert.ok(a1.events.some((e) => e.type === 'agent_end'), 'alpha tab 1 receives reply');
  assert.ok(a2.events.some((e) => e.type === 'hub_user_msg' && e.text === 'only-for-alpha'), 'same tab ID shares session');
  assert.equal(b1.events.some((e) => JSON.stringify(e).includes('only-for-alpha') || e.type === 'agent_end'), false, 'beta tab stays isolated');
});

test('schedules.mjs rolls back external promptFile edits when schedule validation fails', async (t) => {
  const root = fs.mkdtempSync(join(tmpdir(), 'hihi-sched-rb-'));
  t.after(() => fs.rmSync(root, { force: true, recursive: true }));
  const proj = join(root, 'project');
  const cfgDir = join(root, 'cfg');
  const stateDir = join(root, 'state');
  fs.mkdirSync(proj);
  fs.mkdirSync(cfgDir);
  fs.mkdirSync(join(cfgDir, 'schedules'));
  const extPrompt = join(proj, 'daily.md');
  fs.writeFileSync(extPrompt, 'original prompt\n', 'utf8');
  fs.writeFileSync(
    join(cfgDir, 'schedules', 'rb-task.conf'),
    `ID=rb-task\nSCHEDULE=daily\nPROJECT_DIR=${proj}\nPROMPT_FILE=${extPrompt}\nOUT=reports/%Y%m%d.md\nENABLED=1\n`,
    'utf8',
  );
  const oldEnv = { ...process.env };
  process.env.HIHI_CFG_DIR = cfgDir;
  process.env.HIHI_STATE_DIR = stateDir;
  t.after(() => {
    for (const k of ['HIHI_CFG_DIR', 'HIHI_STATE_DIR']) {
      if (oldEnv[k] === undefined) delete process.env[k];
      else process.env[k] = oldEnv[k];
    }
  });
  const { handleScheduleRequest } = await import(`${schedulesMod}?t=${Date.now()}-rb`);
  const { jsonRes, readJsonBody } = await import('../hub/sandbox.mjs');
  let status = 0;
  let body = '';
  const req = {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    iterator: async function* () {
      yield Buffer.from(JSON.stringify({
        id: 'rb-task',
        schedule: 'not-a-valid-schedule',
        project: proj,
        out: 'reports/%Y%m%d.md',
        prompt: 'modified prompt',
      }));
    },
  };
  await handleScheduleRequest(
    req,
    { writeHead(c) { status = c; }, end(d) { body = String(d || ''); } },
    new URL('http://localhost/api/schedules/save'),
    {
      listWorkspaces: async () => [{ name: 'hihi-cli-00001', workspace: proj, title: 'project', workspaceDisplay: '~/project' }],
      jsonRes,
      readJsonBody,
    },
  );
  assert.equal(status, 400, body);
  assert.equal(fs.readFileSync(extPrompt, 'utf8'), 'original prompt\n');
});
