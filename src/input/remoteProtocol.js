// Wire format for the future phone controller (Phase 2). Shared by the game and
// the controller page so both sides agree on one compact binary packet.
//
//   byte 0     type      1 = input
//   byte 1-2   seq       uint16 LE, wraps; receivers keep only the newest
//   byte 3     stickX    int8  -127..127
//   byte 4     stickY    int8  -127..127 (up is positive)
//   byte 5     buttons   bit0 fire · bit1 ability (special) · bit2 pause · bit3 secondary
//   byte 6-7   reserved  0
export const PACKET_SIZE = 8;
export const TYPE_INPUT = 1;
export const BTN = { FIRE: 1, ABILITY: 2, PAUSE: 4, SECONDARY: 8 };
export const BTN_MASK = 0x0f;

const toI8 = v => Math.max(-127, Math.min(127, Math.round((Number.isFinite(v) ? v : 0) * 127)));

export function encodeInput({ seq = 0, x = 0, y = 0, buttons = 0 }) {
  const buf = new ArrayBuffer(PACKET_SIZE), v = new DataView(buf);
  v.setUint8(0, TYPE_INPUT);
  v.setUint16(1, seq & 0xffff, true);
  v.setInt8(3, toI8(x));
  v.setInt8(4, toI8(y));
  v.setUint8(5, buttons & 0xff);
  return buf;
}

/** Returns null for anything that is not a well-formed input packet. */
export function decodeInput(data) {
  const buf = data instanceof ArrayBuffer ? data : data && data.buffer instanceof ArrayBuffer ? data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) : null;
  if (!buf || buf.byteLength !== PACKET_SIZE) return null;
  const v = new DataView(buf);
  if (v.getUint8(0) !== TYPE_INPUT) return null;
  return {
    seq: v.getUint16(1, true),
    x: Math.max(-1, v.getInt8(3) / 127),
    y: Math.max(-1, v.getInt8(4) / 127),
    buttons: v.getUint8(5) & BTN_MASK,
  };
}

/** True when `seq` is newer than `last` under 16-bit wraparound. */
export function isNewer(seq, last) {
  if (last == null) return true;
  const d = (seq - last) & 0xffff;
  return d !== 0 && d < 0x8000;
}
