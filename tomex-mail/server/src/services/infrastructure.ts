import { Resolver } from 'node:dns/promises';
import { config } from '../config.ts';
import type { MailStatus } from './status.ts';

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
