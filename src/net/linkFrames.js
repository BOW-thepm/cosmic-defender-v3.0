// Relay-fallback frames (docs/PHASE2_1_PLAN.md §6.4). When the encrypted peer-to-peer
// DataChannels cannot open, input and status travel through the relay as WebSocket
// binary frames. The relay forwards them without being able to forge or replay them:
//
//   [type u8][counter u32 LE][payload ...][tag 16 bytes]
//   tag = HMAC-SHA-256(direction key, linkId(16) ‖ type ‖ counter ‖ payload)[0..16]
//
// Direction keys come from linkKeys() and are fresh for every link, so a frame from an
// earlier link (or the other direction) never verifies. The counter is strictly
// increasing per link and direction; anything not newer than the last accepted frame
// is dropped, so captured frames cannot be replayed.
import { hmac, hmacKey, hmacCheck } from './crypto.js';

export const F_INPUT = 0x31;    // payload: one 8-byte input packet (remoteProtocol)
export const F_STATUS = 0x32;   // payload: status bytes (desktop → phone)
export const F_CONTROL = 0x33;  // payload: UTF-8 JSON control message
export const TAG_LEN = 16;
export const HEAD_LEN = 5;
export const MAX_FRAME = 256;
export const COUNTER_LIMIT = 0x80000000;
const TYPES = new Set([F_INPUT, F_STATUS, F_CONTROL]);

function macInput(linkId, type, counter, payload) {
  const m = new Uint8Array(16 + HEAD_LEN + payload.length);
  m.set(linkId, 0);
  m[16] = type;
  new DataView(m.buffer).setUint32(17, counter, true);
  m.set(payload, 16 + HEAD_LEN);
  return m;
}

/** One direction of a link: seals outgoing frames or opens incoming ones, in order. */
export class FrameChannel {
  /** @param {Uint8Array} linkId 16 bytes @param {Uint8Array} key 32-byte direction key */
  constructor(linkId, key) {
    if (!(linkId instanceof Uint8Array) || linkId.length !== 16) throw new TypeError('linkId');
    this.linkId = linkId;
    this.keyP = hmacKey(key);
    this.sent = 0;
    this.last = 0;
    this.queue = Promise.resolve();
    this.stats = { sealed: 0, opened: 0, rejected: 0 };
  }

  async seal(type, payload) {
    if (!TYPES.has(type)) throw new RangeError('type');
    const p = payload instanceof Uint8Array ? payload : new Uint8Array(payload);
    if (HEAD_LEN + p.length + TAG_LEN > MAX_FRAME) throw new RangeError('frame too large');
    const counter = ++this.sent;
    if (counter >= COUNTER_LIMIT) throw new RangeError('link exhausted');
    const tag = (await hmac(await this.keyP, macInput(this.linkId, type, counter, p))).slice(0, TAG_LEN);
    const out = new Uint8Array(HEAD_LEN + p.length + TAG_LEN);
    out[0] = type;
    new DataView(out.buffer).setUint32(1, counter, true);
    out.set(p, HEAD_LEN);
    out.set(tag, HEAD_LEN + p.length);
    this.stats.sealed++;
    return out;
  }

  /**
   * Verify one frame. Verification is chained so frames are judged in arrival order.
   * Resolves to { type, counter, payload } or null (bad tag, replay, junk).
   */
  open(data) {
    const run = this.queue.then(() => this._open(data));
    this.queue = run.catch(() => null);
    return run;
  }

  async _open(data) {
    const b = data instanceof Uint8Array ? data : data instanceof ArrayBuffer ? new Uint8Array(data) : null;
    if (!b || b.length < HEAD_LEN + TAG_LEN || b.length > MAX_FRAME || !TYPES.has(b[0])) return this._reject();
    const counter = new DataView(b.buffer, b.byteOffset, b.byteLength).getUint32(1, true);
    if (counter <= this.last || counter >= COUNTER_LIMIT) return this._reject();
    const payload = b.slice(HEAD_LEN, b.length - TAG_LEN), tag = b.slice(b.length - TAG_LEN);
    if (!(await hmacCheck(await this.keyP, macInput(this.linkId, b[0], counter, payload), tag))) return this._reject();
    if (counter <= this.last) return this._reject();
    this.last = counter;
    this.stats.opened++;
    return { type: b[0], counter, payload };
  }

  _reject() { this.stats.rejected++; return null; }
}

/** Status payload (desktop → phone): 4 bytes. */
export const STATUS_SIZE = 4;
export const ST = { PLAYING: 1, PAUSED: 2, MENU: 3, OVER: 4 };
export function encodeStatus({ state = ST.MENU, hp = 0, energy = 0, wave = 0 }) {
  const c = v => Math.max(0, Math.min(255, Math.round(v) || 0));
  return Uint8Array.of(c(state), c(hp), c(energy), c(wave));
}
export function decodeStatus(b) {
  if (!(b instanceof Uint8Array) || b.length !== STATUS_SIZE || b[0] < 1 || b[0] > 4) return null;
  return { state: b[0], hp: b[1], energy: b[2], wave: b[3] };
}
