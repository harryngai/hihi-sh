import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, it } from 'node:test';
import { provisionTunnel } from '../template/scripts/cf-setup.mjs';

const tempDirs = [];
function makeTmpDir(prefix = 'hlw-cf-') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length) fs.rmSync(tempDirs.pop(), { recursive: true, force: true });
});

function makeMockCloudflare() {
  const accountId = 'a'.repeat(32);
  const zoneId = 'b'.repeat(32);
  const tunnels = new Map();
  const configs = new Map();
  const dns = [];
  let seq = 1;

  async function fetchImpl(url, init = {}) {
    const u = new URL(url);
    const method = init.method || 'GET';
    const body = init.body ? JSON.parse(init.body) : null;
    const p = u.pathname.replace(/^\/client\/v4/, '');
    const ok = (result, result_info) => ({
      ok: true,
      status: 200,
      async json() { return { success: true, result, ...(result_info ? { result_info } : {}) }; },
    });

    if (method === 'GET' && p === '/accounts') return ok([{ id: accountId }]);
    if (method === 'GET' && p === '/zones') return ok([{ id: zoneId, name: 'example.test', account: { id: accountId } }], { total_pages: 1 });
    if (method === 'GET' && p === `/accounts/${accountId}/cfd_tunnel`) {
      const name = u.searchParams.get('name');
      return ok([...tunnels.values()].filter((t) => !name || t.name === name));
    }
    const delTunnelMatch = p.match(new RegExp(`^/accounts/${accountId}/cfd_tunnel/([^/]+)$`));
    if (method === 'DELETE' && delTunnelMatch) {
      tunnels.delete(delTunnelMatch[1]);
      configs.delete(delTunnelMatch[1]);
      return ok({ id: delTunnelMatch[1] });
    }
    if (method === 'POST' && p === `/accounts/${accountId}/cfd_tunnel`) {
      const id = `00000000-0000-0000-0000-${String(seq++).padStart(12, '0')}`;
      const t = { id, name: body.name, config_src: body.config_src };
      tunnels.set(id, t);
      configs.set(id, { ingress: [] });
      return ok(t);
    }
    const tokenMatch = p.match(new RegExp(`^/accounts/${accountId}/cfd_tunnel/([^/]+)/token$`));
    if (method === 'GET' && tokenMatch) return ok(`tok_${tokenMatch[1]}`);
    const cfgMatch = p.match(new RegExp(`^/accounts/${accountId}/cfd_tunnel/([^/]+)/configurations$`));
    if (method === 'GET' && cfgMatch) return ok({ config: configs.get(cfgMatch[1]) });
    if (method === 'PUT' && cfgMatch) {
      configs.set(cfgMatch[1], body.config);
      return ok({ config: body.config });
    }
    if (method === 'GET' && p === `/zones/${zoneId}/dns_records`) {
      const name = u.searchParams.get('name');
      return ok(dns.filter((r) => !name || r.name === name));
    }
    if (method === 'POST' && p === `/zones/${zoneId}/dns_records`) {
      const rec = { id: `dns_${seq++}`, ...body };
      dns.push(rec);
      return ok(rec);
    }
    const delMatch = p.match(new RegExp(`^/zones/${zoneId}/dns_records/([^/]+)$`));
    if (method === 'DELETE' && delMatch) {
      const idx = dns.findIndex((r) => r.id === delMatch[1]);
      if (idx >= 0) dns.splice(idx, 1);
      return ok({ id: delMatch[1] });
    }
    throw new Error(`Unhandled mock CF request: ${method} ${p}`);
  }

  return { fetchImpl, tunnels, configs, dns };
}

describe('cf-setup.mjs Mode A & Mode B', () => {
  it('Mode B: creates dedicated tunnel with --path regex, 502 catch-all, CNAME, and 0600 token file', async () => {
    const dir = makeTmpDir();
    const tokenFile = path.join(dir, 'cf.token');
    const cf = makeMockCloudflare();
    const res = await provisionTunnel({
      apiToken: 'cf_test',
      accountId: 'a'.repeat(32),
      hostname: 'app.example.test',
      service: 'http://127.0.0.1:8780',
      path: '^/v1(/.*)?$',
      tokenFile,
    }, { fetchImpl: cf.fetchImpl });
    assert.equal(res.mode, 'dedicated');
    assert.equal(res.created, true);
    assert.equal(fs.lstatSync(tokenFile).mode & 0o077, 0);
    assert.deepEqual(cf.configs.get(res.tunnelId).ingress, [
      { hostname: 'app.example.test', path: '^/v1(/.*)?$', service: 'http://127.0.0.1:8780' },
      { service: 'http_status:502' },
    ]);
    assert.equal(cf.dns.length, 1);

    // Delete dedicated tunnel & matching CNAME
    const del = await provisionTunnel({
      apiToken: 'cf_test',
      accountId: 'a'.repeat(32),
      hostname: 'app.example.test',
      tokenFile,
      deleteDedicated: true,
    }, { fetchImpl: cf.fetchImpl });
    assert.equal(del.mode, 'delete-dedicated');
    assert.equal(del.removedDns, true);
    assert.equal(del.removedTunnel, true);
    assert.equal(cf.dns.length, 0);
    assert.equal(fs.existsSync(tokenFile), false);
  });

  it('Mode A: bootstraps shared tunnel, attaches multiple apps, guards port collisions, and removes single route', async () => {
    const dir = makeTmpDir();
    const tokenFile = path.join(dir, 'shared.token');
    const cf = makeMockCloudflare();
    const boot = await provisionTunnel({
      apiToken: 'cf_test',
      accountId: 'a'.repeat(32),
      bootstrapSharedTunnel: 'host-apps',
      tokenFile,
    }, { fetchImpl: cf.fetchImpl });
    assert.equal(boot.created, true);
    assert.equal(fs.lstatSync(tokenFile).mode & 0o077, 0);

    const a1 = await provisionTunnel({
      apiToken: 'cf_test',
      accountId: 'a'.repeat(32),
      sharedTunnel: 'host-apps',
      hostname: 'a1.example.test',
      service: 'http://127.0.0.1:8770',
      path: '^/v1(/.*)?$',
    }, { fetchImpl: cf.fetchImpl });
    assert.equal(a1.updatedRoute, true);

    // Idempotent rerun
    const a1Again = await provisionTunnel({
      apiToken: 'cf_test',
      accountId: 'a'.repeat(32),
      sharedTunnel: 'host-apps',
      hostname: 'a1.example.test',
      service: 'http://127.0.0.1:8770',
      path: '^/v1(/.*)?$',
    }, { fetchImpl: cf.fetchImpl });
    assert.equal(a1Again.updatedRoute, false);

    // Port collision blocked
    await assert.rejects(() => provisionTunnel({
      apiToken: 'cf_test',
      accountId: 'a'.repeat(32),
      sharedTunnel: 'host-apps',
      hostname: 'a2.example.test',
      service: 'http://127.0.0.1:8770',
    }, { fetchImpl: cf.fetchImpl }), /Port collision/);

    // Attach second app on different port
    await provisionTunnel({
      apiToken: 'cf_test',
      accountId: 'a'.repeat(32),
      sharedTunnel: 'host-apps',
      hostname: 'a2.example.test',
      service: 'http://127.0.0.1:8771',
    }, { fetchImpl: cf.fetchImpl });
    assert.equal(cf.configs.get(boot.tunnelId).ingress.length, 3);

    // Remove only a1; a2 and catch-all remain untouched
    const rm = await provisionTunnel({
      apiToken: 'cf_test',
      accountId: 'a'.repeat(32),
      sharedTunnel: 'host-apps',
      hostname: 'a1.example.test',
      removeRoute: true,
    }, { fetchImpl: cf.fetchImpl });
    assert.equal(rm.removedRoute, true);
    assert.equal(rm.removedDns, true);
    assert.deepEqual(cf.configs.get(boot.tunnelId).ingress, [
      { hostname: 'a2.example.test', service: 'http://127.0.0.1:8771' },
      { service: 'http_status:502' },
    ]);
  });

  it('refuses to overwrite conflicting DNS records', async () => {
    const cf = makeMockCloudflare();
    cf.dns.push({ id: 'd1', name: 'taken.example.test', type: 'CNAME', content: 'other.example.com', proxied: true });
    await assert.rejects(() => provisionTunnel({
      apiToken: 'cf_test',
      accountId: 'a'.repeat(32),
      hostname: 'taken.example.test',
      service: 'http://127.0.0.1:8780',
    }, { fetchImpl: cf.fetchImpl }), /DNS already in use/);
  });
});
