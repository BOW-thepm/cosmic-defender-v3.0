import { createPublicKey } from 'node:crypto';
import { Resolver } from 'node:dns/promises';
import { config } from '../config.ts';
import type { Ctx } from '../context.ts';

/** "configured" means settings are present but nothing here proves the outside world agrees. */
export type State = 'working' | 'configured' | 'needs_setup' | 'not_built';

/** What runs today, what waits for outside setup, and what has not been written. Read by the admin panel. */
export function components(ctx: Ctx): { name: string; state: State; detail: string }[] {
  const { outbound, inbound, clamd } = config;
  return [
    { name: 'Mail between Tomex accounts', state: 'working', detail: 'Delivered directly into the recipient’s mailbox.' },
    { name: 'Spam scoring and sender choices', state: 'working', detail: 'Built-in heuristics. Plan to put Rspamd in front before opening to the public.' },
    { name: 'Rate limits and daily send caps', state: 'working', detail: 'Enforced in the database across all processes.' },
    { name: 'Delivery queue, retries and bounce notices', state: 'working', detail: 'Eight attempts over about two days, then a notice to the sender.' },
    { name: 'Database', state: ctx.db.kind === 'postgres' ? 'working' : 'needs_setup', detail: ctx.db.kind === 'postgres' ? 'PostgreSQL.' : 'Running on the embedded development database. Set DATABASE_URL to use PostgreSQL.' },
    { name: 'Outgoing mail to other providers', state: outbound.smtpUrl ? 'configured' : 'needs_setup', detail: outbound.smtpUrl ? 'A relay is configured. Confirm with a test message before relying on it.' : 'Set OUTBOUND_SMTP_URL. Until then, outside mail is held and marked “not sent”.' },
    { name: 'DKIM signing', state: outbound.dkimKey ? 'configured' : 'needs_setup', detail: outbound.dkimKey ? `Signing with selector ${outbound.dkimSelector}.` : 'Set DKIM_PRIVATE_KEY_FILE and publish the matching DNS record.' },
    { name: 'Incoming mail from other providers', state: inbound.port ? 'configured' : 'needs_setup', detail: inbound.port ? `Listening on port ${inbound.port}. Mail arrives only once MX records point here.` : 'Set INBOUND_SMTP_PORT, open port 25 and publish MX records.' },
    { name: 'TLS for incoming mail', state: inbound.tlsCert ? 'configured' : 'needs_setup', detail: inbound.tlsCert ? 'STARTTLS is offered.' : `Add a certificate for ${config.mailHost}.` },
    { name: 'Virus scanning', state: clamd ? 'configured' : 'needs_setup', detail: clamd ? `ClamAV at ${clamd.host}.` : 'Set CLAMD_HOST. Until then, program files are blocked and other files are marked “not scanned”.' },
    { name: 'Recovery by text message', state: 'not_built', detail: 'Phone numbers are stored but never used. Needs an SMS provider.' },
    { name: 'IMAP and app passwords', state: 'not_built', detail: 'Mail apps cannot connect yet. See the infrastructure plan.' },
    { name: 'Payments', state: 'not_built', detail: 'Plans can be granted here by staff. No payment provider is connected.' },
  ];
}

export function expectedRecords() {
  const d = config.mailDomain;
  const key = config.outbound.dkimKey
    ? createPublicKey(config.outbound.dkimKey).export({ type: 'spki', format: 'der' }).toString('base64')
    : null;
  return [
    { id: 'mx', type: 'MX', host: d, value: `10 ${config.mailHost}`, purpose: 'Sends incoming mail to Tomex' },
    { id: 'spf', type: 'TXT', host: d, value: `v=spf1 mx include:<your-relay> -all`, purpose: 'Lists the servers allowed to send for the domain' },
    { id: 'dkim', type: 'TXT', host: `${config.outbound.dkimSelector}._domainkey.${d}`, value: key ? `v=DKIM1; k=rsa; p=${key}` : 'v=DKIM1; k=rsa; p=<public key, once a signing key is set>', purpose: 'Lets others check our signatures' },
    { id: 'dmarc', type: 'TXT', host: `_dmarc.${d}`, value: `v=DMARC1; p=none; rua=mailto:dmarc@${d}`, purpose: 'Says what to do with forged mail. Move to p=reject once reports are clean' },
    { id: 'mtasts', type: 'TXT', host: `_mta-sts.${d}`, value: 'v=STSv1; id=<version>', purpose: 'Requires encrypted delivery to Tomex' },
  ];
}

export type DnsResult = { status: 'match' | 'different' | 'missing' | 'unknown'; found: string[] };

export async function checkDns(): Promise<Record<string, DnsResult>> {
  const dns = new Resolver({ timeout: 3000, tries: 1 });
  const out: Record<string, DnsResult> = {};
  await Promise.all(expectedRecords().map(async (r) => {
    try {
      const found = r.type === 'MX'
        ? (await dns.resolveMx(r.host)).map((m) => `${m.priority} ${m.exchange}`)
        : (await dns.resolveTxt(r.host)).map((t) => t.join('')).filter((t) => r.id !== 'spf' || t.startsWith('v=spf1'));
      const ok = r.id === 'mx' ? found.some((f) => f.endsWith(` ${config.mailHost}`))
        : r.id === 'dkim' ? found.includes(r.value)
        : r.id === 'spf' ? found.some((f) => /\bmx\b/.test(f)) : found.some((f) => f.startsWith(r.value.split(';')[0]!));
      out[r.id] = { status: found.length ? (ok ? 'match' : 'different') : 'missing', found };
    } catch (err: any) {
      out[r.id] = { status: ['ENOTFOUND', 'ENODATA'].includes(err.code) ? 'missing' : 'unknown', found: [] };
    }
  }));
  return out;
}
