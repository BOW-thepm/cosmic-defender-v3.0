/** Whole messages, as files a person can take away: one at a time (.eml), or a mailbox in parts (mbox, which every mail program can import). */
import MailComposer from 'nodemailer/lib/mail-composer/index.js';
import type { Ctx, Viewer } from '../context.ts';
import type { Row } from '../db/index.ts';
import type { Address } from '../lib/address.ts';
import { AppError, notFound } from '../lib/errors.ts';
import { fault } from '../lib/log.ts';
import { IntegrityError, readChecked } from '../lib/storage.ts';
import { config } from '../config.ts';
import { fromProvider } from './files.ts';
import { markDamaged, usable } from './scanning.ts';

/** Sent in pieces: Vercel limits a whole response to 4.5 MB, but not a streamed one. */
export function* pieces(data: Buffer, size = 256 * 1024) { for (let i = 0; i < data.length; i += size) yield data.subarray(i, i + size); }

/** The bytes another server handed over, unchanged, under the lines Tomex adds on receipt. Null for mail that never came from outside, or came before originals were kept. */
async function arrived(ctx: Ctx, originalId: string | null): Promise<Buffer | null> {
  const [o] = originalId ? await ctx.db.query('select * from originals where id = $1', [originalId]) : [];
  if (!o) return null;
  if (o.state === 'withheld' || o.state === 'erased') throw new AppError(410, 'infected', 'This message came with a virus, so the original can’t be downloaded.');
  if (o.state === 'waiting') throw new AppError(423, 'not_checked', 'The files in this message haven’t passed the virus check yet. Try again in a minute.');
  try {
    const data = await readChecked(ctx.blobs, o.storage_key, o.sha256);
    if (o.damaged_at) await ctx.db.query('update originals set damaged_at = null where id = $1', [o.id]); // restored from a backup
    return Buffer.concat([Buffer.from(o.trace, 'latin1'), data]);
  } catch (err) {
    fault('storage', err, { original: o.id });
    if (!(err instanceof IntegrityError)) throw new AppError(503, 'storage', 'The original can’t be fetched right now. Try again in a minute.');
    await ctx.db.query('update originals set damaged_at = coalesce(damaged_at, now()) where id = $1', [o.id]);
    throw new AppError(409, 'damaged', 'The stored original no longer matches what arrived, so it is locked. The message itself is not affected.');
  }
}

/** Puts a message back together from its parts. What can't be included is returned by name, never left out in silence. */
async function rebuilt(ctx: Ctx, m: Row, extra: Record<string, string> = {}) {
  const attachments = [], missing: string[] = [];
  for (const f of await ctx.db.query('select filename, content_type, content_id, storage_key, scan_status, sha256 from attachments where message_id = $1 order by filename', [m.id])) {
    if (!usable(f.scan_status) || !f.storage_key) { missing.push(f.filename); continue; }
    try {
      attachments.push({ filename: f.filename, contentType: f.content_type, cid: f.content_id ?? undefined, content: await readChecked(ctx.blobs, f.storage_key, f.sha256) });
    } catch (err) {
      fault('storage', err);
      if (err instanceof IntegrityError) await markDamaged(ctx, f.storage_key, f.sha256);
      missing.push(f.filename);
    }
  }
  const people = (list: Address[]) => list.map((a) => ({ name: a.name, address: a.address }));
  const composer = new MailComposer({
    from: { name: m.from_name, address: m.from_address }, to: people(m.recipients_to), cc: people(m.recipients_cc), bcc: people(m.recipients_bcc), replyTo: people(m.reply_to),
    subject: m.subject, html: m.body_html, text: m.body_text, messageId: m.message_id, date: m.date, inReplyTo: m.in_reply_to ?? undefined, references: m.reference_ids, attachments,
    headers: { ...extra, ...(missing.length ? { 'X-Tomex-Not-Included': missing.map((n) => encodeURIComponent(n)).join(', ') } : {}) },
    disableFileAccess: true, disableUrlAccess: true,
  }).compile();
  (composer as any).keepBcc = true; // it is the holder's own copy
  return { data: await composer.build(), missing };
}

const nameFor = (m: Row) => `${(m.subject || 'message').replace(/[^\p{L}\p{N} ._-]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || 'message'}.eml`;

export async function downloadMessage(ctx: Ctx, viewer: Viewer, id: string) {
  const [m] = await ctx.db.query('select * from messages where id = $1 and user_id = $2', [id, viewer.id]);
  if (!m) throw notFound('That message');
  const exact = await arrived(ctx, m.original_id);
  if (exact) return { filename: nameFor(m), data: exact, exact: true };
  if (config.personal && m.imap_uid) {
    // The message as the provider holds it includes its files, so it is only given out when a scanner has passed them all.
    const [held] = await ctx.db.query(`select 1 from attachments where message_id = $1 and scan_status <> 'clean' limit 1`, [id]);
    if (!held) return { filename: nameFor(m), data: await fromProvider(ctx, viewer.id, id), exact: true };
  }
  const { data, missing } = await rebuilt(ctx, m);
  if (missing.length && !config.personal) throw new AppError(423, 'files_missing', `${missing.join(', ')} can’t be opened, so the whole message can’t be downloaded.`);
  return { filename: nameFor(m), data, exact: false };
}

const PART_BYTES = 40 * 1024 * 1024, PART_MESSAGES = 1000;
/** How the mailbox splits into downloads that finish in time. Each part is a range of message numbers, so mail arriving meanwhile changes none of them. */
export async function exportParts(ctx: Ctx, viewer: Viewer) {
  const parts: { from: number; to: number; messages: number; bytes: number }[] = [];
  for (const m of await ctx.db.query('select m.uid::float8 as uid, coalesce(o.size_bytes, m.size_bytes * 4 / 3 + 1000)::float8 as bytes from messages m left join originals o on o.id = m.original_id where m.user_id = $1 order by m.uid', [viewer.id])) {
    const last = parts.at(-1);
    if (last && last.messages < PART_MESSAGES && last.bytes + m.bytes <= PART_BYTES) { last.to = m.uid; last.messages++; last.bytes += m.bytes; } else parts.push({ from: m.uid, to: m.uid, messages: 1, bytes: m.bytes });
  }
  return parts;
}

/** One message after another, so only one is ever in memory. A message whose original is locked goes in as its readable text, with a line saying what is missing. */
export async function* exportPart(ctx: Ctx, viewer: Viewer, from: number, to: number): AsyncGenerator<Buffer> {
  let after = from - 1;
  for (;;) {
    const [m] = await ctx.db.query(`select m.*, (select coalesce(json_agg(l.name order by l.name), '[]'::json) from message_labels x join labels l on l.id = x.label_id where x.message_id = m.id) as labels
      from messages m where m.user_id = $1 and m.uid > $2 and m.uid <= $3 order by m.uid limit 1`, [viewer.id, after, to]);
    if (!m) return;
    after = Number(m.uid);
    const about: Record<string, string> = { 'X-Tomex-Folder': m.folder === 'spam' ? 'junk' : m.folder, 'X-Tomex-Status': [m.is_read ? 'read' : 'unread', m.is_starred && 'starred', m.is_important && 'important'].filter(Boolean).join(', ') };
    if (m.labels.length) about['X-Tomex-Labels'] = m.labels.map((l: string) => encodeURIComponent(l)).join(', ');
    let data = await arrived(ctx, m.original_id).catch((err) => { if (err instanceof AppError) { about['X-Tomex-Note'] = `Not the original (${err.code})`; return null; } throw err; });
    data = data ? Buffer.concat([Buffer.from(Object.entries(about).map(([k, v]) => `${k}: ${v}\r\n`).join('')), data]) : (await rebuilt(ctx, m, about)).data;
    yield Buffer.from(`From MAILER-DAEMON ${m.date.toUTCString().replace(/^(\w+), (\d+) (\w+) (\d+) ([\d:]+) GMT$/, '$1 $3 $2 $5 $4')}\n`);
    // A line that starts with "From " would look like the next message, so it gets a mark that importing takes off again (mboxrd).
    yield* pieces(Buffer.from(data.toString('latin1').replace(/^(>*From )/gm, '>$1'), 'latin1'));
    yield Buffer.from('\r\n\r\n');
  }
}
