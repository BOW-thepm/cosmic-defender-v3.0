import type { Queryable } from '../db/index.ts';
import { AppError } from './errors.ts';

/** Fixed-window counter in the database, so limits hold across every API process. */
export async function limit(q: Queryable, key: string, max: number, windowSeconds: number, message?: string) {
  const [row] = await q.query(
    `insert into rate_limits (key, count, resets_at) values ($1, 1, now() + make_interval(secs => $2))
     on conflict (key) do update set
       count = case when rate_limits.resets_at < now() then 1 else rate_limits.count + 1 end,
       resets_at = case when rate_limits.resets_at < now() then excluded.resets_at else rate_limits.resets_at end
     returning count, resets_at`,
    [key, windowSeconds],
  );
  if (row!.count > max) {
    const minutes = Math.max(1, Math.ceil((row!.resets_at.getTime() - Date.now()) / 60_000));
    const wait = minutes > 90 ? `${Math.ceil(minutes / 60)} hours` : minutes === 1 ? '1 minute' : `${minutes} minutes`;
    throw new AppError(429, 'rate_limited', `${message ?? 'Too many attempts.'} Try again in ${wait}.`);
  }
}
export const clearLimit = (q: Queryable, key: string) => q.query('delete from rate_limits where key = $1', [key]);
