// Phone-controller input packet, protocol 2 (Phase 2.1). Shared by the game and the
// controller page so both sides agree on one compact binary packet.
//
//   byte 0     type      0x21 (input, protocol 2). Anything else is rejected.
//   byte 1-4   seq       uint32 LE. Starts at 1 on every new link and goes up by 1 per
//                        packet. The receiver applies a packet only if seq > the last
//                        applied seq on that link. It never wraps: the sender asks for a
//                        new link before 2^31 (414 days at 60 packets a second).
//   byte 5     stickX    int8 -127..127 (-128 is rejected)
//   byte 6     stickY    int8 -127..127, up is positive (-128 is rejected)
//   byte 7     buttons   bit0 fire · bit1 EMP (special) · bit2 pause · bit3 bolt (secondary);
//                        bits 4-7 must be 0
//
// The packet carries no epoch and no key: it is only ever accepted on the current link
// (see src/net/linkFrames.js and docs/PHASE2_1_PLAN.md §6), which is bound to the
// authority epoch and to fresh keys when it is set up. A packet from an earlier link can
// therefore never be applied, whatever its sequence number.
export const PACKET_SIZE = 8;
export const TYPE_INPUT = 0x21;
export const BTN = { FIRE: 1, ABILITY: 2, PAUSE: 4, SECONDARY: 8 };
export const BTN_MASK = 0x0f;
export const SEQ_LIMIT = 0x80000000; // a link must be replaced before its seq reaches this

const toI8 = v => Math.max(-127, Math.min(127, Math.round((Number.isFinite(v) ? v : 0) * 127)));

export function encodeInput({ seq = 1, x = 0, y = 0, buttons = 0 }) {
  if (!Number.isInteger(seq) || seq < 1 || seq >= SEQ_LIMIT) throw new RangeError('seq out of range: ' + seq);
  const buf = new ArrayBuffer(PACKET_SIZE), v = new DataView(buf);
  v.setUint8(0, TYPE_INPUT);
  v.setUint32(1, seq, true);
  v.setInt8(5, toI8(x));
  v.setInt8(6, toI8(y));
  v.setUint8(7, buttons & BTN_MASK);
  return buf;
}

function asBuffer(data) {
  if (data instanceof ArrayBuffer) return data;
  if (data && data.buffer instanceof ArrayBuffer) return data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength);
  return null;
}

/** Returns null for anything that is not a well-formed protocol-2 input packet. */
export function decodeInput(data) {
  const buf = asBuffer(data);
  if (!buf || buf.byteLength !== PACKET_SIZE) return null;
  const v = new DataView(buf);
  if (v.getUint8(0) !== TYPE_INPUT) return null;
  const seq = v.getUint32(1, true), sx = v.getInt8(5), sy = v.getInt8(6), b = v.getUint8(7);
  if (seq < 1 || seq >= SEQ_LIMIT || sx === -128 || sy === -128 || (b & ~BTN_MASK)) return null;
  return { seq, x: sx / 127, y: sy / 127, buttons: b };
}

/** True when `seq` should be applied after `last` (the last applied seq on this link; 0 = none yet). */
export function isNewer(seq, last) {
  return Number.isInteger(seq) && seq > (last || 0) && seq < SEQ_LIMIT;
}
