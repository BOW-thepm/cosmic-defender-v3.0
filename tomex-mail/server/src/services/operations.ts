/**
 * What the people running the servers can do about abuse and delivery trouble, from a server's shell and nowhere else.
 * There is no web page, no API route and no Tomex account that reaches any of this, and none of it can read mail.
 * Every change is written to the activity log, which can only be added to.
 */
import { invite, withdrawUnused } from './invitations.ts';
import { flowLimits, setting, type FlowLimits } from '../context.ts';
import type { Queryable, Row } from '../db/index.ts';
import { addressOf, localKey, usernameKey } from '../lib/address.ts';
import { COUNTED } from './outcomes.ts';
import { mailStatus } from './status.ts';
import { cleanPattern } from './trusted.ts';

export const record = (q: Queryable, by: string, action: string, target = '', detail = '') =>
  q.query('insert into audit_log (actor_name, action, target, detail) values ($1,$2,$3,$4)', [by, action, target, detail]);

const FIELDS = 'id, username, status, status_reason, status_changed_at, created_at, last_login_at, last_received_at, last_sent_at, sending_paused_until, sending_paused_reason';
export async function account(q: Queryable, name: string): Promise<Row> {
  const key = name.includes('@') ? localKey(name.toLowerCase()) : usernameKey(name);
  const [u] = key ? await q.query(`select ${FIELDS} from users where username_key = $1`, [key]) : [];
  if (!u) throw new Error(`There is no Tomex account called ${name}.`);
  return u;
}

export async function status(q: Queryable) {
  const one = async (sql: string): Promise<Record<string, number>> => (await q.query(sql))[0]!;
  const mail = await mailStatus(q);
  return {
    mail, registrationOpen: await setting<boolean>(q, 'registration_open'), operationsMailbox: await setting<string | null>(q, 'operations_mailbox'),
    accounts: await one(`select count(*)::int as total, (count(*) filter (where created_at > now() - interval '1 hour'))::int as last_hour, (count(*) filter (where created_at > now() - interval '1 day'))::int as last_day,
      (count(*) filter (where status = 'suspended'))::int as suspended, (count(*) filter (where sending_paused_until > now()))::int as paused from users`),
    outgoing: await one(`select (count(*) filter (where status in ('queued','deferred')))::int as waiting, (count(*) filter (where status = 'deferred'))::int as retrying,
      (count(*) filter (where created_at > now() - interval '1 day' and status in ('accepted','bounced')))::int as sent_day, (count(*) filter (where bounced_at > now() - interval '1 day'))::int as bounced_day,
      (count(*) filter (where complained_at > now() - interval '7 days'))::int as complaints_week from deliveries where route = 'external'`),
    incoming: { counts: await one(`select (count(*) filter (where status = 'queued'))::int as waiting, (count(*) filter (where status = 'failed'))::int as set_aside from inbound_queue`),
      day: Object.fromEntries((await q.query(`select outcome, sum(times)::int as n from inbound_log where last_at > now() - interval '1 day' group by outcome`)).map((r) => [r.outcome, r.n])) as Record<string, number> },
    files: await one(`select (count(*) filter (where scan_status in ('pending','failed') and created_at < now() - interval '10 minutes'))::int as stuck, (count(*) filter (where scan_status = 'damaged'))::int as damaged from attachments`),
    quarantined: (await one('select count(*)::int as n from quarantine')).n!,
    reports: (await one(`select count(*)::int as n from abuse_reports where status = 'open'`)).n!,
  };
}

/** Accounts worth a look: many reports, bounces or complaints in the last week. Nothing here acts by itself. */
export async function suspects(q: Queryable) {
  const sending = await q.query(
    `select u.username, u.created_at, u.status, u.sending_paused_until, count(*)::int as sent, (count(*) filter (where d.failure in ${COUNTED}))::int as bounced, (count(d.complained_at))::int as complained
     from deliveries d join users u on u.id = d.user_id where d.route = 'external' and d.system_mail is null and d.created_at > now() - interval '7 days'
     group by u.id having count(*) filter (where d.failure in ${COUNTED}) >= 5 or count(d.complained_at) >= 1 order by 7 desc, 6 desc limit 30`);
  const reported = (await q.query(`select sender, count(distinct reporter_id)::int as people, count(*)::int as reports, max(created_at) as last from abuse_reports where status = 'open' group by sender order by 2 desc, 4 desc limit 30`));
  return { sending, reported };
}

export async function suspend(q: Queryable, by: string, name: string, reason: string) {
  const u = await account(q, name);
  if (u.status === 'suspended') throw new Error(`${addressOf(u.username)} is already suspended.`);
  // Mail is kept and still arrives. Sessions and links end now, and nothing more goes out.
  await q.query(`update users set status = 'suspended', status_reason = $2, status_changed_at = now() where id = $1`, [u.id, reason]);
  await q.query('delete from sessions where user_id = $1', [u.id]);
  await q.query('delete from tokens where user_id = $1', [u.id]);
  await q.query(`update messages set folder = 'drafts', send_at = null, scan_notice_at = null where user_id = $1 and folder = 'outbox'`, [u.id]);
  await q.query(`update deliveries set status = 'held', detail = 'Not sent. The account was suspended.', updated_at = now() where user_id = $1 and system_mail is null and status in ('queued','deferred')`, [u.id]);
  await record(q, by, 'Suspended an account', addressOf(u.username), reason);
}
export async function restore(q: Queryable, by: string, name: string, reason: string) {
  const u = await account(q, name);
  if (u.status !== 'suspended') throw new Error(`${addressOf(u.username)} isn't suspended.`);
  await q.query(`update users set status = 'active', status_reason = null, status_changed_at = now() where id = $1`, [u.id]);
  // The 30 days to look through Trash and Junk start again, because nobody could while it was suspended.
  await q.query(`update messages set trashed_at = now() where user_id = $1 and folder in ('trash','spam')`, [u.id]);
  await record(q, by, 'Restored an account', addressOf(u.username), reason);
}
export async function pauseSending(q: Queryable, by: string, name: string, hours: number, reason: string) {
  const u = await account(q, name);
  await q.query('update users set sending_paused_until = now() + make_interval(hours => $2), sending_paused_reason = $3 where id = $1', [u.id, hours, 'Tomex is looking into reports about it']);
  await record(q, by, 'Paused outside sending', addressOf(u.username), `${hours} hours. ${reason}`);
}
export async function resumeSending(q: Queryable, by: string, name: string, reason: string) {
  const u = await account(q, name);
  await q.query('update users set sending_paused_until = now(), sending_paused_reason = null where id = $1', [u.id]);
  await record(q, by, 'Resumed outside sending', addressOf(u.username), reason);
}

/** The emergency stop. Existing accounts notice nothing. */
export async function setRegistration(q: Queryable, by: string, open: boolean, reason: string) {
  await q.query(`update settings set value = $1::jsonb where key = 'registration_open'`, [String(open)]);
  await record(q, by, open ? 'Reopened registration' : 'Closed registration', '', reason);
}
export async function newInvitation(q: Queryable, by: string, reason: string) {
  const link = await invite(q);
  await record(q, by, 'Made an invitation', '', reason);
  return link;
}
export async function withdrawInvitations(q: Queryable, by: string, reason: string) {
  const n = await withdrawUnused(q);
  await record(q, by, 'Withdrew unused invitations', String(n), reason);
  return n;
}
export async function setOperationsMailbox(q: Queryable, by: string, name: string) {
  const u = await account(q, name);
  await q.query(`update settings set value = $1::jsonb where key = 'operations_mailbox'`, [JSON.stringify(u.username)]);
  await record(q, by, 'Chose the operations mailbox', addressOf(u.username));
}

export const reports = (q: Queryable) => q.query(`select id, sender, subject, reason, note, excerpt, created_at from abuse_reports where status = 'open' order by created_at limit 50`);
export async function resolveReport(q: Queryable, by: string, id: string, outcome: 'actioned' | 'dismissed', note: string) {
  const [r] = await q.query(`update abuse_reports set status = $2, resolution = $3, resolved_at = now() where id = $1 and status = 'open' returning sender`, [id, outcome, note]);
  if (!r) throw new Error('There is no open report with that id.');
  await record(q, by, outcome === 'actioned' ? 'Acted on a report' : 'Dismissed a report', r.sender, note);
}

/** Where mail to or from one address got to. Times, servers' answers and outcomes only, never a subject or text. */
export async function trace(q: Queryable, address: string) {
  const a = address.toLowerCase(), key = localKey(a);
  const [own] = key ? await q.query('select id from users where username_key = $1', [key]) : [];
  return {
    outgoing: await q.query(`select d.created_at, u.username, d.recipient, d.status, d.attempts, d.next_attempt_at, d.failure, coalesce(nullif(d.fault, ''), d.detail) as detail, d.bounced_at, d.complained_at from deliveries d left join users u on u.id = d.user_id
      where d.route = 'external' and (lower(d.recipient) = $1 or d.user_id = $2::uuid) order by d.created_at desc limit 30`, [a, own?.id ?? null]),
    incoming: await q.query(`select last_at, sender, recipient, outcome, times, detail from inbound_log where lower(sender) = $1 or lower(recipient) = $1 or mailbox_id = $2::uuid order by id desc limit 30`, [a, own?.id ?? null]),
  };
}

/** Tries everything that is waiting again now: mail set aside after days of failures, and deliveries between retries. */
export async function retryQueues(q: Queryable, by: string) {
  const incoming = await q.query(`update inbound_queue set status = 'queued', attempts = 0, unfinished = 0, next_attempt_at = now() where status = 'failed' returning id`);
  // Including mail Tomex gave up on because its own sending service failed. Nobody else's fault, so nobody should have to ask again.
  const outgoing = await q.query(`update deliveries set status = 'queued', next_attempt_at = now(), queued_at = case when status = 'held' then now() else queued_at end
    where status = 'deferred' or (status = 'held' and failure = 'service' and message_id is not null and updated_at > now() - interval '30 days') returning id`);
  await record(q, by, 'Retried the queues', '', `${incoming.length} incoming, ${outgoing.length} outgoing`);
  return { incoming: incoming.length, outgoing: outgoing.length };
}

export async function setLimit(q: Queryable, by: string, name: string, value: number, reason: string) {
  const limits = await flowLimits(q);
  if (!(name in limits)) throw new Error(`Choose one of: ${Object.keys(limits).join(', ')}.`);
  if (!Number.isInteger(value) || value < 1 || value > 1_000_000) throw new Error('Give a whole number from 1 to 1000000.');
  await q.query(`update settings set value = $1::jsonb where key = 'flow_limits'`, [JSON.stringify({ ...limits, [name]: value })]);
  await record(q, by, `Changed the limit "${name}"`, '', `${limits[name as keyof FlowLimits]} to ${value}. ${reason}`);
}
export const alerts = (q: Queryable) => q.query(`select key, level, title, detail, advice, first_at, resolved_at from alerts where resolved_at is null or resolved_at > now() - interval '7 days' order by resolved_at is not null, level = 'warning', first_at desc`);

export const trusted = (q: Queryable) => q.query('select pattern, note, added_by, created_at from trusted_senders order by pattern');
export async function trust(q: Queryable, by: string, pattern: string, note: string) {
  const p = cleanPattern(pattern);
  await q.query('insert into trusted_senders (pattern, note, added_by) values ($1,$2,$3) on conflict (pattern) do nothing', [p, note, by]);
  await record(q, by, 'Added a known sender', p, note);
}
export async function distrust(q: Queryable, by: string, pattern: string, note: string) {
  if (!(await q.query('delete from trusted_senders where pattern = $1 returning id', [pattern.toLowerCase()])).length) throw new Error(`${pattern} isn't on the list.`);
  await record(q, by, 'Removed a known sender', pattern, note);
}
export const log = (q: Queryable) => q.query('select created_at, actor_name, action, target, detail from audit_log order by id desc limit 50');
