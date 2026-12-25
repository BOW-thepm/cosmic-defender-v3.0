import { type Client, type Ctx, type Viewer } from '../context.ts';
import type { Queryable, Row } from '../db/index.ts';
import { config } from '../config.ts';
import { addressOf, isReserved, localKey, USERNAME, usernameKey } from '../lib/address.ts';
import {
  decoyHash, outdatedHash, decryptField, encryptField, hashPassword, hashToken, matchTotp, newReadableKey, newToken, newTotpSecret, normalizeKey, verifyPassword,
} from '../lib/crypto.ts';
import { AppError } from '../lib/errors.ts';
import { networkOf } from '../lib/network.ts';
import { easyToGuess } from '../lib/passwords.ts';
import { clearLimit, limit, within } from '../lib/ratelimit.ts';
import { notifyInside, sendSystemMail } from './delivery.ts';
import { issueToken } from './links.ts';
import { useInvitation } from './invitations.ts';
import { addressHeld, makeAddress } from './addresses.ts';
import { connect } from './mailboxes.ts';

const SESSION_DAYS = 30;
export const CLOSE_DAYS = 30;

export async function logEvent(q: Queryable, userId: string, kind: string, client: Client, detail = '') {
  await q.query('insert into security_events (user_id, kind, detail, ip, user_agent) values ($1,$2,$3,$4,$5)',
    [userId, kind, detail, client.ip, client.userAgent.slice(0, 400)]);
}

export type Availability = { available: boolean; reason?: 'invalid' | 'reserved' | 'taken'; message: string; suggestions: string[] };

export async function checkUsername(q: Queryable, raw: string): Promise<Availability> {
  const username = raw.trim().toLowerCase();
  const no = (reason: Availability['reason'], message: string, suggestions: string[] = []) => ({ available: false, reason, message, suggestions });
  if (username.length < 3) return no('invalid', 'Use at least 3 characters.');
  if (username.length > 30) return no('invalid', 'Use 30 characters or fewer.');
  if (!/^[a-z]/.test(username)) return no('invalid', 'Start with a letter.');
  if (!USERNAME.test(username)) return no('invalid', 'Use letters, numbers, and single dots, hyphens or underscores between them.');
  // The provider treats a.b, a-b and a_b as other ways to write an address that exists already, and refuses to make them.
  if (config.personal && !/^[a-z][a-z0-9]*$/.test(username)) return no('invalid', 'Use only letters and numbers.');
  if (isReserved(username)) return no('reserved', 'This address is reserved for Tomex.');
  if (await isTaken(q, username)) return no('taken', `${addressOf(username)} is taken.`, await suggest(q, username));
  return { available: true, message: `${addressOf(username)} is available.`, suggestions: [] };
}

async function isTaken(q: Queryable, username: string) {
  const rows = await q.query(
    'select 1 from users where username_key = $1 union all select 1 from retired_usernames where username_key = $1', [usernameKey(username)]);
  return rows.length > 0 || Boolean(config.personal && await addressHeld(q, addressOf(username)));
}

async function suggest(q: Queryable, username: string) {
  const base = username.slice(0, 24);
  const out: string[] = [];
  const year = new Date().getFullYear() % 100;
  for (const option of config.personal ? [`${base}mail`, `hey${base}`, `${base}${year}`, `its${base}`] : [`${base}.mail`, `hey.${base}`, `${base}${year}`, `${base}.writes`, `its.${base}`]) {
    if (out.length < 3 && USERNAME.test(option) && !isReserved(option) && !(await isTaken(q, option))) out.push(option);
  }
  return out;
}

export function checkPassword(password: string, username: string) {
  if (password.length < 10) throw new AppError(400, 'weak_password', 'Use at least 10 characters.', 'password');
  if (password.toLowerCase().includes(username.toLowerCase())) throw new AppError(400, 'weak_password', 'Leave your username out of your password.', 'password');
  if (easyToGuess(password)) throw new AppError(400, 'weak_password', 'This password is easy to guess. Try a few unrelated words.', 'password');
}

export interface Registration {
  firstName?: string; lastName?: string; username: string; password: string; recoveryEmail?: string;
  /** The invitation this account uses up, where one is needed. */
  invite?: string;
}

export async function register(ctx: Ctx, input: Registration, client: Client) {
  const username = input.username.trim().toLowerCase();
  const check = await checkUsername(ctx.db, username);
  if (!check.available) throw new AppError(409, check.reason!, check.message, 'username');
  checkPassword(input.password, username);
  const passwordHash = await hashPassword(input.password);
  const recoveryKey = newReadableKey(5);
  const holder = async (q: Queryable) => {
    if (input.invite !== undefined) await useInvitation(q, input.invite);
    const [made] = await q.query(
    `insert into users (username, username_key, first_name, last_name, password_hash, recovery_email, recovery_key_hash, last_login_at)
     values ($1,$2,$3,$4,$5,$6,$7,now()) returning id`,
    [username, usernameKey(username), input.firstName || username, input.lastName ?? '', passwordHash, input.recoveryEmail || null, hashToken(normalizeKey(recoveryKey))]);
    return made!.id as string;
  };
  // The account comes into being together with its mailbox, once that works, or not at all.
  if (config.personal) return makeAddress(ctx, addressOf(username), async (q, login) => {
    const id = await holder(q);
    await q.query('insert into owner (user_id) values ($1)', [id]);
    await logEvent(q, id, 'account_created', client);
    await connect(q, id, login, client);
    return { owner: id, answer: { id, token: await createSession(q, id, client), recoveryKey, address: login.address } };
  });
  try {
    return await ctx.db.tx(async (q) => {
      const user = { id: await holder(q) };
      await logEvent(q, user.id, 'account_created', client);
      await notifyInside(q, user.id, 'welcome', 'Welcome to Tomex', [
        `${addressOf(username)} is yours.`,
        'You can write to anyone with a Tomex address now. Open Compose, add their address, and your message arrives in seconds.',
        'Keep your recovery key somewhere safe. If you forget your password, it is the quickest way back in.',
        'To protect your account further, turn on two-step sign-in under Account, then Security.',
      ]);
      if (input.recoveryEmail) await sendSystemMail(q, user.id, input.recoveryEmail, 'verify_recovery');
      return { id: user.id as string, token: await createSession(q, user.id, client), recoveryKey, address: addressOf(username) };
    });
  } catch (err: any) {
    if (err.code === '23505') throw new AppError(409, 'taken', `${addressOf(username)} was just taken.`, 'username');
    throw err;
  }
}

export async function createSession(q: Queryable, userId: string, client: Client): Promise<string> {
  const token = newToken();
  await q.query(`insert into sessions (user_id, token_hash, user_agent, ip, expires_at) values ($1,$2,$3,$4, now() + make_interval(days => $5))`,
    [userId, hashToken(token), client.userAgent.slice(0, 400), client.ip, SESSION_DAYS]);
  return token;
}

/** Names an account in web addresses, cookies and requests. It says nothing about who holds it. */
export const accountKey = (id: string) => id.replace(/-/g, '').slice(0, 12);

/** Opens a session, and only for the account the page says it belongs to. A tab can't act for any other one. */
export async function viewerFor(q: Queryable, token: string | undefined, key: string | null): Promise<Viewer | null> {
  if (!token) return null;
  const [row] = await q.query(
    `select u.*, s.id as session_id, s.last_seen_at, p.storage_bytes, p.daily_send_limit, p.max_labels, p.max_rules, p.schedule_send, p.custom_accent,
            r.ready_at as two_step_off_at
     from sessions s join users u on u.id = s.user_id join plans p on p.id = u.plan_id left join recovery_requests r on r.user_id = u.id and r.expires_at > now()
     where s.token_hash = $1 and s.expires_at > now() and u.status = 'active'`, [hashToken(token)]);
  if (!row || (key !== null && accountKey(row.id) !== key)) return null;
  if (Date.now() - row.last_seen_at.getTime() > 5 * 60_000) await q.query('update sessions set last_seen_at = now() where id = $1', [row.session_id]);
  return row as Viewer;
}

const findAccount = async (q: Queryable, identifier: string) => {
  const text = identifier.trim().toLowerCase();
  const key = text.includes('@') ? localKey(text) : usernameKey(text);
  const [user] = key ? await q.query('select * from users where username_key = $1', [key]) : [];
  return { user, key: key ?? text };
};

async function signedInFrom(q: Queryable, userId: string, net: string) {
  const seen = await q.query(`select distinct ip from security_events where user_id = $1 and kind in ('sign_in','account_created') and ip_kept`, [userId]);
  return seen.some((e) => networkOf(e.ip) === net);
}

const canSignIn = (user: Row) => ['active', 'closing'].includes(user.status);
/** Said only to someone who already gave the right password. */
const closedTo = (user: Row) => new AppError(403, user.status, `This account is suspended. Its mail is kept. If you think that’s a mistake, write to ${addressOf('abuse')} from another address.`);

export type LoginResult = { step: 'done'; id: string; token: string; reopened: boolean } | { step: 'code'; ticket: string; twoStepOffAt: Date | null };

export async function login(ctx: Ctx, identifier: string, password: string, client: Client): Promise<LoginResult> {
  const { user, key } = await findAccount(ctx.db, identifier);
  const net = networkOf(client.ip), wait = 'Too many sign-in attempts for this address.';
  await limit(ctx.db, `login-ip:${net}`, 100, 900, 'Too many sign-in attempts.');
  await limit(ctx.db, `login:${key}:${net}`, 10, 900, wait);
  // Guesses from many places at once share a second limit. It never applies where the holder has signed in before, so strangers can't lock them out.
  if (!await within(ctx.db, `login:${key}`, 50, 900) && !(user && await signedInFrom(ctx.db, user.id, net))) await limit(ctx.db, `login:${key}`, 50, 900, wait);
  const correct = await verifyPassword(password, user?.password_hash ?? (await decoyHash));
  if (!user || !correct) {
    if (user) await logEvent(ctx.db, user.id, 'sign_in_failed', client);
    throw new AppError(401, 'bad_credentials', "That address and password don't match. Check both and try again.");
  }
  if (!canSignIn(user)) throw closedTo(user);
  await clearLimit(ctx.db, `login:${key}:${net}`);
  if (outdatedHash(user.password_hash)) {
    // Only if it is still the password that was just checked.
    const [renewed] = await ctx.db.query('update users set password_hash = $2 where id = $1 and password_hash = $3 returning password_hash', [user.id, await hashPassword(password), user.password_hash]);
    if (renewed) user.password_hash = renewed.password_hash;
  }
  if (user.totp_enabled_at) {
    const [asked] = await ctx.db.query('select ready_at, ready_at <= now() as ready from recovery_requests where user_id = $1 and expires_at > now()', [user.id]);
    if (!asked?.ready) return { step: 'code', ticket: await issueToken(ctx.db, user.id, 'login_2fa', 15), twoStepOffAt: asked?.ready_at ?? null };
    await dropTwoStep(ctx, user.id, client, user.id);
  }
  return finishLogin(ctx, user, client);
}

export async function loginWithCode(ctx: Ctx, ticket: string, code: string, client: Client): Promise<LoginResult> {
  const [row] = await ctx.db.query(
    `select u.* from tokens t join users u on u.id = t.user_id where t.token_hash = $1 and t.kind = 'login_2fa' and t.expires_at > now()`, [hashToken(ticket)]);
  if (!row) throw new AppError(401, 'ticket_expired', 'This sign-in took too long. Enter your password again.');
  await limit(ctx.db, `code:${row.id}`, 8, 900, 'Too many codes tried.');
  await spendCode(ctx.db, row, code);
  await clearLimit(ctx.db, `code:${row.id}`);
  await ctx.db.query('delete from tokens where token_hash = $1', [hashToken(ticket)]);
  await callOff(ctx.db, row.id, client); // whoever has the codes doesn't need them turned off
  return finishLogin(ctx, row, client);
}

/** Accepts an authenticator code or a backup code. Each can be used once. */
async function spendCode(q: Queryable, user: Row, code: string) {
  const digits = code.replace(/\s/g, '');
  if (/^\d{6}$/.test(digits)) {
    const step = matchTotp(decryptField(user.totp_secret_enc), digits, user.totp_last_step);
    if (step !== null) {
      const claimed = await q.query('update users set totp_last_step = $2 where id = $1 and totp_last_step < $2 returning id', [user.id, step]);
      if (claimed.length) return;
    }
  } else {
    const used = await q.query('delete from backup_codes where user_id = $1 and code_hash = $2 returning user_id', [user.id, hashToken(normalizeKey(code))]);
    if (used.length) return;
  }
  throw new AppError(401, 'bad_code', "That code didn't work. Wait for a new one and try again.", 'code');
}

async function finishLogin(ctx: Ctx, user: Row, client: Client): Promise<LoginResult> {
  return ctx.db.tx(async (q) => {
    const [seen] = await q.query(
      `select 1 from security_events where user_id = $1 and user_agent = $2 and kind in ('sign_in','account_created') limit 1`, [user.id, client.userAgent.slice(0, 400)]);
    const reopened = user.status === 'closing';
    // The state is checked again here: an account suspended while its holder was typing must stay suspended.
    const [open] = await q.query(`update users set last_login_at = now(), status = 'active', close_after = null where id = $1 and status in ('active','closing') and password_hash = $2 returning id`, [user.id, user.password_hash]);
    if (!open) throw new AppError(403, 'unavailable', 'This account was just changed. Try signing in again.');
    await logEvent(q, user.id, 'sign_in', client);
    if (reopened) await logEvent(q, user.id, 'account_reopened', client);
    if (!seen) {
      await notifyInside(q, user.id, 'security', 'New sign-in to your account', [
        `Your account was opened on a device we haven't seen before: ${describeDevice(client.userAgent)}.`,
        "If this was you, there's nothing to do. If not, change your password and sign out other devices under Account, then Security.",
      ]);
    }
    return { step: 'done', id: user.id, token: await createSession(q, user.id, client), reopened };
  });
}

export function describeDevice(ua: string): string {
  const browser = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'Unknown browser';
  const os = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows' : /Mac OS/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : 'unknown device';
  return `${browser} on ${os}`;
}

// --- Recovery ---

export async function confirmRecoveryEmail(ctx: Ctx, token: string) {
  const [row] = await ctx.db.query(`delete from tokens where token_hash = $1 and kind = 'verify_recovery' and expires_at > now() returning user_id, data`, [hashToken(token)]);
  const updated = row ? await ctx.db.query('update users set recovery_email_verified_at = now() where id = $1 and recovery_email = $2 returning id', [row.user_id, row.data.email]) : [];
  if (!updated.length) throw new AppError(400, 'link_expired', 'This link has expired or was already used. Ask for a new one under Account, then Security.');
}

/** Always succeeds from the caller's view, so it can't be used to discover addresses. */
export async function requestReset(ctx: Ctx, identifier: string, client: Client) {
  const { user, key } = await findAccount(ctx.db, identifier);
  const net = networkOf(client.ip);
  await limit(ctx.db, `reset:${key}:${net}`, 5, 3600, 'Too many reset requests.');
  await limit(ctx.db, `reset-ip:${net}`, 20, 3600, 'Too many reset requests.');
  if (!user || !canSignIn(user) || !user.recovery_email_verified_at) return;
  // From many places at once: the inbox already holds this many working links, so another would only be a nuisance. Saying so would reveal the account.
  if (!await within(ctx.db, `reset:${key}`, 10, 3600)) return;
  await ctx.db.tx((q) => sendSystemMail(q, user.id, user.recovery_email, 'password_reset'));
  await logEvent(ctx.db, user.id, 'reset_requested', client);
}

/** An account can be suspended while a request is running. */
const OPEN = `status in ('active','closing')`;
const changedUnderneath = () => new AppError(409, 'unavailable', 'This account was just changed. Sign in again.');
const usedLink = () => new AppError(400, 'link_expired', 'This link has expired or was already used. Ask for a new one.');

export async function resetWithToken(ctx: Ctx, token: string, password: string, client: Client) {
  const [row] = await ctx.db.query(
    `select u.* from tokens t join users u on u.id = t.user_id where t.token_hash = $1 and t.kind = 'password_reset' and t.expires_at > now() and u.status in ('active','closing')`, [hashToken(token)]);
  if (!row) throw usedLink();
  checkPassword(password, row.username);
  return setPassword(ctx, row.id, password, client, 'password_reset', { claim: token });
}

export async function resetWithKey(ctx: Ctx, identifier: string, recoveryKey: string, password: string, client: Client) {
  const { user, key } = await findAccount(ctx.db, identifier);
  // The key is far too long to guess, so there is no limit that strangers could use up for the holder.
  await limit(ctx.db, `recover-key:${key}:${networkOf(client.ip)}`, 5, 3600, 'Too many recovery attempts.');
  await limit(ctx.db, `recover-ip:${networkOf(client.ip)}`, 20, 3600, 'Too many recovery attempts.');
  if (!user?.recovery_key_hash || !canSignIn(user) || hashToken(normalizeKey(recoveryKey)) !== user.recovery_key_hash) {
    throw new AppError(400, 'bad_key', "That address and recovery key don't match. Check both and try again.", 'recoveryKey');
  }
  checkPassword(password, user.username);
  return setPassword(ctx, user.id, password, client, 'password_reset');
}

/** Sets the password, signs out everywhere (except `keepSession`) and rotates the recovery key after a reset. */
export async function setPassword(ctx: Ctx, userId: string, password: string, client: Client, kind: 'password_reset' | 'password_changed', opts: { keepSession?: string; claim?: string } = {}) {
  const hash = await hashPassword(password);
  const newKey = kind === 'password_reset' ? newReadableKey(5) : null;
  await ctx.db.tx(async (q) => {
    // Spending the link and changing the password happen together, so one link can't be used twice at once.
    if (opts.claim && !(await q.query('delete from tokens where token_hash = $1 and expires_at > now() returning user_id', [hashToken(opts.claim)])).length) throw usedLink();
    const [done] = await q.query(`update users set password_hash = $2, recovery_key_hash = coalesce($3, recovery_key_hash) where id = $1 and ${OPEN} returning id`,
      [userId, hash, newKey && hashToken(normalizeKey(newKey))]);
    if (!done) throw changedUnderneath();
    await q.query('delete from sessions where user_id = $1 and ($2::uuid is null or id <> $2::uuid)', [userId, opts.keepSession ?? null]);
    await q.query('delete from tokens where user_id = $1', [userId]);
    await q.query('delete from recovery_requests where user_id = $1', [userId]);
    await logEvent(q, userId, kind, client);
    await notifyInside(q, userId, 'security', 'Your password was changed', [
      `Your Tomex password was changed from ${describeDevice(client.userAgent)}. Other devices have been signed out.`,
      "If this wasn't you, use your recovery key to take the account back.",
    ]);
  });
  return { recoveryKey: newKey };
}

export async function requirePassword(ctx: Ctx, viewer: Viewer, password: string) {
  await limit(ctx.db, `confirm:${viewer.id}`, 10, 900, 'Too many attempts.');
  if (!(await verifyPassword(password, viewer.password_hash))) throw new AppError(403, 'bad_password', "That isn't your current password.", 'currentPassword');
  await clearLimit(ctx.db, `confirm:${viewer.id}`);
}

export async function updateRecovery(ctx: Ctx, viewer: Viewer, email: string | null, client: Client) {
  if (email && localKey(email) === viewer.username_key) throw new AppError(400, 'invalid', "Use an address other than this one, so you can reach it when you're locked out.", 'recoveryEmail');
  await ctx.db.tx(async (q) => {
    const changed = (email ?? '') !== (viewer.recovery_email ?? '');
    const [done] = await q.query(`update users set recovery_email = $2, recovery_email_verified_at = case when $3 then null else recovery_email_verified_at end where id = $1 and ${OPEN} returning id`,
      [viewer.id, email, changed]);
    if (!done) throw changedUnderneath();
    if (changed) {
      await q.query(`delete from tokens where user_id = $1 and kind in ('verify_recovery','password_reset','two_step_start','two_step_cancel')`, [viewer.id]);
      await q.query('delete from recovery_requests where user_id = $1', [viewer.id]);
      await notifyInside(q, viewer.id, 'security', 'Your recovery email was changed', [email ? `Your recovery email is now ${email}. Confirm it from that inbox to use it.` : 'Your recovery email was removed.']);
      // The old address hears about it too: whoever took over a mailbox would change this first, and could delete the notice inside it.
      if (viewer.recovery_email && viewer.recovery_email_verified_at) await sendSystemMail(q, viewer.id, viewer.recovery_email, 'recovery_changed');
    }
    if (email && (changed || !viewer.recovery_email_verified_at)) await sendSystemMail(q, viewer.id, email, 'verify_recovery');
    await logEvent(q, viewer.id, 'recovery_updated', client);
  });
}

export async function rotateRecoveryKey(ctx: Ctx, viewer: Viewer, client: Client) {
  const key = newReadableKey(5);
  const [done] = await ctx.db.query(`update users set recovery_key_hash = $2 where id = $1 and ${OPEN} returning id`, [viewer.id, hashToken(normalizeKey(key))]);
  if (!done) throw changedUnderneath();
  await logEvent(ctx.db, viewer.id, 'recovery_key_replaced', client);
  return key;
}

// --- Two-step sign-in ---

export async function beginTotp(ctx: Ctx, viewer: Viewer) {
  if (viewer.totp_enabled_at) throw new AppError(409, 'already_on', 'Two-step sign-in is already on.');
  const secret = newTotpSecret();
  const [done] = await ctx.db.query('update users set totp_secret_enc = $2, totp_last_step = 0 where id = $1 and totp_enabled_at is null and password_hash = $3 returning id', [viewer.id, encryptField(secret), viewer.password_hash]);
  if (!done) throw changedUnderneath();
  const label = encodeURIComponent(`Tomex:${addressOf(viewer.username)}`);
  return { secret, uri: `otpauth://totp/${label}?secret=${secret}&issuer=Tomex` };
}

export async function enableTotp(ctx: Ctx, viewer: Viewer, code: string, client: Client) {
  if (viewer.totp_enabled_at || !viewer.totp_secret_enc) throw new AppError(409, 'not_started', 'Start setup again to get a new code.');
  await limit(ctx.db, `code:${viewer.id}`, 8, 900, 'Too many codes tried.');
  const step = matchTotp(decryptField(viewer.totp_secret_enc), code.replace(/\s/g, ''), 0);
  if (step === null) throw new AppError(400, 'bad_code', "That code didn't match. Check your phone's clock is set automatically, then try the next code.", 'code');
  return ctx.db.tx(async (q) => {
    const [done] = await q.query('update users set totp_enabled_at = now(), totp_last_step = $2 where id = $1 and totp_secret_enc = $3 returning id', [viewer.id, step, viewer.totp_secret_enc]);
    if (!done) throw changedUnderneath();
    const codes = await writeCodes(q, viewer.id);
    // Anything signed in with a password alone has to come back with a code.
    await q.query('delete from sessions where user_id = $1 and id <> $2', [viewer.id, viewer.session_id]);
    await logEvent(q, viewer.id, 'two_step_on', client);
    await notifyInside(q, viewer.id, 'security', 'Two-step sign-in is on', ["Signing in now needs your password and a code from your authenticator app. Keep your backup codes somewhere you can reach without your phone."]);
    return codes;
  });
}

async function writeCodes(q: Queryable, userId: string) {
  const codes = Array.from({ length: 10 }, () => newReadableKey(2));
  await q.query('delete from backup_codes where user_id = $1', [userId]);
  for (const c of codes) await q.query('insert into backup_codes values ($1,$2)', [userId, hashToken(normalizeKey(c))]);
  return codes;
}

/** A password alone isn't enough to touch two-step sign-in, or stealing the password would undo the second step. */
async function requireCode(ctx: Ctx, viewer: Viewer, code: string) {
  if (!viewer.totp_enabled_at) throw new AppError(409, 'not_on', 'Two-step sign-in is off.');
  await limit(ctx.db, `code:${viewer.id}`, 8, 900, 'Too many codes tried.');
  await spendCode(ctx.db, viewer, code);
  await clearLimit(ctx.db, `code:${viewer.id}`);
}

export async function replaceBackupCodes(ctx: Ctx, viewer: Viewer, code: string, client: Client) {
  await requireCode(ctx, viewer, code);
  return ctx.db.tx(async (q) => {
    const codes = await writeCodes(q, viewer.id);
    await logEvent(q, viewer.id, 'backup_codes_replaced', client);
    await notifyInside(q, viewer.id, 'security', 'Your backup codes were replaced', ["The old ones no longer work. If you didn't do this, change your password now."]);
    return codes;
  });
}

export async function disableTotp(ctx: Ctx, viewer: Viewer, client: Client, code: string) {
  await requireCode(ctx, viewer, code);
  await dropTwoStep(ctx, viewer.id, client);
}

/** "asked": the delayed request that allows this. It is spent here, so a request called off a moment ago changes nothing. */
async function dropTwoStep(ctx: Ctx, userId: string, client: Client, asked?: string) {
  await ctx.db.tx(async (q) => {
    const spent = await q.query('delete from recovery_requests where user_id = $1 and ($2::uuid is null or ready_at <= now()) returning user_id', [userId, asked ?? null]);
    const [done] = !asked || spent.length ? await q.query(`update users set totp_enabled_at = null, totp_secret_enc = null, totp_last_step = 0 where id = $1 and totp_enabled_at is not null and ${OPEN} returning id`, [userId]) : [];
    if (!done) throw changedUnderneath();
    await q.query('delete from backup_codes where user_id = $1', [userId]);
    await logEvent(q, userId, asked ? 'two_step_recovered' : 'two_step_off', client);
    await notifyInside(q, userId, 'security', 'Two-step sign-in is off', ["Your account now needs only a password. If you didn't do this, change your password now."]);
  });
}

// --- Lost phone and lost codes ---

/**
 * The slow way back for someone who has lost their phone and every backup code. It takes the password, the recovery key and
 * the recovery inbox together, then waits, while the account and that inbox are warned and can call it off.
 * Nobody at Tomex can do it for them, or make it quicker.
 */
export const WAIT_DAYS = 3, WINDOW_DAYS = 7;

export async function askTwoStepOff(ctx: Ctx, ticket: string, recoveryKey: string, client: Client) {
  const [user] = await ctx.db.query(`select u.* from tokens t join users u on u.id = t.user_id where t.token_hash = $1 and t.kind = 'login_2fa' and t.expires_at > now()`, [hashToken(ticket)]);
  if (!user) throw new AppError(401, 'ticket_expired', 'This sign-in took too long. Enter your password again.');
  await limit(ctx.db, `recover-key:${user.username_key}:${networkOf(client.ip)}`, 5, 3600, 'Too many recovery attempts.');
  if (hashToken(normalizeKey(recoveryKey)) !== user.recovery_key_hash) throw new AppError(400, 'bad_key', "That isn't the recovery key for this account.", 'recoveryKey');
  if (!user.recovery_email_verified_at) throw new AppError(409, 'no_recovery_email', 'This account has no confirmed recovery email, so two-step sign-in can only be passed with the app or a backup code. Tomex can’t turn it off for you, because it has no way to tell you from someone who stole your password.');
  await ctx.db.tx((q) => sendSystemMail(q, user.id, user.recovery_email, 'two_step_start'));
  await logEvent(ctx.db, user.id, 'two_step_recovery_asked', client);
}

export async function startTwoStepOff(ctx: Ctx, token: string, client: Client) {
  return ctx.db.tx(async (q) => {
    const [row] = await q.query(`delete from tokens where token_hash = $1 and kind = 'two_step_start' and expires_at > now() returning user_id`, [hashToken(token)]);
    const [user] = row ? await q.query(`select id, recovery_email from users where id = $1 and totp_enabled_at is not null and recovery_email_verified_at is not null and ${OPEN}`, [row.user_id]) : [];
    if (!user) throw usedLink();
    // Asking again doesn't start the wait afresh, and doesn't shorten it.
    await q.query('delete from recovery_requests where user_id = $1 and expires_at <= now()', [user.id]);
    await q.query(`insert into recovery_requests (user_id, ready_at, expires_at) values ($1, now() + make_interval(days => $2), now() + make_interval(days => $3)) on conflict do nothing`, [user.id, WAIT_DAYS, WAIT_DAYS + WINDOW_DAYS]);
    const [asked] = await q.query('select ready_at from recovery_requests where user_id = $1', [user.id]);
    await logEvent(q, user.id, 'two_step_recovery_started', client);
    await notifyInside(q, user.id, 'security', 'Two-step sign-in will be turned off in 3 days', [
      `Someone with your password, your recovery key and access to your recovery inbox asked to turn it off, from ${describeDevice(client.userAgent)}.`,
      "If this wasn't you, open Account, then Security, and choose Keep two-step sign-in on. Then change your password and replace your recovery key.",
    ]);
    await sendSystemMail(q, user.id, user.recovery_email, 'two_step_cancel');
    return { readyAt: asked!.ready_at as Date };
  });
}

async function callOff(q: Queryable, userId: string, client: Client) {
  const gone = await q.query('delete from recovery_requests where user_id = $1 returning user_id', [userId]);
  await q.query(`delete from tokens where user_id = $1 and kind in ('two_step_start','two_step_cancel')`, [userId]);
  if (gone.length) await logEvent(q, userId, 'two_step_recovery_cancelled', client);
  return gone.length > 0;
}
export const keepTwoStep = (ctx: Ctx, viewer: Viewer, client: Client) => ctx.db.tx((q) => callOff(q, viewer.id, client));
export async function cancelTwoStepOff(ctx: Ctx, token: string, client: Client) {
  const [row] = await ctx.db.query(`select user_id from tokens where token_hash = $1 and kind = 'two_step_cancel' and expires_at > now()`, [hashToken(token)]);
  if (!row || !(await ctx.db.tx((q) => callOff(q, row.user_id, client)))) throw new AppError(400, 'link_expired', 'There is nothing left to cancel. The request was already called off or has ended.');
}

// --- Closing an account ---

export async function closeAccount(ctx: Ctx, viewer: Viewer, client: Client) {
  await ctx.db.tx(async (q) => {
    await q.query(`update users set status = 'closing', close_after = now() + make_interval(days => $2) where id = $1`, [viewer.id, CLOSE_DAYS]);
    await q.query('delete from sessions where user_id = $1', [viewer.id]);
    await logEvent(q, viewer.id, 'account_closing', client);
  });
}

/** Erases accounts whose grace period has ended and retires their addresses for good. */
export async function purgeClosed(ctx: Ctx) {
  await ctx.db.tx(async (q) => {
    const gone = await q.query(`delete from users where status = 'closing' and close_after < now() returning username_key, photo_key`);
    for (const u of gone) {
      await q.query('insert into retired_usernames (username_key) values ($1) on conflict do nothing', [u.username_key]);
      if (u.photo_key) await q.query('insert into blob_garbage (storage_key) values ($1) on conflict do nothing', [u.photo_key]);
    }
  });
}
