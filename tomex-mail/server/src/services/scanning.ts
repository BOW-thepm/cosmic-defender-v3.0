/** Nothing attached can be opened, forwarded or delivered until it has been checked here. */
import { config } from '../config.ts';
import type { Ctx } from '../context.ts';
import type { Queryable } from '../db/index.ts';
import { scan } from '../lib/clamav.ts';
import { readChecked, sha256 } from '../lib/storage.ts';
import { notifyInside, resize } from './delivery.ts';

export type ScanStatus = 'uploading' | 'pending' | 'clean' | 'infected' | 'failed' | 'not_scanned';

/** Only a development machine may use files without a scanner. In production no scanner means no attachments. */
export const scannerOptional = () => !config.production && !config.clamd;
export const usable = (status: string) => status === 'clean' || (status === 'not_scanned' && !config.production);
export const usableSql = (column: string) => (config.production ? `${column} = 'clean'` : `${column} in ('clean','not_scanned')`);

/** Checks bytes and files them where they belong. Throws when no verdict could be reached. */
export async function inspect(ctx: Ctx, data: Buffer, direction: 'incoming' | 'outgoing', userId?: string): Promise<{ status: ScanStatus; key: string | null; sha256: string }> {
  const hash = sha256(data);
  if (scannerOptional()) return { status: 'not_scanned', key: await ctx.blobs.put('blob', data), sha256: hash };
  if (!config.clamd) throw new Error('No virus scanner is configured');
  const verdict = await scan(data);
  if (!verdict.infected) return { status: 'clean', key: await ctx.blobs.put('blob', data), sha256: hash };
  const key = await ctx.blobs.put('q', data);
  await ctx.db.query('insert into quarantine (storage_key, signature, size_bytes, direction, user_id) values ($1,$2,$3,$4,$5)', [key, verdict.signature, data.length, direction, userId ?? null]);
  return { status: 'infected', key: null, sha256: hash };
}

const RETRY_MINUTES = [1, 1, 2, 5, 10];

/** Checks waiting files. The checked bytes are saved under a new key, so swapping the upload afterwards changes nothing. */
export async function scanDue(ctx: Ctx, batch = 4): Promise<number> {
  const claimed = await ctx.db.query(
    `update attachments set scan_attempts = scan_attempts + 1, next_scan_at = now() + interval '5 minutes'
     where id in (select id from attachments where scan_status in ('pending','failed'${config.production ? ",'not_scanned'" : ''}) and next_scan_at <= now()
                  order by next_scan_at limit $1 for update skip locked)
     returning id, user_id, message_id, storage_key, size_bytes, scan_attempts, sha256`, [batch]);
  const byKey = new Map(claimed.map((a) => [a.storage_key as string, a]));
  await Promise.all([...byKey].map(async ([key, a]) => {
    try {
      const data = await readChecked(ctx.blobs, key, a.sha256);
      if (data.length !== a.size_bytes) throw new Error('Stored size differs from the declared size');
      const [m] = await ctx.db.query('select folder from messages where id = $1', [a.message_id]);
      const result = await inspect(ctx, data, ['drafts', 'outbox'].includes(m?.folder) ? 'outgoing' : 'incoming', a.user_id);
      await ctx.db.tx(async (q) => {
        // Every copy of these bytes gets the verdict, whoever holds it.
        const rows = await q.query('update attachments set scan_status = $2, storage_key = $3, sha256 = $4 where storage_key = $1 returning message_id, user_id, filename', [key, result.status, result.key, result.sha256]);
        if (!rows.length && result.key) await q.query('insert into blob_garbage (storage_key) values ($1) on conflict do nothing', [result.key]);
        const ids = [...new Set(rows.map((r) => r.message_id))];
        if (result.status !== 'infected') return void await readyNotices(q, ids);
        for (const id of ids) await resize(q, id);
        for (const r of rows) {
          // Outgoing mail has its own notice, written when the message is taken back.
          const [got] = await q.query(`select from_address from messages where id = $1 and folder not in ('drafts','outbox','sent')`, [r.message_id]);
          if (got) await notice(q, r.user_id, 'A file sent to you was removed', [`${r.filename}, sent by ${got.from_address}, contains a virus. It was never available to open, and it has now been removed.`, 'The message itself has moved to Spam.']);
        }
        await q.query(`update messages set scan_notice_at = null where id = any($1::uuid[]) and folder not in ('drafts','outbox')`, [ids]);
        await q.query(`update messages set folder = 'spam', previous_folder = folder, trashed_at = now() where id = any($1::uuid[]) and folder in ('inbox','archive')`, [ids]);
      });
    } catch (err) {
      console.error('scan', (err as Error).message);
      await ctx.db.query(`update attachments set scan_status = 'failed', next_scan_at = now() + make_interval(mins => $2) where storage_key = $1 and scan_status <> 'infected'`,
        [key, RETRY_MINUTES[a.scan_attempts - 1] ?? 15]);
    }
  }));
  return claimed.length;
}

/** Tells holders about received files that are still locked after a while, once per message. */
export async function noticeDelays(ctx: Ctx) {
  await ctx.db.tx(async (q) => {
    const waiting = await q.query(
      `update messages set scan_notice_at = now() where id in (select m.id from messages m where m.folder not in ('drafts','outbox','sent') and m.scan_notice_at is null
         and exists (select 1 from attachments a where a.message_id = m.id and a.scan_status = 'failed' and a.scan_attempts >= 3 and a.created_at < now() - interval '10 minutes')
         limit 20 for update skip locked) returning user_id, from_address, subject`);
    for (const m of waiting) {
      await notice(q, m.user_id, `Files are delayed: ${m.subject || '(no subject)'}`, [`${m.from_address} sent you files that Tomex hasn’t been able to check for viruses yet.`,
        'You can read the message now. Its files stay locked until the check passes, and Tomex keeps trying.', 'You’ll get another message here when they’re ready, or if one has to be removed.']);
    }
  });
}
async function readyNotices(q: Queryable, ids: string[]) {
  const ready = await q.query(
    `update messages m set scan_notice_at = null where id = any($1::uuid[]) and scan_notice_at is not null and folder not in ('drafts','outbox','sent')
       and not exists (select 1 from attachments a where a.message_id = m.id and a.scan_status in ('pending','failed')) returning user_id, from_address, subject`, [ids]);
  for (const m of ready) await notice(q, m.user_id, `Files are ready: ${m.subject || '(no subject)'}`, [`The files from ${m.from_address} passed the virus check. Open the message to use them.`]);
}

/** Takes back outgoing messages whose files can't go, and says why. */
export async function settleBlocked(ctx: Ctx) {
  await ctx.db.tx(async (q) => {
    const blocked = await q.query(
      `select m.id, m.user_id, m.subject, m.scan_notice_at, m.scan_notice_at is not null and m.send_at < now() - interval '24 hours' as expired,
              (select string_agg(a.filename, ', ') from attachments a where a.message_id = m.id and a.scan_status = 'infected') as infected
       from messages m where m.folder = 'outbox' and (
         exists (select 1 from attachments a where a.message_id = m.id and a.scan_status = 'infected')
         or (m.send_at < now() - interval '10 minutes' and exists (select 1 from attachments a where a.message_id = m.id and not ${usableSql('a.scan_status')}
             and ((m.scan_notice_at is null and a.scan_attempts >= 3) or (m.send_at < now() - interval '24 hours' and a.scan_attempts >= 8)))))
       limit 20 for update of m skip locked`);
    for (const m of blocked) {
      const subject = m.subject || '(no subject)';
      if (m.infected || m.expired) await q.query(`update messages set folder = 'drafts', send_at = null, scan_notice_at = null where id = $1`, [m.id]);
      else await q.query('update messages set scan_notice_at = now() where id = $1', [m.id]);
      if (m.infected) {
        await notice(q, m.user_id, `Not sent: ${subject}`, [`Your message was stopped because a virus was found in ${m.infected}.`,
          'Nobody received it. It is back in Drafts. Remove the file, then send it again.', 'If the file came from your computer, scan that computer for viruses.']);
      } else if (m.expired) {
        await notice(q, m.user_id, `Not sent: ${subject}`, ['Its files could not be checked for viruses for a day, so Tomex stopped trying.', 'Nobody received it. It is back in Drafts. You can send it again, or remove the files first.']);
      } else {
        await notice(q, m.user_id, `Still waiting to send: ${subject}`, ['The virus check for its files is taking longer than usual. Your message goes out as soon as the check passes.', 'To send it without the files, open it in Outbox and return it to Drafts.']);
      }
    }
  });
}
const notice = (q: Queryable, userId: string, subject: string, lines: string[]) => notifyInside(q, userId, 'bounce', subject, lines);
