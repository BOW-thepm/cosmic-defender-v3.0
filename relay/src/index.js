// Cosmic Defender relay Worker (docs/PHASE2_1_PLAN.md §4–§6).
//
//   /v1/offer/<oid>       pairing (OfferDO): one-time code, 120 s, AKE messages forwarded
//   /v1/pair/<pairingId>  remembered pairing (PairingDO): signalling, fallback frames, revocation
//   /v1/health            "ok"
//
// The relay authenticates devices (signature over a fresh nonce), enforces limits and
// forwards opaque messages. It never sees the pairing code, never sees gameplay, and
// cannot forge input: the devices verify everything that matters end to end.
import { DurableObject } from 'cloudflare:workers';
import { b64url, fromB64url, randomBytes } from '../../src/net/crypto.js';
import { PROTOCOL, OFFER_TTL_MS, MAX_REDEEMS, MAX_FAILURES, checkRelayAuth, checkRecord } from '../../src/net/pairingProtocol.js';

const MIN = 60000;
const LIMITS = {
  offerSocketsPerIp: [30, 10 * MIN],
  pairSocketsPerIp: [30, 10 * MIN],
  createPerIp: [10, 10 * MIN],
  createPerDevice: [5, 10 * MIN],
  redeemPerIp: [10, 10 * MIN],
};
const CLAIM_MS = 30000;          // a claimant must finish the handshake in 30 s
const AUTH_MS = 10000;           // a socket must authenticate in 10 s
const TOMBSTONE_MS = 10 * MIN;   // used/expired offers stay refusable this long
const PAIR_IDLE_MS = 90 * 24 * 60 * MIN;
const MSG_MAX = 8 * 1024, SIGNAL_MAX = 64 * 1024, FRAME_MAX = 256;
const RATE_PER_S = 40;
const ID_RE = /^[A-Za-z0-9_-]{22,43}$/;

// ── Worker entry ──
function originAllowed(origin, env) {
  if (!origin) return false;
  return String(env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean).some(p => {
    if (p === origin) return true;
    if (!p.includes('*')) return false;
    const re = new RegExp('^' + p.split('*').map(x => x.replace(/[.+?^${}()|[\]\\/]/g, '\\$&')).join('[a-z0-9-]*') + '$');
    return re.test(origin);
  });
}

export const clientIp = (req, env) => {
  const dev = env.DEV_TRUST_TEST_IP === '1';
  const ip = (dev && req.headers.get('X-Test-IP')) || req.headers.get('CF-Connecting-IP') || 'local';
  // Local development only: `wrangler dev` reports loopback for the browser tests.
  return dev && /^(127\.|::1$|::ffff:127\.)/.test(ip) ? 'local' : ip;
};

async function hit(env, key, [limit, windowMs]) {
  // Local development only (DEV_TRUST_TEST_IP = "1"): the browser tests all come from one
  // loopback address, so they get 20 times the limits. Staging and production set "0".
  const scale = env.DEV_TRUST_TEST_IP === '1' && /(^|:)local(:|$)/.test(key) ? 20 : 1;
  return env.RATES.get(env.RATES.idFromName(key)).hit(limit * scale, windowMs);
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (url.pathname === '/v1/health') return new Response('ok', { headers: { 'content-type': 'text/plain' } });
    const m = url.pathname.match(/^\/v1\/(offer|pair)\/([^/]+)$/);
    if (!m || !ID_RE.test(m[2])) return new Response('not found', { status: 404 });
    if (req.headers.get('Upgrade') !== 'websocket') return new Response('websocket required', { status: 426 });
    if (!originAllowed(req.headers.get('Origin'), env)) return new Response('origin not allowed', { status: 403 });
    const ip = clientIp(req, env);
    const kind = m[1];
    if (!(await hit(env, `ip:${ip}:${kind}`, kind === 'offer' ? LIMITS.offerSocketsPerIp : LIMITS.pairSocketsPerIp))) {
      return new Response('too many requests', { status: 429 });
    }
    const ns = kind === 'offer' ? env.OFFERS : env.PAIRS;
    const headers = new Headers(req.headers);
    headers.set('X-Relay-Id', m[2]);
    headers.set('X-Relay-IP', ip);
    // Local tests only: a shorter offer lifetime, so expiry can be tested without waiting 2 minutes.
    headers.set('X-Relay-TTL', env.DEV_TRUST_TEST_IP === '1' ? String(Math.min(OFFER_TTL_MS, Number(req.headers.get('X-Test-TTL')) || OFFER_TTL_MS)) : String(OFFER_TTL_MS));
    return ns.get(ns.idFromName(m[2])).fetch(new Request(req.url, { headers }));
  },
};

// ── Shared socket helpers (hibernation API: state lives in attachments and storage) ──
class Base extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
  }

  accept(req) {
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    this.ctx.acceptWebSocket(server);
    const nonce = b64url(randomBytes(16));
    server.serializeAttachment({ id: req.headers.get('X-Relay-Id'), ip: req.headers.get('X-Relay-IP'), ttl: Number(req.headers.get('X-Relay-TTL')) || OFFER_TTL_MS, nonce, role: null, at: Date.now(), win: 0, n: 0 });
    server.send(JSON.stringify({ t: 'challenge', v: PROTOCOL, nonce }));
    return new Response(null, { status: 101, webSocket: client });
  }

  att(ws) { return ws.deserializeAttachment() || {}; }
  send(ws, o) { try { ws.send(typeof o === 'string' || o instanceof ArrayBuffer || ArrayBuffer.isView(o) ? o : JSON.stringify(o)); } catch { /* closed */ } }
  close(ws, code, reason) { try { ws.close(code, reason); } catch { /* closed */ } }
  fail(ws, code, closeCode = 4000) { this.send(ws, { t: 'error', v: PROTOCOL, code }); this.close(ws, closeCode, code); }
  sockets(role) { return this.ctx.getWebSockets().filter(w => { if (w.readyState !== 1) return false; const a = this.att(w); return a.role === role && a.authed; }); }

  /** Per-socket flood limit. Returns false (and closes) when over the limit. */
  meter(ws, a, size, max) {
    const now = Date.now(), sec = Math.floor(now / 1000);
    if (a.win !== sec) { a.win = sec; a.n = 0; }
    a.n++;
    if (size > max) { this.fail(ws, 'too-large', 1009); return false; }
    if (a.n > RATE_PER_S) { this.fail(ws, 'rate', 4008); return false; }
    return true;
  }

  parse(ws, msg) {
    let o; try { o = JSON.parse(msg); } catch { this.fail(ws, 'bad-json', 4002); return null; }
    if (!o || typeof o !== 'object' || typeof o.t !== 'string') { this.fail(ws, 'bad-message', 4002); return null; }
    if (o.v !== PROTOCOL) { this.fail(ws, 'version', 4009); return null; }
    return o;
  }

  async authenticate(ws, a, o, scope) {
    if (o.t !== 'auth') { this.fail(ws, 'auth-required', 4003); return null; }
    if (Date.now() - a.at > AUTH_MS) { this.fail(ws, 'auth-timeout', 4003); return null; }
    const who = await checkRelayAuth(o, scope, fromB64url(a.nonce));
    if (!who) { this.fail(ws, 'auth-failed', 4003); return null; }
    return who;
  }

  webSocketError(ws) { this.webSocketClose(ws); }
}

// ── OfferDO: one pairing code, at most 120 s ──
export class OfferDO extends Base {
  async fetch(req) { return this.accept(req); }

  async offer() { return this.ctx.storage.get('offer'); }
  async saveOffer(o) { await this.ctx.storage.put('offer', o); await this.schedule(o); }

  async schedule(o) {
    const times = [o.expires];
    if (o.state === 'open' && o.claimAt) times.push(o.claimAt + CLAIM_MS);
    if (o.state !== 'open') times.splice(0, 1, o.expires + TOMBSTONE_MS);
    await this.ctx.storage.setAlarm(Math.max(Date.now() + 10, Math.min(...times)));
  }

  async webSocketMessage(ws, msg) {
    const a = this.att(ws);
    const size = typeof msg === 'string' ? msg.length : msg.byteLength;
    if (!this.meter(ws, a, size, MSG_MAX)) return;
    if (typeof msg !== 'string') return this.fail(ws, 'binary-not-allowed', 4002);
    const o = this.parse(ws, msg); if (!o) return;
    if (!a.authed) { ws.serializeAttachment(a); return this.onAuth(ws, a, o); }
    ws.serializeAttachment(a);
    const offer = await this.offer();
    if (!offer || offer.state !== 'open') return this.fail(ws, offer ? offer.state : 'no-offer', 4004);
    if (a.role === 'desktop') return this.fromDesktop(ws, a, o, offer);
    return this.fromPhone(ws, a, o, offer);
  }

  async onAuth(ws, a, o) {
    const who = await this.authenticate(ws, a, o, `offer:${a.id}`);
    if (!who) return;
    let offer = await this.offer();
    const now = Date.now();
    if (o.role === 'desktop') {
      if (!offer) {
        if (!(await hit(this.env, `dev:${who.deviceId}:create${a.ip === 'local' ? ':local' : ''}`, LIMITS.createPerDevice)) || !(await hit(this.env, `ip:${a.ip}:create`, LIMITS.createPerIp))) {
          return this.fail(ws, 'rate-limited', 4029);
        }
        offer = { state: 'open', desktop: who.pubB64, created: now, expires: now + Math.min(OFFER_TTL_MS, a.ttl || OFFER_TTL_MS), claims: 0, failures: 0, claimant: null, claimAt: 0 };
        await this.saveOffer(offer);
      } else if (offer.desktop !== who.pubB64) return this.fail(ws, 'offer-taken', 4003);
      else if (offer.state !== 'open') return this.fail(ws, offer.state, 4004);
      for (const old of this.sockets('desktop')) this.fail(old, 'replaced', 4000);
      Object.assign(a, { authed: true, role: 'desktop', pub: who.pubB64, deviceId: who.deviceId });
      ws.serializeAttachment(a);
      return this.send(ws, { t: 'ready', v: PROTOCOL, role: 'desktop', expires: offer.expires });
    }
    if (o.role !== 'phone') return this.fail(ws, 'bad-role', 4002);
    if (!(await hit(this.env, `ip:${a.ip}:redeem`, LIMITS.redeemPerIp))) return this.fail(ws, 'rate-limited', 4029);
    if (!offer) return this.fail(ws, 'no-offer', 4004);
    if (offer.state !== 'open') return this.fail(ws, offer.state, 4004);
    if (now >= offer.expires) { await this.expire(offer); return this.fail(ws, 'expired', 4004); }
    if (who.pubB64 === offer.desktop) return this.fail(ws, 'self', 4003);
    if (this.sockets('phone').length) return this.fail(ws, 'busy', 4005);
    if (!this.sockets('desktop').length) return this.fail(ws, 'desktop-gone', 4004);
    offer.claims++;
    if (offer.claims > MAX_REDEEMS) { await this.burn(offer, 'burned'); return this.fail(ws, 'burned', 4004); }
    offer.claimant = who.pubB64; offer.claimAt = now;
    await this.saveOffer(offer);
    Object.assign(a, { authed: true, role: 'phone', pub: who.pubB64, deviceId: who.deviceId });
    ws.serializeAttachment(a);
    this.send(ws, { t: 'ready', v: PROTOCOL, role: 'phone', expires: offer.expires });
    for (const d of this.sockets('desktop')) this.send(d, { t: 'peer', v: PROTOCOL, deviceId: who.deviceId });
  }

  async fromDesktop(ws, a, o, offer) {
    const phone = this.sockets('phone')[0];
    if (o.t === 'msg') { if (phone) this.send(phone, { t: 'msg', v: PROTOCOL, body: o.body }); return; }
    if (o.t === 'fail') return this.failure(offer, phone, 'handshake-failed');
    if (o.t === 'cancel') return this.burn(offer, 'cancelled');
    if (o.t === 'complete') return this.complete(ws, o, offer, phone);
    this.fail(ws, 'bad-message', 4002);
  }

  async fromPhone(ws, a, o, offer) {
    const desk = this.sockets('desktop')[0];
    if (o.t === 'msg') { if (desk) this.send(desk, { t: 'msg', v: PROTOCOL, body: o.body }); return; }
    if (o.t === 'cancel') return this.failure(offer, ws, 'cancelled-by-phone');
    this.fail(ws, 'bad-message', 4002);
  }

  async failure(offer, phone, code) {
    offer.failures++;
    offer.claimant = null; offer.claimAt = 0;
    if (phone) this.fail(phone, code, 4006);
    for (const d of this.sockets('desktop')) this.send(d, { t: 'peer', v: PROTOCOL, gone: true, failures: offer.failures });
    if (offer.failures >= MAX_FAILURES) return this.burn(offer, 'burned');
    await this.saveOffer(offer);
  }

  async complete(ws, o, offer, phone) {
    const r = o.record;
    const ok = phone && r && r.desktop && r.phone && typeof r.pairingId === 'string' && ID_RE.test(r.pairingId)
      && typeof r.created === 'string' && r.created.length <= 40
      && r.desktop.pub === offer.desktop && r.phone.pub === offer.claimant
      && (await checkRecord(r, o.sigD, o.sigP));
    if (!ok) return this.failure(offer, phone, 'bad-record');
    const created = await this.env.PAIRS.get(this.env.PAIRS.idFromName(r.pairingId)).init(r, o.sigD, o.sigP);
    if (!created) return this.failure(offer, phone, 'pairing-exists');
    offer.state = 'used';
    await this.saveOffer(offer);
    for (const w of [ws, phone]) { this.send(w, { t: 'paired', v: PROTOCOL, pairingId: r.pairingId }); this.close(w, 1000, 'paired'); }
  }

  async burn(offer, why) {
    offer.state = why === 'cancelled' ? 'cancelled' : 'burned';
    await this.saveOffer(offer);
    for (const w of this.ctx.getWebSockets()) this.fail(w, offer.state, 4004);
  }

  async expire(offer) {
    offer.state = 'expired';
    await this.saveOffer(offer);
    for (const w of this.ctx.getWebSockets()) this.fail(w, 'expired', 4004);
  }

  async alarm() {
    const offer = await this.offer();
    if (!offer) return;
    const now = Date.now();
    if (offer.state !== 'open') {
      if (now >= offer.expires + TOMBSTONE_MS) { await this.ctx.storage.deleteAll(); return; }
      return this.schedule(offer);
    }
    if (now >= offer.expires) return this.expire(offer);
    if (offer.claimAt && now >= offer.claimAt + CLAIM_MS) return this.failure(offer, this.sockets('phone')[0], 'handshake-timeout');
    await this.schedule(offer);
  }

  async webSocketClose(ws) {
    const a = this.att(ws);
    if (!a.authed) return;
    const offer = await this.offer();
    if (!offer || offer.state !== 'open') return;
    // The desktop left: the QR on its screen is gone, so the offer is burned.
    if (a.role === 'desktop' && !this.sockets('desktop').some(w => w !== ws)) return this.burn(offer, 'burned');
    if (a.role === 'phone' && offer.claimant === a.pub) {
      offer.claimant = null; offer.claimAt = 0;
      await this.saveOffer(offer);
      for (const d of this.sockets('desktop')) this.send(d, { t: 'peer', v: PROTOCOL, gone: true, failures: offer.failures });
    }
  }
}

// ── PairingDO: one pairing (record, both sockets, revocation) ──
export class PairingDO extends Base {
  /** Called by OfferDO once both devices have signed the record. False if the id was ever used. */
  async init(record, sigD, sigP) {
    if (await this.ctx.storage.get('rec')) return false;
    if (!(await checkRecord(record, sigD, sigP))) return false;
    const now = Date.now();
    await this.ctx.storage.put('rec', { record, revoked: false, created: now, lastUsed: now });
    await this.ctx.storage.setAlarm(now + PAIR_IDLE_MS);
    return true;
  }

  /** Test/ops helper: revoked flag and last-used date, never keys. */
  async info() { const r = await this.ctx.storage.get('rec'); return r ? { revoked: r.revoked, lastUsed: r.lastUsed || null } : null; }

  async fetch(req) { return this.accept(req); }

  other(role) { return this.sockets(role === 'desktop' ? 'phone' : 'desktop')[0]; }

  async webSocketMessage(ws, msg) {
    const a = this.att(ws);
    const bin = typeof msg !== 'string';
    const size = bin ? msg.byteLength : msg.length;
    if (!this.meter(ws, a, size, bin ? FRAME_MAX : SIGNAL_MAX)) return;
    ws.serializeAttachment(a);
    if (bin) {
      if (!a.authed) return this.fail(ws, 'auth-required', 4003);
      const peer = this.other(a.role);
      if (peer) this.send(peer, msg);
      return;
    }
    const o = this.parse(ws, msg); if (!o) return;
    if (!a.authed) return this.onAuth(ws, a, o);
    if (o.t !== 'signal' && size > MSG_MAX) return this.fail(ws, 'too-large', 1009);
    const rec = await this.ctx.storage.get('rec');
    if (!rec || rec.revoked) return this.fail(ws, 'revoked', 4001);
    if (o.t === 'signal') { const p = this.other(a.role); if (p) this.send(p, { t: 'signal', v: PROTOCOL, body: o.body }); return; }
    if (o.t === 'ice') return this.send(ws, { t: 'ice', v: PROTOCOL, iceServers: iceServers(this.env) });
    if (o.t === 'revoke') return this.revoke('revoked');
    this.fail(ws, 'bad-message', 4002);
  }

  async onAuth(ws, a, o) {
    const who = await this.authenticate(ws, a, o, `pair:${a.id}`);
    if (!who) return;
    const rec = await this.ctx.storage.get('rec');
    if (!rec) return this.fail(ws, 'unknown-pairing', 4004);
    if (rec.revoked) return this.fail(ws, 'revoked', 4001);
    const role = who.pubB64 === rec.record.desktop.pub ? 'desktop' : who.pubB64 === rec.record.phone.pub ? 'phone' : null;
    if (!role) return this.fail(ws, 'not-member', 4003);
    let joinNonce = null;
    if (role === 'phone') {
      try { if (fromB64url(o.joinNonce).length !== 16) throw 0; joinNonce = o.joinNonce; } catch { return this.fail(ws, 'bad-nonce', 4002); }
    }
    for (const old of this.sockets(role)) this.fail(old, 'replaced', 4000);
    Object.assign(a, { authed: true, role, joinNonce });
    ws.serializeAttachment(a);
    const now = Date.now();
    if (now - (rec.lastUsed || 0) > 60 * MIN) { rec.lastUsed = now; await this.ctx.storage.put('rec', rec); await this.ctx.storage.setAlarm(now + PAIR_IDLE_MS); }
    const peer = this.other(role);
    this.send(ws, { t: 'ready', v: PROTOCOL, role, peer: !!peer });
    if (peer) this.announce();
  }

  /** Both present: the desktop learns the phone's fresh join nonce and starts a new link. */
  announce() {
    const d = this.sockets('desktop')[0], p = this.sockets('phone')[0];
    if (!d || !p) return;
    this.send(d, { t: 'peer', v: PROTOCOL, present: true, joinNonce: this.att(p).joinNonce });
    this.send(p, { t: 'peer', v: PROTOCOL, present: true });
  }

  async revoke(why) {
    const rec = await this.ctx.storage.get('rec');
    // Tombstone: no keys kept, the id can never be used again.
    await this.ctx.storage.put('rec', { revoked: true, why, at: Date.now(), record: null });
    await this.ctx.storage.deleteAlarm();
    for (const w of this.ctx.getWebSockets()) { this.send(w, { t: 'revoked', v: PROTOCOL, why }); this.close(w, 4001, 'revoked'); }
    return !!rec;
  }

  async alarm() {
    const rec = await this.ctx.storage.get('rec');
    if (!rec || rec.revoked) return;
    if (Date.now() - rec.lastUsed >= PAIR_IDLE_MS) return this.revoke('expired');
    await this.ctx.storage.setAlarm(rec.lastUsed + PAIR_IDLE_MS);
  }

  webSocketClose(ws) {
    const a = this.att(ws);
    if (!a.authed) return;
    const peer = this.other(a.role);
    if (peer && peer !== ws) this.send(peer, { t: 'peer', v: PROTOCOL, present: false });
  }
}

function iceServers(env) {
  try { const v = JSON.parse(env.ICE_SERVERS || '[]'); return Array.isArray(v) ? v : []; } catch { return []; }
}

// ── RateDO: fixed-window counter for one key (in memory; resets if the object is evicted) ──
export class RateDO extends DurableObject {
  hits = [];
  hit(limit, windowMs) {
    const now = Date.now();
    this.hits = this.hits.filter(t => now - t < windowMs);
    if (this.hits.length >= limit) return false;
    this.hits.push(now);
    return true;
  }
}
