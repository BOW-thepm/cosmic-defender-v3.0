// WebCrypto helpers shared by the game, the controller page and the relay Worker.
// Only standard WebCrypto (globalThis.crypto.subtle): it runs unchanged in browsers,
// Node 20+ (unit tests) and Cloudflare Workers.
//
// Keys: ECDSA P-256 for device identity (signatures), ECDH P-256 for one-time key
// agreement, HKDF-SHA-256 for key derivation, HMAC-SHA-256 for MACs.
const subtle = () => globalThis.crypto.subtle;
const enc = new TextEncoder();

export const utf8 = s => enc.encode(String(s));
export const randomBytes = n => globalThis.crypto.getRandomValues(new Uint8Array(n));

export function b64url(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let s = '';
  for (let i = 0; i < b.length; i++) s += String.fromCharCode(b[i]);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function fromB64url(str) {
  if (typeof str !== 'string' || !/^[A-Za-z0-9_-]*$/.test(str)) throw new TypeError('bad base64url');
  const s = atob(str.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((str.length + 3) % 4));
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

const asBytes = x => (x instanceof Uint8Array ? x : typeof x === 'string' ? utf8(x) : new Uint8Array(x));

/**
 * Unambiguous transcript encoding: every part is prefixed with its 4-byte length,
 * so no two different lists of parts can produce the same bytes.
 */
export function tbytes(...parts) {
  const bs = parts.map(asBytes);
  const out = new Uint8Array(bs.reduce((n, b) => n + 4 + b.length, 0));
  let o = 0;
  for (const b of bs) {
    new DataView(out.buffer).setUint32(o, b.length); o += 4;
    out.set(b, o); o += b.length;
  }
  return out;
}

export async function sha256(data) { return new Uint8Array(await subtle().digest('SHA-256', asBytes(data))); }

/** Constant-time comparison of two byte arrays. */
export function equalBytes(a, b) {
  if (!a || !b || a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a[i] ^ b[i];
  return d === 0;
}

// ── Device identity (ECDSA P-256) ──
const ECDSA = { name: 'ECDSA', namedCurve: 'P-256' };
const SIG = { name: 'ECDSA', hash: 'SHA-256' };

/** A new identity key pair. The private key is non-extractable: it can sign, never be read or exported. */
export async function generateSigningKey() {
  const kp = await subtle().generateKey(ECDSA, false, ['sign', 'verify']);
  const pub = new Uint8Array(await subtle().exportKey('raw', kp.publicKey));
  return { privateKey: kp.privateKey, publicKey: kp.publicKey, pub };
}

export async function sign(privateKey, data) {
  return new Uint8Array(await subtle().sign(SIG, privateKey, asBytes(data)));
}

/** Verify a signature with a raw (65-byte uncompressed) P-256 public key. False on any error. */
export async function verify(pubRaw, sig, data) {
  try {
    const key = await subtle().importKey('raw', asBytes(pubRaw), ECDSA, false, ['verify']);
    return await subtle().verify(SIG, key, asBytes(sig), asBytes(data));
  } catch { return false; }
}

/** Raw P-256 public keys are 65 bytes starting with 0x04. */
export const isPubKey = b => b instanceof Uint8Array && b.length === 65 && b[0] === 4;

/** Device id: derived from the public key, so it cannot be claimed without the key. */
export async function deviceIdOf(pubRaw) { return b64url((await sha256(tbytes('cd-device-id-v1', pubRaw))).slice(0, 16)); }

/** Short key fingerprint shown to people, e.g. "3F9A-12C0-77B4". */
export async function fingerprintOf(pubRaw) {
  const h = await sha256(tbytes('cd-fingerprint-v1', pubRaw));
  const hex = [...h.slice(0, 6)].map(x => x.toString(16).padStart(2, '0')).join('').toUpperCase();
  return `${hex.slice(0, 4)}-${hex.slice(4, 8)}-${hex.slice(8, 12)}`;
}

// ── One-time key agreement (ECDH P-256) ──
const ECDH = { name: 'ECDH', namedCurve: 'P-256' };

export async function generateEcdh() {
  const kp = await subtle().generateKey(ECDH, false, ['deriveBits']);
  return { privateKey: kp.privateKey, pub: new Uint8Array(await subtle().exportKey('raw', kp.publicKey)) };
}

export async function ecdh(privateKey, peerPubRaw) {
  const peer = await subtle().importKey('raw', asBytes(peerPubRaw), ECDH, false, []);
  return new Uint8Array(await subtle().deriveBits({ name: 'ECDH', public: peer }, privateKey, 256));
}

// ── HKDF and HMAC ──
export async function hkdf(ikm, salt, info, length = 32) {
  const key = await subtle().importKey('raw', asBytes(ikm), 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await subtle().deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: asBytes(salt), info: asBytes(info) }, key, length * 8));
}

export async function hmacKey(raw) {
  return subtle().importKey('raw', asBytes(raw), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}

export async function hmac(key, data) {
  const k = key instanceof Uint8Array ? await hmacKey(key) : key;
  return new Uint8Array(await subtle().sign('HMAC', k, asBytes(data)));
}

/** Verify a (possibly truncated) HMAC tag in constant time. */
export async function hmacCheck(key, data, tag) {
  const full = await hmac(key, data);
  return equalBytes(full.slice(0, tag.length), tag) && tag.length >= 16;
}
