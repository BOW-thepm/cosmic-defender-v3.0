import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateSigningKey, generateEcdh, b64url, fromB64url, randomBytes, sha256, tbytes } from '../../src/net/crypto.js';
import * as P from '../../src/net/pairingProtocol.js';
import { FrameChannel, F_INPUT, F_STATUS, encodeStatus, decodeStatus, ST } from '../../src/net/linkFrames.js';
import { Identity, memoryStore } from '../../src/net/identity.js';
import { encodeInput } from '../../src/input/remoteProtocol.js';

async function pair({ codeP, codeD, phoneId, desktopId } = {}) {
  const code = P.newQrCode();
  const phone = phoneId || await generateSigningKey(), desk = desktopId || await generateSigningKey();
  const p1 = await P.phoneM1({ code: codeP || code, identity: phone, name: 'Pixel', platform: 'Android phone · Chrome' });
  const c1 = await P.desktopCheckM1({ code: codeD || code, m1: p1.m1 });
  if (!c1) return { fail: 'm1', code, phone, desk, p1 };
  const d2 = await P.desktopM2({ code: codeD || code, t1h: c1.t1h, identity: desk, name: 'Desk', platform: 'Windows · Chrome' });
  const c2 = await P.phoneCheckM2({ code: codeP || code, t1h: p1.state.t1h, m2: d2.m2 });
  if (!c2) return { fail: 'm2', code, phone, desk, p1, d2 };
  const sp = await P.pairingSession({ code: codeP || code, myEph: p1.state.eph, peerEph: d2.m2.eph, t2h: c2.t2h });
  const sd = await P.pairingSession({ code: codeD || code, myEph: d2.state.eph, peerEph: p1.m1.eph, t2h: d2.state.t2h });
  return { code, phone, desk, p1, c1, d2, c2, sp, sd };
}

test('pairing: both sides derive the same check number, confirmations and pairing id', async () => {
  const r = await pair();
  assert.equal(r.fail, undefined);
  assert.match(r.sp.sas, /^\d{3} \d{3}$/);
  assert.equal(r.sp.sas, r.sd.sas);
  assert.ok(P.confirmEquals(r.sp.confirmPhone, r.sd.confirmPhone));
  assert.ok(P.confirmEquals(r.sp.confirmDesktop, r.sd.confirmDesktop));
  assert.ok(!P.confirmEquals(r.sp.confirmPhone, r.sp.confirmDesktop));
  assert.equal(r.sp.pairingId, r.sd.pairingId);
  assert.equal(r.c2.desktop.name, 'Desk');
  assert.equal(r.c1.phone.platform, 'Android phone · Chrome');
});

test('pairing: a wrong code is refused by the desktop (no proof of the code)', async () => {
  const r = await pair({ codeP: P.newQrCode() });
  assert.equal(r.fail, 'm1');
});

test('pairing: an attacker who swaps the identity key or ephemeral key is refused', async () => {
  const code = P.newQrCode();
  const phone = await generateSigningKey(), mallory = await generateSigningKey();
  const { m1 } = await P.phoneM1({ code, identity: phone, name: 'P', platform: 'x' });
  assert.equal(await P.desktopCheckM1({ code, m1: { ...m1, pub: b64url(mallory.pub) } }), null);   // signature no longer matches
  assert.equal(await P.desktopCheckM1({ code, m1: { ...m1, eph: b64url((await generateEcdh()).pub) } }), null);
  assert.equal(await P.desktopCheckM1({ code, m1: { ...m1, name: 'Evil' } }), null);
  assert.equal(await P.desktopCheckM1({ code, m1: { ...m1, sig: 'AAAA' } }), null);
  assert.equal(await P.desktopCheckM1({ code, m1: { ...m1, mac: 'AAAA' } }), null);
  assert.equal(await P.desktopCheckM1({ code, m1: { pub: 'x' } }), null);
});

test('pairing: a desktop reply bound to another transcript is refused', async () => {
  const a = await pair(), b = await pair();
  // b's m2 replayed into a's handshake
  assert.equal(await P.phoneCheckM2({ code: a.code, t1h: a.p1.state.t1h, m2: b.d2.m2 }), null);
  // a's m2 with a's code but a different m1 transcript
  assert.equal(await P.phoneCheckM2({ code: a.code, t1h: await sha256('other'), m2: a.d2.m2 }), null);
});

test('pairing: a relay that substitutes ephemeral keys cannot get matching check numbers', async () => {
  // Without the code, a man-in-the-middle cannot produce valid MACs; even with the
  // MACs stripped, the check number depends on ECDH over both real ephemeral keys.
  const r = await pair();
  const evil = await generateEcdh();
  const sMitm = await P.pairingSession({ code: r.code, myEph: evil, peerEph: r.d2.m2.eph, t2h: r.c2.t2h });
  assert.notEqual(sMitm.sas, r.sd.sas);
});

test('typed codes: normalised, look-alikes fixed, junk refused, same offer id', async () => {
  const t = P.newTypedCode();
  assert.match(t, /^[0-9A-HJKMNP-TV-Z]{10}$/);
  assert.equal(P.normaliseTypedCode(P.formatTypedCode(t).toLowerCase()), t);
  assert.equal(P.normaliseTypedCode('abcde-fghio'), 'ABCDEFGH10');
  assert.equal(P.normaliseTypedCode('short'), null);
  assert.equal(P.normaliseTypedCode('ABCDE-FGHIU'), null);   // U is not in the alphabet
  assert.equal(await P.offerIdOf(t), await P.offerIdOf(P.normaliseTypedCode(t.toLowerCase())));
  assert.notEqual(await P.offerIdOf(t), await P.offerIdOf(P.newTypedCode()));
});

test('relay auth: proof of key possession is bound to scope and nonce', async () => {
  const id = await generateSigningKey(), nonce = randomBytes(16);
  const msg = await P.relayAuth(id, 'pair:abc', b64url(nonce));
  const ok = await P.checkRelayAuth(msg, 'pair:abc', nonce);
  assert.ok(ok && ok.deviceId.length > 10);
  assert.equal(await P.checkRelayAuth(msg, 'pair:abd', nonce), null);
  assert.equal(await P.checkRelayAuth(msg, 'pair:abc', randomBytes(16)), null);
  const other = await generateSigningKey();
  assert.equal(await P.checkRelayAuth({ ...msg, pub: b64url(other.pub) }, 'pair:abc', nonce), null);
});

test('pairing record: stored only with both signatures; any change breaks it', async () => {
  const r = await pair();
  const rec = P.makeRecord({ pairingId: r.sd.pairingId, created: r.c2.created, desktop: { pub: b64url(r.desk.pub), name: 'Desk', platform: 'W' }, phone: { pub: b64url(r.phone.pub), name: 'Pixel', platform: 'A' } });
  const sd = await P.signRecord(r.desk, rec), sp = await P.signRecord(r.phone, rec);
  assert.ok(await P.checkRecord(rec, sd, sp));
  assert.ok(!(await P.checkRecord(rec, sp, sd)));
  assert.ok(!(await P.checkRecord({ ...rec, phone: { ...rec.phone, name: 'Other' } }, sd, sp)));
  assert.ok(!(await P.checkRecord({ ...rec, pairingId: 'x' }, sd, sp)));
});

test('device description: name cleaned, fingerprint stable and 12 hex digits', async () => {
  const k = await generateSigningKey();
  const d1 = await P.describeDevice({ pub: b64url(k.pub), name: '<b>My\u0000 phone</b>', platform: 'iPhone · Safari' });
  const d2 = await P.describeDevice({ pub: k.pub, name: '', platform: '' });
  assert.equal(d1.name, 'bMy phone/b');
  assert.equal(d2.name, 'Unnamed device');
  assert.match(d1.fingerprint, /^[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}$/);
  assert.equal(d1.fingerprint, d2.fingerprint);
  assert.equal(P.platformFromUA('Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36'), 'Android phone · Chrome');
  assert.equal(P.platformFromUA('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile/15E148 Safari/604.1'), 'iPhone · Safari');
});

async function link(desk, phone, nonce = randomBytes(16)) {
  const eD = await generateEcdh(), eP = await generateEcdh(), linkId = b64url(randomBytes(16));
  const offer = await P.signLinkOffer(desk, { pairingId: 'pid', epoch: 1, linkId, sdp: 'v=0 offer', eph: b64url(eD.pub), peerNonce: b64url(nonce) });
  const co = await P.checkLinkOffer(b64url(desk.pub), offer, b64url(nonce));
  const answer = await P.signLinkAnswer(phone, co.offerHash, { linkId, sdp: 'v=0 answer', eph: b64url(eP.pub) });
  const ok = await P.checkLinkAnswer(b64url(phone.pub), co.offerHash, answer, linkId);
  const kp = await P.linkKeys({ myEph: eP, peerEph: offer.eph, linkId, offerHash: co.offerHash });
  const kd = await P.linkKeys({ myEph: eD, peerEph: answer.eph, linkId, offerHash: co.offerHash });
  return { offer, answer, ok, kp, kd, linkId, nonce };
}

test('link handshake: signed offer/answer, fresh keys per link, old offers refused', async () => {
  const desk = await generateSigningKey(), phone = await generateSigningKey();
  const a = await link(desk, phone), b = await link(desk, phone);
  assert.ok(a.ok);
  assert.deepEqual(a.kp, a.kd);
  assert.notDeepEqual(a.kp.phoneToDesktop, b.kp.phoneToDesktop);
  // A recorded offer is refused on a new connection (the phone's join nonce differs).
  assert.equal(await P.checkLinkOffer(b64url(desk.pub), a.offer, b64url(randomBytes(16))), null);
  // An offer signed by someone else is refused.
  assert.equal(await P.checkLinkOffer(b64url(phone.pub), a.offer, b64url(a.nonce)), null);
  // An answer for another link, or from another key, is refused.
  assert.equal(await P.checkLinkAnswer(b64url(phone.pub), (await P.checkLinkOffer(b64url(desk.pub), a.offer, b64url(a.nonce))).offerHash, b.answer, a.linkId), false);
  assert.equal(await P.checkLinkAnswer(b64url(desk.pub), (await P.checkLinkOffer(b64url(desk.pub), a.offer, b64url(a.nonce))).offerHash, a.answer, a.linkId), false);
});

test('fallback frames: authenticated, ordered, replay-proof, bound to one link and direction', async () => {
  const desk = await generateSigningKey(), phone = await generateSigningKey();
  const a = await link(desk, phone), b = await link(desk, phone);
  const lid = fromB64url(a.linkId);
  const tx = new FrameChannel(lid, a.kp.phoneToDesktop), rx = new FrameChannel(lid, a.kd.phoneToDesktop);
  const f1 = await tx.seal(F_INPUT, encodeInput({ seq: 1, x: 10, y: -5, buttons: 1 }));
  const f2 = await tx.seal(F_INPUT, encodeInput({ seq: 2 }));
  assert.equal(f1.length, 5 + 8 + 16);
  const o1 = await rx.open(f1);
  assert.equal(o1.type, F_INPUT); assert.equal(o1.counter, 1); assert.equal(o1.payload.length, 8);
  assert.ok(await rx.open(f2));
  assert.equal(await rx.open(f1), null, 'replay refused');
  assert.equal(await rx.open(f2), null, 'duplicate refused');
  const f3 = await tx.seal(F_INPUT, encodeInput({ seq: 3 }));
  const bad = f3.slice(); bad[7] ^= 1;
  assert.equal(await rx.open(bad), null, 'tampered payload refused');
  // Frames from another link, or the reverse direction key, never verify.
  const otherLink = new FrameChannel(fromB64url(b.linkId), b.kp.phoneToDesktop);
  const rx2 = new FrameChannel(lid, a.kd.phoneToDesktop); rx2.last = 0;
  assert.equal(await rx2.open(await otherLink.seal(F_INPUT, encodeInput({ seq: 1 }))), null);
  const reverse = new FrameChannel(lid, a.kp.desktopToPhone);
  assert.equal(await rx2.open(await reverse.seal(F_INPUT, encodeInput({ seq: 1 }))), null);
  assert.equal(await rx.open(new Uint8Array(3)), null);
  assert.equal(await rx.open(new Uint8Array(300)), null);
  assert.ok(await rx.open(f3), 'genuine frame still accepted after junk');
  assert.equal(rx.stats.rejected, 5); assert.equal(rx2.stats.rejected, 2);
});

test('fallback frames: out-of-order arrival keeps only newer frames; status codec', async () => {
  const lid = randomBytes(16), key = randomBytes(32);
  const tx = new FrameChannel(lid, key), rx = new FrameChannel(lid, key);
  const fs = [];
  for (let i = 1; i <= 4; i++) fs.push(await tx.seal(F_STATUS, encodeStatus({ state: ST.PLAYING, hp: 100 - i, energy: 50, wave: 3 })));
  const res = await Promise.all([rx.open(fs[0]), rx.open(fs[2]), rx.open(fs[1]), rx.open(fs[3])]);
  assert.deepEqual(res.map(r => r && r.counter), [1, 3, null, 4]);
  assert.deepEqual(decodeStatus(res[3].payload), { state: ST.PLAYING, hp: 96, energy: 50, wave: 3 });
  assert.equal(decodeStatus(Uint8Array.of(9, 0, 0, 0)), null);
  await assert.rejects(() => tx.seal(0x99, new Uint8Array(1)));
});

test('identity: one key per device, pairings saved, touched and removed', async () => {
  const store = memoryStore();
  const id = new Identity(store);
  const k1 = await id.load();
  const k2 = await new Identity(store).load();
  assert.equal(k1.pubB64, k2.pubB64);
  assert.match(k1.fingerprint, /^[0-9A-F]{4}-/);
  await id.savePairing({ pairingId: 'a', peer: { name: 'Pixel' } });
  await id.savePairing({ pairingId: 'b', peer: { name: 'iPhone' } });
  await id.savePairing({ pairingId: 'a', peer: { name: 'Pixel 2' } });
  assert.deepEqual((await id.pairings()).map(p => p.peer.name), ['iPhone', 'Pixel 2']);
  assert.equal((await id.touchPairing('b', '2026-01-01')).lastUsed, '2026-01-01');
  assert.deepEqual((await id.removePairing('b')).map(p => p.pairingId), ['a']);
  assert.ok(tbytes('x').length === 5);
});
