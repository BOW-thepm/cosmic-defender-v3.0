/**
 * What the mail plan lets every mailbox send, all together, in a day. The provider refuses mail beyond it, and people there look
 * into accounts that keep trying, so Tomex stops first.
 *
 * The provider doesn't say when its day begins, or whether a message to three people counts once or three times. So this counts
 * people, over any 24 hours. That can never pass the plan's limit, whichever way the provider counts.
 */
import { config } from '../config.ts';
import type { Queryable } from '../db/index.ts';
import { AppError } from '../lib/errors.ts';

const DAY = 86_400_000;
const most = () => config.personal!.dailySend;
/** One at a time, across every process, or two messages could take the same last place. */
const inTurn = (q: Queryable) => q.query('select pg_advisory_xact_lock(778101)');

/** null when there is room. Otherwise when there will be. */
async function fullUntil(q: Queryable, people: number): Promise<{ left: number; until: Date } | null> {
  const rows = await q.query(`select at, recipients from provider_sends where at > now() - interval '1 day' order by at`);
  const used = rows.reduce((n, r) => n + r.recipients, 0);
  if (used + people <= most()) return null;
  let over = used + people - most(), until = new Date(Date.now() + DAY);
  for (const r of rows) { over -= r.recipients; if (over <= 0) { until = new Date(r.at.getTime() + DAY); break; } }
  return { left: Math.max(0, most() - used), until };
}

/** Asked when someone presses Send, so that they hear about it then and not later. Counts what is already waiting to go as well. */
export async function assertAllowance(q: Queryable, people: number) {
  const plan = `The mail plan allows ${most()} recipients a day, for all mailboxes on this Tomex together`;
  if (people > most()) throw new AppError(429, 'daily_limit', `${plan}, so this can’t go to ${people} people. Your draft is saved.`);
  await inTurn(q);
  const waiting = (await q.query(`select coalesce(sum(jsonb_array_length(recipients_to) + jsonb_array_length(recipients_cc) + jsonb_array_length(recipients_bcc)), 0)::int as n from messages where folder = 'outbox' and send_started_at is null`))[0]!.n;
  const full = await fullUntil(q, waiting + people);
  if (!full) return;
  const hours = Math.max(1, Math.ceil((full.until.getTime() - Date.now()) / 3_600_000)), left = Math.max(0, full.left - waiting);
  throw new AppError(429, 'daily_limit', `${plan}. ${left ? `Only ${left} ${left === 1 ? 'is' : 'are'} left` : 'They are used up'} for now. Try again in about ${hours === 1 ? 'an hour' : `${hours} hours`}. Your draft is saved.`);
}

/** Takes places just before a message is handed over. Every try uses them up again, because the provider counts tries. */
export const takeRoom = (q: { tx: <T>(work: (q: Queryable) => Promise<T>) => Promise<T> }, people: number) => q.tx(async (q): Promise<{ id: string } | { until: Date }> => {
  await inTurn(q);
  await q.query(`delete from provider_sends where at < now() - interval '7 days'`);
  const full = await fullUntil(q, people);
  if (full) return { until: full.until };
  return { id: (await q.query('insert into provider_sends (recipients) values ($1) returning id', [people]))[0]!.id };
});
/** Only for a message that never got as far as the provider. */
export const giveBack = (q: Queryable, id: string) => q.query('delete from provider_sends where id = $1', [id]);
