import type { Queryable } from '../db/index.ts';
import { AppError } from './errors.ts';

/** Fixed-window counter in the database, so limits hold across every process. */
async function hit(q: Queryable, key: string, windowSeconds: number, amount = 1): Promise<{ count: number; resets_at: Date }> {
  const [row] = await q.query(
    `insert into rate_limits (key, count, resets_at) values ($1, $3::int, now() + make_interval(secs => $2))
     on conflict (key) do update set
       count = case when rate_limits.resets_at < now() then $3::int else least(rate_limits.count::bigint + $3::int, 2000000000)::int end,
       resets_at = case when rate_limits.resets_at < now() then excluded.resets_at else rate_limits.resets_at end
     returning count, resets_at`,
    [key, windowSeconds, amount],
  );
  return row as any;
}
/** Counts one more and says whether that is still allowed. Throws only when the database can't be reached. */
export const within = async (q: Queryable, key: string, max: number, windowSeconds: number, amount = 1) => (await hit(q, key, windowSeconds, amount)).count <= max;
/** What has been counted so far, without adding to it. */
export async function counted(q: Queryable, key: string): Promise<number> {
  const [row] = await q.query('select count from rate_limits where key = $1 and resets_at > now()', [key]);
  return row?.count ?? 0;
}

const waitFor = (until: Date) => {
  const minutes = Math.max(1, Math.ceil((until.getTime() - Date.now()) / 60_000));
  return minutes > 90 ? `${Math.ceil(minutes / 60)} hours` : minutes === 1 ? '1 minute' : `${minutes} minutes`;
};
export async function limit(q: Queryable, key: string, max: number, windowSeconds: number, message?: string) {
  const row = await hit(q, key, windowSeconds);
  if (row.count > max) throw new AppError(429, 'rate_limited', `${message ?? 'Too many attempts.'} Try again in ${waitFor(row.resets_at)}.`);
}
export const clearLimit = (q: Queryable, key: string) => q.query('delete from rate_limits where key = $1', [key]);
