// Protocol tests against the local relay (wrangler dev --local). Starts it if needed.
//   cd relay && npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { generateSigningKey, b64url, fromB64url, randomBytes } from '../../src/net/crypto.js';
import { cfg, all, client, freshIp, openOffer, claim, pairThroughRelay, join } from './client.js';
import * as P from '../../src/net/pairingProtocol.js';

const PORT = Number(process.env.RELAY_PORT || 8787);
cfg.base = `ws://127.0.0.1:${PORT}`;
const ORIGIN = cfg.origin;
let server = null;

async function up() { try { return (await fetch(`http://127.0.0.1:${PORT}/v1/health`)).ok; } catch { return false; } }

before(async () => {
  if (await up()) return;
  server = spawn('npx', ['wrangler', 'dev', '--local', '--port', String(PORT)], { cwd: new URL('..', import.meta.url).pathname, stdio: 'ignore', detached: true });
  for (let i = 0; i < 120 && !(await up()); i++) await new Promise(r => setTimeout(r, 500));
  assert.ok(await up(), 'relay did not start');
});
after(() => { for (const c of all) c.end(); if (server) try { process.kill(-server.pid); } catch { /* gone */ } });

test('health, unknown paths, non-WebSocket and foreign origins are refused', async () => {
  assert.equal(await (await fetch(`http://127.0.0.1:${PORT}/v1/health`)).text(), 'ok');
  assert.equal((await fetch(`http://127.0.0.1:${PORT}/v1/nope`)).status, 404);
  assert.equal((await fetch(`http://127.0.0.1:${PORT}/v1/offer/short`)).status, 404);
  assert.equal((await fetch(`http://127.0.0.1:${PORT}/v1/offer/${'A'.repeat(43)}`)).status, 426);
  const evil = client(`/v1/offer/${'A'.repeat(43)}`, { origin: 'https://evil.example' });
  await evil.closedWith(); assert.equal(evil.status, 403);
  const none = client(`/v1/offer/${'B'.repeat(43)}`, { origin: '' });
  await none.closedWith(); assert.equal(none.status, 403);
});

test('pairing through the relay, then remembered join, signalling, frames, ICE', async () => {
  const r = await pairThroughRelay();
  const d = await join(r.pairingId, r.desk, 'desktop');
  assert.equal((await d.next('ready')).role, 'desktop');
  const p = await join(r.pairingId, r.phone, 'phone');
  assert.equal((await p.next('ready')).peer, true);
  const peer = await d.next('peer');
  assert.equal(peer.joinNonce, p.joinNonce, 'desktop learns the phone join nonce');
  await p.next('peer');
  d.send({ t: 'signal', body: { kind: 'offer', x: 1 } });
  assert.deepEqual((await p.next('signal')).body, { kind: 'offer', x: 1 });
  p.send({ t: 'signal', body: { kind: 'answer' } });
  assert.equal((await d.next('signal')).body.kind, 'answer');
  p.send(Uint8Array.of(0x31, 1, 0, 0, 0, 9, 9, 9));
  await d.wait(x => x.bins.length === 1);
  assert.deepEqual([...d.bins[0]], [0x31, 1, 0, 0, 0, 9, 9, 9]);
  d.send({ t: 'ice' });
  assert.deepEqual((await d.next('ice')).iceServers, []);
  // A new phone connection replaces the old one and gives the desktop a fresh nonce.
  const p2 = await join(r.pairingId, r.phone, 'phone');
  await p2.next('ready');
  assert.equal((await p.closedWith()).code, 4000);
  const peer2 = await d.next('peer');
  assert.ok(peer2.present && peer2.joinNonce === p2.joinNonce && p2.joinNonce !== p.joinNonce);
  // The replaced socket closing must not tell the desktop the phone is gone (that would end the
  // link the desktop has just started for the new connection).
  await new Promise(res => setTimeout(res, 500));
  assert.ok(!d.msgs.some(m => m.t === 'peer' && m.present === false), 'replaced phone socket reported the phone as gone');
  p2.end();
  assert.equal((await d.next('peer')).present, false);
  d.end();
});

test('revocation is immediate: both sockets closed, pairing refused afterwards', async () => {
  const r = await pairThroughRelay();
  const d = await join(r.pairingId, r.desk, 'desktop'); await d.next('ready');
  const p = await join(r.pairingId, r.phone, 'phone'); await p.next('ready');
  const t0 = Date.now();
  d.send({ t: 'revoke' });
  const [rp] = await Promise.all([p.next('revoked'), d.next('revoked')]);
  assert.equal(rp.why, 'revoked');
  assert.equal((await p.closedWith()).code, 4001);
  assert.equal((await d.closedWith()).code, 4001);
  const ms = Date.now() - t0;
  assert.ok(ms < 1000, `revocation took ${ms} ms`);
  const again = await join(r.pairingId, r.phone, 'phone');
  assert.equal((await again.next('error')).code, 'revoked');
  assert.equal((await again.closedWith()).code, 4001);
  const deskAgain = await join(r.pairingId, r.desk, 'desktop');
  assert.equal((await deskAgain.next('error')).code, 'revoked');
});

test('pairing refusals: non-members, bad signatures, wrong scope, unknown pairing, version', async () => {
  const r = await pairThroughRelay();
  const stranger = await join(r.pairingId, await generateSigningKey(), 'phone');
  assert.equal((await stranger.next('error')).code, 'not-member');
  // Signature for another pairing's scope.
  const c = client(`/v1/pair/${r.pairingId}`);
  const ch = await c.next('challenge');
  c.send({ ...(await P.relayAuth(r.phone, 'pair:someone-else', ch.nonce)), joinNonce: b64url(randomBytes(16)) });
  assert.equal((await c.next('error')).code, 'auth-failed');
  // Signature over another nonce (replayed auth).
  const c2 = client(`/v1/pair/${r.pairingId}`);
  await c2.next('challenge');
  c2.send({ ...(await P.relayAuth(r.phone, `pair:${r.pairingId}`, b64url(randomBytes(16)))), joinNonce: b64url(randomBytes(16)) });
  assert.equal((await c2.next('error')).code, 'auth-failed');
  const unknown = await join(b64url(randomBytes(16)), r.phone, 'phone');
  assert.equal((await unknown.next('error')).code, 'unknown-pairing');
  const old = client(`/v1/pair/${r.pairingId}`);
  await old.next('challenge');
  old.ws.send(JSON.stringify({ t: 'auth', v: 0 }));
  assert.equal((await old.next('error')).code, 'version');
  // Messages before authentication.
  const pre = client(`/v1/pair/${r.pairingId}`);
  await pre.next('challenge');
  pre.send({ t: 'signal', body: {} });
  assert.equal((await pre.next('error')).code, 'auth-required');
  const preBin = client(`/v1/pair/${r.pairingId}`);
  await preBin.next('challenge');
  preBin.send(new Uint8Array(8));
  assert.equal((await preBin.next('error')).code, 'auth-required');
});

test('offers: single use, one claimant, 3 claims, 3 failures, desktop leaving, cancel', async () => {
  const r = await pairThroughRelay();
  // Reusing a used code.
  const late = await claim(r.oid, await generateSigningKey());
  assert.equal((await late.next('error')).code, 'used');
  // Unknown offer.
  const nobody = await claim(b64url(randomBytes(32)), await generateSigningKey());
  assert.equal((await nobody.next('error')).code, 'no-offer');

  const desk = await generateSigningKey();
  const o = await openOffer(desk);
  const a = await claim(o.oid, await generateSigningKey()); await a.next('ready'); await o.d.next('peer');
  const busy = await claim(o.oid, await generateSigningKey());
  assert.equal((await busy.next('error')).code, 'busy');
  const self = await claim(o.oid, desk);
  assert.equal((await self.next('error')).code, 'self');
  // The desktop rejects a handshake → failure counted, the claimant is dropped.
  o.d.send({ t: 'fail' });
  assert.equal((await a.next('error')).code, 'handshake-failed');
  assert.equal((await o.d.next('peer')).failures, 1);
  const b = await claim(o.oid, await generateSigningKey()); await b.next('ready'); await o.d.next('peer');
  b.send({ t: 'cancel' });
  assert.equal((await o.d.next('peer')).failures, 2);
  const c = await claim(o.oid, await generateSigningKey()); await c.next('ready'); await o.d.next('peer');
  o.d.send({ t: 'fail' });
  assert.equal((await o.d.next('error')).code, 'burned', 'third failure burns the offer');
  const d = await claim(o.oid, await generateSigningKey());
  assert.equal((await d.next('error')).code, 'burned');

  // Claims limit: the 4th claimant is refused even without failures.
  const o2 = await openOffer(await generateSigningKey());
  for (let i = 0; i < 3; i++) {
    const p = await claim(o2.oid, await generateSigningKey()); await p.next('ready'); await o2.d.next('peer');
    p.end(); await o2.d.next('peer');
  }
  const fourth = await claim(o2.oid, await generateSigningKey());
  assert.equal((await fourth.next('error')).code, 'burned');

  // The desktop closing burns the offer (its QR is gone).
  const o3 = await openOffer(await generateSigningKey());
  o3.d.end(); await o3.d.closedWith();
  await new Promise(res => setTimeout(res, 200));
  const after = await claim(o3.oid, await generateSigningKey());
  assert.equal((await after.next('error')).code, 'burned');

  // Cancel.
  const o4 = await openOffer(await generateSigningKey());
  o4.d.send({ t: 'cancel' });
  assert.equal((await o4.d.next('error')).code, 'cancelled');
  const p4 = await claim(o4.oid, await generateSigningKey());
  assert.equal((await p4.next('error')).code, 'cancelled');

  // Another desktop cannot take over an open offer.
  const o5 = await openOffer(await generateSigningKey());
  const thief = client(`/v1/offer/${o5.oid}`);
  await thief.auth(await generateSigningKey(), `offer:${o5.oid}`, { role: 'desktop' });
  assert.equal((await thief.next('error')).code, 'offer-taken');
});

test('offers expire (shortened lifetime in local tests)', async () => {
  const o = await openOffer(await generateSigningKey(), { ttl: 1500 });
  const t0 = Date.now();
  assert.equal((await o.d.next('error', 6000)).code, 'expired');
  assert.ok(Date.now() - t0 >= 1000);
  const p = await claim(o.oid, await generateSigningKey());
  assert.equal((await p.next('error')).code, 'expired');
});

test('the relay stores a pairing only with both genuine signatures', async () => {
  const desk = await generateSigningKey(), phone = await generateSigningKey(), mallory = await generateSigningKey();
  const o = await openOffer(desk);
  const p = await claim(o.oid, phone); await p.next('ready'); await o.d.next('peer');
  const rec = P.makeRecord({ pairingId: b64url(randomBytes(16)), created: new Date().toISOString(), desktop: { pub: b64url(desk.pub), name: 'D', platform: 'x' }, phone: { pub: b64url(phone.pub), name: 'P', platform: 'y' } });
  const sigD = await P.signRecord(desk, rec);
  // Phone signature forged with another key.
  o.d.send({ t: 'complete', record: rec, sigD, sigP: await P.signRecord(mallory, rec) });
  assert.equal((await p.next('error')).code, 'bad-record');
  const p2 = await claim(o.oid, phone); await p2.next('ready'); await o.d.next('peer'); await o.d.next('peer').catch(() => {});
  // A record naming a different phone key than the claimant.
  const rec2 = { ...rec, phone: { ...rec.phone, pub: b64url(mallory.pub) } };
  o.d.send({ t: 'complete', record: rec2, sigD: await P.signRecord(desk, rec2), sigP: await P.signRecord(mallory, rec2) });
  assert.equal((await p2.next('error')).code, 'bad-record');
  const never = await join(rec.pairingId, phone, 'phone');
  assert.equal((await never.next('error')).code, 'unknown-pairing');
});

test('limits: offers per desktop key, redeems per IP, message flood, oversize', async () => {
  const desk = await generateSigningKey();
  const ip = freshIp();
  let refused = 0;
  for (let i = 0; i < 6; i++) {
    const code = P.newQrCode(), oid = await P.offerIdOf(code);
    const d = client(`/v1/offer/${oid}`, { ip: freshIp() });
    await d.auth(desk, `offer:${oid}`, { role: 'desktop' });
    const m = await d.wait(x => x.msgs.find(y => y.t === 'ready' || y.t === 'error'));
    if (m.t === 'error') { assert.equal(m.code, 'rate-limited'); refused++; }
    d.end();
  }
  assert.equal(refused, 1, '6th offer from one desktop key in 10 minutes is refused');

  let redeemRefused = 0;
  for (let i = 0; i < 11; i++) {
    const p = await claim(b64url(randomBytes(32)), await generateSigningKey(), { ip });
    const m = await p.next('error');
    if (m.code === 'rate-limited') redeemRefused++; else assert.equal(m.code, 'no-offer');
  }
  assert.equal(redeemRefused, 1, '11th redeem from one IP in 10 minutes is refused');

  const r = await pairThroughRelay();
  const d = await join(r.pairingId, r.desk, 'desktop'); await d.next('ready');
  for (let i = 0; i < 45; i++) d.send(new Uint8Array(29));
  assert.equal((await d.next('error')).code, 'rate');
  assert.equal((await d.closedWith()).code, 4008);
  const d2 = await join(r.pairingId, r.desk, 'desktop'); await d2.next('ready');
  d2.send(new Uint8Array(300));
  assert.equal((await d2.next('error')).code, 'too-large');
});
