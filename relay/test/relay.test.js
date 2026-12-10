// Protocol tests against the local relay (wrangler dev --local). Starts it if needed.
//   cd relay && npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import WebSocket from 'ws';
import { generateSigningKey, b64url, fromB64url, randomBytes } from '../../src/net/crypto.js';
import * as P from '../../src/net/pairingProtocol.js';

const PORT = Number(process.env.RELAY_PORT || 8787);
const BASE = `ws://127.0.0.1:${PORT}`;
const ORIGIN = 'http://127.0.0.1:4173';
let server = null;
const all = [];

async function up() { try { return (await fetch(`http://127.0.0.1:${PORT}/v1/health`)).ok; } catch { return false; } }

before(async () => {
  if (await up()) return;
  server = spawn('npx', ['wrangler', 'dev', '--local', '--port', String(PORT)], { cwd: new URL('..', import.meta.url).pathname, stdio: 'ignore', detached: true });
  for (let i = 0; i < 120 && !(await up()); i++) await new Promise(r => setTimeout(r, 500));
  assert.ok(await up(), 'relay did not start');
});
after(() => { for (const c of all) c.end(); if (server) try { process.kill(-server.pid); } catch { /* gone */ } });

let ipN = 0;
const freshIp = () => `10.${(ipN >> 8) & 255}.${ipN++ & 255}.${Math.floor(Math.random() * 250) + 1}`;

/** Minimal test client: queued JSON messages, binary frames and close info. */
function client(path, { origin = ORIGIN, ip = freshIp(), ttl } = {}) {
  const headers = { 'X-Test-IP': ip };
  if (ttl) headers['X-Test-TTL'] = String(ttl);
  const ws = new WebSocket(BASE + path, { origin, headers });
  const c = { ws, msgs: [], bins: [], closed: null, waiters: [], status: null };
  all.push(c);
  const kick = () => { c.waiters = c.waiters.filter(w => !w()); };
  ws.on('message', (d, isBin) => { if (isBin) c.bins.push(new Uint8Array(d)); else c.msgs.push(JSON.parse(String(d))); kick(); });
  ws.on('close', (code, reason) => { c.closed = { code, reason: String(reason) }; kick(); });
  ws.on('unexpected-response', (req, res) => { c.status = res.statusCode; c.closed = { code: -1 }; kick(); });
  ws.on('error', () => { if (!c.closed) c.closed = { code: -2 }; kick(); });
  c.wait = (pred, ms = 4000) => new Promise((res, rej) => {
    const t = setTimeout(() => rej(new Error(`timeout waiting on ${path}; got ${JSON.stringify(c.msgs.slice(-3))} closed=${JSON.stringify(c.closed)}`)), ms);
    const w = () => { const v = pred(c); if (v) { clearTimeout(t); res(v); return true; } return false; };
    if (!w()) c.waiters.push(w);
  });
  c.next = (type, ms) => c.wait(x => { const i = x.msgs.findIndex(m => m.t === type); return i >= 0 ? x.msgs.splice(i, 1)[0] : null; }, ms);
  c.closedWith = ms => c.wait(x => x.closed, ms);
  c.send = o => ws.send(typeof o === 'string' ? o : ArrayBuffer.isView(o) ? o : JSON.stringify({ v: 1, ...o }));
  c.auth = async (identity, scope, extra = {}) => { const ch = await c.next('challenge'); c.send({ ...(await P.relayAuth(identity, scope, ch.nonce)), ...extra }); };
  c.end = () => { try { ws.terminate(); } catch { /* closed */ } };
  return c;
}

async function openOffer(desk, opts = {}) {
  const code = P.newQrCode(), oid = await P.offerIdOf(code);
  const d = client(`/v1/offer/${oid}`, opts);
  await d.auth(desk, `offer:${oid}`, { role: 'desktop' });
  await d.next('ready');
  return { code, oid, d };
}

async function claim(oid, phone, opts) {
  const p = client(`/v1/offer/${oid}`, opts);
  await p.auth(phone, `offer:${oid}`, { role: 'phone' });
  return p;
}

/** Full pairing through the relay. Returns the pairing id and keys. */
async function pairThroughRelay() {
  const desk = await generateSigningKey(), phone = await generateSigningKey();
  const { code, oid, d } = await openOffer(desk);
  const p = await claim(oid, phone);
  await p.next('ready'); await d.next('peer');
  const p1 = await P.phoneM1({ code, identity: phone, name: 'Pixel', platform: 'Android phone · Chrome' });
  p.send({ t: 'msg', body: { m1: p1.m1 } });
  const m1 = (await d.next('msg')).body.m1;
  const c1 = await P.desktopCheckM1({ code, m1 }); assert.ok(c1);
  const d2 = await P.desktopM2({ code, t1h: c1.t1h, identity: desk, name: 'Desk', platform: 'Linux · Chrome' });
  d.send({ t: 'msg', body: { m2: d2.m2 } });
  const m2 = (await p.next('msg')).body.m2;
  const c2 = await P.phoneCheckM2({ code, t1h: p1.state.t1h, m2 }); assert.ok(c2);
  const sp = await P.pairingSession({ code, myEph: p1.state.eph, peerEph: m2.eph, t2h: c2.t2h });
  const sd = await P.pairingSession({ code, myEph: d2.state.eph, peerEph: m1.eph, t2h: d2.state.t2h });
  assert.equal(sp.sas, sd.sas);
  const record = P.makeRecord({ pairingId: sd.pairingId, created: d2.m2.created, desktop: { pub: b64url(desk.pub), name: 'Desk', platform: 'Linux · Chrome' }, phone: { ...c1.phone } });
  const sigD = await P.signRecord(desk, record), sigP = await P.signRecord(phone, record);
  d.send({ t: 'complete', record, sigD, sigP });
  const [a, b] = await Promise.all([d.next('paired'), p.next('paired')]);
  assert.equal(a.pairingId, sd.pairingId); assert.equal(b.pairingId, sd.pairingId);
  return { pairingId: sd.pairingId, desk, phone, record, sigD, sigP, oid };
}

async function join(pairingId, identity, role) {
  const c = client(`/v1/pair/${pairingId}`);
  const joinNonce = b64url(randomBytes(16));
  await c.auth(identity, `pair:${pairingId}`, role === 'phone' ? { joinNonce } : {});
  c.joinNonce = joinNonce;
  return c;
}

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
