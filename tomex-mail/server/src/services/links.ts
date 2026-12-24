/** Mail that carries a secret link. The link is made at the moment of sending, so none is ever stored in the queue. */
import { config } from '../config.ts';
import type { Queryable } from '../db/index.ts';
import { addressOf } from '../lib/address.ts';
import { hashToken, newToken } from '../lib/crypto.ts';

export type LinkMail = 'password_reset' | 'verify_recovery';

export async function issueToken(q: Queryable, userId: string, kind: string, minutes: number, data: object = {}) {
  const token = newToken();
  await q.query('delete from tokens where user_id = $1 and kind = $2', [userId, kind]);
  await q.query('insert into tokens (token_hash, user_id, kind, data, expires_at) values ($1,$2,$3,$4::jsonb, now() + make_interval(mins => $5))',
    [hashToken(token), userId, kind, JSON.stringify(data), minutes]);
  return token;
}

/** Rechecks that this address should still get this link. Null means it no longer should. */
export async function writeLinkMail(q: Queryable, userId: string, to: string, kind: LinkMail): Promise<{ subject: string; lines: string[] } | null> {
  const [user] = await q.query('select username, status, recovery_email, recovery_email_verified_at from users where id = $1', [userId]);
  if (!user || user.status === 'suspended' || user.recovery_email !== to) return null;
  if (kind === 'password_reset') {
    if (!user.recovery_email_verified_at) return null;
    const token = await issueToken(q, userId, kind, 30);
    return { subject: 'Reset your Tomex password', lines: [
      `Someone asked to reset the password for ${addressOf(user.username)}. This link works once and expires in 30 minutes:`,
      `${config.origin}/recover?token=${token}`, "If this wasn't you, ignore this message. Your password hasn't changed.",
    ] };
  }
  if (user.recovery_email_verified_at) return null;
  const token = await issueToken(q, userId, kind, 60 * 24 * 3, { email: to });
  return { subject: 'Confirm your recovery email', lines: [
    'This address was added as the recovery email for a Tomex account. Confirm it to use it for password resets:',
    `${config.origin}/verify?token=${token}`, "If this wasn't you, ignore this message.",
  ] };
}
