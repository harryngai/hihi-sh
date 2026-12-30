// ---
// name: cf-setup.mjs
// description: Idempotent Cloudflare Named Tunnel and DNS provisioning for hihi setup remote.
// version: 1.23.1
// updated: 2026.12.30
// ---

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const hostname = (process.argv[2] || '').trim().toLowerCase();
const serviceUrl = (process.argv[3] || 'http://host.docker.internal:8765').trim();
const cfgFile = process.env.HIHI_CFG_FILE || path.join(process.env.HOME || '', '.config/hihi/hihi.conf');

const TTY_ERR = process.stderr.isTTY;
const TTY_OUT = process.stdout.isTTY;
const fail = (msg) => {
  const tag = TTY_ERR ? '\x1b[1;31m[hihi-remote]\x1b[0m' : '[hihi-remote]';
  console.error(`${tag} ${msg}\n`);
  process.exit(1);
};
const okLog = (msg) => {
  const tag = TTY_OUT ? '\x1b[1;32m[hihi-remote]\x1b[0m' : '[hihi-remote]';
  console.log(`${tag} ${msg}\n`);
};

if (hostname.length > 253 || !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(hostname)) {
  fail('invalid hostname (example: hihi.yourdomain.com)');
}

if (!/^http:\/\/(?:127\.0\.0\.1|host\.docker\.internal):[1-9]\d{0,4}$/.test(serviceUrl) || Number(serviceUrl.split(':').pop()) > 65535) {
  fail('expected a local hihi service URL');
}

function readConfig(file) {
  try {
    if (!fs.lstatSync(file).isFile()) fail('expected a regular hihi.conf');
    return fs.readFileSync(file, 'utf8');
  } catch (e) {
    if (e.code === 'ENOENT') return '';
    fail('cannot read hihi.conf');
  }
}
const original = readConfig(cfgFile);

function readConfEnv(text) {
  const out = Object.create(null);
  const lines = text.split(/\r?\n/);
  let sec = '';
  for (const raw of lines) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    if (/^\[.*\]$/.test(line)) { sec = line; continue; }
    const eq = line.indexOf('=');
    if (eq === -1) continue;
    const k = line.slice(0, eq).trim();
    let v = line.slice(eq + 1).trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
      v = v.slice(1, -1);
    }
    if ((sec === '[env]' && /^CLOUDFLARE_/.test(k)) || (sec === '[hihi]' && /^HIHI_CF_/.test(k))) out[k] = v;
  }
  return out;
}

const confEnv = readConfEnv(original);
const apiToken = process.env.CLOUDFLARE_API_TOKEN || confEnv.CLOUDFLARE_API_TOKEN || '';
let accountId = process.env.CLOUDFLARE_ACCOUNT_ID || confEnv.CLOUDFLARE_ACCOUNT_ID || '';

if (!apiToken) {
  fail('missing CLOUDFLARE_API_TOKEN in env or ~/.config/hihi/hihi.conf [env]');
}

async function cfApi(method, apiPath, body, withInfo = false) {
  const res = await fetch(`https://api.cloudflare.com/client/v4${apiPath}`, {
    method, signal: AbortSignal.timeout(15000), redirect: 'error',
    headers: {
      Authorization: `Bearer ${apiToken}`,
      'Content-Type': 'application/json',
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.success !== true || data.result == null) {
    const msg = (data.errors || []).map((e) => `${e.code || res.status}: ${e.message}`).join('; ') || `HTTP ${res.status}`;
    const hint = (res.status === 403 || /\b10000\b/.test(msg))
      ? ' (check CLOUDFLARE_API_TOKEN permissions: Account -> Cloudflare Tunnel: Edit, Zone -> DNS: Edit)'
      : '';
    throw new Error(`Cloudflare API (${method} ${apiPath}): ${msg}${hint}`);
  }
  return withInfo ? data : data.result;
}

function upsertHihiConf(file, updates) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  if (readConfig(file) !== original) fail('hihi.conf changed during setup. Not overwriting it.');
  const lines = original ? original.split(/\r?\n/) : [];
  const keys = Object.keys(updates);
  const seen = new Set();
  const out = [];
  let inSec = false;
  const hasSec = lines.some((l) => l.trim() === '[hihi]');

  for (const raw of lines) {
    const t = raw.trim();
    if (/^\[.*\]$/.test(t)) {
      if (inSec) {
        for (const k of keys) {
          if (!seen.has(k)) { out.push(`${k} = ${updates[k]}`); seen.add(k); }
        }
      }
      inSec = t === '[hihi]';
      out.push(raw);
      continue;
    }
    if (inSec && t && !t.startsWith('#') && t.includes('=')) {
      const k = t.slice(0, t.indexOf('=')).trim();
      if (Object.hasOwn(updates, k)) {
        out.push(`${k} = ${updates[k]}`);
        seen.add(k);
        continue;
      }
    }
    out.push(raw);
  }

  if (inSec) {
    for (const k of keys) {
      if (!seen.has(k)) { out.push(`${k} = ${updates[k]}`); seen.add(k); }
    }
  } else if (!hasSec) {
    out.unshift('[hihi]', ...keys.map((k) => `${k} = ${updates[k]}`), '');
  }

  const tmp = `${file}.${crypto.randomUUID()}.tmp`;
  try {
    fs.writeFileSync(tmp, out.join('\n').replace(/\n*$/, '\n'), { mode: 0o600, flag: 'wx' });
    fs.renameSync(tmp, file);
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}

(async () => {
  if (!accountId) {
    const accs = await cfApi('GET', '/accounts');
    if (!accs || accs.length === 0) throw new Error('No Cloudflare accounts found for this token');
    if (accs.length > 1) throw new Error('Multiple Cloudflare accounts found; set CLOUDFLARE_ACCOUNT_ID');
    accountId = accs[0].id;
  }

  if (!/^[0-9a-f]{32}$/i.test(accountId)) throw new Error('invalid Cloudflare account ID');
  const zones = [];
  for (let page = 1; ; page++) {
    const res = await cfApi('GET', `/zones?status=active&per_page=50&page=${page}`, undefined, true);
    if (Array.isArray(res.result)) zones.push(...res.result);
    const totalPages = res.result_info?.total_pages || 1;
    if (page >= totalPages) break;
  }
  const zone = zones
    .filter((z) => z.account?.id === accountId && (hostname === z.name || hostname.endsWith(`.${z.name}`)))
    .sort((a, b) => b.name.length - a.name.length)[0];
  if (!zone) {
    throw new Error(`No active Cloudflare zone found matching '${hostname}'`);
  }

  const tunnelName = `hihi-${hostname.replace(/[^a-z0-9-]/g, '-')}`.slice(0, 128);
  const base = `/accounts/${accountId}/cfd_tunnel`;
  const dns = `/zones/${zone.id}/dns_records`;
  const [tunnels, records] = await Promise.all([
    cfApi('GET', `${base}?name=${encodeURIComponent(tunnelName)}&is_deleted=false`),
    cfApi('GET', `${dns}?name=${encodeURIComponent(hostname)}`),
  ]);
  if (!Array.isArray(tunnels) || !Array.isArray(records) || tunnels.length > 1 || records.length > 1) {
    throw new Error('Ambiguous tunnel or DNS ownership. No changes made.');
  }
  let [tunnel] = tunnels;
  const [record] = records;
  if (record && (!tunnel || record.name !== hostname || record.type !== 'CNAME' ||
      record.content !== `${tunnel.id}.cfargotunnel.com` || !record.proxied)) {
    throw new Error(`DNS already in use: ${hostname}. Choose an unused hostname.`);
  }
  const existing = Boolean(tunnel);
  if (existing) {
    if (tunnel.name !== tunnelName || !confEnv.HIHI_CF_TOKEN || confEnv.HIHI_CF_URL !== `https://${hostname}`) {
      throw new Error('Cannot verify this tunnel against local hihi.conf. No changes made.');
    }
  } else {
    tunnel = await cfApi('POST', base, {
      name: tunnelName, tunnel_secret: crypto.randomBytes(32).toString('base64'), config_src: 'cloudflare',
    });
  }
  if (!/^[a-f0-9-]{36}$/i.test(tunnel.id)) throw new Error('Invalid tunnel ID');
  const runToken = await cfApi('GET', `${base}/${tunnel.id}/token`);
  if (typeof runToken !== 'string' || !runToken || /\s/.test(runToken)) throw new Error('Invalid tunnel token');
  const configPath = `${base}/${tunnel.id}/configurations`;
  if (existing) {
    if (confEnv.HIHI_CF_TOKEN !== runToken) throw new Error('Tunnel token does not match. No changes made.');
    const { config } = await cfApi('GET', configPath);
    const rules = config?.ingress;
    if (rules?.length !== 2 || rules[0].hostname !== hostname || rules[0].service !== serviceUrl ||
        rules[0].path || rules[1].hostname || !['http_status:502', 'http_status:404'].includes(rules[1].service)) {
      throw new Error('Tunnel routes differ. Review them in Cloudflare. No changes made.');
    }
  } else {
    await cfApi('PUT', configPath, {
      config: { ingress: [{ hostname, service: serviceUrl }, { service: 'http_status:502' }] },
    });
  }

  // Never update a DNS record, even if the name appeared free during preflight.
  if (!record) {
    await cfApi('POST', dns, {
      type: 'CNAME', name: hostname, content: `${tunnel.id}.cfargotunnel.com`, proxied: true,
    });
  }

  if (!existing) upsertHihiConf(cfgFile, {
    HIHI_CF_TOKEN: runToken,
    HIHI_CF_URL: `https://${hostname}`,
  });

  okLog(`configured tunnel '${tunnelName}' -> https://${hostname} (saved to ${cfgFile})`);
})().catch((err) => {
  fail(err.message);
});
