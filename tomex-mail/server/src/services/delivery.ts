import { randomUUID } from 'node:crypto';
import nodemailer, { type Transporter } from 'nodemailer';
import { config } from '../config.ts';
import { setting, type Ctx } from '../context.ts';
import type { Queryable, Row } from '../db/index.ts';
import { addressOf, localKey, type Address } from '../lib/address.ts';
import { cleanHtml, escapeHtml, htmlToText, previewOf } from '../lib/html.ts';
import { spamScore, type AuthResults } from './spam.ts';

export interface IncomingFile {
  filename: string; contentType: string; size: number; storageKey: string; contentId?: string | null; scan: 'clean' | 'not_scanned';
}
export interface Incoming {
  from: Address; to: Address[]; cc: Address[]; subject: string; html: string; text: string;
  messageId: string; inReplyTo?: string | null; references?: string[]; date?: Date;
  files: IncomingFile[]; auth?: AuthResults;
  /** Mail Tomex itself wrote: skips spam scoring and rules. */
  system?: boolean;
  important?: boolean;
}

export const newMessageId = () => `<${randomUUID()}@${config.mailDomain}>`;
export const recipientsText = (...lists: Address[][]) => lists.flat().map((a) => `${a.name} ${a.address}`).join(' ').trim();
const bytes = (...parts: string[]) => parts.reduce((n, p) => n + Buffer.byteLength(p), 0);

/** Addresses every mail domain has to answer (RFC 2142), plus DMARC reports. The longest-standing owner receives them. */
const ROLE_KEYS = new Set(['postmaster', 'abuse', 'hostmaster', 'dmarc']);

/** Finds an active mailbox for one of our addresses. */
export async function findMailbox(q: Queryable, address: string): Promise<Row | null> {
  const key = localKey(address);
  if (!key) return null;
  const select = 'select u.id, u.username, u.storage_used, p.storage_bytes from users u join plans p on p.id = u.plan_id';
  const [user] = ROLE_KEYS.has(key)
    ? await q.query(`${select} where u.role = 'owner' and u.status = 'active' order by u.created_at limit 1`)
    : await q.query(`${select} where u.username_key = $1 and u.status = 'active'`, [key]);
  return user ?? null;
}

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
  const size = bytes(html, text, m.subject) + m.files.reduce((n, f) => n + f.size, 0);
  if (!m.system && mailbox.storage_used + size > mailbox.storage_bytes) {
    return { ok: false, reason: 'The mailbox is full.', temporary: true };
  }
  const sender = m.from.address.toLowerCase();
  // A sending server that missed our reply will retry; the same message must not land twice.
  const [copy] = await q.query(`select id, folder from messages where user_id = $1 and message_id = $2 and from_address = $3 and folder not in ('sent','drafts','outbox') limit 1`, [mailbox.id, m.messageId, sender]);
  if (copy) return { ok: true, id: copy.id, folder: copy.folder };
  const score = m.system ? 0 : spamScore({ ...m, html, text, attachments: m.files });
  const [verdict] = await q.query('select verdict from sender_verdicts where user_id = $1 and address = $2', [mailbox.id, sender]);
  const isSpam = !m.system && (verdict ? verdict.verdict === 'spam' : score >= (await setting<number>(q, 'spam_threshold')));

  const effects = { folder: isSpam ? 'spam' : 'inbox', read: false, star: false, important: m.important ?? false, labels: new Set<string>() };
  if (!isSpam && !m.system) {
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
      m.messageId, m.inReplyTo ?? null, m.references ?? [], size, score, m.auth ? JSON.stringify(m.auth) : null, m.date ?? new Date(),
      ['trash', 'spam'].includes(effects.folder) ? new Date() : null]);
  for (const f of m.files) {
    await q.query(
      `insert into attachments (user_id, message_id, filename, content_type, size_bytes, storage_key, content_id, scan_status)
       values ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [mailbox.id, row!.id, f.filename, f.contentType, f.size, f.storageKey, f.contentId ?? null, f.scan]);
  }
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

/** Mail Tomex sends to an address someone gave us, such as a password reset link. */
export async function sendSystemMail(q: Queryable, userId: string, to: string, subject: string, lines: string[]) {
  const mailbox = await findMailbox(q, to);
  if (mailbox) {
    await deliverLocal(q, mailbox, {
      from: systemSender('security', 'Tomex Security'), to: [{ name: '', address: to }], cc: [], subject,
      html: cleanHtml(paragraph(lines).replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1">$1</a>')), text: lines.join('\n\n'),
      messageId: newMessageId(), files: [], system: true,
    });
    return;
  }
  const live = Boolean(config.outbound.smtpUrl);
  if (!live && !config.production) console.info(`[dev] Outside delivery is off. Mail to ${to}: "${subject}"\n${lines.join('\n')}`);
  // Links are secrets: never keep them for mail that cannot go out.
  await q.query(
    `insert into deliveries (user_id, system_mail, recipient, route, status, detail) values ($1,$2::jsonb,$3,'external',$4,$5)`,
    [userId, live ? JSON.stringify({ subject, lines }) : null, to, live ? 'queued' : 'held', live ? '' : HELD]);
}

export const HELD = 'Not sent. Tomex is not connected to other mail providers yet.';

/** Moves due messages from the outbox to Sent, delivers to Tomex mailboxes and queues the rest. */
export async function dispatchDue(ctx: Ctx, batch = 25): Promise<number> {
  let sent = 0;
  while (sent < batch) {
    const done = await ctx.db.tx(async (q) => {
      const [m] = await q.query(
        `select m.*, u.username, u.first_name, u.last_name from messages m join users u on u.id = m.user_id
         where m.folder = 'outbox' and m.send_at <= now() and u.status = 'active'
         order by m.send_at limit 1 for update of m skip locked`);
      if (!m) return false;
      const html = m.body_html + m.quoted_html;
      const text = htmlToText(html);
      const files = await q.query('select * from attachments where message_id = $1', [m.id]);
      const size = bytes(html, text, m.subject) + files.reduce((n, f) => n + f.size_bytes, 0);
      await q.query(
        `update messages set folder = 'sent', date = now(), send_at = null, body_html = $2, body_text = $3, quoted_html = '', size_bytes = $4 where id = $1`,
        [m.id, html, text, size]);

      const seen = new Set<string>();
      for (const r of [...m.recipients_to, ...m.recipients_cc, ...m.recipients_bcc] as Address[]) {
        const address = r.address.toLowerCase();
        if (seen.has(address)) continue;
        seen.add(address);
        let route = 'external', status = config.outbound.smtpUrl ? 'queued' : 'held', detail = config.outbound.smtpUrl ? '' : HELD;
        if (localKey(address) !== null) {
          route = 'internal';
          const mailbox = await findMailbox(q, address);
          const result: LocalResult = mailbox
            ? await deliverLocal(q, mailbox, {
                from: { name: m.from_name, address: m.from_address }, to: m.recipients_to, cc: m.recipients_cc, subject: m.subject,
                html, text, messageId: m.message_id, inReplyTo: m.in_reply_to, references: m.reference_ids,
                files: files.map((f) => ({ filename: f.filename, contentType: f.content_type, size: f.size_bytes, storageKey: f.storage_key, contentId: f.content_id, scan: f.scan_status })),
              })
            : { ok: false, reason: `There is no Tomex mailbox at ${address}.` };
          status = result.ok ? 'delivered' : 'bounced';
          detail = result.ok ? '' : result.reason;
          if (!result.ok) await bounceNotice(q, m.user_id, m.subject, address, result.reason);
        }
        await q.query('insert into deliveries (user_id, message_id, recipient, route, status, detail) values ($1,$2,$3,$4,$5,$6)',
          [m.user_id, m.id, address, route, status, detail]);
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

/** Hands queued external mail to the configured relay. Rows are leased, so several workers can run. */
export async function deliverExternal(ctx: Ctx, batch = 20): Promise<number> {
  if (!config.outbound.smtpUrl) return 0;
  const claimed = await ctx.db.query(
    `update deliveries set attempts = attempts + 1, next_attempt_at = now() + interval '5 minutes', updated_at = now()
     where id in (select id from deliveries where status in ('queued','deferred') and next_attempt_at <= now()
                  order by next_attempt_at limit $1 for update skip locked) returning *`, [batch]);
  await Promise.all(claimed.map(async (d) => {
    try {
      const info = await relay().sendMail(await compose(ctx, d));
      await ctx.db.query(`update deliveries set status = 'accepted', detail = $2, system_mail = null, updated_at = now() where id = $1`,
        [d.id, String(info.response ?? '').slice(0, 300)]);
    } catch (err: any) {
      // Only a refusal of this message or recipient is permanent. A bad login or dead relay is ours to fix, so keep retrying.
      const refused = ['EENVELOPE', 'EMESSAGE'].includes(err.code) && err.responseCode >= 500;
      const detail = String(err.response ?? err.message).slice(0, 300);
      if (!refused && d.attempts <= BACKOFF_MINUTES.length) {
        await ctx.db.query(`update deliveries set status = 'deferred', detail = $2, next_attempt_at = now() + make_interval(mins => $3), updated_at = now() where id = $1`,
          [d.id, detail, BACKOFF_MINUTES[d.attempts - 1]]);
        return;
      }
      await ctx.db.tx(async (q) => {
        await q.query(`update deliveries set status = 'bounced', detail = $2, system_mail = null, updated_at = now() where id = $1`, [d.id, detail]);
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
    const { subject, lines } = d.system_mail as { subject: string; lines: string[] };
    const from = addressOf('security');
    return { from: { name: 'Tomex Security', address: from }, to: d.recipient, subject, text: lines.join('\n\n'), envelope: { from, to: d.recipient } };
  }
  const [m] = await ctx.db.query('select * from messages where id = $1', [d.message_id]);
  const files = await ctx.db.query('select * from attachments where message_id = $1', [d.message_id]);
  const people = (list: Address[]) => list.map((a) => ({ name: a.name, address: a.address }));
  return {
    from: { name: m!.from_name, address: m!.from_address }, to: people(m!.recipients_to), cc: people(m!.recipients_cc),
    subject: m!.subject, html: m!.body_html, text: m!.body_text, messageId: m!.message_id, date: m!.date,
    inReplyTo: m!.in_reply_to ?? undefined, references: m!.reference_ids,
    attachments: await Promise.all(files.map(async (f) => ({
      filename: f.filename, contentType: f.content_type, content: await ctx.blobs.get(f.storage_key), cid: f.content_id ?? undefined,
    }))),
    envelope: { from: m!.from_address, to: d.recipient },
  };
}
