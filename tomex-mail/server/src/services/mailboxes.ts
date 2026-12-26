/**
 * Mailboxes at an outside provider, each belonging to one Tomex account. Tomex gives each a random password by itself, encrypts it,
 * and never gives it out: not to the browser, not in a log, not to its own holder.
 */
import type { ImapFlow } from 'imapflow';
import type { Client, Ctx, Viewer } from '../context.ts';
import type { Queryable } from '../db/index.ts';
import { addressOf } from '../lib/address.ts';
import { decryptField, encryptField } from '../lib/crypto.ts';
import { AppError, notFound } from '../lib/errors.ts';
import { HostingError } from '../lib/hosting.ts';
import { fault } from '../lib/log.ts';
import { openImap, ProviderError, responds, testLogin, type Login } from '../lib/provider.ts';
import { limit } from '../lib/ratelimit.ts';
import { accountKey, checkUsername, logEvent } from './accounts.ts';
import { makeAddress, renewLogin } from './addresses.ts';

export const MAX_MAILBOXES = 50;
const boundTo = (id: string) => `mailbox:${id}`;

/** The owner's mailboxes, the last opened first. */
export const mailboxesOf = (q: Queryable, owner: string) => q.query(
  `select b.user_id, b.address, b.status, b.problem, b.importing, b.synced_at, b.created_at, u.first_name, u.last_name from mailboxes b join users u on u.id = b.user_id where b.owner_id = $1 order by b.opened_at desc, b.address`, [owner]);

/** The mailbox a page was opened for, and only if it belongs to the person who is signed in. */
export async function mailboxFor(q: Queryable, owner: Viewer, key: string): Promise<Viewer | null> {
  const rows = await q.query(
    `select u.*, p.storage_bytes, p.daily_send_limit, p.max_labels, p.max_rules, b.owner_id, b.status as mailbox_status, b.problem as mailbox_problem, b.importing, b.synced_at
     from mailboxes b join users u on u.id = b.user_id join plans p on p.id = u.plan_id
     where b.owner_id = $1 and starts_with(replace(u.id::text, '-', ''), $2)`, [owner.id, key]);
  const row = rows.find((r) => accountKey(r.id) === key);
  return row ? { ...row, session_id: owner.session_id } as Viewer : null;
}

/** Writes a mailbox down as the account's. Runs inside the step that makes the address theirs. */
export async function connect(q: Queryable, owner: string, login: Login, client: Client): Promise<string> {
  // A new mailbox takes its looks from the one used last, and its name from the address until its holder gives it one.
  const [like] = await q.query('select u.prefs from mailboxes b join users u on u.id = b.user_id where b.owner_id = $1 order by b.opened_at desc limit 1', [owner]);
  // No password, no recovery key: this row can never be signed in to. A username can't hold an @, so it can't clash with one.
  const [user] = await q.query(`insert into users (username, username_key, first_name, last_name, prefs) values ($1,$1,$2,'',$3::jsonb) returning id`, [login.address, login.address.split('@')[0], JSON.stringify(like?.prefs ?? {})]);
  await q.query('insert into mailboxes (user_id, owner_id, address, secret_enc) values ($1,$2,$3,$4)', [user!.id, owner, login.address, encryptField(login.password, boundTo(user!.id))]);
  await logEvent(q, owner, 'mailbox_connected', client, login.address);
  return accountKey(user!.id);
}

/** Makes one more address for an account that is signed in, or brings back one it removed. */
export async function addMailbox(ctx: Ctx, owner: Viewer, username: string, client: Client): Promise<{ key: string }> {
  const address = addressOf(username.trim().toLowerCase());
  const full = async (q: Queryable) => { if ((await mailboxesOf(q, owner.id)).length >= MAX_MAILBOXES) throw new AppError(409, 'full', `An account can have ${MAX_MAILBOXES} addresses. Remove one first.`); };
  const save = async (q: Queryable, login: Login) => {
    await q.query('select 1 from users where id = $1 for update', [owner.id]);
    await full(q);
    return { owner: owner.id, answer: { key: await connect(q, owner.id, login, client) } };
  };
  await full(ctx.db);
  await limit(ctx.db, `add:${owner.id}`, 40, 86_400, 'You’ve added many addresses today.');
  if ((await removedAddresses(ctx.db, owner.id)).includes(address)) {
    try { return (await renewLogin(ctx, address, save)).answer; } catch (err: any) {
      if (err.code === '23505') throw new AppError(409, 'taken', `${address} is already here.`, 'username');
      throw away(err);
    }
  }
  const check = await checkUsername(ctx.db, username);
  if (!check.available) throw new AppError(409, check.reason!, check.message, 'username');
  return makeAddress(ctx, address, save);
}
/** Addresses the account took out of Tomex. Their mail is still kept, and nobody else can have them. */
export const removedAddresses = async (q: Queryable, owner: string): Promise<string[]> =>
  (await q.query(`select a.address from addresses a where a.owner_id = $1 and a.state = 'live' and not exists (select 1 from mailboxes b where b.address = a.address) order by a.address`, [owner])).map((r) => r.address);

const away = (err: unknown) => {
  if (!(err instanceof HostingError || err instanceof ProviderError)) return err;
  if (err instanceof ProviderError && err.kind === 'sign_in') return new AppError(503, 'settling', 'The mail server hasn’t taken this mailbox’s new password yet. Your mail is safe there. Try again in a few minutes.');
  fault('imap', err);
  return new AppError(503, 'mail_server_away', 'The mail server didn’t let Tomex reconnect this mailbox. Your mail is safe there. Try again in a few minutes.');
};

const own = async (q: Queryable, owner: Viewer, id: string) => (await q.query('select * from mailboxes where user_id = $1 and owner_id = $2', [id, owner.id]))[0] ?? (() => { throw notFound('That mailbox'); })();

/** Tries the sign-in Tomex has, and gets a new one when the provider no longer accepts it. */
export async function reconnect(ctx: Ctx, owner: Viewer, id: string, client: Client) {
  const box = await own(ctx.db, owner, id);
  // The provider blocks Tomex for everyone after a few refused sign-ins, so this stops well before.
  await limit(ctx.db, `connect:${owner.id}`, 12, 900, 'Too many tries at reconnecting.');
  const save = (q: Queryable, login: Login) => q.query(`update mailboxes set secret_enc = $2, status = 'ok', problem = '', failures = 0, next_sync_at = now() where user_id = $1`, [id, encryptField(login.password, boundTo(id))]);
  const login = { address: box.address, password: decryptField(box.secret_enc, boundTo(id)) };
  try {
    const works = await testLogin(login).then(() => true, (err) => { if (err instanceof ProviderError && err.kind === 'sign_in') return false; throw err; });
    await (works ? save(ctx.db, login) : renewLogin(ctx, box.address, save));
  } catch (err) { throw away(err); }
  letGo(id);
  await logEvent(ctx.db, owner.id, 'mailbox_reconnected', client, box.address);
}

/**
 * Takes a mailbox out of Tomex, with the copy of its mail and its password, which nobody then has. The mailbox itself, and everything in it, stays at the provider.
 * Anything that exists only here stops it once, so that nothing is lost by surprise.
 */
export async function removeMailbox(ctx: Ctx, owner: Viewer, id: string, anyway: boolean, client: Client) {
  const box = await own(ctx.db, owner, id);
  if (box.address === addressOf(owner.username)) throw new AppError(409, 'primary', 'You sign in with this address, so it can’t be removed.');
  await ctx.db.tx(async (q) => {
    await q.query('select 1 from users where id = $1 for update', [id]);
    const [left] = await q.query(
      `select (count(*) filter (where folder = 'outbox'))::int as outbox, (count(*) filter (where folder <> 'outbox' and imap_append))::int as unsaved from messages where user_id = $1`, [id]);
    if (left!.outbox) throw new AppError(409, 'still_sending', 'A message is still waiting to go from this mailbox. Wait for it to leave, or return it to Drafts, then try again.');
    if (left!.unsaved && !anyway) throw new AppError(409, 'only_here', `${left!.unsaved === 1 ? 'One message hasn’t' : `${left!.unsaved} messages haven’t`} been saved to the mail server yet, and would be lost.`);
    await q.query('insert into blob_garbage (storage_key) select photo_key from users where id = $1 and photo_key is not null on conflict do nothing', [id]);
    await q.query('select remove_mailbox($1, $2)', [id, owner.id]);
    await logEvent(q, owner.id, 'mailbox_removed', client, box.address);
  });
  letGo(id);
}

/** Asks for a mailbox to be looked at soon. Does nothing for a mailbox that isn't connected from outside. */
export const nudge = (q: Queryable, id: string) => q.query(`update mailboxes set next_sync_at = least(next_sync_at, now()) where user_id = $1 and status <> 'sign_in' and failures = 0`, [id]);

const WAIT_MINUTES = [1, 2, 5, 10, 15, 30];
/** Writes down why a mailbox can't be used. A refused password ends all further tries until the owner acts. */
export async function markFailure(q: Queryable, id: string, err: ProviderError) {
  if (err.kind === 'sign_in') return q.query(`update mailboxes set status = 'sign_in', problem = $2, tried_at = now() where user_id = $1`, [id, err.message]);
  return q.query(
    `update mailboxes set status = 'unreachable', problem = $2, failures = failures + 1, tried_at = now(),
       next_sync_at = now() + make_interval(mins => ($3::int[])[least(failures + 1, ${WAIT_MINUTES.length})]) where user_id = $1 and status <> 'sign_in'`, [id, err.message, WAIT_MINUTES]);
}

export const needsPassword = (address: string) => new AppError(409, 'reconnect', `${address} is disconnected. Reconnect it under Account, then Mailboxes.`);

/** The one place a mailbox's password is decrypted for use. */
export async function loginFor(q: Queryable, id: string): Promise<Login> {
  const [box] = await q.query('select address, secret_enc, status from mailboxes where user_id = $1', [id]);
  if (!box) throw notFound('That mailbox');
  if (box.status === 'sign_in') throw needsPassword(box.address);
  return { address: box.address, password: decryptField(box.secret_enc, boundTo(id)) };
}

/** Reading a file mustn't wait for a long import, so each mailbox may have one connection for either. */
type Lane = 'sync' | 'files';
interface Line { client?: ImapFlow; turn: Promise<unknown>; idle?: NodeJS.Timeout }
const lines = new Map<string, Line>();
/** Longer than the time between two looks for new mail, so that an open mailbox signs in once and not every minute. */
const KEEP_MS = 90_000;

export function letGo(id?: string) {
  for (const [key, line] of lines) if (!id || key.startsWith(id)) { clearTimeout(line.idle); line.client?.close(); lines.delete(key); }
}

/** Runs work on a mailbox's own signed-in connection, one piece at a time. Each connection is made for one mailbox and never used for another. */
export async function withImap<T>(ctx: Ctx, id: string, lane: Lane, work: (client: ImapFlow) => Promise<T>): Promise<T> {
  const key = `${id}/${lane}`;
  const line = lines.get(key) ?? { turn: Promise.resolve() };
  lines.set(key, line);
  const run = async () => {
    clearTimeout(line.idle);
    for (let attempt = 0; ; attempt++) {
      let kept = line.client?.usable ? line.client : undefined;
      // Asking also makes the server mention what is new in a folder that was left open. No answer means the other side closed the line since.
      if (kept && !(await responds(kept))) { kept.close(); kept = undefined; }
      try {
        if (!kept) line.client = await openImap(await loginFor(ctx.db, id));
        const result = await work(line.client!);
        line.idle = setTimeout(() => { line.client?.close(); line.client = undefined; if (lines.get(key) === line) lines.delete(key); }, KEEP_MS).unref();
        return result;
      } catch (err) {
        if (err instanceof ProviderError) { await markFailure(ctx.db, id, err); throw err; }
        const lost = !line.client?.usable;
        if (lost) { line.client?.close(); line.client = undefined; }
        // Reading a file again does no harm. A sync starts over by itself, from what the provider then says.
        if (lost && kept && lane === 'files' && attempt === 0) continue;
        throw lost && !(err instanceof AppError) ? new ProviderError('unreachable', 'The connection to the mail server was lost.', String((err as any)?.code ?? '')) : err;
      }
    }
  };
  const result = line.turn.then(run, run);
  line.turn = result.catch(() => {});
  return result;
}
