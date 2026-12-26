/** Talks to the outside mailbox provider: IMAP for reading and filing, SMTP for sending. Knows nothing about people or the database. */
import { Readable } from 'node:stream';
import { ImapFlow } from 'imapflow';
import SMTPConnection from 'nodemailer/lib/smtp-connection';
import { config } from '../config.ts';

export interface Login { address: string; password: string }

/**
 * sign_in: the provider refused the address and password, and asking again would only get this computer blocked.
 * unreachable: anything that may pass by itself. The message is safe to show and never holds what was sent.
 */
export class ProviderError extends Error {
  kind: 'sign_in' | 'unreachable';
  answer: string;
  constructor(kind: 'sign_in' | 'unreachable', message: string, answer = '') { super(message); this.kind = kind; this.answer = answer.replace(/\s+/g, ' ').slice(0, 300); }
}

const BUSY = ['UNAVAILABLE', 'LIMIT', 'INUSE', 'SERVERBUG', 'CONTACTADMIN', 'THROTTLED', 'OVERQUOTA'];
const refused = (what: string, answer: string) => new ProviderError('sign_in', `The mail server didn’t accept this mailbox’s sign-in${what}.`, answer);
const blocked = (answer: string) => new ProviderError('unreachable', 'The mail server isn’t accepting sign-ins right now. Tomex will try again by itself.', answer);
const TLS_TROUBLE = /certificate|self.signed|CERT_|altname|ssl|tls/i;
const away = (err: any) => new ProviderError('unreachable', TLS_TROUBLE.test(`${err?.code} ${err?.message}`)
  ? 'Tomex couldn’t make a secure connection to the mail server, so it sent nothing.' : 'The mail server can’t be reached right now.', String(err?.code ?? err?.message ?? ''));

export function imapFailure(err: any): ProviderError {
  if (err instanceof ProviderError) return err;
  if (!err?.authenticationFailed) return away(err);
  const answer = String(err.response ?? err.responseText ?? '');
  return BUSY.includes(String(err.serverResponseCode ?? '').toUpperCase()) || /too many|try again later|temporar/i.test(answer) ? blocked(answer) : refused('', answer);
}

const tls = { minVersion: 'TLSv1.2' as const };

export async function openImap(login: Login): Promise<ImapFlow> {
  const { host, port, secure, plain } = config.personal!.imap;
  const client = new ImapFlow({
    host, port, secure, ...(secure ? {} : { doSTARTTLS: !plain }), tls, auth: { user: login.address, pass: login.password },
    logger: false, disableAutoIdle: true, connectionTimeout: 15_000, greetingTimeout: 15_000, socketTimeout: 60_000,
  });
  client.on('error', () => {}); // whoever is using the connection hears about it from their own command
  try { await client.connect(); } catch (err) { client.close(); throw imapFailure(err); }
  return client;
}

/** The library's own noop() keeps quiet when the line is dead, so this asks for the answer itself. */
export const responds = (client: ImapFlow): Promise<boolean> => (client as any).run('NOOP').then(Boolean, () => false);
/**
 * The library gives false both when the provider says no and when the connection has gone. The first is an answer and is
 * handed back. The second must never be taken for one, or work that wasn't done would be written down as done.
 */
export async function answered<T>(client: ImapFlow, result: Promise<T>): Promise<T> {
  const got = await result;
  if (!got && !(await responds(client))) throw lostLine();
  return got;
}
export const lostLine = () => new ProviderError('unreachable', 'The connection to the mail server was lost.');

/** "none": the provider doesn't have the message. "unsure": the connection ended after the message was on its way, so it may have it. */
export class SendError extends Error {
  outcome: 'none' | 'unsure';
  /** The provider was asked to take the message, which it may count as a try, whatever it answered. */
  tried: boolean;
  /** Worth trying again later without changing anything. */
  temporary: boolean;
  signIn: boolean;
  constructor(outcome: 'none' | 'unsure', message: string, opts: { temporary?: boolean; signIn?: boolean; tried?: boolean } = {}) {
    super(message); this.outcome = outcome; this.tried = opts.tried ?? true; this.temporary = opts.temporary ?? false; this.signIn = opts.signIn ?? false;
  }
}

async function openSmtp(login: Login) {
  const { host, port, secure, plain } = config.personal!.smtp;
  const smtp = new SMTPConnection({ host, port, secure, requireTLS: !secure && !plain, ignoreTLS: plain, tls, connectionTimeout: 15_000, greetingTimeout: 15_000, socketTimeout: 90_000 });
  let dropped: (err: Error) => void = () => {};
  smtp.on('error', (err: Error) => dropped(err));
  smtp.on('end', () => dropped(Object.assign(new Error('The connection was closed'), { code: 'ECONNECTION' })));
  /** Runs one step. A connection that ends in the middle fails that step instead of leaving it waiting for ever. */
  const step = <T>(run: (done: (err?: any, result?: T) => void) => void) => new Promise<T>((ok, fail) => { dropped = fail; run((err, result) => (err ? fail(err) : ok(result as T))); });
  try {
    await step((done) => smtp.connect(done));
    await step((done) => smtp.login({ user: login.address, pass: login.password } as any, done));
  } catch (err: any) {
    smtp.close();
    const answer = String(err.response ?? '');
    if (err.code !== 'EAUTH') throw away(err);
    throw Number(err.responseCode) >= 500 && !/too many|try again later|temporar/i.test(answer) ? refused(' for sending', answer) : blocked(answer);
  }
  return { smtp, step, end: () => { dropped = () => {}; smtp.quit(); setTimeout(() => smtp.close(), 2000).unref(); } };
}

/** Signs in both ways and sends nothing. */
export async function testLogin(login: Login) {
  const imap = await openImap(login);
  await imap.logout().catch(() => imap.close());
  (await openSmtp(login)).end();
}

/** Hands over one message for everyone at once. Returns the people the provider refused; the rest it has taken responsibility for. */
export async function submit(login: Login, to: string[], message: Buffer): Promise<{ answer: string; refused: { address: string; reason: string }[] }> {
  const conn = await openSmtp(login).catch((err: ProviderError) => { throw new SendError('none', err.message, { temporary: true, signIn: err.kind === 'sign_in', tried: false }); });
  let started = false;
  try {
    // Read only once the provider has said it is ready for the message, so this marks the moment it may have arrived.
    const body = Readable.from((function* () { started = true; for (let i = 0; i < message.length; i += 65536) yield message.subarray(i, i + 65536); })(), { objectMode: false });
    const info = await conn.step<any>((done) => conn.smtp.send({ from: login.address, to, size: message.length } as any, body, done));
    conn.end();
    return { answer: String(info.response ?? '').slice(0, 300), refused: (info.rejectedErrors ?? []).map((e: any) => ({ address: String(e.recipient ?? '').toLowerCase(), reason: String(e.response ?? e.message).slice(0, 300) })) };
  } catch (err: any) {
    conn.smtp.close();
    const code = Number(err.responseCode) || 0, answer = String(err.response ?? '').slice(0, 300);
    if (code) throw new SendError('none', answer, { temporary: code < 500 });
    if (err.code === 'EMESSAGE') throw new SendError('none', 'The message is larger than the mail server accepts.');
    throw started ? new SendError('unsure', 'The connection to the mail server ended while your message was being handed over.') : new SendError('none', 'The mail server can’t be reached right now.', { temporary: true });
  }
}
