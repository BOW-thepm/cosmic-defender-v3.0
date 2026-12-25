import { randomUUID } from 'node:crypto';
import { appendFile } from 'node:fs/promises';
import { join } from 'node:path';
import nodemailer, { type Transporter } from 'nodemailer';
import { config } from '../config.ts';
import { setting, type Ctx } from '../context.ts';
import type { Queryable, Row } from '../db/index.ts';
import { addressOf, localKey, type Address } from '../lib/address.ts';
import { IntegrityError, readChecked } from '../lib/storage.ts';
import { cleanHtml, escapeHtml, htmlToText, previewOf } from '../lib/html.ts';
import { NOTICES, type LinkMail, writeLinkMail } from './links.ts';
import { markDamaged, settleBlocked, usable, usableSql, type ScanStatus } from './scanning.ts';
import { spamScore, type AuthResults } from './spam.ts';
import { isTrusted } from './trusted.ts';

export interface IncomingFile {
  filename: string; contentType: string; size: number; storageKey: string | null; contentId?: string | null; scan: ScanStatus; sha256?: string | null;
}
export interface Incoming {
  from: Address; to: Address[]; cc: Address[]; subject: string; html: string; text: string;
  messageId: string; inReplyTo?: string | null; references?: string[]; date?: Date;
  files: IncomingFile[]; auth?: AuthResults;
  /** Mail Tomex itself wrote: skips spam scoring and rules. */
  system?: boolean;
  /** Already promised to the sending server, so a mailbox that filled up since still gets it. */
  accepted?: boolean;
  important?: boolean;
}

export const newMessageId = () => `<${randomUUID()}@${config.mailDomain}>`;
export const recipientsText = (...lists: Address[][]) => lists.flat().map((a) => `${a.name} ${a.address}`).join(' ').trim();
const bytes = (...parts: string[]) => parts.reduce((n, p) => n + Buffer.byteLength(p), 0);

/** Addresses every mail domain has to answer (RFC 2142), plus DMARC reports. The longest-standing owner receives them. */
const ROLE_KEYS = new Set(['postmaster', 'abuse', 'hostmaster', 'dmarc']);

export type Lookup = { box: Row } | { box: null; mailboxId: string | null; reason: string };

/**
 * Says whether an address takes mail right now.
 *   active, suspended   yes. A suspended holder can't sign in, but nothing sent to them is lost.
 *   deactivated         yes for a grace period (a setting, 30 days at first), then refused.
 *   archived, closing   refused.
 * Every refusal has a reason, which callers log.
 */
export async function lookUp(q: Queryable, address: string): Promise<Lookup> {
  const none = { box: null, mailboxId: null, reason: 'No such mailbox' };
  const key = localKey(address);
  if (!key) return none;
  const select = `select u.id, u.username, u.status, u.storage_used, p.storage_bytes, u.status = 'deactivated'
      and u.status_changed_at > now() - make_interval(days => (select (value #>> '{}')::int from settings where key = 'deactivated_grace_days')) as in_grace
    from users u join plans p on p.id = u.plan_id`;
  const [u] = ROLE_KEYS.has(key)
    ? await q.query(`${select} where u.role = 'owner' and u.status = 'active' order by u.created_at limit 1`)
    : await q.query(`${select} where u.username_key = $1`, [key]);
  if (!u) return none;
  if (!['active', 'suspended'].includes(u.status) && !u.in_grace) return { box: null, mailboxId: u.id, reason: u.status === 'closing' ? 'Mailbox closed' : `Mailbox ${u.status}` };
  // Its holder can't make room while locked out, so there is as much again before mail has to wait.
  if (u.status !== 'active') u.storage_bytes = Number(u.storage_bytes) * 2;
  return { box: u };
}
/**
 * Where mail accepted at a given moment belongs. If the address has been given a new mailbox since, the message was
 * written to the previous holder, so it goes to the archive and the new holder never sees it.
 */
export async function lookUpAt(q: Queryable, address: string, at: Date): Promise<Lookup> {
  const found = await lookUp(q, address);
  const now = found.box ? found.box.id as string : found.mailboxId;
  if (!now || ROLE_KEYS.has(localKey(address)!)) return found;
  for (let id = now; ;) {
    const [u] = await q.query('select id, username, status, storage_used, previous_mailbox_id, created_at from users where id = $1', [id]);
    if (u!.previous_mailbox_id && u!.created_at > at) { id = u!.previous_mailbox_id; continue; }
    return id === now ? found : { box: { ...u!, storage_bytes: 0 } }; // already accepted, so room isn't checked
  }
}
export const findMailbox = async (q: Queryable, address: string): Promise<Row | null> => (await lookUp(q, address)).box;

async function threadFor(q: Queryable, userId: string, ids: (string | null | undefined)[]): Promise<string> {
  const known = ids.filter(Boolean);
  if (known.length) {
    const [row] = await q.query(
      'select thread_id from messages where user_id = $1 and message_id = any($2::text[]) order by date desc limit 1', [userId, known]);
    if (row) return row.thread_id;
  }
  return randomUUID();
}

export type LocalResult = { ok: true; id: string; folder: string } | { ok: false; reason: string; temporary?: boolean };

/** Puts one message into one Tomex mailbox: quota, spam, the owner's sender choices, then their rules. */
export async function deliverLocal(q: Queryable, mailbox: Row, m: Incoming): Promise<LocalResult> {
  const html = cleanHtml(m.html);
  const text = m.text || htmlToText(html);
  const size = bytes(html, text, m.subject) + m.files.reduce((n, f) => n + (f.scan === 'infected' ? 0 : f.size), 0);
  if (!m.system && !m.accepted && mailbox.storage_used + size > mailbox.storage_bytes) {
    return { ok: false, reason: 'The mailbox is full.', temporary: true };
  }
  const sender = m.from.address.toLowerCase();
  // A sending server that missed our reply will retry; the same message must not land twice.
  const [copy] = await q.query(`select id, folder from messages where user_id = $1 and message_id = $2 and from_address = $3 and folder not in ('sent','drafts','outbox') limit 1`, [mailbox.id, m.messageId, sender]);
  if (copy) return { ok: true, id: copy.id, folder: copy.folder };
  const trusted = !m.system && await isTrusted(q, sender, m.auth);
  const auth = m.auth && { ...m.auth, trusted };
  const score = m.system ? 0 : spamScore({ ...m, html, text, attachments: m.files });
  const [verdict] = await q.query('select verdict from sender_verdicts where user_id = $1 and address = $2', [mailbox.id, sender]);
  // "Not spam" is remembered by address, and an address is easy to fake. It counts only when the message proves its sender,
  // or came from inside Tomex, where senders are signed in.
  const domain = sender.slice(sender.lastIndexOf('@') + 1);
  const allowed = trusted || (verdict?.verdict === 'allow' && (!m.auth || m.auth.verified === domain));
  const isSpam = !m.system && (verdict?.verdict === 'spam' || (!allowed && score >= (await setting<number>(q, 'spam_threshold'))));

  const infected = m.files.some((f) => f.scan === 'infected');
  const effects = { folder: isSpam || infected ? 'spam' : 'inbox', read: false, star: false, important: m.important ?? false, labels: new Set<string>() };
  if (!isSpam && !infected && !m.system) {
    const fields: Record<string, string> = {
      from: `${m.from.name} ${sender}`, to: recipientsText(m.to, m.cc), subject: m.subject, body: text,
    };
    for (const rule of await q.query('select * from rules where user_id = $1 order by created_at', [mailbox.id])) {
      if (!fields[rule.field]!.toLowerCase().includes(rule.contains.toLowerCase())) continue;
      if (rule.action === 'label') effects.labels.add(rule.label_id);
      else if (rule.action === 'archive') effects.folder = 'archive';
      else if (rule.action === 'trash') effects.folder = 'trash';
      else if (rule.action === 'read') effects.read = true;
      else if (rule.action === 'star') effects.star = true;
      else if (rule.action === 'important') effects.important = true;
    }
  }
  const [row] = await q.query(
    `insert into messages (user_id, thread_id, folder, previous_folder, from_name, from_address, recipients_to, recipients_cc, recipients_text,
       subject, preview, body_html, body_text, is_read, is_starred, is_important, message_id, in_reply_to, reference_ids,
       size_bytes, spam_score, auth_results, date, trashed_at)
     values ($1,$2,$3,$4,$5,$6,$7::jsonb,$8::jsonb,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19::text[],$20,$21,$22::jsonb,$23,$24) returning id`,
    [mailbox.id, await threadFor(q, mailbox.id, [m.inReplyTo, ...(m.references ?? [])]), effects.folder,
      effects.folder === 'inbox' ? null : 'inbox', m.from.name, sender, JSON.stringify(m.to), JSON.stringify(m.cc),
      recipientsText(m.to, m.cc), m.subject, previewOf(text), html, text, effects.read, effects.star, effects.important,
      m.messageId, m.inReplyTo ?? null, m.references ?? [], size, score, auth ? JSON.stringify(auth) : null, m.date ?? new Date(),
      ['trash', 'spam'].includes(effects.folder) ? new Date() : null]);
  for (const f of m.files) {
    await q.query(
      `insert into attachments (user_id, message_id, filename, content_type, size_bytes, storage_key, content_id, scan_status, sha256)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [mailbox.id, row!.id, f.filename, f.contentType, f.size, f.storageKey, f.contentId ?? null, f.scan, f.sha256 ?? null]);
  }
  if (!m.system) await q.query('update users set last_received_at = now() where id = $1', [mailbox.id]);
  for (const label of effects.labels) {
    await q.query('insert into message_labels (message_id, label_id, user_id) values ($1,$2,$3)', [row!.id, label, mailbox.id]);
  }
  return { ok: true, id: row!.id, folder: effects.folder };
}

const systemSender = (local: string, name: string): Address => ({ name, address: addressOf(local) });
const paragraph = (lines: string[]) => lines.map((l) => `<p>${escapeHtml(l)}</p>`).join('');

/** Writes a message from Tomex into the person's own inbox. Works with no external infrastructure. */
export async function notifyInside(q: Queryable, userId: string, kind: 'security' | 'welcome' | 'bounce', subject: string, lines: string[]) {
  const [user] = await q.query('select id, username, first_name, last_name, 0 as storage_used, 1 as storage_bytes from users where id = $1', [userId]);
  if (!user) return;
  const from = { security: systemSender('security', 'Tomex Security'), welcome: systemSender('hello', 'Tomex Mail'), bounce: systemSender('mailer-daemon', 'Mail Delivery') }[kind];
  await deliverLocal(q, user, {
    from, to: [{ name: `${user.first_name} ${user.last_name}`, address: addressOf(user.username) }], cc: [], subject,
    html: paragraph(lines), text: lines.join('\n\n'), messageId: newMessageId(), files: [], system: true, important: kind === 'security',
  });
}

/** Mail Tomex sends to a recovery address. Outside addresses are queued for the mail host, which writes the link as it sends. */
export async function sendSystemMail(q: Queryable, userId: string, to: string, kind: LinkMail) {
  const mailbox = await findMailbox(q, to);
  if (mailbox) {
    const mail = await writeLinkMail(q, userId, to, kind);
    if (!mail) return;
    await deliverLocal(q, mailbox, {
      from: systemSender('security', 'Tomex Security'), to: [{ name: '', address: to }], cc: [], subject: mail.subject,
      html: cleanHtml(paragraph(mail.lines).replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1">$1</a>')), text: mail.lines.join('\n\n'),
      messageId: newMessageId(), files: [], system: true,
    });
    return;
  }
  // Asking twice sends one mail, not two.
  await q.query(`delete from deliveries where user_id = $1 and message_id is null and status in ('queued','deferred') and system_mail->>'kind' = $2 and (not $4::boolean or recipient = $3)`, [userId, kind, to, NOTICES.includes(kind)]);
  await q.query(`insert into deliveries (user_id, system_mail, recipient, route, status) values ($1,$2::jsonb,$3,'external','queued')`, [userId, JSON.stringify({ kind }), to]);
}

export const HELD = 'Not sent. Tomex is not connected to other mail providers yet.';

/** Moves due messages from the outbox to Sent, delivers to Tomex mailboxes and queues the rest. */
export async function dispatchDue(ctx: Ctx, batch = 25): Promise<number> {
  await settleBlocked(ctx);
  let sent = 0;
  while (sent < batch) {
    const done = await ctx.db.tx(async (q) => {
      const [m] = await q.query(
        `select m.*, u.username, u.first_name, u.last_name from messages m join users u on u.id = m.user_id
         where m.folder = 'outbox' and m.send_at <= now() and u.status = 'active'
           and not exists (select 1 from attachments a where a.message_id = m.id and not ${usableSql('a.scan_status')})
         order by m.send_at limit 1 for update of m skip locked`);
      if (!m) return false;
      const html = m.body_html + m.quoted_html;
      const text = htmlToText(html);
      const files = await q.query('select * from attachments where message_id = $1', [m.id]);
      const size = bytes(html, text, m.subject) + files.reduce((n, f) => n + f.size_bytes, 0);
      await q.query(
        `update messages set folder = 'sent', date = now(), send_at = null, scan_notice_at = null, body_html = $2, body_text = $3, quoted_html = '', size_bytes = $4 where id = $1`,
        [m.id, html, text, size]);

      const seen = new Set<string>();
      for (const r of [...m.recipients_to, ...m.recipients_cc, ...m.recipients_bcc] as Address[]) {
        const address = r.address.toLowerCase();
        if (seen.has(address)) continue;
        seen.add(address);
        let route = 'external', status = config.outbound.smtpUrl ? 'queued' : 'held', detail = config.outbound.smtpUrl ? '' : HELD;
        if (localKey(address) !== null) {
          route = 'internal';
          const found = await lookUp(q, address);
          const result: LocalResult = found.box
            ? await deliverLocal(q, found.box, {
                from: { name: m.from_name, address: m.from_address }, to: m.recipients_to, cc: m.recipients_cc, subject: m.subject,
                html, text, messageId: m.message_id, inReplyTo: m.in_reply_to, references: m.reference_ids,
                files: files.map((f) => ({ filename: f.filename, contentType: f.content_type, size: f.size_bytes, storageKey: f.storage_key, contentId: f.content_id, scan: f.scan_status, sha256: f.sha256 })),
              })
            : { ok: false, reason: found.mailboxId ? `${address} no longer accepts mail.` : `There is no Tomex mailbox at ${address}.` };
          status = result.ok ? 'delivered' : 'bounced';
          detail = result.ok ? '' : result.reason;
          if (!result.ok) await bounceNotice(q, m.user_id, m.subject, address, result.reason);
        }
        await q.query('insert into deliveries (user_id, message_id, recipient, route, status, detail) values ($1,$2,$3,$4,$5,$6)',
          [m.user_id, m.id, address, route, status, detail]);
        if (status === 'delivered') await q.query('update users set last_sent_at = now() where id = $1', [m.user_id]);
      }
      return true;
    });
    if (!done) break;
    sent++;
  }
  return sent;
}

const bounceNotice = (q: Queryable, userId: string, subject: string, recipient: string, reason: string) =>
  notifyInside(q, userId, 'bounce', `Not delivered: ${subject || '(no subject)'}`, [
    `Your message could not be delivered to ${recipient}.`, `Reason: ${reason}`, 'Check the address, then send it again from your Sent folder.',
  ]);

let transport: Transporter | undefined;
export function relay(): Transporter {
  const { smtpUrl, dkimKey, dkimSelector } = config.outbound;
  return (transport ??= nodemailer.createTransport({
    url: smtpUrl!, connectionTimeout: 15_000, socketTimeout: 60_000,
    ...(dkimKey ? { dkim: { domainName: config.mailDomain, keySelector: dkimSelector, privateKey: dkimKey } } : {}),
  } as any));
}
export const resetRelay = () => { transport = undefined; };

const BACKOFF_MINUTES = [1, 5, 30, 120, 360, 720, 1440];
/** Someone locked out is waiting for this one, and after two hours they will have asked again. */
const RESET_BACKOFF_MINUTES = [1, 1, 2, 3, 5, 5, 10, 10, 15, 15, 20, 30];
const RESET_LIFETIME_MS = 2 * 3_600_000;

/** Hands queued external mail to the configured relay. Rows are leased, so several workers can run. */
export async function deliverExternal(ctx: Ctx, batch = 20): Promise<number> {
  if (!config.outbound.smtpUrl) {
    for (const d of await ctx.db.query(`update deliveries set status = 'held', detail = $1, updated_at = now() where message_id is null and status in ('queued','deferred') returning *`, [HELD])) {
      if (config.production || !d.system_mail) continue;
      const mail = await writeLinkMail(ctx.db, d.user_id, d.recipient, d.system_mail.kind);
      if (!mail) continue;
      // The link goes to a file only this machine's user can read. Even here the log never holds one.
      const file = join(config.dataDir, 'dev-mail.txt');
      await appendFile(file, `${new Date().toISOString()}\nTo: ${d.recipient}\nSubject: ${mail.subject}\n\n${mail.lines.join('\n')}\n\n----\n\n`, { mode: 0o600 });
      console.info(`[dev] Outside delivery is off. "${mail.subject}" was written to ${file}`);
    }
    return 0;
  }
  const claimed = await ctx.db.query(
    `update deliveries set attempts = attempts + 1, next_attempt_at = now() + interval '5 minutes', updated_at = now()
     where id in (select id from deliveries where status in ('queued','deferred') and next_attempt_at <= now()
                  order by message_id is not null, next_attempt_at limit $1 for update skip locked) returning *`, [batch]);
  await Promise.all(claimed.map(async (d) => {
    const isReset = d.system_mail?.kind === 'password_reset';
    const backoff = isReset ? RESET_BACKOFF_MINUTES : BACKOFF_MINUTES;
    try {
      if (isReset && Date.now() - d.created_at.getTime() > RESET_LIFETIME_MS) {
        await ctx.db.query(`update deliveries set status = 'bounced', detail = 'Too old to send. A new link can be requested.', updated_at = now() where id = $1`, [d.id]);
        return;
      }
      const mail = await compose(ctx, d);
      if (!mail) {
        await ctx.db.query(`update deliveries set status = 'bounced', detail = 'Not sent. The mailbox or its recovery address changed first.', updated_at = now() where id = $1`, [d.id]);
        return;
      }
      const info = await relay().sendMail(mail);
      await ctx.db.query(`update deliveries set status = 'accepted', detail = $2, updated_at = now() where id = $1`,
        [d.id, String(info.response ?? '').slice(0, 300)]);
      if (d.message_id) await ctx.db.query('update users set last_sent_at = now() where id = $1', [d.user_id]);
    } catch (err: any) {
      // Only a refusal of this message or recipient is permanent. A bad login or dead relay is ours to fix, so keep retrying.
      const refused = ['EENVELOPE', 'EMESSAGE'].includes(err.code) && err.responseCode >= 500;
      const detail = String(err.response ?? err.message).slice(0, 300);
      if (!refused && d.attempts <= backoff.length) {
        await ctx.db.query(`update deliveries set status = 'deferred', detail = $2, next_attempt_at = now() + make_interval(mins => $3), updated_at = now() where id = $1`,
          [d.id, detail, backoff[d.attempts - 1]]);
        return;
      }
      await ctx.db.tx(async (q) => {
        await q.query(`update deliveries set status = 'bounced', detail = $2, updated_at = now() where id = $1`, [d.id, detail]);
        if (d.message_id) {
          const [m] = await q.query('select subject from messages where id = $1', [d.message_id]);
          await bounceNotice(q, d.user_id, m?.subject ?? '', d.recipient, detail);
        }
      });
    }
  }));
  return claimed.length;
}

async function compose(ctx: Ctx, d: Row) {
  if (!d.message_id) {
    const mail = await writeLinkMail(ctx.db, d.user_id, d.recipient, d.system_mail.kind);
    if (!mail) return null;
    const { subject, lines } = mail;
    const from = addressOf('security');
    return { from: { name: 'Tomex Security', address: from }, to: d.recipient, subject, text: lines.join('\n\n'), envelope: { from, to: d.recipient } };
  }
  const [m] = await ctx.db.query('select * from messages where id = $1', [d.message_id]);
  const files = await ctx.db.query('select * from attachments where message_id = $1', [d.message_id]);
  if (files.some((f) => !usable(f.scan_status))) throw new Error('An attachment has not passed the virus check');
  const people = (list: Address[]) => list.map((a) => ({ name: a.name, address: a.address }));
  return {
    from: { name: m!.from_name, address: m!.from_address }, to: people(m!.recipients_to), cc: people(m!.recipients_cc),
    subject: m!.subject, html: m!.body_html, text: m!.body_text, messageId: m!.message_id, date: m!.date,
    inReplyTo: m!.in_reply_to ?? undefined, references: m!.reference_ids,
    attachments: await Promise.all(files.map(async (f) => ({
      filename: f.filename, contentType: f.content_type, content: await readChecked(ctx.blobs, f.storage_key, f.sha256).catch(async (err) => { if (err instanceof IntegrityError) await markDamaged(ctx, f.storage_key, f.sha256); throw err; }), cid: f.content_id ?? undefined,
    }))),
    envelope: { from: m!.from_address, to: d.recipient },
  };
}

/** Recounts a message after its text or files change. Quarantined files don't use up anyone's storage. */
export const resize = (q: Queryable, id: string) => q.query(
  `update messages m set size_bytes = octet_length(body_html) + octet_length(body_text) + octet_length(quoted_html) + octet_length(subject)
     + coalesce((select sum(size_bytes) from attachments a where a.message_id = m.id and a.scan_status <> 'infected'), 0)::bigint where id = $1`, [id]);
