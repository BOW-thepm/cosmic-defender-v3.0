import { randomUUID } from 'node:crypto';
import { appendFile } from 'node:fs/promises';
import { join } from 'node:path';
import nodemailer, { type Transporter } from 'nodemailer';
import { config } from '../config.ts';
import { flowLimits, setting, type Ctx } from '../context.ts';
import type { Queryable, Row } from '../db/index.ts';
import { addressOf, localKey, usernameKey, type Address } from '../lib/address.ts';
import { Budget } from '../lib/budget.ts';
import { fault, log } from '../lib/log.ts';
import { IntegrityError, readChecked } from '../lib/storage.ts';
import { cleanHtml, escapeHtml, htmlToText, previewOf } from '../lib/html.ts';
import { categoryFor } from './categories.ts';
import { NOTICES, type LinkMail, writeLinkMail } from './links.ts';
import { failureOf, relayWide } from './outcomes.ts';
import { recordBounce, returnPath } from './returns.ts';
import { markDamaged, settleBlocked, usable, usableSql, type ScanStatus } from './scanning.ts';
import { combine, judge, type AuthResults, type Signal } from './spam.ts';
import { isTrusted } from './trusted.ts';

export interface IncomingFile {
  filename: string; contentType: string; size: number; storageKey: string | null; contentId?: string | null; scan: ScanStatus; sha256?: string | null;
}
export interface Incoming {
  from: Address; to: Address[]; cc: Address[]; subject: string; html: string; text: string;
  messageId: string; inReplyTo?: string | null; references?: string[]; date?: Date;
  files: IncomingFile[]; auth?: AuthResults;
  /** Where the sender asked for replies to go, when that isn't the From address. */
  replyTo?: Address[];
  /** What an outside spam filter thought of it. */
  outsideScore?: Signal | null;
  /** The kept copy of the message as it arrived, and the address this mailbox was reached by. */
  original?: { id: string; deliveredTo: string };
  /** Mail Tomex itself wrote: skips spam scoring and rules. */
  system?: boolean;
  /** Already promised to the sending server, so a mailbox that filled up since still gets it. */
  accepted?: boolean;
  important?: boolean;
}

export const newMessageId = (domain = config.mailDomain) => `<${randomUUID()}@${domain}>`;
export const recipientsText = (...lists: Address[][]) => lists.flat().map((a) => `${a.name} ${a.address}`).join(' ').trim();
const bytes = (...parts: string[]) => parts.reduce((n, p) => n + Buffer.byteLength(p), 0);

/** Addresses every mail domain has to answer (RFC 2142), plus DMARC reports. They go to one ordinary mailbox the operators name. */
const ROLE_KEYS = new Set(['postmaster', 'abuse', 'hostmaster', 'dmarc']);

export type Lookup = { box: Row } | { box: null; mailboxId: string | null; reason: string };

/**
 * Says whether an address takes mail right now. A suspended account can't be signed in to, but nothing sent to it is lost.
 * One that is closing refuses mail. Every refusal has a reason, which callers log.
 */
export async function lookUp(q: Queryable, address: string): Promise<Lookup> {
  const none = { box: null, mailboxId: null, reason: 'No such mailbox' };
  let key = localKey(address);
  if (key && ROLE_KEYS.has(key)) key = await setting<string | null>(q, 'operations_mailbox').then((name) => name && usernameKey(name));
  if (!key) return none;
  const [u] = await q.query('select u.id, u.username, u.status, u.storage_used, p.storage_bytes from users u join plans p on p.id = u.plan_id where u.username_key = $1', [key]);
  if (!u) return none;
  if (u.status === 'closing') return { box: null, mailboxId: u.id, reason: 'Mailbox closed' };
  // Nobody can make room while locked out, so there is as much again before mail has to wait.
  if (u.status === 'suspended') u.storage_bytes = Number(u.storage_bytes) * 2;
  return { box: u };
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

export interface Effects { folder: string; read: boolean; star: boolean; important: boolean; labels: Set<string> }
/** Works out what the holder's own rules do to one message. */
export async function applyRules(q: Queryable, mailboxId: string, fields: Record<string, string>, effects: Effects) {
  for (const rule of await q.query('select * from rules where user_id = $1 order by created_at', [mailboxId])) {
    if (!fields[rule.field]!.toLowerCase().includes(rule.contains.toLowerCase())) continue;
    if (rule.action === 'label') effects.labels.add(rule.label_id);
    else if (rule.action === 'archive') effects.folder = 'archive';
    else if (rule.action === 'trash') effects.folder = 'trash';
    else if (rule.action === 'read') effects.read = true;
    else if (rule.action === 'star') effects.star = true;
    else if (rule.action === 'important') effects.important = true;
  }
}

/** repeat: this mailbox already had the message, so nothing was added. */
export type LocalResult = { ok: true; id: string; folder: string; repeat?: boolean } | { ok: false; reason: string; temporary?: boolean };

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
  if (copy) return { ok: true, id: copy.id, folder: copy.folder, repeat: true };
  const trusted = !m.system && await isTrusted(q, sender, m.auth);
  const auth = m.auth && { ...m.auth, trusted };
  const { score, signals } = m.system ? { score: 0, signals: [] } : combine(judge({ ...m, html, text, attachments: m.files }), m.outsideScore ?? null);
  const [verdict] = await q.query('select verdict from sender_verdicts where user_id = $1 and address = $2', [mailbox.id, sender]);
  // "Not spam" is remembered by address, and an address is easy to fake. It counts only when the message proves its sender,
  // or came from inside Tomex, where senders are signed in.
  const domain = sender.slice(sender.lastIndexOf('@') + 1);
  const allowed = trusted || (verdict?.verdict === 'allow' && (!m.auth || m.auth.verified === domain));
  const isSpam = !m.system && (verdict?.verdict === 'spam' || (!allowed && score >= (await setting<number>(q, 'spam_threshold'))));

  const category = m.system ? 'primary' : await categoryFor(q, mailbox.id, sender, m.subject);
  const infected = m.files.some((f) => f.scan === 'infected');
  const effects: Effects = { folder: isSpam || infected ? 'spam' : 'inbox', read: false, star: false, important: m.important ?? false, labels: new Set() };
  if (!isSpam && !infected && !m.system) await applyRules(q, mailbox.id, { from: `${m.from.name} ${sender}`, to: recipientsText(m.to, m.cc), subject: m.subject, body: text }, effects);
  const [row] = await q.query(
    `insert into messages (user_id, thread_id, folder, previous_folder, from_name, from_address, recipients_to, recipients_cc, recipients_text,
       subject, preview, body_html, body_text, is_read, is_starred, is_important, message_id, in_reply_to, reference_ids,
       size_bytes, spam_score, auth_results, date, trashed_at, category, reply_to, spam_signals, original_id, delivered_to)
     values ($1,$2,$3,$4,$5,$6,$7::jsonb,$8::jsonb,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19::text[],$20,$21,$22::jsonb,$23,$24,$25,$26::jsonb,$27::jsonb,$28,$29) returning id`,
    [mailbox.id, await threadFor(q, mailbox.id, [m.inReplyTo, ...(m.references ?? [])]), effects.folder,
      effects.folder === 'inbox' ? null : 'inbox', m.from.name, sender, JSON.stringify(m.to), JSON.stringify(m.cc),
      recipientsText(m.to, m.cc), m.subject, previewOf(text), html, text, effects.read, effects.star, effects.important,
      m.messageId, m.inReplyTo ?? null, m.references ?? [], size, score, auth ? JSON.stringify(auth) : null, m.date ?? new Date(),
      ['trash', 'spam'].includes(effects.folder) ? new Date() : null, category, JSON.stringify(m.replyTo ?? []), signals.length ? JSON.stringify(signals) : null, m.original?.id ?? null, m.original?.deliveredTo.slice(0, 254) ?? null]);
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
export async function notifyInside(q: Queryable, userId: string, kind: 'security' | 'welcome' | 'bounce' | 'operations', subject: string, lines: string[]) {
  // The owner of a personal Tomex has no mailbox of their own, so what concerns their sign-in goes to the one they connected first.
  const [user] = await q.query(`select id, username, first_name, last_name, 0 as storage_used, 1 as storage_bytes from users
    where id = ${config.personal ? `case when exists (select 1 from owner where user_id = $1::uuid) then (select user_id from mailboxes where owner_id = $1::uuid order by created_at limit 1) else $1::uuid end` : '$1'}`, [userId]);
  if (!user) return;
  const from = { security: systemSender('security', 'Tomex Security'), welcome: systemSender('hello', 'Tomex Mail'), bounce: systemSender('mailer-daemon', 'Mail Delivery'), operations: systemSender('alerts', 'Tomex Operations') }[kind];
  await deliverLocal(q, user, {
    from, to: [{ name: `${user.first_name} ${user.last_name}`, address: addressOf(user.username) }], cc: [], subject,
    html: paragraph(lines), text: lines.join('\n\n'), messageId: newMessageId(), files: [], system: true, important: ['security', 'operations'].includes(kind),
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
  await q.query(`delete from deliveries where user_id = $1 and system_mail is not null and status in ('queued','deferred') and system_mail->>'kind' = $2 and (not $4::boolean or recipient = $3)`, [userId, kind, to, NOTICES.includes(kind)]);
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
      // Everyone this touches is locked in one order, so two messages crossing between the same people can't block each other.
      const inside = ([...m.recipients_to, ...m.recipients_cc, ...m.recipients_bcc] as Address[]).map((r) => localKey(r.address)).filter(Boolean);
      await q.query('select id from users where id = $1 or username_key = any($2::text[]) order by id for update', [m.user_id, inside]);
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

export const bounceNotice = (q: Queryable, userId: string, subject: string, recipient: string, reason: string) =>
  notifyInside(q, userId, 'bounce', `Not delivered: ${subject || '(no subject)'}`, [
    `Your message could not be delivered to ${recipient}.`, `Reason: ${reason}`, 'Check the address, then send it again from your Sent folder.',
  ]);

const onThisMachine = (url: string) => ['127.0.0.1', '[::1]', 'localhost'].includes(new URL(url).hostname);
let transport: Transporter | undefined;
export function relay(): Transporter {
  const { smtpUrl, dkimKey, dkimSelector, requireTls } = config.outbound;
  return (transport ??= nodemailer.createTransport({
    url: smtpUrl!, connectionTimeout: 15_000, socketTimeout: 60_000, requireTLS: requireTls && !onThisMachine(smtpUrl!),
    ...(dkimKey ? { dkim: { domainName: config.mailDomain, keySelector: dkimSelector, privateKey: dkimKey } } : {}),
  } as any));
}
export const resetRelay = () => { transport = undefined; stuck.clear(); };

const BACKOFF_MINUTES = [1, 5, 30, 120, 360, 720, 1440];
/** Someone locked out is waiting for this one, and after two hours they will have asked again. */
const RESET_BACKOFF_MINUTES = [1, 1, 2, 3, 5, 5, 10, 10, 15, 15, 20, 30];
const RESET_LIFETIME_MS = 2 * 3_600_000;

/** Tomex's own trouble is retried often, because it ends for everyone at once, and for longer than any outage should last. */
const SERVICE_MINUTES = [1, 2, 5, 10, 15, 30], SERVICE_DAYS = 5;
const WAITING = 'Tomex can’t reach its sending service right now. Your message is safe, and Tomex keeps trying.';
const FILE_WAITING = 'A file in this message has to be checked again before it can go. Tomex keeps trying.';
/** Held up by a relay that failed for everything. They go again as soon as anything gets through. */
const stuck = new Set<string>();

/** How many more messages may leave this hour. One runaway account, or many small ones, can't spend the whole service's reputation. */
async function outsideRoom(q: Queryable) {
  const { outside } = await flowLimits(q);
  const [sent] = await q.query(`select count(*)::int as n from deliveries where sent_at > now() - interval '1 hour' and system_mail is null`);
  return Math.max(0, outside - sent!.n);
}

/** Large messages are read whole to be sent, so only so many are worked on at once. */
const memory = new Budget(config.workMemory);

/** Hands queued external mail to the configured relay. Rows are leased, so several workers can run. */
export async function deliverExternal(ctx: Ctx, batch = 20): Promise<number> {
  if (!config.outbound.smtpUrl) {
    for (const d of await ctx.db.query(`update deliveries set status = 'held', detail = $1, updated_at = now() where system_mail is not null and status in ('queued','deferred') returning *`, [HELD])) {
      if (config.production || !d.system_mail) continue;
      const mail = await writeLinkMail(ctx.db, d.user_id, d.recipient, d.system_mail.kind);
      if (!mail) continue;
      // The link goes to a file only this machine's user can read. Even here the log never holds one.
      const file = join(config.dataDir, 'dev-mail.txt');
      await appendFile(file, `${new Date().toISOString()}\nTo: ${d.recipient}\nSubject: ${mail.subject}\n\n${mail.lines.join('\n')}\n\n----\n\n`, { mode: 0o600 });
      log('info', 'dev_mail_written', { note: `[dev] Outside delivery is off. "${mail.subject}" was written to ${file}` });
    }
    return 0;
  }
  // Mail that Tomex itself owes someone, such as a reset link, never waits behind a limit.
  const claim = (which: string, max: number) => max < 1 ? Promise.resolve([]) : ctx.db.query(
    `update deliveries set attempts = attempts + 1, next_attempt_at = now() + interval '15 minutes', updated_at = now()
     where id in (select d.id from deliveries d left join users u on u.id = d.user_id where d.status in ('queued','deferred') and d.next_attempt_at <= now() and ${which}
                  order by d.next_attempt_at limit $1 for update of d skip locked) returning *`, [max]);
  const claimed = await claim('d.system_mail is not null', batch);
  // Someone closing their account has already sent these.
  if (claimed.length < batch) claimed.push(...await claim(`d.system_mail is null and u.status in ('active','closing') and (u.sending_paused_until is null or u.sending_paused_until < now())`, Math.min(batch - claimed.length, await outsideRoom(ctx.db))));
  await Promise.all(claimed.map(async (d) => {
    const isReset = d.system_mail?.kind === 'password_reset';
    const backoff = isReset ? RESET_BACKOFF_MINUTES : BACKOFF_MINUTES;
    const settle = (status: string, detail: string) => ctx.db.query('update deliveries set status = $2, detail = $3, updated_at = now() where id = $1', [d.id, status, detail]);
    try {
      if (isReset && Date.now() - d.created_at.getTime() > RESET_LIFETIME_MS) return void await settle('bounced', 'Too old to send. A new link can be requested.');
      const content = d.system_mail ? null : await contentOf(ctx.db, d);
      const info = await memory.run(1_000_000 + 4 * Number(content?.message.size_bytes ?? 0), async () => {
        const mail = await compose(ctx, d, content);
        return mail && relay().sendMail(mail);
      });
      if (!info) return void await settle('bounced', 'Not sent. The mailbox or its recovery address changed first.');
      // It has left. If that can't be written down now it would leave a second time, so a database hiccup is waited out.
      for (let attempt = 1; ; attempt++) {
        try {
          await ctx.db.query(`update deliveries set status = 'accepted', detail = $2, failure = null, fault = '', sent_at = now(), updated_at = now() where id = $1`, [d.id, String(info.response ?? '').slice(0, 300)]);
          break;
        } catch (err) { fault('database', err, { delivery: d.id }); if (attempt === 5) return; await new Promise((r) => setTimeout(r, attempt * 500)); }
      }
      if (!d.system_mail) await ctx.db.query('update users set last_sent_at = now() where id = $1', [d.user_id]);
      if (stuck.size) { // it works again, so nothing else has to sit out its wait
        const ids = [...stuck]; stuck.clear();
        await ctx.db.query(`update deliveries set next_attempt_at = now() where id = any($1::uuid[]) and status = 'deferred' and next_attempt_at > now()`, [ids]);
      }
    } catch (err: any) {
      const failure = failureOf(err), detail = String(err.response || err.message).slice(0, 300);
      if (failure === 'service') return ourFault(ctx, d, isReset, err, detail);
      if (failure === 'busy' && d.attempts - d.service_failures <= backoff.length) {
        await ctx.db.query(`update deliveries set status = 'deferred', detail = $2, failure = 'busy', fault = '', next_attempt_at = now() + make_interval(mins => $3), updated_at = now() where id = $1`,
          [d.id, detail, backoff[d.attempts - d.service_failures - 1]]);
        return;
      }
      await ctx.db.tx(async (q) => recordBounce(q, { ...d, subject: (await contentOf(q, d))?.message.subject }, detail, failure));
    }
  }));
  return claimed.length;
}

/** The relay is down, refuses our sign-in or our domain, or a file can't be read. The message waits, and nobody is blamed. */
async function ourFault(ctx: Ctx, d: Row, isReset: boolean, err: unknown, detail: string) {
  if (relayWide(err) && stuck.size < 10_000) stuck.add(d.id);
  const file = err instanceof IntegrityError;
  fault(file ? 'storage' : 'relay', err, { delivery: d.id });
  const tries = d.service_failures + 1;
  if (Date.now() - d.queued_at.getTime() < SERVICE_DAYS * 86_400_000) {
    const minutes = isReset ? RESET_BACKOFF_MINUTES[Math.min(tries, RESET_BACKOFF_MINUTES.length) - 1] : SERVICE_MINUTES[tries - 1] ?? 60;
    await ctx.db.query(`update deliveries set status = 'deferred', failure = 'service', detail = $2, fault = $3, service_failures = $4, next_attempt_at = now() + make_interval(mins => $5), updated_at = now() where id = $1`, [d.id, file ? FILE_WAITING : WAITING, detail, tries, minutes]);
    return;
  }
  await ctx.db.tx(async (q) => {
    await q.query(`update deliveries set status = 'held', failure = 'service', detail = 'Not sent. Tomex could not send it for ${SERVICE_DAYS} days.', fault = $2, updated_at = now() where id = $1`, [d.id, detail]);
    if (d.system_mail) return;
    const subject = (await contentOf(q, d))?.message.subject;
    await notifyInside(q, d.user_id, 'bounce', `Not sent: ${subject || '(no subject)'}`, [
      `Your message to ${d.recipient} was not sent. Tomex tried for ${SERVICE_DAYS} days.`, 'The problem was on our side. There is nothing wrong with the address or your account.',
      d.message_id ? 'To try once more, open the message in Sent and choose Try again.' : 'You have since deleted the message, so it would have to be written again.']);
  });
}

interface Content { message: Row; files: Row[] }
/** What a delivery carries: the message, or the copy a trigger kept when the message was deleted before it had left. */
async function contentOf(q: Queryable, d: Row): Promise<Content | null> {
  const [now] = await q.query('select message_id, copy_id from deliveries where id = $1', [d.id]); // the message may have been deleted a moment ago
  const [message] = now?.message_id ? await q.query('select * from messages where id = $1', [now.message_id]) : [];
  if (message) return { message, files: await q.query('select * from attachments where message_id = $1', [message.id]) };
  const [copy] = now?.copy_id ? await q.query('select message, files from outgoing_copies where id = $1', [now.copy_id]) : [];
  return copy ? { message: { ...copy.message, date: new Date(copy.message.date) }, files: copy.files } : null;
}

async function compose(ctx: Ctx, d: Row, content: Content | null) {
  if (d.system_mail) {
    const mail = await writeLinkMail(ctx.db, d.user_id, d.recipient, d.system_mail.kind);
    if (!mail) return null;
    const { subject, lines } = mail;
    const from = addressOf('security');
    return { from: { name: 'Tomex Security', address: from }, to: d.recipient, subject, text: lines.join('\n\n'), envelope: { from: returnPath(d.id), to: d.recipient } };
  }
  if (!content) throw new Error('The message for this delivery is missing');
  const { message: m, files } = content;
  if (files.some((f) => !usable(f.scan_status))) throw new Error('An attachment has not passed the virus check');
  const people = (list: Address[]) => list.map((a) => ({ name: a.name, address: a.address }));
  return {
    from: { name: m.from_name, address: m.from_address }, to: people(m.recipients_to), cc: people(m.recipients_cc),
    subject: m.subject, html: m.body_html, text: m.body_text, messageId: m.message_id, date: m.date,
    inReplyTo: m.in_reply_to ?? undefined, references: m.reference_ids,
    attachments: await Promise.all(files.map(async (f) => ({
      filename: f.filename, contentType: f.content_type, content: await readChecked(ctx.blobs, f.storage_key, f.sha256).catch(async (err) => { if (err instanceof IntegrityError) await markDamaged(ctx, f.storage_key, f.sha256); throw err; }), cid: f.content_id ?? undefined,
    }))),
    envelope: { from: returnPath(d.id), to: d.recipient },
  };
}

/** Recounts a message after its text or files change. Quarantined files don't use up anyone's storage. */
export const resize = (q: Queryable, id: string) => q.query(
  `update messages m set size_bytes = octet_length(body_html) + octet_length(body_text) + octet_length(quoted_html) + octet_length(subject)
     + coalesce((select sum(size_bytes) from attachments a where a.message_id = m.id and a.scan_status <> 'infected'), 0)::bigint where id = $1`, [id]);
