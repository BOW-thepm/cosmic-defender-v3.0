/**
 * Looks at the whole service once a minute and says what needs a person, why, and what to do about it. Both mail host
 * processes do this, so either one notices the other has stopped. If both stop, or the database does, only something
 * outside can tell: point an uptime monitor at /api/health/mail.
 */
import { config } from '../config.ts';
import { flowLimits, setting } from '../context.ts';
import type { Database, Queryable } from '../db/index.ts';
import { addressOf } from '../lib/address.ts';
import { fault, log } from '../lib/log.ts';
import { counted } from '../lib/ratelimit.ts';
import { findMailbox, notifyInside } from './delivery.ts';
import { mailStatus } from './status.ts';

export interface Problem { key: string; level: 'warning' | 'urgent'; title: string; detail: string; advice: string }
const many = (n: number, one: string, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;
const PARTS: Record<string, [string, string]> = {
  storage: ['File storage keeps failing', 'Check the storage provider’s status page, the keys, and that both buckets exist.'],
  database: ['The database keeps failing', 'Check that it is running, has free disk space and has connections left.'],
  spam_filter: ['The spam filter isn’t answering', 'Tomex is using its own rules meanwhile. Check that the filter is running and that SPAM_FILTER_URL is right.'],
  spool: ['The disk for arriving mail keeps failing', 'Check free space on the mail host and that the folder in SPOOL_DIR can be written to.'],
  inbound: ['Receiving mail keeps failing', 'Look for "inbound_failed" in the mail host’s log. Senders keep their copies and try again meanwhile.'],
  worker: ['Background work keeps failing', 'Look for "worker_failed" in the mail host’s log.'],
  alerts: ['Alerts can’t be delivered', 'Check ALERT_WEBHOOK_URL.'],
};

export async function problems(q: Queryable): Promise<Problem[]> {
  const found: Problem[] = [];
  const add = (key: string, level: Problem['level'], title: string, detail: string, advice: string) => found.push({ key, level, title, detail, advice });
  const one = async (sql: string, params: unknown[] = []) => (await q.query(sql, params))[0]!;
  const s = await mailStatus(q), flow = await flowLimits(q);

  if (s.worker === 'down') add('worker_down', 'urgent', 'The mail worker has stopped', 'Nothing is being sent, sorted or checked for viruses. What people send is kept and goes out once it is back.', 'On the mail host, run "docker compose ps" and "docker compose logs worker", then start it again.');
  if (s.smtp === 'down') add('smtp_down', 'urgent', 'The incoming mail server has stopped', 'Other providers can’t deliver to Tomex. Most keep trying for a few days.', 'On the mail host, run "docker compose ps" and "docker compose logs smtp", then start it again.');
  if (s.worker === 'up' && s.scanner === 'down') add('scanner_down', 'urgent', 'The virus scanner isn’t answering', 'Every new attachment stays locked, and messages with files wait to be sent.', 'On the mail host, check the clamav container. It needs about 4 GB of memory and several minutes to start.');
  for (const [part, n] of Object.entries(s.faults)) if (n >= 5 && PARTS[part]) add(`failing_${part}`, part === 'spam_filter' ? 'warning' : 'urgent', PARTS[part]![0], `It failed ${many(n, 'time')} in ten minutes.`, PARTS[part]![1]);
  const website = await counted(q, 'faults:api');
  if (website >= 10) add('website_errors', 'urgent', 'The website is failing for some people', `${many(website, 'request')} ended in an error in the last ten minutes.`, 'Look for "api_failed" in the web app’s log.');

  const relay = await one(`select count(*)::int as n, min(updated_at) as since, mode() within group (order by fault) as fault from deliveries where failure = 'service' and status = 'deferred' and service_failures >= 2`);
  if (relay.n) add('relay_failing', 'urgent', 'Mail to other providers isn’t getting out', `${many(relay.n, 'message')} waiting because the sending service failed or refused Tomex. The usual answer: ${relay.fault || 'none'}`, 'Check the sending provider’s status page, the address and password in OUTBOUND_SMTP_URL, and whether the account or domain was suspended. Tomex keeps trying for 5 days, and nobody’s account is marked for this.');
  const late = await one(`select count(*)::int as n from deliveries d join users u on u.id = d.user_id where d.route = 'external' and d.status in ('queued','deferred') and d.next_attempt_at < now() - interval '20 minutes'
    and u.status in ('active','closing') and (u.sending_paused_until is null or u.sending_paused_until < now())`);
  const [{ n: hour } = { n: 0 }] = await q.query(`select count(*)::int as n from deliveries where sent_at > now() - interval '1 hour' and system_mail is null`);
  if (hour >= flow.outside) add('outside_limit', 'urgent', 'Tomex reached its hourly limit for outside mail', `${many(hour, 'message')} left in the last hour. More are waiting and go out as room comes free.`, 'Run "npm run ops -- suspects" to see whether an account is sending spam. If this is ordinary growth, raise it with "npm run ops -- limit outside <number>", and stay within what the sending provider allows.');
  else if (hour >= flow.outside * 0.8) add('outside_limit_near', 'warning', 'Outside mail is close to its hourly limit', `${hour} of ${flow.outside} used in the last hour.`, 'Run "npm run ops -- suspects". If this is ordinary growth, raise it with "npm run ops -- limit outside <number>".');
  if (s.outbound && late.n && hour < flow.outside && s.worker === 'up') add('outgoing_late', 'warning', 'Outgoing mail is running late', `${many(late.n, 'delivery', 'deliveries')} should have been tried over 20 minutes ago.`, 'The worker may be overloaded. Look at its log and at the mail host’s processor and memory.');

  const incoming = await one(`select (count(*) filter (where status = 'queued' and created_at < now() - interval '20 minutes'))::int as late, (count(*) filter (where status = 'failed'))::int as aside from inbound_queue`);
  if (incoming.late) add('incoming_late', 'warning', 'Received mail is waiting to be filed', `${many(incoming.late, 'message')} accepted over 20 minutes ago ${incoming.late === 1 ? 'isn’t' : 'aren’t'} in a mailbox yet.`, 'Look for "inbound_failed" in the worker’s log.');
  if (incoming.aside) add('incoming_set_aside', 'urgent', 'Received mail could not be filed', `Tomex accepted ${many(incoming.aside, 'message')} and gave up trying to file ${incoming.aside === 1 ? 'it' : 'them'}. Nothing was deleted, but nobody has been told.`, 'Look for "inbound_failed" in the worker’s log, fix the cause, then run "npm run ops -- retry".');
  const flood = await one(`select count(distinct mailbox_id)::int as n from inbound_log where outcome = 'deferred' and detail like 'More mail than%' and last_at > now() - interval '1 hour'`);
  if (flood.n) add('mailbox_flood', 'warning', 'Someone is flooding a mailbox', `${many(flood.n, 'mailbox', 'mailboxes')} got more mail in an hour than Tomex takes. Senders are asked to try later, so ordinary mail is late there too.`, 'Run "npm run ops -- trace <address>" to see who is sending. A network that keeps on can be blocked in the mail host’s firewall.');

  const files = await one(`select (count(*) filter (where scan_status in ('pending','failed') and created_at < now() - interval '30 minutes'))::int as stuck, (count(*) filter (where scan_status = 'damaged'))::int as damaged from attachments`);
  if (files.stuck && s.scanner !== 'down') add('files_late', 'warning', 'Files are waiting for the virus check', `${many(files.stuck, 'file')} waited over 30 minutes and ${files.stuck === 1 ? 'is' : 'are'} still locked.`, 'Look for "scanner_failed" in the worker’s log.');
  const damaged = files.damaged + (await one('select count(*)::int as n from originals where damaged_at is not null')).n;
  if (damaged) add('files_damaged', 'urgent', 'Stored files were changed or damaged', `${many(damaged, 'stored file')} no longer ${damaged === 1 ? 'matches' : 'match'} what was checked and ${damaged === 1 ? 'is' : 'are'} locked.`, 'Check who holds the storage keys, then restore the files from a backup. Tomex unlocks them once they match.');

  if (s.smtp === 'up') {
    const days = s.tlsExpires === null ? null : (s.tlsExpires - Date.now() / 1000) / 86_400;
    if (days === null) { if (config.production) add('certificate_missing', 'warning', 'Incoming mail isn’t encrypted', 'The mail server has no certificate, so other providers send to it in the clear.', 'Set INBOUND_TLS_CERT_FILE and INBOUND_TLS_KEY_FILE.'); }
    else if (days < 14) add('certificate', days < 3 ? 'urgent' : 'warning', days < 0 ? 'The mail certificate has expired' : 'The mail certificate is about to expire', `It ${days < 0 ? 'ended' : 'ends'} on ${new Date(s.tlsExpires! * 1000).toISOString().slice(0, 10)}. Some providers refuse to deliver without a valid one.`, 'Renew it. Tomex loads the new files within a minute, without a restart.');
  }
  const paused = await one('select count(*)::int as n from users where sending_paused_until > now()');
  if (paused.n >= 5) add('many_paused', 'warning', 'Several accounts are paused from outside sending', `${paused.n} accounts, because of bounces or complaints.`, 'Run "npm run ops -- suspects". Many at once usually means a wave of spam accounts.');
  const reports = await one(`select count(*)::int as n from abuse_reports where status = 'open' and created_at < now() - interval '2 days'`);
  if (reports.n) add('reports_waiting', 'warning', 'Abuse reports are waiting', `${many(reports.n, 'report')} ${reports.n === 1 ? 'has' : 'have'} been open for more than two days.`, 'Run "npm run ops -- reports".');
  if (!(await setting<string | null>(q, 'operations_mailbox'))) add('no_operations_mailbox', 'warning', 'Nobody receives postmaster@ and abuse@', 'Mail to those addresses is refused, and alerts have no mailbox to go to.', 'Run "npm run ops -- operations-mailbox <address>".');
  return found;
}

const REMIND_HOURS = 24;
/** Records what is wrong now, tells the operators about what is new or still wrong a day later, and says when it is over. */
export async function watch(db: Database) {
  const news = await db.tx(async (q) => {
    const [mine] = await q.query('select pg_try_advisory_xact_lock(7236402) as ok');
    if (!mine!.ok) return null; // the other process is doing it
    const now = await problems(q);
    for (const p of now) {
      await q.query(
        `insert into alerts (key, level, title, detail, advice) values ($1,$2,$3,$4,$5) on conflict (key) do update set level = excluded.level, title = excluded.title, detail = excluded.detail, advice = excluded.advice, last_at = now(), resolved_at = null,
           first_at = case when alerts.resolved_at is null then alerts.first_at else now() end,
           -- Something that comes and goes is told once an hour at most.
           told_at = case when (alerts.resolved_at is null and alerts.level = excluded.level) or alerts.told_at > now() - interval '1 hour' then alerts.told_at end`, [p.key, p.level, p.title, p.detail, p.advice]);
    }
    const over = await q.query(`update alerts set resolved_at = now() where resolved_at is null and not key = any($1::text[]) returning key, level, title, detail, advice, first_at, told_at`, [now.map((p) => p.key)]);
    const due = await q.query(`update alerts set told_at = now() where resolved_at is null and (told_at is null or told_at < now() - interval '${REMIND_HOURS} hours') returning key, level, title, detail, advice, first_at`);
    const ended = over.filter((a) => a.told_at);
    for (const a of due) log(a.level === 'urgent' ? 'error' : 'warn', 'alert', { alert: a.key, title: a.title, detail: a.detail, advice: a.advice });
    for (const a of ended) log('info', 'alert_over', { alert: a.key, title: a.title });
    const box = due.length || ended.length ? await findMailbox(q, addressOf('postmaster')) : null;
    if (box) {
      for (const a of due) await notifyInside(q, box.id, 'operations', `${a.level === 'urgent' ? 'Urgent' : 'Warning'}: ${a.title}`, [a.detail, `What to do: ${a.advice}`]);
      for (const a of ended) await notifyInside(q, box.id, 'operations', `Over: ${a.title}`, [`This started at ${a.first_at.toUTCString()} and has ended.`]);
    }
    return { due: due as unknown as Problem[], ended: ended as unknown as Problem[] };
  });
  if (news) await tell([...news.due.map((a) => ({ state: 'open', ...pick(a) })), ...news.ended.map((a) => ({ state: 'over', ...pick(a) }))]);
}
const pick = ({ key, level, title, detail, advice }: Problem) => ({ key, level, title, detail, advice });

/** Posts to ALERT_WEBHOOK_URL. "text" is what Slack and most chat tools show. The rest is for a program. Holds no address and no mail. */
async function tell(alerts: ({ state: string } & Problem)[]) {
  if (!config.alertWebhook || !alerts.length) return;
  const text = alerts.map((a) => a.state === 'over' ? `Tomex: over. ${a.title}` : `Tomex ${a.level}: ${a.title}. ${a.detail} What to do: ${a.advice}`).join('\n');
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(config.alertWebhook, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text, alerts }), signal: AbortSignal.timeout(10_000), redirect: 'error' });
      await res.body?.cancel();
      if (res.ok) return;
      throw new Error(`The alert webhook answered ${res.status}`);
    } catch (err) {
      // The address itself can be a secret, and some errors carry it.
      if (attempt === 3) return fault('alerts', new Error((err as Error).message.replaceAll(config.alertWebhook, '(webhook)')));
      await new Promise((r) => setTimeout(r, attempt * 1000));
    }
  }
}

let unreachable = 0;
/** The database holds the alerts, so when it is the database that is gone, the webhook is told directly, then once an hour. */
export async function watchOrShout(db: Database) {
  try { await watch(db); unreachable = 0; } catch (err) {
    fault('database', err);
    if (++unreachable % 60 === 3) await tell([{ state: 'open', key: 'database_down', level: 'urgent', title: 'Tomex can’t use its database', detail: 'Nothing works until it is back. Mail from other providers is asked to try again later.', advice: 'Check that the database is running and can be reached from the mail host.' }]);
  }
}
