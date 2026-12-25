import { config } from './config.ts';
import type { Ctx } from './context.ts';
import { fault, log } from './lib/log.ts';
import { purgeClosed } from './services/accounts.ts';
import { sendDue } from './services/outgoing.ts';
import { syncDue } from './services/sync.ts';
import { deliverExternal, dispatchDue } from './services/delivery.ts';
import { watchOrShout } from './services/health.ts';
import { processInbound, releaseOriginals } from './services/inbound.ts';
import { noticeDelays, scanDue } from './services/scanning.ts';
import { beat, BEAT_SECONDS } from './services/status.ts';

export const TRASH_DAYS = 30, QUARANTINE_DAYS = 30, LOG_DAYS = 90;

/** The parts of sweep() that a personal Tomex needs, with nothing its web app may not do. */
export async function sweepPersonal(ctx: Ctx) {
  for (const table of ['sessions', 'tokens']) await ctx.db.query(`delete from ${table} where expires_at < now()`);
  await ctx.db.query('delete from rate_limits where resets_at < now()');
  await ctx.db.query(`delete from deliveries where message_id is null and created_at < now() - interval '${LOG_DAYS} days'`);
  // Nothing refers to these any more. A file waits an hour first, because one being attached is stored a moment before it is mentioned.
  const unused = `not exists (select 1 from attachments a where a.storage_key = k) and not exists (select 1 from users u where u.photo_key = k)`;
  await ctx.db.query(`delete from stored_files where created_at < now() - interval '1 hour' and ${unused.replaceAll('= k)', '= stored_files.key)')}`);
  await ctx.db.query('delete from blob_garbage');
}

export async function sweep(ctx: Ctx) {
  await purgeClosed(ctx);
  // Someone who is suspended can't look through Trash and Junk first, so theirs stay as they were.
  // A connected mailbox is its provider's to keep tidy: deleting here would delete there.
  await ctx.db.query(`delete from messages where folder in ('trash','spam') and trashed_at < now() - interval '${TRASH_DAYS} days'
    and user_id not in (select user_id from mailboxes) and user_id in (select id from users where status in ('active','closing'))`);
  await ctx.db.query('delete from sessions where expires_at < now()');
  await ctx.db.query('delete from tokens where expires_at < now()');
  await ctx.db.query('delete from recovery_requests where expires_at < now()');
  await ctx.db.query('delete from rate_limits where resets_at < now()');
  await ctx.db.query(`delete from inbound_log where last_at < now() - interval '${LOG_DAYS} days'`);
  // Records of what was sent outlive a deleted message only as long as limits and bounce reports can need them.
  await ctx.db.query(`delete from deliveries where message_id is null and status not in ('queued','deferred') and created_at < now() - interval '${LOG_DAYS} days'`);
  await ctx.db.query(`delete from outgoing_copies c where not exists (select 1 from deliveries d where d.copy_id = c.id and d.status in ('queued','deferred'))`);
  await ctx.db.query(`delete from originals o where created_at < now() - interval '1 hour' and not exists (select 1 from messages m where m.original_id = o.id)`);
  await ctx.db.query(`update originals set state = 'erased', storage_key = null where state = 'withheld' and created_at < now() - interval '${QUARANTINE_DAYS} days'`);
  await ctx.db.query('select tidy_security_events()');
  await ctx.db.query(`delete from alerts where resolved_at < now() - interval '${LOG_DAYS} days'`);
  await ctx.db.query(`delete from quarantine where created_at < now() - interval '${QUARANTINE_DAYS} days'`);
  await ctx.db.query(`delete from service_status where seen_at < now() - interval '30 days'`);
  await ctx.db.query(`delete from attachments where scan_status = 'uploading' and created_at < now() - interval '1 day'`);
  // A delivered attachment shares its bytes with the sender's copy, so bytes go only when no row points at them.
  // An upload link outlives its row by up to ten minutes, so unchecked uploads wait until nothing can write there again.
  for (const { storage_key: key } of await ctx.db.query(`select storage_key from blob_garbage where storage_key not like 'up/%' or created_at < now() - interval '20 minutes' limit 500`)) {
    const [used] = await ctx.db.query(
      `select 1 from attachments where storage_key = $1 union all select 1 from users where photo_key = $1
       union all select 1 from inbound_queue where storage_key = $1 union all select 1 from quarantine where storage_key = $1
       union all select 1 from originals where storage_key = $1 union all select 1 from outgoing_copies where files @> jsonb_build_array(jsonb_build_object('storage_key', $1::text)) limit 1`, [key]);
    // One file that won't go is left for the next pass and doesn't stop the rest.
    if (!used) { try { await ctx.blobs.remove(key); } catch (err) { fault('storage', err); continue; } }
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
      try { await work(); } catch (err) { fault('worker', err); }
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

/** What the incoming server does besides answering: says it is alive, picks up a renewed certificate, and watches the worker. */
export const startSmtpDuties = (ctx: Ctx, renew: () => void) => loops([[() => beat(ctx.db, 'smtp'), BEAT_SECONDS], [async () => renew(), 60], [() => watchOrShout(ctx.db), 60]]);

export function startWorker(ctx: Ctx) {
  if (config.personal) return loops([[() => sendDue(ctx), 1], [() => syncDue(ctx), 2], [() => sweepPersonal(ctx), 10 * 60]]);
  if (config.production && !config.clamd) log('warn', 'no_scanner', { note: 'CLAMD_HOST is not set: every attachment will stay blocked.' });
  return loops([
    [() => beat(ctx.db, 'worker'), BEAT_SECONDS],
    [() => scanDue(ctx), 1], [() => processInbound(ctx), 1], [() => dispatchDue(ctx), 1], [() => deliverExternal(ctx), 1],
    [() => releaseOriginals(ctx), 5], [() => watchOrShout(ctx.db), 60], [() => noticeDelays(ctx), 30], [() => sweep(ctx), 10 * 60],
  ]);
}
