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
  const app = await buildApp(ctx);
  await app.ready();

  class User {
    cookie = '';
    async call(method: string, url: string, body?: unknown, headers: Record<string, string> = {}) {
      const res = await app.inject({ method: method as any, url, headers: { 'x-tomex': '1', cookie: this.cookie, 'user-agent': 'Mozilla/5.0 (Windows NT 10.0) Chrome/130', ...headers }, ...(body !== undefined ? { payload: body as any } : {}) });
      const set = res.cookies.find((c) => c.name === 'tomex');
      if (set) this.cookie = set.value ? `tomex=${set.value}` : '';
      return { status: res.statusCode, body: res.headers['content-type']?.toString().includes('json') ? res.json() : res.body, headers: res.headers };
    }
    get = (url: string) => this.call('GET', url);
    post = (url: string, body: unknown = {}) => this.call('POST', url, body);
    list = async (query = 'folder=inbox') => (await this.get(`/api/mail/messages?${query}`)).body.items as any[];
    recoveryKey = '';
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
  async function signUp(username: string, extra: object = {}) {
    await db.query('delete from rate_limits');
    const u = new User();
    const res = await u.post('/api/auth/register', { firstName: username, lastName: 'Test', username, password: PASSWORD, acceptTerms: true, ...extra });
    if (res.status !== 200) throw new Error(JSON.stringify(res.body));
    u.recoveryKey = res.body.recoveryKey;
    return u;
  }
  /** Closes every undo window, then runs the dispatcher. */
  async function flush() {
    await db.query(`update messages set send_at = now() - interval '1 second' where folder = 'outbox'`);
    return delivery.dispatchDue(ctx);
  }
  return { ctx, db, app, User, signUp, flush, close: async () => { await app.close(); await db.close(); } };
}
