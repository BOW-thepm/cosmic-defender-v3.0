import { createCipheriv, createDecipheriv, createHash, createHmac, hkdfSync, randomBytes, randomInt, scrypt, timingSafeEqual } from 'node:crypto';
import { config } from '../config.ts';

/** One of the settings OWASP lists for scrypt. Each hash carries its own, so older ones still work and are renewed at the next sign-in. */
const N = 2 ** 15, R = 8, P = 3, LEN = 32;

function derive(password: string, salt: Buffer, n: number, r: number, p: number): Promise<Buffer> {
  return new Promise((ok, fail) =>
    scrypt(password.normalize('NFKC'), salt, LEN, { N: n, r, p, maxmem: 256 * n * r }, (e, k) => (e ? fail(e) : ok(k))),
  );
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await derive(password, salt, N, R, P);
  return ['scrypt', N, R, P, salt.toString('base64'), key.toString('base64')].join('$');
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [, n, r, p, salt, key] = stored.split('$');
  const actual = await derive(password, Buffer.from(salt!, 'base64'), Number(n), Number(r), Number(p));
  return timingSafeEqual(actual, Buffer.from(key!, 'base64'));
}

export const outdatedHash = (stored: string) => !stored.startsWith(`scrypt$${N}$${R}$${P}$`);

/** Verified against when an account doesn't exist, so timing doesn't reveal which addresses are real. */
export const decoyHash = hashPassword(randomBytes(16).toString('hex'));

export const newToken = () => randomBytes(32).toString('base64url');
/** Tokens and recovery keys are high-entropy, so a fast hash is enough at rest. */
export const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

const ALPHABET = '23456789ABCDEFGHJKMNPQRSTVWXYZ';
export function newReadableKey(groups: number): string {
  return Array.from({ length: groups }, () =>
    Array.from({ length: 5 }, () => ALPHABET[randomInt(ALPHABET.length)]).join(''),
  ).join('-');
}
export const normalizeKey = (key: string) => key.toUpperCase().replace(/[^A-Z0-9]/g, '');

let cached: Buffer | undefined;
const boxKey = () => {
  if (!config.secret) throw new Error('This process has no APP_SECRET, so it cannot read encrypted fields.');
  return (cached ??= Buffer.from(hkdfSync('sha256', config.secret, '', 'tomex/field-encryption', 32)));
};

/** Proves a record was written by a process holding INTERNAL_SECRET. */
export const signInternal = (text: string) => createHmac('sha256', config.internalSecret).update(text).digest('hex');
export function verifyInternal(text: string, signature: unknown): boolean {
  const expected = Buffer.from(signInternal(text)), given = Buffer.from(String(signature ?? ''));
  return expected.length === given.length && timingSafeEqual(expected, given);
}

/** "belongsTo" ties the result to one record: moved to another, it no longer opens. */
export function encryptField(plain: string, belongsTo = ''): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', boxKey(), iv);
  if (belongsTo) cipher.setAAD(Buffer.from(belongsTo));
  const body = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64');
}
export function decryptField(boxed: string, belongsTo = ''): string {
  const raw = Buffer.from(boxed, 'base64');
  const decipher = createDecipheriv('aes-256-gcm', boxKey(), raw.subarray(0, 12));
  if (belongsTo) decipher.setAAD(Buffer.from(belongsTo));
  decipher.setAuthTag(raw.subarray(12, 28));
  return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8');
}

// --- TOTP (RFC 6238: SHA-1, 6 digits, 30 seconds) ---
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export function newTotpSecret(): string {
  return Array.from(randomBytes(32), (b) => B32[b & 31]).join('');
}
function fromBase32(text: string): Buffer {
  let bits = 0, value = 0;
  const out: number[] = [];
  for (const ch of text) {
    value = ((value << 5) | B32.indexOf(ch)) & 0xffff;
    bits += 5;
    if (bits >= 8) out.push((value >> (bits -= 8)) & 0xff);
  }
  return Buffer.from(out);
}
export function totpAt(secret: string, step: number): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const mac = createHmac('sha1', fromBase32(secret)).update(counter).digest();
  const offset = mac[19]! & 15;
  return String((mac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}
export const totpStep = (now = Date.now()) => Math.floor(now / 30_000);
/** Returns the matching time step, or null. Callers must store it and refuse any step at or below it. */
export function matchTotp(secret: string, code: string, after: number): number | null {
  const step = totpStep();
  for (const s of [step, step - 1, step + 1]) {
    if (s > after && timingSafeEqual(Buffer.from(totpAt(secret, s)), Buffer.from(code.padEnd(6).slice(0, 6)))) return s;
  }
  return null;
}
/** Compares without saying through its timing how much was right. */
export const sameSecret = (given: string, expected: string) => timingSafeEqual(createHash('sha256').update(given).digest(), createHash('sha256').update(expected).digest());
