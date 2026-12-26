/**
 * "npm run personal -- check": is everything ready for real mailboxes? "npm run personal -- dns": which DNS records does the provider want?
 * Both only look. Nothing is made, changed or sent, and the key is never printed.
 */
import { connect } from 'node:tls';
import { config } from './config.ts';
import { canMake, dnsRecords, domainState, HostingError, keyWorks, usageToday } from './lib/hosting.ts';

let bad = 0;
const say = (ok: boolean, what: string, fix = '') => { if (!ok) bad++; console.log(`${ok ? 'OK     ' : 'PROBLEM'}  ${what}${ok || !fix ? '' : `\n         ${fix}`}`); };
const { imap, smtp, dailySend } = config.personal!, domain = config.mailDomain;
const why = (err: unknown) => { const e = err as HostingError; return e.kind === 'refused' ? `It answered "${e.code}".` : `It can’t be reached or gave no proper answer (${e.code}). Try again in a minute.`; };

if (process.argv.includes('dns')) {
  if (!canMake()) { console.log('Put MAIL_API_USER and MAIL_API_TOKEN in the file .env first.'); process.exit(1); }
  try {
    const records = await dnsRecords(domain);
    if (!records.length) throw new HostingError('away', 'no records in the answer');
    console.log(`The provider wants these ${records.length} records for ${domain}. Nothing was changed.\n`);
    for (const r of records) console.log(`${r.type.padEnd(6)}${r.name}\n      ${r.value}${r.priority === undefined ? '' : `\n      priority ${r.priority}`}\n`);
    process.exit(0);
  } catch (err) { console.log(`The records couldn’t be read. ${why(err)} Is ${domain} added on the provider’s website?`); process.exit(1); }
}

say(canMake(), 'The API key and its account are set', 'Put both in the file .env: MAIL_API_USER= and MAIL_API_TOKEN=');
let known = false;
if (canMake()) try { await keyWorks(); known = true; say(true, 'The provider accepts the API key'); } catch (err) {
  say(false, 'The provider accepts the API key', `${why(err)} MAIL_API_USER is the email address you sign in to the provider with. Copy the key again, with no spaces or quotes.`);
}
if (known) try {
  const state = await domainState(domain);
  say(true, `Your account has ${domain}`);
  say(state.state === 'active', `${domain} is switched on`, 'Add the DNS records ("npm run personal -- dns" lists them), then activate the domain on the provider’s website.');
  for (const [field, what] of [['can_send', 'send'], ['can_receive', 'receive'], ['can_access', 'be opened']] as const) if (typeof state[field] === 'boolean') say(state[field], `Its mailboxes can ${what}`, 'The provider’s website says why, under the domain.');
  const today = await usageToday(domain).catch(() => null);
  if (today) console.log(`         Today so far: ${today.outgoing ?? '?'} sent and ${today.incoming ?? '?'} received. Tomex stops at ${dailySend} recipients in 24 hours.`);
} catch (err) { say(false, `Your account has ${domain}`, `${why(err)} Add the domain on the provider’s website, or correct MAIL_DOMAIN.`); }
for (const [what, s] of [['Reading mail', imap], ['Sending mail', smtp]] as const) {
  const ok = await new Promise<boolean>((done) => {
    const c = connect({ host: s.host, port: s.port, servername: s.host });
    const end = (v: boolean) => { c.destroy(); done(v); };
    c.setTimeout(15_000, () => end(false)); c.once('error', () => end(false)); c.once('data', () => end(true));
  });
  say(ok, `${what}: ${s.host}, port ${s.port}`, 'This computer or its network blocks the connection. Try another network, or turn off a VPN or firewall.');
}
console.log(bad ? `\n${bad} to fix. Nothing was changed.` : '\nReady. Nothing was changed.');
process.exit(bad ? 1 : 0);
