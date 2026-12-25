/**
 * Makes a real mailbox for an address, then hands over its sign-in. Nothing is reported as done until the provider has made the
 * mailbox and accepted that sign-in for reading and for sending. Stopping at any point leaves a record, and asking again for the
 * same address carries on from there.
 */
import { randomBytes } from 'node:crypto';
import type { Ctx } from '../context.ts';
import type { Queryable } from '../db/index.ts';
import { decryptField, encryptField } from '../lib/crypto.ts';
import { AppError } from '../lib/errors.ts';
import { canMake, createAppPassword, createMailbox, dropAppPassword, HostingError, mailboxExists } from '../lib/hosting.ts';
import { log } from '../lib/log.ts';
import { openImap, ProviderError, testLogin, type Login } from '../lib/provider.ts';
import { limit } from '../lib/ratelimit.ts';

/** A day's worth for everyone together, so nobody can run up the bill for the plan all the mailboxes share. */
const NEW_A_DAY = 100;
const boundTo = (address: string) => `address:${address}`;
const taken = (address: string) => new AppError(409, 'taken', `${address} is taken.`, 'username');
const unfinished = (address: string) => new AppError(503, 'not_ready', `${address} isn’t ready yet, because the mail server didn’t finish setting it up. Nothing is lost. Wait a minute, then try again with the same address.`);
const wontMake = () => new AppError(503, 'not_made', 'The mail server wouldn’t create this address. Try another one, or try again later.', 'username');
export const paused = () => new AppError(403, 'registration_closed', 'Tomex isn’t creating new addresses at the moment. Existing ones work as usual.');

const problem = (step: string, err: unknown) => log('error', 'mailbox_not_made', { step, error: err instanceof HostingError ? `${err.kind} ${err.code}` : err instanceof ProviderError ? err.kind : (err as Error)?.name });

/** It can take the provider a moment to know a new mailbox or password everywhere, so a refusal counts only once it has been repeated. */
async function settled<T>(signIn: () => Promise<T>): Promise<T> {
  for (const wait of [1, 2, 4, 8]) {
    try { return await signIn(); } catch (err) { if (!(err instanceof ProviderError && err.kind === 'sign_in')) throw err; }
    await new Promise((r) => setTimeout(r, wait * 1000));
  }
  return signIn();
}
/** Gets a sign-in for a mailbox that exists, and makes sure it works. */
export async function freshLogin(address: string): Promise<Login> {
  const login = { address, password: await createAppPassword(address) };
  try { await settled(() => testLogin(login)); return login; } catch (err) { await dropAppPassword(address, login.password); throw err; }
}

/** Is it held by someone, or being made for someone at this moment? */
export const addressHeld = async (q: Queryable, address: string) =>
  (await q.query(`select 1 from addresses where address = $1 and (state = 'live' or busy_until > now())`, [address])).length > 0;

/** `save` writes the account or mailbox down, in the same step that makes the address theirs. It gives back whose it is, and an answer. */
export async function makeAddress<T>(ctx: Ctx, address: string, save: (q: Queryable, login: Login) => Promise<{ owner: string; answer: T }>): Promise<T> {
  if (!canMake()) throw paused();
  await limit(ctx.db, 'new-addresses', NEW_A_DAY, 86_400, 'Tomex has created as many addresses as it can for today.');
  // Only one person at a time gets past here with an address. The time limit lets someone carry on after a crash.
  const [row] = await ctx.db.query(
    `insert into addresses (address, secret_enc, busy_until) values ($1, $2, now() + interval '3 minutes')
     on conflict (address) do update set busy_until = excluded.busy_until where addresses.state <> 'live' and (addresses.busy_until is null or addresses.busy_until < now())
     returning *, (xmax = 0) as fresh`, [address, encryptField(randomBytes(30).toString('base64url'), boundTo(address))]);
  if (!row) throw taken(address);
  const forget = () => ctx.db.query(`delete from addresses where address = $1 and state = 'asked'`, [address]);
  try {
    if (row.state === 'asked') {
      const password = decryptField(row.secret_enc, boundTo(address));
      try { await createMailbox(address, password); } catch (err) {
        if (!(err instanceof HostingError)) throw err;
        problem('mailbox', err);
        if (err.kind === 'away') throw unfinished(address);
        if (!(await mailboxExists(address))) { await forget(); throw wontMake(); }
        // It is there already. After an earlier try that got no answer it may be ours, and then it opens with the password only Tomex knows.
        if (row.fresh) { await forget(); throw taken(address); }
        const client = await settled(() => openImap({ address, password })).catch((e) => { throw e instanceof ProviderError && e.kind === 'sign_in' ? taken(address) : e; });
        await client.logout().catch(() => client.close());
      }
      await ctx.db.query(`update addresses set state = 'made' where address = $1`, [address]);
    }
    const login = await freshLogin(address);
    try {
      return await ctx.db.tx(async (q) => {
        const { owner, answer } = await save(q, login);
        await q.query(`update addresses set state = 'live', owner_id = $2, secret_enc = null, busy_until = null where address = $1`, [address, owner]);
        return answer;
      });
    } catch (err: any) { await dropAppPassword(address, login.password); throw err.code === '23505' ? taken(address) : err; }
  } catch (err) {
    await ctx.db.query('update addresses set busy_until = null where address = $1', [address]).catch(() => {});
    if (err instanceof HostingError || err instanceof ProviderError) { problem('sign-in', err); throw unfinished(address); }
    throw err;
  }
}
