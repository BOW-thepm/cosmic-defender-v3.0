import { simpleParser, type AddressObject, type ParsedMail } from 'mailparser';
import { authenticate } from 'mailauth';
import { SMTPServer } from 'smtp-server';
import { config } from '../config.ts';
import { flowLimits, type Ctx } from '../context.ts';
import type { Queryable, Row } from '../db/index.ts';
import { localKey, type Address } from '../lib/address.ts';
import { isBlockedFile } from '../lib/clamav.ts';
import { Budget } from '../lib/budget.ts';
import { certificate } from '../lib/certificate.ts';
import { fault } from '../lib/log.ts';
import { networkOf } from '../lib/network.ts';
import { cleanHtml, htmlToText, textToHtml } from '../lib/html.ts';
import { counted, within } from '../lib/ratelimit.ts';
import { Spool, SpoolFull } from '../lib/spool.ts';
import { IntegrityError, readChecked, sha256 } from '../lib/storage.ts';
import { deliverLocal, lookUp, notifyInside, type IncomingFile } from './delivery.ts';
import { readReport, reportAddress } from './returns.ts';
import { inspect, usable } from './scanning.ts';
import { outsideScore } from './scorers.ts';
import type { AuthResults } from './spam.ts';

const smtpError = (code: number, message: string) => Object.assign(new Error(message), { responseCode: code });

const addresses = (field?: AddressObject | AddressObject[]): Address[] =>
  (field ? [field].flat() : []).flatMap((o) => o.value).flatMap((v) => v.group ?? [v]).filter((v) => v.address).map((v) => ({ name: v.name ?? '', address: v.address!.toLowerCase() }));

export interface Envelope { ip: string; helo: string; from: string; to: string[] }
export type Resolver = (name: string, type: string) => Promise<any>;

const parseMail = (raw: Buffer) => simpleParser(raw, { skipHtmlToText: true, skipTextToHtml: true, skipImageLinks: true } as any) as unknown as Promise<ParsedMail>;
const senderOf = (mail: ParsedMail, envelopeFrom: string): Address => addresses(mail.from)[0] ?? { name: '', address: envelopeFrom.toLowerCase() };
const nameOf = (a: { filename?: string }) => (a.filename ?? 'attachment').replace(/[\r\n\0/\\]/g, '_').slice(0, 200);

/** Records what happened to one message for one recipient. A refusal repeated within a day adds to its count. */
async function log(q: Queryable, sender: string, recipient: string, outcome: 'delivered' | 'spam' | 'rejected' | 'deferred', detail = '', mailboxId: string | null = null) {
  const row = [sender.slice(0, 254), recipient.slice(0, 254), outcome, detail.slice(0, 300), mailboxId];
  if (outcome === 'rejected' || outcome === 'deferred') {
    const again = await q.query(
      `update inbound_log set times = times + 1, last_at = now() where id = (select id from inbound_log where sender = $1 and recipient = $2 and outcome = $3 and detail = $4
         and mailbox_id is not distinct from $5::uuid and created_at > now() - interval '1 day' order by id desc limit 1) returning id`, row);
    if (again.length) return;
  }
  await q.query('insert into inbound_log (sender, recipient, outcome, detail, mailbox_id) values ($1,$2,$3,$4,$5)', row);
}
const TOO_LARGE = 'Message is too large';

/**
 * Decides whether to take one message, while the sending server waits. Throws an SMTP error to refuse it.
 * It returns only once the message is in storage and queued: until then the sender keeps its copy and tries again.
 */
export async function receive(ctx: Ctx, raw: Buffer, envelope: Envelope, resolver?: Resolver) {
  const verdict = await authenticate(raw, { ip: envelope.ip, helo: envelope.helo, sender: envelope.from, mta: config.mailHost, disableBimi: true, ...(resolver ? { resolver } : {}) } as any) as any;
  const signatures = (verdict.dkim?.results ?? []) as any[];
  const dkim = signatures.map((r) => r.status?.result);
  // Two From lines, or one that can't be read, could show the reader one sender and prove another.
  const shown = String(verdict.dkim?.headerFrom?.[0] ?? '').toLowerCase();
  const oneSender = verdict.dkim?.fromFields === 1 && verdict.dkim?.headerFrom?.length === 1 && verdict.dkim?.fromSyntax === 'valid';
  const proven = oneSender && (verdict.dmarc?.status?.result === 'pass' || signatures.some((r) => r.status?.result === 'pass' && r.status?.aligned));
  const auth: AuthResults = {
    spf: verdict.spf ? verdict.spf.status?.result ?? 'none' : 'none',
    dkim: dkim.includes('pass') ? 'pass' : dkim.find((r: string) => r !== 'none') ?? 'none',
    dmarc: verdict.dmarc ? verdict.dmarc.status?.result ?? 'none' : 'none',
    policy: verdict.dmarc?.policy,
    verified: proven ? shown.slice(shown.lastIndexOf('@') + 1) : null,
  };
  /** Operators see the log, so it leaves out anything from the message itself, such as a file's name. */
  const refuse = async (detail: string, logged = detail): Promise<never> => {
    for (const to of envelope.to) await log(ctx.db, envelope.from, to, 'rejected', logged, (await lookUp(ctx.db, to)).box?.id);
    throw smtpError(550, detail);
  };
  if (auth.dmarc === 'fail' && auth.policy === 'reject') await refuse('Refused by the sender domain’s DMARC policy');
  const mail = await parseMail(raw);
  // Our own addresses only send through Tomex, so an outside server claiming one is forging it.
  const sender = senderOf(mail, envelope.from).address;
  if (localKey(sender) !== null && auth.verified !== config.mailDomain) await refuse('Unauthenticated use of a Tomex address');
  for (const a of mail.attachments) if (isBlockedFile(nameOf(a))) await refuse(`Attachment type not accepted: ${nameOf(a)}`, 'Attachment type not accepted');
  if (sender && auth.verified && auth.verified !== sender.slice(sender.lastIndexOf('@') + 1)) auth.verified = null; // the two readers disagree about who sent it

  const key = await ctx.blobs.put('in', raw);
  try {
    await ctx.db.tx(async (q) => {
      // Counted together with the message, so a message that isn't kept uses up nobody's allowance.
      const full = await overFlow(q, raw.length, envelope);
      if (full) throw full;
      await q.query('insert into inbound_queue (storage_key, sender, recipients, auth_results, size_bytes, sha256, trace, client) values ($1,$2,$3::text[],$4::jsonb,$5,$6,$7,$8::jsonb)',
        [key, envelope.from, envelope.to, JSON.stringify(auth), raw.length, sha256(raw), traceOf(envelope, String(verdict.headers ?? '')), JSON.stringify({ ip: envelope.ip, helo: envelope.helo.slice(0, 255) })]);
    });
  } catch (err) {
    await ctx.blobs.remove(key).catch(() => {}); // the sender still has its copy
    throw err;
  }
}

/** The lines a mail server puts on top of what it receives: who handed it over, and what the sender checks found. Names no recipient, because one may be a Bcc. */
function traceOf(envelope: Envelope, checks: string): string {
  const safe = (text: string) => text.replace(/[^\x21-\x7e]|[<>()]/g, '').slice(0, 255);
  const lines = [`Return-Path: <${safe(envelope.from)}>`, `Received: from ${safe(envelope.helo) || 'unknown'} ([${safe(envelope.ip)}])\r\n by ${config.mailHost} with ESMTP;\r\n ${new Date().toUTCString().replace('GMT', '+0000')}`];
  return `${lines.join('\r\n')}\r\n${checks.trim() ? `${checks.trim().replace(/\r?\n/g, '\r\n')}\r\n` : ''}`;
}

/** Counts one message against every mailbox it is for. Returns the refusal when one of them has had too much this hour. The sender tries again later. */
async function overFlow(q: Queryable, size: number, envelope: Envelope) {
  const flow = await flowLimits(q), net = networkOf(envelope.ip), boxes = new Map<string, string>();
  for (const to of envelope.to) { const { box } = reportAddress(to) ? { box: null } : await lookUp(q, to); if (box) boxes.set(box.id, to); }
  // In one order, so that two messages to the same people can't block each other.
  for (const [id, to] of [...boxes].sort(([a], [b]) => (a < b ? -1 : 1))) {
    const ok = await within(q, `mail-mb:${id}`, flow.mailbox_mb, 3600, Math.ceil(size / 1_048_576))
      && await within(q, `mail-net:${id}:${net}`, flow.mailbox_network, 3600) && await within(q, `mail-to:${id}`, flow.mailbox, 3600);
    if (!ok) return Object.assign(smtpError(452, FLOODED), { flooded: { id, to } });
  }
  return null;
}
const FLOODED = 'Too much mail for this mailbox right now, try later';
/** Lets RCPT refuse early without counting anything, so a stranger who never sends can't use up a mailbox's allowance. */
async function flooded(q: Queryable, mailboxId: string, net: string) {
  const flow = await flowLimits(q);
  return await counted(q, `mail-to:${mailboxId}`) >= flow.mailbox || await counted(q, `mail-net:${mailboxId}:${net}`) >= flow.mailbox_network || await counted(q, `mail-mb:${mailboxId}`) >= flow.mailbox_mb;
}

const LIMIT = config.maxMessageBytes * 1.4;
const RETRY_MINUTES = [1, 1, 2, 5, 10, 30];
const GIVE_UP_AFTER = 100; // about four days. The message is kept and shown to operators, never dropped.

const CRASHES = 5;

/** Reading, checking and filing hold a message in memory several times over, so the sizes being worked on are limited. */
const memory = new Budget(config.workMemory);
const needs = (size: number) => 2_000_000 + 5 * size;

/** Puts accepted mail into mailboxes. A failure leaves it queued, and nothing is half-delivered. */
export async function processInbound(ctx: Ctx, batch = 5): Promise<number> {
  // "unfinished" goes up before the work and back to nothing after it, whatever the result. Only a crash leaves it up.
  await ctx.db.query(`update inbound_queue set status = 'failed', detail = 'Tomex stopped every time it worked on this message' where status = 'queued' and unfinished >= ${CRASHES} and next_attempt_at <= now()`);
  const claim = (which: string, max: number) => ctx.db.query(
    `update inbound_queue set attempts = attempts + 1, unfinished = unfinished + 1, next_attempt_at = now() + interval '10 minutes'
     where id in (select id from inbound_queue where status = 'queued' and next_attempt_at <= now() and ${which} order by next_attempt_at limit $1 for update skip locked) returning *`, [max]);
  let claimed = await claim('unfinished = 0', batch);
  // One that may have brought the process down goes alone, so it can't take the blame, or the others, with it.
  if (!claimed.length) claimed = await claim('unfinished > 0', 1);
  await Promise.all(claimed.map(async (item) => {
    try {
      await memory.run(needs(Number(item.size_bytes)), () => file(ctx, item));
    } catch (err) {
      fault('inbound', err, { item: item.id });
      await ctx.db.query(`update inbound_queue set status = $2, detail = $3, unfinished = 0, next_attempt_at = now() + make_interval(mins => $4) where id = $1`,
        [item.id, item.attempts >= GIVE_UP_AFTER ? 'failed' : 'queued', (err as Error).message.slice(0, 300), RETRY_MINUTES[item.attempts - 1] ?? 60]);
    }
  }));
  return claimed.length;
}

async function file(ctx: Ctx, item: Row) {
  const raw = item.sha256 ? await readChecked(ctx.blobs, item.storage_key, item.sha256) : await ctx.blobs.get(item.storage_key); // accepted before hashes were kept
  const mail = await parseMail(raw);
  const files: IncomingFile[] = [];
  const recipients = item.recipients as string[], people = recipients.filter((to) => !reportAddress(to));
  const opinion = people.length ? await outsideScore({ raw, ip: item.client.ip, helo: item.client.helo, from: item.sender, to: people }) : null;
  let kept: string | null = null;
  try {
    for (const a of mail.attachments) {
      // With the scanner down the message still arrives, and its files stay locked until they have been checked.
      const checked = await inspect(ctx, a.content, 'incoming').catch(async (err) => {
        fault('scanner', err);
        return { status: 'pending' as const, key: await ctx.blobs.put('up', a.content), sha256: sha256(a.content) };
      });
      files.push({ filename: nameOf(a), contentType: a.contentType, size: a.size, storageKey: checked.key, contentId: a.contentId?.replace(/[<>]/g, ''), scan: checked.status, sha256: checked.sha256 });
    }
    const html = mail.html ? cleanHtml(mail.html) : textToHtml(mail.text ?? '');
    const text = mail.text ?? htmlToText(html);
    // Without an id of its own, the message gets one that stays the same on every attempt, so a retry can't deliver twice.
    const messageId = mail.messageId ?? `<${item.id}@${config.mailDomain}>`;
    // The message as it arrived is kept beside the readable one. Until its files pass, it stays where the web app can't reach.
    const state = files.some((f) => f.scan === 'infected') ? 'withheld' : files.every((f) => usable(f.scan)) ? 'ready' : 'waiting';
    if (people.length && state === 'ready') kept = await ctx.blobs.put('raw', raw);
    await ctx.db.tx(async (q) => {
      await q.query('select pg_advisory_xact_lock(hashtext($1))', [messageId]);
      const boxes = new Map<string, Awaited<ReturnType<typeof lookUp>>>();
      for (const to of people) boxes.set(to, await lookUp(q, to));
      // Everyone is locked in one order, so two messages to the same people can't block each other.
      await q.query('select id from users where id = any($1::uuid[]) order by id for update', [[...boxes.values()].map((f) => f.box?.id).filter(Boolean)]);
      const original = people.length ? (await q.query(
        'insert into originals (storage_key, sha256, size_bytes, envelope_from, trace, received_at, state) values ($1,$2,$3,$4,$5,$6,$7) returning id',
        [kept ?? item.storage_key, item.sha256 ?? sha256(raw), raw.length, item.sender, item.trace, item.created_at, state]))[0]!.id as string : null;
      let used = false;
      for (const recipient of recipients) {
        const report = reportAddress(recipient);
        if (report) { await log(q, item.sender, report.kind === 'bounce' ? 'bounces@' : recipient, 'delivered', await readReport(q, report, raw)); continue; }
        const found = boxes.get(recipient)!;
        const result = found.box
          ? await deliverLocal(q, found.box, {
              from: senderOf(mail, item.sender), to: addresses(mail.to), cc: addresses(mail.cc), subject: (mail.subject ?? '').slice(0, 998), html, text,
              messageId, inReplyTo: mail.inReplyTo, references: [mail.references ?? []].flat().slice(-30), files, auth: item.auth_results, accepted: true,
              replyTo: addresses(mail.replyTo).slice(0, 20), outsideScore: opinion, original: { id: original!, deliveredTo: recipient },
            })
          : { ok: false as const, reason: `${found.reason} after this was accepted` };
        if (result.ok && !result.repeat) used = true;
        if (result.ok && found.box && !result.repeat) {
          const removed = files.filter((f) => f.scan === 'infected').map((f) => f.filename);
          if (removed.length) await removedNotice(q, found.box.id, senderOf(mail, item.sender).address, removed.join(', '));
        }
        await log(q, item.sender, recipient, result.ok ? (result.folder === 'spam' ? 'spam' : 'delivered') : 'rejected', result.ok ? '' : result.reason, found.box?.id ?? (found as any).mailboxId);
      }
      if (original && !used) await q.query('delete from originals where id = $1', [original]);
      await q.query('delete from inbound_queue where id = $1', [item.id]);
    });
  } finally {
    // Clean-up keeps anything a mailbox points at, so listing every file here only removes the leftovers.
    for (const key of [kept, ...files.map((f) => f.storageKey)]) if (key) await ctx.db.query('insert into blob_garbage (storage_key) values ($1) on conflict do nothing', [key]).catch(() => {});
  }
}

/** Tells a holder that Tomex took a file out of something sent to them. The rest of the message is in Junk. */
const removedNotice = (q: Queryable, userId: string, sender: string, files: string) =>
  notifyInside(q, userId, 'bounce', 'A file sent to you was removed', [
    `${sender} sent you a message with a file that contains a virus: ${files}.`, 'The file was removed before it reached you. The message itself is in Junk.', 'If you were expecting the file, ask the sender to check their computer, using a contact you already trust.']);

/** Makes a kept message available once all its files have passed, and shuts it away for good when one is infected. */
export async function releaseOriginals(ctx: Ctx, batch = 5): Promise<number> {
  const due = await ctx.db.query(
    `update originals set attempts = attempts + 1, next_at = now() + make_interval(mins => least(60, 1 + attempts)) where id in
       (select id from originals where state = 'waiting' and next_at <= now() order by next_at limit $1 for update skip locked) returning *`, [batch]);
  await Promise.all(due.map(async (o) => {
    const scans = (await ctx.db.query('select distinct a.scan_status from attachments a join messages m on m.id = a.message_id where m.original_id = $1', [o.id])).map((a) => a.scan_status as string);
    if (scans.includes('infected')) return void await ctx.db.query(`update originals set state = 'withheld' where id = $1`, [o.id]);
    const [held] = await ctx.db.query('select 1 from messages where original_id = $1 limit 1', [o.id]);
    if (!held || !scans.every(usable)) return;
    let key: string | null = null;
    try {
      key = await memory.run(needs(Number(o.size_bytes)), async () => ctx.blobs.put('raw', await readChecked(ctx.blobs, o.storage_key, o.sha256)));
      await ctx.db.query(`update originals set state = 'ready', storage_key = $2, damaged_at = null where id = $1`, [o.id, key]);
    } catch (err) {
      fault('storage', err, { original: o.id });
      if (err instanceof IntegrityError) await ctx.db.query('update originals set damaged_at = coalesce(damaged_at, now()) where id = $1', [o.id]);
      if (key) await ctx.db.query('insert into blob_garbage (storage_key) values ($1) on conflict do nothing', [key]).catch(() => {});
    }
  }));
  return due.length;
}

const MAX_CONNECTIONS = 100, PER_NETWORK = 10, UNKNOWN_PER_CONNECTION = 10, MESSAGE_MINUTES = 10;
interface Visit { net: string; unknown: number; spool?: Spool }

export function inboundServer(ctx: Ctx, resolver?: Resolver): SMTPServer {
  const tls = certificate();
  const later = () => smtpError(451, 'Temporary failure, try later');
  /** Keeping a record must never decide what happens to the message, so a failure here is only reported. */
  const note = (...args: Parameters<typeof log> extends [any, ...infer R] ? R : never) => log(ctx.db, ...args).catch((err) => fault('database', err, { note: 'The delivery log missed a line' }));
  const visits = new Map<string, Visit>(), open = new Map<string, number>();
  const server: SMTPServer = new SMTPServer({
    name: config.mailHost, banner: 'Tomex Mail', authOptional: true, disabledCommands: tls ? ['AUTH'] : ['AUTH', 'STARTTLS'], ...tls,
    // The limit isn't announced, so an oversized message still names its recipient and the refusal can be logged against them.
    size: LIMIT, hideSize: true, maxClients: MAX_CONNECTIONS, disableReverseLookup: true, socketTimeout: 60_000,
    onConnect(session, done) {
      const net = networkOf(session.remoteAddress), now = (open.get(net) ?? 0) + 1;
      visits.set(session.id, { net, unknown: 0 }); open.set(net, now); // given back in onClose, which follows every connection
      if (now > PER_NETWORK) return done(smtpError(421, 'Too many connections at once, try later'));
      (async () => {
        if (await within(ctx.db, `smtp:${net}`, (await flowLimits(ctx.db)).connections, 3600)) return done();
        await note('', '', 'deferred', `Too many connections from ${net}`);
        done(smtpError(421, 'Too many connections, try later'));
      })().catch((err) => { fault('database', err); done(smtpError(421, 'Temporary failure, try later')); });
    },
    onClose(session) {
      const visit = visits.get(session.id);
      if (!visit) return;
      visits.delete(session.id);
      const left = open.get(visit.net)! - 1;
      if (left > 0) open.set(visit.net, left); else open.delete(visit.net);
      visit.spool?.close();
    },
    onRcptTo(address, session, done) {
      if (session.envelope.rcptTo.length >= 100) return done(smtpError(452, 'Too many recipients'));
      // No relaying: only existing Tomex mailboxes are accepted. Every refusal is logged.
      const { mailFrom } = session.envelope;
      const sender = mailFrom ? mailFrom.address : '', to = address.address.toLowerCase();
      const declared = Number(mailFrom && (mailFrom.args as any)?.SIZE) || 0;
      const visit = visits.get(session.id) ?? { net: networkOf(session.remoteAddress), unknown: 0 };
      (async () => {
        if (reportAddress(to)) return null;
        const found = await lookUp(ctx.db, to);
        if (!found.box) {
          // Someone guessing addresses would fill the log one line at a time, so past a point they share a line. Then one wrong guess ends the connection.
          const guessing = !found.mailboxId && !await within(ctx.db, `unknown:${visit.net}`, 50, 3600);
          await note(guessing ? '' : sender, guessing ? '' : to, 'rejected', guessing ? `Guessing addresses from ${visit.net}` : found.reason, found.mailboxId);
          if (!found.mailboxId && (++visit.unknown > UNKNOWN_PER_CONNECTION || guessing)) return smtpError(421, 'Too many unknown recipients, try later');
          return smtpError(550, found.mailboxId ? 'Mailbox is not accepting mail' : 'No such mailbox');
        }
        if (declared > LIMIT) { await note(sender, to, 'rejected', TOO_LARGE, found.box.id); return smtpError(552, TOO_LARGE); }
        if (Number(found.box.storage_used) + declared > Number(found.box.storage_bytes)) { await note(sender, to, 'deferred', 'Mailbox full', found.box.id); return smtpError(452, 'Mailbox full, try later'); }
        if (await flooded(ctx.db, found.box.id, visit.net)) { await note('', to, 'deferred', FLOODED_LOG, found.box.id); return smtpError(452, FLOODED); }
        return null;
      })().then(done, (err) => { fault('database', err); done(later()); });
    },
    onData(stream, session, done) {
      const { mailFrom, rcptTo } = session.envelope, from = mailFrom ? mailFrom.address : '', to = rcptTo.map((r) => r.address.toLowerCase());
      const visit = visits.get(session.id) ?? { net: networkOf(session.remoteAddress), unknown: 0 };
      const spool = visit.spool = new Spool(visit.net);
      const noteAll = async (outcome: 'rejected' | 'deferred', detail: string) => {
        for (const r of to) await note(from, r, outcome, detail, await lookUp(ctx.db, r).then((f) => f.box?.id ?? null, () => null));
      };
      const answer = async (): Promise<Error | null> => {
        let full: unknown = null;
        // What is too much is read and thrown away: a server that is cut off mid-message would only start again.
        for await (const chunk of stream) if (!stream.sizeExceeded && !full) await spool.write(chunk as Buffer).catch((err) => { full = err; });
        if (stream.sizeExceeded) { await noteAll('rejected', TOO_LARGE); return smtpError(552, TOO_LARGE); }
        if (full) {
          if (!(full instanceof SpoolFull)) fault('spool', full);
          await noteAll('deferred', full instanceof SpoolFull ? 'Too much mail was arriving at once. The sender was asked to try again' : 'Tomex could not store it. The sender was asked to try again');
          return later();
        }
        if (!await within(ctx.db, `messages:${visit.net}`, (await flowLimits(ctx.db)).messages, 3600)) { await note('', '', 'deferred', `Too many messages from ${visit.net}`); return smtpError(451, 'Too many messages, try later'); }
        await memory.run(needs(spool.size), async () => receive(ctx, await spool.read(), { ip: session.remoteAddress, helo: session.clientHostname || (session as any).hostNameAppearsAs || '', from, to }, resolver), 60_000);
        return null;
      };
      // Someone sending a byte at a time never goes quiet, so the whole message has a deadline as well.
      const deadline = setTimeout(() => { for (const c of server.connections as Set<any>) if (c.id === session.id) c._socket?.destroy(); }, MESSAGE_MINUTES * 60_000);
      const received = () => clearTimeout(deadline);
      stream.once('end', received).once('close', received);
      answer().then((refusal) => (refusal ? done(refusal) : done(null, 'Accepted')), async (err) => {
        if (stream.destroyed && !stream.readableEnded) return; // they hung up, so there is nobody to answer
        if (err.flooded) await note('', err.flooded.to, 'deferred', FLOODED_LOG, err.flooded.id);
        if (!err.responseCode) { fault('inbound', err); await noteAll('deferred', 'Tomex could not store it. The sender was asked to try again'); }
        done(err.responseCode ? err : later());
      }).finally(() => spool.close());
    },
  });
  return server;
}
const FLOODED_LOG = 'More mail than one mailbox takes in an hour. Senders were asked to try again later';
