/** Outside spam filters. Tomex asks one for a score when SPAM_FILTER_URL is set, and carries on with its own rules when it doesn't answer. */
import { config } from '../config.ts';
import { fault } from '../lib/log.ts';
import type { Signal } from './spam.ts';

export interface Arrival { raw: Buffer; ip?: string; helo?: string; from: string; to: string[] }
/** One implementation today. Another filter needs only this function, and points on Tomex's scale, where the "spam_threshold" setting (5) means Junk. */
export type Scorer = (mail: Arrival) => Promise<Signal>;

const header = (s: string) => encodeURI(s).slice(0, 300);
/** Rspamd's controller-free scan API: https://rspamd.com/doc/developers/protocol.html */
export const rspamd = (url: string, password?: string): Scorer => async (mail) => {
  const headers = new Headers({ 'content-type': 'message/rfc822', from: header(mail.from) });
  if (mail.ip) headers.set('ip', header(mail.ip));
  if (mail.helo) headers.set('helo', header(mail.helo));
  if (password) headers.set('password', password);
  for (const to of mail.to.slice(0, 100)) headers.append('rcpt', header(to));
  const res = await fetch(`${url}/checkv2`, { method: 'POST', headers, body: new Uint8Array(mail.raw), signal: AbortSignal.timeout(10_000), redirect: 'error' });
  if (!res.ok) { await res.body?.cancel(); throw new Error(`The spam filter answered ${res.status}`); }
  const answer: any = await res.json();
  if (typeof answer?.score !== 'number' || typeof answer.action !== 'string') throw new Error('The spam filter gave an answer Tomex does not understand');
  // Its own decision is worth more than its number, whose scale depends on how it was set up.
  const points = answer.action === 'reject' ? 10 : ['add header', 'rewrite subject'].includes(answer.action) ? 5 : Math.max(0, Math.min(3, answer.score / 3));
  return { rule: `rspamd: ${answer.action}`.slice(0, 60), points: Math.round(points * 10) / 10 };
};

let scorer: Scorer | null | undefined;
export const useScorer = (s: Scorer | null | undefined) => { scorer = s; };
/** Null when there is no filter, or it failed. A broken filter must never hold up or lose mail. */
export async function outsideScore(mail: Arrival): Promise<Signal | null> {
  if (scorer === undefined) scorer = config.spamFilter ? rspamd(config.spamFilter.url, config.spamFilter.password) : null;
  if (!scorer) return null;
  try { return await scorer(mail); } catch (err) { fault('spam_filter', err); return null; }
}
