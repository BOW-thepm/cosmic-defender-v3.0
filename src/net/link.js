// Links and the pairing session (docs/PHASE2_1_PLAN.md §6.3–6.7).
//
// PairSession keeps one authenticated relay socket for a pairing (with backoff
// reconnection) and creates a new Link every time both devices are present.
// A Link is one RTCPeerConnection + its DataChannels + its fallback keys. When it ends,
// everything belonging to it is closed and its keys are dropped, so nothing from an
// old link can ever be accepted again.
import { b64url, fromB64url, randomBytes, generateEcdh } from './crypto.js';
import { signLinkOffer, checkLinkOffer, signLinkAnswer, checkLinkAnswer, linkKeys, PROTOCOL } from './pairingProtocol.js';
import { FrameChannel, F_INPUT, F_STATUS, F_CONTROL } from './linkFrames.js';
import { RelaySocket } from './relayClient.js';

export const EPOCH = 1;              // authority epoch; changes only with handoff (Phase 2.2)
const GATHER_MS = 2000;              // non-trickle ICE: wait at most this long for candidates
const OPEN_MS = 8000;                // DataChannels must open within this, or use the relay fallback
const OPEN_RETRY_MS = 2500;          // …shorter once direct has already failed for this pairing in this session
const RELINK_MS = 300;               // phone: after a link times out, rejoin the relay if no new link has started
const DOWN_MS = 3000;                // link down after this long without hearing the peer
const HB_MS = 1000;
const BACKOFF = [1000, 2000, 4000, 8000, 15000, 30000];
const enc = new TextEncoder(), dec = new TextDecoder();
const now = () => performance.now();

/** Test hook: `?netpath=relay` forces the relay fallback (both devices). */
const forceRelay = () => {
  try { return new URLSearchParams(location.search).get('netpath') === 'relay' || sessionStorage.getItem('cd_netpath') === 'relay'; }
  catch { return false; }
};

function gather(pc) {
  if (pc.iceGatheringState === 'complete') return Promise.resolve();
  return new Promise(res => {
    const t = setTimeout(res, GATHER_MS);
    pc.addEventListener('icegatheringstatechange', () => { if (pc.iceGatheringState === 'complete') { clearTimeout(t); res(); } });
  });
}

export class Link {
  constructor({ role, identity, peerPub, pairingId, sock, iceServers = [], openMs = OPEN_MS, onEvent }) {
    Object.assign(this, { role, identity, peerPub, pairingId, sock, iceServers, openMs, onEvent });
    this.pings = 0;
    this.path = 'connecting';     // connecting → direct | relay → closed
    this.closed = false;
    this.lastHeard = now();
    this.channels = {};
    this.tx = null; this.rx = null;
    this.stats = { inSent: 0, inRecv: 0, framesRejected: 0, opened: 0 };
  }

  emit(type, data) { if (!this.closed && this.onEvent) this.onEvent(type, data, this); }

  newPc() {
    const pc = new RTCPeerConnection({ iceServers: this.iceServers });
    this.pc = pc;
    pc.addEventListener('iceconnectionstatechange', () => {
      if (this.closed) return;
      if (pc.iceConnectionState === 'failed' && this.path === 'direct') this.useRelay('ice-failed');
    });
    return pc;
  }

  bindChannel(ch) {
    ch.binaryType = 'arraybuffer';
    this.channels[ch.label] = ch;
    ch.onopen = () => this.checkOpen();
    ch.onclose = () => { if (!this.closed && this.path === 'direct') this.useRelay('channel-closed'); };
    ch.onmessage = ev => {
      if (this.closed || this.path !== 'direct') return;
      this.lastHeard = now();
      if (ch.label === 'input') { this.stats.inRecv++; this.emit('input', ev.data); }
      else if (ch.label === 'status') this.emit('status', new Uint8Array(ev.data));
      else { try { this.onControl(JSON.parse(ev.data)); } catch { /* junk */ } }
    };
  }

  checkOpen() {
    const c = this.channels;
    if (this.closed || this.path !== 'connecting' || forceRelay()) return;
    if (['input', 'control', 'status'].every(k => c[k] && c[k].readyState === 'open')) this.up('direct');
  }

  up(path) {
    if (this.closed) return;
    this.path = path;
    this.lastHeard = now();
    clearTimeout(this.openTimer);
    this.sendControl({ t: 'hello', v: PROTOCOL, role: this.role, linkId: this.linkId });
    this.hb = setInterval(() => this.tick(), HB_MS / 4);
    this.emit('up', path);
  }

  useRelay(why) {
    if (this.closed || this.path === 'relay') return;
    const wasUp = this.path === 'direct';
    this.path = 'relay';
    try { this.pc && this.pc.close(); } catch { /* closed */ }
    if (!wasUp) this.up('relay'); else { this.lastHeard = now(); this.emit('path', 'relay'); }
    this.emit('log', 'fallback:' + why);
  }

  tick() {
    if (this.closed) return;
    const t = now();
    if (t - this.lastHeard > DOWN_MS) { this.close('timeout'); return; }
    if (this.path === 'direct' && (!this.lastHb || t - this.lastHb >= HB_MS)) { this.lastHb = t; this.sendControl({ t: 'hb' }); }
  }

  async keys(myEph, peerEph, offerHash) {
    const k = await linkKeys({ myEph, peerEph, linkId: this.linkId, offerHash });
    const id = fromB64url(this.linkId);
    if (this.role === 'desktop') { this.tx = new FrameChannel(id, k.desktopToPhone); this.rx = new FrameChannel(id, k.phoneToDesktop); }
    else { this.tx = new FrameChannel(id, k.phoneToDesktop); this.rx = new FrameChannel(id, k.desktopToPhone); }
  }

  armOpenTimer() {
    if (forceRelay()) { this.useRelay('forced'); return; }
    this.openTimer = setTimeout(() => { if (this.path === 'connecting') this.useRelay('timeout'); }, this.openMs);
  }

  // ── Desktop side ──
  async startDesktop(joinNonce) {
    this.linkId = b64url(randomBytes(16));
    const pc = this.newPc();
    this.bindChannel(pc.createDataChannel('input', { ordered: false, maxRetransmits: 0 }));
    this.bindChannel(pc.createDataChannel('status', { ordered: false, maxRetransmits: 0 }));
    this.bindChannel(pc.createDataChannel('control', { ordered: true }));
    this.eph = await generateEcdh();
    await pc.setLocalDescription(await pc.createOffer());
    await gather(pc);
    if (this.closed) return;
    const offer = await signLinkOffer(this.identity, {
      pairingId: this.pairingId, epoch: EPOCH, linkId: this.linkId, sdp: pc.localDescription.sdp, eph: b64url(this.eph.pub), peerNonce: joinNonce,
    });
    this.offer = offer;
    this.offerHash = (await checkLinkOffer(b64url(this.identity.pub), offer, joinNonce)).offerHash;
    this.sock.send({ t: 'signal', body: { kind: 'offer', offer } });
  }

  async onAnswer(answer) {
    if (this.closed || this.answered || !this.offerHash) return false;
    if (!(await checkLinkAnswer(this.peerPub, this.offerHash, answer, this.linkId))) { this.emit('refused', 'bad-answer'); return false; }
    this.answered = true;
    await this.keys(this.eph, answer.eph, this.offerHash);
    this.armOpenTimer();
    if (this.path === 'connecting') { try { await this.pc.setRemoteDescription({ type: 'answer', sdp: answer.sdp }); } catch { this.useRelay('sdp'); } }
    return true;
  }

  // ── Phone side ──
  async acceptOffer(offer, myJoinNonce) {
    const ok = await checkLinkOffer(this.peerPub, offer, myJoinNonce);
    if (!ok || offer.pairingId !== this.pairingId) { this.emit('refused', 'bad-offer'); return false; }
    this.linkId = offer.linkId;
    const pc = this.newPc();
    pc.ondatachannel = ev => this.bindChannel(ev.channel);
    this.eph = await generateEcdh();
    await this.keys(this.eph, offer.eph, ok.offerHash);
    try {
      await pc.setRemoteDescription({ type: 'offer', sdp: offer.sdp });
      await pc.setLocalDescription(await pc.createAnswer());
      await gather(pc);
    } catch { /* no direct path: relay fallback below */ }
    if (this.closed) return false;
    const sdp = (pc.localDescription && pc.localDescription.sdp) || '';
    const answer = await signLinkAnswer(this.identity, ok.offerHash, { linkId: this.linkId, sdp, eph: b64url(this.eph.pub) });
    this.sock.send({ t: 'signal', body: { kind: 'answer', answer } });
    this.armOpenTimer();
    return true;
  }

  // ── Data ──
  async onFrame(bytes) {
    if (this.closed || !this.rx) return;
    const f = await this.rx.open(bytes);
    if (!f || this.closed) { this.stats.framesRejected++; return; }
    if (this.path === 'connecting') this.useRelay('peer-relay');
    this.lastHeard = now();
    if (f.type === F_INPUT) { this.stats.inRecv++; this.emit('input', f.payload); }
    else if (f.type === F_STATUS) this.emit('status', f.payload);
    else if (f.type === F_CONTROL) { try { this.onControl(JSON.parse(dec.decode(f.payload))); } catch { /* junk */ } }
  }

  onControl(m) {
    if (!m || typeof m.t !== 'string' || m.t === 'hb') return;
    if (m.t === 'bye') { this.close('peer-bye'); return; }
    if (m.t === 'hello' && (m.v !== PROTOCOL || m.linkId !== this.linkId)) { this.close('version'); return; }
    // Round-trip measurement: answered at once on the same path; never reaches the game.
    if (m.t === 'ping') { if (Number.isFinite(m.ts)) this.sendControl({ t: 'pong', n: m.n | 0, ts: m.ts, f: this.pongExtra ? this.pongExtra() : null }); return; }
    if (m.t === 'pong') { const ms = performance.now() - m.ts; if (ms >= 0 && ms < 60000) this.emit('rtt', { ms, path: this.path, f: Number.isFinite(m.f) ? m.f : null }); return; }
    this.emit('control', m);
  }

  /** Nothing heard from the peer for longer than the down timeout (e.g. the page was suspended). */
  stale() { return this.closed || now() - this.lastHeard > DOWN_MS; }

  /** Sends one round-trip probe on the current path (answered by the peer's link). */
  ping() { if (!this.closed && (this.path === 'direct' || this.path === 'relay')) this.sendControl({ t: 'ping', n: ++this.pings, ts: performance.now() }); }

  /** The selected ICE route: host (same network), srflx/prflx (through NAT), relay (TURN). */
  async route() {
    if (this.path !== 'direct' || !this.pc) return this.path;
    try {
      const st = await this.pc.getStats(); let pair = null; const by = new Map();
      st.forEach(r => { by.set(r.id, r); if (r.type === 'transport' && r.selectedCandidatePairId) pair = r.selectedCandidatePairId; });
      if (!pair) st.forEach(r => { if (r.type === 'candidate-pair' && r.nominated && r.state === 'succeeded') pair = r.id; });
      const cp = by.get(pair); if (!cp) return 'direct';
      const l = by.get(cp.localCandidateId), r = by.get(cp.remoteCandidateId);
      return `direct (${l ? l.candidateType : '?'} → ${r ? r.candidateType : '?'}, ${l ? l.protocol : '?'})`;
    } catch { return 'direct'; }
  }

  async sendFrame(type, payload) {
    if (this.closed || !this.tx) return false;
    const f = await this.tx.seal(type, payload);
    return !this.closed && this.sock.sendBinary(f);
  }

  sendInput(packet) {
    if (this.closed) return false;
    this.stats.inSent++;
    if (this.path === 'direct') { const c = this.channels.input; if (c && c.readyState === 'open') { c.send(packet); return true; } return false; }
    if (this.path === 'relay') { this.sendFrame(F_INPUT, packet); return true; }
    return false;
  }

  sendStatus(bytes) {
    if (this.path === 'direct') { const c = this.channels.status; if (c && c.readyState === 'open') c.send(bytes); }
    else if (this.path === 'relay') this.sendFrame(F_STATUS, bytes);
  }

  sendControl(obj) {
    if (this.closed) return;
    const s = JSON.stringify(obj);
    if (this.path === 'direct') { const c = this.channels.control; if (c && c.readyState === 'open') c.send(s); }
    else if (this.path === 'relay') this.sendFrame(F_CONTROL, enc.encode(s));
  }

  close(why = 'closed') {
    if (this.closed) return;
    const was = this.path;
    if (why === 'bye' || why === 'local' || why === 'hidden') this.sendControl({ t: 'bye' });
    this.closed = true; this.path = 'closed';
    clearInterval(this.hb); clearTimeout(this.openTimer);
    try { this.pc && this.pc.close(); } catch { /* closed */ }
    this.tx = this.rx = null; this.eph = null; this.channels = {};
    if (this.onEvent) this.onEvent('down', { why, was }, this);
  }
}

/**
 * One pairing's relay presence. Emits: state(s), link(link), down(link, why), revoked, refused(code).
 * role: 'desktop' | 'phone'.
 */
export class PairSession {
  constructor({ role, identity, pairing, onEvent }) {
    Object.assign(this, { role, identity, pairing, onEvent });
    this.pairingId = pairing.pairingId;
    this.peerPub = role === 'desktop' ? pairing.phone.pub : pairing.desktop.pub;
    this.state = 'idle';
    this.link = null;
    this.sock = null;
    this.attempt = 0;
    this.stopped = false;
    this.iceServers = [];
    this.directFailed = false;   // the last link could not open directly: try direct only briefly next time
  }

  emit(type, data) { if (this.onEvent) this.onEvent(type, data, this); }
  setState(s) { if (this.state !== s) { this.state = s; this.emit('state', s); } }

  start() { this.stopped = false; this.connect(); return this; }

  /** One connection attempt at a time (kick, rejoin and backoff can all ask for one). */
  async connect() {
    if (this.stopped || this.connecting) return;
    this.connecting = true;
    try { await this.connectOnce(); } finally { this.connecting = false; }
  }

  async connectOnce() {
    clearTimeout(this.retry);
    this.setState(this.attempt ? 'reconnecting' : 'connecting');
    this.joinNonce = b64url(randomBytes(16));
    let sock;
    try {
      sock = await RelaySocket.open(`/v1/pair/${this.pairingId}`, {
        identity: this.identity, scope: `pair:${this.pairingId}`, extra: this.role === 'phone' ? { joinNonce: this.joinNonce } : {},
      });
    } catch (e) {
      if (e.code === 'revoked' || e.code === 'unknown-pairing' || e.code === 'not-member') { this.revoked(e.code); return; }
      if (e.code === 'version') this.emit('refused', 'version');
      return this.backoff();
    }
    if (this.stopped) { sock.close(); return; }
    this.sock = sock;
    this.attempt = 0;
    sock.on('peer', m => this.onPeer(m));
    sock.on('signal', m => this.onSignal(m.body));
    sock.on('revoked', m => this.revoked(m.why));
    sock.on('ice', m => { this.iceServers = Array.isArray(m.iceServers) ? m.iceServers : []; });
    sock.onBinary = b => { if (this.link) this.link.onFrame(b); };
    sock.onClose = () => {
      if (this.sock !== sock) return;
      this.sock = null;
      // Signalling is gone. A direct link may continue; a relay link cannot.
      if (this.link && this.link.path !== 'direct') this.endLink('relay-lost');
      if (!this.stopped && sock.lastError !== 'revoked') this.backoff();
    };
    sock.send({ t: 'ice' });
    this.setState(sock.ready.peer ? 'linking' : 'waiting');
  }

  backoff() {
    if (this.stopped) return;
    const ms = BACKOFF[Math.min(this.attempt, BACKOFF.length - 1)];
    this.attempt++;
    this.setState('reconnecting');
    this.retry = setTimeout(() => this.connect(), ms);
  }

  /**
   * Reconnect now (RECONNECT button, page visible again, back online). On the phone, a relay
   * socket that outlived a suspended page can be silently dead, and with no live link nobody
   * starts a new one, so the socket is replaced: the relay then announces the phone again and
   * the computer offers a fresh link.
   */
  kick() {
    if (this.stopped) return;
    if (!this.sock) { this.attempt = Math.max(1, this.attempt); clearTimeout(this.retry); this.connect(); return; }
    if (this.role === 'phone' && (!this.link || this.link.stale())) this.rejoin('kick');
  }

  /** Phone: drop the relay socket (and any link) and join again at once. */
  rejoin(why) {
    if (this.stopped) return;
    clearTimeout(this.relink);
    const s = this.sock; this.sock = null;
    this.endLink(why);
    if (s) s.close();
    this.attempt = 0;
    this.connect();
  }

  onPeer(m) {
    if (m.present === false) { if (this.link && this.link.path !== 'direct') this.endLink('peer-gone'); if (!this.link) this.setState('waiting'); return; }
    // Every announcement means a new phone connection: start a new link (desktop) or wait for its offer (phone).
    this.endLink('replaced');
    this.setState('linking');
    if (this.role === 'desktop' && typeof m.joinNonce === 'string') {
      const l = this.newLink();
      l.startDesktop(m.joinNonce).catch(() => l.close('setup-failed'));
    }
  }

  async onSignal(body) {
    if (!body || typeof body !== 'object') return;
    if (this.role === 'phone' && body.kind === 'offer') {
      // An offer is accepted once: a replayed one (same linkId) is ignored.
      this.seen = this.seen || new Set();
      if (!body.offer || this.seen.has(body.offer.linkId)) return;
      this.seen.add(body.offer.linkId);
      this.endLink('replaced');
      const l = this.newLink();
      const ok = await l.acceptOffer(body.offer, this.joinNonce).catch(() => false);
      if (!ok) l.close('bad-offer');
    } else if (this.role === 'desktop' && body.kind === 'answer' && this.link) {
      await this.link.onAnswer(body.answer).catch(() => false);
    }
  }

  newLink() {
    const l = new Link({
      role: this.role, identity: this.identity, peerPub: this.peerPub, pairingId: this.pairingId, sock: this.sock, iceServers: this.iceServers,
      openMs: this.directFailed ? OPEN_RETRY_MS : OPEN_MS,
      onEvent: (type, data, link) => {
        if (link !== this.link) return;
        if (type === 'up') { if (data === 'direct') this.directFailed = false; this.setState('connected'); this.emit('link', link); }
        else if (type === 'path') this.emit('path', data);
        else if (type === 'down') {
          this.link = null; this.emit('down', { link, ...data });
          if (!this.stopped) this.setState(this.sock ? 'waiting' : 'reconnecting');
          // A timed-out link with the relay socket still open: the computer only offers a new
          // link when the phone (re)joins, so rejoin unless a new offer arrives first.
          if (this.role === 'phone' && data.why === 'timeout' && !this.stopped) {
            clearTimeout(this.relink);
            this.relink = setTimeout(() => { if (!this.link && !this.stopped) this.rejoin('relink'); }, RELINK_MS);
          }
        } else {
          if (type === 'log' && /^fallback:(timeout|ice-failed|peer-relay)$/.test(data)) this.directFailed = true;
          this.emit(type, data);
        }
      },
    });
    this.link = l;
    return l;
  }

  endLink(why) { if (this.link) this.link.close(why); }

  revoked(why) {
    this.stopped = true;
    clearTimeout(this.retry); clearTimeout(this.relink);
    this.endLink('revoked');
    if (this.sock) this.sock.close();
    this.sock = null;
    this.setState('revoked');
    this.emit('revoked', why);
  }

  /** Revoke at the relay (unpair). Local state is the caller's job and happens first. */
  revoke() {
    this.endLink('local');
    if (this.sock) this.sock.send({ t: 'revoke' });
    this.stop();
  }

  stop() {
    this.stopped = true;
    clearTimeout(this.retry); clearTimeout(this.relink);
    this.endLink('local');
    const s = this.sock; this.sock = null;
    if (s) setTimeout(() => s.close(), 50);
    this.setState('idle');
  }
}
