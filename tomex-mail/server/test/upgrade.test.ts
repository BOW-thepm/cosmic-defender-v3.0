/** Upgrading a database that is already in use: every account, message and file must come through unchanged and keep working. */
import assert from 'node:assert/strict';
import { randomUUID, scryptSync } from 'node:crypto';
import { after, test } from 'node:test';
import { PASSWORD } from './helpers.ts'; // sets the environment first
import { buildApp } from '../src/app.ts';
import { migrate, openDatabase } from '../src/db/index.ts';
import { diskStore, sha256 } from '../src/lib/storage.ts';
import { hashToken, normalizeKey } from '../src/lib/crypto.ts';
import { processInbound } from '../src/services/inbound.ts';
import { sweep } from '../src/worker.ts';

const url = process.env.TEST_DATABASE_URL;
if (url) { const { default: pg } = await import('pg'); const c = new pg.Client({ connectionString: url }); await c.connect(); await c.query('drop schema public cascade; create schema public'); await c.end(); }
const db = await openDatabase({ ...(url ? { url } : { memory: true }), upTo: '005_public.sql' });
const blobs = diskStore(), ctx = { db, blobs };
after(() => db.close());

const salt = Buffer.from('0123456789abcdef'), hash = `scrypt$32768$8$1$${salt.toString('base64')}$${scryptSync(PASSWORD, salt, 32, { N: 32768, r: 8, p: 1, maxmem: 2 ** 27 }).toString('base64')}`;
const KEY = 'AAAAA-BBBBB-CCCCC-DDDDD-EEEEE';
const user = async (name: string) => (await db.query(`insert into users (username, username_key, first_name, last_name, password_hash, recovery_key_hash, terms_accepted_at, created_at, signature_html) values ($1,$1,$1,'Old',$2,$3,now(), now() - interval '200 days','<p>Bye</p>') returning id`, [name, hash, hashToken(normalizeKey(KEY))]))[0]!.id as string;
const ada = await user('ada'), ben = await user('ben');
let i = 0;
const message = async (owner: string, folder: string, subject: string, extra: Record<string, unknown> = {}) => {
  const row = { user_id: owner, thread_id: randomUUID(), folder, from_name: 'Zoe', from_address: 'zoe@friend.example', recipients_to: JSON.stringify([{ name: 'Ada', address: 'ada@tomex.com' }]), recipients_text: 'Ada ada@tomex.com', subject, body_html: `<p>${subject} body</p>`, body_text: `${subject} body`, preview: subject, message_id: `<old-${++i}@friend.example>`, date: new Date(Date.now() - (100 - i) * 3_600_000), size_bytes: 100, ...extra };
  const keys = Object.keys(row);
  return (await db.query(`insert into messages (${keys.join(', ')}) values (${keys.map((_, k) => `$${k + 1}`).join(', ')}) returning id`, Object.values(row)))[0]!.id as string;
};
const file = async (owner: string, id: string, name: string, text: string, key?: string) => { key ??= await blobs.put('blob', Buffer.from(text)); await db.query(`insert into attachments (user_id, message_id, filename, content_type, size_bytes, storage_key, scan_status, sha256) values ($1,$2,$3,'text/plain',$4,$5,'clean',$6)`, [owner, id, name, text.length, key, sha256(Buffer.from(text))]); return key; };
const inbox = await message(ada, 'inbox', 'Old letter'), shared = await file(ada, inbox, 'plan.txt', 'the old plan');
await file(ben, await message(ben, 'inbox', 'Same plan'), 'plan.txt', 'the old plan', shared);
for (const f of ['archive', 'spam', 'trash', 'drafts', 'inbox']) await message(ada, f, `Old ${f}`, ['spam', 'trash'].includes(f) ? { trashed_at: new Date() } : {});
const sent = await message(ada, 'sent', 'Old sent', { from_name: 'Ada', from_address: 'ada@tomex.com' });
await file(ada, sent, 'terms.txt', 'old terms');
const outgoing = (recipient: string, status: string, extra = '', values = '') => db.query(`insert into deliveries (user_id, message_id, recipient, route, status${extra}) values ($1,$2,$3,'external',$4${values})`, [ada, sent, recipient, status]);
await outgoing('a@friend.example', 'accepted'); await outgoing('b@friend.example', 'bounced', ', bounced_at', ', now()'); await outgoing('c@friend.example', 'deferred');
await db.query(`insert into labels (user_id, name, color) values ($1,'Family','sea')`, [ada]);
await db.query(`insert into message_labels (message_id, label_id, user_id) select $1, id, user_id from labels`, [inbox]);
// Accepted before the upgrade, not yet filed: it has none of the new details.
const RAW = 'From: Max <max@friend.example>\r\nTo: ada@tomex.com\r\nSubject: Queued before\r\nMessage-ID: <queued@friend.example>\r\n\r\nHello\r\n';
await db.query(`insert into inbound_queue (storage_key, sender, recipients, auth_results, size_bytes, sha256) values ($1,'max@friend.example','{ada@tomex.com}','{"spf":"none","dkim":"none","dmarc":"none"}',$2,$3)`, [await blobs.put('in', Buffer.from(RAW)), RAW.length, sha256(Buffer.from(RAW))]);

const TABLES = ['users', 'messages', 'attachments', 'deliveries', 'labels', 'message_labels', 'inbound_queue', 'settings', 'plans'];
const shot = async () => Object.fromEntries(await Promise.all(TABLES.map(async (n) => [n, (await db.query(`select * from ${n} t order by t::text`))]))) as Record<string, any[]>;
const before = await shot();
await migrate(db);
const after_ = await shot();

test('every row that was there is still there, and nothing in it changed', () => {
  for (const name of TABLES) {
    const same = (rows: any[]) => rows.map((r) => JSON.stringify(Object.fromEntries(Object.keys(before[name]![0] ?? {}).map((k) => [k, r[k]])))).sort();
    const kept = name === 'settings' ? after_[name]!.filter((r) => r.key !== 'flow_limits') : after_[name]!;
    assert.deepEqual(same(kept), same(before[name]!), name);
  }
});

test('old messages get numbers in order of date, and new ones continue from there', async () => {
  const rows = await db.query('select uid, subject from messages where user_id = $1 order by date', [ada]);
  assert.deepEqual(rows.map((r) => Number(r.uid)), rows.map((_, k) => k + 1));
  assert.equal(Number((await db.query('select next_uid from users where id = $1', [ada]))[0]!.next_uid), rows.length + 1);
});

test('old sending records keep their meaning', async () => {
  const rows = await db.query('select recipient, failure, sent_at, queued_at, created_at from deliveries order by recipient');
  assert.deepEqual(rows.map((r) => [r.recipient[0], r.failure, Boolean(r.sent_at)]), [['a', null, true], ['b', 'recipient', false], ['c', null, false]]);
  assert.ok(rows.every((r) => +r.queued_at === +r.created_at));
});

test('people sign in with the password they had, read and download everything, and mail in transit still arrives', async () => {
  const app = await buildApp(ctx), jar = new Map<string, string>(); let key = '';
  const call = async (method: string, path: string, body?: object) => { const r = await app.inject({ method: method as any, url: path, headers: { 'x-tomex': '1', 'user-agent': 'x', cookie: [...jar].map((c) => c.join('=')).join('; '), ...(key ? { 'x-tomex-account': key } : {}) }, ...(body ? { payload: body } : {}) }); for (const c of r.cookies) jar.set(c.name, c.value); return r; };
  const login = await call('POST', '/api/auth/login', { address: 'ada', password: PASSWORD }); assert.equal(login.statusCode, 200); key = login.json().key;
  const open = (await call('GET', `/api/mail/messages/${inbox}`)).json();
  assert.equal(open.subject, 'Old letter'); assert.equal(open.labels.length, 1); assert.deepEqual(open.replyTo, []);
  assert.equal((await call('GET', `/api/mail/attachments/${open.attachments[0].id}`)).body, 'the old plan');
  const whole = await call('GET', `/api/mail/messages/${inbox}/original`);
  assert.deepEqual([whole.statusCode, whole.headers['x-tomex-original']], [200, 'rebuilt'], 'no original was kept then, so it is put back together');
  assert.match(whole.body, /filename="?plan\.txt/);
  const reply = (await call('POST', '/api/mail/drafts', { mode: 'reply', sourceId: inbox })).json();
  assert.equal((await call('GET', `/api/mail/messages/${reply.id}`)).json().to[0].address, 'zoe@friend.example');
  await processInbound(ctx);
  const got = (await call('GET', '/api/mail/messages?folder=inbox')).json().items.find((m: any) => m.subject === 'Queued before');
  assert.ok((await call('GET', `/api/mail/messages/${got.id}/original`)).body.endsWith(RAW));
  await sweep(ctx);
  assert.ok(await blobs.size(shared), 'clean-up after the upgrade removes nothing in use');
  assert.equal((await db.query('select count(*)::int as n from messages where user_id = $1', [ben]))[0]!.n, 1);
  await app.close();
});

test('running it again changes nothing', async () => { const now = await shot(); await migrate(db); assert.deepEqual(await shot(), now); });
