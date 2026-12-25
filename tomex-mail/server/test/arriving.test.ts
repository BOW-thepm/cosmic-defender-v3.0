/** Production readiness, what strangers send and what operators see: memory, floods, crashes, recovery, health checks and alerts.
 *  All mail here is simulated on this machine with invented senders. No outside provider is involved. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { createServer as http } from 'node:http';
import { connect, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { connect as tlsConnect } from 'node:tls';
import nodemailer from 'nodemailer';
import { boot, config } from './helpers.ts';
import { Budget } from '../src/lib/budget.ts';
import { certificate, refreshCertificate } from '../src/lib/certificate.ts';
import { clearFaults, fault, log } from '../src/lib/log.ts';
import { sha256 } from '../src/lib/storage.ts';
import { spoolRoom } from '../src/lib/spool.ts';
import { problems, watch } from '../src/services/health.ts';
import { inboundServer, processInbound } from '../src/services/inbound.ts';
import * as ops from '../src/services/operations.ts';
import { beat, mailStatus } from '../src/services/status.ts';
import { sweep } from '../src/worker.ts';

const t = await boot();
const { db, ctx } = t;
const blobs = { ...ctx.blobs };
const mx = inboundServer(ctx, async () => { throw Object.assign(new Error('none'), { code: 'ENOTFOUND' }); });
const mxPort = await new Promise<number>((ok) => { const l = mx.listen(0, '127.0.0.1', () => ok((l.address() as any).port)); });
after(async () => { await new Promise<void>((r) => mx.close(() => r())); await t.close(); });
const client = nodemailer.createTransport({ host: '127.0.0.1', port: mxPort, ignoreTLS: true } as any);
const send = (to: string, subject = 'Hello', extra: object = {}) => client.sendMail({ from: 'zoe@friend.example', to, subject, text: 'Hello', ...extra });
let n = 0;
const make = async () => Object.assign(await t.signUp(`person${++n}`), { address: `person${n}@tomex.com` });
const settled = async (ok: () => boolean) => { for (let i = 0; i < 100 && !ok(); i++) await new Promise((r) => setTimeout(r, 50)); };

/** A bare connection, for doing what a mail program wouldn't. */
class Raw {
  socket: Socket; text = ''; closed = false;
  constructor(host = '127.0.0.1') { this.socket = connect({ port: mxPort, host: '127.0.0.1', localAddress: host }); this.socket.on('data', (d) => (this.text += d)).on('close', () => { this.closed = true; }).on('error', () => {}); }
  async reply() { const lines = () => this.text.split('\r\n').slice(0, -1); for (let i = 0; i < 400 && !this.closed; i++) { if (/^\d{3} /.test(lines().at(-1) ?? '')) break; await new Promise((r) => setTimeout(r, 10)); } const all = lines().at(-1) ?? ''; this.text = ''; return all; }
  async say(line: string) { this.text = ''; this.socket.write(`${line}\r\n`); return this.reply(); }
  async open(to: string) { const hi = await this.reply(); if (!hi.startsWith('220')) return hi; await this.say('EHLO x.example'); await this.say('MAIL FROM:<zoe@friend.example>'); await this.say(`RCPT TO:<${to}>`); return this.say('DATA'); }
  async pour(megabytes: number) { const block = Buffer.from(`${'x'.repeat(1022)}\r\n`.repeat(1024)); for (let i = 0; i < megabytes && !this.closed; i++) if (!this.socket.write(block)) await new Promise<void>((r) => { this.socket.once('drain', r); this.socket.once('close', () => r()); }); }
}

// --- 5. Memory ---

test('5. ten unfinished 25 MB messages take disk, not memory, and leave nothing behind', async () => {
  const u = await make(), held = () => { const m = process.memoryUsage(); return (m.arrayBuffers + m.heapUsed) / 1e6; };
  const all = Array.from({ length: 10 }, () => new Raw()), before = held();
  for (const r of all) assert.match(await r.open(u.address), /^354/);
  await Promise.all(all.map((r) => r.pour(25)));
  await settled(() => spoolRoom.used > 240e6);
  assert.ok(spoolRoom.used > 240e6, `${Math.round(spoolRoom.used / 1e6)} MB waiting`);
  const grown = held() - before;
  assert.ok(grown < 60, `memory grew by ${Math.round(grown)} MB while 250 MB waited`);
  for (const r of all) r.socket.destroy();
  await settled(() => spoolRoom.used === 0);
  assert.equal(spoolRoom.used, 0, 'all of it is given back when they hang up');
  await send(u.address, 'After the crowd'); await processInbound(ctx);
  assert.ok((await u.list()).some((m) => m.subject === 'After the crowd'));
});

test('5. one network gets ten connections at a time, and others are still answered', async () => {
  const mine = Array.from({ length: 12 }, () => new Raw('127.0.0.2'));
  const hello = await Promise.all(mine.map((r) => r.reply()));
  assert.equal(hello.filter((h) => h.startsWith('220')).length, 10); assert.equal(hello.filter((h) => h.startsWith('421')).length, 2);
  const other = new Raw('127.0.0.3'); assert.match(await other.reply(), /^220/); other.socket.destroy();
  for (const r of mine) r.socket.destroy();
  await new Promise((r) => setTimeout(r, 200));
  const again = new Raw('127.0.0.2'); assert.match(await again.reply(), /^220/, 'closing one frees its place'); again.socket.destroy();
});

test('5. with no room left a message is asked to come back, never cut short or half kept', async () => {
  const u = await make(), taken = spoolRoom.total - 200_000;
  for (let i = 0; i < 4; i++) assert.ok(spoolRoom.tryTake(Math.floor(taken / 4), `other${i}`));
  await assert.rejects(send(u.address, 'No room', { text: 'x'.repeat(900_000) }), (e: any) => e.responseCode === 451);
  assert.equal((await db.query('select 1 from inbound_queue')).length, 0);
  for (let i = 0; i < 4; i++) spoolRoom.give(Math.floor(taken / 4), `other${i}`);
  await send(u.address, 'Room again', { text: 'x'.repeat(900_000) }); await processInbound(ctx);
  assert.ok((await u.list()).some((m) => m.subject === 'Room again'));
});

test('5. the memory budget: nobody takes more than a quarter, waiting is in turn, and failures give their share back', async () => {
  const b = new Budget(100);
  assert.ok(b.tryTake(25, 'a')); assert.ok(!b.tryTake(1, 'a')); assert.ok(b.tryTake(25, 'b')); b.give(25, 'a'); b.give(25, 'b');
  let now = 0, most = 0; const order: number[] = [];
  await Promise.all(Array.from({ length: 12 }, (_, i) => b.run(40, async () => { most = Math.max(most, ++now); order.push(i); await new Promise((r) => setTimeout(r, 5)); now--; if (i % 3 === 0) throw new Error('x'); }).catch(() => {})));
  assert.equal(most, 2); assert.deepEqual(order, [...order].sort((x, y) => x - y)); assert.equal(b.used, 0);
  await b.run(1000, async () => assert.equal(b.used, 100, 'something bigger than everything runs alone'));
  await assert.rejects(b.run(100, () => b.run(50, async () => {}, 20)), /No room/); assert.equal(b.used, 0);
});

test('5. large messages from many senders at once all arrive whole', async () => {
  const u = await make(), body = (i: number) => `${i}`.repeat(3_000_000);
  await Promise.all([1, 2, 3, 4, 5, 6].map((i) => send(u.address, `Large ${i}`, { text: 'see file', attachments: [{ filename: `${i}.txt`, content: body(i) }] })));
  while (await processInbound(ctx)) { /* all of them */ }
  const files = await db.query('select filename, storage_key, size_bytes from attachments where user_id = $1 order by filename', [u.id]);
  assert.equal(files.length, 6);
  for (const [i, f] of files.entries()) assert.equal(sha256(await blobs.get(f.storage_key)), sha256(Buffer.from(body(i + 1))));
});

// --- 6. Floods ---

test('6. a flood into one mailbox is slowed for it alone, answered as temporary, and doesn’t outlast the hour', async () => {
  const [victim, other] = [await make(), await make()];
  await ops.setLimit(db, 'Test', 'mailbox_network', 20, 'Test');
  const pool = nodemailer.createTransport({ host: '127.0.0.1', port: mxPort, ignoreTLS: true, pool: true, maxConnections: 5, maxMessages: 1000 } as any);
  const out = await Promise.allSettled(Array.from({ length: 60 }, (_, i) => pool.sendMail({ from: 'flood@crook.example', to: victim.address, subject: `Flood ${i}`, text: 'x' }))); pool.close();
  const refused = out.filter((r) => r.status === 'rejected') as PromiseRejectedResult[];
  assert.equal(out.length - refused.length, 20, 'exactly the limit, however many arrive together');
  assert.ok(refused.every((r) => [452, 451].includes(r.reason.responseCode)), 'an honest sender would try again');
  await send(other.address, 'Untouched');
  assert.ok((await problems(db)).some((p) => p.key === 'mailbox_flood'));
  assert.ok((await db.query(`select 1 from inbound_log where outcome = 'deferred' and mailbox_id = $1`, [victim.id])).length <= 2, 'the log holds a count, not sixty lines');
  await db.query(`update rate_limits set resets_at = now() - interval '1 second'`);
  await send(victim.address, 'An hour later');
  while (await processInbound(ctx)) { /* all */ }
  assert.ok((await victim.list()).some((m) => m.subject === 'An hour later'));
  await ops.setLimit(db, 'Test', 'mailbox_network', 100, 'Test');
});

test('6. senders everywhere together, and megabytes, are limited too, and asking alone uses nothing up', async () => {
  const u = await make(); await ops.setLimit(db, 'Test', 'mailbox', 3, 'Test');
  for (let i = 0; i < 30; i++) { const r = new Raw(); await r.reply(); await r.say('EHLO x'); await r.say('MAIL FROM:<a@friend.example>'); assert.match(await r.say(`RCPT TO:<${u.address}>`), /^250/); r.socket.destroy(); }
  for (let i = 0; i < 3; i++) await send(u.address);
  await assert.rejects(send(u.address), (e: any) => e.responseCode === 452);
  await ops.setLimit(db, 'Test', 'mailbox', 500, 'Test'); await ops.setLimit(db, 'Test', 'mailbox_mb', 6, 'Test');
  await assert.rejects(send(u.address, 'Heavy', { text: 'x'.repeat(5_000_000) }), (e: any) => e.responseCode === 452);
  await ops.setLimit(db, 'Test', 'mailbox_mb', 500, 'Test');
});

test('6. a message for two people is refused whole when one is over the limit, and the other loses nothing', async () => {
  const [full, fine] = [await make(), await make()]; await db.query('delete from rate_limits');
  await ops.setLimit(db, 'Test', 'mailbox', 1, 'Test'); await send(full.address, 'Fills it');
  await db.query('delete from inbound_queue');
  const count = async (u: { id: string }) => (await db.query('select count from rate_limits where key = $1', [`mail-to:${u.id}`]))[0]?.count ?? 0;
  const raced = new Raw(); await raced.reply(); await raced.say('EHLO x'); await db.query('update rate_limits set count = 0 where key = $1', [`mail-to:${full.id}`]);
  await raced.say('MAIL FROM:<a@friend.example>'); await raced.say(`RCPT TO:<${full.address}>`); await raced.say(`RCPT TO:<${fine.address}>`); await raced.say('DATA');
  await db.query('update rate_limits set count = 1 where key = $1', [`mail-to:${full.id}`]); // someone else got there first
  assert.match(await raced.say('Subject: both\r\n\r\nx\r\n.'), /^452/); raced.socket.destroy();
  assert.equal(await count(fine), 0); assert.equal((await db.query('select 1 from inbound_queue')).length, 0);
  await ops.setLimit(db, 'Test', 'mailbox', 500, 'Test');
});

test('6. guessing addresses on one connection ends it', async () => {
  await db.query('delete from rate_limits');
  const r = new Raw(); await r.reply(); await r.say('EHLO x'); await r.say('MAIL FROM:<a@friend.example>');
  let answered = 0, last = '';
  for (let i = 0; i < 400 && !r.closed; i++) { last = await r.say(`RCPT TO:<guess${i}@tomex.com>`); if (last.startsWith('550')) answered++; else break; }
  assert.equal(answered, 10); assert.match(last, /^421/); await settled(() => r.closed); assert.ok(r.closed);
  await db.query('delete from rate_limits');
});

// --- Failure and recovery ---

test('a message that brings the worker down is set aside after five times, and never takes others with it', async () => {
  const u = await make(); await send(u.address, 'Poison'); await send(u.address, 'Bystander');
  const [{ id }] = await db.query('select id from inbound_queue order by created_at limit 1') as any;
  // As if the process had died while working on both: claimed, never finished, lease over.
  await db.query(`update inbound_queue set unfinished = 1, attempts = 1, next_attempt_at = now() - interval '1 minute'`);
  await db.query(`update inbound_queue set unfinished = 5 where id = $1`, [id]);
  assert.equal(await processInbound(ctx), 1, 'one at a time');
  assert.ok((await u.list()).some((m) => m.subject === 'Bystander'));
  const [left] = await db.query('select * from inbound_queue where id = $1', [id]);
  assert.equal(left!.status, 'failed'); assert.ok(await blobs.size(left!.storage_key), 'kept, not lost');
  assert.ok((await problems(db)).some((p) => p.key === 'incoming_set_aside'));
  await ops.retryQueues(db, 'Test'); await processInbound(ctx);
  assert.ok((await u.list()).some((m) => m.subject === 'Poison'), 'an operator can try it again');
});

test('an ordinary failure isn’t mistaken for a crash', async () => {
  const u = await make(); await send(u.address, 'Slow storage');
  ctx.blobs.get = async () => { throw new Error('storage is down'); };
  for (let i = 0; i < 8; i++) { await db.query('update inbound_queue set next_attempt_at = now()'); await processInbound(ctx); }
  ctx.blobs.get = blobs.get;
  const [q] = await db.query('select status, attempts, unfinished from inbound_queue');
  assert.deepEqual(q, { status: 'queued', attempts: 8, unfinished: 0 });
  await db.query('update inbound_queue set next_attempt_at = now()'); await processInbound(ctx);
  assert.equal((await u.list()).filter((m) => m.subject === 'Slow storage').length, 1);
});

test('two workers at once file every message exactly once, and unused files are cleared', async () => {
  const u = await make(); for (let i = 0; i < 12; i++) await send(u.address, `Shared ${i}`);
  await Promise.all([1, 2, 3].map(async () => { while (await processInbound(ctx)) { /* until empty */ } }));
  const subjects = (await u.list()).map((m) => m.subject).filter((s) => s.startsWith('Shared'));
  assert.equal(subjects.length, 12); assert.equal(new Set(subjects).size, 12);
  assert.equal((await db.query('select count(distinct original_id)::int as n from messages where user_id = $1 and original_id is not null', [u.id]))[0]!.n, 12);
  await sweep(ctx);
  assert.equal((await db.query(`select 1 from blob_garbage where storage_key like 'in/%'`)).length, 0);
});

test('a failure while filing leaves no half message: no original, no file, no copy', async () => {
  const [a, b] = [await make(), await make()]; await send(`${a.address}, ${b.address}`, 'All or nothing');
  const before = (await db.query('select count(*)::int as n from originals'))[0]!.n, tx = db.tx;
  let hit = false;
  (db as any).tx = (work: any) => tx((q) => work({ query: async (s: string, p?: unknown[]) => { if (/delete from inbound_queue/.test(s)) { hit = true; throw new Error('connection lost'); } return q.query(s, p); } }));
  await processInbound(ctx); (db as any).tx = tx;
  assert.ok(hit); assert.equal((await db.query('select count(*)::int as n from originals'))[0]!.n, before);
  assert.ok(!(await a.list()).some((m) => m.subject === 'All or nothing'));
  await db.query('update inbound_queue set next_attempt_at = now()'); await processInbound(ctx);
  for (const u of [a, b]) assert.equal((await u.list()).filter((m) => m.subject === 'All or nothing').length, 1);
});

// --- 8. Health and alerts ---

const hook: any[] = []; let hookStatus = 200;
const receiver = http((req, res) => { let s = ''; req.on('data', (d) => (s += d)); req.on('end', () => { hook.push(JSON.parse(s)); res.writeHead(hookStatus).end(); }); });
await new Promise<void>((r) => receiver.listen(0, '127.0.0.1', r)); after(() => receiver.close());

test('8. an alert says what is wrong and what to do, reaches the operators once, reminds after a day, and says when it is over', async () => {
  clearFaults(); const boss = await t.signUp('boss.lady'); await ops.setOperationsMailbox(db, 'Test', 'boss.lady');
  (config as any).alertWebhook = `http://127.0.0.1:${(receiver.address() as any).port}/hook`;
  await beat(db, 'worker'); await watch(db);
  hook.length = 0;
  // The worker's last note is five minutes old: written and signed as it would have been then.
  const query = db.query; (db as any).query = async (s: string, p?: unknown[]) => s.includes('clock_timestamp()') ? [{ now: Date.now() / 1000 - 300 }] : query(s, p);
  await beat(db, 'worker'); (db as any).query = query;
  assert.equal((await mailStatus(db)).worker, 'down');
  await watch(db); await watch(db);
  const alerts = hook.flatMap((h) => h.alerts).filter((a) => a.key === 'worker_down');
  assert.equal(alerts.length, 1); assert.equal(alerts[0].level, 'urgent'); assert.match(alerts[0].advice, /docker compose/); assert.match(hook[0].text, /What to do/);
  assert.equal((await boss.list()).filter((m) => m.subject === 'Urgent: The mail worker has stopped').length, 1);
  const health = await new t.User().get('/api/health/mail');
  assert.equal(health.status, 503); assert.deepEqual(health.body, { ok: false, problems: ['worker', 'alert'] });
  await db.query(`update alerts set told_at = now() - interval '25 hours' where key = 'worker_down'`); await watch(db);
  assert.equal(hook.flatMap((h) => h.alerts).filter((a) => a.key === 'worker_down').length, 2, 'reminded');
  await beat(db, 'worker'); await watch(db);
  assert.ok(hook.at(-1).alerts.some((a: any) => a.key === 'worker_down' && a.state === 'over'));
  assert.deepEqual([(await new t.User().get('/api/health/mail')).body, (await new t.User().get('/api/health')).body], [{ ok: true }, { ok: true }]);
});

test('8. trouble in any part raises its own alert', async () => {
  const keys = async () => (await problems(db)).map((p) => p.key);
  const u = await make();
  await db.query(`insert into deliveries (user_id, recipient, route, status, failure, fault, service_failures, next_attempt_at) values ($1,'x@friend.example','external','deferred','service','535 Bad credentials',3, now() + interval '1 hour')`, [u.id]);
  const relay = (await problems(db)).find((p) => p.key === 'relay_failing')!;
  assert.match(relay.detail, /535 Bad credentials/); await db.query(`delete from deliveries where user_id = $1`, [u.id]);
  for (let i = 0; i < 6; i++) fault('storage', new Error('refused')); await beat(db, 'worker');
  assert.ok((await keys()).includes('failing_storage')); clearFaults(); await beat(db, 'worker'); assert.ok(!(await keys()).includes('failing_storage'));
  (config as any).clamd = { host: '127.0.0.1', port: 1 }; await beat(db, 'worker'); assert.ok((await keys()).includes('scanner_down')); (config as any).clamd = undefined; await beat(db, 'worker');
  await db.query(`insert into abuse_reports (reporter_id, sender, subject, reason, note, created_at) values ($1,'x@y.example','','spam','', now() - interval '3 days')`, [u.id]);
  assert.ok((await keys()).includes('reports_waiting')); await db.query('delete from abuse_reports');
  assert.ok((await problems(db)).every((p) => p.advice.length > 20 && !/@friend|person\d/.test(p.detail)), 'each says what to do and names nobody');
});

test('8. a failing web request is logged as one structured line, counted, and shown to nobody', async () => {
  const u = await make(), lines: string[] = [], error = console.error, query = db.query;
  console.error = (s: string) => { lines.push(s); };
  (db as any).query = async (s: string, p?: unknown[]) => { if (/select folder, count/.test(s)) throw Object.assign(new Error('deadlock'), { code: '40P01', detail: 'Failing row contains (private text)' }); return query(s, p); };
  for (let i = 0; i < 10; i++) assert.equal((await u.get('/api/mail/counts?secret=1')).body.error.code, 'server');
  (db as any).query = query; console.error = error; await new Promise((r) => setTimeout(r, 50));
  const line = JSON.parse(lines[0]!);
  assert.deepEqual([line.level, line.event, line.route, line.method], ['error', 'api_failed', '/api/mail/counts', 'GET']);
  assert.match(line.error, /40P01.*deadlock/s); assert.doesNotMatch(lines.join(), /private text|secret=1/);
  assert.ok((await problems(db)).some((p) => p.key === 'website_errors'));
  await db.query('delete from rate_limits');
});

test('8. a broken webhook doesn’t stop alerts reaching the mailbox, and its address stays out of the log', async () => {
  hookStatus = 500; const lines: string[] = [], error = console.error; console.error = (s: string) => { lines.push(s); };
  await db.query(`insert into inbound_queue (storage_key, sender, recipients, auth_results, size_bytes, status) values ('in/00000000-0000-4000-8000-000000000001','','{}','{}',1,'failed')`);
  await watch(db); console.error = error; hookStatus = 200;
  assert.ok(lines.some((l) => l.includes('alerts_failed'))); assert.ok(!lines.some((l) => l.includes('/hook')));
  assert.ok((await db.query(`select 1 from messages where subject = 'Urgent: Received mail could not be filed'`)).length);
  await db.query('delete from inbound_queue'); log('info', 'test_done');
});

test('8. a renewed certificate is picked up without a restart, a broken one is ignored, and one that is ending is announced', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'tomex-cert-')), pair = (name: string, days: number) => execFileSync('openssl', ['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes', '-subj', `/CN=${name}`, '-days', String(days), '-keyout', join(dir, 'key.pem'), '-out', join(dir, 'cert.pem')], { stdio: 'ignore' });
  pair('first.example', 5); Object.assign(config.inbound, { tlsCertFile: join(dir, 'cert.pem'), tlsKeyFile: join(dir, 'key.pem'), port: 25 });
  const server = inboundServer(ctx); let cert = certificate();
  const port = await new Promise<number>((ok) => { const l = server.listen(0, '127.0.0.1', () => ok((l.address() as any).port)); });
  const seen = () => new Promise<string>((ok, fail) => { const s = connect(port, '127.0.0.1'); let step = 0; s.on('error', fail); s.on('data', () => { step++; if (step === 1) s.write('EHLO x\r\n'); else if (step === 2) s.write('STARTTLS\r\n'); else { s.removeAllListeners('data'); const tls = tlsConnect({ socket: s, rejectUnauthorized: false }, () => { ok(String(tls.getPeerCertificate().subject.CN)); tls.destroy(); }); tls.on('error', () => {}); } }); });
  assert.equal(await seen(), 'first.example');
  await beat(db, 'smtp'); assert.ok((await problems(db)).some((p) => p.key === 'certificate' && p.level === 'warning'));
  pair('second.example', 90); cert = refreshCertificate(server, cert); assert.equal(await seen(), 'second.example');
  writeFileSync(join(dir, 'cert.pem'), 'half written'); cert = refreshCertificate(server, cert); assert.equal(await seen(), 'second.example');
  await new Promise<void>((r) => server.close(() => r())); Object.assign(config.inbound, { tlsCertFile: undefined, tlsKeyFile: undefined, port: undefined }); await db.query(`delete from service_status where role = 'smtp'`);
});

test('production won’t start without its domain', () => {
  const start = (env: object) => { try { execFileSync(process.execPath, ['--input-type=module', '-e', `import('${join(import.meta.dirname, '../src/config.ts')}').then((c) => c.assertDomain())`], { env: { PATH: process.env.PATH, NODE_ENV: 'production', APP_SECRET: 'x'.repeat(40), INTERNAL_SECRET: 'y'.repeat(40), DATABASE_URL: 'postgres://x', APP_ORIGIN: 'https://x.example', ...env } as any, stdio: 'pipe' }); return 'ok'; } catch (e: any) { return String(e.stderr); } };
  assert.match(start({}), /MAIL_DOMAIN is required/); assert.match(start({ MAIL_DOMAIN: 'not a domain' }), /must be a domain/); assert.equal(start({ MAIL_DOMAIN: 'mail.example' }), 'ok');
});
