/**
 * Who may sign up. Links are made from the server's shell or by "npm run personal", never on the website, so nobody can
 * invite anyone by breaking into an account. Each one works once and for a limited time.
 */
import { config } from '../config.ts';
import type { Queryable } from '../db/index.ts';
import { hashToken, newToken } from '../lib/crypto.ts';
import { AppError } from '../lib/errors.ts';

export const INVITE_DAYS = 7;
const refused = () => new AppError(403, 'invite_needed', 'This invitation has been used or has expired. If you already created your account, sign in. If not, ask for a new link.');

/** The secret goes after "#", which browsers never send to a server, so it can't end up in a log. */
export async function invite(q: Queryable, days = INVITE_DAYS): Promise<string> {
  const token = newToken();
  await q.query('insert into invitations (token_hash, expires_at) values ($1, now() + make_interval(days => $2))', [hashToken(token), days]);
  return `${config.origin}/register#invite=${token}`;
}
export const withdrawUnused = (q: Queryable) => q.query('delete from invitations where used_at is null returning created_at').then((r) => r.length);

export async function checkInvitation(q: Queryable, token: string) {
  if (!(await q.query('select 1 from invitations where token_hash = $1 and used_at is null and expires_at > now()', [hashToken(token)])).length) throw refused();
}

/** Lets one attempt at a time through. The link stays good if that attempt fails, so the person can try again. */
export async function withInvitation<T>(q: Queryable, token: string, attempt: () => Promise<T>): Promise<T> {
  const hash = hashToken(token);
  await checkInvitation(q, token);
  const [held] = await q.query(`update invitations set busy_until = now() + interval '4 minutes'
    where token_hash = $1 and used_at is null and expires_at > now() and (busy_until is null or busy_until < now()) returning 1`, [hash]);
  if (!held) throw new AppError(409, 'invite_busy', 'An account is already being created with this invitation. Wait a few minutes, then try again.');
  try { return await attempt(); } finally { await q.query('update invitations set busy_until = null where token_hash = $1', [hash]).catch(() => {}); }
}
/** Runs inside the step that creates the account, so there is never an account without a used invitation, or the reverse. */
export async function useInvitation(q: Queryable, token: string) {
  if (!(await q.query('update invitations set used_at = now() where token_hash = $1 and used_at is null returning 1', [hashToken(token)])).length) throw refused();
}
