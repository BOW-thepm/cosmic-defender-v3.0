/**
 * A small sum a new account's browser solves in the background. Nobody sees a puzzle, and one person never notices it,
 * but a program opening thousands of accounts pays for every one. The challenge is signed, expires, and works once.
 */
import { createHash } from 'node:crypto';
import type { Queryable } from '../db/index.ts';
import { config } from '../config.ts';
import { newToken, signInternal, verifyInternal } from './crypto.ts';
import { AppError } from './errors.ts';
import { limit } from './ratelimit.ts';

const LIFETIME = 30 * 60; // seconds. Someone may take their time over the form.
const seal = (salt: string, bits: number, expires: number) => `signup\n${salt}\n${bits}\n${expires}`;

async function recent(q: Queryable, key: string): Promise<number> {
  const [row] = await q.query('select count from rate_limits where key = $1 and resets_at > now()', [key]);
  return row?.count ?? 0;
}

/** Harder on a connection that has just opened many accounts, or while sign-ups everywhere are far above normal. */
export async function newChallenge(q: Queryable, ip: string) {
  const [here, everywhere] = [await recent(q, `register:${ip}`), await recent(q, 'register-all')];
  const bits = Math.min(config.signupWork + Math.min(4, Math.floor(here / 4)) + (everywhere > 500 ? 2 : 0), 22);
  const salt = newToken(), expires = Math.floor(Date.now() / 1000) + LIFETIME;
  return { salt, bits, expires, signature: signInternal(seal(salt, bits, expires)) };
}

export interface Work { salt: string; bits: number; expires: number; signature: string; answer: number }
const zeros = (hash: Buffer) => { let n = 0; for (const b of hash) { if (b) return n + Math.clz32(b) - 24; n += 8; } return n; };

export async function checkWork(q: Queryable, w: Work) {
  const again = new AppError(400, 'work_expired', 'Tomex couldn’t confirm this sign-up came from a browser. Try again.');
  if (!verifyInternal(seal(w.salt, w.bits, w.expires), w.signature) || w.expires < Date.now() / 1000) throw again;
  if (zeros(createHash('sha256').update(`${w.salt}${w.answer}`).digest()) < w.bits) throw again;
  await limit(q, `work:${w.salt}`, 1, LIFETIME).catch(() => { throw again; });
}
