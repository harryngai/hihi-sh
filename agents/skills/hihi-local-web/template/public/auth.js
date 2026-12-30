// ---
// name: auth.js
// description: Zero-dependency browser WebAuthn helper (always sends attestationObject on registration).
// version: 1.0.0
// updated: 2026.12.30
// upstream: hihi-local-web/template/public/auth.js
// ---

export function b64uToBuf(str) {
  const normalized = String(str || '').replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, '=');
  const bin = atob(padded);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function bufToB64u(buf) {
  const bytes = new Uint8Array(buf);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function postJson(url, body) {
  const res = await fetch(url, {
    method: 'POST',
    credentials: 'same-origin',
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

export function isPasskeySupported() {
  return Boolean(typeof window !== 'undefined' && window.PublicKeyCredential && navigator.credentials);
}

export async function registerPasskey({
  optionsUrl = '/v1/api/passkey/reg-options',
  verifyUrl = '/v1/api/passkey/reg-verify',
  label = '',
} = {}) {
  if (!isPasskeySupported()) throw new Error('Passkeys are not supported in this browser.');
  const opts = await postJson(optionsUrl, {});
  opts.challenge = b64uToBuf(opts.challenge);
  if (opts.user && typeof opts.user.id === 'string') {
    opts.user.id = b64uToBuf(opts.user.id);
  }
  opts.excludeCredentials = (opts.excludeCredentials || []).map((c) => ({
    ...c,
    id: b64uToBuf(c.id),
  }));
  const cred = await navigator.credentials.create({ publicKey: opts });
  if (!cred) throw new Error('Passkey registration cancelled.');
  return postJson(verifyUrl, {
    id: cred.id,
    label,
    clientDataJSON: bufToB64u(cred.response.clientDataJSON),
    attestationObject: bufToB64u(cred.response.attestationObject),
  });
}

export async function loginWithPasskey({
  optionsUrl = '/v1/auth/passkey/options',
  verifyUrl = '/v1/auth/passkey/verify',
} = {}) {
  if (!isPasskeySupported()) throw new Error('Passkeys are not supported in this browser.');
  const opts = await postJson(optionsUrl, {});
  opts.challenge = b64uToBuf(opts.challenge);
  opts.allowCredentials = (opts.allowCredentials || []).map((c) => ({
    ...c,
    id: b64uToBuf(c.id),
  }));
  const cred = await navigator.credentials.get({ publicKey: opts });
  if (!cred) throw new Error('Passkey sign-in cancelled.');
  return postJson(verifyUrl, {
    id: cred.id,
    clientDataJSON: bufToB64u(cred.response.clientDataJSON),
    authenticatorData: bufToB64u(cred.response.authenticatorData),
    signature: bufToB64u(cred.response.signature),
  });
}
