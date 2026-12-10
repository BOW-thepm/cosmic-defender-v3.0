// Remote controller source (the paired phone, Phase 2.1).
//
// Transport-agnostic: the link (WebRTC data channel, or the authenticated relay
// fallback) calls `receive(packet)` for packets that arrived on the *current* link only.
// Rules (docs/PHASE2_1_PLAN.md §6):
//  - a packet is applied only if its seq is greater than the last applied one on this link;
//  - `beginLink()` starts a new link: the sequence restarts and the buttons are ignored
//    until the phone has sent one packet with no buttons held, so a reconnect can never
//    resume a held FIRE (or repeat EMP/BOLT/pause);
//  - if no packet arrives for `staleMs`, the controls return to neutral, so the ship
//    never keeps flying or firing on its own;
//  - `endLink()` (disconnect, unpair, lease lost) releases everything at once.
import { decodeInput, isNewer, BTN, BTN_MASK } from '../remoteProtocol.js';

const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

export class RemoteSource {
  constructor({ staleMs = 500, name = 'remote' } = {}) {
    this.name = name;
    this.staleMs = staleMs;
    this.active = false;
    this.stats = { applied: 0, dropped: 0 };
    this.reset();
  }

  reset() {
    this.lastSeq = 0;
    this.lastAt = -Infinity;
    this.state = { x: 0, y: 0, buttons: 0 };
    this.prevButtons = 0;
    this.awaitNeutral = true;
  }

  /** A new link to the controlling phone is up: restart the sequence, wait for released buttons. */
  beginLink() { this.reset(); this.active = true; }

  /** The link ended (or the phone lost control): neutral at once, ignore everything until the next link. */
  endLink() { this.release(); this.reset(); this.active = false; }

  /** Accepts an encoded packet (ArrayBuffer / typed array). Returns true if applied. */
  receive(packet, nowMs = now()) {
    const p = decodeInput(packet);
    if (!this.active || !p || !isNewer(p.seq, this.lastSeq)) { this.stats.dropped++; return false; }
    this.lastSeq = p.seq;
    this.lastAt = nowMs;
    if (this.awaitNeutral && p.buttons === 0) this.awaitNeutral = false;
    this.state.x = Math.max(-1, Math.min(1, p.x));
    this.state.y = Math.max(-1, Math.min(1, p.y));
    this.state.buttons = this.awaitNeutral ? 0 : p.buttons & BTN_MASK;
    this.stats.applied++;
    return true;
  }

  get connected() { return this.active && this.lastSeq > 0; }

  /** Milliseconds since the last applied packet (Infinity if none on this link). */
  quietFor(nowMs = now()) { return nowMs - this.lastAt; }

  contribute(p, nowMs) {
    const live = this.active && nowMs - this.lastAt <= this.staleMs;
    const b = live ? this.state.buttons : 0;
    if (live) { p.moveX += this.state.x; p.moveY += this.state.y; }
    const fire = (b & BTN.FIRE) !== 0;
    if (fire) p.fireHeld = true;
    if (fire && !(this.prevButtons & BTN.FIRE)) this.manager.tap(this.slot);
    if ((b & BTN.PAUSE) && !(this.prevButtons & BTN.PAUSE)) this.manager.emit('pause', this.slot);
    if ((b & BTN.ABILITY) && !(this.prevButtons & BTN.ABILITY)) this.manager.press(this.slot, 'special');
    if ((b & BTN.SECONDARY) && !(this.prevButtons & BTN.SECONDARY)) this.manager.press(this.slot, 'secondary');
    this.prevButtons = b;
  }

  release() { this.state.buttons = 0; this.state.x = 0; this.state.y = 0; this.prevButtons = 0; }
}
