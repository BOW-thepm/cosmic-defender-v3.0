// Pairing and link handshakes (docs/PHASE2_1_PLAN.md §4–§6). Pure functions over
// src/net/crypto.js, shared by the desktop, the phone controller and the relay.
//
// Pairing is an authenticated key exchange keyed by the one-time pairing code C:
//   m1 (phone → desktop)  phone identity key, ephemeral ECDH key, nonce;
//                         signed with the phone's identity key (proof of possession)
//                         and MACed with a key derived from C (proof it knows C).
//   m2 (desktop → phone)  the same from the desktop, bound to m1's transcript.
//   Both derive K from ECDH(ephemeral keys), salted with C and bound to the whole
//   transcript. From K: the 6-digit check number shown on both screens, and two key
//   confirmations. The relay only ever sees SHA-256-derived ids, never C, so it can
//   neither compute the MACs nor the check number.
//   The final pairing record is signed by both identity keys; the relay stores it only
//   after verifying both signatures.
import {
  b64url, fromB64url, tbytes, sha256, sign, verify, isPubKey, generateEcdh, ecdh, hkdf, hmac, hmacCheck,
  randomBytes, deviceIdOf, fingerprintOf, equalBytes,
} from './crypto.js';

export const PROTOCOL = 1;              // `v` in every relay and control message
export const OFFER_TTL_MS = 120000;     // a pairing code expires after 2 minutes
export const MAX_REDEEMS = 3;           // claims allowed on one offer before it is burned
export const MAX_FAILURES = 3;          // failed handshakes allowed on one offer before it is burned
export const NAME_MAX = 40;

// ── Codes ──
const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/** QR code: 16 random bytes (128 bits). */
export const newQrCode = () => randomBytes(16);

/** Typed code: 10 Crockford base32 characters (50 bits), for phones that cannot scan. */
export function newTypedCode() {
  const r = randomBytes(10);
  return [...r].map(x => CROCKFORD[x & 31]).join('');
}

/** Normalise what a person typed: case, spaces, hyphens and look-alike letters. */
export function normaliseTypedCode(s) {
  const t = String(s || '').toUpperCase().replace(/[\s-]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
  return /^[0-9A-HJKMNP-TV-Z]{10}$/.test(t) ? t : null;
}

export const formatTypedCode = t => `${t.slice(0, 5)}-${t.slice(5)}`;

/** The code's bytes: raw bytes for a QR code, the normalised characters for a typed code. */
export const codeBytes = code => (typeof code === 'string' ? tbytes('typed', code) : tbytes('qr', code));

/** Offer id: what the relay sees and indexes by. It reveals nothing about the code. */
export async function offerIdOf(code) { return b64url(await sha256(tbytes('cd-offer-id-v1', codeBytes(code)))); }

const codeMacKey = code => hkdf(codeBytes(code), 'cd-pair-v1', 'code-mac', 32);

// ── Device description shown to people ──
export function cleanName(s) {
  return String(s || '').replace(/[\u0000-\u001f\u007f<>]/g, '').trim().slice(0, NAME_MAX) || 'Unnamed device';
}

export function platformFromUA(ua = (typeof navigator !== 'undefined' ? navigator.userAgent : '')) {
  const os = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? (/Mobile/.test(ua) ? 'Android phone' : 'Android tablet')
    : /Windows/.test(ua) ? 'Windows' : /Mac OS X|Macintosh/.test(ua) ? 'Mac' : /CrOS/.test(ua) ? 'ChromeOS' : /Linux/.test(ua) ? 'Linux' : 'Device';
  const br = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Firefox\//.test(ua) ? 'Firefox' : /CriOS|Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
  return `${os} · ${br}`;
}

/** Everything a person needs to recognise a device: name, platform, key fingerprint. */
export async function describeDevice({ pub, name, platform }) {
  const raw = typeof pub === 'string' ? fromB64url(pub) : pub;
  return { name: cleanName(name), platform: cleanName(platform), fingerprint: await fingerprintOf(raw), deviceId: await deviceIdOf(raw) };
}

// ── Relay authentication (challenge–response, proof of key possession) ──
export const relayAuthBytes = (scope, nonce) => tbytes('cd-relay-auth-v1', scope, nonce);

export async function relayAuth(identity, scope, nonceB64) {
  return { t: 'auth', v: PROTOCOL, pub: b64url(identity.pub), sig: b64url(await sign(identity.privateKey, relayAuthBytes(scope, fromB64url(nonceB64)))) };
}

export async function checkRelayAuth(msg, scope, nonce) {
  try {
    const pub = fromB64url(msg.pub), sig = fromB64url(msg.sig);
    if (!isPubKey(pub) || !(await verify(pub, sig, relayAuthBytes(scope, nonce)))) return null;
    return { pub, pubB64: msg.pub, deviceId: await deviceIdOf(pub) };
  } catch { return null; }
}

// ── Pairing handshake ──
const m1Bytes = (oid, m) => tbytes('cd-pair-m1-v1', oid, fromB64url(m.pub), cleanName(m.name), cleanName(m.platform), fromB64url(m.eph), fromB64url(m.nonce));
const m2Bytes = (t1h, m) => tbytes('cd-pair-m2-v1', t1h, fromB64url(m.pub), cleanName(m.name), cleanName(m.platform), fromB64url(m.eph), fromB64url(m.nonce), String(m.created));

/** Phone: first message, for the offer with this code. */
export async function phoneM1({ code, identity, name, platform }) {
  const oid = await offerIdOf(code), eph = await generateEcdh(), nonce = randomBytes(16);
  const m1 = { pub: b64url(identity.pub), name: cleanName(name), platform: cleanName(platform), eph: b64url(eph.pub), nonce: b64url(nonce) };
  const t1 = m1Bytes(oid, m1);
  m1.sig = b64url(await sign(identity.privateKey, t1));
  m1.mac = b64url(await hmac(await codeMacKey(code), t1));
  return { oid, m1, state: { eph, t1h: await sha256(t1) } };
}

async function checkSignedMac(code, bytes, m) {
  try {
    const pub = fromB64url(m.pub);
    if (!isPubKey(pub) || fromB64url(m.eph).length !== 65 || fromB64url(m.nonce).length !== 16) return false;
    const macOk = await hmacCheck(await codeMacKey(code), bytes, fromB64url(m.mac)); // knows the code
    const sigOk = await verify(pub, fromB64url(m.sig), bytes);                      // holds the identity key
    return macOk && sigOk;
  } catch { return false; }
}

/** Desktop: check m1. Returns null if the phone does not know the code or does not hold its key. */
export async function desktopCheckM1({ code, m1 }) {
  const oid = await offerIdOf(code);
  let t1; try { t1 = m1Bytes(oid, m1); } catch { return null; }
  if (!(await checkSignedMac(code, t1, m1))) return null;
  return { t1h: await sha256(t1), phone: { pub: m1.pub, name: cleanName(m1.name), platform: cleanName(m1.platform), eph: m1.eph } };
}

/** Desktop: reply bound to m1's transcript. */
export async function desktopM2({ code, t1h, identity, name, platform, created = new Date().toISOString() }) {
  const eph = await generateEcdh(), nonce = randomBytes(16);
  const m2 = { pub: b64url(identity.pub), name: cleanName(name), platform: cleanName(platform), eph: b64url(eph.pub), nonce: b64url(nonce), created };
  const t2 = m2Bytes(t1h, m2);
  m2.sig = b64url(await sign(identity.privateKey, t2));
  m2.mac = b64url(await hmac(await codeMacKey(code), t2));
  return { m2, state: { eph, t2h: await sha256(t2) } };
}

/** Phone: check m2 against its own m1 transcript. */
export async function phoneCheckM2({ code, t1h, m2 }) {
  let t2; try { t2 = m2Bytes(t1h, m2); } catch { return null; }
  if (!(await checkSignedMac(code, t2, m2))) return null;
  return { t2h: await sha256(t2), desktop: { pub: m2.pub, name: cleanName(m2.name), platform: cleanName(m2.platform), eph: m2.eph }, created: String(m2.created) };
}

/** Both: session key, check number, key confirmations and the pairing id. */
export async function pairingSession({ code, myEph, peerEph, t2h }) {
  const z = await ecdh(myEph.privateKey, fromB64url(peerEph));
  const k = await hkdf(z, codeBytes(code), tbytes('cd-pair-session-v1', t2h), 32);
  const s = await hmac(k, 'cd-sas-v1');
  const n = new DataView(s.buffer).getUint32(0) % 1000000;
  const sas = String(n).padStart(6, '0');
  return {
    sas: `${sas.slice(0, 3)} ${sas.slice(3)}`,
    confirmPhone: b64url((await hmac(k, tbytes('cd-confirm-phone-v1', t2h))).slice(0, 16)),
    confirmDesktop: b64url((await hmac(k, tbytes('cd-confirm-desktop-v1', t2h))).slice(0, 16)),
    pairingId: b64url((await sha256(tbytes('cd-pairing-id-v1', t2h))).slice(0, 16)),
  };
}

export const confirmEquals = (a, b) => { try { return equalBytes(fromB64url(a), fromB64url(b)); } catch { return false; } };

// ── Pairing record (signed by both devices, verified by the relay) ──
export function makeRecord({ pairingId, created, desktop, phone }) {
  const d = x => ({ pub: x.pub, name: cleanName(x.name), platform: cleanName(x.platform) });
  return { pairingId, created, desktop: d(desktop), phone: d(phone) };
}

export const recordBytes = r => tbytes('cd-pair-record-v1', r.pairingId, r.created,
  fromB64url(r.desktop.pub), r.desktop.name, r.desktop.platform, fromB64url(r.phone.pub), r.phone.name, r.phone.platform);

export async function signRecord(identity, record) { return b64url(await sign(identity.privateKey, recordBytes(record))); }

export async function checkRecord(record, sigDesktop, sigPhone) {
  try {
    const bytes = recordBytes(record);
    return (await verify(fromB64url(record.desktop.pub), fromB64url(sigDesktop), bytes))
      && (await verify(fromB64url(record.phone.pub), fromB64url(sigPhone), bytes));
  } catch { return false; }
}

// ── Link handshake (one per connection; §6) ──
// The desktop's offer is signed with its identity key and includes the phone's fresh
// join nonce, so an old offer can never be replayed. The phone's answer is signed and
// includes the offer's hash. Both SDPs carry the DTLS certificate fingerprints, so the
// encrypted DataChannels are bound to the paired identity keys.
export const linkOfferBytes = o => tbytes('cd-link-offer-v1', o.pairingId, String(o.epoch), fromB64url(o.linkId), o.sdp, fromB64url(o.eph), fromB64url(o.peerNonce));
export const linkAnswerBytes = (offerHash, a) => tbytes('cd-link-answer-v1', offerHash, fromB64url(a.linkId), a.sdp, fromB64url(a.eph));

export async function signLinkOffer(identity, o) { return { ...o, sig: b64url(await sign(identity.privateKey, linkOfferBytes(o))) }; }

export async function checkLinkOffer(peerPubB64, o, myNonceB64) {
  try {
    if (o.peerNonce !== myNonceB64 || fromB64url(o.linkId).length !== 16 || o.epoch !== 1) return null;
    if (!(await verify(fromB64url(peerPubB64), fromB64url(o.sig), linkOfferBytes(o)))) return null;
    return { offerHash: await sha256(linkOfferBytes(o)) };
  } catch { return null; }
}

export async function signLinkAnswer(identity, offerHash, a) { return { ...a, sig: b64url(await sign(identity.privateKey, linkAnswerBytes(offerHash, a))) }; }

export async function checkLinkAnswer(peerPubB64, offerHash, a, linkIdB64) {
  try {
    if (a.linkId !== linkIdB64) return false;
    return await verify(fromB64url(peerPubB64), fromB64url(a.sig), linkAnswerBytes(offerHash, a));
  } catch { return false; }
}

/** Per-link keys for the relay fallback, one per direction. Fresh for every link. */
export async function linkKeys({ myEph, peerEph, linkId, offerHash }) {
  const z = await ecdh(myEph.privateKey, fromB64url(peerEph));
  const k = await hkdf(z, fromB64url(linkId), tbytes('cd-link-keys-v1', offerHash), 64);
  return { phoneToDesktop: k.slice(0, 32), desktopToPhone: k.slice(32) };
}
