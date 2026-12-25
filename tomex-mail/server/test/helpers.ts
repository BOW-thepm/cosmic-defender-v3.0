import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.DATA_DIR ??= mkdtempSync(join(tmpdir(), 'tomex-'));
process.env.MAIL_DOMAIN = 'tomex.com';
delete process.env.DATABASE_URL;

const { openDatabase } = await import('../src/db/index.ts');
const { diskStore } = await import('../src/lib/storage.ts');
const { buildApp } = await import('../src/app.ts');
const { beat } = await import('../src/services/status.ts');
export const delivery = await import('../src/services/delivery.ts');
export const { config } = await import('../src/config.ts');
const { createMailbox } = await import('../src/services/mailboxes.ts');
const { issueToken } = await import('../src/services/links.ts');
const { totpAt, totpStep } = await import('../src/lib/crypto.ts');

export const PASSWORD = 'copper-kettle-river';

export async function boot() {
  // TEST_DATABASE_URL runs the same suite against a real PostgreSQL server. It is wiped first.
  const url = process.env.TEST_DATABASE_URL;
  if (url) {
    const { default: pg } = await import('pg');
    const c = new pg.Client({ connectionString: url });
    await c.connect();
    await c.query('drop schema public cascade; create schema public');
    await c.end();
  }
  const db = await openDatabase(url ? { url } : { memory: true });
  const ctx = { db, blobs: diskStore() };
  await beat(db, 'worker');
  if (config.publicService) await db.query(`update settings set value = 'true' where key = 'registration_open'`);
  const app = await buildApp(ctx);
  await app.ready();

  class User {
    cookie = '';
    async call(method: string, url: string, body?: unknown, headers: Record<string, string> = {}) {
      const res = await app.inject({ method: method as any, url, headers: { 'x-tomex': '1', cookie: this.cookie, 'user-agent': 'Mozilla/5.0 (Windows NT 10.0) Chrome/130', ...headers }, ...(body !== undefined ? { payload: body as any } : {}) });
      const set = res.cookies.find((c) => c.name === 'tomex');
      if (set) this.cookie = set.value ? `tomex=${set.value}` : '';
      return { status: res.statusCode, body: res.headers['content-type']?.toString().includes('json') ? res.json() : res.body, raw: res.body, headers: res.headers };
    }
    get = (url: string) => this.call('GET', url);
    post = (url: string, body: unknown = {}) => this.call('POST', url, body);
    list = async (query = 'folder=inbox') => (await this.get(`/api/mail/messages?${query}`)).body.items as any[];
    recoveryKey = '';
    id = '';
    secret = '';
    /** A code that hasn't been used yet. */
    async code() {
      await db.query('update users set totp_last_step = 0 where id = $1', [this.id]);
      return totpAt(this.secret, totpStep());
    }
    /** What a new holder does with their link: choose a password, then set up two-step sign-in. */
    async setUp(link: string, password = PASSWORD) {
      const done = await this.post('/api/auth/setup', { token: link.split('token=')[1] ?? link, password });
      if (done.status !== 200) return done;
      this.recoveryKey = done.body.recoveryKey;
      this.id = (await db.query('select id from users where username = $1', [done.body.address.split('@')[0]]))[0]!.id;
      if (done.body.signedIn) await this.twoStep();
      return done;
    }
    async twoStep() {
      const begun = await this.post('/api/account/two-step/begin');
      if (begun.status !== 200) throw new Error(JSON.stringify(begun.body));
      this.secret = begun.body.secret;
      const on = await this.post('/api/account/two-step/enable', { code: totpAt(this.secret, totpStep()) });
      if (on.status !== 200) throw new Error(JSON.stringify(on.body));
    }
    async signIn(address: string, password = PASSWORD) {
      const first = await this.post('/api/auth/login', { address, password });
      return first.body.step === 'code' ? this.post('/api/auth/login/code', { ticket: first.body.ticket, code: await this.code() }) : first;
    }
    async draft(to: string[], subject: string, html = '<p>Hello</p>', extra: object = {}) {
      const { body } = await this.post('/api/mail/drafts', { mode: 'new' });
      const people = (l: string[]) => l.map((address) => ({ name: '', address }));
      const saved = await this.call('PUT', `/api/mail/drafts/${body.id}`, { to: people(to), cc: [], bcc: [], subject, html, ...extra });
      if (saved.status !== 200) throw new Error(JSON.stringify(saved.body));
      return body.id as string;
    }
    async send(to: string[], subject: string, html?: string, extra?: object) {
      const id = await this.draft(to, subject, html, extra);
      const res = await this.post(`/api/mail/drafts/${id}/send`);
      if (res.status !== 200) throw new Error(JSON.stringify(res.body));
      return id;
    }
  }
  async function signUp(username: string, extra: { recoveryEmail?: string } = {}) {
    await db.query('delete from rate_limits');
    const u = new User();
    if (!config.publicService) {
      const made = await createMailbox(ctx, { id: null, name: 'Test' }, { username, holderName: `${username} Test`, holderContact: extra.recoveryEmail ?? `${username}@outside.example`, purpose: 'Testing' });
      const token = made.handoff.via === 'show' ? made.handoff.link : await issueToken(db, made.id, 'mailbox_setup', 60, { via: 'test' });
      const done = await u.setUp(token);
      if (done.status !== 200) throw new Error(JSON.stringify(done.body));
      if (!extra.recoveryEmail) {
        await db.query('update users set recovery_email_verified_at = now() where id = $1', [made.id]);
        await db.query('delete from deliveries where user_id = $1', [made.id]);
      }
      return u;
    }
    const res = await u.post('/api/auth/register', { firstName: username, lastName: 'Test', username, password: PASSWORD, acceptTerms: true, ...extra });
    if (res.status !== 200) throw new Error(JSON.stringify(res.body));
    u.recoveryKey = res.body.recoveryKey;
    u.id = (await db.query('select id from users where username = $1', [username]))[0]!.id;
    return u;
  }
  /** Closes every undo window, then runs the dispatcher. */
  async function flush() {
    await db.query(`update messages set send_at = now() - interval '1 second' where folder = 'outbox'`);
    return delivery.dispatchDue(ctx);
  }
  return { ctx, db, app, User, signUp, flush, close: async () => { await app.close(); await db.close(); } };
}
