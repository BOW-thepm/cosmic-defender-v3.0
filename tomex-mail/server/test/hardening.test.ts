/** The checks asked for before any outside provider is connected: stored files, what reaches the logs, and mail that poses as Tomex.
 *  All mail here is simulated on this machine with invented senders. No outside provider is involved. */
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { createServer, type Socket } from 'node:net';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { SMTPServer } from 'smtp-server';
import { boot, config, delivery } from './helpers.ts';
import { sha256, s3Store } from '../src/lib/storage.ts';
import { brief } from '../src/lib/errors.ts';
import { deliverLocal, findMailbox } from '../src/services/delivery.ts';
import * as ops from '../src/services/operations.ts';
import { scanDue } from '../src/services/scanning.ts';
import { posesAsUs, spamScore } from '../src/services/spam.ts';
import { beat } from '../src/services/status.ts';

const t = await boot();
const { db, ctx } = t;
const blobs = { ...ctx.blobs };
const owner = await t.signUp('boss.lady');
await ops.setOperationsMailbox(db, 'Test', 'boss.lady');

const relayed: { to: string; text: string }[] = [];
const sink = new SMTPServer({ authOptional: true, disabledCommands: ['AUTH', 'STARTTLS'],
  onData(s, session, done) { let raw = ''; s.on('data', (c) => (raw += c)); s.on('end', () => { relayed.push({ to: session.envelope.rcptTo[0]!.address, text: raw.replace(/=\r\n/g, '').replace(/=3D/g, '=') }); done(); }); } });
const sinkPort = await new Promise<number>((ok) => { const l = sink.listen(0, '127.0.0.1', () => ok((l.address() as any).port)); });
const outgoing = async (on: boolean) => { delivery.resetRelay(); (config.outbound as any).smtpUrl = on ? `smtp://127.0.0.1:${sinkPort}` : undefined; await beat(db, 'worker'); };
const clamd = createServer((s: Socket) => {
  const got: Buffer[] = []; s.on('error', () => {});
  s.on('data', (d) => { got.push(d); const all = Buffer.concat(got); if (all.toString().startsWith('zVERSION')) return s.end('ClamAV 1.0/1/today\0'); if (all.subarray(-4).equals(Buffer.alloc(4))) s.end(all.includes('VIRUS') ? 'stream: Test.Virus FOUND\0' : 'stream: OK\0'); });
});
await new Promise<void>((r) => clamd.listen(0, '127.0.0.1', r));
const scanning = (on: boolean) => { (config as any).clamd = on ? { host: '127.0.0.1', port: (clamd.address() as any).port } : undefined; };
after(async () => { delivery.resetRelay(); await new Promise<void>((r) => sink.close(() => r())); clamd.close(); await t.close(); });

let n = 0;
const make = async () => { const name = `person${++n}`; return Object.assign(await t.signUp(name), { address: `${name}@tomex.com` }); };
const subjects = async (u: { list: (q?: string) => Promise<any[]> }, folder = 'inbox') => (await u.list(`folder=${folder}`)).map((m) => m.subject);
const lastAudit = async (action: string) => (await db.query('select * from audit_log where action = $1 order by id desc limit 1', [action]))[0]!;
const arrive = async (to: string, subject: string, files: any[] = []) => deliverLocal(db, (await findMailbox(db, to))!, { from: { name: 'Zoe', address: 'zoe@friend.example' }, to: [], cc: [], subject, html: '<p>Hi</p>', text: 'Hi', messageId: `<${Math.random()}@friend.example>`, files });
const row = async (id: string) => (await db.query('select * from attachments where id = $1', [id]))[0]!;
/** A message with one checked file, and that file's id. */
async function withFile(u: { list: (q?: string) => Promise<any[]>; get: (url: string) => Promise<any>; address: string }, text: string, subject: string) {
  const data = Buffer.from(text), key = await ctx.blobs.put('blob', data);
  await arrive(u.address, subject, [{ filename: 'terms.pdf', contentType: 'application/pdf', size: data.length, storageKey: key, scan: 'clean', sha256: sha256(data) }]);
  const m = (await u.list()).find((x) => x.subject === subject)!;
  return { key, url: `/api/mail/attachments/${(await u.get(`/api/mail/messages/${m.id}`)).body.attachments[0].id}`, id: (await u.get(`/api/mail/messages/${m.id}`)).body.attachments[0].id as string };
}
/** Changes what storage holds under a key, as someone with a stolen storage key could. */
const swapped = new Map<string, Buffer>();
const tamper = (key: string, text: string) => { swapped.set(key, Buffer.from(text)); ctx.blobs.get = async (k) => swapped.get(k) ?? blobs.get(k); };
const restore = () => { swapped.clear(); ctx.blobs.get = blobs.get; };

test('a file replaced in storage is never delivered: it is locked, recorded, and its owner and the operators are told once', async () => {
  const u = await make(), { key, url, id } = await withFile(u, 'pay account 111', 'Terms');
  const good = await u.get(url);
  assert.deepEqual([good.status, good.headers['cache-control'], good.headers['content-length']], [200, 'private, no-store', '15']);
  assert.equal(good.headers['repr-digest'], `sha-256=:${Buffer.from(sha256(Buffer.from('pay account 111')), 'hex').toString('base64')}:`);
  tamper(key, 'pay account 999');
  try {
    const bad = await u.get(url);
    assert.deepEqual([bad.status, bad.body.error.code], [409, 'damaged']);
    assert.ok(!JSON.stringify(bad.body).includes('999'));
    assert.equal((await u.get(url)).status, 409);
    assert.equal((await row(id)).scan_status, 'damaged');
    assert.equal((await subjects(owner)).filter((s) => s === 'A stored file was changed or damaged').length, 1);
    assert.equal((await subjects(u)).filter((s) => s === 'A file in your mailbox was locked').length, 1);
    const entry = await lastAudit('Locked a damaged file');
    assert.equal(entry.target, u.address); assert.doesNotMatch(entry.detail, /terms\.pdf|zoe/, 'the log names no file and no sender');
    assert.equal((await ops.status(db)).files.damaged, 1);
    await scanDue(ctx, 50); assert.equal((await row(id)).scan_status, 'damaged', 'a new scan can’t bless the changed bytes');
  } finally { restore(); }
  assert.equal((await u.get(url)).status, 409, 'locked until it has been checked again');
  await db.query('update attachments set next_scan_at = now() where id = $1', [id]);
  await scanDue(ctx, 50);
  assert.equal((await u.get(url)).status, 200, 'the right bytes, restored from a backup, unlock it');
});

test('what was verified is what is sent: a swap during or after the check changes nothing', async () => {
  const u = await make(), { key, url } = await withFile(u, 'original words', 'Race');
  let reads = 0;
  ctx.blobs.get = async (k) => { if (k === key && reads++ > 0) return Buffer.from('replaced words'); return blobs.get(k); };
  try {
    const res = await u.get(url);
    assert.deepEqual([res.status, res.raw, reads], [200, 'original words', 1], 'storage is read once, and those bytes are both checked and sent');
    reads = 0;
    // The first read arrives damaged and the second is right: a bad transfer, not a bad file.
    ctx.blobs.get = async (k) => (k === key && reads++ === 0 ? Buffer.from('original wor') : blobs.get(k));
    assert.deepEqual([(await u.get(url)).raw, reads], ['original words', 2]);
  } finally { restore(); }
});

test('no route hands out a link to storage, whatever kind of storage it is', async () => {
  const s3 = s3Store({ endpoint: 'https://s3.example', region: 'x', bucket: 'files', accessKeyId: 'a', secretAccessKey: 'b' } as any);
  assert.deepEqual(Object.keys(s3.direct!), ['upload']);
  const u = await make(), { url } = await withFile(u, 'words', 'Links');
  ctx.blobs.direct = s3.direct;
  try { const res = await u.get(url); assert.deepEqual([res.status, res.headers.location, res.raw], [200, undefined, 'words']); } finally { delete ctx.blobs.direct; }
});

test('files with no recorded hash, or that storage can’t find, are refused without being called damaged', async () => {
  const u = await make(), { url, id } = await withFile(u, 'words', 'Unproven');
  await db.query('update attachments set sha256 = null where id = $1', [id]);
  assert.equal((await u.get(url)).status, 503);
  assert.equal((await row(id)).scan_status, 'clean');
  await db.query('update attachments set sha256 = $2 where id = $1', [id, sha256(Buffer.from('words'))]);
  ctx.blobs.get = async () => { throw new Error('Storage answered 404 to GET'); };
  try { assert.equal((await u.get(url)).body.error.code, 'storage'); } finally { restore(); }
  assert.equal((await u.get(url)).status, 200);
});

test('large files arrive whole, in pieces', async () => {
  const u = await make(), big = 'tomex '.repeat(1_200_000), { url } = await withFile(u, big, 'Big');
  const res = await u.get(url);
  assert.equal(Number(res.headers['content-length']), big.length); assert.ok(res.raw === big);
});

test('scanning and quarantine work as before, and a changed file can’t be sent or forwarded', async () => {
  scanning(true);
  try {
    const u = await make(), waiting = await ctx.blobs.put('up', Buffer.from('VIRUS inside')), fine = await ctx.blobs.put('up', Buffer.from('good'));
    await arrive(u.address, 'Two', [['bad.pdf', waiting, 12], ['ok.pdf', fine, 4]].map(([filename, storageKey, size]) => ({ filename, contentType: 'application/pdf', size, storageKey, scan: 'pending' })));
    const m = (await u.list()).find((x) => x.subject === 'Two')!, files = (await u.get(`/api/mail/messages/${m.id}`)).body.attachments;
    for (const f of files) assert.equal((await u.get(`/api/mail/attachments/${f.id}`)).status, 423, 'nothing opens before it is checked');
    await scanDue(ctx, 50);
    const by = (name: string) => files.find((f: any) => f.filename === name).id;
    assert.equal((await u.get(`/api/mail/attachments/${by('bad.pdf')}`)).status, 410);
    assert.equal((await db.query('select 1 from quarantine where user_id = $1', [u.id])).length, 1);
    assert.equal((await u.get(`/api/mail/attachments/${by('ok.pdf')}`)).raw, 'good');

    const { id, key } = await withFile(u, 'contract', 'To forward');
    const from = (await u.list()).find((x) => x.subject === 'To forward')!;
    const { body: draft } = await u.post('/api/mail/drafts', { mode: 'forward', sourceId: from.id, to: [{ name: '', address: 'boss.lady@tomex.com' }] });
    await u.post(`/api/mail/drafts/${draft.id}/send`);
    tamper(key, 'CONTRACT');
    assert.equal((await u.get(`/api/mail/attachments/${id}`)).status, 409);
    assert.equal(await t.flush(), 0, 'the forwarded copy shares the bytes, so it is held back too');
    restore();
    assert.ok((await subjects(u, 'drafts')).some((s) => s.includes('To forward')));
    assert.ok((await subjects(u)).some((s) => s.startsWith('Not sent:')));
    assert.equal((await u.post(`/api/mail/drafts/${draft.id}/send`)).body.error.code, 'damaged');
  } finally { restore(); scanning(false); }
});


test('no link or token reaches the application’s output', async () => {
  const lines: string[] = [], keep = { info: console.info, error: console.error, log: console.log, warn: console.warn };
  for (const k of ['info', 'error', 'log', 'warn'] as const) console[k] = (...a: unknown[]) => { lines.push(a.map(String).join(' ')); };
  const file = join(config.dataDir, 'dev-mail.txt');
  try {
    await outgoing(false);
    const u = await make(); await t.confirmed(u, 'me@friend.example');
    await new t.User().post('/api/auth/recover/request', { address: u.address });
    await delivery.deliverExternal(ctx);
    const token = readFileSync(file, 'utf8').match(/\/recover#token=([\w-]{43})/)![1]!;
    const query = db.query; // an error halfway through using a link
    (db as any).query = async (sql: string, p?: unknown[]) => { if (/password_reset/.test(sql)) throw Object.assign(new Error('gone'), { code: '57P01', detail: `Failing row contains (${token})` }); return query(sql, p); };
    try { assert.equal((await new t.User().post('/api/auth/recover/token', { token, password: 'a-new-long-phrase' })).status, 500); } finally { (db as any).query = query; }
    const out = lines.join('\n');
    assert.match(out, /\[dev\] Outside delivery is off/); assert.match(out, /gone/);
    assert.ok(!out.includes(token)); assert.doesNotMatch(out, /token=|Failing row/);
  } finally { Object.assign(console, keep); }
  assert.match(readFileSync(file, 'utf8'), /\/recover#token=[\w-]{43}/, 'a developer still finds it in a private file');
  assert.ok(existsSync(file) && !brief(Object.assign(new Error('x'), { detail: 'secret' })).includes('secret'));
});


test('outside mail that poses as Tomex, or shows one of our addresses as its name, goes to Spam', () => {
  for (const name of ['Tomex Security', 'TOMEX', '“Tomex” support', 'boss@tomex.com', 'Ｔomex Mail', 'boss＠tomex.com']) assert.ok(posesAsUs(name), name);
  for (const name of ['Zoe', 'Automex Ltd', 'Zoe at Friend']) assert.ok(!posesAsUs(name), name);
  const mail = (name: string, verified: string | null) => spamScore({ from: { name }, subject: 'Hello', text: 'Hi', html: '<p>Hi</p>', attachments: [], auth: { spf: 'pass', dkim: 'pass', dmarc: 'pass', verified } });
  assert.ok(mail('Tomex Security', 'crook.example') >= 5, 'even with a valid signature from its own domain');
  assert.equal(mail('Zoe', 'friend.example'), 0); assert.equal(mail('Tomex Security', 'tomex.com'), 0);
});
