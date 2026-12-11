// Shared WebSocket test client and pairing helpers for the relay tests.
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { HttpsProxyAgent } from 'https-proxy-agent';
import { generateSigningKey, b64url, randomBytes } from '../../src/net/crypto.js';
import * as P from '../../src/net/pairingProtocol.js';

/** base: ws(s)://host; origin: Origin header; testIp: send X-Test-IP (local relay only). */
export const cfg = { base: 'ws://127.0.0.1:8787', origin: 'http://127.0.0.1:4173', testIp: true };
// Remote relays only: go through the HTTPS proxy when the machine has one.
const proxy = process.env.HTTPS_PROXY || process.env.https_proxy;
const agentFor = url => (proxy && url.startsWith('wss:') ? new HttpsProxyAgent(proxy) : undefined);
export const all = [];

let ipN = 0;
export const freshIp = () => `10.${(ipN >> 8) & 255}.${ipN++ & 255}.${Math.floor(Math.random() * 250) + 1}`;

/** Minimal test client: queued JSON messages, binary frames and close info. */
export function client(path, { origin = cfg.origin, ip = freshIp(), ttl } = {}) {
  const headers = cfg.testIp ? { 'X-Test-IP': ip } : {};
  if (ttl) headers['X-Test-TTL'] = String(ttl);
  const ws = new WebSocket(cfg.base + path, { origin, headers, agent: agentFor(cfg.base) });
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

export async function openOffer(desk, opts = {}) {
  const code = P.newQrCode(), oid = await P.offerIdOf(code);
  const d = client(`/v1/offer/${oid}`, opts);
  await d.auth(desk, `offer:${oid}`, { role: 'desktop' });
  await d.next('ready');
  return { code, oid, d };
}

export async function claim(oid, phone, opts) {
  const p = client(`/v1/offer/${oid}`, opts);
  await p.auth(phone, `offer:${oid}`, { role: 'phone' });
  return p;
}

/** Full pairing through the relay. Returns the pairing id and keys. */
export async function pairThroughRelay() {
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

export async function join(pairingId, identity, role) {
  const c = client(`/v1/pair/${pairingId}`);
  const joinNonce = b64url(randomBytes(16));
  await c.auth(identity, `pair:${pairingId}`, role === 'phone' ? { joinNonce } : {});
  c.joinNonce = joinNonce;
  return c;
}

