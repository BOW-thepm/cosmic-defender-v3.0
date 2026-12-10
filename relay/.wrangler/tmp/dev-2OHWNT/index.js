var __defProp = Object.defineProperty;
var __name = (target, value) => __defProp(target, "name", { value, configurable: true });

// src/index.js
import { DurableObject } from "cloudflare:workers";

// ../src/net/crypto.js
var subtle = /* @__PURE__ */ __name(() => globalThis.crypto.subtle, "subtle");
var enc = new TextEncoder();
var utf8 = /* @__PURE__ */ __name((s) => enc.encode(String(s)), "utf8");
var randomBytes = /* @__PURE__ */ __name((n) => globalThis.crypto.getRandomValues(new Uint8Array(n)), "randomBytes");
function b64url(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let s = "";
  for (let i = 0; i < b.length; i++) s += String.fromCharCode(b[i]);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
__name(b64url, "b64url");
function fromB64url(str) {
  if (typeof str !== "string" || !/^[A-Za-z0-9_-]*$/.test(str)) throw new TypeError("bad base64url");
  const s = atob(str.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((str.length + 3) % 4));
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}
__name(fromB64url, "fromB64url");
var asBytes = /* @__PURE__ */ __name((x) => x instanceof Uint8Array ? x : typeof x === "string" ? utf8(x) : new Uint8Array(x), "asBytes");
function tbytes(...parts) {
  const bs = parts.map(asBytes);
  const out = new Uint8Array(bs.reduce((n, b) => n + 4 + b.length, 0));
  let o = 0;
  for (const b of bs) {
    new DataView(out.buffer).setUint32(o, b.length);
    o += 4;
    out.set(b, o);
    o += b.length;
  }
  return out;
}
__name(tbytes, "tbytes");
async function sha256(data) {
  return new Uint8Array(await subtle().digest("SHA-256", asBytes(data)));
}
__name(sha256, "sha256");
var ECDSA = { name: "ECDSA", namedCurve: "P-256" };
var SIG = { name: "ECDSA", hash: "SHA-256" };
async function verify(pubRaw, sig, data) {
  try {
    const key = await subtle().importKey("raw", asBytes(pubRaw), ECDSA, false, ["verify"]);
    return await subtle().verify(SIG, key, asBytes(sig), asBytes(data));
  } catch {
    return false;
  }
}
__name(verify, "verify");
var isPubKey = /* @__PURE__ */ __name((b) => b instanceof Uint8Array && b.length === 65 && b[0] === 4, "isPubKey");
async function deviceIdOf(pubRaw) {
  return b64url((await sha256(tbytes("cd-device-id-v1", pubRaw))).slice(0, 16));
}
__name(deviceIdOf, "deviceIdOf");

// ../src/net/pairingProtocol.js
var PROTOCOL = 1;
var OFFER_TTL_MS = 12e4;
var MAX_REDEEMS = 3;
var MAX_FAILURES = 3;
var relayAuthBytes = /* @__PURE__ */ __name((scope, nonce) => tbytes("cd-relay-auth-v1", scope, nonce), "relayAuthBytes");
async function checkRelayAuth(msg, scope, nonce) {
  try {
    const pub = fromB64url(msg.pub), sig = fromB64url(msg.sig);
    if (!isPubKey(pub) || !await verify(pub, sig, relayAuthBytes(scope, nonce))) return null;
    return { pub, pubB64: msg.pub, deviceId: await deviceIdOf(pub) };
  } catch {
    return null;
  }
}
__name(checkRelayAuth, "checkRelayAuth");
var recordBytes = /* @__PURE__ */ __name((r) => tbytes(
  "cd-pair-record-v1",
  r.pairingId,
  r.created,
  fromB64url(r.desktop.pub),
  r.desktop.name,
  r.desktop.platform,
  fromB64url(r.phone.pub),
  r.phone.name,
  r.phone.platform
), "recordBytes");
async function checkRecord(record, sigDesktop, sigPhone) {
  try {
    const bytes = recordBytes(record);
    return await verify(fromB64url(record.desktop.pub), fromB64url(sigDesktop), bytes) && await verify(fromB64url(record.phone.pub), fromB64url(sigPhone), bytes);
  } catch {
    return false;
  }
}
__name(checkRecord, "checkRecord");

// src/index.js
var MIN = 6e4;
var LIMITS = {
  offerSocketsPerIp: [30, 10 * MIN],
  pairSocketsPerIp: [30, 10 * MIN],
  createPerIp: [10, 10 * MIN],
  createPerDevice: [5, 10 * MIN],
  redeemPerIp: [10, 10 * MIN]
};
var CLAIM_MS = 3e4;
var AUTH_MS = 1e4;
var TOMBSTONE_MS = 10 * MIN;
var PAIR_IDLE_MS = 90 * 24 * 60 * MIN;
var MSG_MAX = 8 * 1024;
var SIGNAL_MAX = 64 * 1024;
var FRAME_MAX = 256;
var RATE_PER_S = 40;
var ID_RE = /^[A-Za-z0-9_-]{22,43}$/;
function originAllowed(origin, env) {
  if (!origin) return false;
  return String(env.ALLOWED_ORIGINS || "").split(",").map((s) => s.trim()).filter(Boolean).some((p) => {
    if (p === origin) return true;
    if (!p.includes("*")) return false;
    const re = new RegExp("^" + p.split("*").map((x) => x.replace(/[.+?^${}()|[\]\\/]/g, "\\$&")).join("[a-z0-9-]*") + "$");
    return re.test(origin);
  });
}
__name(originAllowed, "originAllowed");
var clientIp = /* @__PURE__ */ __name((req, env) => env.DEV_TRUST_TEST_IP === "1" && req.headers.get("X-Test-IP") || req.headers.get("CF-Connecting-IP") || "local", "clientIp");
async function hit(env, key, [limit, windowMs]) {
  return env.RATES.get(env.RATES.idFromName(key)).hit(limit, windowMs);
}
__name(hit, "hit");
var src_default = {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (url.pathname === "/v1/health") return new Response("ok", { headers: { "content-type": "text/plain" } });
    const m = url.pathname.match(/^\/v1\/(offer|pair)\/([^/]+)$/);
    if (!m || !ID_RE.test(m[2])) return new Response("not found", { status: 404 });
    if (req.headers.get("Upgrade") !== "websocket") return new Response("websocket required", { status: 426 });
    if (!originAllowed(req.headers.get("Origin"), env)) return new Response("origin not allowed", { status: 403 });
    const ip = clientIp(req, env);
    const kind = m[1];
    if (!await hit(env, `ip:${ip}:${kind}`, kind === "offer" ? LIMITS.offerSocketsPerIp : LIMITS.pairSocketsPerIp)) {
      return new Response("too many requests", { status: 429 });
    }
    const ns = kind === "offer" ? env.OFFERS : env.PAIRS;
    const headers = new Headers(req.headers);
    headers.set("X-Relay-Id", m[2]);
    headers.set("X-Relay-IP", ip);
    headers.set("X-Relay-TTL", env.DEV_TRUST_TEST_IP === "1" ? String(Math.min(OFFER_TTL_MS, Number(req.headers.get("X-Test-TTL")) || OFFER_TTL_MS)) : String(OFFER_TTL_MS));
    return ns.get(ns.idFromName(m[2])).fetch(new Request(req.url, { headers }));
  }
};
var Base = class extends DurableObject {
  static {
    __name(this, "Base");
  }
  constructor(ctx, env) {
    super(ctx, env);
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
  }
  accept(req) {
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    this.ctx.acceptWebSocket(server);
    const nonce = b64url(randomBytes(16));
    server.serializeAttachment({ id: req.headers.get("X-Relay-Id"), ip: req.headers.get("X-Relay-IP"), ttl: Number(req.headers.get("X-Relay-TTL")) || OFFER_TTL_MS, nonce, role: null, at: Date.now(), win: 0, n: 0 });
    server.send(JSON.stringify({ t: "challenge", v: PROTOCOL, nonce }));
    return new Response(null, { status: 101, webSocket: client });
  }
  att(ws) {
    return ws.deserializeAttachment() || {};
  }
  send(ws, o) {
    try {
      ws.send(typeof o === "string" || o instanceof ArrayBuffer || ArrayBuffer.isView(o) ? o : JSON.stringify(o));
    } catch {
    }
  }
  close(ws, code, reason) {
    try {
      ws.close(code, reason);
    } catch {
    }
  }
  fail(ws, code, closeCode = 4e3) {
    this.send(ws, { t: "error", v: PROTOCOL, code });
    this.close(ws, closeCode, code);
  }
  sockets(role) {
    return this.ctx.getWebSockets().filter((w) => {
      if (w.readyState !== 1) return false;
      const a = this.att(w);
      return a.role === role && a.authed;
    });
  }
  /** Per-socket flood limit. Returns false (and closes) when over the limit. */
  meter(ws, a, size, max) {
    const now = Date.now(), sec = Math.floor(now / 1e3);
    if (a.win !== sec) {
      a.win = sec;
      a.n = 0;
    }
    a.n++;
    if (size > max) {
      this.fail(ws, "too-large", 1009);
      return false;
    }
    if (a.n > RATE_PER_S) {
      this.fail(ws, "rate", 4008);
      return false;
    }
    return true;
  }
  parse(ws, msg) {
    let o;
    try {
      o = JSON.parse(msg);
    } catch {
      this.fail(ws, "bad-json", 4002);
      return null;
    }
    if (!o || typeof o !== "object" || typeof o.t !== "string") {
      this.fail(ws, "bad-message", 4002);
      return null;
    }
    if (o.v !== PROTOCOL) {
      this.fail(ws, "version", 4009);
      return null;
    }
    return o;
  }
  async authenticate(ws, a, o, scope) {
    if (o.t !== "auth") {
      this.fail(ws, "auth-required", 4003);
      return null;
    }
    if (Date.now() - a.at > AUTH_MS) {
      this.fail(ws, "auth-timeout", 4003);
      return null;
    }
    const who = await checkRelayAuth(o, scope, fromB64url(a.nonce));
    if (!who) {
      this.fail(ws, "auth-failed", 4003);
      return null;
    }
    return who;
  }
  webSocketError(ws) {
    this.webSocketClose(ws);
  }
};
var OfferDO = class extends Base {
  static {
    __name(this, "OfferDO");
  }
  async fetch(req) {
    return this.accept(req);
  }
  async offer() {
    return this.ctx.storage.get("offer");
  }
  async saveOffer(o) {
    await this.ctx.storage.put("offer", o);
    await this.schedule(o);
  }
  async schedule(o) {
    const times = [o.expires];
    if (o.state === "open" && o.claimAt) times.push(o.claimAt + CLAIM_MS);
    if (o.state !== "open") times.splice(0, 1, o.expires + TOMBSTONE_MS);
    await this.ctx.storage.setAlarm(Math.max(Date.now() + 10, Math.min(...times)));
  }
  async webSocketMessage(ws, msg) {
    const a = this.att(ws);
    const size = typeof msg === "string" ? msg.length : msg.byteLength;
    if (!this.meter(ws, a, size, MSG_MAX)) return;
    if (typeof msg !== "string") return this.fail(ws, "binary-not-allowed", 4002);
    const o = this.parse(ws, msg);
    if (!o) return;
    if (!a.authed) {
      ws.serializeAttachment(a);
      return this.onAuth(ws, a, o);
    }
    ws.serializeAttachment(a);
    const offer = await this.offer();
    if (!offer || offer.state !== "open") return this.fail(ws, offer ? offer.state : "no-offer", 4004);
    if (a.role === "desktop") return this.fromDesktop(ws, a, o, offer);
    return this.fromPhone(ws, a, o, offer);
  }
  async onAuth(ws, a, o) {
    const who = await this.authenticate(ws, a, o, `offer:${a.id}`);
    if (!who) return;
    let offer = await this.offer();
    const now = Date.now();
    if (o.role === "desktop") {
      if (!offer) {
        if (!await hit(this.env, `dev:${who.deviceId}:create`, LIMITS.createPerDevice) || !await hit(this.env, `ip:${a.ip}:create`, LIMITS.createPerIp)) {
          return this.fail(ws, "rate-limited", 4029);
        }
        offer = { state: "open", desktop: who.pubB64, created: now, expires: now + Math.min(OFFER_TTL_MS, a.ttl || OFFER_TTL_MS), claims: 0, failures: 0, claimant: null, claimAt: 0 };
        await this.saveOffer(offer);
      } else if (offer.desktop !== who.pubB64) return this.fail(ws, "offer-taken", 4003);
      else if (offer.state !== "open") return this.fail(ws, offer.state, 4004);
      for (const old of this.sockets("desktop")) this.fail(old, "replaced", 4e3);
      Object.assign(a, { authed: true, role: "desktop", pub: who.pubB64, deviceId: who.deviceId });
      ws.serializeAttachment(a);
      return this.send(ws, { t: "ready", v: PROTOCOL, role: "desktop", expires: offer.expires });
    }
    if (o.role !== "phone") return this.fail(ws, "bad-role", 4002);
    if (!await hit(this.env, `ip:${a.ip}:redeem`, LIMITS.redeemPerIp)) return this.fail(ws, "rate-limited", 4029);
    if (!offer) return this.fail(ws, "no-offer", 4004);
    if (offer.state !== "open") return this.fail(ws, offer.state, 4004);
    if (now >= offer.expires) {
      await this.expire(offer);
      return this.fail(ws, "expired", 4004);
    }
    if (who.pubB64 === offer.desktop) return this.fail(ws, "self", 4003);
    if (this.sockets("phone").length) return this.fail(ws, "busy", 4005);
    if (!this.sockets("desktop").length) return this.fail(ws, "desktop-gone", 4004);
    offer.claims++;
    if (offer.claims > MAX_REDEEMS) {
      await this.burn(offer, "burned");
      return this.fail(ws, "burned", 4004);
    }
    offer.claimant = who.pubB64;
    offer.claimAt = now;
    await this.saveOffer(offer);
    Object.assign(a, { authed: true, role: "phone", pub: who.pubB64, deviceId: who.deviceId });
    ws.serializeAttachment(a);
    this.send(ws, { t: "ready", v: PROTOCOL, role: "phone", expires: offer.expires });
    for (const d of this.sockets("desktop")) this.send(d, { t: "peer", v: PROTOCOL, deviceId: who.deviceId });
  }
  async fromDesktop(ws, a, o, offer) {
    const phone = this.sockets("phone")[0];
    if (o.t === "msg") {
      if (phone) this.send(phone, { t: "msg", v: PROTOCOL, body: o.body });
      return;
    }
    if (o.t === "fail") return this.failure(offer, phone, "handshake-failed");
    if (o.t === "cancel") return this.burn(offer, "cancelled");
    if (o.t === "complete") return this.complete(ws, o, offer, phone);
    this.fail(ws, "bad-message", 4002);
  }
  async fromPhone(ws, a, o, offer) {
    const desk = this.sockets("desktop")[0];
    if (o.t === "msg") {
      if (desk) this.send(desk, { t: "msg", v: PROTOCOL, body: o.body });
      return;
    }
    if (o.t === "cancel") return this.failure(offer, ws, "cancelled-by-phone");
    this.fail(ws, "bad-message", 4002);
  }
  async failure(offer, phone, code) {
    offer.failures++;
    offer.claimant = null;
    offer.claimAt = 0;
    if (phone) this.fail(phone, code, 4006);
    for (const d of this.sockets("desktop")) this.send(d, { t: "peer", v: PROTOCOL, gone: true, failures: offer.failures });
    if (offer.failures >= MAX_FAILURES) return this.burn(offer, "burned");
    await this.saveOffer(offer);
  }
  async complete(ws, o, offer, phone) {
    const r = o.record;
    const ok = phone && r && r.desktop && r.phone && typeof r.pairingId === "string" && ID_RE.test(r.pairingId) && typeof r.created === "string" && r.created.length <= 40 && r.desktop.pub === offer.desktop && r.phone.pub === offer.claimant && await checkRecord(r, o.sigD, o.sigP);
    if (!ok) return this.failure(offer, phone, "bad-record");
    const created = await this.env.PAIRS.get(this.env.PAIRS.idFromName(r.pairingId)).init(r, o.sigD, o.sigP);
    if (!created) return this.failure(offer, phone, "pairing-exists");
    offer.state = "used";
    await this.saveOffer(offer);
    for (const w of [ws, phone]) {
      this.send(w, { t: "paired", v: PROTOCOL, pairingId: r.pairingId });
      this.close(w, 1e3, "paired");
    }
  }
  async burn(offer, why) {
    offer.state = why === "cancelled" ? "cancelled" : "burned";
    await this.saveOffer(offer);
    for (const w of this.ctx.getWebSockets()) this.fail(w, offer.state, 4004);
  }
  async expire(offer) {
    offer.state = "expired";
    await this.saveOffer(offer);
    for (const w of this.ctx.getWebSockets()) this.fail(w, "expired", 4004);
  }
  async alarm() {
    const offer = await this.offer();
    if (!offer) return;
    const now = Date.now();
    if (offer.state !== "open") {
      if (now >= offer.expires + TOMBSTONE_MS) {
        await this.ctx.storage.deleteAll();
        return;
      }
      return this.schedule(offer);
    }
    if (now >= offer.expires) return this.expire(offer);
    if (offer.claimAt && now >= offer.claimAt + CLAIM_MS) return this.failure(offer, this.sockets("phone")[0], "handshake-timeout");
    await this.schedule(offer);
  }
  async webSocketClose(ws) {
    const a = this.att(ws);
    if (!a.authed) return;
    const offer = await this.offer();
    if (!offer || offer.state !== "open") return;
    if (a.role === "desktop" && !this.sockets("desktop").some((w) => w !== ws)) return this.burn(offer, "burned");
    if (a.role === "phone" && offer.claimant === a.pub) {
      offer.claimant = null;
      offer.claimAt = 0;
      await this.saveOffer(offer);
      for (const d of this.sockets("desktop")) this.send(d, { t: "peer", v: PROTOCOL, gone: true, failures: offer.failures });
    }
  }
};
var PairingDO = class extends Base {
  static {
    __name(this, "PairingDO");
  }
  /** Called by OfferDO once both devices have signed the record. False if the id was ever used. */
  async init(record, sigD, sigP) {
    if (await this.ctx.storage.get("rec")) return false;
    if (!await checkRecord(record, sigD, sigP)) return false;
    const now = Date.now();
    await this.ctx.storage.put("rec", { record, revoked: false, created: now, lastUsed: now });
    await this.ctx.storage.setAlarm(now + PAIR_IDLE_MS);
    return true;
  }
  /** Test/ops helper: revoked flag and last-used date, never keys. */
  async info() {
    const r = await this.ctx.storage.get("rec");
    return r ? { revoked: r.revoked, lastUsed: r.lastUsed || null } : null;
  }
  async fetch(req) {
    return this.accept(req);
  }
  other(role) {
    return this.sockets(role === "desktop" ? "phone" : "desktop")[0];
  }
  async webSocketMessage(ws, msg) {
    const a = this.att(ws);
    const bin = typeof msg !== "string";
    const size = bin ? msg.byteLength : msg.length;
    if (!this.meter(ws, a, size, bin ? FRAME_MAX : SIGNAL_MAX)) return;
    ws.serializeAttachment(a);
    if (bin) {
      if (!a.authed) return this.fail(ws, "auth-required", 4003);
      const peer = this.other(a.role);
      if (peer) this.send(peer, msg);
      return;
    }
    const o = this.parse(ws, msg);
    if (!o) return;
    if (!a.authed) return this.onAuth(ws, a, o);
    if (o.t !== "signal" && size > MSG_MAX) return this.fail(ws, "too-large", 1009);
    const rec = await this.ctx.storage.get("rec");
    if (!rec || rec.revoked) return this.fail(ws, "revoked", 4001);
    if (o.t === "signal") {
      const p = this.other(a.role);
      if (p) this.send(p, { t: "signal", v: PROTOCOL, body: o.body });
      return;
    }
    if (o.t === "ice") return this.send(ws, { t: "ice", v: PROTOCOL, iceServers: iceServers(this.env) });
    if (o.t === "revoke") return this.revoke("revoked");
    this.fail(ws, "bad-message", 4002);
  }
  async onAuth(ws, a, o) {
    const who = await this.authenticate(ws, a, o, `pair:${a.id}`);
    if (!who) return;
    const rec = await this.ctx.storage.get("rec");
    if (!rec) return this.fail(ws, "unknown-pairing", 4004);
    if (rec.revoked) return this.fail(ws, "revoked", 4001);
    const role = who.pubB64 === rec.record.desktop.pub ? "desktop" : who.pubB64 === rec.record.phone.pub ? "phone" : null;
    if (!role) return this.fail(ws, "not-member", 4003);
    let joinNonce = null;
    if (role === "phone") {
      try {
        if (fromB64url(o.joinNonce).length !== 16) throw 0;
        joinNonce = o.joinNonce;
      } catch {
        return this.fail(ws, "bad-nonce", 4002);
      }
    }
    for (const old of this.sockets(role)) this.fail(old, "replaced", 4e3);
    Object.assign(a, { authed: true, role, joinNonce });
    ws.serializeAttachment(a);
    const now = Date.now();
    if (now - (rec.lastUsed || 0) > 60 * MIN) {
      rec.lastUsed = now;
      await this.ctx.storage.put("rec", rec);
      await this.ctx.storage.setAlarm(now + PAIR_IDLE_MS);
    }
    const peer = this.other(role);
    this.send(ws, { t: "ready", v: PROTOCOL, role, peer: !!peer });
    if (peer) this.announce();
  }
  /** Both present: the desktop learns the phone's fresh join nonce and starts a new link. */
  announce() {
    const d = this.sockets("desktop")[0], p = this.sockets("phone")[0];
    if (!d || !p) return;
    this.send(d, { t: "peer", v: PROTOCOL, present: true, joinNonce: this.att(p).joinNonce });
    this.send(p, { t: "peer", v: PROTOCOL, present: true });
  }
  async revoke(why) {
    const rec = await this.ctx.storage.get("rec");
    await this.ctx.storage.put("rec", { revoked: true, why, at: Date.now(), record: null });
    await this.ctx.storage.deleteAlarm();
    for (const w of this.ctx.getWebSockets()) {
      this.send(w, { t: "revoked", v: PROTOCOL, why });
      this.close(w, 4001, "revoked");
    }
    return !!rec;
  }
  async alarm() {
    const rec = await this.ctx.storage.get("rec");
    if (!rec || rec.revoked) return;
    if (Date.now() - rec.lastUsed >= PAIR_IDLE_MS) return this.revoke("expired");
    await this.ctx.storage.setAlarm(rec.lastUsed + PAIR_IDLE_MS);
  }
  webSocketClose(ws) {
    const a = this.att(ws);
    if (!a.authed) return;
    const peer = this.other(a.role);
    if (peer && peer !== ws) this.send(peer, { t: "peer", v: PROTOCOL, present: false });
  }
};
function iceServers(env) {
  try {
    const v = JSON.parse(env.ICE_SERVERS || "[]");
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}
__name(iceServers, "iceServers");
var RateDO = class extends DurableObject {
  static {
    __name(this, "RateDO");
  }
  hits = [];
  hit(limit, windowMs) {
    const now = Date.now();
    this.hits = this.hits.filter((t) => now - t < windowMs);
    if (this.hits.length >= limit) return false;
    this.hits.push(now);
    return true;
  }
};

// node_modules/wrangler/templates/middleware/middleware-ensure-req-body-drained.ts
var drainBody = /* @__PURE__ */ __name(async (request, env, _ctx, middlewareCtx) => {
  try {
    return await middlewareCtx.next(request, env);
  } finally {
    try {
      if (request.body !== null && !request.bodyUsed) {
        const reader = request.body.getReader();
        while (!(await reader.read()).done) {
        }
      }
    } catch (e) {
      console.error("Failed to drain the unused request body.", e);
    }
  }
}, "drainBody");
var middleware_ensure_req_body_drained_default = drainBody;

// node_modules/wrangler/templates/middleware/middleware-miniflare3-json-error.ts
function reduceError(e) {
  return {
    name: e?.name,
    message: e?.message ?? String(e),
    stack: e?.stack,
    cause: e?.cause === void 0 ? void 0 : reduceError(e.cause)
  };
}
__name(reduceError, "reduceError");
var jsonError = /* @__PURE__ */ __name(async (request, env, _ctx, middlewareCtx) => {
  try {
    return await middlewareCtx.next(request, env);
  } catch (e) {
    const error = reduceError(e);
    const body = JSON.stringify(error);
    const headers = {
      "Content-Type": "application/json",
      "MF-Experimental-Error-Stack": "true"
    };
    const encoded = encodeURIComponent(body);
    if (encoded.length <= 8192) {
      headers["MF-Experimental-Error-Stack-Payload"] = encoded;
    }
    return new Response(body, { status: 500, headers });
  }
}, "jsonError");
var middleware_miniflare3_json_error_default = jsonError;

// .wrangler/tmp/bundle-Q52kNX/middleware-insertion-facade.js
var __INTERNAL_WRANGLER_MIDDLEWARE__ = [
  middleware_ensure_req_body_drained_default,
  middleware_miniflare3_json_error_default
];
var middleware_insertion_facade_default = src_default;

// node_modules/wrangler/templates/middleware/common.ts
var __facade_middleware__ = [];
function __facade_register__(...args) {
  __facade_middleware__.push(...args.flat());
}
__name(__facade_register__, "__facade_register__");
function __facade_invokeChain__(request, env, ctx, dispatch, middlewareChain) {
  const [head, ...tail] = middlewareChain;
  const middlewareCtx = {
    dispatch,
    next(newRequest, newEnv) {
      return __facade_invokeChain__(newRequest, newEnv, ctx, dispatch, tail);
    }
  };
  return head(request, env, ctx, middlewareCtx);
}
__name(__facade_invokeChain__, "__facade_invokeChain__");
function __facade_invoke__(request, env, ctx, dispatch, finalMiddleware) {
  return __facade_invokeChain__(request, env, ctx, dispatch, [
    ...__facade_middleware__,
    finalMiddleware
  ]);
}
__name(__facade_invoke__, "__facade_invoke__");

// .wrangler/tmp/bundle-Q52kNX/middleware-loader.entry.ts
var __Facade_ScheduledController__ = class ___Facade_ScheduledController__ {
  constructor(scheduledTime, cron, noRetry) {
    this.scheduledTime = scheduledTime;
    this.cron = cron;
    this.#noRetry = noRetry;
  }
  scheduledTime;
  cron;
  static {
    __name(this, "__Facade_ScheduledController__");
  }
  #noRetry;
  noRetry() {
    if (!(this instanceof ___Facade_ScheduledController__)) {
      throw new TypeError("Illegal invocation");
    }
    this.#noRetry();
  }
};
function wrapExportedHandler(worker) {
  if (__INTERNAL_WRANGLER_MIDDLEWARE__ === void 0 || __INTERNAL_WRANGLER_MIDDLEWARE__.length === 0) {
    return worker;
  }
  for (const middleware of __INTERNAL_WRANGLER_MIDDLEWARE__) {
    __facade_register__(middleware);
  }
  const fetchDispatcher = /* @__PURE__ */ __name(function(request, env, ctx) {
    if (worker.fetch === void 0) {
      throw new Error("Handler does not export a fetch() function.");
    }
    return worker.fetch(request, env, ctx);
  }, "fetchDispatcher");
  return {
    ...worker,
    fetch(request, env, ctx) {
      const dispatcher = /* @__PURE__ */ __name(function(type, init) {
        if (type === "scheduled" && worker.scheduled !== void 0) {
          const controller = new __Facade_ScheduledController__(
            Date.now(),
            init.cron ?? "",
            () => {
            }
          );
          return worker.scheduled(controller, env, ctx);
        }
      }, "dispatcher");
      return __facade_invoke__(request, env, ctx, dispatcher, fetchDispatcher);
    }
  };
}
__name(wrapExportedHandler, "wrapExportedHandler");
function wrapWorkerEntrypoint(klass) {
  if (__INTERNAL_WRANGLER_MIDDLEWARE__ === void 0 || __INTERNAL_WRANGLER_MIDDLEWARE__.length === 0) {
    return klass;
  }
  for (const middleware of __INTERNAL_WRANGLER_MIDDLEWARE__) {
    __facade_register__(middleware);
  }
  return class extends klass {
    #fetchDispatcher = /* @__PURE__ */ __name((request, env, ctx) => {
      this.env = env;
      this.ctx = ctx;
      if (super.fetch === void 0) {
        throw new Error("Entrypoint class does not define a fetch() function.");
      }
      return super.fetch(request);
    }, "#fetchDispatcher");
    #dispatcher = /* @__PURE__ */ __name((type, init) => {
      if (type === "scheduled" && super.scheduled !== void 0) {
        const controller = new __Facade_ScheduledController__(
          Date.now(),
          init.cron ?? "",
          () => {
          }
        );
        return super.scheduled(controller);
      }
    }, "#dispatcher");
    fetch(request) {
      return __facade_invoke__(
        request,
        this.env,
        this.ctx,
        this.#dispatcher,
        this.#fetchDispatcher
      );
    }
  };
}
__name(wrapWorkerEntrypoint, "wrapWorkerEntrypoint");
var WRAPPED_ENTRY;
if (typeof middleware_insertion_facade_default === "object") {
  WRAPPED_ENTRY = wrapExportedHandler(middleware_insertion_facade_default);
} else if (typeof middleware_insertion_facade_default === "function") {
  WRAPPED_ENTRY = wrapWorkerEntrypoint(middleware_insertion_facade_default);
}
var middleware_loader_entry_default = WRAPPED_ENTRY;
export {
  OfferDO,
  PairingDO,
  RateDO,
  __INTERNAL_WRANGLER_MIDDLEWARE__,
  clientIp,
  middleware_loader_entry_default as default
};
//# sourceMappingURL=index.js.map
