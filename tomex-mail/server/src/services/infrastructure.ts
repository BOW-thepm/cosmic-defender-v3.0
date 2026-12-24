import { Resolver } from 'node:dns/promises';
import { config } from '../config.ts';
import type { Ctx } from '../context.ts';
import type { MailStatus } from './status.ts';

/** "configured" means settings are present but nothing here proves the outside world agrees. */
export type State = 'working' | 'configured' | 'down' | 'needs_setup' | 'not_built';

/** What runs today, what waits for outside setup, and what has not been written. Read by the admin panel. */
export function components(ctx: Ctx, mail: MailStatus): { name: string; state: State; detail: string }[] {
  const age = mail.lastSeen ? `Last heard from ${new Date(mail.lastSeen * 1000).toISOString().replace('T', ' ').slice(0, 16)} UTC.` : 'It has never reported.';
  const down = mail.worker === 'down' || mail.smtp === 'down';
  const [scannerOn, version] = [!['none', 'down'].includes(mail.scanner), mail.scanner.replace('/', ', definitions ').replace('/', ' of ')];
  const all: { name: string; state: State; detail: string }[] = [
    { name: 'Mail host', state: mail.worker !== 'up' ? 'down' : down ? 'down' : 'working', detail: mail.worker !== 'up' ? `Not responding. Messages wait safely in the queue until it is back. ${age}` : mail.smtp === 'down' ? 'Sending works, but the incoming mail server has stopped. Other providers will keep trying for several days.' : 'Reporting every 15 seconds.' },
    { name: 'File storage', state: ctx.blobs.direct ? 'working' : 'needs_setup', detail: ctx.blobs.direct ? 'Private object storage, reached with links that expire.' : 'Files are on this machine’s disk. Set S3_BUCKET before running the web app and mail host separately.' },
    { name: 'Mail between Tomex accounts', state: 'working', detail: 'Delivered directly into the recipient’s mailbox.' },
    { name: 'Spam scoring and sender choices', state: 'working', detail: 'Built-in heuristics. Trusted senders skip scoring only when their signature checks out.' },
    { name: 'Rate limits and daily send caps', state: 'working', detail: 'Enforced in the database across all processes.' },
    { name: 'Delivery queue, retries and bounce notices', state: 'working', detail: 'Eight attempts over about two days, then a notice to the sender.' },
    { name: 'Database', state: ctx.db.kind === 'postgres' ? 'working' : 'needs_setup', detail: ctx.db.kind === 'postgres' ? 'PostgreSQL.' : 'Running on the embedded development database. Set DATABASE_URL to use PostgreSQL.' },
    { name: 'Outgoing mail to other providers', state: mail.outbound ? 'configured' : 'needs_setup', detail: mail.outbound ? 'A relay is configured. Confirm with a test message before relying on it.' : 'Set OUTBOUND_SMTP_URL. Until then, outside mail is held and marked “not sent”.' },
    { name: 'DKIM signing', state: mail.dkimPublic ? 'configured' : 'needs_setup', detail: mail.dkimPublic ? `Signing with selector ${mail.dkimSelector}.` : 'Set DKIM_PRIVATE_KEY_FILE and publish the matching DNS record.' },
    { name: 'Incoming mail from other providers', state: mail.inbound ? 'configured' : 'needs_setup', detail: mail.inbound ? `Listening as ${mail.mailHosts.join(' and ')}. Mail arrives only once MX records point there.` : 'Set INBOUND_SMTP_PORT, open port 25 and publish MX records.' },
    { name: 'TLS for incoming mail', state: mail.inboundTls ? 'configured' : 'needs_setup', detail: mail.inboundTls ? 'STARTTLS is offered.' : `Add a certificate for ${config.mailHost}.` },
    { name: 'Virus scanning', state: scannerOn ? 'working' : mail.scanner === 'down' ? 'down' : 'needs_setup', detail: scannerOn ? `${version}.` : mail.scanner === 'down' ? 'The scanner isn’t answering. Files stay locked until it does.' : config.production ? 'Set CLAMD_HOST on the mail host. Until then every attachment stays locked.' : 'Set CLAMD_HOST. On a development machine files are marked “not scanned” instead.' },
    { name: 'Recovery by text message', state: 'not_built', detail: 'Phone numbers are stored but never used. Needs an SMS provider.' },
    { name: 'IMAP and app passwords', state: 'not_built', detail: 'Mail apps cannot connect yet. See the infrastructure plan.' },
    { name: 'Payments', state: 'not_built', detail: 'Plans can be granted here by staff. No payment provider is connected.' },
  ];
  return config.publicService ? all : all.filter((c) => c.name !== 'Payments');
}

export function expectedRecords(mail: MailStatus) {
  const d = config.mailDomain;
  const key = mail.dkimPublic;
  const hosts = mail.mailHosts.length ? mail.mailHosts : [config.mailHost];
  return [
    { id: 'mx', type: 'MX', host: d, value: hosts.map((h, i) => `${(i + 1) * 10} ${h}`).join(', '), purpose: 'Sends incoming mail to Tomex' },
    { id: 'spf', type: 'TXT', host: d, value: `v=spf1 mx include:<your-relay> -all`, purpose: 'Lists the servers allowed to send for the domain' },
    { id: 'dkim', type: 'TXT', host: `${mail.dkimSelector}._domainkey.${d}`, value: key ? `v=DKIM1; k=rsa; p=${key}` : 'v=DKIM1; k=rsa; p=<public key, once a signing key is set>', purpose: 'Lets others check our signatures' },
    { id: 'dmarc', type: 'TXT', host: `_dmarc.${d}`, value: `v=DMARC1; p=none; rua=mailto:dmarc@${d}`, purpose: 'Says what to do with forged mail. Move to p=reject once reports are clean' },
    { id: 'mtasts', type: 'TXT', host: `_mta-sts.${d}`, value: 'v=STSv1; id=<version>', purpose: 'Requires encrypted delivery to Tomex' },
  ];
}

export type DnsResult = { status: 'match' | 'different' | 'missing' | 'unknown'; found: string[] };

export async function checkDns(mail: MailStatus): Promise<Record<string, DnsResult>> {
  const dns = new Resolver({ timeout: 3000, tries: 1 });
  const out: Record<string, DnsResult> = {};
  await Promise.all(expectedRecords(mail).map(async (r) => {
    try {
      const found = r.type === 'MX'
        ? (await dns.resolveMx(r.host)).map((m) => `${m.priority} ${m.exchange}`)
        : (await dns.resolveTxt(r.host)).map((t) => t.join('')).filter((t) => r.id !== 'spf' || t.startsWith('v=spf1'));
      const ok = r.id === 'mx' ? (mail.mailHosts.length ? mail.mailHosts : [config.mailHost]).every((h) => found.some((f) => f.endsWith(` ${h}`)))
        : r.id === 'dkim' ? found.includes(r.value)
        : r.id === 'spf' ? found.some((f) => /\bmx\b/.test(f)) : found.some((f) => f.startsWith(r.value.split(';')[0]!));
      out[r.id] = { status: found.length ? (ok ? 'match' : 'different') : 'missing', found };
    } catch (err: any) {
      out[r.id] = { status: ['ENOTFOUND', 'ENODATA'].includes(err.code) ? 'missing' : 'unknown', found: [] };
    }
  }));
  return out;
}
