/**
 * Whose fault a failed delivery is. Only two answers count against the person who sent it: an address that doesn't
 * exist, and mail another provider calls spam. When Tomex's own relay, sign-in, domain or reputation is the problem,
 * the mail waits and an operator is told, because punishing the sender would be wrong and wouldn't fix anything.
 */
import { IntegrityError } from '../lib/storage.ts';

export type Failure = 'recipient' | 'spam' | 'content' | 'busy' | 'service';
export type Stage = 'relay' | 'recipient' | 'message' | 'report';

const OURS = new RegExp([
  'relay(?:ing)? (?:access )?(?:is )?(?:denied|not (?:allowed|permitted)|prohibited)', 'unable to relay', 'authenticat', 'credential', 'log ?in',
  '\\b(?:spf|dkim|dmarc|arc|ptr|rdns|starttls|tls)\\b', 'reverse dns', '(?:block|black|deny) ?list', 'spamhaus|spamcop|barracuda|proofpoint', 'reputation', '\\b(?:your|sending|client|source) ip\\b|ip address',
  'sender (?:address |domain )?(?:is )?(?:rejected|refused|denied|not (?:allowed|verified|authori[sz]ed)|verif)', '(?:domain|sender|from address) (?:is )?not verified',
  '\\b(?:daily|hourly|monthly|sending|sender|account|subscription|credits?|plan)\\b.{0,40}\\b(?:limit|quota|exceeded|suspended|disabled|expired|inactive|exhausted|unpaid)', 'too many (?:messages|connections|recipients)', 'rate.?limit', 'throttl',
].join('|'), 'i');
const SPAM = /\bspam\b|unsolicited|\bbulk\b|\bjunk\b|phish|abusive|blocked due to (?:its )?content/i;

/** "code" is the three-digit answer, or undefined when nobody answered. */
export function classify(stage: Stage, code: number | undefined, answer: string): Failure {
  if (stage === 'relay' || !code) return 'service';
  if (code < 500) return OURS.test(answer) ? 'service' : 'busy';
  const status = answer.match(/\b5\.(\d{1,3})\.(\d{1,3})\b/), subject = Number(status?.[1]), detail = Number(status?.[2]);
  // 5.1.7 and 5.1.8 are about the sender's address. 5.7.20 to 5.7.30 are about proving who we are.
  if (status && ((subject === 1 && [7, 8].includes(detail)) || (subject === 7 && detail >= 20 && detail <= 30))) return 'service';
  if (status && [1, 2].includes(subject)) return 'recipient';
  if (OURS.test(answer)) return 'service';
  if (SPAM.test(answer)) return 'spam';
  if (status && [3, 4, 5, 6, 7].includes(subject)) return 'content'; // too large, not allowed there, and the like: final, but not a sign of abuse
  return stage === 'message' ? 'content' : 'recipient';
}
/** Failures that say something about the sender. */
export const COUNTED = `('recipient','spam')`;

/** Whether it stopped everything, not just this one message: no connection, or our sign-in or sender address refused. */
export const relayWide = (err: any) => (!['EENVELOPE', 'EMESSAGE'].includes(err?.code) || err.command === 'MAIL FROM') && !(err instanceof IntegrityError);

/** Reads what the mail library throws. A refusal of our own greeting, sign-in or sender address is never about the recipient. */
export function failureOf(err: any): Failure {
  if (!['EENVELOPE', 'EMESSAGE'].includes(err?.code)) return 'service';
  const answer = String(err.response ?? ''), code = Number(err.responseCode) || undefined;
  if (err.code === 'EMESSAGE' && !code) return /larger than allowed/i.test(String(err.message)) ? 'content' : 'service';
  if (err.code === 'EMESSAGE') return classify('message', code, answer);
  return classify(err.command === 'RCPT TO' ? 'recipient' : 'relay', code, answer);
}
