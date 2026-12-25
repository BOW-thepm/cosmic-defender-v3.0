/** "npm run personal -- check": is everything ready for real mailboxes? It only looks. Nothing is made, changed or sent, and the key is never printed. */
import { connect } from 'node:tls';
import { config } from './config.ts';
import { canMake, domains, HostingError } from './lib/hosting.ts';

let bad = 0;
const say = (ok: boolean, what: string, fix = '') => { if (!ok) bad++; console.log(`${ok ? 'OK     ' : 'PROBLEM'}  ${what}${ok || !fix ? '' : `\n         ${fix}`}`); };
const { imap, smtp } = config.personal!;

say(canMake(), 'The API key is set', 'Put it in the file .env, after MAIL_API_TOKEN=');
if (canMake()) try {
  const list = await domains();
  say(true, 'The provider accepts the API key');
  const mine = list.find((d) => d.name === config.mailDomain);
  say(Boolean(mine), `Your account can use ${config.mailDomain}`, `It offers: ${list.map((d) => d.name).join(', ') || 'no domains'}. Set MAIL_DOMAIN to one of these, or add ${config.mailDomain} at the provider first.`);
  if (mine && !mine.isShared) for (const [name, passes] of Object.entries(mine.dnsSummary ?? {})) if (typeof passes === 'boolean') say(passes, `DNS record: ${name.replace('passes', '').toUpperCase()}`, 'Correct this record, then recheck and save on the provider’s Domains page.');
} catch (err) {
  const e = err as HostingError;
  say(false, 'The provider accepts the API key', e.kind === 'refused' ? `It answered "${e.code}". Copy the key again, with no spaces or quotes.` : 'It can’t be reached. Check this computer’s connection.');
}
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
