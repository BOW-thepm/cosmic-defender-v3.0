/**
 * Mailboxes at an outside provider, connected to the one owner of a personal Tomex. The app password is encrypted the moment it
 * has been tried, and nothing gives it out again: not to the browser, not in a log.
 */
import type { ImapFlow } from 'imapflow';
import { config } from '../config.ts';
import type { Client, Ctx, Viewer } from '../context.ts';
import type { Queryable } from '../db/index.ts';
import { decryptField, encryptField } from '../lib/crypto.ts';
import { AppError, notFound } from '../lib/errors.ts';
import { openImap, ProviderError, responds, testLogin, type Login } from '../lib/provider.ts';
import { limit } from '../lib/ratelimit.ts';
import { accountKey, logEvent } from './accounts.ts';

export const MAX_MAILBOXES = 50;
const boundTo = (id: string) => `mailbox:${id}`;

export const ownerId = async (q: Queryable): Promise<string | null> => (await q.query('select user_id from owner'))[0]?.user_id ?? null;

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

const wrong = (err: unknown) => {
  if (!(err instanceof ProviderError)) throw err;
  throw err.kind === 'sign_in'
    ? new AppError(400, 'bad_app_password', `${err.message} Use an app password made for this address, not your ${config.personal!.provider} password, and make sure both IMAP and SMTP are ticked for it.`, 'appPassword')
    : new AppError(503, 'provider_away', `${err.message} Nothing was saved.`);
};
/** People paste them with the spaces they are shown with. */
const tidyPassword = (p: string) => p.replace(/\s+/g, '');
/** The provider blocks this computer for everyone after a few wrong passwords, so Tomex stops well before. */
const guard = (ctx: Ctx, owner: Viewer) => limit(ctx.db, `connect:${owner.id}`, 6, 900, 'Too many tries at connecting.');

export async function addMailbox(ctx: Ctx, owner: Viewer, input: { address: string; appPassword: string; firstName: string; lastName: string }, client: Client): Promise<{ key: string }> {
  const address = input.address.toLowerCase(), password = tidyPassword(input.appPassword);
  const mine = await mailboxesOf(ctx.db, owner.id);
  const again = () => new AppError(409, 'already_connected', `${address} is already connected.`, 'address');
  if (mine.some((m) => m.address === address)) throw again();
  if (mine.length >= MAX_MAILBOXES) throw new AppError(409, 'full', `You can connect ${MAX_MAILBOXES} mailboxes. Remove one first.`);
  await guard(ctx, owner);
  await testLogin({ address, password }).catch(wrong);
  try {
    return await ctx.db.tx(async (q) => {
      // A new mailbox looks like the one used last.
      const [like] = mine.length ? await q.query('select prefs from users where id = $1', [mine[0]!.user_id]) : [];
      // No password, no recovery key: this row can never be signed in to. A username can't hold an @, so it can't clash with one.
      const [user] = await q.query('insert into users (username, username_key, first_name, last_name, prefs, terms_accepted_at) values ($1,$1,$2,$3,$4::jsonb,now()) returning id', [address, input.firstName, input.lastName, JSON.stringify(like?.prefs ?? {})]);
      await q.query('insert into mailboxes (user_id, owner_id, address, secret_enc) values ($1,$2,$3,$4)', [user!.id, owner.id, address, encryptField(password, boundTo(user!.id))]);
      await logEvent(q, owner.id, 'mailbox_connected', client, address);
      return { key: accountKey(user!.id) };
    });
  } catch (err: any) {
    if (err.code === '23505') throw again();
    throw err;
  }
}

const own = async (q: Queryable, owner: Viewer, id: string) => (await q.query('select * from mailboxes where user_id = $1 and owner_id = $2', [id, owner.id]))[0] ?? (() => { throw notFound('That mailbox'); })();

/** A new app password, or the old one tried once more when none is given. */
export async function reconnect(ctx: Ctx, owner: Viewer, id: string, appPassword: string | undefined, client: Client) {
  const box = await own(ctx.db, owner, id);
  await guard(ctx, owner);
  const password = appPassword ? tidyPassword(appPassword) : decryptField(box.secret_enc, boundTo(id));
  await testLogin({ address: box.address, password }).catch(wrong);
  letGo(id);
  await ctx.db.query(`update mailboxes set secret_enc = $2, status = 'ok', problem = '', failures = 0, next_sync_at = now() where user_id = $1`, [id, encryptField(password, boundTo(id))]);
  if (appPassword) await logEvent(ctx.db, owner.id, 'mailbox_reconnected', client, box.address);
}

/**
 * Takes a mailbox out of Tomex, with the copy of its mail and its app password. The mailbox itself, and everything in it, stays at the provider.
 * Anything that exists only here stops it once, so that nothing is lost by surprise.
 */
export async function removeMailbox(ctx: Ctx, owner: Viewer, id: string, anyway: boolean, client: Client) {
  const box = await own(ctx.db, owner, id);
  await ctx.db.tx(async (q) => {
    await q.query('select 1 from users where id = $1 for update', [id]);
    const [left] = await q.query(
      `select (count(*) filter (where folder = 'outbox'))::int as outbox, (count(*) filter (where folder <> 'outbox' and imap_append))::int as unsaved from messages where user_id = $1`, [id]);
    if (left!.outbox) throw new AppError(409, 'still_sending', 'A message is still waiting to go from this mailbox. Wait for it to leave, or return it to Drafts, then try again.');
    if (left!.unsaved && !anyway) throw new AppError(409, 'only_here', `${left!.unsaved === 1 ? 'One message hasn’t' : `${left!.unsaved} messages haven’t`} been saved to ${config.personal!.provider} yet, and would be lost.`);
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

export const needsPassword = (address: string) => new AppError(409, 'reconnect', `${config.personal!.provider} no longer accepts the app password for ${address}. Reconnect the mailbox under Account, then Mailboxes.`);

/** The one place an app password is decrypted for use. */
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
const KEEP_MS = 45_000;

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
        throw lost && !(err instanceof AppError) ? new ProviderError('unreachable', `The connection to ${config.personal!.provider} was lost.`, String((err as any)?.code ?? '')) : err;
      }
    }
  };
  const result = line.turn.then(run, run);
  line.turn = result.catch(() => {});
  return result;
}
