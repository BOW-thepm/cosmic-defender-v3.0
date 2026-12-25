/** Mail that carries a secret link. The link is made at the moment of sending, so none is ever stored in the queue. */
import { config } from '../config.ts';
import { setting } from '../context.ts';
import type { Queryable } from '../db/index.ts';
import { addressOf } from '../lib/address.ts';
import { hashToken, newToken } from '../lib/crypto.ts';

export type LinkMail = 'password_reset' | 'verify_recovery' | 'mailbox_setup' | 'access_ended' | 'access_changed' | 'recovery_changed';
/** These carry no link. They warn someone outside the mailbox about a change to it, so they still go out after the change. */
export const NOTICES: LinkMail[] = ['access_ended', 'access_changed', 'recovery_changed'];

/** How long a setup link works. Owners and operators set it in the control panel, and both halves of Tomex read it from there. */
export const setupHours = (q: Queryable) => setting<number>(q, 'setup_link_hours');
/** The secret goes after "#", which browsers never send to a server. So it can't reach the logs of Tomex, Vercel or anyone in between. */
export const linkTo = (page: 'setup' | 'recover' | 'verify', token: string) => `${config.origin}/${page}#token=${token}`;

export async function issueToken(q: Queryable, userId: string, kind: string, minutes: number, data: object = {}) {
  const token = newToken();
  await q.query('delete from tokens where user_id = $1 and kind = $2', [userId, kind]);
  await q.query('insert into tokens (token_hash, user_id, kind, data, expires_at) values ($1,$2,$3,$4::jsonb, now() + make_interval(mins => $5))',
    [hashToken(token), userId, kind, JSON.stringify(data), minutes]);
  return token;
}

/** Rechecks that this address should still get this link. Null means it no longer should. */
export async function writeLinkMail(q: Queryable, userId: string, to: string, kind: LinkMail): Promise<{ subject: string; lines: string[] } | null> {
  const [user] = await q.query('select username, status, recovery_email, recovery_email_verified_at, setup_pending from users where id = $1', [userId]);
  if (user && kind === 'access_ended') {
    return { subject: `${addressOf(user.username)} has a new holder`, lines: [
      `The mailbox ${addressOf(user.username)} has been assigned to someone else, and your access to it has ended.`,
      'You have been signed out everywhere, and your password, recovery key and two-step codes for it no longer work.',
      'If this is a mistake, tell the person who runs Tomex at your company.',
    ] };
  }
  if (user && kind === 'access_changed') {
    return { subject: `Your access to Tomex was changed`, lines: [
      `An administrator changed the role or status of ${addressOf(user.username)}, which is or was an owner of Tomex at your company.`,
      'If you expected this, there is nothing to do.', 'If you didn’t, contact another owner straight away, in person or by phone. They can undo it from the control panel.',
    ] };
  }
  if (user && kind === 'recovery_changed') {
    return { subject: `The recovery email for ${addressOf(user.username)} was changed`, lines: [
      `This address no longer gets password reset links for ${addressOf(user.username)}.`, 'If you didn’t change it, someone may be trying to take over the mailbox. Tell your Tomex administrator straight away.',
    ] };
  }
  if (!user || !['active', 'closing'].includes(user.status) || user.recovery_email !== to) return null;
  if (kind === 'mailbox_setup') {
    if (!user.setup_pending || (user.setup_pending === 'reset' && !user.recovery_email_verified_at)) return null;
    const hours = await setupHours(q);
    const token = await issueToken(q, userId, kind, hours * 60, { via: 'email', email: to });
    return { subject: `Set up ${addressOf(user.username)}`, lines: [
      user.setup_pending === 'reset' ? `An administrator reset access to ${addressOf(user.username)}. Choose a new password with this link:` : `The company mailbox ${addressOf(user.username)} has been assigned to you. Choose your password with this link:`,
      linkTo('setup', token),
      `It works once and expires in ${hours === 1 ? 'an hour' : `${hours} hours`}. Have an authenticator app ready on your phone: Tomex asks for a code as well as your password.`,
      'Nobody at your company can see the password you choose. If you didn’t expect this, ignore it.',
    ] };
  }
  if (kind === 'password_reset') {
    if (!user.recovery_email_verified_at || user.setup_pending) return null;
    const token = await issueToken(q, userId, kind, 30);
    return { subject: 'Reset your Tomex password', lines: [
      `Someone asked to reset the password for ${addressOf(user.username)}. This link works once and expires in 30 minutes:`,
      linkTo('recover', token), "If this wasn't you, ignore this message. Your password hasn't changed.",
    ] };
  }
  if (user.recovery_email_verified_at) return null;
  const token = await issueToken(q, userId, kind, 60 * 24 * 3, { email: to });
  return { subject: 'Confirm your recovery email', lines: [
    'This address was added as the recovery email for a Tomex account. Confirm it to use it for password resets:',
    linkTo('verify', token), "If this wasn't you, ignore this message.",
  ] };
}
