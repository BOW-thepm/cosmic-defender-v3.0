import { simpleParser, type AddressObject, type ParsedMail } from 'mailparser';
import { authenticate } from 'mailauth';
import { SMTPServer } from 'smtp-server';
import { config } from '../config.ts';
import type { Ctx } from '../context.ts';
import { localKey, type Address } from '../lib/address.ts';
import { isBlockedFile, scan } from '../lib/clamav.ts';
import { cleanHtml, htmlToText, textToHtml } from '../lib/html.ts';
import { limit } from '../lib/ratelimit.ts';
import { deliverLocal, findMailbox, newMessageId, type IncomingFile } from './delivery.ts';
import type { AuthResults } from './spam.ts';

const smtpError = (code: number, message: string) => Object.assign(new Error(message), { responseCode: code });

const addresses = (field?: AddressObject | AddressObject[]): Address[] =>
  (field ? [field].flat() : []).flatMap((o) => o.value).flatMap((v) => v.group ?? [v]).filter((v) => v.address).map((v) => ({ name: v.name ?? '', address: v.address!.toLowerCase() }));

export interface Envelope { ip: string; helo: string; from: string; to: string[] }
export type Resolver = (name: string, type: string) => Promise<any>;

/** Accepts one RFC 5322 message for one or more Tomex mailboxes. Throws an SMTP error to refuse it. */
export async function receive(ctx: Ctx, raw: Buffer, envelope: Envelope, resolver?: Resolver) {
  const verdict = await authenticate(raw, { ip: envelope.ip, helo: envelope.helo, sender: envelope.from, mta: config.mailHost, disableBimi: true, ...(resolver ? { resolver } : {}) } as any) as any;
  const dkim = (verdict.dkim?.results ?? []).map((r: any) => r.status?.result);
  const auth: AuthResults = {
    spf: verdict.spf ? verdict.spf.status?.result ?? 'none' : 'none',
    dkim: dkim.includes('pass') ? 'pass' : dkim.find((r: string) => r !== 'none') ?? 'none',
    dmarc: verdict.dmarc ? verdict.dmarc.status?.result ?? 'none' : 'none',
    policy: verdict.dmarc?.policy,
  };
  const log = (recipient: string, outcome: string, detail = '') =>
    ctx.db.query('insert into inbound_log (sender, recipient, outcome, detail) values ($1,$2,$3,$4)', [envelope.from.slice(0, 254), recipient, outcome, detail]);
  const refuse = async (detail: string): Promise<never> => {
    for (const to of envelope.to) await log(to, 'rejected', detail);
    throw smtpError(550, detail);
  };
  if (auth.dmarc === 'fail' && auth.policy === 'reject') await refuse('Refused by the sender domain’s DMARC policy');

  const mail = await simpleParser(raw, { skipHtmlToText: true, skipTextToHtml: true, skipImageLinks: true } as any) as unknown as ParsedMail;
  const from = addresses(mail.from)[0] ?? { name: '', address: envelope.from.toLowerCase() };
  // Our own addresses only send through Tomex, so an outside server claiming one is forging it.
  if (localKey(from.address) !== null && auth.dkim !== 'pass') await refuse('Unauthenticated use of a Tomex address');

  const files: IncomingFile[] = [];
  for (const a of mail.attachments) {
    const filename = (a.filename ?? 'attachment').replace(/[\r\n\0/\\]/g, '_').slice(0, 200);
    if (isBlockedFile(filename)) await refuse(`Attachment type not accepted: ${filename}`);
    const result = await scan(a.content); // a scanner outage throws, and the sending server retries
    if (result === 'infected') return refuse('Message contains malware');
    files.push({ filename, contentType: a.contentType, size: a.size, storageKey: await ctx.blobs.put(a.content), contentId: a.contentId?.replace(/[<>]/g, ''), scan: result });
  }
  const html = mail.html ? cleanHtml(mail.html) : textToHtml(mail.text ?? '');
  const text = mail.text ?? htmlToText(html);
  const references = [mail.references ?? []].flat().slice(-30);

  let full = 0;
  for (const recipient of envelope.to) {
    await ctx.db.tx(async (q) => {
      const mailbox = await findMailbox(q, recipient);
      const result = mailbox
        ? await deliverLocal(q, mailbox, {
            from, to: addresses(mail.to), cc: addresses(mail.cc), subject: (mail.subject ?? '').slice(0, 998), html, text,
            messageId: mail.messageId ?? newMessageId(), inReplyTo: mail.inReplyTo, references, files, auth,
          })
        : { ok: false as const, reason: 'No such mailbox' };
      if (!result.ok) full++;
      await q.query('insert into inbound_log (sender, recipient, outcome, detail) values ($1,$2,$3,$4)',
        [envelope.from.slice(0, 254), recipient, result.ok ? (result.folder === 'spam' ? 'spam' : 'delivered') : 'rejected', result.ok ? '' : result.reason]);
    });
  }
  if (full === envelope.to.length) {
    for (const f of files) await ctx.blobs.remove(f.storageKey);
    throw smtpError(552, 'Mailbox full');
  }
}

export function inboundServer(ctx: Ctx, resolver?: Resolver): SMTPServer {
  const { tlsCert, tlsKey } = config.inbound;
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
      findMailbox(ctx.db, address.address).then(
        (box) => done(box ? null : smtpError(550, 'No such mailbox')), () => done(smtpError(451, 'Temporary failure, try later')));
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
          done(err.responseCode ? err : smtpError(451, 'Temporary failure, try later'));
        });
      });
    },
  });
}
