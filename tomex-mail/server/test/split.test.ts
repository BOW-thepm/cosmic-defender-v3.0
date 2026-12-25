/** What must hold when the web app and mail host are apart, and when any part of the mail host is down. */
import assert from 'node:assert/strict';
import { createServer, type Socket } from 'node:net';
import { after, test } from 'node:test';
import nodemailer from 'nodemailer';
import { SMTPServer } from 'smtp-server';
import { boot, config, delivery, PASSWORD } from './helpers.ts';
import { inboundServer, processInbound } from '../src/services/inbound.ts';
import { sha256 } from '../src/lib/storage.ts';
import { scanDue } from '../src/services/scanning.ts';
import { beat, mailStatus } from '../src/services/status.ts';
import { sweep } from '../src/worker.ts';

const t = await boot();
const { db, ctx } = t;
const blobs = { ...ctx.blobs };
const ada = await t.signUp('ada'), ben = await t.signUp('ben');

// Speaks clamd's protocol. "VIRUS" in a file is a hit; "broken" and "down" are the two ways a scanner fails.
let scanner: 'on' | 'broken' | 'down' = 'on';
const clamd = createServer((s: Socket) => {
  if (scanner === 'down') return s.destroy();
  const got: Buffer[] = [];
  s.on('error', () => {});
  s.on('data', (d) => {
    got.push(d);
    const all = Buffer.concat(got);
    if (all.toString().startsWith('zVERSION')) return s.end('ClamAV 1.0/1/today\0');
    if (all.subarray(-4).equals(Buffer.alloc(4))) s.end(scanner === 'broken' ? 'INSTREAM size limit exceeded. ERROR\0' : all.includes('VIRUS') ? 'stream: Test.Virus FOUND\0' : 'stream: OK\0');
  });
});
await new Promise<void>((r) => clamd.listen(0, '127.0.0.1', r));
(config as any).clamd = { host: '127.0.0.1', port: (clamd.address() as any).port };

const relayed: { to: string[]; raw: string }[] = [];
let relay: 'ok' | 'busy' = 'ok';
const sink = new SMTPServer({
  authOptional: true, disabledCommands: ['AUTH', 'STARTTLS'],
  onRcptTo: (_a, _s, done) => done(relay === 'busy' ? Object.assign(new Error('Busy'), { responseCode: 451 }) : null),
  onData(stream, session, done) { let raw = ''; stream.on('data', (c) => (raw += c)); stream.on('end', () => { relayed.push({ to: session.envelope.rcptTo.map((r) => r.address), raw }); done(); }); },
});
const port = (s: SMTPServer) => new Promise<number>((ok) => { const l = s.listen(0, '127.0.0.1', () => ok((l.address() as any).port)); });
const relayUrl = `smtp://127.0.0.1:${await port(sink)}`;
const mx = inboundServer(ctx, async () => { throw Object.assign(new Error('none'), { code: 'ENOTFOUND' }); });
const mxPort = await port(mx);
const outside = nodemailer.createTransport({ host: '127.0.0.1', port: mxPort, secure: false, ignoreTLS: true } as any);
after(async () => {
  delivery.relay().close(); clamd.close();
  await new Promise<void>((r) => sink.close(() => r())); await new Promise<void>((r) => mx.close(() => r())); await t.close();
});
const useRelay = async (on: boolean) => { (config.outbound as any).smtpUrl = on ? relayUrl : undefined; delivery.resetRelay(); await beat(db, 'worker'); };

const attach = (who: typeof ada, draft: string, text: string, name = 'notes.txt') => who.call('POST', `/api/mail/drafts/${draft}/attachments`,
  `--x\r\ncontent-disposition: form-data; name="file"; filename="${name}"\r\ncontent-type: text/plain\r\n\r\n${text}\r\n--x--\r\n`, { 'content-type': 'multipart/form-data; boundary=x' });
const scanNow = async () => { await db.query('update attachments set next_scan_at = now()'); return scanDue(ctx); };
const keyOf = async (id: string) => (await db.query('select storage_key, scan_status from attachments where id = $1', [id]))[0]!;

test('a file is locked, and its message waits, until the scan passes', async () => {
  scanner = 'down';
  const id = await ada.draft(['ben@tomex.com', 'zoe@friend.example'], 'With notes');
  const file = (await attach(ada, id, 'plain words')).body;
  assert.equal(file.scan, 'pending');
  assert.equal((await ada.get(`/api/mail/attachments/${file.id}`)).status, 423);
  assert.equal((await ada.post(`/api/mail/drafts/${id}/send`)).status, 200);
  assert.equal(await t.flush(), 0);
  for (const mode of ['down', 'broken'] as const) {
    scanner = mode;
    await scanNow();
    assert.equal((await ada.get(`/api/mail/messages/${id}/files`)).body[file.id], 'failed', mode);
    assert.equal((await ada.get(`/api/mail/attachments/${file.id}`)).status, 423, mode);
    assert.equal(await t.flush(), 0, mode);
  }
  assert.equal((await ben.list()).some((m) => m.subject === 'With notes'), false);
  await scanNow();
  await db.query(`update messages set send_at = now() - interval '11 minutes' where id = $1`, [id]);
  await delivery.dispatchDue(ctx); await delivery.dispatchDue(ctx);
  assert.equal((await ada.list()).filter((m) => m.subject === 'Still waiting to send: With notes').length, 1, 'told once');

  scanner = 'on';
  await scanNow();
  assert.equal(await t.flush(), 1);
  const got = (await ben.list()).find((m) => m.subject === 'With notes');
  const theirs = (await ben.get(`/api/mail/messages/${got.id}`)).body.attachments[0];
  assert.equal(theirs.scan, 'clean');
  assert.equal((await ben.get(`/api/mail/attachments/${theirs.id}`)).body, 'plain words');
  assert.equal((await ben.get(`/api/mail/attachments/${file.id}`)).status, 404, 'the sender’s copy stays the sender’s');
});

test('files that can’t be checked for a day send the message back, never on', async () => {
  scanner = 'down';
  const id = await ada.draft(['ben@tomex.com'], 'Never checked');
  await attach(ada, id, 'words');
  await ada.post(`/api/mail/drafts/${id}/send`);
  await db.query(`update messages set send_at = now() - interval '25 hours' where id = $1`, [id]);
  await delivery.dispatchDue(ctx);
  assert.equal((await ada.get(`/api/mail/messages/${id}`)).body.folder, 'outbox', 'a mail host back from a long outage still tries first');
  for (let i = 0; i < 8; i++) await scanNow();
  await delivery.dispatchDue(ctx); await delivery.dispatchDue(ctx);
  assert.equal((await ada.get(`/api/mail/messages/${id}`)).body.folder, 'drafts');
  assert.ok((await ada.list()).some((m) => m.subject === 'Not sent: Never checked'));
  scanner = 'on';
});

test('an infected file is quarantined, the message comes back and the sender is told', async () => {
  const id = await ada.draft(['ben@tomex.com'], 'Bad file');
  const file = (await attach(ada, id, 'a VIRUS here', 'invoice.pdf')).body;
  await ada.post(`/api/mail/drafts/${id}/send`);
  const { storage_key: upload } = await keyOf(file.id);
  await scanNow();
  assert.equal(await t.flush(), 0);
  const m = (await ada.get(`/api/mail/messages/${id}`)).body;
  assert.deepEqual([m.folder, m.attachments[0].scan], ['drafts', 'infected']);
  assert.ok(m.sizeBytes < 100, 'quarantined bytes don’t use storage');
  assert.equal((await ada.get(`/api/mail/attachments/${file.id}`)).status, 410);
  assert.equal((await ada.post(`/api/mail/drafts/${id}/send`)).body.error.code, 'infected');
  assert.ok((await ada.list()).some((x) => x.subject === 'Not sent: Bad file'));
  assert.equal((await ben.list()).some((x) => x.subject === 'Bad file'), false);
  const fwd = (await ada.post('/api/mail/drafts', { mode: 'forward', sourceId: id })).body.id;
  assert.deepEqual((await ada.get(`/api/mail/messages/${fwd}`)).body.attachments, []);
  const [q] = await db.query('select * from quarantine');
  assert.deepEqual([q!.signature, q!.direction, q!.storage_key.slice(0, 2)], ['Test.Virus', 'outgoing', 'q/']);
  assert.equal((await keyOf(file.id)).storage_key, null);
  await sweep(ctx);
  assert.equal(await blobs.size(upload), 'a VIRUS here'.length, 'an upload link may still be live, so its place is kept for now');
  await db.query(`update blob_garbage set created_at = now() - interval '1 hour'`);
  await sweep(ctx);
  assert.equal(await blobs.size(upload), null);
  await db.query(`update quarantine set created_at = now() - interval '31 days'`);
  await sweep(ctx); await sweep(ctx);
  assert.equal(await blobs.size(q!.storage_key), null, 'erased after 30 days');
});

test('swapping an upload after it was checked changes nothing', async () => {
  const id = await ada.draft(['ben@tomex.com'], 'Swap');
  const file = (await attach(ada, id, 'harmless')).body;
  const { storage_key: before } = await keyOf(file.id);
  await scanNow();
  const { storage_key: now } = await keyOf(file.id);
  assert.match(before, /^up\//);
  assert.match(now, /^blob\//);
  const { writeFileSync } = await import('node:fs');
  const disk = `${config.dataDir}/blobs/up/${before.slice(3, 5)}/${before.slice(3)}`;
  writeFileSync(disk, 'a VIRUS!');
  assert.equal((await ada.get(`/api/mail/attachments/${file.id}`)).body, 'harmless');
});

test('in production, no scanner means no attachments', async () => {
  const id = await ada.draft(['ben@tomex.com'], 'Prod');
  const was = config.clamd;
  (config as any).clamd = undefined;
  const file = (await attach(ada, id, 'words')).body;
  assert.equal(file.scan, 'not_scanned');
  assert.equal((await ada.get(`/api/mail/attachments/${file.id}`)).status, 200, 'allowed on a development machine');
  (config as any).production = true;
  try {
    assert.equal((await ada.get(`/api/mail/attachments/${file.id}`)).status, 423);
    await ada.post(`/api/mail/drafts/${id}/send`);
    await scanNow();
    assert.equal(await t.flush(), 0);
    assert.equal((await keyOf(file.id)).scan_status, 'failed');
  } finally { (config as any).production = false; (config as any).clamd = was; }
  await scanNow();
  assert.equal(await t.flush(), 1);
});

test('direct uploads: only your drafts, only the approved size, and storage has the last word', async () => {
  const sizes = new Map<string, number>();
  ctx.blobs.direct = { upload: async (key) => ({ url: `https://store.example/${key}`, headers: {} }) };
  ctx.blobs.size = async (key) => sizes.get(key) ?? null;
  try {
    const id = await ada.draft(['ben@tomex.com'], 'Direct');
    const want = { filename: "it's (1).txt", size: 5, contentType: 'text/plain' };
    assert.equal((await ben.post(`/api/mail/drafts/${id}/uploads`, want)).status, 404);
    assert.equal((await ada.post(`/api/mail/drafts/${id}/uploads`, { ...want, filename: 'x.exe' })).status, 415);
    assert.equal((await ada.post(`/api/mail/drafts/${id}/uploads`, { ...want, size: 21 * 1024 * 1024 })).status, 413);
    assert.equal((await ada.post(`/api/mail/drafts/${id}/uploads`, { ...want, size: -1 })).status, 400);
    const { file, upload } = (await ada.post(`/api/mail/drafts/${id}/uploads`, want)).body;
    assert.match(upload.url, /\/up\//, 'the browser never chooses the key');
    assert.equal((await ada.post(`/api/mail/drafts/${id}/uploads`, { ...want, size: 20 * 1024 * 1024 })).status, 200);
    assert.equal((await ada.post(`/api/mail/drafts/${id}/uploads`, { ...want, size: 6 * 1024 * 1024 })).status, 413, '25 MB for the whole message');
    assert.equal((await ada.post(`/api/mail/drafts/${id}/send`)).body.error.code, 'upload_incomplete');
    const done = `/api/mail/drafts/${id}/attachments/${file.id}/uploaded`;
    assert.equal((await ada.post(done)).status, 409, 'nothing arrived');
    const key = (await keyOf(file.id)).storage_key;
    sizes.set(key, 9);
    assert.equal((await ada.post(done)).status, 409, 'wrong size');
    sizes.set(key, 5);
    assert.equal((await ben.post(done)).status, 404);
    assert.equal((await ben.get(`/api/mail/messages/${id}/files`)).status, 404);
    assert.equal((await ada.post(done)).body.scan, 'pending');
    assert.equal((await ada.get(`/api/mail/attachments/${file.id}`)).status, 423);
    await db.query(`update attachments set scan_status = 'clean', sha256 = $2 where id = $1`, [file.id, sha256(Buffer.from('words'))]);
    ctx.blobs.get = async () => Buffer.from('words');
    assert.equal((await ben.get(`/api/mail/attachments/${file.id}`)).status, 404, 'nobody else can have it');
    const got = await ada.get(`/api/mail/attachments/${file.id}`);
    assert.equal(got.status, 200, 'the checked bytes themselves, never a link to storage');
    assert.equal(got.headers.location, undefined);
    assert.match(String(got.headers['content-disposition']), /attachment; filename\*=UTF-8''it%27s%20%281%29\.txt/);
    await ada.post('/api/mail/act', { ids: [id], action: 'delete' });
  } finally { delete ctx.blobs.direct; ctx.blobs.size = blobs.size; ctx.blobs.get = blobs.get; }
});

test('incoming: accepted only once stored, retried until filed, filed once', async () => {
  const mail = { from: 'zoe@friend.example', to: 'ada@tomex.com', subject: 'During an outage', text: 'hi' };
  ctx.blobs.put = async () => { throw new Error('storage is down'); };
  await assert.rejects(outside.sendMail(mail), (e: any) => e.responseCode === 451);
  ctx.blobs.put = blobs.put;
  const query = db.query, tx = db.tx, failing = (run: typeof query) => async (sql: string, p?: unknown[]) => { if (/inbound_queue/.test(sql)) throw new Error('database is down'); return run(sql, p); };
  (db as any).query = failing(query); (db as any).tx = (work: any) => tx((q) => work({ query: failing(q.query as any) }));
  await assert.rejects(outside.sendMail(mail), (e: any) => e.responseCode === 451);
  (db as any).query = query; (db as any).tx = tx;
  assert.equal((await db.query('select 1 from inbound_queue')).length, 0);

  await outside.sendMail(mail); // the sender's retry, once we are back
  ctx.blobs.get = async () => { throw new Error('storage is down'); };
  await processInbound(ctx);
  ctx.blobs.get = blobs.get;
  const [kept] = await db.query('select * from inbound_queue');
  assert.deepEqual([kept!.status, kept!.attempts], ['queued', 1]);
  assert.equal(await processInbound(ctx), 0, 'backs off');
  await db.query('update inbound_queue set next_attempt_at = now()');
  await processInbound(ctx);
  assert.equal((await ada.list()).filter((m) => m.subject === 'During an outage').length, 1);
  assert.equal((await db.query('select 1 from inbound_queue')).length, 0);
  await sweep(ctx);
  assert.equal(await blobs.size(kept!.storage_key), null, 'the unchecked copy goes once it is filed');
  const [original] = await db.query('select o.* from originals o join messages m on m.original_id = o.id where m.user_id = $1', [ada.id]);
  assert.equal(original!.state, 'ready');
  assert.equal(sha256(await blobs.get(original!.storage_key)), kept!.sha256, 'and the checked original stays with the message');
});

test('incoming files: locked while the scanner is down, removed when infected', async () => {
  const send = (subject: string, content: string) => outside.sendMail({ from: 'zoe@friend.example', to: 'ada@tomex.com', subject, text: 'see file', attachments: [{ filename: 'report.pdf', content }] });
  scanner = 'down';
  await send('Locked file', 'numbers');
  await send('Late verdict', 'VIRUS numbers');
  await processInbound(ctx);
  const open = async (subject: string, folder = 'inbox') => { const m = (await ada.list(`folder=${folder}`)).find((x) => x.subject === subject); return m && (await ada.get(`/api/mail/messages/${m.id}`)).body; };
  let m = await open('Locked file');
  assert.equal(m.attachments[0].scan, 'pending');
  assert.equal((await ada.get(`/api/mail/attachments/${m.attachments[0].id}`)).status, 423);
  scanner = 'on';
  await scanNow();
  m = await open('Locked file');
  assert.equal((await ada.get(`/api/mail/attachments/${m.attachments[0].id}`)).body, 'numbers');
  await send('Known bad', 'VIRUS');
  await processInbound(ctx);
  for (const subject of ['Late verdict', 'Known bad']) {
    const bad = await open(subject, 'spam');
    assert.equal(bad.attachments[0].scan, 'infected', subject);
    assert.equal((await ada.get(`/api/mail/attachments/${bad.attachments[0].id}`)).status, 410);
  }
  assert.equal((await db.query(`select 1 from quarantine where direction = 'incoming'`)).length, 2);
});

test('recovery by outside email survives a busy relay and an absent mail host, with no link kept in the queue', async () => {
  const u = await t.signUp('locked.out', { recoveryEmail: 'me@friend.example' });
  const anon = new t.User();
  const waiting = () => db.query(`select * from deliveries where recipient = 'me@friend.example' order by created_at desc`);
  const link = (kind: string) => relayed.at(-1)!.raw.replace(/=\r\n/g, '').replace(/=3D/g, '=').match(new RegExp(`/${kind}#token=([\\w-]+)`))![1];
  assert.deepEqual((await waiting())[0]!.system_mail, { kind: 'verify_recovery' });
  await useRelay(true);
  await delivery.deliverExternal(ctx);
  assert.equal((await anon.post('/api/auth/verify-recovery', { token: link('verify') })).status, 200);

  await db.query(`update service_status set info = jsonb_set(info, '{at}', '1')`); // not a valid note any more
  assert.equal((await anon.post('/api/auth/recover/request', { address: 'nobody.here' })).body.sending, 'off');
  await beat(db, 'worker');
  relay = 'busy';
  assert.equal((await anon.post('/api/auth/recover/request', { address: 'locked.out' })).body.sending, 'on');
  await anon.post('/api/auth/recover/request', { address: 'locked.out' });
  const [reset] = await waiting();
  assert.equal((await waiting()).filter((d) => d.status === 'queued').length, 1, 'asking twice sends one mail');
  assert.ok(!/token/.test(JSON.stringify(reset)));
  await delivery.deliverExternal(ctx);
  assert.equal((await waiting())[0]!.status, 'deferred');
  assert.ok((await waiting())[0]!.next_attempt_at.getTime() - Date.now() < 61_000, 'tries again within a minute');
  relay = 'ok';
  await db.query('update deliveries set next_attempt_at = now()');
  await delivery.deliverExternal(ctx);
  assert.equal((await waiting())[0]!.status, 'accepted');
  const token = link('recover');
  assert.equal((await anon.post('/api/auth/recover/token', { token, password: 'orange-bicycle-lamp' })).status, 200);
  assert.equal((await anon.post('/api/auth/recover/token', { token, password: 'orange-bicycle-lamp' })).status, 400);
  assert.equal((await u.get('/api/me')).status, 401, 'every session ended');

  // Never to an address that has since been replaced, and never hours late.
  const count = relayed.length;
  await anon.post('/api/auth/recover/request', { address: 'locked.out' });
  await db.query(`update users set recovery_email = 'new@friend.example' where username = 'locked.out'`);
  await delivery.deliverExternal(ctx);
  await db.query(`update users set recovery_email = 'me@friend.example' where username = 'locked.out'`);
  await anon.post('/api/auth/recover/request', { address: 'locked.out' });
  await db.query(`update deliveries set created_at = now() - interval '3 hours' where status = 'queued'`);
  await delivery.deliverExternal(ctx);
  assert.equal(relayed.length, count);
  await useRelay(false);
  await anon.post('/api/auth/recover/request', { address: 'locked.out' });
  await delivery.deliverExternal(ctx);
  assert.equal((await waiting())[0]!.status, 'held');
  assert.equal((await anon.post('/api/auth/recover/key', { address: 'locked.out', recoveryKey: u.recoveryKey, password: PASSWORD })).status, 400, 'the old key ended with the reset');
});

test('the web app believes only signed, recent notes from the mail host', async () => {
  await useRelay(true);
  assert.equal((await ada.get('/api/health/mail')).status, 200);
  assert.equal((await ada.get('/api/config')).body.outbound, true);
  await db.query(`update service_status set info = info || '{"outbound": false, "dkimPublic": "attacker"}'`);
  assert.equal((await mailStatus(db)).worker, 'never', 'an altered note is ignored');
  assert.equal((await ada.get('/api/health/mail')).status, 503);
  const query = db.query;
  await beat({ query: async (sql: string, p?: any[]) => (/extract\(epoch/.test(sql) ? [{ now: Date.now() / 1000 - 600 }] : query(sql, p)) } as any, 'worker');
  const s = await mailStatus(db);
  assert.deepEqual([s.worker, s.outbound, s.dkimPublic], ['down', true, null]);
  assert.equal((await new t.User().post('/api/auth/recover/request', { address: 'ada' })).body.sending, 'delayed');
  assert.equal((await ada.get('/api/config')).body.mailDelayed, true);
  await useRelay(false);
});
