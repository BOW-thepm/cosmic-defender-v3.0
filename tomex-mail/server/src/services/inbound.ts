import { simpleParser, type AddressObject, type ParsedMail } from 'mailparser';
import { authenticate } from 'mailauth';
import { SMTPServer } from 'smtp-server';
import { config } from '../config.ts';
import type { Ctx } from '../context.ts';
import type { Queryable, Row } from '../db/index.ts';
import { localKey, type Address } from '../lib/address.ts';
import { isBlockedFile } from '../lib/clamav.ts';
import { brief } from '../lib/errors.ts';
import { cleanHtml, htmlToText, textToHtml } from '../lib/html.ts';
import { limit } from '../lib/ratelimit.ts';
import { readChecked, sha256 } from '../lib/storage.ts';
import { deliverLocal, lookUp, notifyInside, type IncomingFile } from './delivery.ts';
import { readReport, reportAddress } from './returns.ts';
import { inspect } from './scanning.ts';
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
  await ctx.db.query('insert into inbound_queue (storage_key, sender, recipients, auth_results, size_bytes, sha256) values ($1,$2,$3::text[],$4::jsonb,$5,$6)',
    [key, envelope.from, envelope.to, JSON.stringify(auth), raw.length, sha256(raw)]);
}

const LIMIT = config.maxMessageBytes * 1.4;
const RETRY_MINUTES = [1, 1, 2, 5, 10, 30];
const GIVE_UP_AFTER = 100; // about four days. The message is kept and shown to operators, never dropped.

/** Puts accepted mail into mailboxes. A failure leaves it queued, and nothing is half-delivered. */
export async function processInbound(ctx: Ctx, batch = 5): Promise<number> {
  const claimed = await ctx.db.query(
    `update inbound_queue set attempts = attempts + 1, next_attempt_at = now() + interval '10 minutes'
     where id in (select id from inbound_queue where status = 'queued' and next_attempt_at <= now() order by next_attempt_at limit $1 for update skip locked) returning *`, [batch]);
  await Promise.all(claimed.map(async (item) => {
    try {
      await file(ctx, item);
    } catch (err) {
      console.error('inbound', item.id, (err as Error).message);
      await ctx.db.query(`update inbound_queue set status = $2, detail = $3, next_attempt_at = now() + make_interval(mins => $4) where id = $1`,
        [item.id, item.attempts >= GIVE_UP_AFTER ? 'failed' : 'queued', (err as Error).message.slice(0, 300), RETRY_MINUTES[item.attempts - 1] ?? 60]);
    }
  }));
  return claimed.length;
}

async function file(ctx: Ctx, item: Row) {
  const raw = item.sha256 ? await readChecked(ctx.blobs, item.storage_key, item.sha256) : await ctx.blobs.get(item.storage_key); // accepted before hashes were kept
  const mail = await parseMail(raw);
  const files: IncomingFile[] = [];
  try {
    for (const a of mail.attachments) {
      // With the scanner down the message still arrives, and its files stay locked until they have been checked.
      const checked = await inspect(ctx, a.content, 'incoming').catch(async (err) => {
        console.error('scan', err.message);
        return { status: 'pending' as const, key: await ctx.blobs.put('up', a.content), sha256: sha256(a.content) };
      });
      files.push({ filename: nameOf(a), contentType: a.contentType, size: a.size, storageKey: checked.key, contentId: a.contentId?.replace(/[<>]/g, ''), scan: checked.status, sha256: checked.sha256 });
    }
    const html = mail.html ? cleanHtml(mail.html) : textToHtml(mail.text ?? '');
    const text = mail.text ?? htmlToText(html);
    // Without an id of its own, the message gets one that stays the same on every attempt, so a retry can't deliver twice.
    const messageId = mail.messageId ?? `<${item.id}@${config.mailDomain}>`;
    await ctx.db.tx(async (q) => {
      await q.query('select pg_advisory_xact_lock(hashtext($1))', [messageId]);
      for (const recipient of item.recipients as string[]) {
        const report = reportAddress(recipient);
        if (report) { await log(q, item.sender, report.kind === 'bounce' ? 'bounces@' : recipient, 'delivered', await readReport(q, report, raw)); continue; }
        const found = await lookUp(q, recipient);
        const result = found.box
          ? await deliverLocal(q, found.box, {
              from: senderOf(mail, item.sender), to: addresses(mail.to), cc: addresses(mail.cc), subject: (mail.subject ?? '').slice(0, 998), html, text,
              messageId, inReplyTo: mail.inReplyTo, references: [mail.references ?? []].flat().slice(-30), files, auth: item.auth_results, accepted: true,
            })
          : { ok: false as const, reason: `${found.reason} after this was accepted` };
        if (result.ok && found.box) {
          const removed = files.filter((f) => f.scan === 'infected').map((f) => f.filename);
          if (removed.length) await removedNotice(q, found.box.id, senderOf(mail, item.sender).address, removed.join(', '));
        }
        await log(q, item.sender, recipient, result.ok ? (result.folder === 'spam' ? 'spam' : 'delivered') : 'rejected', result.ok ? '' : result.reason, found.box?.id ?? (found as any).mailboxId);
      }
      await q.query('delete from inbound_queue where id = $1', [item.id]);
    });
  } finally {
    // Clean-up keeps anything a mailbox points at, so listing every file here only removes the leftovers.
    for (const f of files) if (f.storageKey) await ctx.db.query('insert into blob_garbage (storage_key) values ($1) on conflict do nothing', [f.storageKey]).catch(() => {});
  }
}

/** Tells a holder that Tomex took a file out of something sent to them. The rest of the message is in Junk. */
const removedNotice = (q: Queryable, userId: string, sender: string, files: string) =>
  notifyInside(q, userId, 'bounce', 'A file sent to you was removed', [
    `${sender} sent you a message with a file that contains a virus: ${files}.`, 'The file was removed before it reached you. The message itself is in Junk.', 'If you were expecting the file, ask the sender to check their computer, using a contact you already trust.']);

export function inboundServer(ctx: Ctx, resolver?: Resolver): SMTPServer {
  const { tlsCert, tlsKey } = config.inbound;
  const later = () => smtpError(451, 'Temporary failure, try later');
  /** Keeping a record must never decide what happens to the message, so a failure here is only reported. */
  const note = (...args: Parameters<typeof log> extends [any, ...infer R] ? R : never) => log(ctx.db, ...args).catch((err) => console.error('inbound log', err.message));
  return new SMTPServer({
    name: config.mailHost, banner: 'Tomex Mail', authOptional: true, disabledCommands: tlsCert ? ['AUTH'] : ['AUTH', 'STARTTLS'],
    ...(tlsCert && tlsKey ? { cert: tlsCert, key: tlsKey } : {}),
    // The limit isn't announced, so an oversized message still names its recipient and the refusal can be logged against them.
    size: LIMIT, hideSize: true, maxClients: 200, disableReverseLookup: true, socketTimeout: 60_000,
    onConnect(session, done) {
      limit(ctx.db, `smtp:${session.remoteAddress}`, 300, 3600).then(() => done(), async () => {
        await note('', '', 'deferred', `Too many connections from ${session.remoteAddress}`);
        done(smtpError(421, 'Too many connections, try later'));
      });
    },
    onRcptTo(address, session, done) {
      if (session.envelope.rcptTo.length >= 100) return done(smtpError(452, 'Too many recipients'));
      // No relaying: only existing Tomex mailboxes are accepted. Every refusal is logged.
      const { mailFrom } = session.envelope;
      const sender = mailFrom ? mailFrom.address : '', to = address.address.toLowerCase();
      const declared = Number(mailFrom && (mailFrom.args as any)?.SIZE) || 0;
      (async () => {
        if (reportAddress(to)) return null;
        const found = await lookUp(ctx.db, to);
        if (!found.box) {
          // Someone guessing addresses would fill the log one line at a time, so past a point they share a line.
          const guessing = !found.mailboxId && await limit(ctx.db, `unknown:${session.remoteAddress}`, 50, 3600).then(() => false, () => true);
          await note(guessing ? '' : sender, guessing ? '' : to, 'rejected', guessing ? `Guessing addresses from ${session.remoteAddress}` : found.reason, found.mailboxId);
          return smtpError(550, found.mailboxId ? 'Mailbox is not accepting mail' : 'No such mailbox');
        }
        if (declared > LIMIT) { await note(sender, to, 'rejected', TOO_LARGE, found.box.id); return smtpError(552, TOO_LARGE); }
        if (Number(found.box.storage_used) + declared > Number(found.box.storage_bytes)) { await note(sender, to, 'deferred', 'Mailbox full', found.box.id); return smtpError(452, 'Mailbox full, try later'); }
        return null;
      })().then(done, () => done(later()));
    },
    onData(stream, session, done) {
      const chunks: Buffer[] = [];
      stream.on('data', (c: Buffer) => { if (!stream.sizeExceeded) chunks.push(c); });
      stream.on('end', async () => {
        const { mailFrom, rcptTo } = session.envelope;
        const noteAll = async (outcome: 'rejected' | 'deferred', detail: string) => {
          for (const r of rcptTo) await note(mailFrom ? mailFrom.address : '', r.address.toLowerCase(), outcome, detail, await lookUp(ctx.db, r.address).then((f) => f.box?.id ?? null, () => null));
        };
        if (stream.sizeExceeded) { await noteAll('rejected', TOO_LARGE); return done(smtpError(552, TOO_LARGE)); }
        receive(ctx, Buffer.concat(chunks), {
          ip: session.remoteAddress, helo: session.clientHostname || (session as any).hostNameAppearsAs || '', from: mailFrom ? mailFrom.address : '', to: rcptTo.map((r) => r.address.toLowerCase()),
        }, resolver).then(() => done(null, 'Accepted'), async (err) => {
          if (!err.responseCode) { console.error('inbound failure', brief(err)); await noteAll('deferred', 'Tomex could not store it. The sender was asked to try again'); }
          done(err.responseCode ? err : later());
        });
      });
    },
  });
}
