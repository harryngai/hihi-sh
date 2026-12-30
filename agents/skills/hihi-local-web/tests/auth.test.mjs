import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, it } from 'node:test';
import {
  AuthManager,
  createAuthStore,
  generateTotp,
  isDirectLocalhost,
  verifySameOrigin,
  verifyTotp,
} from '../template/lib/auth.mjs';

const tempDirs = [];
function makeTmpDir(prefix = 'hlw-auth-') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length) fs.rmSync(tempDirs.pop(), { recursive: true, force: true });
});

function encodeCbor(val) {
  function header(major, n) {
    if (n < 24) return Buffer.from([(major << 5) | n]);
    if (n < 256) return Buffer.from([(major << 5) | 24, n]);
    const b = Buffer.alloc(3);
    b[0] = (major << 5) | 25;
    b.writeUInt16BE(n, 1);
    return b;
  }
  if (typeof val === 'number') return val >= 0 ? header(0, val) : header(1, -1 - val);
  if (Buffer.isBuffer(val)) return Buffer.concat([header(2, val.length), val]);
  if (typeof val === 'string') {
    const b = Buffer.from(val, 'utf8');
    return Buffer.concat([header(3, b.length), b]);
  }
  if (val instanceof Map) {
    const parts = [header(5, val.size)];
    for (const [k, v] of val.entries()) parts.push(encodeCbor(k), encodeCbor(v));
    return Buffer.concat(parts);
  }
  throw new Error('Unsupported CBOR type');
}

function makeEcFixture(rpId, flagsByte = 0x41, count = 0) {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const jwk = publicKey.export({ format: 'jwk' });
  const cose = encodeCbor(new Map([
    [1, 2], [3, -7], [-1, 1],
    [-2, Buffer.from(jwk.x, 'base64url')],
    [-3, Buffer.from(jwk.y, 'base64url')],
  ]));
  const credId = crypto.randomBytes(16);
  const rpHash = crypto.createHash('sha256').update(rpId).digest();
  const signCount = Buffer.alloc(4);
  signCount.writeUInt32BE(count);
  const idLen = Buffer.alloc(2);
  idLen.writeUInt16BE(credId.length);
  const authData = Buffer.concat([rpHash, Buffer.from([flagsByte]), signCount, Buffer.alloc(16), idLen, credId, cose]);
  const attestationObject = encodeCbor(new Map([['fmt', 'none'], ['attStmt', new Map()], ['authData', authData]]));
  return { credId, privateKey, publicKey, rpHash, attestationObject };
}

function makeRsaFixture(rpId, flagsByte = 0x41, count = 0) {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const jwk = publicKey.export({ format: 'jwk' });
  const cose = encodeCbor(new Map([
    [1, 3], [3, -257],
    [-1, Buffer.from(jwk.n, 'base64url')],
    [-2, Buffer.from(jwk.e, 'base64url')],
  ]));
  const credId = crypto.randomBytes(16);
  const rpHash = crypto.createHash('sha256').update(rpId).digest();
  const signCount = Buffer.alloc(4);
  signCount.writeUInt32BE(count);
  const idLen = Buffer.alloc(2);
  idLen.writeUInt16BE(credId.length);
  const authData = Buffer.concat([rpHash, Buffer.from([flagsByte]), signCount, Buffer.alloc(16), idLen, credId, cose]);
  const attestationObject = encodeCbor(new Map([['fmt', 'none'], ['attStmt', new Map()], ['authData', authData]]));
  return { credId, privateKey, publicKey, rpHash, attestationObject };
}

function signAssertion(rpHash, challenge, origin, privateKey, flagsByte = 0x01, count = 0) {
  const clientDataJSON = Buffer.from(JSON.stringify({ type: 'webauthn.get', challenge, origin }));
  const signCount = Buffer.alloc(4);
  signCount.writeUInt32BE(count);
  const authData = Buffer.concat([rpHash, Buffer.from([flagsByte]), signCount]);
  const signed = Buffer.concat([authData, crypto.createHash('sha256').update(clientDataJSON).digest()]);
  const signature = crypto.sign('sha256', signed, privateKey);
  return {
    clientDataJSON: clientDataJSON.toString('base64url'),
    authenticatorData: authData.toString('base64url'),
    signature: signature.toString('base64url'),
  };
}

describe('auth.mjs core security', () => {
  it('enforces strict isDirectLocalhost against all 5 proxy headers', () => {
    const base = { socket: { remoteAddress: '127.0.0.1' }, headers: { host: '127.0.0.1:8790' } };
    assert.equal(isDirectLocalhost(base), true);
    for (const hdr of ['cf-ray', 'cf-connecting-ip', 'x-forwarded-for', 'x-forwarded-proto', 'forwarded']) {
      assert.equal(isDirectLocalhost({ ...base, headers: { ...base.headers, [hdr]: 'x' } }), false, hdr);
    }
    assert.equal(isDirectLocalhost({ ...base, headers: { host: 'example.com' } }), false);
    assert.equal(isDirectLocalhost({ ...base, socket: { remoteAddress: '192.168.1.5' } }), false);
  });

  it('enforces Safari-safe verifySameOrigin', () => {
    const origin = 'https://app.example.test';
    const base = { socket: { remoteAddress: '203.0.113.1' }, headers: { host: 'app.example.test', 'x-forwarded-proto': 'https' } };
    assert.equal(verifySameOrigin({ ...base, headers: { ...base.headers, origin } }, origin), true);
    assert.equal(verifySameOrigin({ ...base, headers: { ...base.headers, origin: 'https://evil.test' } }, origin), false);
    assert.equal(verifySameOrigin({ ...base, headers: { ...base.headers, origin: 'null', 'sec-fetch-site': 'same-origin' } }, origin), true);
    assert.equal(verifySameOrigin({ ...base, headers: { ...base.headers, origin: 'null', 'sec-fetch-site': 'cross-site' } }, origin), false);
    assert.equal(verifySameOrigin({ ...base, headers: { ...base.headers, origin: 'null', referer: `${origin}/v1/pair` } }, origin), true);
    assert.equal(verifySameOrigin({ ...base, headers: { ...base.headers, origin: 'null', referer: 'https://evil.test/' } }, origin), false);
  });

  it('skips TOTP on direct 127.0.0.1 and direct LAN, requires TOTP on tunnel/proxied traffic', () => {
    const dir = makeTmpDir();
    const auth = createAuthStore({ stateDir: dir, origin: 'https://app.example.test' });
    const localReq = { socket: { remoteAddress: '127.0.0.1' }, headers: { host: '127.0.0.1:8790' } };
    const lanReq = { socket: { remoteAddress: '192.168.1.20' }, headers: { host: '192.168.1.5:8790' } };
    const tunnelReq = { socket: { remoteAddress: '127.0.0.1' }, headers: { host: 'app.example.test', 'x-forwarded-proto': 'https', 'cf-ray': 'abc' } };
    const quickReq = { socket: { remoteAddress: '127.0.0.1' }, headers: { host: 'demo.trycloudflare.com', 'x-forwarded-for': '203.0.113.1' } };

    assert.equal(auth.needsTotpForPair(localReq), false);
    assert.equal(auth.needsTotpForPair(lanReq), false);
    assert.equal(auth.needsTotpForPair(tunnelReq), true);
    assert.equal(auth.needsTotpForPair(quickReq), true);

    const t1 = auth.createPairToken().token;
    const localPair = auth.redeemPairToken(t1, '', localReq);
    assert.equal(localPair.ok, true);
    assert.doesNotMatch(localPair.cookie, /;\s*Secure/i);
    assert.doesNotMatch(localPair.cookie, /^__Host-/);

    // Regression: Safari/Chrome form POST on http://127.0.0.1 may send Origin: null
    const localNullOrigin = {
      socket: { remoteAddress: '127.0.0.1' },
      headers: { host: '127.0.0.1:8790', origin: 'null', 'sec-fetch-site': 'same-origin' },
    };
    const tNull = auth.createPairToken().token;
    const nullPair = auth.redeemPairToken(tNull, '', localNullOrigin);
    assert.equal(nullPair.ok, true);
    assert.doesNotMatch(nullPair.cookie, /;\s*Secure/i);
    assert.doesNotMatch(nullPair.cookie, /^__Host-/);

    const t2 = auth.createPairToken().token;
    assert.equal(auth.redeemPairToken(t2, '', lanReq).ok, true);
    const t3 = auth.createPairToken().token;
    assert.equal(auth.redeemPairToken(t3, '', tunnelReq).ok, false);
    assert.equal(auth.redeemPairToken(t3, generateTotp(auth.state.totpSecret), tunnelReq).ok, true);
  });

  it('stores pair tokens only in memory as hashes, enforces single-use + TOTP rate limit + __Host- cookie', () => {
    const dir = makeTmpDir();
    const auth = createAuthStore({ stateDir: dir, origin: 'https://app.example.test', cookieName: 'demo_sess' });
    const { token } = auth.createPairToken();
    const rawOnDisk = fs.readFileSync(auth.stateFile, 'utf8');
    assert.equal(rawOnDisk.includes(token), false);
    assert.equal(rawOnDisk.includes('pairTokens'), false);

    const httpsReq = { socket: { remoteAddress: '198.51.100.5' }, headers: { host: 'app.example.test', 'x-forwarded-proto': 'https' } };
    const code = generateTotp(auth.state.totpSecret);
    assert.equal(verifyTotp(auth.state.totpSecret, code), true);

    for (let i = 0; i < 5; i++) {
      const fail = auth.redeemPairToken(token, '000000', httpsReq);
      assert.equal(fail.ok, false);
      assert.equal(fail.status, 401);
    }
    assert.equal(auth.redeemPairToken(token, code, httpsReq).status, 429);

    const httpsReq2 = { socket: { remoteAddress: '198.51.100.6' }, headers: { host: 'app.example.test', 'x-forwarded-proto': 'https' } };
    const ok = auth.redeemPairToken(token, code, httpsReq2);
    assert.equal(ok.ok, true);
    assert.match(ok.cookie, /^__Host-demo_sess=/);
    assert.match(ok.cookie, /SameSite=Strict/);
    assert.match(ok.cookie, /HttpOnly/);
    assert.match(ok.cookie, /Secure/);

    // Disk holds only SHA-256 digest of opaque session token
    assert.equal(fs.readFileSync(auth.stateFile, 'utf8').includes(ok.sessionToken), false);
    assert.equal(auth.redeemPairToken(token, code, httpsReq2).ok, false);

    // Single-device revocation works without affecting another session
    const second = auth.createSession('Phone');
    const c1 = ok.cookie.split(';')[0];
    const c2 = `demo_sess=${second.token}`;
    assert.ok(auth.verifySession(c1));
    assert.ok(auth.verifySession(c2));
    assert.equal(auth.revokeSession({ headers: { cookie: c1 } }), true);
    assert.equal(auth.verifySession(c1), null);
    assert.ok(auth.verifySession(c2));
  });

  it('verifies CBOR/COSE ES256 and RS256 passkeys, strict signCount rollback, and login rate limiting', () => {
    const dir = makeTmpDir();
    const origin = 'https://app.example.test';
    const auth = createAuthStore({ stateDir: dir, origin, userVerification: 'required' });
    const req = { socket: { remoteAddress: '203.0.113.10' }, headers: { host: 'app.example.test', 'x-forwarded-proto': 'https' } };

    // ES256 registration rejected when UV missing
    const noUv = makeEcFixture('app.example.test', 0x41, 0);
    const o0 = auth.createPasskeyRegistrationOptions(req);
    const cd0 = Buffer.from(JSON.stringify({ type: 'webauthn.create', challenge: o0.challenge, origin })).toString('base64url');
    assert.equal(auth.verifyPasskeyRegistration({ id: noUv.credId.toString('base64url'), clientDataJSON: cd0, attestationObject: noUv.attestationObject.toString('base64url') }, req).status, 403);

    // Valid ES256 registration (UP+UV+AT) with count=0
    const ec = makeEcFixture('app.example.test', 0x45, 0);
    const o1 = auth.createPasskeyRegistrationOptions(req);
    const cd1 = Buffer.from(JSON.stringify({ type: 'webauthn.create', challenge: o1.challenge, origin })).toString('base64url');
    const r1 = auth.verifyPasskeyRegistration({ id: ec.credId.toString('base64url'), clientDataJSON: cd1, attestationObject: ec.attestationObject.toString('base64url') }, req);
    assert.equal(r1.ok, true);

    // 0 -> 0 allowed
    const a0 = auth.createPasskeyLoginOptions(req);
    assert.equal(auth.verifyPasskeyLogin({ id: ec.credId.toString('base64url'), ...signAssertion(ec.rpHash, a0.challenge, origin, ec.privateKey, 0x05, 0) }, req).ok, true);

    // 0 -> 5 allowed
    const a1 = auth.createPasskeyLoginOptions(req);
    assert.equal(auth.verifyPasskeyLogin({ id: ec.credId.toString('base64url'), ...signAssertion(ec.rpHash, a1.challenge, origin, ec.privateKey, 0x05, 5) }, req).ok, true);

    // 5 -> 5 rejected and 5 -> 0 rejected
    const a2 = auth.createPasskeyLoginOptions(req);
    assert.equal(auth.verifyPasskeyLogin({ id: ec.credId.toString('base64url'), ...signAssertion(ec.rpHash, a2.challenge, origin, ec.privateKey, 0x05, 5) }, req).ok, false);
    const a3 = auth.createPasskeyLoginOptions(req);
    assert.equal(auth.verifyPasskeyLogin({ id: ec.credId.toString('base64url'), ...signAssertion(ec.rpHash, a3.challenge, origin, ec.privateKey, 0x05, 0) }, req).ok, false);

    // Valid RS256 registration & login
    const rsa = makeRsaFixture('app.example.test', 0x45, 1);
    const ro = auth.createPasskeyRegistrationOptions(req);
    const rcd = Buffer.from(JSON.stringify({ type: 'webauthn.create', challenge: ro.challenge, origin })).toString('base64url');
    assert.equal(auth.verifyPasskeyRegistration({ id: rsa.credId.toString('base64url'), clientDataJSON: rcd, attestationObject: rsa.attestationObject.toString('base64url') }, req).ok, true);
    const ra = auth.createPasskeyLoginOptions(req);
    assert.equal(auth.verifyPasskeyLogin({ id: rsa.credId.toString('base64url'), ...signAssertion(rsa.rpHash, ra.challenge, origin, rsa.privateKey, 0x05, 2) }, req).ok, true);

    // Passkey login rate limit triggers 429 after 10 failures
    const rateReq = { socket: { remoteAddress: '203.0.113.99' }, headers: { host: 'app.example.test', 'x-forwarded-proto': 'https' } };
    for (let i = 0; i < 10; i++) {
      assert.equal(auth.verifyPasskeyLogin({ id: 'bad', clientDataJSON: 'e30' }, rateReq).status, 403);
    }
    assert.equal(auth.verifyPasskeyLogin({ id: 'bad', clientDataJSON: 'e30' }, rateReq).status, 429);
  });

  it('migrates legacy state & allows login with legacy spki passkeys', () => {
    const dir = makeTmpDir();
    const file = path.join(dir, 'auth.json');
    const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
    const spki = publicKey.export({ format: 'der', type: 'spki' }).toString('base64url');
    const credId = crypto.randomBytes(12).toString('base64url');
    const rpHash = crypto.createHash('sha256').update('legacy.example.test').digest();
    fs.writeFileSync(file, JSON.stringify({
      secret: 'old-hmac-secret',
      pairTokens: { plaintextToken: Date.now() + 60_000 },
      totpSecret: 'JBSWY3DPEHPK3PXP',
      totpConfirmed: true,
      passkeys: [{ id: credId, spki, label: 'Legacy Key' }],
      intakeTokens: [{ id: 't1', label: 'Shortcut', digest: 'a'.repeat(64) }],
    }), { mode: 0o600 });

    const auth = new AuthManager({ stateDir: dir, origin: 'https://legacy.example.test' });
    assert.equal(auth.state.totpSecret, 'JBSWY3DPEHPK3PXP');
    assert.equal(auth.state.totpConfirmed, true);
    assert.equal(auth.state.bearerTokens.length, 1);
    const persisted = fs.readFileSync(file, 'utf8');
    assert.equal(persisted.includes('plaintextToken'), false);
    assert.equal(persisted.includes('old-hmac-secret'), false);

    const req = { socket: { remoteAddress: '203.0.113.5' }, headers: { host: 'legacy.example.test', 'x-forwarded-proto': 'https' } };
    const opts = auth.getAuthOptions(req);
    const login = auth.verifyAuth(req, { id: credId, ...signAssertion(rpHash, opts.challenge, 'https://legacy.example.test', privateKey, 0x01, 0) });
    assert.equal(login.ok, true);
  });

  it('isolates scoped Bearer tokens and rejects browser Origin headers', () => {
    const dir = makeTmpDir();
    const auth = createAuthStore({ stateDir: dir, origin: 'https://app.example.test', bearerPrefix: 'demo_in_' });
    const { id, token } = auth.createBearerToken('iOS');
    assert.match(token, /^demo_in_/);
    assert.equal(fs.readFileSync(auth.stateFile, 'utf8').includes(token), false);
    assert.equal(auth.hasAnyBearerHeader({ headers: { authorization: `Bearer ${token}` } }), true);
    assert.ok(auth.verifyBearer({ headers: { authorization: `Bearer ${token}` } }));
    assert.equal(auth.verifyBearer({ headers: { authorization: `Bearer ${token}`, origin: 'https://evil.test' } }), null);
    assert.equal(auth.revokeBearerToken(id), 1);
    assert.equal(auth.verifyBearer({ headers: { authorization: `Bearer ${token}` } }), null);
  });
});
