/** "npm run ops": the tools for running the service. See services/operations.ts for what they can and can't do. */
import { parseArgs } from 'node:util';
import { openDatabase, type Queryable } from './db/index.ts';
import { checkDns, expectedRecords } from './services/infrastructure.ts';
import { flowLimits } from './context.ts';
import * as ops from './services/operations.ts';

const USAGE = `Looking
  npm run ops -- status                          the whole service at a glance
  npm run ops -- alerts                          what needs attention now, and what to do about it
  npm run ops -- limits                          how much may be sent and received in an hour
  npm run ops -- dns                             compares the domain's public records with what Tomex needs
  npm run ops -- suspects                        accounts with bounces, complaints or reports this week
  npm run ops -- reports                         open abuse reports
  npm run ops -- account <address>
  npm run ops -- trace <address>                 where mail to or from an address got to, without its contents
  npm run ops -- trusted
  npm run ops -- invitations                     links made, without the links themselves
  npm run ops -- log                             what operators have done

Changing. Each needs --by "Your Name" --reason "Why", and is written to the log
  npm run ops -- invite                          prints a link that makes one account, within 7 days
  npm run ops -- withdraw-invitations            stops every link that hasn't been used
  npm run ops -- registration <close|open>       the emergency stop for new accounts, invited or not
  npm run ops -- suspend <address>               ends sessions, stops outgoing mail, keeps everything
  npm run ops -- restore <address>
  npm run ops -- pause-sending <address> [--hours 24]
  npm run ops -- resume-sending <address>
  npm run ops -- report <id> <actioned|dismissed>
  npm run ops -- retry                           tries waiting and set-aside mail again now
  npm run ops -- limit <name> <number>           changes one of the limits
  npm run ops -- trust <domain|address>          a sender whose proven mail skips spam scoring
  npm run ops -- distrust <domain|address>
  npm run ops -- operations-mailbox <address>    receives postmaster@, abuse@, hostmaster@ and dmarc@`;

const { positionals: [command = '', a = '', b = ''], values } = parseArgs({ allowPositionals: true, options: { by: { type: 'string' }, reason: { type: 'string' }, hours: { type: 'string' } } });
const fail = (message: string): never => { throw new Error(message); };
const by = () => values.by?.trim() || fail('Say who you are with --by "Your Name".');
const reason = () => values.reason?.trim() || fail('Say why with --reason "…".');
const on = () => a || fail('Name the address.');
const when = (d: Date | null) => (d ? `${d.toISOString().slice(0, 16).replace('T', ' ')} UTC` : 'never');
/** Text from outside could carry terminal control codes. */
const clean = (s: unknown) => String(s ?? '').replace(/[\p{Cc}\p{Cf}]/gu, ' ');
const table = (rows: Record<string, unknown>[], none: string) => { if (!rows.length) return console.log(none); for (const r of rows) console.log(Object.values(r).filter((v) => v !== null && v !== '').map((v) => clean(v instanceof Date ? when(v) : v)).join(' | ')); };

const LIMITS: Record<string, string> = {
  outside: 'messages to other providers, from everyone together', connections: 'connections from one network', messages: 'messages from one network',
  mailbox_network: 'messages from one network to one mailbox', mailbox: 'messages to one mailbox from everywhere', mailbox_mb: 'megabytes to one mailbox',
};
const look: Record<string, (q: Queryable) => Promise<unknown>> = {
  async status(q) {
    const s = await ops.status(q);
    console.log(`Mail host        worker ${s.mail.worker}, incoming server ${s.mail.smtp}
Virus scanner    ${s.mail.scanner}
Outside sending  ${s.mail.outbound ? 'relay configured' : 'no relay: outside mail is held'}
Registration     ${s.registrationOpen ? 'by invitation' : 'CLOSED'}. ${s.accounts.last_hour} new in the last hour, ${s.accounts.last_day} in the last day
Accounts         ${s.accounts.total}. ${s.accounts.suspended} suspended, ${s.accounts.paused} paused from outside sending
Outgoing         ${s.outgoing.waiting} waiting (${s.outgoing.retrying} between retries). Last day: ${s.outgoing.sent_day} sent, ${s.outgoing.bounced_day} bounced. Complaints this week: ${s.outgoing.complaints_week}
Incoming         ${s.incoming.counts.waiting} waiting, ${s.incoming.counts.set_aside} set aside. Last day: ${Object.entries(s.incoming.day).map(([k, n]) => `${n} ${k}`).join(', ') || 'nothing'}
Files            ${s.files.stuck} waiting over 10 minutes for the virus check, ${s.files.damaged} damaged, ${s.quarantined} in quarantine
Abuse reports    ${s.reports} open
Postmaster       ${s.operationsMailbox ? `mail goes to ${s.operationsMailbox}` : 'NOT SET. Mail to postmaster@ and abuse@ is refused until you run "operations-mailbox"'}`);
  },
  async alerts(q) {
    const list = await ops.alerts(q);
    if (!list.some((a) => !a.resolved_at)) console.log('Nothing needs attention.');
    for (const a of list) console.log(a.resolved_at ? `over      ${a.title} (${when(a.first_at)} to ${when(a.resolved_at)})` : `${String(a.level).toUpperCase().padEnd(10)}${a.title}, since ${when(a.first_at)}\n          ${clean(a.detail)}\n          What to do: ${a.advice}`);
  },
  async limits(q) { for (const [k, v] of Object.entries(await flowLimits(q))) console.log(`${k.padEnd(18)}${String(v).padEnd(9)}${LIMITS[k] ?? ''}`); },
  async dns(q) {
    const mail = (await ops.status(q)).mail, found = await checkDns(mail);
    for (const r of expectedRecords(mail)) console.log(`${found[r.id]!.status.toUpperCase().padEnd(10)}${r.type} ${r.host}\n          needs ${r.value}\n          has   ${clean(found[r.id]!.found.join(', ')) || 'nothing'}`);
  },
  async suspects(q) {
    const s = await ops.suspects(q);
    table(s.sending.map((r) => ({ who: r.username, since: `since ${when(r.created_at)}`, state: r.status, sent: `${r.sent} sent`, bounced: `${r.bounced} bounced`, complained: `${r.complained} complaints` })), 'No account stands out by its bounces or complaints.');
    table(s.reported.map((r) => ({ who: r.sender, people: `reported by ${r.people} people`, last: r.last })), 'No open reports.');
  },
  reports: async (q) => table((await ops.reports(q)).map(({ id, created_at, sender, reason: why, subject, note, excerpt }) => ({ id, created_at, sender, why, subject, note, excerpt })), 'No open reports.'),
  account: async (q) => { const { id: _, ...u } = await ops.account(q, on()); for (const [k, v] of Object.entries(u)) console.log(`${k.padEnd(24)}${clean(v instanceof Date ? when(v) : v ?? '-')}`); },
  async trace(q) { const t = await ops.trace(q, on()); console.log('Outgoing'); table(t.outgoing, '  nothing'); console.log('Incoming'); table(t.incoming, '  nothing'); },
  trusted: async (q) => table(await ops.trusted(q), 'No known senders.'),
  invitations: async (q) => table((await q.query('select created_at, expires_at, used_at from invitations order by created_at desc limit 50')).map((r) => ({ made: `made ${when(r.created_at)}`, state: r.used_at ? `used ${when(r.used_at)}` : r.expires_at < new Date() ? 'expired' : `unused, until ${when(r.expires_at)}` })), 'No invitations.'),
  log: async (q) => table(await ops.log(q), 'Nothing yet.'),
};
const change: Record<string, (q: Queryable) => Promise<unknown>> = {
  registration: (q) => ops.setRegistration(q, by(), a === 'open' || (a !== 'close' && fail('Say open or close.')), reason()),
  invite: async (q) => console.log(await ops.newInvitation(q, by(), reason())),
  'withdraw-invitations': async (q) => console.log(`${await ops.withdrawInvitations(q, by(), reason())} withdrawn.`),
  suspend: (q) => ops.suspend(q, by(), on(), reason()),
  restore: (q) => ops.restore(q, by(), on(), reason()),
  'pause-sending': (q) => { const hours = Number(values.hours ?? 24); return hours >= 1 && hours <= 720 ? ops.pauseSending(q, by(), on(), Math.round(hours), reason()) : fail('Choose between 1 and 720 hours.'); },
  'resume-sending': (q) => ops.resumeSending(q, by(), on(), reason()),
  report: (q) => ops.resolveReport(q, by(), a, b === 'actioned' || b === 'dismissed' ? b : fail('Say actioned or dismissed.'), reason()),
  limit: (q) => ops.setLimit(q, by(), a, Number(b), reason()),
  retry: async (q) => { const n = await ops.retryQueues(q, by()); console.log(`${n.incoming} incoming and ${n.outgoing} outgoing will be tried again now.`); },
  trust: (q) => ops.trust(q, by(), on(), reason()),
  distrust: (q) => ops.distrust(q, by(), on(), reason()),
  'operations-mailbox': (q) => ops.setOperationsMailbox(q, by(), on()),
};

if (!look[command] && !change[command]) { console.error(USAGE); process.exit(1); }
const db = await openDatabase();
try {
  if (look[command]) await look[command](db); else { await db.tx(change[command]!); console.log('Done, and written to the log.'); }
} catch (err) { console.error((err as Error).message); process.exitCode = 1; }
await db.close();
