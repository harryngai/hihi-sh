/* Messaging origins are security-context origins, NOT necessarily URL origins.
   Local file URL serialization differs between engines ("file://" vs "null").
   This module never treats "null" as an identity: the caller must also verify
   the specific owned WindowProxy and a per-output random bootstrap key. */
export function connectionProfile(globalOrigin, urlOrigin, protocol) {
  if (protocol === 'file:') {
    return { mode: 'local-file', origin: globalOrigin === 'file://' ? 'file://' : 'null',
      target: '*', accepted: ['null', 'file://'] };
  }
  // Window.origin correctly describes inherited about:blank and opaque contexts.
  const o = typeof globalOrigin === 'string' && globalOrigin.length ? globalOrigin
    : (['http:', 'https:'].includes(protocol) ? urlOrigin : 'null');
  if (o === 'null' || o === 'file://') {
    return { mode: 'opaque', origin: o, target: '*', accepted: [o] };
  }
  try {
    const u = new URL(o);
    if (['http:', 'https:'].includes(u.protocol) && u.origin === o)
      return { mode: 'tuple', origin: o, target: o, accepted: [o] };
  } catch {}
  return { mode: 'opaque', origin: 'null', target: '*', accepted: ['null'] };
}
export function outputProfile(blobURL, parent) {
  const u = new URL(blobURL);
  if (u.protocol !== 'blob:') throw new Error('Audience output must use a generated Blob URL');
  if (parent.mode === 'local-file' && ['null', 'file://'].includes(u.origin)) {
    return { mode: 'local-file', origin: u.origin, target: '*', accepted: ['null', 'file://'] };
  }
  return connectionProfile(u.origin, u.origin, 'blob:');
}
export function acceptsMessageOrigin(profile, value) {
  return !!profile && typeof value === 'string' && Array.isArray(profile.accepted)
    && profile.accepted.includes(value);
}
