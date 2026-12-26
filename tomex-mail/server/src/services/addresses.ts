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
import { canMake, createMailbox, findMailbox, HostingError, setPassword } from '../lib/hosting.ts';
import { log } from '../lib/log.ts';
import { ProviderError, testLogin, type Login } from '../lib/provider.ts';
import { limit } from '../lib/ratelimit.ts';

/** A day's worth for everyone together, so nobody can run up the bill for the plan all the mailboxes share. */
const NEW_A_DAY = 100;
const boundTo = (address: string) => `address:${address}`;
const taken = (address: string) => new AppError(409, 'taken', `${address} is taken.`, 'username');
/** settling: it exists, and the provider doesn't take its password yet. The page then asks again by itself. */
const unfinished = (address: string, code: 'not_ready' | 'settling' = 'not_ready') => new AppError(503, code, `${address} isn’t ready yet, because the mail server hasn’t finished setting it up. Nothing is lost. Wait a few minutes, then try again with the same address.`);
const wontMake = () => new AppError(503, 'not_made', 'The mail server wouldn’t create this address. Try another one, or try again later.', 'username');
export const paused = () => new AppError(403, 'registration_closed', 'Tomex isn’t creating new addresses at the moment. Existing ones work as usual.');

const problem = (step: string, err: unknown) => log('error', 'mailbox_not_made', { step, error: err instanceof HostingError ? `${err.kind} ${err.code}` : err instanceof ProviderError ? err.kind : (err as Error)?.name });

/**
 * The provider can take about 3 minutes to accept a new password. Asking faster or longer than this risks a block for too many
 * refused sign-ins, and a web request can't wait that long. So this gives up after half a minute, and the page asks again.
 */
export const settling = { waits: [15, 15] };
async function settled(login: Login) {
  for (const wait of settling.waits) {
    try { return await testLogin(login); } catch (err) { if (!(err instanceof ProviderError && err.kind === 'sign_in')) throw err; }
    await new Promise((r) => setTimeout(r, wait * 1000));
  }
  return testLogin(login);
}
const newPassword = () => randomBytes(30).toString('base64url');

/**
 * Gives a mailbox that belongs to someone a new password, and makes sure it works. The password is written down before the
 * provider hears of it, so stopping halfway is picked up by the next try. `save` stores it, in the step that ends that.
 */
export async function renewLogin<T>(ctx: Ctx, address: string, save: (q: Queryable, login: Login) => Promise<T>): Promise<T> {
  const [row] = await ctx.db.query(
    `update addresses a set secret_enc = coalesce(a.secret_enc, $2) from (select secret_enc from addresses where address = $1) was
     where address = $1 and state = 'live' returning a.secret_enc, was.secret_enc is not null as begun`, [address, encryptField(newPassword(), boundTo(address))]);
  if (!row) throw new HostingError('refused', 'no such address');
  const login = { address, password: decryptField(row.secret_enc, boundTo(address)) };
  // One that was already on its way may work by now. Setting it again could make the wait start over.
  const works = row.begun && await testLogin(login).then(() => true, (err) => { if (err instanceof ProviderError && err.kind === 'sign_in') return false; throw err; });
  if (!works) { await setPassword(address, login.password); await settled(login); }
  return ctx.db.tx(async (q) => { const result = await save(q, login); await q.query('update addresses set secret_enc = null where address = $1', [address]); return result; });
}

/** Is it held by someone, or being made for someone at this moment? */
export const addressHeld = async (q: Queryable, address: string) =>
  (await q.query(`select 1 from addresses where address = $1 and (state in ('live','deleted') or busy_until > now())`, [address])).length > 0;

/** `save` writes the account or mailbox down, in the same step that makes the address theirs. It gives back whose it is, and an answer. */
export async function makeAddress<T>(ctx: Ctx, address: string, save: (q: Queryable, login: Login) => Promise<{ owner: string; answer: T }>): Promise<T> {
  if (!canMake()) throw paused();
  // Only one person at a time gets past here with an address. The time limit lets someone carry on after a crash.
  const [row] = await ctx.db.query(
    `insert into addresses (address, secret_enc, busy_until) values ($1, $2, now() + interval '3 minutes')
     on conflict (address) do update set busy_until = excluded.busy_until where addresses.state in ('asked','made') and (addresses.busy_until is null or addresses.busy_until < now())
     returning *, (xmax = 0) as fresh`, [address, encryptField(newPassword(), boundTo(address))]);
  if (!row) throw taken(address);
  const forget = () => ctx.db.query(`delete from addresses where address = $1 and state = 'asked'`, [address]);
  try {
    const login = { address, password: decryptField(row.secret_enc, boundTo(address)) };
    if (row.state === 'asked') {
      // Trying again for the same address isn't one more.
      if (row.fresh) await limit(ctx.db, 'new-addresses', NEW_A_DAY, 86_400, 'Tomex has created as many addresses as it can for today.').catch(async (err) => { await forget(); throw err; });
      try { await createMailbox(address, login.password); } catch (err) {
        if (!(err instanceof HostingError)) throw err;
        problem('mailbox', err);
        // The key was turned down: nothing was made now, but an earlier try may have been. Only the operator can put that right.
        if (err.key) { if (row.fresh) await forget(); throw paused(); }
        // The provider's answer doesn't say why, and sometimes there is none. What counts is whether the mailbox is there, and whose it is.
        const there = await findMailbox(address);
        if (!there && err.kind === 'refused') { await forget(); throw wontMake(); }
        if (!there) throw unfinished(address);
        if (!there.madeWith(login.password)) { await forget(); throw taken(address); }
      }
      await ctx.db.query(`update addresses set state = 'made' where address = $1`, [address]);
    }
    await settled(login);
    try {
      return await ctx.db.tx(async (q) => {
        const { owner, answer } = await save(q, login);
        await q.query(`update addresses set state = 'live', owner_id = $2, secret_enc = null, busy_until = null where address = $1`, [address, owner]);
        return answer;
      });
    } catch (err: any) { throw err.code === '23505' ? taken(address) : err; }
  } catch (err) {
    await ctx.db.query('update addresses set busy_until = null where address = $1', [address]).catch(() => {});
    if (err instanceof HostingError || err instanceof ProviderError) { problem('sign-in', err); throw unfinished(address, err instanceof ProviderError && err.kind === 'sign_in' ? 'settling' : 'not_ready'); }
    throw err;
  }
}
