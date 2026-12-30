import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CTL_SH = path.resolve(__dirname, '../template/scripts/ctl.sh');

const tempDirs = [];
function makeTmpDir(prefix = 'hlw-ctl-') {
  const base = path.join(os.homedir(), '.local', 'tmp-hlw-test');
  fs.mkdirSync(base, { recursive: true });
  const dir = fs.mkdtempSync(path.join(base, prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length) fs.rmSync(tempDirs.pop(), { recursive: true, force: true });
});

function setupFakeEnv(dir) {
  const binDir = path.join(dir, 'bin');
  const stateDir = path.join(dir, 'state');
  const cfCalls = path.join(dir, 'cf.calls');
  fs.mkdirSync(binDir, { recursive: true });
  fs.mkdirSync(stateDir, { recursive: true });

  const serverScript = path.join(dir, 'fake-server.mjs');
  fs.writeFileSync(serverScript, `
import http from 'node:http';
const port = Number(process.env.APP_PORT);
const srv = http.createServer((req, res) => {
  if (req.url === '/_local/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, pid: process.pid }));
    return;
  }
  res.writeHead(404);
  res.end();
});
srv.listen(port, '127.0.0.1');
process.on('SIGTERM', () => srv.close(() => process.exit(0)));
`);

  // Ensure fake dir exists even if ~/.cache does not.
  const fakeCf = path.join(binDir, 'cloudflared');
  fs.writeFileSync(fakeCf, `#!/usr/bin/env bash
printf '%s\\n' "$*" >> ${JSON.stringify(cfCalls)}
case "$*" in
  *"--url "*)
    printf '%s\\n' 'https://demo-test-123.trycloudflare.com'
    ;;
esac
sleep 30
`, { mode: 0o755 });

  return { binDir, stateDir, cfCalls, serverScript };
}

function runCtl(env, args) {
  return spawnSync('bash', [CTL_SH, ...args], {
    env: {
      PATH: `${env.binDir}:/usr/local/bin:/usr/bin:/bin`,
      HOME: env.home || os.homedir(),
      APP_NAME: 'ctltest',
      APP_ENTRY: env.serverScript,
      APP_STATE_DIR: env.stateDir,
      APP_PORT: String(env.port),
      ...env.extra,
    },
    encoding: 'utf8',
    timeout: 15_000,
  });
}

describe('ctl.sh syntax and Tunnel Modes A/B/C', () => {
  it('passes bash -n', () => {
    execFileSync('bash', ['-n', CTL_SH]);
  });

  it('setup --help and setup --mode quick write config.env with mode 0600', () => {
    const dir = makeTmpDir();
    const env = { ...setupFakeEnv(dir), port: 18794 };
    const help = runCtl(env, ['setup', '--help']);
    assert.equal(help.status, 0, help.stderr);
    assert.match(help.stdout, /--mode shared\|dedicated\|quick\|none/);
    const quick = runCtl(env, ['setup', '--mode', 'quick']);
    assert.equal(quick.status, 0, quick.stderr);
    const cfg = path.join(env.stateDir, 'config.env');
    assert.equal(fs.lstatSync(cfg).mode & 0o077, 0);
    assert.match(fs.readFileSync(cfg, 'utf8'), /TUNNEL_MODE=quick/);
  });

  it('Mode A (shared): starts and stops server without invoking cloudflared', () => {
    const dir = makeTmpDir();
    const env = { ...setupFakeEnv(dir), port: 18791, extra: { TUNNEL_MODE: 'shared', APP_CF_URL: 'https://shared.example.test' } };
    try {
      const start = runCtl(env, ['start']);
      assert.equal(start.status, 0, start.stderr);
      const st = runCtl(env, ['status']);
      assert.match(st.stdout, /shared \(external host daemon\)/);
      assert.equal(fs.existsSync(env.cfCalls), false);
    } finally {
      runCtl(env, ['stop']);
    }
    assert.equal(fs.existsSync(env.cfCalls), false);
  });

  it('Mode B (dedicated): invokes cloudflared with --token-file and stops cleanly', () => {
    const dir = makeTmpDir();
    const tokenFile = path.join(dir, 'cf.token');
    fs.writeFileSync(tokenFile, 'tok_123\n', { mode: 0o600 });
    const env = { ...setupFakeEnv(dir), port: 18792, extra: { TUNNEL_MODE: 'dedicated', APP_CF_TOKEN_FILE: tokenFile, APP_CF_URL: 'https://ded.example.test' } };
    try {
      const start = runCtl(env, ['start']);
      assert.equal(start.status, 0, start.stderr);
      const calls = fs.readFileSync(env.cfCalls, 'utf8');
      assert.match(calls, new RegExp(`--token-file ${tokenFile.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`));
    } finally {
      const stop = runCtl(env, ['stop']);
      assert.equal(stop.status, 0, stop.stderr);
    }
    assert.equal(fs.existsSync(path.join(env.stateDir, 'cf.pid')), false);
  });

  it('Mode C (quick): captures trycloudflare.com URL and cleans up on stop', () => {
    const dir = makeTmpDir();
    const env = { ...setupFakeEnv(dir), port: 18793, extra: { TUNNEL_MODE: 'quick' } };
    try {
      const start = runCtl(env, ['start']);
      assert.equal(start.status, 0, start.stderr);
      assert.equal(fs.readFileSync(path.join(env.stateDir, 'cf.url'), 'utf8').trim(), 'https://demo-test-123.trycloudflare.com');
    } finally {
      const stop = runCtl(env, ['stop']);
      assert.equal(stop.status, 0, stop.stderr);
    }
    assert.equal(fs.existsSync(path.join(env.stateDir, 'cf.url')), false);
  });
});
