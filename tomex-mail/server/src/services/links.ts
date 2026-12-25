/** Mail that carries a secret link. The link is made at the moment of sending, so none is ever stored in the queue. */
import { config } from '../config.ts';
import type { Queryable } from '../db/index.ts';
import { addressOf } from '../lib/address.ts';
import { hashToken, newToken } from '../lib/crypto.ts';

export type LinkMail = 'password_reset' | 'verify_recovery' | 'recovery_changed' | 'two_step_start' | 'two_step_cancel';
/** Carries no link. It warns an address that has just stopped being the recovery email, so it still goes out after the change. */
export const NOTICES: LinkMail[] = ['recovery_changed'];

/** The secret goes after "#", which browsers never send to a server. So it can't reach the logs of Tomex, Vercel or anyone in between. */
export const linkTo = (page: 'recover' | 'verify' | 'two-step-off' | 'two-step-keep', token: string) => `${config.origin}/${page}#token=${token}`;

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
  if (!user) return null;
  const address = addressOf(user.username);
  if (kind === 'recovery_changed') {
    return { subject: `The recovery email for ${address} was changed`, lines: [
      `This inbox no longer gets password reset links for ${address}.`,
      'If you didn’t change it, someone may be trying to take over the account. Sign in, change the password and check the recovery email. If you can’t sign in, use your recovery key.',
    ] };
  }
  if (!['active', 'closing'].includes(user.status) || user.recovery_email !== to) return null;
  if (kind === 'verify_recovery') {
    if (user.recovery_email_verified_at) return null;
    const token = await issueToken(q, userId, kind, 60 * 24 * 3, { email: to });
    return { subject: 'Confirm your recovery email', lines: [
      'This address was added as the recovery email for a Tomex account. Confirm it to use it for password resets:',
      linkTo('verify', token), "If this wasn't you, ignore this message.",
    ] };
  }
  if (!user.recovery_email_verified_at) return null;
  if (kind === 'password_reset') {
    const token = await issueToken(q, userId, kind, 30);
    return { subject: 'Reset your Tomex password', lines: [
      `Someone asked to reset the password for ${address}. This link works once and expires in 30 minutes:`,
      linkTo('recover', token), "If this wasn't you, ignore this message. Your password hasn't changed.",
    ] };
  }
  if (kind === 'two_step_start') {
    const token = await issueToken(q, userId, kind, 60);
    return { subject: 'Turn off two-step sign-in?', lines: [
      `Someone who knows the password and recovery key for ${address} says they lost their phone and backup codes. This link starts a 3-day wait, after which the password alone will be enough. It works once and expires in an hour:`,
      linkTo('two-step-off', token), 'If this wasn’t you, don’t open the link. Sign in and change your password and recovery key, because someone else has both.',
    ] };
  }
  const [asked] = await q.query('select ready_at from recovery_requests where user_id = $1 and ready_at > now()', [userId]);
  if (!asked) return null;
  const token = await issueToken(q, userId, kind, 60 * 24 * 4);
  return { subject: `Two-step sign-in for ${address} will be turned off`, lines: [
    `It happens after ${asked.ready_at.toUTCString().replace(/:\d\d GMT/, ' UTC')}. If you asked for this, there is nothing to do until then.`,
    'If you didn’t, stop it now with this link, then change your password and recovery key:', linkTo('two-step-keep', token),
  ] };
}
