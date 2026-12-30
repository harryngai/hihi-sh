import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, it } from 'node:test';
import { createAuthStore } from '../template/lib/auth.mjs';
import {
  createBrandAssets,
  createFreshnessChecker,
  handleLocalControl,
  IMPLICIT_BRAND_PATHS,
  isImplicitBrandPath,
  readJsonBody,
  stealthDrop,
} from '../template/lib/local-server.mjs';

const tempDirs = [];
function makeTmpDir(prefix = 'hlw-srv-') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length) fs.rmSync(tempDirs.pop(), { recursive: true, force: true });
});

describe('local-server.mjs helpers', () => {
  it('guards /_local/*, serves SVG QR, supports destroy & http502 stealth drops, and enforces body limits', async () => {
    const dir = makeTmpDir();
    const auth = createAuthStore({ stateDir: dir, origin: 'https://app.example.test', bearerPrefix: 'tk_' });
    const server = http.createServer(async (req, res) => {
      const url = new URL(req.url || '/', `http://${req.headers.host || '127.0.0.1'}`);
      if (url.pathname.startsWith('/_local/')) {
        return handleLocalControl(req, res, url, { auth, port: server.address().port });
      }
      if (url.pathname === '/echo' && req.method === 'POST') {
        try {
          const body = await readJsonBody(req, 32);
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify(body));
        } catch (err) {
          res.writeHead(err.status || 400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: err.message }));
        }
        return;
      }
      if (url.pathname === '/drop502') return stealthDrop(req, res, { mode: 'http502' });
      return stealthDrop(req, res, { mode: 'destroy' });
    });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const base = `http://127.0.0.1:${server.address().port}`;
    try {
      // Proxy header & Bearer rejected on /_local/*
      assert.equal((await fetch(`${base}/_local/health`, { headers: { 'cf-ray': '123' } })).status, 403);
      assert.equal((await fetch(`${base}/_local/health`, { headers: { authorization: 'Bearer tk_abc' } })).status, 403);

      // Direct health + pair + QR
      const h = await fetch(`${base}/_local/health`);
      assert.equal(h.status, 200);
      assert.equal(h.headers.get('x-frame-options'), 'DENY');
      assert.match(h.headers.get('content-security-policy') || '', /script-src 'self'/);
      const qr = await fetch(`${base}/_local/qr?u=${encodeURIComponent('https://example.test/v1/pair?t=abc')}`);
      assert.equal(qr.status, 200);
      assert.match(await qr.text(), /<svg /);

      // Stealth drop modes
      const d502 = await fetch(`${base}/drop502`);
      assert.equal(d502.status, 502);
      await assert.rejects(() => fetch(`${base}/unknown`));

      // Bounded body limit -> 413
      const tooBig = await fetch(`${base}/echo`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ data: 'x'.repeat(64) }),
      });
      assert.equal(tooBig.status, 413);
    } finally {
      await new Promise((r) => server.close(r));
    }
  });

  it('detects stale nested .mjs files and ignores symlinks', () => {
    const dir = makeTmpDir();
    const sub = path.join(dir, 'sub');
    fs.mkdirSync(sub);
    const f = path.join(sub, 'a.mjs');
    const link = path.join(dir, 'link.mjs');
    fs.writeFileSync(f, 'export const x = 1;\n');
    fs.symlinkSync(f, link);
    const past = new Date(Date.now() - 10_000);
    fs.utimesSync(f, past, past);
    const check = createFreshnessChecker({ dirs: [{ dir, prefix: 'src', recursive: true }], bootedAtMs: Date.now() - 5_000, ttlMs: 0 });
    assert.equal(check().restartRequired, false);
    const future = new Date(Date.now() + 5_000);
    fs.utimesSync(f, future, future);
    assert.deepEqual(check().staleFiles, ['src/sub/a.mjs']);
  });

  it('enforces stealth-safe content-hashed branding assets and blocks implicit favicon paths', async () => {
    for (const p of ['/favicon.ico', '/apple-touch-icon.png', '/apple-touch-icon-precomposed.png']) {
      assert.equal(IMPLICIT_BRAND_PATHS.has(p), true);
      assert.equal(isImplicitBrandPath(p), true);
    }
    const brand = createBrandAssets({ prefix: '/v1', appSlug: 'demo' });
    const iconPath = brand.register('icon', '<svg></svg>', 'image/svg+xml; charset=utf-8', 'icon.svg');
    assert.match(iconPath, /^\/v1\/demo-icon-[a-f0-9]{10}\.svg$/);
    assert.equal(brand.has('/v1/icon.svg'), false);
    assert.equal(brand.has('/favicon.ico'), false);

    const server = http.createServer((req, res) => {
      const url = new URL(req.url || '/', `http://${req.headers.host || '127.0.0.1'}`);
      if (isImplicitBrandPath(url.pathname)) return stealthDrop(req, res, { mode: 'destroy' });
      if (brand.serve(req, res, url.pathname)) return;
      return stealthDrop(req, res, { mode: 'destroy' });
    });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const base = `http://127.0.0.1:${server.address().port}`;
    try {
      for (const p of ['/', '/favicon.ico', '/apple-touch-icon.png', '/apple-touch-icon-precomposed.png', '/v1/icon.svg']) {
        await assert.rejects(() => fetch(`${base}${p}`));
      }
      const okRes = await fetch(`${base}${iconPath}`);
      assert.equal(okRes.status, 200);
      assert.match(okRes.headers.get('cache-control') || '', /immutable/);
      assert.equal(okRes.headers.get('x-content-type-options'), 'nosniff');
      assert.equal(await okRes.text(), '<svg></svg>');
    } finally {
      await new Promise((r) => server.close(r));
    }
  });
});
