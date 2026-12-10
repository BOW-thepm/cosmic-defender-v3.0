// Remote controller source (phone controller, Phase 2).
//
// Transport-agnostic: whatever delivers packets (WebSocket relay, WebRTC data
// channel) calls `receive(packet)`. Out-of-order or duplicate packets are
// dropped by sequence number, and if the link goes quiet for `staleMs` the
// controls return to neutral so the ship never keeps flying or firing on its own.
import { decodeInput, isNewer, BTN, BTN_MASK } from '../remoteProtocol.js';

export class RemoteSource {
  constructor({ staleMs = 500, name = 'remote' } = {}) {
    this.name = name;
    this.staleMs = staleMs;
    this.reset();
  }

  reset() {
    this.lastSeq = null;
    this.lastAt = -Infinity;
    this.state = { x: 0, y: 0, buttons: 0 };
    this.prevButtons = 0;
  }

  /** Accepts an encoded packet (ArrayBuffer / typed array) or a decoded object. Returns true if applied. */
  receive(packet, nowMs = (typeof performance !== 'undefined' ? performance.now() : Date.now())) {
    const p = packet && typeof packet.seq === 'number' && 'buttons' in packet ? packet : decodeInput(packet);
    if (!p || !isNewer(p.seq, this.lastSeq)) return false;
    this.lastSeq = p.seq;
    this.lastAt = nowMs;
    this.state.x = Math.max(-1, Math.min(1, +p.x || 0));
    this.state.y = Math.max(-1, Math.min(1, +p.y || 0));
    this.state.buttons = p.buttons & BTN_MASK;
    return true;
  }

  get connected() { return this.lastSeq !== null; }

  contribute(p, nowMs) {
    const live = nowMs - this.lastAt <= this.staleMs;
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
