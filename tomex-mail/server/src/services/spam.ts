/**
 * Decides how much a message looks like spam. Every rule has a name and a weight, belongs to a group with a ceiling,
 * and says so when it matches, so a wrong call can be traced to the rule that made it. An outside filter can add its
 * own opinion (see scorers.ts). Nothing here refuses or deletes mail: the worst that happens is Junk.
 */
import { config } from '../config.ts';
import type { Address } from '../lib/address.ts';
import { isBlockedFile } from '../lib/clamav.ts';

export interface AuthResults {
  spf: string; dkim: string; dmarc: string; policy?: string;
  /** The From domain, set only when a DMARC pass or a DKIM signature from that same organisation proves it. */
  verified?: string | null;
  /** On Tomex's list of known senders, and verified. */
  trusted?: boolean;
}
export interface Scored {
  from?: { name: string; address?: string }; replyTo?: Address[]; subject: string; text: string; html: string; attachments: { filename: string }[];
  /** Present only for mail that came from outside. */
  auth?: AuthResults;
}
export interface Signal { rule: string; points: number }
export interface Verdict { score: number; signals: Signal[] }

const domainOf = (address = '') => address.slice(address.lastIndexOf('@') + 1).toLowerCase();
const within = (host: string, domain: string) => host === domain || host.endsWith(`.${domain}`);

/** Letters from other alphabets that look the same as ours, and characters that can't be seen at all. */
const LOOKALIKE: Record<string, string> = { а: 'a', е: 'e', ё: 'e', о: 'o', р: 'p', с: 'c', х: 'x', у: 'y', і: 'i', ѕ: 's', м: 'm', т: 't', к: 'k', в: 'b', н: 'h', ο: 'o', ε: 'e', τ: 't', χ: 'x', μ: 'm', α: 'a', ι: 'i', ρ: 'p', κ: 'k', ν: 'v', '0': 'o', '1': 'l', '3': 'e' };
const plain = (name: string) => name.normalize('NFKC').toLowerCase().replace(/[\p{Cf}\p{Mn}]/gu, '');
const folded = (name: string) => plain(name).replace(/./gu, (c) => LOOKALIKE[c] ?? c);

/** Our name as a word of its own, or joined to a word that claims to be us, such as "TomexMail Support". "Automex" and "Tomexico" are other names. */
const claims = (word: string) => new RegExp(`(?:^|[^\\p{L}\\p{N}])${word}(?:$|[^\\p{L}\\p{N}]|(?:e?mail|support|security|secure|team|service|account|help|admin|billing|notif|official|verif|info|staff|alert)s?)`, 'u');
/** Outside mail whose sender name says it is Tomex, or shows one of our addresses. Most mail apps show the name first, so this is the usual disguise. */
export const posesAsUs = (name: string) => {
  const own = config.mailDomain.split('.')[0]!.replace(/[^\p{L}\p{N}]/gu, '');
  return [...new Set(['tomex', own])].some((word) => claims(folded(word)).test(folded(name))) || plain(name).includes(`@${config.mailDomain}`);
};

/** Companies whose names are borrowed most, and where their real mail comes from. */
const BRANDS: [RegExp, string[]][] = [
  [/^paypal\b/, ['paypal.com', 'paypal.co.uk', 'paypal.de', 'paypal.fr']], [/^(?:apple|icloud)(?: (?:id|support|store|security|pay))?$/, ['apple.com', 'icloud.com']],
  [/^microsoft\b|^office ?365\b|^outlook\b/, ['microsoft.com', 'microsoftonline.com', 'outlook.com', 'office.com', 'office365.com']],
  [/^google\b/, ['google.com', 'youtube.com', 'googlemail.com']], [/^amazon\b/, ['amazon.com', 'amazon.co.uk', 'amazon.de', 'amazon.fr', 'amazon.it', 'amazon.es', 'amazonses.com', 'amazonaws.com']],
  [/^netflix\b/, ['netflix.com']], [/^dhl\b/, ['dhl.com', 'dhl.de']], [/^docusign\b/, ['docusign.com', 'docusign.net']], [/^(?:facebook|instagram|whatsapp)\b/, ['facebookmail.com', 'facebook.com', 'instagram.com', 'whatsapp.com', 'meta.com']],
];

const PHRASES = [
  /\byou(?:'ve| have) (?:been selected|won)\b/i, /\b(?:claim|collect) your (?:prize|reward|winnings)\b/i, /\bwire transfer\b/i,
  /\bverify your (?:account|identity|password) (?:now|immediately|within)\b/i, /\baccount (?:will be|has been) (?:suspended|limited|closed)\b/i,
  /\b100% (?:free|guaranteed)\b/i, /\bact now\b/i, /\bcrypto(?:currency)? (?:giveaway|doubl)/i, /\bnext of kin\b/i, /\bno risk\b/i,
];

interface Link { host: string; label: string }
interface Seen extends Scored { links: Link[]; body: string }
type Group = 'authentication' | 'impersonation' | 'content' | 'links' | 'files';
interface Rule { name: string; group: Group; /** Judges only mail from outside. */ incoming?: boolean; /** Zero or false: no match. */ points: (m: Seen) => number | false }

const rule = (name: string, group: Group, points: Rule['points'], incoming = false): Rule => ({ name, group, points, incoming });
const RULES: Rule[] = [
  rule('spf_fail', 'authentication', (m) => m.auth!.spf === 'fail' && 2, true),
  rule('dkim_fail', 'authentication', (m) => m.auth!.dkim === 'fail' && 1.5, true),
  rule('dmarc_fail', 'authentication', (m) => m.auth!.dmarc === 'fail' && (m.auth!.policy === 'quarantine' ? 5 : 2.5), true),
  rule('nothing_proven', 'authentication', (m) => m.auth!.spf !== 'pass' && m.auth!.dkim !== 'pass' && 1, true),

  rule('poses_as_tomex', 'impersonation', (m) => m.auth!.verified !== config.mailDomain && posesAsUs(m.from?.name ?? '') && 5, true),
  rule('poses_as_company', 'impersonation', (m) => {
    const name = plain(m.from?.name ?? '').trim(), brand = BRANDS.find(([is]) => is.test(name));
    return Boolean(brand) && !brand![1].some((d) => within(m.auth!.verified ?? '', d)) && 2.5;
  }, true),
  rule('name_shows_other_address', 'impersonation', (m) => {
    const shown = plain(m.from?.name ?? '').match(/@((?:[a-z0-9-]+\.)+[a-z]{2,})/)?.[1];
    return Boolean(shown && m.from?.address) && domainOf(m.from!.address) !== shown && 2.5;
  }, true),
  // Ordinary for newsletters, so on its own it means little. With a sender nobody can confirm it is how replies get stolen.
  rule('replies_go_elsewhere', 'impersonation', (m) => Boolean(m.from?.address && m.replyTo?.length) && !m.auth!.verified && !m.replyTo!.some((r) => domainOf(r.address) === domainOf(m.from!.address)) && 1.5, true),
  rule('disguised_domain', 'impersonation', (m) => /(?:^|\.)xn--/.test(domainOf(m.from?.address)) && 1.5, true),

  rule('shouting_subject', 'content', (m) => { const l = m.subject.replace(/[^\p{L}]/gu, ''); return l.length > 8 && l === l.toUpperCase() && l !== l.toLowerCase() && 1.5; }),
  rule('loud_punctuation', 'content', (m) => /[!$]{3,}/.test(m.subject) && 1),
  rule('spam_phrases', 'content', (m) => Math.min(4.5, PHRASES.filter((p) => p.test(m.body)).length * 1.5)),
  rule('only_a_picture', 'content', (m) => /<img\b/i.test(m.html) && m.links.length > 0 && m.text.replace(/\s/g, '').length < 20 && 1.5, true),

  rule('link_names_other_site', 'links', (m) => m.links.some(({ host, label }) => {
    const shown = label.match(/\b([a-z0-9-]+\.)+[a-z]{2,}\b/i)?.[0]?.toLowerCase().replace(/^www\./, '');
    return Boolean(shown) && !host.endsWith(shown!);
  }) && 2.5),
  rule('link_to_bare_number', 'links', (m) => m.links.some(({ host }) => /^(?:\d{1,3}\.){3}\d{1,3}(?::|$)|^\[/.test(host)) && 2, true),
  rule('link_to_disguised_domain', 'links', (m) => m.links.some(({ host }) => /(?:^|\.)xn--/.test(host)) && 1.5, true),

  rule('program_attached', 'files', (m) => m.attachments.some((a) => isBlockedFile(a.filename)) && 5),
  rule('web_page_attached', 'files', (m) => m.attachments.some((a) => /\.(?:html?|shtml|xhtml|svg)$/i.test(a.filename)) && 2, true),
  rule('macros_attached', 'files', (m) => m.attachments.some((a) => /\.(?:docm|xlsm|pptm|dotm|xltm|xlam)$/i.test(a.filename)) && 2, true),
  rule('locked_archive', 'files', (m) => m.attachments.some((a) => /\.(?:zip|rar|7z)$/i.test(a.filename)) && /\bpass(?:word|code)\b/i.test(m.body) && 1.5, true),
];
/** However many rules of one kind match, together they add no more than this. */
const CEILING: Record<Group, number> = { authentication: 8, impersonation: 7, content: 7, links: 4, files: 6 };

const round = (n: number) => Math.round(n * 10) / 10;

export function judge(m: Scored): Verdict {
  const links = [...m.html.slice(0, 200_000).matchAll(/<a\b[^>]*href="https?:\/\/([^/"?#]+)[^"]*"[^>]*>([^<]{0,200})/gi)].slice(0, 500).map(([, host, label]) => ({ host: host!.toLowerCase(), label: label! }));
  const seen: Seen = { ...m, links, body: `${m.subject}\n${m.text}`.slice(0, 50_000) };
  const signals: Signal[] = [], totals = new Map<Group, number>();
  for (const r of RULES) {
    if (r.incoming && !m.auth) continue;
    const points = r.points(seen);
    if (!points) continue;
    signals.push({ rule: r.name, points });
    totals.set(r.group, Math.min(CEILING[r.group], (totals.get(r.group) ?? 0) + points));
  }
  return { score: round([...totals.values()].reduce((a, b) => a + b, 0)), signals };
}
export const spamScore = (m: Scored) => judge(m).score;

/** Puts an outside filter's opinion beside ours. The higher one counts, so neither can talk the other out of a warning. */
export function combine(own: Verdict, outside: Signal | null): Verdict {
  if (!outside) return own;
  return { score: round(Math.max(own.score, outside.points)), signals: [...own.signals, outside] };
}
