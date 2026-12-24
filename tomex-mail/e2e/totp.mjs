import { createHmac } from 'node:crypto';

/** What an authenticator app does. Tomex accepts each code once, so this never gives the same person one twice. */
const used = new Map();
export function totp(secret, user = secret) {
  const bits = [...secret.replace(/\s/g, '')].map((c) => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(c).toString(2).padStart(5, '0')).join('');
  const key = Buffer.from(bits.match(/.{8}/g).map((b) => parseInt(b, 2)));
  // Tomex allows for a clock 30 seconds fast or slow, which leaves room for three sign-ins in a row.
  const step = Math.max(Math.floor(Date.now() / 30_000) - 1, (used.get(user) ?? 0) + 1);
  used.set(user, step);
  const counter = Buffer.alloc(8); counter.writeBigUInt64BE(BigInt(step));
  const mac = createHmac('sha1', key).update(counter).digest(), at = mac[19] & 15;
  return String((mac.readUInt32BE(at) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}
