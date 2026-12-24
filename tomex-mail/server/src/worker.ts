import type { Ctx } from './context.ts';
import { purgeClosed } from './services/accounts.ts';
import { deliverExternal, dispatchDue } from './services/delivery.ts';

export const TRASH_DAYS = 30;

export async function sweep(ctx: Ctx) {
  await purgeClosed(ctx);
  await ctx.db.query(`delete from messages where folder in ('trash','spam') and trashed_at < now() - interval '${TRASH_DAYS} days'`);
  await ctx.db.query('delete from sessions where expires_at < now()');
  await ctx.db.query('delete from tokens where expires_at < now()');
  await ctx.db.query('delete from rate_limits where resets_at < now()');
  await ctx.db.query(`delete from inbound_log where created_at < now() - interval '30 days'`);
  // A delivered attachment shares its bytes with the sender's copy, so bytes go only when no row points at them.
  for (const { storage_key } of await ctx.db.query('select storage_key from blob_garbage limit 500')) {
    const [used] = await ctx.db.query('select 1 from attachments where storage_key = $1 limit 1', [storage_key]);
    if (!used) await ctx.blobs.remove(storage_key);
    await ctx.db.query('delete from blob_garbage where storage_key = $1', [storage_key]);
  }
}

export function startWorker(ctx: Ctx) {
  let stopped = false;
  const loop = async (work: () => Promise<unknown>, everyMs: number) => {
    while (!stopped) {
      try { await work(); } catch (err) { console.error('worker', err); }
      await new Promise((r) => setTimeout(r, everyMs));
    }
  };
  loop(async () => { await dispatchDue(ctx); await deliverExternal(ctx); }, 1000);
  loop(() => sweep(ctx), 10 * 60_000);
  return () => { stopped = true; };
}
