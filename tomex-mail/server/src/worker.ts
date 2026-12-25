import { config } from './config.ts';
import type { Ctx } from './context.ts';
import { brief } from './lib/errors.ts';
import { purgeClosed } from './services/accounts.ts';
import { deliverExternal, dispatchDue } from './services/delivery.ts';
import { processInbound } from './services/inbound.ts';
import { noticeDelays, scanDue } from './services/scanning.ts';
import { beat, BEAT_SECONDS, type Role } from './services/status.ts';

export const TRASH_DAYS = 30, QUARANTINE_DAYS = 30, LOG_DAYS = 90;

export async function sweep(ctx: Ctx) {
  await purgeClosed(ctx);
  // Someone who is suspended can't look through Trash and Junk first, so theirs stay as they were.
  await ctx.db.query(`delete from messages where folder in ('trash','spam') and trashed_at < now() - interval '${TRASH_DAYS} days'
    and user_id in (select id from users where status in ('active','closing'))`);
  await ctx.db.query('delete from sessions where expires_at < now()');
  await ctx.db.query('delete from tokens where expires_at < now()');
  await ctx.db.query('delete from recovery_requests where expires_at < now()');
  await ctx.db.query('delete from rate_limits where resets_at < now()');
  await ctx.db.query(`delete from inbound_log where last_at < now() - interval '${LOG_DAYS} days'`);
  await ctx.db.query(`delete from quarantine where created_at < now() - interval '${QUARANTINE_DAYS} days'`);
  await ctx.db.query(`delete from service_status where seen_at < now() - interval '30 days'`);
  await ctx.db.query(`delete from attachments where scan_status = 'uploading' and created_at < now() - interval '1 day'`);
  // A delivered attachment shares its bytes with the sender's copy, so bytes go only when no row points at them.
  // An upload link outlives its row by up to ten minutes, so unchecked uploads wait until nothing can write there again.
  for (const { storage_key: key } of await ctx.db.query(`select storage_key from blob_garbage where storage_key not like 'up/%' or created_at < now() - interval '20 minutes' limit 500`)) {
    const [used] = await ctx.db.query(
      `select 1 from attachments where storage_key = $1 union all select 1 from users where photo_key = $1
       union all select 1 from inbound_queue where storage_key = $1 union all select 1 from quarantine where storage_key = $1 limit 1`, [key]);
    // One file that won't go is left for the next pass and doesn't stop the rest.
    if (!used) { try { await ctx.blobs.remove(key); } catch (err) { console.error('clean-up', (err as Error).message); continue; } }
    await ctx.db.query('delete from blob_garbage where storage_key = $1', [key]);
  }
}

/** Runs each job on its own loop, so a slow relay can't hold up incoming mail. Stopping waits for work in progress. */
function loops(jobs: [work: () => Promise<unknown>, everySeconds: number][]) {
  let stopped = false;
  let wake = () => {};
  const stop = new Promise<void>((r) => { wake = r; });
  const running = jobs.map(async ([work, every]) => {
    while (!stopped) {
      try { await work(); } catch (err) { console.error('worker', brief(err)); }
      let timer: NodeJS.Timeout | undefined;
      await Promise.race([stop, new Promise((r) => { timer = setTimeout(r, every * 1000); })]);
      clearTimeout(timer);
    }
  });
  return async () => {
    stopped = true;
    wake();
    let timer: NodeJS.Timeout | undefined;
    await Promise.race([Promise.all(running), new Promise((r) => { timer = setTimeout(r, 25_000); })]);
    clearTimeout(timer);
  };
}

export const startBeat = (ctx: Ctx, role: Role) => loops([[() => beat(ctx.db, role), BEAT_SECONDS]]);

export function startWorker(ctx: Ctx) {
  if (config.production && !config.clamd) console.warn('CLAMD_HOST is not set: every attachment will stay blocked.');
  return loops([
    [() => beat(ctx.db, 'worker'), BEAT_SECONDS],
    [() => scanDue(ctx), 1], [() => processInbound(ctx), 1], [() => dispatchDue(ctx), 1], [() => deliverExternal(ctx), 1],
    [() => noticeDelays(ctx), 30], [() => sweep(ctx), 10 * 60],
  ]);
}
