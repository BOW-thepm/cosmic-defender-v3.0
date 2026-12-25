import { createHash } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.DATA_DIR ??= mkdtempSync(join(tmpdir(), 'tomex-'));
process.env.MAIL_DOMAIN = 'tomex.com';
process.env.SIGNUP_WORK ??= '4'; // the same check as a browser does, but quick
delete process.env.DATABASE_URL;

const { openDatabase } = await import('../src/db/index.ts');
const { openStore } = await import('../src/lib/storage.ts');
const { buildApp } = await import('../src/app.ts');
const { beat } = await import('../src/services/status.ts');
export const delivery = await import('../src/services/delivery.ts');
export const { config } = await import('../src/config.ts');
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
  const ctx = { db, blobs: openStore(db) };
  await beat(db, 'worker');
  const app = await buildApp(ctx);
  await app.ready();

  /** One browser. It can hold several accounts, and "key" says which of them its open page belongs to. */
  class User {
    jar = new Map<string, string>();
    key = '';
    get cookie() { return [...this.jar].map(([k, v]) => `${k}=${v}`).join('; '); }
    set cookie(v: string) { this.jar = new Map(v.split('; ').filter(Boolean).map((c) => c.split('=') as [string, string])); }
    async call(method: string, url: string, body?: unknown, headers: Record<string, string> = {}) {
      const res = await app.inject({ method: method as any, url, headers: { 'x-tomex': '1', cookie: this.cookie, ...(this.key ? { 'x-tomex-account': this.key } : {}), 'user-agent': 'Mozilla/5.0 (Windows NT 10.0) Chrome/130', ...headers }, ...(body !== undefined ? { payload: body as any } : {}) });
      for (const c of res.cookies) if (c.value) this.jar.set(c.name, c.value); else this.jar.delete(c.name);
      if (/^\/api\/auth\/(login|register)/.test(url) && res.statusCode === 200 && res.json().key) this.key = res.json().key;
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
    async twoStep() {
      const begun = await this.post('/api/account/two-step/begin', { currentPassword: PASSWORD });
      if (begun.status !== 200) throw new Error(JSON.stringify(begun.body));
      this.secret = begun.body.secret;
      const on = await this.post('/api/account/two-step/enable', { code: totpAt(this.secret, totpStep()) });
      if (on.status !== 200) throw new Error(JSON.stringify(on.body));
      return on.body.backupCodes as string[];
    }
    /** Does the sum a browser does in the background while someone fills in the form. */
    async work() {
      const c = (await this.get('/api/auth/challenge')).body;
      const zeros = (h: Buffer) => { let n = 0; for (const b of h) { n += Math.clz32(b) - 24; if (b) break; } return n; };
      let answer = 0;
      while (zeros(createHash('sha256').update(`${c.salt}${answer}`).digest()) < c.bits) answer++;
      return { ...c, answer };
    }
    async register(username: string, extra: object = {}) {
      const res = await this.post('/api/auth/register', { firstName: username, lastName: 'Test', username, password: PASSWORD, acceptTerms: true, work: await this.work(), ...extra });
      if (res.status === 200) { this.recoveryKey = res.body.recoveryKey; this.id = (await db.query('select id from users where username = $1', [username]))[0]!.id; }
      return res;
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
    const res = await u.register(username, extra);
    if (res.status !== 200) throw new Error(JSON.stringify(res.body));
    return u;
  }
  /** Closes every undo window, then runs the dispatcher. */
  async function flush() {
    await db.query(`update messages set send_at = now() - interval '1 second' where folder = 'outbox'`);
    return delivery.dispatchDue(ctx);
  }
  /** As if the recovery email had been confirmed from its inbox. */
  const confirmed = (u: User, email: string) => db.query('update users set recovery_email = $2, recovery_email_verified_at = now() where id = $1', [u.id, email]);
  return { ctx, db, app, User, signUp, flush, confirmed, close: async () => { await app.close(); await db.close(); } };
}
