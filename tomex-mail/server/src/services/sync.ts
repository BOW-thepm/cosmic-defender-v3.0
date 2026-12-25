/**
 * Keeps Tomex's working copy of a connected mailbox in step with the original at the provider.
 *
 * What changed here is passed on first, then what changed there is read. Each message remembers the state its original was last
 * known to be in (imap_folder, imap_uid, imap_read, imap_starred). A difference on this side is a change to pass on; a difference
 * on the other side is one to take over; and when both moved, the one made here wins, because it was passed on first.
 * The original is never deleted because something is missing here. Only a deletion someone made in Tomex does that.
 */
import { randomUUID } from 'node:crypto';
import type { FetchMessageObject, ImapFlow } from 'imapflow';
import { config } from '../config.ts';
import type { Ctx } from '../context.ts';
import type { Queryable, Row } from '../db/index.ts';
import { isEmail, type Address } from '../lib/address.ts';
import { cleanHtml, htmlToText, previewOf, textToHtml } from '../lib/html.ts';
import { fault } from '../lib/log.ts';
import { answered, lostLine, ProviderError, responds } from '../lib/provider.ts';
import { headerLines, outline, senderChecks } from '../lib/structure.ts';
import { categoryFor } from './categories.ts';
import { applyRules, recipientsText, type Effects } from './delivery.ts';
import { withImap } from './mailboxes.ts';
import { appendWaiting } from './outgoing.ts';

export const SYNC_SECONDS = 60;
const PASS_MS = 20_000, LEASE_MINUTES = 5, TEXT_LIMIT = 2_000_000, BATCH = 50;

/** Tomex's folders and how providers usually name them. The provider's own marking is used first. */
const FOLDERS = [
  { folder: 'inbox', use: '\\Inbox', names: ['inbox'], make: 'INBOX' }, { folder: 'sent', use: '\\Sent', names: ['sent', 'sent items', 'sent messages'], make: 'Sent' },
  { folder: 'drafts', use: '\\Drafts', names: ['drafts', 'draft'], make: 'Drafts' }, { folder: 'archive', use: '\\Archive', names: ['archive', 'archives'], make: 'Archive' },
  { folder: 'spam', use: '\\Junk', names: ['junk', 'spam', 'junk email', 'junk mail'], make: 'Junk' }, { folder: 'trash', use: '\\Trash', names: ['trash', 'deleted items', 'deleted messages', 'bin'], make: 'Trash' },
] as const;

export class Paths {
  private found = new Map<string, string>();
  private client: ImapFlow;
  private prefix = '';
  constructor(client: ImapFlow) { this.client = client; }
  static async read(client: ImapFlow) {
    const paths = new Paths(client);
    const all = (await client.list()).filter((e) => !e.flags.has('\\Noselect') && !e.flags.has('\\NonExistent'));
    for (const f of FOLDERS) {
      const hit = f.folder === 'inbox' ? all.find((e) => e.path.toUpperCase() === 'INBOX')
        : all.find((e) => e.specialUse === f.use && e.specialUseSource !== 'name') ?? all.find((e) => (f.names as readonly string[]).includes(e.name.toLowerCase()));
      if (hit) paths.found.set(f.folder, hit.path);
    }
    paths.prefix = (client.namespace as any)?.prefix ?? '';
    return paths;
  }
  get(folder: string) { return this.found.get(folder); }
  /** Some providers don't have an Archive until something is put in it. */
  async make(folder: string): Promise<string> {
    const known = this.found.get(folder);
    if (known) return known;
    const made = await this.client.mailboxCreate(this.prefix + FOLDERS.find((f) => f.folder === folder)!.make);
    await this.client.mailboxSubscribe(made.path).catch(() => {});
    this.found.set(folder, made.path);
    return made.path;
  }
}

async function inFolder<T>(client: ImapFlow, path: string, work: () => Promise<T>): Promise<T> {
  const lock = await client.getMailboxLock(path);
  try { return await work(); } finally { lock.release(); }
}
const validityOf = (client: ImapFlow) => String((client.mailbox as any)?.uidValidity ?? '');
const chunks = <T>(list: T[], size: number) => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size));

/** The numbers we hold only mean something while the folder is still the same one. Otherwise they could name other people's messages. */
const sameFolder = async (q: Queryable, id: string, folder: string, client: ImapFlow) =>
  (await q.query('select 1 from mailbox_folders where user_id = $1 and folder = $2 and uid_validity = $3', [id, folder, validityOf(client)])).length > 0;

/** Passes on what was done in Tomex: deletions, read and starred marks, moves, and messages that exist only here. */
async function push(ctx: Ctx, id: string, client: ImapFlow, paths: Paths): Promise<boolean> {
  let refused = false; // the provider said no: it stays on the list, to be asked again at the usual pace
  const gone = new Map<string, number[]>();
  for (const d of await ctx.db.query('select folder, uid from mailbox_deletions where user_id = $1', [id])) gone.set(d.folder, [...(gone.get(d.folder) ?? []), Number(d.uid)]);
  for (const [folder, uids] of gone) {
    const path = paths.get(folder);
    if (path) {
      let no = false;
      await inFolder(client, path, async () => {
        if (await sameFolder(ctx.db, id, folder, client)) for (const some of chunks(uids, 200)) no = !await answered(client, client.messageDelete(some.join(','), { uid: true })) || no;
      });
      if (no) { refused = true; continue; }
    }
    await ctx.db.query('delete from mailbox_deletions where user_id = $1 and folder = $2 and uid = any($3::bigint[])', [id, folder, uids]);
  }

  const changed = await ctx.db.query(
    `select id, folder, imap_folder, imap_uid, is_read, is_starred, imap_read, imap_starred from messages
     where user_id = $1 and imap_uid is not null and not imap_append and folder <> 'outbox' and (folder <> imap_folder or is_read <> imap_read or is_starred <> imap_starred)`, [id]);
  const byFolder = new Map<string, Row[]>();
  for (const m of changed) byFolder.set(m.imap_folder, [...(byFolder.get(m.imap_folder) ?? []), m]);
  for (const [folder, rows] of byFolder) {
    const path = paths.get(folder);
    if (!path) continue;
    const targets = new Map<string, string>();
    for (const r of rows) if (r.folder !== folder) targets.set(r.folder, await paths.make(r.folder));
    await inFolder(client, path, async () => {
      if (!await sameFolder(ctx.db, id, folder, client)) return; // read again below, and matched up by message
      const flag = async (column: 'read' | 'starred', name: string) => {
        for (const on of [true, false]) {
          for (const some of chunks(rows.filter((r) => r[`is_${column}`] === on && r[`imap_${column}`] !== on), 200)) {
            const range = some.map((r) => r.imap_uid).join(',');
            if (!await answered(client, on ? client.messageFlagsAdd(range, [name], { uid: true }) : client.messageFlagsRemove(range, [name], { uid: true }))) { refused = true; continue; }
            await ctx.db.query(`update messages set imap_${column} = $2 where user_id = $1 and imap_folder = $3 and imap_uid = any($4::bigint[])`, [id, on, folder, some.map((r) => r.imap_uid)]);
          }
        }
      };
      await flag('read', '\\Seen');
      await flag('starred', '\\Flagged');
      for (const [to, target] of targets) {
        for (const some of chunks(rows.filter((r) => r.folder === to), 200)) {
          const moved = await answered(client, client.messageMove(some.map((r) => r.imap_uid).join(','), target, { uid: true }));
          if (!moved) { refused = true; continue; }
          for (const r of some) {
            const uid = moved.uidMap?.get(Number(r.imap_uid));
            // Without a new number it is found again by its Message-ID when that folder is read. One that is missing had already gone somewhere else.
            if (uid || !moved.uidMap) await ctx.db.query('update messages set imap_folder = $3, imap_uid = $4 where id = $1 and user_id = $2 and imap_folder = $5 and imap_uid = $6', [r.id, id, to, uid ?? null, folder, r.imap_uid]);
          }
        }
      }
    });
  }
  await appendWaiting(ctx, id, client, paths);
  return refused;
}

const person = (list: { name?: string; address?: string }[] | undefined): Address[] => (list ?? []).filter((a) => a.address).map((a) => ({ name: (a.name ?? '').replace(/[\r\n\0]+/g, ' ').slice(0, 200), address: a.address!.toLowerCase().replace(/[\s\0]/g, '').slice(0, 254) }));

async function readText(client: ImapFlow, uid: number, parts: { part: string; html: boolean; size: number }[]) {
  let html = '';
  for (const p of parts.slice(0, 20)) {
    const got = await client.download(String(uid), p.part, { uid: true, maxBytes: TEXT_LIMIT });
    if (!(await answered(client, Promise.resolve(got.content)))) continue;
    const pieces: Buffer[] = [];
    for await (const c of got.content!) pieces.push(c as Buffer);
    const text = Buffer.concat(pieces).toString('utf8').replace(/\0/g, '');
    html += p.html ? text : textToHtml(text);
    if (p.size > TEXT_LIMIT) html += `<p>This message is too long to show in full. The rest is at ${config.personal!.provider}.</p>`;
  }
  return cleanHtml(html);
}

/** Puts a message with the ones it belongs to, in whatever order they are read. */
async function threadOf(q: Queryable, id: string, messageId: string, references: string[]): Promise<string> {
  const [row] = await q.query(`select thread_id from messages where user_id = $1 and (message_id = any($2::text[]) or reference_ids && $3::text[]) order by date desc limit 1`, [id, references, [messageId, ...references]]);
  return row?.thread_id ?? randomUUID();
}

interface Found { folder: string; uid: number; read: boolean; starred: boolean; messageId: string }

/** A message that is already here under an old number, or one Tomex put there itself. Finding it keeps its labels and avoids a second copy. */
async function adopt(q: Queryable, id: string, m: Found, vanished: string[]): Promise<boolean> {
  const [row] = await q.query(
    `select id, folder, imap_folder from messages where user_id = $1 and message_id = $2 and not imap_append and folder <> 'outbox'
       and ((id = any($4::uuid[]) and folder <> 'drafts' and $3 <> 'drafts') or (imap_uid is null and coalesce(imap_folder, case when folder in ('sent','drafts') then folder end) = $3))
     order by imap_uid is null desc limit 1 for update`, [id, m.messageId, m.folder, vanished]);
  if (!row) return false;
  // Moved in Tomex since: that move is still to be passed on. Otherwise it is now wherever it was found.
  const pending = row.imap_folder && row.folder !== row.imap_folder && row.folder !== m.folder;
  const folder = pending ? row.folder : m.folder;
  await q.query(
    `update messages set imap_folder = $3, imap_uid = $4, is_read = case when is_read = imap_read then $5 else is_read end, is_starred = case when is_starred = imap_starred then $6 else is_starred end, imap_read = $5, imap_starred = $6,
       previous_folder = case when folder <> $7 then folder else previous_folder end, trashed_at = case when folder = $7 then trashed_at when $7 in ('trash','spam') then now() end, folder = $7 where id = $1 and user_id = $2`,
    [row.id, id, m.folder, m.uid, m.read, m.starred, folder]);
  return true;
}

async function add(ctx: Ctx, id: string, client: ImapFlow, folder: string, isNew: boolean, msg: FetchMessageObject, vanished: string[]): Promise<boolean> {
  const e = msg.envelope ?? {}, uid = msg.uid;
  const known: Found = { folder, uid, read: msg.flags?.has('\\Seen') ?? false, starred: msg.flags?.has('\\Flagged') ?? false, messageId: (e.messageId || `<${validityOf(client)}.${uid}.${folder}@no-id.invalid>`).slice(0, 998) };
  if ((await ctx.db.query('select 1 from mailbox_deletions where user_id = $1 and folder = $2 and uid = $3', [id, folder, uid])).length) return false;
  if (await ctx.db.tx((q) => adopt(q, id, known, vanished))) return true;

  const { texts, files } = msg.bodyStructure ? outline(msg.bodyStructure) : { texts: [], files: [] };
  const html = msg.bodyStructure ? await readText(client, uid, texts) : `<p>This message is damaged or written in a way Tomex can’t read. The original is in ${config.personal!.provider}’s webmail.</p>`, text = htmlToText(html);
  const from = person(e.from)[0] ?? person(e.sender)[0] ?? { name: '', address: '' };
  const to = person(e.to), cc = person(e.cc), subject = (e.subject ?? '').replace(/[\r\n\0]+/g, ' ').slice(0, 998);
  const references = [...new Set([...(headerLines(msg.headers, 'references').join(' ').match(/<[^<>\s]+>/g) ?? []), ...(e.inReplyTo?.match(/<[^<>\s]+>/g) ?? [])])].slice(-30);
  const arrived = new Date(msg.internalDate ?? Date.now()), written = e.date ? new Date(e.date) : arrived;
  // A sender can write any date. One from the future would sit on top of the inbox for ever.
  const date = Number.isNaN(written.getTime()) || written.getTime() > arrived.getTime() + 86_400_000 ? arrived : written;
  const outgoing = folder === 'sent' || folder === 'drafts';
  const auth = outgoing ? null : senderChecks(msg.headers, config.personal!.authServer, from.address);

  return ctx.db.tx(async (q) => {
    await q.query('select 1 from users where id = $1 for update', [id]);
    if ((await q.query('select 1 from messages where user_id = $1 and imap_folder = $2 and imap_uid = $3', [id, folder, uid])).length) return false;
    const effects: Effects = { folder, read: known.read, star: known.starred, important: false, labels: new Set() };
    if (isNew && (folder === 'inbox' || folder === 'spam')) {
      const [choice] = await q.query('select verdict from sender_verdicts where user_id = $1 and address = $2', [id, from.address]);
      if (folder === 'inbox' && choice?.verdict === 'spam') effects.folder = 'spam';
      // An address is easy to fake, so an earlier "Not junk" only counts when the message proves its sender.
      else if (folder === 'spam' && choice?.verdict === 'allow' && auth?.verified) effects.folder = 'inbox';
      if (effects.folder === 'inbox') await applyRules(q, id, { from: `${from.name} ${from.address}`, to: recipientsText(to, cc), subject, body: text }, effects);
    }
    const [row] = await q.query(
      `insert into messages (user_id, thread_id, folder, previous_folder, from_name, from_address, recipients_to, recipients_cc, recipients_bcc, recipients_text, subject, preview, body_html, body_text,
         is_read, is_starred, is_important, message_id, in_reply_to, reference_ids, size_bytes, auth_results, date, trashed_at, category, reply_to, imap_folder, imap_uid, imap_read, imap_starred)
       values ($1,$2,$3,$4,$5,$6,$7::jsonb,$8::jsonb,$9::jsonb,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20::text[],$21,$22::jsonb,$23,$24,$25,$26::jsonb,$27,$28,$29,$30) returning id`,
      [id, await threadOf(q, id, known.messageId, references), effects.folder, ['trash', 'spam', 'archive'].includes(effects.folder) ? 'inbox' : null, from.name, from.address, JSON.stringify(to), JSON.stringify(cc), JSON.stringify(person(e.bcc)),
        recipientsText(to, cc), subject, previewOf(text), html, text, effects.read, effects.star, effects.important, known.messageId, e.inReplyTo ?? null, references, msg.size ?? 0, auth ? JSON.stringify(auth) : null,
        date, ['trash', 'spam'].includes(effects.folder) ? new Date() : null, outgoing ? 'primary' : await categoryFor(q, id, from.address, subject), JSON.stringify(person(e.replyTo).filter((a) => isEmail(a.address) && a.address !== from.address).slice(0, 20)),
        folder, uid, known.read, known.starred]);
    for (const f of files) {
      await q.query(`insert into attachments (user_id, message_id, filename, content_type, size_bytes, storage_key, content_id, part, scan_status, note) values ($1,$2,$3,$4,$5,null,$6,$7,$8,$9)`,
        [id, row!.id, f.filename, f.contentType, f.size, f.contentId, f.part, f.blocked ? 'blocked' : 'not_scanned', f.blocked]);
    }
    for (const label of effects.labels) await q.query('insert into message_labels (message_id, label_id, user_id) values ($1,$2,$3)', [row!.id, label, id]);
    if (isNew && folder === 'inbox') await q.query('update users set last_received_at = now() where id = $1', [id]);
    return true;
  });
}

interface Work { folder: string; path: string; fresh: number[]; newFrom: number; state: string }

/** Reads what is in the provider's folders. Returns how much changed here, and whether there is more to copy than fitted into one pass. */
async function pull(ctx: Ctx, id: string, client: ImapFlow, paths: Paths, until: number): Promise<{ changed: number; more: boolean }> {
  let changed = 0;
  const work: Work[] = [], vanished: string[] = [];
  if (!(await responds(client))) throw lostLine(); // also so that the folder still open from before is counted as it is now
  for (const { folder } of FOLDERS) {
    const path = paths.get(folder);
    if (!path) continue;
    const s = await answered(client, client.status(path, { messages: true, uidNext: true, uidValidity: true, unseen: true, highestModseq: true }));
    if (!s) {
      if (folder === 'inbox') throw new ProviderError('unreachable', `${config.personal!.provider} didn’t let Tomex look at the Inbox.`);
      fault('imap', new Error('The provider refused to describe a folder'), { mailbox: id, folder });
      continue;
    }
    const state = [s.uidValidity, s.uidNext, s.messages, s.unseen, s.highestModseq ?? ''].join('/');
    const [was] = await ctx.db.query('select * from mailbox_folders where user_id = $1 and folder = $2', [id, folder]);
    // Servers that count every change say when nothing happened. The others are read through again every ten minutes.
    if (was && was.path === path && was.seen_state === state && (s.highestModseq || Date.now() - was.scanned_at?.getTime() < 600_000)) continue;
    await inFolder(client, path, async () => {
      const validity = validityOf(client), next = Number((client.mailbox as any).uidNext ?? 1);
      if (!was || was.uid_validity !== validity) {
        // A folder that was made anew counts its messages from the start again, so every number we hold for it is worthless.
        await ctx.db.tx(async (q) => {
          await q.query('update messages set imap_uid = null where user_id = $1 and imap_folder = $2', [id, folder]);
          await q.query('delete from mailbox_deletions where user_id = $1 and folder = $2', [id, folder]);
          await q.query(`insert into mailbox_folders (user_id, folder, path, uid_validity, new_from) values ($1,$2,$3,$4,$5)
            on conflict (user_id, folder) do update set path = excluded.path, uid_validity = excluded.uid_validity, new_from = excluded.new_from, seen_state = ''`, [id, folder, path, validity, next]);
        });
      }
      const there = new Map<number, [boolean, boolean]>();
      const exists = Number((client.mailbox as any).exists);
      let listed = 0;
      if (exists) for await (const m of client.fetch('1:*', { uid: true, flags: true })) { listed++; if (!m.flags?.has('\\Deleted')) there.set(m.uid, [m.flags?.has('\\Seen') ?? false, m.flags?.has('\\Flagged') ?? false]); }
      // A list that was cut short would make everything missing from it look deleted.
      if (listed < exists && listed < Number((client.mailbox as any).exists)) throw new ProviderError('unreachable', `${config.personal!.provider} didn’t answer in full.`);
      const uids = [...there.keys()];
      changed += (await ctx.db.query(
        `update messages m set is_read = case when m.is_read = m.imap_read then r.seen else m.is_read end, is_starred = case when m.is_starred = m.imap_starred then r.flagged else m.is_starred end, imap_read = r.seen, imap_starred = r.flagged
         from unnest($3::bigint[], $4::boolean[], $5::boolean[]) r(uid, seen, flagged)
         where m.user_id = $1 and m.imap_folder = $2 and m.imap_uid = r.uid and (m.imap_read <> r.seen or m.imap_starred <> r.flagged) returning m.id`,
        [id, folder, uids, uids.map((u) => there.get(u)![0]), uids.map((u) => there.get(u)![1])])).length;
      const here = await ctx.db.query('select id, imap_uid from messages where user_id = $1 and imap_folder = $2 and imap_uid is not null', [id, folder]);
      const have = new Set(here.map((m) => Number(m.imap_uid)));
      vanished.push(...here.filter((m) => !there.has(Number(m.imap_uid))).map((m) => m.id as string));
      const [f] = await ctx.db.query('select new_from from mailbox_folders where user_id = $1 and folder = $2', [id, folder]);
      work.push({ folder, path, state, newFrom: Number(f!.new_from), fresh: uids.filter((u) => !have.has(u)).sort((a, b) => b - a) });
    });
  }

  let more = false;
  for (const w of work) {
    for (const some of chunks(w.fresh, BATCH)) {
      if (Date.now() > until) { more = true; break; }
      await inFolder(client, w.path, async () => {
        const batch: FetchMessageObject[] = [];
        for await (const m of client.fetch(some.join(','), { uid: true, flags: true, envelope: true, bodyStructure: true, internalDate: true, size: true, headers: ['references', 'authentication-results'] }, { uid: true })) batch.push(m);
        if (batch.length < some.length && !(await responds(client))) throw lostLine();
        for (const m of batch.sort((a, b) => b.uid - a.uid)) {
          if (Date.now() > until) { more = true; return; }
          try { if (await add(ctx, id, client, w.folder, m.uid >= w.newFrom, m, vanished)) changed++; } catch (err) {
            if (!client.usable || err instanceof ProviderError) throw err;
            // One message that can't be read mustn't keep the rest away, and mustn't go missing in silence either.
            fault('imap', err, { mailbox: id, uid: m.uid });
            const stub = { ...m, bodyStructure: undefined, headers: undefined, envelope: { date: undefined, subject: 'A message Tomex couldn’t read', messageId: `<${validityOf(client)}.${m.uid}.${w.folder}@no-id.invalid>` } } as FetchMessageObject;
            if (await add(ctx, id, client, w.folder, false, stub, vanished)) changed++;
          }
        }
      });
      if (more) break;
    }
    if (more) break;
  }
  if (more) return { changed, more };

  // Everything has been read, so what still can't be found was deleted there. Whatever is only here, or was changed here since, stays.
  await ctx.db.tx(async (q) => {
    await q.query('select 1 from users where id = $1 for update', [id]);
    await q.query(`update messages set imap_uid = null, imap_folder = null where user_id = $1 and id = any($2::uuid[]) and imap_append and imap_uid is not null`, [id, await stillMissing(q, id, vanished, work)]);
    changed += (await q.query(`delete from messages where user_id = $1 and not imap_append and folder <> 'outbox'
      and (id = any($2::uuid[]) or (imap_uid is null and imap_folder = any($3::text[]))) returning id`, [id, await stillMissing(q, id, vanished, work), work.map((w) => w.folder)])).length;
    for (const w of work) await q.query('update mailbox_folders set seen_state = $3, scanned_at = now() where user_id = $1 and folder = $2', [id, w.folder, w.state]);
  });
  return { changed, more };
}
/** Of the messages that weren't where they used to be, those that haven't turned up anywhere else. */
async function stillMissing(q: Queryable, id: string, vanished: string[], work: Work[]): Promise<string[]> {
  if (!vanished.length) return [];
  const fresh = new Map(work.map((w) => [w.folder, new Set(w.fresh)]));
  return (await q.query('select id, imap_folder, imap_uid from messages where user_id = $1 and id = any($2::uuid[])', [id, vanished])).filter((m) => !fresh.get(m.imap_folder)?.has(Number(m.imap_uid))).map((m) => m.id as string);
}

export interface SyncResult { changed: number; more: boolean; status: string; problem: string; syncedAt: Date | null; working?: boolean }
const stateOf = async (q: Queryable, id: string, r: { changed: number; more: boolean; working?: boolean }): Promise<SyncResult> => {
  const [b] = await q.query('select status, problem, importing, synced_at from mailboxes where user_id = $1', [id]);
  return { ...r, more: r.more || Boolean(b?.importing && b.status === 'ok'), status: b?.status ?? 'ok', problem: b?.problem ?? '', syncedAt: b?.synced_at ?? null };
};

/** One pass over one mailbox. "ask" is a person pressing Refresh, who needn't wait for the next try after a failure. */
export async function syncMailbox(ctx: Ctx, id: string, ask = false, budget = PASS_MS): Promise<SyncResult> {
  const [box] = await ctx.db.query(
    `update mailboxes set busy_until = now() + interval '${LEASE_MINUTES} minutes' where user_id = $1 and status <> 'sign_in' and (busy_until is null or busy_until < now())
       and (failures = 0 or next_sync_at <= now() or ($2::boolean and tried_at < now() - interval '15 seconds')) returning user_id`, [id, ask]);
  if (!box) return stateOf(ctx.db, id, { changed: 0, more: false, working: true });
  let result = { changed: 0, more: false }, refused = false;
  try {
    result = await withImap(ctx, id, 'sync', async (client) => {
      const paths = await Paths.read(client);
      refused = await push(ctx, id, client, paths);
      return pull(ctx, id, client, paths, Date.now() + budget);
    });
    const [again] = await ctx.db.query(`select 1 from messages where user_id = $1 and imap_uid is not null and not imap_append and folder <> 'outbox' and (folder <> imap_folder or is_read <> imap_read or is_starred <> imap_starred)
      union all select 1 from mailbox_deletions where user_id = $1 limit 1`, [id]);
    await ctx.db.query(`update mailboxes set status = 'ok', problem = '', failures = 0, tried_at = now(), synced_at = now(), importing = importing and $2, next_sync_at = now() + make_interval(secs => $3) where user_id = $1`, [id, result.more, result.more || (again && !refused) ? 1 : SYNC_SECONDS]);
  } catch (err) {
    if (!(err instanceof ProviderError)) {
      fault('imap', err, { mailbox: id });
      await ctx.db.query(`update mailboxes set failures = failures + 1, tried_at = now(), next_sync_at = now() + interval '1 minute' where user_id = $1`, [id]);
    }
  } finally {
    await ctx.db.query('update mailboxes set busy_until = null where user_id = $1', [id]).catch((err) => fault('database', err));
  }
  return stateOf(ctx.db, id, result);
}

/** For a machine that is always on. Without one, open Tomex pages ask for this themselves. */
export async function syncDue(ctx: Ctx, most = 5) {
  const due: Row[] = await ctx.db.query(`select user_id from mailboxes where status <> 'sign_in' and next_sync_at <= now() and (busy_until is null or busy_until < now()) order by next_sync_at limit $1`, [most]);
  await Promise.all(due.map((b) => syncMailbox(ctx, b.user_id)));
}
