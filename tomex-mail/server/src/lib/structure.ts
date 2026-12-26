/** Reads the outline of a message, as IMAP describes it: which parts are its text and which are files. */
import type { MessageStructureObject } from 'imapflow';
import { judgeName, plainName } from './inspect.ts';

export interface TextPart { part: string; html: boolean; size: number }
export interface FilePart { part: string; filename: string; contentType: string; contentId: string | null; size: number; blocked: string }

const MAX_DEPTH = 40;
/** Base64 adds a third, and a line break for every 76 characters. */
const decoded = (n: MessageStructureObject) => (n.encoding?.toLowerCase() === 'base64' ? Math.floor((n.size ?? 0) * 0.7308) : n.size ?? 0);
const TYPE = /^[\w.+-]+\/[\w.+-]+$/;

export function outline(root: MessageStructureObject): { texts: TextPart[]; files: FilePart[] } {
  const files: FilePart[] = [];
  const walk = (n: MessageStructureObject, depth: number): TextPart[] => {
    const type = (n.type || 'application/octet-stream').toLowerCase();
    if (type.startsWith('multipart/') && depth < MAX_DEPTH) {
      const kids = (n.childNodes ?? []).map((k) => walk(k, depth + 1));
      if (type !== 'multipart/alternative') return kids.flat();
      // The same text in several forms: the designed one if there is one.
      return kids.findLast((k) => k.some((t) => t.html)) ?? kids.find((k) => k.length) ?? [];
    }
    const given = n.dispositionParameters?.filename ?? n.parameters?.name;
    const part = n.part ?? '1';
    if (['text/plain', 'text/html'].includes(type) && n.disposition?.toLowerCase() !== 'attachment' && !given) return [{ part, html: type === 'text/html', size: decoded(n) }];
    const filename = plainName(given || (type === 'message/rfc822' ? 'message.eml' : type === 'text/calendar' ? 'invite.ics' : type === 'text/html' ? 'page.html' : `attachment${type.startsWith('image/') ? `.${type.slice(6).replace('jpeg', 'jpg').replace(/\W.*/, '')}` : ''}`));
    const found = judgeName(filename);
    files.push({ part, filename, contentType: TYPE.test(type) ? type : 'application/octet-stream', contentId: n.id?.replace(/[<>\s]/g, '') || null, size: decoded(n), blocked: found?.level === 'danger' ? found.reason : '' });
    return [];
  };
  return { texts: walk(root, 0), files };
}

/** Header lines by name, unfolded, the topmost first. */
export function headerLines(raw: Buffer | undefined, name: string): string[] {
  const text = (raw ?? Buffer.alloc(0)).toString('latin1').replace(/\r?\n[ \t]+/g, ' ');
  return text.split(/\r?\n/).filter((l) => l.toLowerCase().startsWith(`${name}:`)).map((l) => l.slice(name.length + 1).trim());
}

/**
 * What the provider found when it checked the sender. Only its own line counts, and it puts that on top of everything the sender wrote.
 * "verified" is the domain in the From line, when the checks prove the message came from it.
 */
export function senderChecks(raw: Buffer | undefined, servers: string[], from: string) {
  const top = headerLines(raw, 'authentication-results')[0] ?? '';
  const none = { spf: 'none', dkim: 'none', dmarc: 'none', verified: null as string | null };
  // Text in brackets is a comment, and could quote anything.
  const line = top.replace(/\([^()]*\)/g, ' ');
  if (!servers.includes(line.trim().split(/[\s;]/)[0]!.toLowerCase())) return none;
  const domain = from.slice(from.lastIndexOf('@') + 1).toLowerCase();
  const results = line.split(';').slice(1).map((r) => ({ method: r.trim().match(/^(spf|dkim|dmarc)\s*=\s*([a-z]+)/i), of: r.match(/header\.(?:d|i)\s*=\s*"?@?(?:[^\s;"@]*@)?([a-z0-9.-]+)/i)?.[1]?.toLowerCase() })).filter((r) => r.method);
  const say = (m: string) => { const all = results.filter((r) => r.method![1]!.toLowerCase() === m).map((r) => r.method![2]!.toLowerCase()); return all.includes('pass') ? 'pass' : all[0] ?? 'none'; };
  const signed = results.some((r) => r.method![1]!.toLowerCase() === 'dkim' && r.method![2]!.toLowerCase() === 'pass' && r.of && (domain === r.of || domain.endsWith(`.${r.of}`)));
  return { spf: say('spf'), dkim: say('dkim'), dmarc: say('dmarc'), verified: domain && (say('dmarc') === 'pass' || signed) ? domain : null };
}
