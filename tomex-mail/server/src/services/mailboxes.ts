/**
 * Company mailboxes: who holds each one, and what state it is in.
 * Nothing here returns message contents, a password or a recovery key to an administrator.
 */
import { config } from '../config.ts';
import type { Client, Ctx, Role } from '../context.ts';
import type { Queryable, Row } from '../db/index.ts';
import { addressOf, isEmail, localKey, usernameKey } from '../lib/address.ts';
import { hashPassword, hashToken, newReadableKey, normalizeKey } from '../lib/crypto.ts';
import { AppError, notFound } from '../lib/errors.ts';
import { checkOwnerRecovery, checkPassword, checkUsername, createSession, logEvent } from './accounts.ts';
import { findMailbox, notifyInside, sendSystemMail } from './delivery.ts';
import { issueToken, linkTo, NOTICES, setupHours } from './links.ts';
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

/** Tells an owner, outside Tomex, that their own access changed. If their account was taken over, this is the message the intruder can't hide. */
async function warnOutside(q: Queryable, u: Row) {
  if (u.recovery_email && u.recovery_email_verified_at && await reachable(q, u.recovery_email)) await sendSystemMail(q, u.id, u.recovery_email, 'access_changed');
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
export type Handoff = { via: 'email'; hours: number } | { via: 'show'; link: string; hours: number };

/** Whether mail to this address can leave Tomex, or stays inside it. */
async function reachable(q: Queryable, address: string) {
  return localKey(address) !== null ? Boolean(await findMailbox(q, address)) : (await mailStatus(q)).outbound;
}

async function sendSetup(q: Queryable, actor: Actor, mailbox: { id: string; username: string }, contact: string): Promise<Handoff> {
  const hours = await setupHours(q);
  if (await reachable(q, contact)) {
    await sendSystemMail(q, mailbox.id, contact, 'mailbox_setup');
    return { via: 'email', hours };
  }
  // In production a link only ever goes to the holder's own inbox. The one exception is the server's shell, which has to make the first owner.
  if (config.production && actor.id) throw new AppError(409, 'unreachable', `Tomex can't send mail to ${contact} yet, so the setup link has no safe way to reach the holder. Connect outgoing mail first. Nothing was changed.`, 'holderContact');
  const token = await issueToken(q, mailbox.id, 'mailbox_setup', hours * 60, { via: 'show' });
  await audit(q, actor, 'Was shown a setup link', addressOf(mailbox.username), `Tomex can't send mail to ${contact} yet`);
  return { via: 'show', link: linkTo('setup', token), hours };
}

export async function createMailbox(ctx: Ctx, actor: Actor, input: Holder & { username: string; role?: string }, guard: (q: Queryable) => Promise<unknown> = lockChanges) {
  const username = input.username.trim().toLowerCase();
  const contact = input.holderContact.trim().toLowerCase();
  const check = await checkUsername(ctx.db, username, { company: true });
  if (!check.available) throw new AppError(409, check.reason!, check.message, 'username');
  const address = addressOf(username);
  checkContact(address, contact);
  const [first, last] = splitName((input.displayName || input.holderName).trim());
  try {
    return await ctx.db.tx(async (q) => {
      await guard(q);
      if (input.role === 'owner') await checkOwnerRecovery(q, null, contact, 'holderContact');
      const [user] = await q.query(
        `insert into users (username, username_key, first_name, last_name, recovery_email, setup_pending, role) values ($1,$2,$3,$4,$5,'created',$6) returning id, username`,
        [username, usernameKey(username), first, last, contact, input.role ?? 'member']);
      await assign(q, actor, user!.id, input, contact);
      await audit(q, actor, 'Created mailbox', address, `Holder: ${input.holderName} (${contact}). Purpose: ${input.purpose}${input.role && input.role !== 'member' ? `. Role: ${input.role}` : ''}`);
      if (input.role === 'owner') await tellOwners(q, actor, user!.id, `${address} was made an owner`, [`${actor.name} created ${address} as an owner of Tomex, held by ${input.holderName}.`, UNEXPECTED]);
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
  await q.query(`delete from deliveries where user_id = $1 and message_id is null and status in ('queued','deferred') and not (system_mail->>'kind' = any($2::text[]))`, [id, NOTICES]);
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
  if (u.role === 'owner') {
    await tellOwners(q, actor, u.id, `${address}, an owner, was changed`, [`${actor.name} changed ${address} from ${STATUS_NAMES[from] ?? 'Closing'} to ${STATUS_NAMES[to]}.`, `Reason given: ${reason || 'none'}`, UNEXPECTED]);
    await warnOutside(q, u);
  }
}

type Told = 'queued' | 'unreachable' | 'no_address';
export type History = 'transfer' | 'fresh';
export interface Handover extends Holder { reason: string; history: History; confirmAddress?: string }
export interface Handed { handoff: Handoff; previousHolderTold: Told; history: History; mailboxId: string; archive: { id: string; address: string } | null }

/**
 * Gives an address to someone else. The previous holder keeps no way in, whichever is chosen:
 *   transfer   the new holder gets the mailbox and everything in it. The administrator has to type the address to confirm.
 *   fresh      the mailbox is archived under another name, and the new holder starts with an empty one at the same address.
 */
export async function reassign(q: Queryable, actor: Actor, u: Row, input: Handover): Promise<Handed> {
  if (input.history === 'fresh') return startFresh(q, actor, u, input);
  const address = addressOf(u.username), contact = input.holderContact.trim().toLowerCase();
  checkContact(address, contact);
  if (input.confirmAddress?.trim().toLowerCase() !== address) throw new AppError(400, 'unconfirmed', `To hand over the existing mail, type ${address}.`, 'confirmAddress');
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
  await dropAsRecovery(q, actor, [u.id], address);

  const previousHolderTold = await tellPrevious(q, u.id, address, u.recovery_email ?? old?.holder_contact, contact);
  await audit(q, actor, 'Reassigned mailbox', address, [
    `From ${old?.holder_name || 'no recorded holder'} to ${input.holderName} (${contact})`, 'Existing mail transferred to the new holder, confirmed by typing the address', `Purpose: ${input.purpose}`, `Reason: ${input.reason}`,
    `Status was ${STATUS_NAMES[u.status as Status] ?? u.status}${u.role !== 'member' ? `, role ${u.role} removed` : ''}`,
    `Sessions, password, recovery key and two-step sign-in revoked; ${rules.length} rules and ${verdicts.length} sender choices cleared`,
    `Previous holder ${TOLD[previousHolderTold]}`,
  ].join('. '));
  await tellOwners(q, actor, u.id, `${address} has a new holder`, [`${actor.name} handed ${address} from ${old?.holder_name || 'no recorded holder'} to ${input.holderName}, with all the mail in it.`, `Reason given: ${input.reason}`, UNEXPECTED]);
  const handoff = await sendSetup(q, actor, u as any, contact);
  await notifyInside(q, u.id, 'security', 'This mailbox was assigned to you', [`${address} was assigned to ${input.holderName} by ${actor.name}.`, `Its purpose: ${input.purpose}`, 'The previous holder has been signed out everywhere and can no longer get in.']);
  return { handoff, previousHolderTold, history: 'transfer', mailboxId: u.id, archive: null };
}

/**
 * Other people may use this address as their recovery email. Its new holder must not get their reset or setup links,
 * nor find one still working in the mail that was handed over, so it stops being their way back.
 */
async function dropAsRecovery(q: Queryable, actor: Actor, except: string[], address: string) {
  const users = await q.query('select id, username, recovery_email from users where recovery_email ilike $1 and not (id = any($2::uuid[]))', [`%@${config.mailDomain}`, except]);
  for (const o of users.filter((x) => localKey(x.recovery_email) === localKey(address))) {
    await q.query('update users set recovery_email = null, recovery_email_verified_at = null where id = $1', [o.id]);
    await q.query(`delete from tokens where user_id = $1 and kind in ('password_reset','verify_recovery','mailbox_setup')`, [o.id]);
    await q.query(`delete from deliveries where user_id = $1 and message_id is null and lower(recipient) = lower($2) and status in ('queued','deferred','held')`, [o.id, o.recovery_email]);
    await audit(q, actor, 'Removed a recovery email', addressOf(o.username), `It was ${address}, which went to a new holder`);
    await notifyInside(q, o.id, 'security', 'Add a new recovery email', [`Your recovery email was ${address}. That mailbox now belongs to someone else, so it was removed.`, 'Add another address under Account, then Security, so you can get back in if you are locked out.']);
  }
}

const TOLD: Record<Told, string> = { queued: 'sent a notice', unreachable: 'could not be notified by Tomex', no_address: 'had no separate address to notify' };
async function tellPrevious(q: Queryable, mailboxId: string, address: string, oldContact: string | null | undefined, newContact: string): Promise<Told> {
  if (!oldContact || oldContact === newContact || localKey(oldContact) === localKey(address)) return 'no_address';
  if (!(await reachable(q, oldContact))) return 'unreachable';
  await sendSystemMail(q, mailboxId, oldContact, 'access_ended');
  return 'queued';
}

/** A free name for the archive, such as "mei.archive1". It follows the ordinary rules for names, so every screen can show it. */
async function archiveName(q: Queryable, username: string) {
  for (let n = 1; ; n++) {
    const end = `.archive${n}`, name = `${username.replace(/\.archive\d+$/, '').slice(0, 30 - end.length).replace(/[._-]+$/, '')}${end}`;
    const [taken] = await q.query('select 1 from users where username_key = $1 union all select 1 from retired_usernames where username_key = $1', [usernameKey(name)]);
    if (!taken) return name;
  }
}

/** Archives the mailbox under another name and makes an empty one at the same address. Nothing from the old one can reach the new holder. */
async function startFresh(q: Queryable, actor: Actor, u: Row, input: Handover): Promise<Handed> {
  const address = addressOf(u.username), contact = input.holderContact.trim().toLowerCase();
  checkContact(address, contact);
  const kept = await archiveName(q, u.username);
  const [old] = await q.query(
    'update mailbox_assignments set ended_at = now(), ended_by = $2, end_reason = $3 where mailbox_id = $1 and ended_at is null returning holder_name, holder_contact', [u.id, actor.name, input.reason]);
  await revokeAccess(q, u.id, { twoStep: true });
  await stopOutgoing(q, u.id, 'The address was given to a new holder.');
  await q.query(`update users set username = $2, username_key = $3, status = 'archived', status_reason = $4, status_changed_at = now(), close_after = null, setup_pending = null, role = 'member' where id = $1`,
    [u.id, kept, usernameKey(kept), `${address} went to a new holder. ${input.reason}`]);
  const [first, last] = splitName((input.displayName || input.holderName).trim());
  const [made] = await q.query(
    `insert into users (username, username_key, first_name, last_name, recovery_email, setup_pending, plan_id, previous_mailbox_id) values ($1,$2,$3,$4,$5,'created',$6,$7) returning id, username`,
    [u.username, u.username_key, first, last, contact, u.plan_id, u.id]);
  await assign(q, actor, made!.id, input, contact);
  await dropAsRecovery(q, actor, [u.id, made!.id], address);
  const previousHolderTold = await tellPrevious(q, made!.id, address, u.recovery_email ?? old?.holder_contact, contact);
  await audit(q, actor, 'Reassigned mailbox', address, [
    `From ${old?.holder_name || 'no recorded holder'} to ${input.holderName} (${contact})`, `Existing mail archived as ${addressOf(kept)}; the new holder starts with an empty mailbox`, `Purpose: ${input.purpose}`, `Reason: ${input.reason}`,
    `Status was ${STATUS_NAMES[u.status as Status] ?? u.status}${u.role !== 'member' ? `, role ${u.role} removed` : ''}`, 'Sessions, password, recovery key and two-step sign-in revoked', `Previous holder ${TOLD[previousHolderTold]}`,
  ].join('. '));
  await audit(q, actor, 'Archived mailbox', addressOf(kept), `Holds what was in ${address} until it went to ${input.holderName}. Reason: ${input.reason}`);
  await tellOwners(q, actor, made!.id, `${address} has a new holder`, [`${actor.name} gave ${address} to ${input.holderName}, starting with an empty mailbox. The mail of ${old?.holder_name || 'the previous holder'} is archived as ${addressOf(kept)}.`, `Reason given: ${input.reason}`, UNEXPECTED]);
  const handoff = await sendSetup(q, actor, made as any, contact);
  return { handoff, previousHolderTold, history: 'fresh', mailboxId: made!.id, archive: { id: u.id, address: addressOf(kept) } };
}

/** What still stands between this person and being an owner who can recover Tomex alone. Empty when nothing does. */
export async function ownerGaps(q: Queryable, u: Row): Promise<string[]> {
  const gaps: string[] = [];
  if (u.status !== 'active') gaps.push('the mailbox isn’t active');
  if (u.setup_pending) gaps.push('setup isn’t finished');
  if (!u.totp_enabled_at) gaps.push('two-step sign-in is off');
  if (!u.recovery_email || !u.recovery_email_verified_at) gaps.push('there is no confirmed recovery email');
  else if (localKey(u.recovery_email) !== null) gaps.push('the recovery email is inside Tomex');
  if (u.recovery_email) {
    const [other] = await q.query(`select username from users where role = 'owner' and status = 'active' and id <> $1 and lower(recovery_email) = lower($2) limit 1`, [u.id, u.recovery_email]);
    if (other) gaps.push(`the recovery email is also used by ${addressOf(other.username)}`);
  }
  return gaps;
}
export const OWNERS_NEEDED = 2;
export async function ownerReadiness(q: Queryable) {
  const owners = [];
  for (const u of await q.query(`select * from users where role = 'owner' and status <> 'archived' order by created_at`)) owners.push({ id: u.id as string, address: addressOf(u.username), gaps: await ownerGaps(q, u) });
  return { needed: OWNERS_NEEDED, ready: owners.filter((o) => !o.gaps.length).length, owners };
}

/** Gives or takes away a role. The server's shell may skip the readiness rules, since it is the way back in when no owner is left. */
export async function changeRole(q: Queryable, actor: Actor, u: Row, role: Role) {
  const address = addressOf(u.username), from = u.role as Role;
  if (from === role) throw new AppError(409, 'same_role', `${address} is already ${role}.`);
  if (role !== 'member' && u.status !== 'active') throw new AppError(409, 'not_active', 'Restore this mailbox before giving it a role.');
  if (role === 'owner' && actor.id) {
    const gaps = await ownerGaps(q, u);
    if (gaps.length) throw new AppError(409, 'owner_not_ready', `${address} can’t be an owner yet: ${gaps.join(', ')}. The holder can fix this under Account, then Security.`);
  }
  if (from === 'owner') {
    const [others] = await q.query(`select count(*)::int as n from users where role = 'owner' and status = 'active' and id <> $1`, [u.id]);
    if (!others!.n) throw new AppError(409, 'last_owner', `${address} is the only active owner. Make someone else an owner first.`);
  }
  await q.query('update users set role = $2 where id = $1', [u.id, role]);
  // A session opened earlier, perhaps left on a shared computer, doesn't gain new powers. The holder signs in again with their code.
  await q.query('delete from sessions where user_id = $1', [u.id]);
  await q.query('delete from tokens where user_id = $1 and kind = $2', [u.id, 'login_2fa']);
  await audit(q, actor, from === 'owner' || role === 'owner' ? 'Changed ownership' : 'Changed role', address, `${from} to ${role}. Signed out everywhere`);
  await notifyInside(q, u.id, 'security', 'Your role in Tomex was changed', [`${actor.name} changed your role from ${from} to ${role}. You were signed out everywhere and need to sign in again.`]);
  if (from === 'owner' || role === 'owner') {
    await tellOwners(q, actor, u.id, role === 'owner' ? `${address} was made an owner` : `${address} is no longer an owner`, [`${actor.name} changed ${address} from ${from} to ${role}.`, UNEXPECTED]);
    await warnOutside(q, u);
  }
}
const UNEXPECTED = 'If you didn’t expect this, check the activity log and speak to the person named.';

/** Control panel changes happen one at a time, so two administrators can't remove each other, or act on a role that was just taken away. */
export const lockChanges = (q: Queryable) => q.query(`select pg_advisory_xact_lock(hashtext('tomex:control-panel'))`);

/** Locks the mailbox and sends its holder a new setup link. Only their confirmed address gets it; no administrator sees it. */
export async function resetAccess(q: Queryable, actor: Actor, u: Row, opts: { twoStep: boolean; reason: string }) {
  const address = addressOf(u.username);
  if (u.status !== 'active') throw new AppError(409, 'not_active', 'Restore this mailbox before resetting access.');
  if (!u.recovery_email || !u.recovery_email_verified_at) throw new AppError(409, 'no_recovery', 'The holder has no confirmed recovery email, so there is nowhere safe to send a link. They can use their recovery key, or an owner can reassign the mailbox.');
  if (!(await reachable(q, u.recovery_email))) throw new AppError(409, 'unreachable', "Tomex can't send mail to the holder's recovery email yet. They can use their recovery key instead.");
  await revokeAccess(q, u.id, { twoStep: opts.twoStep });
  await q.query(`update users set setup_pending = 'reset' where id = $1`, [u.id]);
  await sendSystemMail(q, u.id, u.recovery_email, 'mailbox_setup');
  if (u.role === 'owner') await warnOutside(q, u);
  await audit(q, actor, 'Reset access', address, `Link sent to the holder's confirmed recovery email. Two-step sign-in ${opts.twoStep ? 'also reset' : 'kept'}. Reason: ${opts.reason}`);
  await tellOwners(q, actor, u.id, `Access to ${address} was reset`, [`${actor.name} reset access to ${address}. A link went to the holder's confirmed recovery email.`, `Reason given: ${opts.reason}`]);
  await notifyInside(q, u.id, 'security', 'An administrator reset access to this mailbox', [`${actor.name} reset the password${opts.twoStep ? ' and two-step sign-in' : ''}. Every device was signed out.`, "If you didn't ask for this, tell another owner."]);
}

/** Sends a new setup link when the first one expired or never arrived. */
export async function resendSetup(q: Queryable, actor: Actor, u: Row): Promise<Handoff> {
  if (!u.setup_pending || u.status !== 'active') throw new AppError(409, 'already_set_up', 'This mailbox is already set up.');
  if (!u.recovery_email) throw new AppError(409, 'no_recovery', 'The holder’s address was a mailbox that now belongs to someone else, so there is nowhere safe to send a link. An owner can reassign this mailbox with a new address.');
  await q.query(`delete from tokens where user_id = $1 and kind = 'mailbox_setup'`, [u.id]);
  if (u.setup_pending === 'reset') {
    if (!u.recovery_email_verified_at || !(await reachable(q, u.recovery_email))) throw new AppError(409, 'unreachable', "Tomex can't reach the holder's confirmed recovery email. An owner can reassign the mailbox instead.");
    await sendSystemMail(q, u.id, u.recovery_email, 'mailbox_setup');
    await audit(q, actor, 'Sent a new setup link', addressOf(u.username), 'To the confirmed recovery email');
    return { via: 'email', hours: await setupHours(q) };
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
