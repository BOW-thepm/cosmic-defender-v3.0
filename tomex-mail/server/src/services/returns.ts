/**
 * What comes back after another provider has taken a message: a bounce, or a complaint from someone who pressed "spam" there.
 * Every outside delivery leaves with a return address of its own, signed, so a report can be matched to it and can't be made up
 * by someone who never received the message.
 */
import { config } from '../config.ts';
import type { Queryable, Row } from '../db/index.ts';
import { addressOf, localKey } from '../lib/address.ts';
import { signInternal } from '../lib/crypto.ts';
import { bounceNotice, notifyInside } from './delivery.ts';
import { classify, COUNTED, type Failure } from './outcomes.ts';

const mac = (hex: string) => signInternal(`return\n${hex}`).slice(0, 16);
export const returnPath = (deliveryId: string) => { const hex = deliveryId.replace(/-/g, ''); return addressOf(`bounces+${hex}-${mac(hex)}`); };

const PATTERN = /bounces\+([0-9a-f]{32})-([0-9a-f]{16})@([a-z0-9.-]+)/gi;
function deliveryIn(text: string): string | null {
  for (const [, id, sig, domain] of text.toLowerCase().matchAll(PATTERN)) {
    if (domain === config.mailDomain && sig === mac(id!)) return id!.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
  }
  return null;
}

/** Addresses that belong to the machinery and hold no mailbox: a signed return address, and complaints@ for other providers' feedback reports. */
export type Report = { kind: 'bounce'; deliveryId: string } | { kind: 'complaint' };
export function reportAddress(address: string): Report | null {
  const deliveryId = /^bounces\+/i.test(address) ? deliveryIn(address) : null;
  if (deliveryId) return { kind: 'bounce', deliveryId };
  return localKey(address) === 'complaints' ? { kind: 'complaint' } : null;
}

const field = (raw: string, name: string) => raw.match(new RegExp(`^${name}:[ \\t]*(.+(?:\\r?\\n[ \\t]+.+)*)`, 'mi'))?.[1]?.replace(/\s+/g, ' ').trim();

/** Returns what was done, for the log. */
export async function readReport(q: Queryable, to: Report, message: Buffer): Promise<string> {
  const raw = message.subarray(0, 300_000).toString('latin1');
  const deliveryId = to.kind === 'bounce' ? to.deliveryId : deliveryIn(raw);
  const [d] = deliveryId ? await q.query('select d.*, m.subject from deliveries d left join messages m on m.id = d.message_id where d.id = $1 for update of d', [deliveryId]) : [];
  if (!d) return 'Report about a message that is no longer here';
  if (field(raw, 'Feedback-Type')) {
    if (to.kind !== 'complaint' && !/abuse|fraud/i.test(field(raw, 'Feedback-Type')!)) return 'Feedback report, nothing to do';
    const first = await q.query('update deliveries set complained_at = now() where id = $1 and complained_at is null returning id', [d.id]);
    if (first.length && !d.system_mail) await reviewSending(q, d.user_id);
    return 'Complaint recorded';
  }
  if (to.kind === 'complaint') return 'Not a feedback report';
  const code = field(raw, 'Status')?.match(/^([245])\.\d+\.\d+/)?.[1], action = field(raw, 'Action')?.toLowerCase();
  // Out-of-office replies come to this address too.
  if (action !== 'failed' && code !== '5') return 'Not a failure report';
  if (action === 'delayed' || code === '4' && action !== 'failed') return 'Their provider is still trying';
  if (!['accepted', 'deferred'].includes(d.status)) return 'Already known';
  const reason = (field(raw, 'Diagnostic-Code')?.replace(/^[\w-]+;\s*/, '') ?? 'Their provider returned it.').slice(0, 300);
  const status = field(raw, 'Status')?.match(/^5\.\d+\.\d+/)?.[0] ?? '';
  await recordBounce(q, d, reason, classify('report', 550, `${status} ${reason}`));
  return 'Bounce recorded';
}

/** Marks a delivery as failed for good and tells the sender. Only failures that are about the sender's own mail are held against them. */
export async function recordBounce(q: Queryable, d: Row, reason: string, failure: Failure) {
  await q.query(`update deliveries set status = 'bounced', bounced_at = now(), detail = $2, failure = $3, fault = case when $3 = 'service' then $2 else fault end, updated_at = now() where id = $1`, [d.id, reason, failure]);
  if (d.system_mail) return;
  await bounceNotice(q, d.user_id, d.subject ?? 'a message you have since deleted', d.recipient, reason);
  if (COUNTED.includes(`'${failure}'`)) await reviewSending(q, d.user_id);
}

export const PAUSE_HOURS = 24;
/**
 * Stops one account's outside mail for a day when it looks like it is being used for spam. A few wrong addresses never do that:
 * it takes at least 15 failures in a day that are also a third of what was sent, or three people complaining in a week.
 * Mail inside Tomex, receiving and reading go on as usual, and what is queued waits.
 * It counts deliveries, which stay on record when a message is deleted, and leaves out every failure that was Tomex's own.
 */
export async function reviewSending(q: Queryable, userId: string) {
  const [n] = await q.query(
    `select (count(*) filter (where d.created_at > now() - interval '1 day' and (d.status = 'accepted' or d.failure in ${COUNTED})))::int as sent,
            (count(*) filter (where d.created_at > now() - interval '1 day' and d.bounced_at is not null and d.failure in ${COUNTED}))::int as bounced,
            (count(*) filter (where d.status = 'accepted' or d.failure in ${COUNTED}))::int as sent_week,
            (count(distinct d.recipient) filter (where d.complained_at is not null))::int as complained
     from deliveries d join users u on u.id = d.user_id
     where d.user_id = $1 and d.route = 'external' and d.system_mail is null and d.created_at > greatest(now() - interval '7 days', coalesce(u.sending_paused_until, '-infinity'))`, [userId]);
  const bounces = n!.bounced >= 15 && n!.bounced * 3 >= n!.sent, complaints = n!.complained >= 3 && n!.complained * 50 >= n!.sent_week;
  if (!bounces && !complaints) return;
  const reason = bounces ? 'many of its messages came back undelivered' : 'several people reported its messages as spam';
  const paused = await q.query(
    `update users set sending_paused_until = now() + interval '${PAUSE_HOURS} hours', sending_paused_reason = $2 where id = $1 and (sending_paused_until is null or sending_paused_until < now()) returning id`, [userId, reason]);
  if (paused.length) await notifyInside(q, userId, 'security', 'Sending outside Tomex is paused for a day', [
    `Tomex paused mail from this account to other providers for ${PAUSE_HOURS} hours, because ${reason}.`,
    'Messages already waiting go out afterwards. You can still receive mail and write to other Tomex addresses.',
    bounces ? 'Check the addresses you’re writing to before then. If you didn’t send these messages, change your password now.' : 'Write only to people who expect to hear from you. If you didn’t send these messages, change your password now.',
  ]);
}
