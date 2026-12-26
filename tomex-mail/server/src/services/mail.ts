import { config } from '../config.ts';
import { assertAllowance } from './allowance.ts';
import { setting, type Ctx, type Viewer } from '../context.ts';
import type { Queryable, Row } from '../db/index.ts';
import { addressOf, isEmail, localKey, type Address } from '../lib/address.ts';
import { isBlockedFile } from '../lib/clamav.ts';
import { AppError, notFound } from '../lib/errors.ts';
import { fault } from '../lib/log.ts';
import { cleanHtml, escapeHtml, htmlToText, previewOf } from '../lib/html.ts';
import { plainName } from '../lib/inspect.ts';
import { IntegrityError, newKey, readChecked, sha256 } from '../lib/storage.ts';
import { accountKey } from './accounts.ts';
import { HELD, newMessageId, recipientsText, resize } from './delivery.ts';
import { filesToForward, openFile, vet, type Wish } from './files.ts';
import { nudge } from './mailboxes.ts';
import { messageIdFor } from './outgoing.ts';
import { markDamaged, scannerOptional, usable } from './scanning.ts';
import { spamScore } from './spam.ts';
import { mailStatus } from './status.ts';

export const FOLDERS = ['inbox', 'sent', 'drafts', 'outbox', 'archive', 'spam', 'trash'] as const;
export type Folder = (typeof FOLDERS)[number];
const PAGE = 40;

export interface ListQuery {
  folder?: Folder; view?: 'starred' | 'important' | 'social' | 'primary'; label?: string; q?: string;
  unread?: boolean; attachments?: boolean; cursor?: string;
}

/** Every query starts from the viewer's id. There is no function here that reads mail without one. */
class Where {
  params: unknown[];
  parts: string[];
  constructor(userId: string) {
    this.params = [userId];
    this.parts = ['m.user_id = $1'];
  }
  add(make: (n: string) => string, ...values: unknown[]) {
    const start = this.params.length;
    this.params.push(...values);
    this.parts.push(make(`$${start + 1}`));
  }
  raw(sql: string) { this.parts.push(sql); }
  toString() { return this.parts.join(' and '); }
}

const like = (text: string) => `%${text.replace(/[\\%_]/g, '\\$&')}%`;

/** People know the folder as Junk. */
const folderNamed = (value: string) => { const v = value.toLowerCase(); return v === 'junk' ? 'spam' : v; };

/** Understands from: to: subject: label: in: is: has: before: after:, quoted values, and plain words. */
export function applySearch(where: Where, input: string) {
  let scoped = false;
  const words: string[] = [];
  for (const match of input.matchAll(/(?:(\w+):)?(?:"([^"]*)"|(\S+))/g)) {
    const op = match[1]?.toLowerCase();
    const value = (match[2] ?? match[3] ?? '').trim();
    if (!value) continue;
    if (op === 'from') where.add((n) => `(m.from_name || ' ' || m.from_address) ilike ${n}`, like(value));
    else if (op === 'to') where.add((n) => `m.recipients_text ilike ${n}`, like(value));
    else if (op === 'subject') where.add((n) => `m.subject ilike ${n}`, like(value));
    else if (op === 'label') where.add((n) => `exists (select 1 from message_labels x join labels l on l.id = x.label_id where x.message_id = m.id and lower(l.name) = lower(${n}))`, value);
    else if (op === 'in' && (FOLDERS as readonly string[]).includes(folderNamed(value))) { scoped = true; where.add((n) => `m.folder = ${n}`, folderNamed(value)); }
    else if (op === 'is' && ['unread', 'read', 'starred', 'important', 'social'].includes(value)) where.raw({ unread: 'not m.is_read', read: 'm.is_read', starred: 'm.is_starred', important: 'm.is_important', social: `m.category = 'social'` }[value]!);
    else if (op === 'has' && value.startsWith('attach')) where.raw('exists (select 1 from attachments a where a.message_id = m.id)');
    else if ((op === 'before' || op === 'after') && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value))) where.add((n) => `m.date ${op === 'before' ? '<' : '>='} ${n}::date`, value);
    else words.push(op ? `${op} ${value}` : value);
  }
  const terms = words.join(' ').match(/[\p{L}\p{N}]+/gu);
  if (terms) where.add((n) => `m.search @@ to_tsquery('simple', ${n})`, terms.map((t) => `${t}:*`).join(' & '));
  if (!scoped) where.raw(`m.folder not in ('spam','trash')`);
}

const LABELS = `(select coalesce(json_agg(x.label_id), '[]'::json) from message_labels x where x.message_id = m.id) as labels`;

const summary = (m: Row) => ({
  id: m.id, threadId: m.thread_id, folder: m.folder, from: { name: m.from_name, address: m.from_address }, to: m.recipients_to,
  subject: m.subject, preview: m.preview, date: m.date, sendAt: m.send_at, isRead: m.is_read, isStarred: m.is_starred, isImportant: m.is_important,
  attachmentCount: m.attachment_count, labels: m.labels, category: m.category, undelivered: m.undelivered ?? false,
});

export async function listMessages(ctx: Ctx, viewer: Viewer, query: ListQuery) {
  const where = new Where(viewer.id);
  if (query.folder) where.add((n) => `m.folder = ${n}`, query.folder);
  else if (query.q !== undefined) applySearch(where, query.q);
  else where.raw(`m.folder not in ('spam','trash','drafts','outbox')`);
  if (query.view === 'starred') where.raw('m.is_starred');
  if (query.view === 'important') where.raw('m.is_important');
  if (query.view === 'social' || query.view === 'primary') where.add((n) => `m.category = ${n}`, query.view);
  if (query.label) where.add((n) => `exists (select 1 from message_labels x where x.message_id = m.id and x.label_id = ${n})`, query.label);
  if (query.unread) where.raw('not m.is_read');
  if (query.attachments) where.raw('exists (select 1 from attachments a where a.message_id = m.id)');
  if (query.cursor) {
    const [date, id] = query.cursor.split('_');
    if (!date || Number.isNaN(Date.parse(date)) || !/^[0-9a-f-]{36}$/.test(id ?? '')) throw new AppError(400, 'invalid', 'Reload the list and try again.');
    where.add((n) => `(date_trunc('milliseconds', m.date), m.id) < (${n}::timestamptz, $${where.params.length}::uuid)`, date, id);
  }
  const rows = await ctx.db.query(
    `select m.id, m.thread_id, m.folder, m.from_name, m.from_address, m.recipients_to, m.subject, m.preview, m.date, m.send_at, m.is_read, m.is_starred,
            m.is_important, m.category, ${LABELS}, (select count(*)::int from attachments a where a.message_id = m.id) as attachment_count,
            m.folder = 'sent' and exists (select 1 from deliveries d where d.message_id = m.id and d.status in ('held','bounced')) as undelivered
     from messages m where ${where} order by date_trunc('milliseconds', m.date) desc, m.id desc limit ${PAGE + 1}`, where.params);
  const more = rows.length > PAGE;
  const items = rows.slice(0, PAGE);
  const last = items.at(-1);
  return { items: items.map(summary), nextCursor: more && last ? `${last.date.toISOString()}_${last.id}` : null };
}

export async function counts(ctx: Ctx, viewer: Viewer) {
  const [folders, [flags], labels] = await Promise.all([
    ctx.db.query('select folder, count(*)::int as total, (count(*) filter (where not is_read))::int as unread from messages where user_id = $1 group by folder', [viewer.id]),
    ctx.db.query(`select (count(*) filter (where is_starred))::int as starred, (count(*) filter (where is_important))::int as important,
                    (count(*) filter (where category = 'social' and folder = 'inbox' and not is_read))::int as social
                  from messages where user_id = $1 and folder not in ('spam','trash','drafts','outbox')`, [viewer.id]),
    ctx.db.query(`select l.id, l.name, l.color, (count(m.id) filter (where not m.is_read and m.folder not in ('spam','trash')))::int as unread
                  from labels l left join message_labels x on x.label_id = l.id left join messages m on m.id = x.message_id
                  where l.user_id = $1 group by l.id order by lower(l.name)`, [viewer.id]),
  ]);
  return {
    folders: Object.fromEntries(FOLDERS.map((f) => [f, folders.find((r) => r.folder === f) ?? { total: 0, unread: 0 }]).map(([k, v]: any) => [k, { total: v.total, unread: v.unread }])),
    starred: flags!.starred, important: flags!.important, socialUnread: flags!.social, labels,
  };
}

async function own(q: Queryable, viewer: Viewer, id: string, lock = false): Promise<Row> {
  const [m] = await q.query(`select * from messages where id = $1 and user_id = $2 ${lock ? 'for update' : ''}`, [id, viewer.id]);
  if (!m) throw notFound('That message');
  return m;
}

export async function getMessage(ctx: Ctx, viewer: Viewer, id: string) {
  const [m] = await ctx.db.query(`select m.*, ${LABELS} from messages m where m.id = $1 and m.user_id = $2`, [id, viewer.id]);
  if (!m) throw notFound('That message');
  const [files, thread, deliveries] = await Promise.all([
    ctx.db.query('select id, filename, content_type, size_bytes, content_id, scan_status, note from attachments where message_id = $1 order by filename', [id]),
    ctx.db.query(
      `select id, from_name, from_address, preview, date, folder, is_read from messages
       where user_id = $1 and thread_id = $2 and (folder not in ('trash','spam','drafts','outbox') or id = $3) order by date`, [viewer.id, m.thread_id, id]),
    m.folder === 'sent' ? ctx.db.query('select recipient, status, detail, updated_at from deliveries where message_id = $1 order by created_at', [id]) : [],
  ]);
  const byCid = new Map(files.filter((f) => f.content_id).map((f) => [f.content_id, f.id]));
  const html = (m.body_html as string).replace(/src="cid:([^"]+)"/g, (_, cid) => (byCid.has(cid) ? `src="/api/mail/attachments/${byCid.get(cid)}?inline=1&amp;a=${accountKey(viewer.id)}"` : 'src=""'));
  return {
    ...summary({ ...m, attachment_count: files.length }),
    cc: m.recipients_cc, bcc: m.recipients_bcc, replyTo: m.reply_to, html, quotedHtml: m.quoted_html,
    // Pictures inside a connected mailbox's message haven't been checked either, so they too wait until they are asked for.
    hasRemoteImages: /<img[^>]+src="https?:/i.test(html) || Boolean(config.personal && /<img[^>]+src="\/api\/mail\/attachments\//i.test(html)), sizeBytes: m.size_bytes, auth: m.auth_results,
    attachments: files.map((f) => ({ id: f.id, filename: f.filename, contentType: f.content_type, size: f.size_bytes, inline: byCid.has(f.content_id) && html.includes(f.id), scan: f.scan_status, note: f.scan_status === 'blocked' ? f.note : '' })),
    sendProblem: m.folder === 'outbox' ? m.send_problem : '',
    deliveries: deliveries.map((d) => ({ recipient: d.recipient, status: d.status, detail: d.detail, at: d.updated_at })),
    thread: thread.map((t) => ({ id: t.id, from: { name: t.from_name, address: t.from_address }, preview: t.preview, date: t.date, folder: t.folder, isRead: t.is_read })),
  };
}

export const ACTIONS = ['read', 'unread', 'star', 'unstar', 'important', 'unimportant', 'archive', 'inbox', 'trash', 'spam', 'not_spam', 'restore', 'label', 'unlabel', 'delete', 'social', 'primary'] as const;
export type Action = (typeof ACTIONS)[number];

export async function act(ctx: Ctx, viewer: Viewer, ids: string[], action: Action, labelId?: string) {
  const args = [viewer.id, ids];
  const mine = 'user_id = $1 and id = any($2::uuid[])';
  const flag = { read: 'is_read = true', unread: 'is_read = false', star: 'is_starred = true', unstar: 'is_starred = false', important: 'is_important = true', unimportant: 'is_important = false' }[action as string];
  // previous_folder makes every move reversible. Drafts and sent mail only ever move to and from Trash.
  const move = (to: string, from: string) =>
    `update messages set previous_folder = folder, folder = '${to}', trashed_at = ${to === 'trash' || to === 'spam' ? 'now()' : 'null'} where ${mine} and folder in (${from}) returning id`;
  return ctx.db.tx(async (q) => {
    // Moving a message gives it a new number from its owner's row. Taking that row first keeps this and arriving mail from waiting on each other.
    if (!flag && action !== 'label' && action !== 'unlabel') await q.query('select 1 from users where id = $1 for update', [viewer.id]);
    let changed: Row[] = [];
    if (flag) changed = await q.query(`update messages set ${flag} where ${mine} returning id`, args);
    else if (action === 'archive') changed = await q.query(move('archive', `'inbox'`), args);
    else if (action === 'inbox') changed = await q.query(move('inbox', `'archive','spam'`), args);
    else if (action === 'trash') changed = await q.query(move('trash', `'inbox','archive','spam','sent','drafts'`), args);
    else if (action === 'spam' || action === 'not_spam') {
      changed = await q.query(action === 'spam' ? move('spam', `'inbox','archive'`) : move('inbox', `'spam'`), args);
      if (changed.length) {
        await q.query(
          `insert into sender_verdicts (user_id, address, verdict) select distinct user_id, from_address, $3 from messages
           where user_id = $1 and id = any($2::uuid[]) and from_address <> '' on conflict (user_id, address) do update set verdict = excluded.verdict`,
          [viewer.id, changed.map((r) => r.id), action === 'spam' ? 'spam' : 'allow']);
      }
    } else if (action === 'restore') {
      const before = await q.query(`select id, folder, from_address from messages where ${mine} and previous_folder is not null`, args);
      changed = await q.query(`update messages set folder = previous_folder, previous_folder = null, trashed_at = null where ${mine} and previous_folder is not null and folder <> 'outbox' returning id`, args);
      const unspam = before.filter((b) => b.folder === 'spam').map((b) => b.from_address);
      if (unspam.length) await q.query(`delete from sender_verdicts where user_id = $1 and verdict = 'spam' and address = any($2::text[])`, [viewer.id, unspam]);
    } else if (action === 'social' || action === 'primary') {
      changed = await q.query(`update messages set category = $3 where ${mine} and folder not in ('sent','drafts','outbox') returning id, from_address`, [...args, action]);
      // The choice is remembered, so the sender's next message goes to the same place.
      await q.query(`insert into category_choices (user_id, address, category) select $1, a, $3 from unnest($2::text[]) a on conflict (user_id, address) do update set category = excluded.category`,
        [viewer.id, [...new Set(changed.map((r) => r.from_address).filter(Boolean))], action]);
    } else if (action === 'delete') {
      await deleteThere(q, `${mine} and folder in ('trash','spam','drafts')`, args);
      changed = await q.query(`delete from messages where ${mine} and folder in ('trash','spam','drafts') returning id`, args);
    } else {
      const [label] = await q.query('select id from labels where id = $1 and user_id = $2', [labelId ?? null, viewer.id]);
      if (!label) throw notFound('That label');
      changed = action === 'label'
        ? await q.query(`insert into message_labels (message_id, label_id, user_id) select id, $3, user_id from messages where ${mine} on conflict do nothing returning message_id as id`, [...args, labelId])
        : await q.query('delete from message_labels where user_id = $1 and message_id = any($2::uuid[]) and label_id = $3 returning message_id as id', [...args, labelId]);
    }
    if (config.personal && action !== 'label' && action !== 'unlabel') await nudge(q, viewer.id);
    return { changed: changed.map((r) => r.id as string) };
  });
}

/** In a connected mailbox the original has to go too. This is written down first, so it still happens if the provider can't be reached now. */
const deleteThere = async (q: Queryable, which: string, args: unknown[]) => config.personal && q.query(
  `insert into mailbox_deletions (user_id, folder, uid) select user_id, imap_folder, imap_uid from messages where ${which} and imap_uid is not null on conflict do nothing`, args);

export async function emptyFolder(ctx: Ctx, viewer: Viewer, folder: 'trash' | 'spam') {
  return ctx.db.tx(async (q) => {
    await q.query('select 1 from users where id = $1 for update', [viewer.id]);
    await deleteThere(q, 'user_id = $1 and folder = $2', [viewer.id, folder]);
    if (config.personal) await nudge(q, viewer.id);
    return { deleted: (await q.query('delete from messages where user_id = $1 and folder = $2 returning id', [viewer.id, folder])).length };
  });
}

// --- Writing ---

export interface DraftInput { to: Address[]; cc: Address[]; bcc: Address[]; subject: string; html: string; keepQuote?: boolean }
export type DraftMode = 'new' | 'reply' | 'reply_all' | 'forward';

const me = (viewer: Viewer): Address => ({ name: `${viewer.first_name} ${viewer.last_name}`, address: addressOf(viewer.username) });
const show = (a: Address) => escapeHtml(a.name ? `${a.name} <${a.address}>` : a.address);
const prefixed = (prefix: string, subject: string) => (new RegExp(`^${prefix}:`, 'i').test(subject) ? subject : `${prefix}: ${subject}`);

async function assertRoom(viewer: Viewer, extra = 0) {
  if (config.personal) return; // the provider keeps the mail, and decides how much
  if (viewer.storage_used + extra > viewer.storage_bytes) {
    throw new AppError(413, 'storage_full', 'Your storage is full. Empty Trash or delete large messages, then try again.');
  }
}

export async function createDraft(ctx: Ctx, viewer: Viewer, mode: DraftMode, sourceId?: string, to?: Address[]) {
  await assertRoom(viewer);
  const self = me(viewer);
  // Fetched before anything is locked, because it can take a while.
  const forwarded = config.personal && mode === 'forward' && sourceId ? await filesToForward(ctx, viewer.id, sourceId) : null;
  const draft = { to: to ?? [], cc: [] as Address[], subject: '', quoted: '', inReplyTo: null as string | null, references: [] as string[] };
  return ctx.db.tx(async (q) => {
    const source = mode === 'new' ? null : await own(q, viewer, sourceId ?? '00000000-0000-0000-0000-000000000000');
    if (source) {
      const from: Address = { name: source.from_name, address: source.from_address };
      const when = source.date.toUTCString().replace(/:\d\d GMT/, ' UTC');
      if (mode === 'forward') {
        draft.subject = prefixed('Fwd', source.subject);
        draft.quoted = `<p>Forwarded message</p><p>From: ${show(from)}<br>Date: ${when}<br>Subject: ${escapeHtml(source.subject)}<br>To: ${source.recipients_to.map(show).join(', ')}</p>${source.body_html}`;
      } else {
        const isMine = (a: Address) => a.address.toLowerCase() === self.address;
        const wasMine = isMine(from);
        // Where the sender asked for replies, or else the sender.
        draft.to = wasMine ? source.recipients_to : source.reply_to.length ? source.reply_to : [from];
        if (mode === 'reply_all') {
          const seen = new Set(draft.to.map((a) => a.address.toLowerCase()));
          draft.cc = [...(wasMine ? [] : source.recipients_to), ...source.recipients_cc].filter((a: Address) => !isMine(a) && !seen.has(a.address.toLowerCase()) && seen.add(a.address.toLowerCase()));
        }
        draft.subject = prefixed('Re', source.subject);
        draft.inReplyTo = source.message_id;
        draft.references = [...source.reference_ids, source.message_id].slice(-30);
        draft.quoted = `<p>On ${when}, ${show(from)} wrote:</p><blockquote style="margin:0 0 0 12px;padding-left:12px;border-left:2px solid #9db0c6">${source.body_html}</blockquote>`;
      }
    }
    const body = viewer.signature_html ? `<p></p><p></p>${viewer.signature_html}` : '';
    const [row] = await q.query(
      `insert into messages (user_id, thread_id, folder, from_name, from_address, recipients_to, recipients_cc, recipients_text, subject, body_html, body_text, preview, quoted_html,
         is_read, message_id, in_reply_to, reference_ids, size_bytes)
       values ($1, coalesce($2::uuid, gen_random_uuid()), 'drafts', $3,$4,$5::jsonb,$6::jsonb,$7,$8,$9,$10,$11,$12,true,$13,$14,$15::text[],$16) returning id`,
      [viewer.id, mode === 'forward' ? null : source?.thread_id ?? null, self.name, self.address, JSON.stringify(draft.to), JSON.stringify(draft.cc),
        recipientsText(draft.to, draft.cc), draft.subject, body, htmlToText(body), '', draft.quoted, config.personal ? messageIdFor(self.address) : newMessageId(), draft.inReplyTo, draft.references, Buffer.byteLength(body + draft.quoted)]);
    for (const f of forwarded?.files ?? []) {
      await q.query('insert into attachments (user_id, message_id, filename, content_type, size_bytes, storage_key, content_id, scan_status, sha256) values ($1,$2,$3,$4,$5,$6,$7,$8,$9)',
        [viewer.id, row!.id, f.filename, f.content_type, f.size_bytes, f.storage_key, f.content_id, f.scan_status, f.sha256]);
    }
    if (mode === 'forward' && !forwarded) {
      await q.query(
        `insert into attachments (user_id, message_id, filename, content_type, size_bytes, storage_key, content_id, scan_status, sha256)
         select user_id, $1, filename, content_type, size_bytes, storage_key, content_id, scan_status, sha256 from attachments where message_id = $2 and user_id = $3 and scan_status not in ('infected','uploading','damaged')`, [row!.id, source!.id, viewer.id]);
      await resize(q, row!.id);
    }
    return { id: row!.id as string, ...(forwarded?.left.length ? { leftOut: forwarded.left } : {}) };
  });
}

async function ownDraft(q: Queryable, viewer: Viewer, id: string) {
  const m = await own(q, viewer, id, true);
  if (m.folder !== 'drafts') throw new AppError(409, 'not_a_draft', 'This message has already been sent.');
  return m;
}

export async function saveDraft(ctx: Ctx, viewer: Viewer, id: string, input: DraftInput) {
  await assertRoom(viewer);
  const html = cleanHtml(input.html);
  const text = htmlToText(html);
  await ctx.db.tx(async (q) => {
    await ownDraft(q, viewer, id);
    await q.query(
      `update messages set recipients_to = $2::jsonb, recipients_cc = $3::jsonb, recipients_bcc = $4::jsonb, recipients_text = $5, subject = $6,
         body_html = $7, body_text = $8, preview = $9, quoted_html = case when $10::boolean then quoted_html else '' end, date = now(), imap_append = $11 where id = $1`,
      [id, JSON.stringify(input.to), JSON.stringify(input.cc), JSON.stringify(input.bcc), recipientsText(input.to, input.cc, input.bcc), input.subject, html, text, previewOf(text), input.keepQuote ?? true, Boolean(config.personal)]);
    await resize(q, id);
  });
}

export interface NewFile { filename: string; contentType: string; size: number }

/** Checks a file may be attached and writes its row. The draft is locked, so parallel uploads can't pass the limit together. */
async function attachRow(q: Queryable, viewer: Viewer, draftId: string, file: NewFile, key: string, status: string, hash: string | null = null) {
  if (isBlockedFile(file.filename)) throw new AppError(415, 'blocked_file', `${file.filename} can't be attached. Programs and scripts are blocked to protect the people you write to.`);
  if (file.size > config.maxAttachmentBytes) throw new AppError(413, 'too_large', `${file.filename} is over ${config.maxAttachmentBytes / 1024 / 1024} MB. Share a link to it instead.`);
  await assertRoom(viewer, file.size);
  const draft = await ownDraft(q, viewer, draftId);
  if (draft.size_bytes + file.size > config.maxMessageBytes) throw new AppError(413, 'too_large', 'Attachments can add up to 25 MB per message. Remove one or share a link.');
  const [row] = await q.query(
    `insert into attachments (user_id, message_id, filename, content_type, size_bytes, storage_key, scan_status, sha256) values ($1,$2,$3,$4,$5,$6,$7,$8) returning id`,
    [viewer.id, draftId, file.filename, file.contentType, file.size, key, status, hash]);
  await resize(q, draftId);
  if (config.personal) await q.query('update messages set imap_append = true, date = now() where id = $1', [draftId]);
  return { id: row!.id as string, filename: file.filename, contentType: file.contentType, size: file.size, inline: false, scan: status };
}

/** Takes a file through the API itself, for installations that keep files on their own disk. */
export async function addAttachment(ctx: Ctx, viewer: Viewer, draftId: string, file: { filename: string; contentType: string; data: Buffer }) {
  await own(ctx.db, viewer, draftId);
  if (config.personal) return addVetted(ctx, viewer, draftId, { ...file, filename: plainName(file.filename) });
  const checked = scannerOptional();
  const key = await ctx.blobs.put(checked ? 'blob' : 'up', file.data);
  try {
    return await ctx.db.tx((q) => attachRow(q, viewer, draftId, { ...file, size: file.data.length }, key, checked ? 'not_scanned' : 'pending', sha256(file.data)));
  } catch (err) {
    await ctx.db.query('insert into blob_garbage (storage_key) values ($1) on conflict do nothing', [key]);
    throw err;
  }
}

/** A connected mailbox has no queue for checks: a file is looked at while it is being attached, and a doubtful one is turned away. */
async function addVetted(ctx: Ctx, viewer: Viewer, draftId: string, file: { filename: string; contentType: string; data: Buffer }) {
  const v = await vet(file.data, file.filename);
  if (v.status === 'infected') throw new AppError(422, 'infected', `${file.filename} contains a virus, so it wasn’t attached.`);
  if (v.status === 'blocked') throw new AppError(415, 'blocked_file', `${file.filename} can’t be attached. ${v.note}`);
  const key = await ctx.blobs.put('blob', file.data);
  try {
    return await ctx.db.tx((q) => attachRow(q, viewer, draftId, { ...file, size: file.data.length }, key, v.status, sha256(file.data)));
  } catch (err) {
    await ctx.blobs.remove(key);
    throw err;
  }
}

/** Approves one file and returns a link that accepts exactly that many bytes, for ten minutes. */
export async function beginUpload(ctx: Ctx, viewer: Viewer, draftId: string, file: NewFile) {
  if (!ctx.blobs.direct) throw new AppError(409, 'not_direct', 'Reload Tomex and attach the file again.');
  const key = newKey('up');
  const saved = await ctx.db.tx((q) => attachRow(q, viewer, draftId, file, key, 'uploading'));
  return { file: saved, upload: await ctx.blobs.direct.upload(key, file.size, file.contentType) };
}

/** The browser says it has finished. Storage is asked, not the browser, before the file joins the scan queue. */
export async function finishUpload(ctx: Ctx, viewer: Viewer, draftId: string, id: string) {
  const [file] = await ctx.db.query('select * from attachments where id = $1 and message_id = $2 and user_id = $3', [id, draftId, viewer.id]);
  if (!file) throw notFound('That file');
  if (file.scan_status === 'uploading') {
    if ((await ctx.blobs.size(file.storage_key)) !== file.size_bytes) throw new AppError(409, 'upload_incomplete', `${file.filename} didn't finish uploading. Attach it again.`);
    await ctx.db.query(`update attachments set scan_status = 'pending' where id = $1 and scan_status = 'uploading'`, [id]);
    return { scan: 'pending' };
  }
  return { scan: file.scan_status as string };
}

/** Just the check results, so an open message can follow them without reloading its text. */
export async function fileStates(ctx: Ctx, viewer: Viewer, messageId: string) {
  await own(ctx.db, viewer, messageId);
  return Object.fromEntries((await ctx.db.query('select id, scan_status from attachments where message_id = $1 and user_id = $2', [messageId, viewer.id])).map((r) => [r.id, r.scan_status]));
}

export async function removeAttachment(ctx: Ctx, viewer: Viewer, draftId: string, attachmentId: string) {
  await ctx.db.tx(async (q) => {
    await ownDraft(q, viewer, draftId);
    await q.query('delete from attachments where id = $1 and message_id = $2', [attachmentId, draftId]);
    await resize(q, draftId);
    if (config.personal) await q.query('update messages set imap_append = true, date = now() where id = $1', [draftId]);
  });
}

export async function getAttachment(ctx: Ctx, viewer: Viewer, id: string, wish: Wish = 'ask') {
  if (config.personal) return openFile(ctx, viewer.id, id, wish);
  const [file] = await ctx.db.query('select filename, content_type, storage_key, size_bytes, scan_status, sha256 from attachments where id = $1 and user_id = $2', [id, viewer.id]);
  if (!file) throw notFound('That file');
  if (file.scan_status === 'infected') throw new AppError(410, 'infected', `${file.filename} was removed because it contains a virus.`);
  const damaged = new AppError(409, 'damaged', `${file.filename} no longer matches the copy that was checked, so it is locked. Ask the sender for another copy.`);
  if (file.scan_status === 'damaged') throw damaged;
  if (!usable(file.scan_status)) throw new AppError(423, 'not_checked', `${file.filename} hasn't passed the virus check yet. Try again in a minute.`);
  // These exact bytes go to the reader. Storage isn't asked again, so nothing can change between the check and the download.
  const data = await readChecked(ctx.blobs, file.storage_key, file.sha256).catch(async (err) => {
    if (err instanceof IntegrityError) { await markDamaged(ctx, file.storage_key, file.sha256); throw damaged; }
    fault('storage', err);
    throw new AppError(503, 'storage', `${file.filename} can't be fetched right now. Try again in a minute.`);
  });
  return { filename: file.filename as string, contentType: file.content_type as string, sha256: file.sha256 as string, data };
}

/** Outside recipients a day. New accounts start lower, because that is where spam comes from. */
async function outsideLimit(q: Queryable, viewer: Viewer) {
  const [first, week, later] = await setting<[number, number, number]>(q, 'outside_daily_limits');
  const days = (Date.now() - viewer.created_at.getTime()) / 86_400_000, 
    // An address at Tomex proves nothing: anyone can open one, and confirm the next from it.
    confirmed = Boolean(viewer.recovery_email_verified_at) && localKey(viewer.recovery_email) === null;
  const cap = (n: number) => Math.min(viewer.daily_send_limit, confirmed ? 2 * n : n);
  return { now: cap(days < 1 ? first : days < 7 ? week : later), hint: `${days < 7 ? ` It rises to ${cap(days < 1 ? week : later)} ${days < 1 ? 'tomorrow' : 'after your first week'}.` : ''}${confirmed || config.personal ? '' : ` Confirming a recovery email${viewer.recovery_email_verified_at ? ' at another provider' : ''} doubles it.`}` };
}

/** Validates a draft and places it in the outbox. The worker dispatches it once the undo window closes. */
export async function sendDraft(ctx: Ctx, viewer: Viewer, id: string, sendAt?: Date) {
  // Nothing here runs around the clock, so a promise to send at 3 a.m. couldn't be kept.
  if (sendAt && config.personal) throw new AppError(400, 'no_schedule', 'Sending later isn’t available for connected mailboxes.', 'sendAt');
  if (sendAt && (sendAt.getTime() < Date.now() + 30_000 || sendAt.getTime() > Date.now() + 366 * 86_400_000)) throw new AppError(400, 'invalid', 'Choose a time in the next year.', 'sendAt');
  return ctx.db.tx(async (q) => {
    await q.query('select 1 from users where id = $1 for update', [viewer.id]); // serialises the daily-limit check
    // Suspending an account ends its sessions, and nothing may leave after that.
    const [here] = await q.query('select 1 from sessions where id = $1', [viewer.session_id]);
    if (!here) throw new AppError(401, 'signed_out', 'Sign in to continue.');
    const m = await ownDraft(q, viewer, id);
    const all: Address[] = [...m.recipients_to, ...m.recipients_cc, ...m.recipients_bcc];
    if (!all.length) throw new AppError(400, 'no_recipients', 'Add at least one recipient.', 'to');
    if (all.length > 100) throw new AppError(400, 'too_many', 'Send to 100 people or fewer at a time.', 'to');
    const bad = all.find((a) => !isEmail(a.address));
    if (bad) throw new AppError(400, 'bad_address', `“${bad.address}” isn't a complete email address.`, 'to');

    const files = await q.query('select filename, scan_status from attachments where message_id = $1', [id]);
    const infected = files.find((f) => f.scan_status === 'infected'), broken = files.find((f) => f.scan_status === 'damaged'), unfinished = files.find((f) => f.scan_status === 'uploading');
    if (infected) throw new AppError(422, 'infected', `${infected.filename} contains a virus. Remove it before sending.`);
    if (broken) throw new AppError(422, 'damaged', `${broken.filename} no longer matches the copy that was checked. Remove it and attach it again.`);
    if (unfinished) throw new AppError(409, 'upload_incomplete', `${unfinished.filename} didn't finish uploading. Remove it or attach it again.`);

    const stopped = files.find((f) => f.scan_status === 'blocked');
    if (stopped) throw new AppError(422, 'blocked', `${stopped.filename} is blocked and can’t be sent. Remove it before sending.`);

    // Limits on strangers protect the sending everyone shares, which one careless account can get blocked. Where mailboxes are at a provider, everyone was invited, so they aren't needed.
    const outside = config.personal ? 0 : all.filter((a) => localKey(a.address) === null).length;
    if (outside) {
      if (viewer.sending_paused_until > new Date()) throw new AppError(403, 'sending_paused', `Mail to other providers is paused for this account until ${viewer.sending_paused_until.toUTCString().replace(/:\d\d GMT/, ' UTC')}, because ${viewer.sending_paused_reason}. Your draft is saved, and you can still write to Tomex addresses.`);
      // Only what they wrote is judged. A quoted original may well be spam they are reporting.
      if (spamScore({ subject: m.subject, text: htmlToText(m.body_html), html: m.body_html, attachments: files as { filename: string }[] }) >= (await setting<number>(q, 'spam_threshold'))) {
        throw new AppError(422, 'looks_like_spam', 'Other providers would treat this message as spam, so Tomex hasn’t sent it. Take out phrases about prizes, urgent payments or verifying accounts, and links that show a different address from where they lead. Your draft is saved.');
      }
    }
    const waiting = (await q.query(`select recipients_to || recipients_cc || recipients_bcc as people from messages where user_id = $1 and folder = 'outbox'`, [viewer.id])).flatMap((r) => r.people as Address[]);
    // Counted from what was sent, not from the messages, so deleting one gives nothing back.
    const [used] = await q.query(
      `select count(*)::int as n, (count(*) filter (where route = 'external'))::int as outside from deliveries where user_id = $1 and system_mail is null and created_at > now() - interval '1 day'`, [viewer.id]);
    const limitReached = (message: string) => new AppError(429, 'daily_limit', `${message} Your draft is saved.`);
    if (used!.n + waiting.length + all.length > viewer.daily_send_limit) throw limitReached(`This would pass the limit of ${viewer.daily_send_limit} recipients a day.`);
    const cap = await outsideLimit(q, viewer);
    if (outside && used!.outside + waiting.filter((a) => localKey(a.address) === null).length + outside > cap.now) throw limitReached(`This would pass your limit of ${cap.now} people outside Tomex a day.${cap.hint}`);

    if (config.personal) await assertAllowance(q, all.length);
    const at = sendAt ?? new Date(Date.now() + config.undoSeconds * 1000);
    await q.query(`update messages set folder = 'outbox', send_at = $2, date = now() where id = $1`, [id, at]);
    if (config.personal) {
      // A draft written in another program can carry any sender. The mailbox's own is the only one it may send as.
      const self = me(viewer);
      await q.query(`update messages set from_name = $2, from_address = $3, send_started_at = null, send_attempts = 0, send_problem = '', imap_append = true,
        message_id = case when message_id like '%@no-id.invalid>' then $4 else message_id end where id = $1`, [id, self.name, self.address, messageIdFor(self.address)]);
    }
    return { id, sendAt: at, scheduled: Boolean(sendAt) };
  });
}

export async function unsend(ctx: Ctx, viewer: Viewer, id: string) {
  const [row] = await ctx.db.query(`update messages set folder = 'drafts', send_at = null, send_problem = '' where id = $1 and user_id = $2 and folder = 'outbox' and send_started_at is null returning id`, [id, viewer.id]);
  if (!row) throw new AppError(409, 'already_sent', 'Too late to undo. The message has been sent.');
}

export async function retryDelivery(ctx: Ctx, viewer: Viewer, id: string) {
  await own(ctx.db, viewer, id);
  if (config.personal) throw new AppError(409, 'no_retry', 'Send it again from a new message. Its provider has already answered for this one.');
  if (!(await mailStatus(ctx.db)).outbound) throw new AppError(409, 'outbound_off', HELD);
  const rows = await ctx.db.query(
    `update deliveries set status = 'queued', attempts = 0, service_failures = 0, queued_at = now(), failure = null, fault = '', next_attempt_at = now(), detail = '', updated_at = now()
     where message_id = $1 and user_id = $2 and route = 'external' and status in ('held','bounced') returning id`, [id, viewer.id]);
  return { queued: rows.length };
}

// --- Organising ---

export const LABEL_COLORS = ['ink', 'sky', 'sea', 'leaf', 'marigold', 'brick', 'rose', 'plum'] as const;

const duplicate = (err: any) => {
  if (err.code === '23505') throw new AppError(409, 'duplicate', 'You already have a label with that name.', 'name');
  throw err;
};

export async function createLabel(ctx: Ctx, viewer: Viewer, name: string, color: string) {
  const [n] = await ctx.db.query('select count(*)::int as n from labels where user_id = $1', [viewer.id]);
  if (n!.n >= viewer.max_labels) throw new AppError(409, 'full', `You can have ${viewer.max_labels} labels. Delete one to add another.`);
  const [row] = await ctx.db.query('insert into labels (user_id, name, color) values ($1,$2,$3) returning id, name, color', [viewer.id, name, color]).catch(duplicate);
  return row!;
}
export async function updateLabel(ctx: Ctx, viewer: Viewer, id: string, name: string, color: string) {
  const [row] = await ctx.db.query('update labels set name = $3, color = $4 where id = $1 and user_id = $2 returning id, name, color', [id, viewer.id, name, color]).catch(duplicate);
  if (!row) throw notFound('That label');
  return row;
}
export const deleteLabel = (ctx: Ctx, viewer: Viewer, id: string) => ctx.db.query('delete from labels where id = $1 and user_id = $2', [id, viewer.id]);

export const listRules = (ctx: Ctx, viewer: Viewer) =>
  ctx.db.query('select id, field, contains, action, label_id as "labelId" from rules where user_id = $1 order by created_at', [viewer.id]);

export async function createRule(ctx: Ctx, viewer: Viewer, r: { field: string; contains: string; action: string; labelId?: string }) {
  const [n] = await ctx.db.query('select count(*)::int as n from rules where user_id = $1', [viewer.id]);
  if (n!.n >= viewer.max_rules) throw new AppError(409, 'full', `You can have ${viewer.max_rules} rules. Delete one to add another.`);
  if (r.action === 'label') {
    const [label] = await ctx.db.query('select 1 from labels where id = $1 and user_id = $2', [r.labelId ?? null, viewer.id]);
    if (!label) throw new AppError(400, 'invalid', 'Choose a label for this rule.', 'labelId');
  }
  await ctx.db.query('insert into rules (user_id, field, contains, action, label_id) values ($1,$2,$3,$4,$5)', [viewer.id, r.field, r.contains, r.action, r.action === 'label' ? r.labelId : null]);
}
export const deleteRule = (ctx: Ctx, viewer: Viewer, id: string) => ctx.db.query('delete from rules where id = $1 and user_id = $2', [id, viewer.id]);

export async function reportMessage(ctx: Ctx, viewer: Viewer, id: string, reason: string, note: string, shareExcerpt: boolean) {
  const m = await own(ctx.db, viewer, id);
  await ctx.db.query('insert into abuse_reports (reporter_id, sender, subject, reason, note, excerpt) values ($1,$2,$3,$4,$5,$6)',
    [viewer.id, m.from_address, shareExcerpt ? m.subject : '', reason, note, shareExcerpt ? m.body_text.slice(0, 2000) : null]);
}

/** People you've written to or heard from, for the recipient field. */
export const contacts = (ctx: Ctx, viewer: Viewer, q: string) => ctx.db.query(
  `select address, max(name) as name from (
     select from_address as address, from_name as name, date from messages where user_id = $1 and folder in ('inbox','archive')
     union all
     select lower(r->>'address'), r->>'name', date from messages, jsonb_array_elements(recipients_to || recipients_cc) r where user_id = $1 and folder = 'sent'
   ) p where (name || ' ' || address) ilike $2 and address <> $3 and address !~ '^(mailer-daemon|security|hello|noreply|no-reply)@' group by address order by max(date) desc limit 6`,
  [viewer.id, like(q), addressOf(viewer.username)]);

export async function storageBreakdown(ctx: Ctx, viewer: Viewer) {
  const [folders, largest, [files]] = await Promise.all([
    ctx.db.query('select folder, count(*)::int as count, sum(size_bytes)::bigint as bytes from messages where user_id = $1 group by folder order by 3 desc', [viewer.id]),
    ctx.db.query(`select id, folder, subject, from_name, from_address, date, size_bytes from messages where user_id = $1 and folder <> 'outbox' order by size_bytes desc limit 8`, [viewer.id]),
    ctx.db.query('select coalesce(sum(size_bytes), 0)::bigint as bytes from attachments where user_id = $1', [viewer.id]),
  ]);
  return {
    used: Number(viewer.storage_used), limit: Number(viewer.storage_bytes), attachments: Number(files!.bytes),
    folders: folders.map((f) => ({ ...f, bytes: Number(f.bytes) })),
    largest: largest.map((m) => ({ id: m.id, folder: m.folder, subject: m.subject, from: m.from_name || m.from_address, date: m.date, size: Number(m.size_bytes) })),
  };
}
