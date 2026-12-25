/** Senders Tomex knows send wanted mail, such as sign-in links. Being on the list is never enough: the message must also prove who sent it. */
import type { Queryable } from '../db/index.ts';
import { isEmail, localKey } from '../lib/address.ts';
import { AppError } from '../lib/errors.ts';
import type { AuthResults } from './spam.ts';

const DOMAIN = /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/;
/** Anyone can open an account here, so trusting the whole domain would trust everyone. */
const PUBLIC_MAIL = new Set(`gmail.com googlemail.com outlook.com hotmail.com live.com msn.com yahoo.com ymail.com icloud.com me.com mac.com aol.com
proton.me protonmail.com gmx.com gmx.net mail.com zoho.com yandex.com hey.com fastmail.com tutanota.com qq.com 163.com`.split(/\s+/));

/** Accepts "example.com", "@example.com" or "name@example.com". */
export function cleanPattern(raw: string): string {
  const p = raw.trim().toLowerCase().replace(/^@/, '');
  if (!(p.includes('@') ? isEmail(p) : DOMAIN.test(p))) throw new AppError(400, 'invalid', 'Enter a domain like example.com, or a full address.', 'pattern');
  if (PUBLIC_MAIL.has(p)) throw new AppError(400, 'public_domain', `Anyone can have an address at ${p}. Trust one full address instead.`, 'pattern');
  if (localKey(p.includes('@') ? p : `x@${p}`) !== null) throw new AppError(400, 'own_domain', 'Mail between Tomex mailboxes is already trusted.', 'pattern');
  return p;
}

/** Subdomains aren't covered: each is listed on its own, because different services often send from them. */
export async function isTrusted(q: Queryable, sender: string, auth: AuthResults | undefined): Promise<boolean> {
  const domain = sender.slice(sender.lastIndexOf('@') + 1).toLowerCase();
  if (!auth?.verified || auth.verified !== domain) return false;
  return (await q.query('select 1 from trusted_senders where pattern = any($1::text[])', [[sender.toLowerCase(), domain]])).length > 0;
}
