/**
 * Company mailboxes: who holds each one, and what state it is in.
 * Nothing here returns message contents, a password or a recovery key to an administrator.
 */
import { config } from '../config.ts';
import type { Client, Ctx } from '../context.ts';
import type { Queryable, Row } from '../db/index.ts';
import { addressOf, isEmail, localKey, usernameKey } from '../lib/address.ts';
import { hashPassword, hashToken, newReadableKey, normalizeKey } from '../lib/crypto.ts';
import { AppError, notFound } from '../lib/errors.ts';
import { checkPassword, checkUsername, createSession, logEvent } from './accounts.ts';
import { findMailbox, notifyInside, sendSystemMail } from './delivery.ts';
import { issueToken, SETUP_HOURS } from './links.ts';
import { mailStatus } from './status.ts';

/** The administrator, or the server's own shell, which has no account. */
export interface Actor { id: string | null; name: string }
export type Status = 'active' | 'suspended' | 'deactivated' | 'archived';
export const STATUS_NAMES: Record<Status, string> = { active: 'Active', suspended: 'Suspended', deactivated: 'Deactivated', archived: 'Archived' };

export const audit = (q: Queryable, actor: Actor, action: string, target: string, detail = '') =>
  q.query('insert into audit_log (actor_id, actor_name, action, target, detail) values ($1,$2,$3,$4,$5)', [actor.id, actor.name, action, target, detail]);

/** Actions that could lead into a mailbox are also written to every other owner, so none can happen unseen. */
async function tellOwners(q: Queryable, actor: Actor, except: string, subject: string, lines: string[]) {
  for (const o of await q.query(`select id from users where role = 'owner' and status = 'active' and id <> $1 and ($2::uuid is null or id <> $2::uuid)`, [except, actor.id])) {
    await notifyInside(q, o.id, 'security', subject, lines);
  }
}

const splitName = (name: string) => {
  const at = name.lastIndexOf(' ');
  return at < 0 ? [name, ''] : [name.slice(0, at), name.slice(at + 1)];
};

export interface Holder { holderName: string; holderContact: string; purpose: string; displayName?: string }

function checkContact(address: string, contact: string) {
  if (!isEmail(contact)) throw new AppError(400, 'invalid', 'Enter a complete email address, like name@example.com.', 'holderContact');
  if (localKey(contact) === localKey(address)) throw new AppError(400, 'invalid', 'Use an address other than this mailbox, so the holder can reach it when locked out.', 'holderContact');
}

/** "email": sent to the holder. "show": Tomex can't reach that address, so the administrator hands the link over once. */
export type Handoff = { via: 'email' } | { via: 'show'; link: string };

/** Whether mail to this address can leave Tomex, or stays inside it. */
async function reachable(q: Queryable, address: string) {
  return localKey(address) !== null ? Boolean(await findMailbox(q, address)) : (await mailStatus(q)).outbound;
}

async function sendSetup(q: Queryable, actor: Actor, mailbox: { id: string; username: string }, contact: string): Promise<Handoff> {
  if (await reachable(q, contact)) {
    await sendSystemMail(q, mailbox.id, contact, 'mailbox_setup');
    return { via: 'email' };
  }
  const token = await issueToken(q, mailbox.id, 'mailbox_setup', SETUP_HOURS * 60, { via: 'show' });
  await audit(q, actor, 'Was shown a setup link', addressOf(mailbox.username), `Tomex can't send mail to ${contact} yet`);
  return { via: 'show', link: `${config.origin}/setup?token=${token}` };
}

export async function createMailbox(ctx: Ctx, actor: Actor, input: Holder & { username: string; role?: string }) {
  const username = input.username.trim().toLowerCase();
  const contact = input.holderContact.trim().toLowerCase();
  const check = await checkUsername(ctx.db, username, { company: true });
  if (!check.available) throw new AppError(409, check.reason!, check.message, 'username');
  const address = addressOf(username);
  checkContact(address, contact);
  const [first, last] = splitName((input.displayName || input.holderName).trim());
  try {
    return await ctx.db.tx(async (q) => {
      const [user] = await q.query(
        `insert into users (username, username_key, first_name, last_name, recovery_email, setup_pending, role) values ($1,$2,$3,$4,$5,'created',$6) returning id, username`,
        [username, usernameKey(username), first, last, contact, input.role ?? 'member']);
      await assign(q, actor, user!.id, input, contact);
      await audit(q, actor, 'Created mailbox', address, `Holder: ${input.holderName} (${contact}). Purpose: ${input.purpose}${input.role && input.role !== 'member' ? `. Role: ${input.role}` : ''}`);
      return { id: user!.id as string, address, handoff: await sendSetup(q, actor, user as any, contact) };
    });
  } catch (err: any) {
    if (err.code === '23505') throw new AppError(409, 'taken', `${address} was just taken.`, 'username');
    throw err;
  }
}

const assign = (q: Queryable, actor: Actor, id: string, h: Holder, contact: string) =>
  q.query('insert into mailbox_assignments (mailbox_id, holder_name, holder_contact, purpose, assigned_by) values ($1,$2,$3,$4,$5)', [id, h.holderName.trim(), contact, h.purpose.trim(), actor.name]);

/** Ends every way in: sessions, links, password, recovery key and, when asked, two-step sign-in. */
async function revokeAccess(q: Queryable, id: string, opts: { twoStep: boolean }) {
  await q.query('update users set password_hash = null, recovery_key_hash = null where id = $1', [id]);
  await q.query('delete from sessions where user_id = $1', [id]);
  await q.query('delete from tokens where user_id = $1', [id]);
  await q.query(`delete from deliveries where user_id = $1 and message_id is null and status in ('queued','deferred') and system_mail->>'kind' <> 'access_ended'`, [id]);
  if (opts.twoStep) {
    await q.query('update users set totp_secret_enc = null, totp_enabled_at = null, totp_last_step = 0 where id = $1', [id]);
    await q.query('delete from backup_codes where user_id = $1', [id]);
  }
}

/** Mail that hadn't left yet doesn't go out later under changed circumstances. It stays visible as not sent. */
async function stopOutgoing(q: Queryable, id: string, why: string) {
  await q.query(`update messages set folder = 'drafts', send_at = null, scan_notice_at = null where user_id = $1 and folder = 'outbox'`, [id]);
  await q.query(`update deliveries set status = 'held', detail = $2, updated_at = now() where user_id = $1 and message_id is not null and status in ('queued','deferred')`, [id, `Not sent. ${why}`]);
}

const NEXT: Record<Status, Status[]> = {
  active: ['suspended', 'deactivated', 'archived'], suspended: ['active', 'deactivated', 'archived'], deactivated: ['active', 'archived'],
  archived: [], // reopened only by assigning a holder, which issues new credentials
};

export async function changeStatus(q: Queryable, actor: Actor, u: Row, to: Status, reason: string) {
  const from = u.status as Status, address = addressOf(u.username);
  if (from === to) throw new AppError(409, 'same_status', `This mailbox is already ${STATUS_NAMES[to].toLowerCase()}.`);
  if (from === 'archived') throw new AppError(409, 'archived', 'An archived mailbox is reopened by assigning it to a holder, who gets new credentials.');
  // An account its owner was closing can be suspended or kept too, which cancels the erasure.
  if (!(NEXT[from] ?? NEXT.active).includes(to) && (from as string) !== 'closing') throw new AppError(409, 'bad_status', `A ${STATUS_NAMES[from].toLowerCase()} mailbox can't be ${STATUS_NAMES[to].toLowerCase()}.`);
  await q.query('update users set status = $2, status_reason = $3, status_changed_at = now(), close_after = null where id = $1', [u.id, to, to === 'active' ? null : reason]);
  if (to === 'active') {
    // Trash and Spam weren't emptied while the mailbox was out of use. The holder gets the full 30 days again.
    await q.query(`update messages set trashed_at = now() where user_id = $1 and folder in ('trash','spam')`, [u.id]);
  } else {
    await q.query('delete from sessions where user_id = $1', [u.id]);
    await q.query('delete from tokens where user_id = $1', [u.id]);
    await stopOutgoing(q, u.id, `The mailbox was ${STATUS_NAMES[to].toLowerCase()}.`);
    if (to === 'archived') {
      await revokeAccess(q, u.id, { twoStep: true });
      await q.query(`update users set role = 'member', setup_pending = null where id = $1`, [u.id]);
    }
  }
  const verb = { active: from === 'suspended' ? 'Restored mailbox' : 'Reactivated mailbox', suspended: 'Suspended mailbox', deactivated: 'Deactivated mailbox', archived: 'Archived mailbox' }[to];
  await audit(q, actor, verb, address, `${STATUS_NAMES[from] ?? 'Closing'} to ${STATUS_NAMES[to]}${reason ? `. Reason: ${reason}` : ''}`);
}

/** Hands a mailbox, with the mail in it, to someone else. The previous holder keeps no way in. */
export async function reassign(q: Queryable, actor: Actor, u: Row, input: Holder & { reason: string }): Promise<{ handoff: Handoff; previousHolderTold: 'queued' | 'unreachable' | 'no_address' }> {
  const address = addressOf(u.username), contact = input.holderContact.trim().toLowerCase();
  checkContact(address, contact);
  const [old] = await q.query(
    'update mailbox_assignments set ended_at = now(), ended_by = $2, end_reason = $3 where mailbox_id = $1 and ended_at is null returning holder_name, holder_contact', [u.id, actor.name, input.reason]);
  await revokeAccess(q, u.id, { twoStep: true });
  await stopOutgoing(q, u.id, 'The mailbox was handed to a new holder.');
  // A rule or blocked sender left behind could quietly hide mail from the new holder.
  const rules = await q.query('delete from rules where user_id = $1 returning id', [u.id]);
  const verdicts = await q.query('delete from sender_verdicts where user_id = $1 returning address', [u.id]);
  const [first, last] = splitName((input.displayName || input.holderName).trim());
  await q.query(
    `update users set status = 'active', status_reason = null, status_changed_at = now(), close_after = null, setup_pending = 'handover', role = 'member', first_name = $2, last_name = $3,
       recovery_email = $4, recovery_email_verified_at = null, recovery_phone = null, signature_html = '', prefs = '{}', photo_key = null, photo_type = null, last_login_at = null where id = $1`,
    [u.id, first, last, contact]);
  if (u.photo_key) await q.query('insert into blob_garbage (storage_key) values ($1) on conflict do nothing', [u.photo_key]);
  if (u.status !== 'active') await q.query(`update messages set trashed_at = now() where user_id = $1 and folder in ('trash','spam')`, [u.id]);
  await assign(q, actor, u.id, input, contact);

  const oldContact = u.recovery_email ?? old?.holder_contact;
  let previousHolderTold: 'queued' | 'unreachable' | 'no_address' = 'no_address';
  if (oldContact && oldContact !== contact && localKey(oldContact) !== localKey(address)) {
    previousHolderTold = await reachable(q, oldContact) ? 'queued' : 'unreachable';
    if (previousHolderTold === 'queued') await sendSystemMail(q, u.id, oldContact, 'access_ended');
  }
  await audit(q, actor, 'Reassigned mailbox', address, [
    `From ${old?.holder_name || 'no recorded holder'} to ${input.holderName} (${contact})`, `Purpose: ${input.purpose}`, `Reason: ${input.reason}`,
    `Status was ${STATUS_NAMES[u.status as Status] ?? u.status}${u.role !== 'member' ? `, role ${u.role} removed` : ''}`,
    `Sessions, password, recovery key and two-step sign-in revoked; ${rules.length} rules and ${verdicts.length} sender choices cleared`,
    `Previous holder ${{ queued: 'sent a notice', unreachable: 'could not be notified by Tomex', no_address: 'had no separate address to notify' }[previousHolderTold]}`,
  ].join('. '));
  await tellOwners(q, actor, u.id, `${address} has a new holder`, [`${actor.name} handed ${address} from ${old?.holder_name || 'no recorded holder'} to ${input.holderName}.`, `Reason given: ${input.reason}`, 'If you didn’t expect this, check the activity log.']);
  const handoff = await sendSetup(q, actor, u as any, contact);
  await notifyInside(q, u.id, 'security', 'This mailbox was assigned to you', [`${address} was assigned to ${input.holderName} by ${actor.name}.`, `Its purpose: ${input.purpose}`, 'The previous holder has been signed out everywhere and can no longer get in.']);
  return { handoff, previousHolderTold };
}

/** Locks the mailbox and sends its holder a new setup link. Only their confirmed address gets it; no administrator sees it. */
export async function resetAccess(q: Queryable, actor: Actor, u: Row, opts: { twoStep: boolean; reason: string }) {
  const address = addressOf(u.username);
  if (u.status !== 'active') throw new AppError(409, 'not_active', 'Restore this mailbox before resetting access.');
  if (!u.recovery_email || !u.recovery_email_verified_at) throw new AppError(409, 'no_recovery', 'The holder has no confirmed recovery email, so there is nowhere safe to send a link. They can use their recovery key, or an owner can reassign the mailbox.');
  if (!(await reachable(q, u.recovery_email))) throw new AppError(409, 'unreachable', "Tomex can't send mail to the holder's recovery email yet. They can use their recovery key instead.");
  await revokeAccess(q, u.id, { twoStep: opts.twoStep });
  await q.query(`update users set setup_pending = 'reset' where id = $1`, [u.id]);
  await sendSystemMail(q, u.id, u.recovery_email, 'mailbox_setup');
  await audit(q, actor, 'Reset access', address, `Link sent to the holder's confirmed recovery email. Two-step sign-in ${opts.twoStep ? 'also reset' : 'kept'}. Reason: ${opts.reason}`);
  await tellOwners(q, actor, u.id, `Access to ${address} was reset`, [`${actor.name} reset access to ${address}. A link went to the holder's confirmed recovery email.`, `Reason given: ${opts.reason}`]);
  await notifyInside(q, u.id, 'security', 'An administrator reset access to this mailbox', [`${actor.name} reset the password${opts.twoStep ? ' and two-step sign-in' : ''}. Every device was signed out.`, "If you didn't ask for this, tell another owner."]);
}

/** Sends a new setup link when the first one expired or never arrived. */
export async function resendSetup(q: Queryable, actor: Actor, u: Row): Promise<Handoff> {
  if (!u.setup_pending || u.status !== 'active') throw new AppError(409, 'already_set_up', 'This mailbox is already set up.');
  await q.query(`delete from tokens where user_id = $1 and kind = 'mailbox_setup'`, [u.id]);
  if (u.setup_pending === 'reset') {
    if (!u.recovery_email_verified_at || !(await reachable(q, u.recovery_email))) throw new AppError(409, 'unreachable', "Tomex can't reach the holder's confirmed recovery email. An owner can reassign the mailbox instead.");
    await sendSystemMail(q, u.id, u.recovery_email, 'mailbox_setup');
    await audit(q, actor, 'Sent a new setup link', addressOf(u.username), 'To the confirmed recovery email');
    return { via: 'email' };
  }
  const handoff = await sendSetup(q, actor, u as any, u.recovery_email);
  if (handoff.via === 'email') await audit(q, actor, 'Sent a new setup link', addressOf(u.username), `To ${u.recovery_email}`);
  return handoff;
}

export async function updateDetails(q: Queryable, actor: Actor, u: Row, purpose: string) {
  const [was] = await q.query('select purpose from mailbox_assignments where mailbox_id = $1 and ended_at is null', [u.id]);
  if (!was) throw new AppError(409, 'unassigned', 'Assign a holder first.');
  await q.query('update mailbox_assignments set purpose = $2 where mailbox_id = $1 and ended_at is null', [u.id, purpose]);
  await audit(q, actor, 'Changed purpose', addressOf(u.username), `From "${was.purpose || 'not recorded'}" to "${purpose}"`);
}

// --- The holder's side of a setup link ---

const SETUP = `select u.*, t.data from tokens t join users u on u.id = t.user_id
  where t.token_hash = $1 and t.kind = 'mailbox_setup' and t.expires_at > now() and u.status = 'active' and u.setup_pending is not null`;
const expired = () => new AppError(400, 'link_expired', 'This link has expired or was already used. Ask your administrator for a new one.');

export async function setupInfo(ctx: Ctx, token: string) {
  const [u] = await ctx.db.query(SETUP, [hashToken(token)]);
  if (!u) throw expired();
  return { address: addressOf(u.username), username: u.username as string, twoStepKept: Boolean(u.totp_enabled_at) };
}

export async function completeSetup(ctx: Ctx, token: string, password: string, client: Client) {
  const [u] = await ctx.db.query(SETUP, [hashToken(token)]);
  if (!u) throw expired();
  checkPassword(password, u.username);
  const hash = await hashPassword(password), recoveryKey = newReadableKey(5);
  return ctx.db.tx(async (q) => {
    // Claimed here, so two people opening one link can't both use it.
    const [claimed] = await q.query('delete from tokens where token_hash = $1 and expires_at > now() returning data', [hashToken(token)]);
    const [ok] = claimed ? await q.query(
      `update users set password_hash = $2, recovery_key_hash = $3, setup_pending = null,
         recovery_email_verified_at = case when $4::text = recovery_email then coalesce(recovery_email_verified_at, now()) else recovery_email_verified_at end
       where id = $1 and status = 'active' and setup_pending is not null returning id, username, first_name, recovery_email, recovery_email_verified_at`,
      [u.id, hash, hashToken(normalizeKey(recoveryKey)), claimed.data.email ?? null]) : [];
    if (!ok) throw expired();
    await q.query('delete from sessions where user_id = $1', [u.id]);
    await logEvent(q, u.id, 'mailbox_set_up', client);
    await audit(q, { id: null, name: addressOf(u.username) }, 'Set up by its holder', addressOf(u.username), `After it was ${{ created: 'created', handover: 'reassigned', reset: 'reset' }[u.setup_pending as string]}, using a link ${claimed!.data.via === 'show' ? 'an administrator handed over' : 'sent by email'}`);
    if (!ok.recovery_email_verified_at && ok.recovery_email) await sendSystemMail(q, u.id, ok.recovery_email, 'verify_recovery');
    // Someone who still has two-step sign-in must use it: a link alone doesn't stand in for the code.
    return { address: addressOf(u.username), recoveryKey, session: u.totp_enabled_at ? null : await createSession(q, u.id, client) };
  });
}

export async function loadForChange(q: Queryable, id: string): Promise<Row> {
  const [u] = await q.query('select * from users where id = $1 for update', [id]);
  if (!u) throw notFound('That mailbox');
  return u;
}
