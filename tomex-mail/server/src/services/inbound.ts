import { simpleParser, type AddressObject, type ParsedMail } from 'mailparser';
import { authenticate } from 'mailauth';
import { SMTPServer } from 'smtp-server';
import { config } from '../config.ts';
import type { Ctx } from '../context.ts';
import type { Queryable, Row } from '../db/index.ts';
import { localKey, type Address } from '../lib/address.ts';
import { isBlockedFile } from '../lib/clamav.ts';
import { cleanHtml, htmlToText, textToHtml } from '../lib/html.ts';
import { limit } from '../lib/ratelimit.ts';
import { deliverLocal, findMailbox, type IncomingFile } from './delivery.ts';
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
const log = (q: Queryable, sender: string, recipient: string, outcome: string, detail = '') =>
  q.query('insert into inbound_log (sender, recipient, outcome, detail) values ($1,$2,$3,$4)', [sender.slice(0, 254), recipient, outcome, detail]);

/**
 * Decides whether to take one message, while the sending server waits. Throws an SMTP error to refuse it.
 * It returns only once the message is in storage and queued: until then the sender keeps its copy and tries again.
 */
export async function receive(ctx: Ctx, raw: Buffer, envelope: Envelope, resolver?: Resolver) {
  const verdict = await authenticate(raw, { ip: envelope.ip, helo: envelope.helo, sender: envelope.from, mta: config.mailHost, disableBimi: true, ...(resolver ? { resolver } : {}) } as any) as any;
  const dkim = (verdict.dkim?.results ?? []).map((r: any) => r.status?.result);
  const auth: AuthResults = {
    spf: verdict.spf ? verdict.spf.status?.result ?? 'none' : 'none',
    dkim: dkim.includes('pass') ? 'pass' : dkim.find((r: string) => r !== 'none') ?? 'none',
    dmarc: verdict.dmarc ? verdict.dmarc.status?.result ?? 'none' : 'none',
    policy: verdict.dmarc?.policy,
  };
  const refuse = async (detail: string): Promise<never> => {
    for (const to of envelope.to) await log(ctx.db, envelope.from, to, 'rejected', detail);
    throw smtpError(550, detail);
  };
  if (auth.dmarc === 'fail' && auth.policy === 'reject') await refuse('Refused by the sender domain’s DMARC policy');
  const mail = await parseMail(raw);
  // Our own addresses only send through Tomex, so an outside server claiming one is forging it.
  if (localKey(senderOf(mail, envelope.from).address) !== null && auth.dkim !== 'pass') await refuse('Unauthenticated use of a Tomex address');
  for (const a of mail.attachments) if (isBlockedFile(nameOf(a))) await refuse(`Attachment type not accepted: ${nameOf(a)}`);

  const key = await ctx.blobs.put('in', raw);
  await ctx.db.query('insert into inbound_queue (storage_key, sender, recipients, auth_results, size_bytes) values ($1,$2,$3::text[],$4::jsonb,$5)',
    [key, envelope.from, envelope.to, JSON.stringify(auth), raw.length]);
}

const RETRY_MINUTES = [1, 1, 2, 5, 10, 30];
const GIVE_UP_AFTER = 100; // about four days. The message is kept and shown to staff, never dropped.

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
  const mail = await parseMail(await ctx.blobs.get(item.storage_key));
  const files: IncomingFile[] = [];
  try {
    for (const a of mail.attachments) {
      // With the scanner down the message still arrives, and its files stay locked until they have been checked.
      const checked = await inspect(ctx, a.content, 'incoming').catch(async (err) => {
        console.error('scan', err.message);
        return { status: 'pending' as const, key: await ctx.blobs.put('up', a.content) };
      });
      files.push({ filename: nameOf(a), contentType: a.contentType, size: a.size, storageKey: checked.key, contentId: a.contentId?.replace(/[<>]/g, ''), scan: checked.status });
    }
    const html = mail.html ? cleanHtml(mail.html) : textToHtml(mail.text ?? '');
    const text = mail.text ?? htmlToText(html);
    // Without an id of its own, the message gets one that stays the same on every attempt, so a retry can't deliver twice.
    const messageId = mail.messageId ?? `<${item.id}@${config.mailDomain}>`;
    await ctx.db.tx(async (q) => {
      await q.query('select pg_advisory_xact_lock(hashtext($1))', [messageId]);
      for (const recipient of item.recipients as string[]) {
        const mailbox = await findMailbox(q, recipient);
        const result = mailbox
          ? await deliverLocal(q, mailbox, {
              from: senderOf(mail, item.sender), to: addresses(mail.to), cc: addresses(mail.cc), subject: (mail.subject ?? '').slice(0, 998), html, text,
              messageId, inReplyTo: mail.inReplyTo, references: [mail.references ?? []].flat().slice(-30), files, auth: item.auth_results, accepted: true,
            })
          : { ok: false as const, reason: 'The mailbox closed after this was accepted' };
        await log(q, item.sender, recipient, result.ok ? (result.folder === 'spam' ? 'spam' : 'delivered') : 'rejected', result.ok ? '' : result.reason);
      }
      await q.query('delete from inbound_queue where id = $1', [item.id]);
    });
  } finally {
    // Clean-up keeps anything a mailbox points at, so listing every file here only removes the leftovers.
    for (const f of files) if (f.storageKey) await ctx.db.query('insert into blob_garbage (storage_key) values ($1) on conflict do nothing', [f.storageKey]).catch(() => {});
  }
}

export function inboundServer(ctx: Ctx, resolver?: Resolver): SMTPServer {
  const { tlsCert, tlsKey } = config.inbound;
  const later = () => smtpError(451, 'Temporary failure, try later');
  return new SMTPServer({
    name: config.mailHost, banner: 'Tomex Mail', authOptional: true, disabledCommands: tlsCert ? ['AUTH'] : ['AUTH', 'STARTTLS'],
    ...(tlsCert && tlsKey ? { cert: tlsCert, key: tlsKey } : {}),
    size: config.maxMessageBytes * 1.4, maxClients: 200, disableReverseLookup: true, socketTimeout: 60_000,
    onConnect(session, done) {
      limit(ctx.db, `smtp:${session.remoteAddress}`, 300, 3600).then(() => done(), () => done(smtpError(421, 'Too many connections, try later')));
    },
    onRcptTo(address, session, done) {
      if (session.envelope.rcptTo.length >= 100) return done(smtpError(452, 'Too many recipients'));
      // No relaying: only existing Tomex mailboxes are accepted.
      findMailbox(ctx.db, address.address).then((box) => {
        if (!box) return done(smtpError(550, 'No such mailbox'));
        const { mailFrom } = session.envelope;
        const declared = Number(mailFrom && (mailFrom.args as any)?.SIZE) || 0;
        done(box.storage_used + declared > box.storage_bytes ? smtpError(452, 'Mailbox full, try later') : null);
      }, () => done(later()));
    },
    onData(stream, session, done) {
      const chunks: Buffer[] = [];
      stream.on('data', (c: Buffer) => { if (!stream.sizeExceeded) chunks.push(c); });
      stream.on('end', () => {
        if (stream.sizeExceeded) return done(smtpError(552, 'Message is too large'));
        const { mailFrom, rcptTo } = session.envelope;
        receive(ctx, Buffer.concat(chunks), {
          ip: session.remoteAddress, helo: session.clientHostname || (session as any).hostNameAppearsAs || '', from: mailFrom ? mailFrom.address : '', to: rcptTo.map((r) => r.address.toLowerCase()),
        }, resolver).then(() => done(null, 'Accepted'), (err) => {
          if (!err.responseCode) console.error('inbound failure', err);
          done(err.responseCode ? err : later());
        });
      });
    },
  });
}
