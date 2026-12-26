/**
 * Asks the mailbox provider, Migadu, to make mailboxes, through its own interface (https://www.migadu.com/api/).
 * The provider calls that interface an early beta and says little about its errors, so an answer is never taken at its word:
 * whether a mailbox is there is always looked up.
 * The key this uses could read and delete every mailbox. So it is used here and nowhere else, and never written to a log, a page
 * or the database. The one way to delete a mailbox is a command on the owner's own computer (delete-mailbox.ts), never the website.
 */
import { createHash } from 'node:crypto';
import { config } from '../config.ts';

/** away: nobody knows whether it was done. refused: the provider said no. */
export class HostingError extends Error {
  kind: 'away' | 'refused';
  code: string;
  constructor(kind: 'away' | 'refused', code: string) { super(`Asking for a mailbox: ${kind}, ${code}`); this.kind = kind; this.code = code; }
  /** The key itself was turned down, which says nothing about the mailbox. */
  get key() { return this.code === '401' || this.code === '403'; }
}
export const canMake = () => Boolean(config.personal?.api.token && config.personal.api.user);

async function ask(method: 'GET' | 'POST' | 'PUT' | 'DELETE', path: string, body?: object): Promise<any> {
  if (!canMake()) throw new HostingError('refused', 'no key');
  const { url, user, token } = config.personal!.api;
  let res: Response, text: string;
  try {
    // A redirect would carry the key to wherever it pointed.
    res = await fetch(`${url}/v1/${path}`, {
      method, headers: { 'content-type': 'application/json', authorization: `Basic ${Buffer.from(`${user}:${token}`).toString('base64')}` },
      body: body && JSON.stringify(body), redirect: 'error', signal: AbortSignal.timeout(20_000),
    });
    text = await res.text();
  } catch (err: any) { throw new HostingError('away', String(err?.cause?.code ?? err?.name ?? 'unknown')); }
  // What an error says can repeat what was sent, so only its number is kept.
  if (!res.ok) throw new HostingError(res.status >= 500 || res.status === 408 || res.status === 429 ? 'away' : 'refused', String(res.status));
  if (method === 'DELETE') return null;
  try { return JSON.parse(text); } catch { throw new HostingError('away', 'unreadable answer'); }
}

const domainPath = (domain: string) => `domains/${encodeURIComponent(domain)}`;
const path = (address: string) => { const [name, domain] = address.split('@'); return `${domainPath(domain!)}/mailboxes/${encodeURIComponent(name!)}`; };

/**
 * A mark on the mailbox made from its random password. It tells one that Tomex made, whose answer got lost, from one somebody
 * else made, without signing in: a new password can take the provider minutes to accept. Nothing can be worked out from it.
 */
const markFor = (password: string) => `Tomex ${createHash('sha256').update(`mailbox mark ${password}`).digest('hex').slice(0, 24)}`;

export async function createMailbox(address: string, password: string) {
  const [local_part, domain] = address.split('@');
  await ask('POST', `${domainPath(domain!)}/mailboxes`, { local_part, name: markFor(password), password, may_access_pop3: false, may_access_managesieve: false });
}
/** null: there is no such mailbox. */
export async function findMailbox(address: string): Promise<{ madeWith: (password: string) => boolean } | null> {
  let found: any;
  try { found = await ask('GET', path(address)); } catch (err) {
    if (err instanceof HostingError && err.kind === 'refused' && !err.key) return null;
    throw err;
  }
  if (String(found?.address).toLowerCase() !== address) throw new HostingError('away', 'answer about something else');
  return { madeWith: (password) => found.name === markFor(password) };
}
export const setPassword = (address: string, password: string) => ask('PUT', path(address), { password });

/** For delete-mailbox.ts only. True once the provider says the mailbox is no longer there. */
export async function deleteMailbox(address: string): Promise<boolean> {
  if (!await findMailbox(address)) return true;
  await ask('DELETE', path(address)).catch((err) => { if (err.kind !== 'away') throw err; });
  return !await findMailbox(address);
}

// --- For the checks on the owner's computer. They only look. ---

export const keyWorks = () => ask('GET', 'domains');
export const domainState = (domain: string): Promise<Record<string, unknown>> => ask('GET', domainPath(domain));
export const usageToday = (domain: string): Promise<{ incoming?: number; outgoing?: number; storage?: number }> => ask('GET', `${domainPath(domain)}/usage`);
export interface DnsRecord { type: string; name: string; value: string; priority?: number }
export async function dnsRecords(domain: string): Promise<DnsRecord[]> {
  const found: DnsRecord[] = [];
  const walk = (x: any) => {
    if (!x || typeof x !== 'object') return;
    if (typeof x.type === 'string' && x.value !== undefined) found.push({ type: x.type.toUpperCase(), name: String(x.name ?? '@'), value: String(x.value), priority: x.priority });
    else Object.values(x).forEach(walk);
  };
  walk(await ask('GET', `${domainPath(domain)}/records`));
  return found;
}
