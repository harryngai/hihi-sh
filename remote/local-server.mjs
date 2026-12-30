// ---
// name: local-server.mjs
// description: Shared /_local/* control plane, stealth 502 drop, strict security headers, bounded body readers, and stale .mjs detector.
// version: 1.0.0
// updated: 2026.12.30
// upstream: hihi-local-web/template/lib/local-server.mjs
// ---
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { isDirectLocalhost } from './auth.mjs';
import { renderSvg } from './qr.mjs';

export const IMPLICIT_BRAND_PATHS = new Set([
  '/favicon.ico',
  '/apple-touch-icon.png',
  '/apple-touch-icon-precomposed.png',
]);

export function isImplicitBrandPath(pathname) {
  return IMPLICIT_BRAND_PATHS.has(String(pathname || '').toLowerCase());
}

/**
 * Build an allowlisted, content-hashed branding asset registry for stealth-safe apps.
 * Never registers unhashed generic filenames or domain-wide implicit browser paths.
 */
export function createBrandAssets({ prefix = '', appSlug = 'app', hashLen = 10, maxAge = 86400 } = {}) {
  const cleanPrefix = String(prefix || '').replace(/\/+$/, '');
  const cleanSlug = String(appSlug || 'app').toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '') || 'app';
  const files = new Map();
  const urls = new Map();

  function register(key, rawData, contentType, filename = key) {
    const data = Buffer.isBuffer(rawData) ? rawData : Buffer.from(rawData);
    const ext = path.extname(filename).toLowerCase() || '';
    const rawStem = path.basename(filename, ext).toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '') || 'asset';
    const stem = rawStem.startsWith(`${cleanSlug}-`) ? rawStem : `${cleanSlug}-${rawStem}`;
    const hash = crypto.createHash('sha256').update(data).digest('hex').slice(0, hashLen);
    const assetPath = `${cleanPrefix}/${stem}-${hash}${ext}`;
    if (isImplicitBrandPath(assetPath)) {
      throw new Error(`Refusing to register implicit browser brand path: ${assetPath}`);
    }
    files.set(assetPath, { data, contentType });
    urls.set(key, assetPath);
    return assetPath;
  }

  function url(key) {
    return urls.get(key) || '';
  }

  function has(pathname) {
    return files.has(pathname);
  }

  function serve(req, res, pathname) {
    const entry = files.get(pathname);
    if (!entry) return false;
    const method = req?.method || 'GET';
    if (method !== 'GET' && method !== 'HEAD') return false;
    res.writeHead(200, {
      'Content-Type': entry.contentType,
      'Content-Length': entry.data.length,
      'Cache-Control': `public, max-age=${maxAge}, immutable`,
      'X-Content-Type-Options': 'nosniff',
      'X-Robots-Tag': 'noindex, nofollow, noarchive',
    });
    if (method === 'HEAD') res.end();
    else res.end(entry.data);
    return true;
  }

  return { register, url, has, serve, paths: () => [...files.keys()] };
}

export const DEFAULT_CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data: blob:",
  "connect-src 'self'",
  "font-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "frame-ancestors 'none'",
  "form-action 'self'",
].join('; ');

export const DEFAULT_PERMISSIONS_POLICY =
  'publickey-credentials-create=(self), publickey-credentials-get=(self), camera=(), microphone=(), geolocation=()';

export function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function setSecurityHeaders(res, {
  csp = DEFAULT_CSP,
  permissionsPolicy = DEFAULT_PERMISSIONS_POLICY,
  cacheControl = 'private, no-store',
  referrerPolicy = 'no-referrer',
} = {}) {
  res.setHeader('Content-Security-Policy', csp);
  res.setHeader('Permissions-Policy', permissionsPolicy);
  res.setHeader('Cache-Control', cacheControl);
  res.setHeader('Referrer-Policy', referrerPolicy);
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
}

export function jsonRes(res, status, value, extraHeaders = {}) {
  const body = Buffer.from(JSON.stringify(value), 'utf8');
  if (!res.getHeader('Cache-Control')) res.setHeader('Cache-Control', 'private, no-store');
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': body.length,
    ...extraHeaders,
  });
  res.end(body);
}

export function textRes(res, status, text, contentType = 'text/plain; charset=utf-8', extraHeaders = {}) {
  const body = Buffer.from(String(text ?? ''), 'utf8');
  res.writeHead(status, {
    'Content-Type': contentType,
    'Content-Length': body.length,
    ...extraHeaders,
  });
  res.end(body);
}

export async function readBoundedBytes(req, maxBytes = 65536) {
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > maxBytes) {
      req.resume();
      const err = new Error('Request body too large');
      err.status = 413;
      err.code = 'payload_too_large';
      throw err;
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, size);
}

export async function readJsonBody(req, maxBytes = 65536) {
  const buf = await readBoundedBytes(req, maxBytes);
  const raw = buf.toString('utf8');
  if (!raw.trim()) return {};
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      const err = new Error('Expected a JSON object');
      err.status = 400;
      throw err;
    }
    return parsed;
  } catch (cause) {
    if (cause?.status) throw cause;
    const err = new Error('Malformed JSON body');
    err.status = 400;
    throw err;
  }
}

export async function readFormBody(req, maxBytes = 4096) {
  const buf = await readBoundedBytes(req, maxBytes);
  return new URLSearchParams(buf.toString('utf8'));
}

export function stealthDrop(req, res, { mode = 'destroy' } = {}) {
  if (mode === 'http502') {
    setSecurityHeaders(res, { cacheControl: 'no-store' });
    textRes(res, 502, 'Bad Gateway\n', 'text/plain; charset=utf-8');
    return;
  }
  req.socket.destroy();
}

export function createFreshnessChecker({ dirs = [], bootedAtMs = Date.now(), ttlMs = 5000 } = {}) {
  const bootMs = Number.isFinite(bootedAtMs) ? bootedAtMs : Date.now();
  const bootedAt = new Date(bootMs).toISOString();
  const cacheTtl = Number.isFinite(ttlMs) && ttlMs >= 0 ? ttlMs : 5000;
  let cachedAt = 0;
  let cachedValue = null;

  function scanDir(baseDir, prefix, recursive, out) {
    let entries;
    try {
      entries = fs.readdirSync(baseDir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
      const full = path.join(baseDir, entry.name);
      if (entry.isDirectory()) {
        if (recursive) scanDir(full, rel, true, out);
        continue;
      }
      if (!entry.isFile() || !entry.name.endsWith('.mjs')) continue;
      try {
        const st = fs.statSync(full);
        if (st.mtimeMs > bootMs) out.push(rel);
      } catch {}
    }
  }

  return function checkFreshness(force = false) {
    const now = Date.now();
    if (!force && cachedValue && cacheTtl > 0 && now - cachedAt < cacheTtl) {
      return cachedValue;
    }
    const staleFiles = [];
    for (const spec of dirs) {
      if (!spec || typeof spec.dir !== 'string') continue;
      scanDir(spec.dir, spec.prefix || '', Boolean(spec.recursive), staleFiles);
    }
    staleFiles.sort();
    cachedAt = now;
    cachedValue = {
      restartRequired: staleFiles.length > 0,
      staleFiles,
      bootedAt,
    };
    return cachedValue;
  };
}

function renderLocalQrPage(target) {
  const svg = renderSvg(target, { pad: 4, size: 280 });
  const label = target.startsWith('otpauth://')
    ? 'Scan with Authenticator App (2FA)'
    : 'Scan with Phone Camera';
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>QR Setup</title>
</head>
<body>
  <main>
    <h1>${escapeHtml(label)}</h1>
    <div>${svg}</div>
    <p><code>${escapeHtml(target)}</code></p>
  </main>
</body>
</html>`;
}

export async function handleLocalControl(req, res, url, {
  auth,
  port,
  getHealthExtra,
  onRevoke,
  enableQrPage = true,
  onCustom,
} = {}) {
  setSecurityHeaders(res, { cacheControl: 'no-store' });
  if (!isDirectLocalhost(req) || auth?.hasAnyBearerHeader?.(req)) {
    jsonRes(res, 403, { error: 'Localhost only' });
    return true;
  }

  const pathname = url.pathname;
  const method = req.method || 'GET';

  if (pathname === '/_local/health' && method === 'GET') {
    const extra = typeof getHealthExtra === 'function' ? await getHealthExtra() : {};
    jsonRes(res, 200, {
      ...auth.healthInfo(port),
      ...extra,
    });
    return true;
  }

  if (pathname === '/_local/pair' && method === 'POST') {
    try {
      const pair = auth.createPairToken();
      jsonRes(res, 200, { ok: true, ...pair });
    } catch (err) {
      jsonRes(res, 429, { error: err.message });
    }
    return true;
  }

  if (pathname === '/_local/revoke' && method === 'POST') {
    let body = {};
    try {
      body = await readJsonBody(req);
    } catch (err) {
      jsonRes(res, err.status || 400, { error: err.message });
      return true;
    }
    const result = auth.revokeAll({
      resetTotp: body.resetTotp !== undefined ? Boolean(body.resetTotp) : true,
      resetPasskeys: body.resetPasskeys !== undefined ? Boolean(body.resetPasskeys) : true,
      revokeBearer: body.revokeBearer !== undefined ? Boolean(body.revokeBearer) : true,
    });
    if (typeof onRevoke === 'function') await onRevoke(result, body);
    jsonRes(res, 200, result);
    return true;
  }

  if (enableQrPage && pathname === '/_local/qr' && method === 'GET') {
    const target = (url.searchParams.get('u') || '').trim();
    if (!/^(https?:\/\/|otpauth:\/\/)/.test(target)) {
      textRes(res, 400, 'Invalid QR target');
      return true;
    }
    try {
      const html = renderLocalQrPage(target);
      textRes(res, 200, html, 'text/html; charset=utf-8');
    } catch (err) {
      textRes(res, 400, err.message || 'QR error');
    }
    return true;
  }

  if (typeof onCustom === 'function') {
    const handled = await onCustom(req, res, url);
    if (handled) return true;
  }

  jsonRes(res, 404, { error: 'Not found' });
  return true;
}
