/**
 * Asks the mailbox provider to make mailboxes, through its own interface (https://news.purelymail.com/api/index.html).
 * The key this uses could read and delete every mailbox. So it is used here and nowhere else, never written to a log, a page or
 * the database, and there is no way here to delete a mailbox or change a password.
 */
import { config } from '../config.ts';

/** away: no answer, so nobody knows whether it was done. refused: the provider said no, and it wasn't. */
export class HostingError extends Error {
  kind: 'away' | 'refused';
  code: string;
  constructor(kind: 'away' | 'refused', code: string) { super(`Making a mailbox: ${kind}, ${code}`); this.kind = kind; this.code = code; }
}
export const canMake = () => Boolean(config.personal?.api.token);

async function ask(what: string, body: object): Promise<any> {
  const { url, token } = config.personal!.api;
  if (!token) throw new HostingError('refused', 'no key');
  let answer: any;
  try {
    // A redirect would carry the key to wherever it pointed.
    const res = await fetch(`${url}/api/v0/${what}`, { method: 'POST', headers: { 'content-type': 'application/json', 'purelymail-api-token': token }, body: JSON.stringify(body), redirect: 'error', signal: AbortSignal.timeout(30_000) });
    answer = await res.json();
    if (!res.ok && answer?.type !== 'error') throw new Error(`status ${res.status}`);
  } catch (err: any) { throw new HostingError('away', String(err?.cause?.code ?? err?.name ?? 'unknown')); }
  // Problems come back as an ordinary answer that says it is an error. Its message can repeat what was sent, so only the code is kept.
  if (answer?.type === 'error') throw new HostingError('refused', String(answer.code ?? 'unknown').replace(/[^\w.-]/g, '').slice(0, 60));
  if (!answer || typeof answer !== 'object' || !('result' in answer)) throw new HostingError('away', 'unreadable answer');
  return answer.result;
}

/** The domains this account can make addresses on. The records of a shared one are the provider's own business. */
export const domains = async (): Promise<{ name: string; isShared: boolean; dnsSummary?: Record<string, unknown> }[]> => (await ask('listDomains', { includeShared: true })).domains ?? [];
export async function createMailbox(address: string, password: string) {
  const [userName, domainName] = address.split('@');
  // Password reset stays on: without it the provider keeps no way to open the mailbox for an app password made later.
  await ask('createUser', { userName, domainName, password, enablePasswordReset: true, enableSearchIndexing: false, sendWelcomeEmail: false });
}
export const mailboxExists = (address: string) => ask('getUser', { userName: address }).then(() => true, (err: HostingError) => { if (err.kind === 'refused') return false; throw err; });
export async function createAppPassword(address: string): Promise<string> {
  const { appPassword } = (await ask('createAppPassword', { userHandle: address, name: 'Tomex' })) ?? {};
  if (typeof appPassword !== 'string' || !appPassword) throw new HostingError('away', 'no app password in the answer');
  return appPassword;
}
/** One that can't be taken back is harmless: nobody has it. */
export const dropAppPassword = (address: string, appPassword: string) => ask('deleteAppPassword', { userName: address, appPassword }).then(() => {}, () => {});
