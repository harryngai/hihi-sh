// ---
// name: cf-setup.mjs
// description: Idempotent Cloudflare Named Tunnel & DNS provisioning (Mode A shared host tunnel + Mode B dedicated tunnel).
// version: 1.0.0
// updated: 2026.12.30
// upstream: hihi-local-web/template/scripts/cf-setup.mjs
// ---
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const HOSTNAME_RE = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
const SERVICE_RE = /^http:\/\/(?:127\.0\.0\.1|host\.docker\.internal):[1-9]\d{0,4}$/;
const ACCOUNT_ID_RE = /^[0-9a-f]{32}$/i;
const TUNNEL_ID_RE = /^[a-f0-9-]{36}$/i;

function readRegularFile(filePath) {
  try {
    const st = fs.lstatSync(filePath);
    if (!st.isFile() || st.isSymbolicLink()) {
      throw new Error(`Expected a regular file: ${filePath}`);
    }
    return fs.readFileSync(filePath, 'utf8');
  } catch (err) {
    if (err.code === 'ENOENT') return null;
    throw err;
  }
}

function writeSecretFileAtomic(filePath, content, expectedOriginal = null) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true, mode: 0o700 });
  if (expectedOriginal !== null) {
    const current = readRegularFile(filePath);
    if (current !== expectedOriginal) {
      throw new Error(`File changed during setup; refusing to overwrite: ${filePath}`);
    }
  }
  const tmp = `${filePath}.${process.pid}.${crypto.randomUUID().slice(0, 8)}.tmp`;
  const fd = fs.openSync(tmp, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_NOFOLLOW, 0o600);
  try {
    fs.writeFileSync(fd, content, 'utf8');
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  try {
    fs.renameSync(tmp, filePath);
    try {
      fs.chmodSync(filePath, 0o600);
    } catch {}
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}

function upsertEnvFile(filePath, updates) {
  const original = readRegularFile(filePath);
  const lines = original ? original.split(/\r?\n/) : [];
  const seen = new Set();
  const out = [];
  for (const raw of lines) {
    const trimmed = raw.trim();
    if (trimmed && !trimmed.startsWith('#') && trimmed.includes('=')) {
      const k = trimmed.slice(0, trimmed.indexOf('=')).trim();
      if (Object.hasOwn(updates, k)) {
        out.push(`${k}=${updates[k]}`);
        seen.add(k);
        continue;
      }
    }
    out.push(raw);
  }
  for (const [k, v] of Object.entries(updates)) {
    if (!seen.has(k)) out.push(`${k}=${v}`);
  }
  writeSecretFileAtomic(filePath, `${out.join('\n').replace(/\n*$/, '\n')}`, original);
}

function normalizeService(serviceUrl) {
  const clean = String(serviceUrl || '').trim().replace(/\/+$/, '');
  if (!SERVICE_RE.test(clean) || Number(clean.split(':').pop()) > 65535) {
    throw new Error(`Invalid local service URL: ${serviceUrl}`);
  }
  return clean;
}

function normalizeHostname(hostname) {
  const clean = String(hostname || '').trim().toLowerCase();
  if (clean.length > 253 || !HOSTNAME_RE.test(clean)) {
    throw new Error(`Invalid hostname: ${hostname}`);
  }
  return clean;
}

function makeCfApi(apiToken, fetchImpl) {
  if (!apiToken) throw new Error('Missing CLOUDFLARE_API_TOKEN');
  return async function cfApi(method, apiPath, body, withInfo = false) {
    const res = await fetchImpl(`https://api.cloudflare.com/client/v4${apiPath}`, {
      method,
      signal: AbortSignal.timeout(15_000),
      redirect: 'error',
      headers: {
        Authorization: `Bearer ${apiToken}`,
        'Content-Type': 'application/json',
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.success !== true || (method !== 'DELETE' && data.result == null)) {
      const msg = (data.errors || []).map((e) => `${e.code || res.status}: ${e.message}`).join('; ') || `HTTP ${res.status}`;
      throw new Error(`Cloudflare API (${method} ${apiPath}): ${msg}`);
    }
    return withInfo ? data : data.result;
  };
}

async function resolveAccountId(cfApi, configuredAccountId = '') {
  let accountId = String(configuredAccountId || '').trim();
  if (!accountId) {
    const accs = await cfApi('GET', '/accounts');
    if (!Array.isArray(accs) || accs.length === 0) throw new Error('No Cloudflare accounts found for this token');
    if (accs.length > 1) throw new Error('Multiple Cloudflare accounts found; set CLOUDFLARE_ACCOUNT_ID');
    accountId = accs[0].id;
  }
  if (!ACCOUNT_ID_RE.test(accountId)) throw new Error('Invalid Cloudflare account ID');
  return accountId;
}

async function findZoneForHostname(cfApi, accountId, hostname) {
  const zones = [];
  for (let page = 1; ; page++) {
    const res = await cfApi('GET', `/zones?status=active&per_page=50&page=${page}`, undefined, true);
    if (Array.isArray(res.result)) zones.push(...res.result);
    if (page >= (res.result_info?.total_pages || 1)) break;
  }
  const zone = zones
    .filter((z) => z.account?.id === accountId && (hostname === z.name || hostname.endsWith(`.${z.name}`)))
    .sort((a, b) => b.name.length - a.name.length)[0];
  if (!zone) throw new Error(`No active Cloudflare zone matching '${hostname}'`);
  return zone;
}

function sameIngressRule(a, b) {
  return (a?.hostname || undefined) === (b?.hostname || undefined)
    && (a?.path || undefined) === (b?.path || undefined)
    && a?.service === b?.service;
}

function validateTokenFile(tokenFile, runToken) {
  if (!tokenFile) return;
  const existing = readRegularFile(tokenFile);
  if (existing !== null) {
    if (existing.trim() !== runToken) {
      throw new Error(`Existing token file does not match Cloudflare tunnel token: ${tokenFile}`);
    }
    try { fs.chmodSync(tokenFile, 0o600); } catch {}
    return;
  }
  writeSecretFileAtomic(tokenFile, `${runToken}\n`, null);
}

export async function provisionTunnel(opts = {}, { fetchImpl = fetch } = {}) {
  const apiToken = opts.apiToken || process.env.CLOUDFLARE_API_TOKEN || '';
  const cfApi = makeCfApi(apiToken, fetchImpl);
  const accountId = await resolveAccountId(cfApi, opts.accountId || process.env.CLOUDFLARE_ACCOUNT_ID || '');
  const base = `/accounts/${accountId}/cfd_tunnel`;

  // Mode A: Bootstrap empty shared host tunnel.
  if (opts.bootstrapSharedTunnel) {
    const tunnelName = String(opts.bootstrapSharedTunnel).trim().slice(0, 128);
    if (!/^[a-z0-9][a-z0-9-]{0,127}$/i.test(tunnelName)) {
      throw new Error(`Invalid tunnel name: ${tunnelName}`);
    }
    const existingList = await cfApi('GET', `${base}?name=${encodeURIComponent(tunnelName)}&is_deleted=false`);
    if (!Array.isArray(existingList) || existingList.length > 1) {
      throw new Error('Ambiguous tunnel state. No changes made.');
    }
    let [tunnel] = existingList;
    const created = !tunnel;
    if (!tunnel) {
      tunnel = await cfApi('POST', base, {
        name: tunnelName,
        tunnel_secret: crypto.randomBytes(32).toString('base64'),
        config_src: 'cloudflare',
      });
    }
    if (!TUNNEL_ID_RE.test(tunnel.id)) throw new Error('Invalid tunnel ID');
    const configPath = `${base}/${tunnel.id}/configurations`;
    if (created) {
      await cfApi('PUT', configPath, {
        config: { ingress: [{ service: 'http_status:502' }] },
      });
    }
    const runToken = await cfApi('GET', `${base}/${tunnel.id}/token`);
    if (typeof runToken !== 'string' || !runToken || /\s/.test(runToken)) {
      throw new Error('Invalid tunnel token');
    }
    validateTokenFile(opts.tokenFile, runToken);
    return { mode: 'bootstrap-shared', created, tunnelId: tunnel.id, tunnelName };
  }

  const hostname = normalizeHostname(opts.hostname);
  const zone = await findZoneForHostname(cfApi, accountId, hostname);
  const dnsPath = `/zones/${zone.id}/dns_records`;

  // Mode A: Remove single route from shared host tunnel.
  if (opts.removeRoute) {
    const tunnelName = String(opts.sharedTunnel || '').trim();
    if (!tunnelName) throw new Error('--remove-route requires --shared-tunnel <name>');
    const [tunnels, records] = await Promise.all([
      cfApi('GET', `${base}?name=${encodeURIComponent(tunnelName)}&is_deleted=false`),
      cfApi('GET', `${dnsPath}?name=${encodeURIComponent(hostname)}`),
    ]);
    if (!Array.isArray(tunnels) || tunnels.length !== 1) {
      throw new Error(`Shared tunnel '${tunnelName}' not found or ambiguous`);
    }
    const [tunnel] = tunnels;
    if (!TUNNEL_ID_RE.test(tunnel.id)) throw new Error('Invalid tunnel ID');
    const configPath = `${base}/${tunnel.id}/configurations`;
    const cfgDoc = await cfApi('GET', configPath);
    const rules = Array.isArray(cfgDoc?.config?.ingress) ? cfgDoc.config.ingress : [];
    const nextRules = rules.filter((r) => r.hostname !== hostname);
    const removedRoute = nextRules.length !== rules.length;
    if (removedRoute) {
      await cfApi('PUT', configPath, {
        config: { ...(cfgDoc.config || {}), ingress: nextRules },
      });
    }
    let removedDns = false;
    if (Array.isArray(records) && records.length === 1) {
      const rec = records[0];
      if (rec.type !== 'CNAME' || rec.content !== `${tunnel.id}.cfargotunnel.com`) {
        throw new Error(`DNS record for ${hostname} does not point to tunnel '${tunnelName}'`);
      }
      await cfApi('DELETE', `${dnsPath}/${rec.id}`);
      removedDns = true;
    } else if (Array.isArray(records) && records.length > 1) {
      throw new Error(`Ambiguous DNS records for ${hostname}`);
    }
    return { mode: 'remove-route', tunnelId: tunnel.id, tunnelName, hostname, removedRoute, removedDns };
  }

  // Mode B: Delete dedicated tunnel + its matching CNAME record.
  if (opts.deleteDedicated) {
    const tunnelName = String(opts.tunnelName || hostname.replace(/[^a-z0-9-]/g, '-')).slice(0, 128);
    const [tunnels, records] = await Promise.all([
      cfApi('GET', `${base}?name=${encodeURIComponent(tunnelName)}&is_deleted=false`),
      cfApi('GET', `${dnsPath}?name=${encodeURIComponent(hostname)}`),
    ]);
    if (!Array.isArray(tunnels) || tunnels.length !== 1) {
      throw new Error(`Dedicated tunnel '${tunnelName}' not found or ambiguous`);
    }
    const [tunnel] = tunnels;
    if (!TUNNEL_ID_RE.test(tunnel.id)) throw new Error('Invalid tunnel ID');
    let removedDns = false;
    if (Array.isArray(records) && records.length === 1) {
      const rec = records[0];
      if (rec.type !== 'CNAME' || rec.content !== `${tunnel.id}.cfargotunnel.com`) {
        throw new Error(`DNS record for ${hostname} does not point to tunnel '${tunnelName}'`);
      }
      await cfApi('DELETE', `${dnsPath}/${rec.id}`);
      removedDns = true;
    } else if (Array.isArray(records) && records.length > 1) {
      throw new Error(`Ambiguous DNS records for ${hostname}`);
    }
    await cfApi('DELETE', `${base}/${tunnel.id}`);
    if (opts.tokenFile) fs.rmSync(opts.tokenFile, { force: true });
    return { mode: 'delete-dedicated', tunnelId: tunnel.id, tunnelName, hostname, removedDns, removedTunnel: true };
  }

  const serviceUrl = normalizeService(opts.service);
  const pathRegex = opts.path ? String(opts.path).trim() : '';
  const desiredRule = {
    hostname,
    ...(pathRegex ? { path: pathRegex } : {}),
    service: serviceUrl,
  };

  // Mode A: Attach route to existing shared host tunnel.
  if (opts.sharedTunnel) {
    const tunnelName = String(opts.sharedTunnel).trim();
    const [tunnels, records] = await Promise.all([
      cfApi('GET', `${base}?name=${encodeURIComponent(tunnelName)}&is_deleted=false`),
      cfApi('GET', `${dnsPath}?name=${encodeURIComponent(hostname)}`),
    ]);
    if (!Array.isArray(tunnels) || tunnels.length !== 1) {
      throw new Error(`Shared tunnel '${tunnelName}' not found or ambiguous`);
    }
    if (!Array.isArray(records) || records.length > 1) {
      throw new Error(`Ambiguous DNS state for ${hostname}`);
    }
    const [tunnel] = tunnels;
    const [record] = records;
    if (!TUNNEL_ID_RE.test(tunnel.id)) throw new Error('Invalid tunnel ID');
    if (record && (record.name !== hostname || record.type !== 'CNAME' || record.content !== `${tunnel.id}.cfargotunnel.com` || !record.proxied)) {
      throw new Error(`DNS already in use: ${hostname}. Refusing to overwrite.`);
    }

    const configPath = `${base}/${tunnel.id}/configurations`;
    const cfgDoc = await cfApi('GET', configPath);
    const rules = Array.isArray(cfgDoc?.config?.ingress) ? cfgDoc.config.ingress : [];
    const hostRules = rules.filter((r) => r.hostname === hostname);
    if (hostRules.length > 1) {
      throw new Error(`Multiple existing ingress rules match ${hostname}. Review manually.`);
    }
    if (hostRules.length === 1 && !sameIngressRule(hostRules[0], desiredRule)) {
      throw new Error(`Existing ingress rule for ${hostname} differs. Refusing to overwrite.`);
    }
    const portConflict = rules.find((r) => r.hostname && r.hostname !== hostname && r.service === serviceUrl);
    if (portConflict) {
      throw new Error(`Port collision: ${serviceUrl} is already bound to ${portConflict.hostname}`);
    }

    if (hostRules.length === 0) {
      const catchAllIdx = rules.findIndex((r) => !r.hostname);
      const nextRules = catchAllIdx === -1
        ? [...rules, desiredRule, { service: 'http_status:502' }]
        : [...rules.slice(0, catchAllIdx), desiredRule, ...rules.slice(catchAllIdx)];
      await cfApi('PUT', configPath, {
        config: { ...(cfgDoc.config || {}), ingress: nextRules },
      });
    }

    if (!record) {
      await cfApi('POST', dnsPath, {
        type: 'CNAME',
        name: hostname,
        content: `${tunnel.id}.cfargotunnel.com`,
        proxied: true,
      });
    }

    if (opts.envFile && opts.envPrefix) {
      upsertEnvFile(opts.envFile, {
        [`${opts.envPrefix}_CF_URL`]: `https://${hostname}`,
        [`${opts.envPrefix}_TUNNEL_MODE`]: 'shared',
        [`${opts.envPrefix}_SHARED_TUNNEL`]: tunnelName,
      });
    }
    return {
      mode: 'shared',
      tunnelId: tunnel.id,
      tunnelName,
      hostname,
      url: `https://${hostname}`,
      updatedRoute: hostRules.length === 0,
      createdDns: !record,
    };
  }

  // Mode B: Dedicated per-app tunnel.
  const tunnelName = String(opts.tunnelName || hostname.replace(/[^a-z0-9-]/g, '-')).slice(0, 128);
  const catchAll = { service: 'http_status:502' };
  const [tunnels, records] = await Promise.all([
    cfApi('GET', `${base}?name=${encodeURIComponent(tunnelName)}&is_deleted=false`),
    cfApi('GET', `${dnsPath}?name=${encodeURIComponent(hostname)}`),
  ]);
  if (!Array.isArray(tunnels) || !Array.isArray(records) || tunnels.length > 1 || records.length > 1) {
    throw new Error('Ambiguous tunnel or DNS ownership. No changes made.');
  }
  let [tunnel] = tunnels;
  const [record] = records;
  if (record && (!tunnel || record.name !== hostname || record.type !== 'CNAME' ||
      record.content !== `${tunnel.id}.cfargotunnel.com` || !record.proxied)) {
    throw new Error(`DNS already in use: ${hostname}. Refusing to overwrite.`);
  }

  const existing = Boolean(tunnel);
  if (!existing) {
    tunnel = await cfApi('POST', base, {
      name: tunnelName,
      tunnel_secret: crypto.randomBytes(32).toString('base64'),
      config_src: 'cloudflare',
    });
  }
  if (!TUNNEL_ID_RE.test(tunnel.id)) throw new Error('Invalid tunnel ID');
  const runToken = await cfApi('GET', `${base}/${tunnel.id}/token`);
  if (typeof runToken !== 'string' || !runToken || /\s/.test(runToken)) {
    throw new Error('Invalid tunnel token');
  }

  const configPath = `${base}/${tunnel.id}/configurations`;
  if (existing) {
    const cfgDoc = await cfApi('GET', configPath);
    const rules = cfgDoc?.config?.ingress;
    const validCatchAll = sameIngressRule(rules?.[1], catchAll) || sameIngressRule(rules?.[1], { service: 'http_status:404' });
    if (!Array.isArray(rules) || rules.length !== 2 || !sameIngressRule(rules[0], desiredRule) || !validCatchAll) {
      throw new Error('Tunnel routes differ. Review them in Cloudflare. No changes made.');
    }
    validateTokenFile(opts.tokenFile, runToken);
  } else {
    await cfApi('PUT', configPath, {
      config: { ingress: [desiredRule, catchAll] },
    });
    validateTokenFile(opts.tokenFile, runToken);
  }

  if (!record) {
    await cfApi('POST', dnsPath, {
      type: 'CNAME',
      name: hostname,
      content: `${tunnel.id}.cfargotunnel.com`,
      proxied: true,
    });
  }

  if (opts.envFile && opts.envPrefix) {
    upsertEnvFile(opts.envFile, {
      [`${opts.envPrefix}_CF_URL`]: `https://${hostname}`,
      [`${opts.envPrefix}_TUNNEL_MODE`]: 'dedicated',
      ...(opts.tokenFile ? { [`${opts.envPrefix}_CF_TOKEN_FILE`]: opts.tokenFile } : { [`${opts.envPrefix}_CF_TOKEN`]: runToken }),
    });
  }

  return {
    mode: 'dedicated',
    created: !existing,
    tunnelId: tunnel.id,
    tunnelName,
    hostname,
    url: `https://${hostname}`,
  };
}

function parseArgs(argv) {
  const opts = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--') continue;
    if (arg === '--remove-route') opts.removeRoute = true;
    else if (arg === '--delete-dedicated') opts.deleteDedicated = true;
    else if (arg === '--bootstrap-shared-tunnel') opts.bootstrapSharedTunnel = argv[++i];
    else if (arg === '--shared-tunnel') opts.sharedTunnel = argv[++i];
    else if (arg === '--hostname') opts.hostname = argv[++i];
    else if (arg === '--service') opts.service = argv[++i];
    else if (arg === '--path') opts.path = argv[++i];
    else if (arg === '--tunnel-name') opts.tunnelName = argv[++i];
    else if (arg === '--token-file') opts.tokenFile = argv[++i];
    else if (arg === '--config-file' || arg === '--env-file') opts.envFile = argv[++i];
    else if (arg === '--env-prefix') opts.envPrefix = argv[++i];
    else if (!opts.hostname) opts.hostname = arg;
    else if (!opts.service) opts.service = arg;
    else throw new Error(`Unexpected argument: ${arg}`);
  }
  return opts;
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isMain) {
  provisionTunnel(parseArgs(process.argv.slice(2)))
    .then((res) => {
      console.log(`[cf-setup] ok: ${JSON.stringify(res)}`);
    })
    .catch((err) => {
      console.error(`[cf-setup] error: ${err.message}`);
      process.exit(1);
    });
}
