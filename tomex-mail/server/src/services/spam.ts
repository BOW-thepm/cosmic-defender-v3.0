import { config } from '../config.ts';
import { isBlockedFile } from '../lib/clamav.ts';

export interface AuthResults {
  spf: string; dkim: string; dmarc: string; policy?: string;
  /** The From domain, set only when a DMARC pass or a DKIM signature from that same organisation proves it. */
  verified?: string | null;
  /** On Tomex's list of known senders, and verified. */
  trusted?: boolean;
}

const PHRASES = [
  /\byou(?:'ve| have) (?:been selected|won)\b/i, /\b(?:claim|collect) your (?:prize|reward|winnings)\b/i, /\bwire transfer\b/i,
  /\bverify your (?:account|identity|password) (?:now|immediately|within)\b/i, /\baccount (?:will be|has been) (?:suspended|limited|closed)\b/i,
  /\b100% (?:free|guaranteed)\b/i, /\bact now\b/i, /\bcrypto(?:currency)? (?:giveaway|doubl)/i, /\bnext of kin\b/i, /\bno risk\b/i,
];

/** Outside mail whose sender name says it is Tomex, or shows one of our addresses. Most mail apps show the name first, so this is the usual disguise. */
export const posesAsUs = (name: string) => { const shown = name.normalize('NFKC').toLowerCase(); return /^\W*tomex\b/.test(shown) || shown.includes(`@${config.mailDomain}`); };

/**
 * First-pass heuristic score, higher is worse. Good enough to catch the obvious and to exercise the
 * pipeline; at volume, put Rspamd in front and feed its score in here instead.
 */
export function spamScore(m: { from?: { name: string }; subject: string; text: string; html: string; attachments: { filename: string }[]; auth?: AuthResults }): number {
  let score = 0;
  if (m.auth) {
    if (m.auth.verified !== config.mailDomain && posesAsUs(m.from?.name ?? '')) score += 5;
    if (m.auth.spf === 'fail') score += 2;
    if (m.auth.dkim === 'fail') score += 1.5;
    if (m.auth.dmarc === 'fail') score += m.auth.policy === 'quarantine' ? 5 : 2.5;
    if (m.auth.spf !== 'pass' && m.auth.dkim !== 'pass') score += 1;
  }
  const letters = m.subject.replace(/[^\p{L}]/gu, '');
  if (letters.length > 8 && letters === letters.toUpperCase() && letters !== letters.toLowerCase()) score += 1.5;
  if (/[!$]{3,}/.test(m.subject)) score += 1;
  const body = `${m.subject}\n${m.text}`.slice(0, 50_000);
  score += Math.min(4.5, PHRASES.filter((p) => p.test(body)).length * 1.5);
  // Link text that names one site while pointing at another.
  for (const [, href, label] of m.html.slice(0, 200_000).matchAll(/<a\b[^>]*href="https?:\/\/([^/"]+)[^"]*"[^>]*>([^<]{1,200})<\/a>/gi)) {
    const shown = label!.match(/\b([a-z0-9-]+\.)+[a-z]{2,}\b/i)?.[0]?.toLowerCase().replace(/^www\./, '');
    if (shown && !href!.toLowerCase().endsWith(shown)) { score += 2.5; break; }
  }
  if (m.attachments.some((a) => isBlockedFile(a.filename))) score += 5;
  return Math.round(score * 10) / 10;
}
