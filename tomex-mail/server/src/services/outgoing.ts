/**
 * Mail leaving a connected mailbox. The provider's server takes each message once, for everyone it is addressed to, and the
 * provider keeps the Sent copy that Tomex stores there. Tomex never reports a message as sent until the provider has accepted it,
 * and never sends one again by itself when it can't tell whether the provider did.
 */
import type { ImapFlow } from 'imapflow';
import MailComposer from 'nodemailer/lib/mail-composer/index.js';
import type { Ctx } from '../context.ts';
import type { Queryable, Row } from '../db/index.ts';
import type { Address } from '../lib/address.ts';
import { AppError } from '../lib/errors.ts';
import { htmlToText } from '../lib/html.ts';
import { fault } from '../lib/log.ts';
import { ProviderError, SendError, submit } from '../lib/provider.ts';
import { readChecked } from '../lib/storage.ts';
import { outline } from '../lib/structure.ts';
import { giveBack, takeRoom } from './allowance.ts';
import { bounceNotice, newMessageId, notifyInside } from './delivery.ts';
import { materialise } from './files.ts';
import { loginFor, markFailure, nudge } from './mailboxes.ts';
import type { Paths } from './sync.ts';

const people = (list: Address[]) => list.map((a) => ({ name: a.name, address: a.address }));
const everyone = (m: Row) => [...new Set(([...m.recipients_to, ...m.recipients_cc, ...m.recipients_bcc] as Address[]).map((a) => a.address.toLowerCase()))];

/** The message as bytes. "own" is the holder's copy, which also says who got a blind copy. What is sent never does. */
async function write(ctx: Ctx, m: Row, own: boolean): Promise<Buffer> {
  const attachments = [];
  for (const f of await ctx.db.query('select * from attachments where message_id = $1 order by filename', [m.id])) {
    if (!['clean', 'not_scanned'].includes(f.scan_status) || !f.storage_key) throw new AppError(422, 'blocked', `${f.filename} can’t be sent. Remove it from the message.`);
    attachments.push({ filename: f.filename, contentType: f.content_type, cid: f.content_id ?? undefined, content: await readChecked(ctx.blobs, f.storage_key, f.sha256) });
  }
  const html = m.body_html + m.quoted_html;
  const node = new MailComposer({
    from: { name: m.from_name, address: m.from_address }, to: people(m.recipients_to), cc: people(m.recipients_cc), ...(own ? { bcc: people(m.recipients_bcc) } : {}),
    subject: m.subject, html, text: htmlToText(html), messageId: m.message_id, date: m.date, inReplyTo: m.in_reply_to ?? undefined, references: m.reference_ids, attachments,
    disableFileAccess: true, disableUrlAccess: true,
  }).compile();
  (node as any).keepBcc = own;
  return node.build();
}

const WAIT_MINUTES = [1, 2, 5, 10, 15, 30], GIVE_UP_HOURS = 24, UNSURE_MINUTES = 10;
/** A provider holds up a stranger's first message for a few minutes on purpose, and may be busy, so both simply mean later. */
const again = (ctx: Ctx, m: Row, problem: string, waits = WAIT_MINUTES) => ctx.db.query(
  `update messages set send_started_at = null, send_problem = $2, send_at = now() + make_interval(mins => $3) where id = $1`, [m.id, problem, waits[Math.min(m.send_attempts, waits.length) - 1]]);
/** Each try the provider answers uses up some of the day's allowance, so there are few of them. */
const ANSWERED_WAIT_MINUTES = [5, 15, 60, 180, 360];

/** Puts a message back where it can be read and changed, and says why. */
async function back(q: Queryable, m: Row, title: string, lines: string[]) {
  await q.query(`update messages set folder = 'drafts', send_at = null, send_started_at = null, send_attempts = 0, send_problem = '', imap_append = true where id = $1`, [m.id]);
  await notifyInside(q, m.user_id, 'bounce', `${title}: ${m.subject || '(no subject)'}`, lines);
}
const maybeSent = (m: Row) => ['Tomex lost its connection just as this message was being handed over, so it can’t tell whether it was sent.',
  `It may have reached ${everyone(m).join(', ')}. Ask them before you send it again.`, 'A copy is in Drafts.'];

async function sendOne(ctx: Ctx, m: Row) {
  try {
    const login = await loginFor(ctx.db, m.user_id);
    await materialise(ctx, m.id);
    const to = everyone(m), bytes = await write(ctx, m, false);
    const room = await takeRoom(ctx.db, to.length);
    if ('until' in room) {
      // Not a try: nothing was asked of the provider.
      await ctx.db.query(`update messages set send_started_at = null, send_attempts = send_attempts - 1, send_problem = $2, send_at = $3 where id = $1`,
        [m.id, 'Not sent yet. The mail plan’s allowance for today is used up. It goes out by itself when there is room again.', room.until]);
      return;
    }
    const done = await submit(login, to, bytes).catch(async (err) => { if (err instanceof SendError && !err.tried) await giveBack(ctx.db, room.id); throw err; });
    // It has left. Until that is written down it could be taken for a message that never went, so a database hiccup is waited out.
    for (let attempt = 1; ; attempt++) {
      try { await ctx.db.tx((q) => sent(q, m, to, done)); break; } catch (err) {
        fault('database', err, { message: m.id });
        if (attempt === 5) return; // it is returned to Drafts later, as one that may have been sent
        await new Promise((r) => setTimeout(r, attempt * 500));
      }
    }
  } catch (err) {
    if (err instanceof SendError && err.outcome === 'unsure') return ctx.db.tx((q) => back(q, m, 'This may not have been sent', maybeSent(m)));
    if (err instanceof SendError && err.signIn) {
      await markFailure(ctx.db, m.user_id, new ProviderError('sign_in', err.message));
      return again(ctx, m, `${err.message} Reconnect the mailbox and it goes out.`);
    }
    if (err instanceof AppError && err.code === 'reconnect') return again(ctx, m, err.message);
    const temporary = err instanceof SendError ? err.temporary : !(err instanceof AppError) || err.status >= 500 || err.code === 'moved';
    if (!(err instanceof SendError) && !(err instanceof AppError)) fault('relay', err, { message: m.id });
    const reason = err instanceof SendError || err instanceof AppError ? err.message : 'Something broke on our side.';
    if (temporary && Date.now() - m.date.getTime() < GIVE_UP_HOURS * 3_600_000) return again(ctx, m, `Not sent yet. ${reason}`, err instanceof SendError && err.tried ? ANSWERED_WAIT_MINUTES : WAIT_MINUTES);
    await ctx.db.tx((q) => back(q, m, 'Not sent', [`Your message to ${everyone(m).join(', ')} was not sent.`, `Reason: ${reason}`, 'It is back in Drafts, so you can change it and send it again.']));
  }
}

async function sent(q: Queryable, m: Row, to: string[], done: Awaited<ReturnType<typeof submit>>) {
  await q.query('select 1 from users where id = $1 for update', [m.user_id]);
  const [now] = await q.query('select imap_folder, imap_uid from messages where id = $1', [m.id]);
  // The draft kept at the provider has served its purpose.
  if (now?.imap_uid) await q.query('insert into mailbox_deletions (user_id, folder, uid) values ($1,$2,$3) on conflict do nothing', [m.user_id, now.imap_folder, now.imap_uid]);
  await q.query(
    `update messages set folder = 'sent', date = now(), send_at = null, send_started_at = null, send_attempts = 0, send_problem = '', body_html = body_html || quoted_html, body_text = $2, quoted_html = '',
       is_read = true, imap_folder = null, imap_uid = null, imap_read = true, imap_append = true where id = $1`, [m.id, htmlToText(m.body_html + m.quoted_html)]);
  const no = new Map(done.refused.map((r) => [r.address, r.reason]));
  for (const address of to) {
    const reason = no.get(address);
    await q.query(`insert into deliveries (user_id, message_id, recipient, route, status, detail, sent_at) values ($1,$2,$3,'external',$4,$5,$6)`, [m.user_id, m.id, address, reason ? 'bounced' : 'accepted', reason ?? done.answer, reason ? null : new Date()]);
    if (reason) await bounceNotice(q, m.user_id, m.subject, address, reason);
  }
  await q.query('update users set last_sent_at = now() where id = $1', [m.user_id]);
  await nudge(q, m.user_id);
}

/** Sends what is due, for one mailbox or for all. */
export async function sendDue(ctx: Ctx, userId?: string): Promise<number> {
  // Tomex stopped in the middle of these. They may have gone, so a person has to decide.
  for (const m of await ctx.db.query(`select * from messages where folder = 'outbox' and send_started_at < now() - interval '${UNSURE_MINUTES} minutes' and ($1::uuid is null or user_id = $1::uuid)`, [userId ?? null])) {
    await ctx.db.tx(async (q) => { if ((await q.query(`select 1 from messages where id = $1 and folder = 'outbox' and send_started_at = $2 for update`, [m.id, m.send_started_at])).length) await back(q, m, 'This may not have been sent', maybeSent(m)); });
  }
  const due = await ctx.db.query(
    `update messages m set send_started_at = now(), send_attempts = send_attempts + 1 from users u
     where u.id = m.user_id and m.id in (select x.id from messages x join mailboxes b on b.user_id = x.user_id
       where x.folder = 'outbox' and x.send_at <= now() and x.send_started_at is null and b.status <> 'sign_in' and ($1::uuid is null or x.user_id = $1::uuid) and not exists (select 1 from users o where o.id = b.owner_id and o.status <> 'active') order by x.send_at limit 5 for update of x skip locked)
     returning m.*`, [userId ?? null]);
  await Promise.all(due.map((m) => sendOne(ctx, m)));
  return due.length;
}

/** Someone may still be typing, so a draft goes up once it has been left alone for a while. */
export const DRAFT_REST_SECONDS = 20;

/** Stores messages that exist only here at the provider: Sent copies, and drafts, which replace the version before. */
export async function appendWaiting(ctx: Ctx, id: string, client: ImapFlow, paths: Paths) {
  const waiting = await ctx.db.query(
    `select m.*, m.date::text as version from messages m where user_id = $1 and imap_append and folder <> 'outbox' and (folder <> 'drafts' or date < now() - make_interval(secs => $2)) order by date limit 20`, [id, DRAFT_REST_SECONDS]);
  for (const m of waiting) {
    try { await store(ctx, id, client, paths, m); } catch (err) {
      if (!client.usable || err instanceof ProviderError) throw err;
      fault('imap', err, { message: m.id }); // one message that can't be stored doesn't hold up the rest, and stays marked as waiting
    }
  }
}

async function store(ctx: Ctx, id: string, client: ImapFlow, paths: Paths, m: Row) {
  const path = await paths.make(m.folder), isDraft = m.folder === 'drafts';
  const inside = async <T>(where: string, work: () => Promise<T>) => { const lock = await client.getMailboxLock(where); try { return await work(); } finally { lock.release(); } };
  const find = async (): Promise<number[]> => { const got = await client.search({ header: { 'message-id': m.message_id } }, { uid: true }); if (!got) throw new Error('The provider did not answer the search'); return got as number[]; };
  const old = m.imap_uid ? { folder: m.imap_folder as string, uid: Number(m.imap_uid) } : null;

  await materialise(ctx, m.id);
  // One that is there already was stored by the provider itself, or by a try whose answer got lost.
  const before = old ? [] : await inside(path, find);
  let uid = !isDraft ? before.at(-1) : undefined;
  if (!uid) {
    const flags = [m.is_read && '\\Seen', m.is_starred && '\\Flagged', isDraft && '\\Draft'].filter(Boolean) as string[];
    const put = await client.append(path, await write(ctx, m, true), flags, m.date);
    if (!put) throw new Error('The provider did not store the message');
    uid = put.uid ?? (await inside(path, find)).at(-1);
    if (!uid) throw new Error('The stored message could not be found again');
  }
  const { validity, files } = await inside(path, async () => {
    const got = await client.fetchOne(String(uid), { bodyStructure: true }, { uid: true });
    if (!got) throw new Error('The stored message could not be read back');
    return { validity: String((client.mailbox as any).uidValidity), files: got.bodyStructure ? outline(got.bodyStructure).files : [] };
  });

  await ctx.db.tx(async (q) => {
    await q.query('select 1 from users where id = $1 for update', [id]);
    await q.query(`insert into mailbox_folders (user_id, folder, path, uid_validity, new_from) values ($1,$2,$3,$4,$5) on conflict do nothing`, [id, m.folder, path, validity, uid]);
    const drop = (folder: string, uids: number[]) => q.query('insert into mailbox_deletions (user_id, folder, uid) select $1, $2, unnest($3::bigint[]) on conflict do nothing', [id, folder, uids]);
    const [now] = await q.query('select folder, date::text as version, imap_append from messages where id = $1 and user_id = $2 for update', [m.id, id]);
    if (!now || (now.folder === 'sent' && isDraft)) { await drop(m.folder, [uid!, ...before.filter((u) => u !== uid)]); return; } // deleted or sent in the meantime
    if (old) await drop(old.folder, [old.uid]);
    if (isDraft) await drop(m.folder, before.filter((u) => u !== uid));
    const settled = now.version === m.version;
    // It may have been read in as a new message already, after an earlier try whose answer got lost.
    await q.query('delete from messages where user_id = $1 and imap_folder = $2 and imap_uid = $3 and id <> $4', [id, m.folder, uid, m.id]);
    await q.query('update messages set imap_folder = $3, imap_uid = $4, imap_read = $5, imap_starred = $6, imap_append = $7 where id = $1 and user_id = $2', [m.id, id, m.folder, uid, m.is_read, m.is_starred, !settled]);
    if (isDraft || !settled) return;
    // The provider has the files of a sent message now, so the database needn't keep them too.
    const mine = await q.query('select id, filename from attachments where message_id = $1', [m.id]), parts = new Map(files.map((f) => [f.filename, f.part]));
    if (parts.size === mine.length && mine.every((f) => parts.has(f.filename))) for (const f of mine) await q.query('update attachments set part = $2, storage_key = null where id = $1', [f.id, parts.get(f.filename)]);
  });
}

/** Only for a name the provider can't mistake for another message's. */
export const messageIdFor = (address: string) => newMessageId(address.slice(address.lastIndexOf('@') + 1));
