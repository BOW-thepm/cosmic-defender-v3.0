/** Production readiness, what people send and keep: originals, sending records, failures that aren't theirs, reply addresses, spam reasons, sign-in limits.
 *  All mail here is simulated on this machine with invented senders. No outside provider is involved. */
import assert from 'node:assert/strict';
import { createServer } from 'node:net';
import { after, test } from 'node:test';
import { simpleParser } from 'mailparser';
import nodemailer from 'nodemailer';
import { SMTPServer } from 'smtp-server';
import { boot, config, delivery, PASSWORD } from './helpers.ts';
import { verifyPassword } from '../src/lib/crypto.ts';
import { networkOf } from '../src/lib/network.ts';
import { easyToGuess } from '../src/lib/passwords.ts';
import { sha256 } from '../src/lib/storage.ts';
import { inboundServer, processInbound, releaseOriginals } from '../src/services/inbound.ts';
import { classify } from '../src/services/outcomes.ts';
import { returnPath, reportAddress, readReport } from '../src/services/returns.ts';
import { exportPart, exportParts } from '../src/services/originals.ts';
import * as ops from '../src/services/operations.ts';
import { scanDue } from '../src/services/scanning.ts';
import { rspamd, useScorer } from '../src/services/scorers.ts';
import { judge, posesAsUs } from '../src/services/spam.ts';
import { beat } from '../src/services/status.ts';
import { sweep } from '../src/worker.ts';

const t = await boot();
const { db, ctx } = t;
const blobs = { ...ctx.blobs };

type Refusal = { at: 'from' | 'rcpt' | 'data'; code: number; text: string } | null;
let refusal: Refusal = null, onAccept: (() => Promise<unknown>) | null = null;
const relayed: { to: string; raw: Buffer }[] = [];
const refuse = (at: string) => refusal?.at === at ? Object.assign(new Error(refusal.text), { responseCode: refusal.code }) : null;
const sink = new SMTPServer({ authOptional: true, disabledCommands: ['AUTH', 'STARTTLS'],
  onMailFrom: (_a, _s, done) => done(refuse('from')), onRcptTo: (_a, _s, done) => done(refuse('rcpt')),
  onData(s, session, done) { const c: Buffer[] = []; s.on('data', (d) => c.push(d)); s.on('end', async () => { const no = refuse('data'); if (!no) relayed.push({ to: session.envelope.rcptTo[0]!.address, raw: Buffer.concat(c) }); await onAccept?.(); done(no); }); } });
const listen = (s: SMTPServer) => new Promise<number>((ok) => { const l = s.listen(0, '127.0.0.1', () => ok((l.address() as any).port)); });
const sinkPort = await listen(sink), dead = await new Promise<number>((ok) => { const s = createServer().listen(0, '127.0.0.1', () => { const { port } = s.address() as any; s.close(() => ok(port)); }); });
const relayTo = async (port: number | null) => { delivery.resetRelay(); (config.outbound as any).smtpUrl = port ? `smtp://127.0.0.1:${port}` : undefined; await beat(db, 'worker'); };
await relayTo(sinkPort);
const mx = inboundServer(ctx, async () => { throw Object.assign(new Error('none'), { code: 'ENOTFOUND' }); });
const mxPort = await listen(mx);
const client = nodemailer.createTransport({ host: '127.0.0.1', port: mxPort, ignoreTLS: true, name: 'mail.sender.example' } as any);

let scanner: 'on' | 'down' = 'on';
const clamd = createServer((s) => {
  if (scanner === 'down') return s.destroy();
  const got: Buffer[] = []; s.on('error', () => {});
  s.on('data', (d: Buffer) => { got.push(d); const all = Buffer.concat(got); if (all.toString().startsWith('zVERSION')) return s.end('ClamAV 1.0/1/today\0'); if (all.subarray(-4).equals(Buffer.alloc(4))) s.end(all.includes('VIRUS') ? 'stream: Test.Virus FOUND\0' : 'stream: OK\0'); });
});
await new Promise<void>((r) => clamd.listen(0, '127.0.0.1', r));
(config as any).clamd = { host: '127.0.0.1', port: (clamd.address() as any).port };
after(async () => { delivery.resetRelay(); for (const s of [mx, sink]) await new Promise<void>((r) => s.close(() => r())); clamd.close(); await t.close(); });

let n = 0;
async function make(days = 30) { // 0: a new account, with the lowest limit
  const u = await t.signUp(`person${++n}`);
  await db.query('update users set created_at = now() - make_interval(days => $2) where id = $1', [u.id, days]);
  return Object.assign(u, { address: `person${n}@tomex.com` });
}
type Person = Awaited<ReturnType<typeof make>>;
const due = () => db.query(`update deliveries set next_attempt_at = now() where status in ('queued','deferred')`);
const drain = async () => { while (await delivery.deliverExternal(ctx)) { /* until the queue is empty */ } };
const statesOf = async (u: Person) => (await db.query('select status, failure, detail, fault, message_id, attempts from deliveries where user_id = $1 and system_mail is null order by created_at, recipient', [u.id]));
const arrive = async (raw: string, to: string, from = 'zoe@friend.example') => { await client.sendMail({ envelope: { from, to }, raw }); await processInbound(ctx); };
const crlf = (s: string) => s.replace(/\r?\n/g, '\r\n');
const find = async (u: Person, subject: string, folder = 'inbox') => (await u.list(`folder=${folder}`)).find((m) => m.subject === subject)!;
const bytesOf = async (u: Person, url: string) => { const r = await t.app.inject({ url, headers: { cookie: u.cookie, 'x-tomex-account': u.key } }); return { status: r.statusCode, data: r.rawPayload, headers: r.headers, body: r.payload }; };

// --- 1. Originals ---

const ODD = crlf(`From: "Zoe" <zoe@friend.example>
To: someone@list.example
Reply-To: desk@friend.example
Subject: Kept exactly
Message-ID: <kept-1@friend.example>
Date: Tue, 01 Jul 2025 10:00:00 +0200
X-Odd-Header:   spacing   matters\t
List-Unsubscribe: <https://friend.example/u>
MIME-Version: 1.0
Content-Type: multipart/mixed; boundary="b"

preamble nobody sees
--b
Content-Type: text/html; charset=utf-8

<p onclick="x()">Hello <script>gone()</script></p>
From the start of a line
--b
Content-Type: application/octet-stream; name="data.bin"
Content-Disposition: attachment; filename="data.bin"
Content-Transfer-Encoding: base64

${Buffer.from('payload'.repeat(50)).toString('base64').replace(/.{76}/g, '$&\n')}
--b--
epilogue
`);

test('1. a received message is kept byte for byte, with what IMAP and an export will need', async () => {
  const u = await make(), other = await make();
  await arrive(ODD, u.address);
  const m = await find(u, 'Kept exactly');
  const [row] = await db.query('select m.uid, m.delivered_to, m.original_id, o.* from messages m join originals o on o.id = m.original_id where m.id = $1', [m.id]);
  assert.deepEqual([row!.state, row!.envelope_from, row!.delivered_to, Number(row!.size_bytes)], ['ready', 'zoe@friend.example', u.address, Buffer.byteLength(ODD)]);
  assert.ok(row!.received_at instanceof Date && row!.storage_key.startsWith('raw/'));
  assert.equal((await blobs.get(row!.storage_key)).toString('latin1'), ODD, 'exactly what the other server sent');

  const got = await bytesOf(u, `/api/mail/messages/${m.id}/original`);
  assert.deepEqual([got.status, got.headers['x-tomex-original'], got.headers['content-type'], got.headers['cache-control']], [200, 'as-received', 'message/rfc822', 'private, no-store']);
  assert.ok(got.data.toString('latin1').endsWith(ODD));
  assert.match(got.data.toString('latin1'), /^Return-Path: <zoe@friend\.example>\r\nReceived: from .*\(\[127\.0\.0\.1\]\)/);
  assert.match(got.data.toString('latin1'), /\r\nAuthentication-Results: /);
  assert.equal(got.headers['repr-digest'], `sha-256=:${Buffer.from(sha256(got.data), 'hex').toString('base64')}:`);
  assert.equal((await other.get(`/api/mail/messages/${m.id}/original`)).status, 404, 'nobody else can fetch it');
  assert.equal((await new t.User().get(`/api/mail/messages/${m.id}/original`)).status, 401);
});

test('1. two holders share one original, and it goes only when the last copy does', async () => {
  const [a, b] = [await make(), await make()];
  await client.sendMail({ envelope: { from: 'zoe@friend.example', to: [a.address, b.address] }, raw: ODD.replace('kept-1', 'kept-2') }); await processInbound(ctx);
  const [ma, mb] = [await find(a, 'Kept exactly'), await find(b, 'Kept exactly')];
  const keys = await db.query('select o.storage_key, o.id from messages m join originals o on o.id = m.original_id where m.id = any($1::uuid[])', [[ma.id, mb.id]]);
  assert.equal(new Set(keys.map((k) => k.id)).size, 1);
  const erase = async (u: Person, id: string) => { await u.post('/api/mail/act', { ids: [id], action: 'trash' }); await u.post('/api/mail/act', { ids: [id], action: 'delete' }); await db.query(`update originals set created_at = now() - interval '2 hours'`); await sweep(ctx); };
  await erase(a, ma.id);
  assert.equal((await bytesOf(b, `/api/mail/messages/${mb.id}/original`)).status, 200);
  await erase(b, mb.id);
  assert.equal(await blobs.size(keys[0]!.storage_key), null);
});

test('1. an original with files stays out of reach until they pass, and for good when one is infected', async () => {
  const u = await make(), withFile = (id: string, text: string) => ODD.replace('kept-1', id).replace('Kept exactly', id).replace(/Content-Transfer-Encoding: base64\r\n\r\n[\s\S]*?\r\n--b--/, `\r\n${text}\r\n--b--`);
  scanner = 'down';
  await arrive(withFile('late-ok', 'fine'), u.address); await arrive(withFile('late-bad', 'VIRUS'), u.address);
  scanner = 'on';
  const [ok, bad] = [await find(u, 'late-ok'), await find(u, 'late-bad')];
  assert.equal((await bytesOf(u, `/api/mail/messages/${ok.id}/original`)).status, 423);
  await releaseOriginals(ctx);
  assert.equal((await bytesOf(u, `/api/mail/messages/${ok.id}/original`)).status, 423, 'still waiting for the check');
  const [held] = await db.query('select o.storage_key from originals o join messages m on m.original_id = o.id where m.id = $1', [ok.id]);
  assert.ok(held!.storage_key.startsWith('in/'), 'kept where the web app has no access');
  await sweep(ctx);
  assert.ok(await blobs.size(held!.storage_key), 'clean-up leaves it alone');
  await db.query('update attachments set next_scan_at = now()'); await scanDue(ctx, 10);
  await db.query('update originals set next_at = now()'); await releaseOriginals(ctx, 10);
  const good = await bytesOf(u, `/api/mail/messages/${ok.id}/original`);
  assert.equal(good.status, 200); assert.ok(good.data.toString().includes('fine'));
  assert.equal((await bytesOf(u, `/api/mail/messages/${bad.id}/original`)).status, 410);
  assert.equal((await db.query('select o.state from originals o join messages m on m.original_id = o.id where m.id = $1', [bad.id]))[0]!.state, 'withheld');
  await arrive(withFile('at-once', 'VIRUS'), u.address);
  assert.equal((await bytesOf(u, `/api/mail/messages/${(await find(u, 'at-once', 'spam')).id}/original`)).status, 410);
});

test('1. a changed original is refused, not handed out, and works again once restored', async () => {
  const u = await make(); await arrive(ODD.replace('kept-1', 'kept-3'), u.address);
  const m = await find(u, 'Kept exactly');
  ctx.blobs.get = async (k) => k.startsWith('raw/') ? Buffer.from('something else') : blobs.get(k);
  assert.equal((await u.get(`/api/mail/messages/${m.id}/original`)).body.error.code, 'damaged');
  assert.equal((await db.query('select 1 from originals where damaged_at is not null')).length, 1);
  ctx.blobs.get = blobs.get;
  assert.equal((await bytesOf(u, `/api/mail/messages/${m.id}/original`)).status, 200);
  assert.equal((await db.query('select 1 from originals where damaged_at is not null')).length, 0);
});

test('1. message numbers only go up within a folder, are never reused, and follow a message when it moves', async () => {
  const u = await make();
  for (const i of [1, 2, 3]) await arrive(ODD.replace('kept-1', `uid-${i}`).replace('Kept exactly', `uid ${i}`), u.address);
  const uid = async (s: string) => Number((await db.query('select uid from messages where user_id = $1 and subject = $2', [u.id, s]))[0]!.uid);
  const [one, two, three] = [await uid('uid 1'), await uid('uid 2'), await uid('uid 3')];
  assert.ok(one < two && two < three);
  const id = (await find(u, 'uid 1')).id;
  await u.post('/api/mail/act', { ids: [id], action: 'read' });
  assert.equal(await uid('uid 1'), one, 'reading changes nothing');
  await u.post('/api/mail/act', { ids: [id], action: 'archive' }); await u.post('/api/mail/act', { ids: [id], action: 'inbox' });
  assert.ok(await uid('uid 1') > three, 'moved out and back, it is a new arrival');
  await Promise.all(Array.from({ length: 12 }, (_, i) => u.draft([], `d${i}`)));
  const all = (await db.query('select uid from messages where user_id = $1', [u.id])).map((r) => r.uid);
  assert.equal(new Set(all).size, all.length, 'also when many are made at once');
});

test('1. a whole mailbox exports as a standard file: every message once, originals exact, drafts and sent mail included', async () => {
  const u = await make(), friend = await make();
  await arrive(ODD.replace('kept-1', 'exp-1').replace('Kept exactly', 'Exported'), u.address);
  const sent = await u.draft([friend.address], 'Sent with a file', '<p>See file</p>');
  await u.call('POST', `/api/mail/drafts/${sent}/attachments`, `--x\r\ncontent-disposition: form-data; name="file"; filename="plan.txt"\r\ncontent-type: text/plain\r\n\r\nthe plan\r\n--x--\r\n`, { 'content-type': 'multipart/form-data; boundary=x' });
  await db.query('update attachments set next_scan_at = now()'); await scanDue(ctx, 10);
  await u.post(`/api/mail/drafts/${sent}/send`); await t.flush(); await u.draft([], 'Unfinished');
  const total = (await db.query('select count(*)::int as n from messages where user_id = $1', [u.id]))[0]!.n;
  const parts = (await u.get('/api/mail/export')).body;
  assert.equal(parts.reduce((s: number, p: any) => s + p.messages, 0), total);
  const file = await bytesOf(u, `/api/mail/export/part?from=${parts[0].from}&to=${parts[0].to}`);
  assert.equal(file.headers['content-type'], 'application/mbox');
  const messages = file.data.toString('latin1').split(/^From MAILER-DAEMON .*\n/m).slice(1).map((s) => s.replace(/\r\n\r\n$/, '').replace(/^>(>*From )/gm, '$1'));
  assert.equal(messages.length, total);
  assert.ok(messages.some((s) => s.endsWith(ODD.replace('kept-1', 'exp-1').replace('Kept exactly', 'Exported'))), 'the received one is the original, unchanged');
  const mine = await simpleParser(messages.find((s) => /^Subject: Sent with a file/m.test(s))!);
  assert.deepEqual([mine.attachments[0]!.filename, mine.attachments[0]!.content.toString(), mine.headers.get('x-tomex-folder')], ['plan.txt', 'the plan', 'sent']);
  assert.ok(messages.some((s) => /^Subject: Unfinished/m.test(s)));
  const whole = await bytesOf(u, `/api/mail/messages/${sent}/original`);
  assert.deepEqual([whole.status, whole.headers['x-tomex-original']], [200, 'rebuilt']);
  assert.equal((await friend.get(`/api/mail/export/part?from=1&to=${parts[0].to}`)).body.includes('Unfinished'), false, 'only ever the holder’s own mail');
});

test('1. a large message leaves an export in small pieces, which the web host insists on', async () => {
  const u = await make(), data = 'long line of text. '.repeat(400_000); // 7.6 MB
  await arrive(`From: zoe@friend.example\r\nTo: ${u.address}\r\nSubject: Large\r\nMessage-ID: <large@friend.example>\r\n\r\n${data.replace(/.{900}/g, '$&\r\n')}\r\n`, u.address);
  const [part] = await exportParts(ctx, { id: u.id } as any); let most = 0, all = 0;
  for await (const p of exportPart(ctx, { id: u.id } as any, part!.from, part!.to)) { most = Math.max(most, p.length); all += p.length; }
  assert.ok(all > 7e6 && most <= 256 * 1024, `${most} of ${all}`);
});

// --- 2 and 3. Deleting what was sent ---

const crowd = (k: number, tag: string) => Array.from({ length: k }, (_, i) => `${tag}${i}@friend.example`);
const eraseSent = async (u: Person) => { for (const folder of ['sent', 'trash']) { const ids = (await u.list(`folder=${folder}`)).map((m) => m.id); if (ids.length) await u.post('/api/mail/act', { ids, action: folder === 'sent' ? 'trash' : 'delete' }); } };

test('2. deleting sent mail gives none of the day’s allowance back', async () => {
  const u = await make(0);
  await u.send(crowd(50, 'a'), 'The whole allowance'); await t.flush(); await drain();
  await eraseSent(u);
  assert.equal((await db.query(`select 1 from messages where user_id = $1 and folder = 'sent'`, [u.id])).length, 0);
  const more = await u.post(`/api/mail/drafts/${await u.draft(['one@friend.example'], 'One more')}/send`);
  assert.equal(more.body.error.code, 'daily_limit');
  assert.equal((await statesOf(u)).length, 50, 'the record of what was sent stays');
});

test('2. bounces of deleted messages still count, so deleting them can’t hide spam', async () => {
  const u = await make(); refusal = { at: 'rcpt', code: 550, text: '5.1.1 No such user' };
  await u.send(crowd(15, 'gone'), 'To a bad list'); await t.flush(); await eraseSent(u); await drain(); refusal = null;
  assert.ok((await db.query('select sending_paused_until from users where id = $1', [u.id]))[0]!.sending_paused_until > new Date());
});

test('2. twenty sends at once can’t pass the limit together', async () => {
  const u = await make(0), drafts: string[] = [];
  for (let i = 0; i < 20; i++) drafts.push(await u.draft(crowd(5, `p${i}x`), `Parallel ${i}`));
  const out = await Promise.all(drafts.map((d) => u.post(`/api/mail/drafts/${d}/send`)));
  assert.equal(out.filter((r) => r.status === 200).length, 10);
  assert.equal(out.filter((r) => r.status === 429).length, 10);
});

test('3. a message deleted while it waits is still delivered, whole, and then cleared away', async () => {
  const u = await make(); relayed.length = 0;
  const id = await u.draft(['zoe@friend.example', 'max@friend.example'], 'Deleted too soon', '<p>Still on its way</p>');
  await u.call('POST', `/api/mail/drafts/${id}/attachments`, `--x\r\ncontent-disposition: form-data; name="file"; filename="terms.txt"\r\ncontent-type: text/plain\r\n\r\nthe terms\r\n--x--\r\n`, { 'content-type': 'multipart/form-data; boundary=x' });
  await db.query('update attachments set next_scan_at = now()'); await scanDue(ctx, 10);
  await u.post(`/api/mail/drafts/${id}/send`); await t.flush();
  refusal = { at: 'rcpt', code: 451, text: 'Busy' }; await drain(); refusal = null;
  const [{ storage_key: key }] = await db.query('select storage_key from attachments where message_id = $1', [id]) as any;
  await eraseSent(u);
  assert.equal((await db.query('select 1 from messages where id = $1', [id])).length, 0, 'gone from the mailbox');
  await sweep(ctx);
  assert.ok(await blobs.size(key), 'its file waits with it');
  assert.deepEqual((await statesOf(u)).map((d) => d.status), ['deferred', 'deferred']);
  await due(); await drain();
  assert.deepEqual((await statesOf(u)).map((d) => d.status), ['accepted', 'accepted']);
  const got = await simpleParser(relayed.find((r) => r.to === 'zoe@friend.example')!.raw);
  assert.deepEqual([got.subject, got.text!.trim(), got.attachments[0]!.content.toString()], ['Deleted too soon', 'Still on its way', 'the terms']);
  await sweep(ctx);
  assert.equal((await db.query('select 1 from outgoing_copies where user_id = $1', [u.id])).length, 0);
  assert.equal(await blobs.size(key), null, 'nothing is kept longer than it is needed');
});

test('3. when a deleted message can’t be delivered, its sender is still told', async () => {
  const u = await make(); await u.send(['nobody@friend.example'], 'Deleted, then refused'); await t.flush(); await eraseSent(u);
  refusal = { at: 'rcpt', code: 550, text: '5.1.1 No such user' }; await drain(); refusal = null;
  assert.ok(await find(u, 'Not delivered: Deleted, then refused'));
});

test('3. a message deleted in the very moment it is being handed over is sent once', async () => {
  const u = await make(); relayed.length = 0;
  await u.send(['zoe@friend.example'], 'Mid-flight'); await t.flush();
  onAccept = () => eraseSent(u); await drain(); onAccept = null;
  await due(); await drain();
  assert.equal(relayed.length, 1);
  assert.equal((await statesOf(u))[0]!.status, 'accepted');
});

// --- 4. Whose fault it is ---

test('4. an outage never pauses an account or counts as a bounce, and mail goes out once it ends', async () => {
  const u = await make(); relayed.length = 0;
  await u.send(crowd(40, 'wait'), 'During an outage'); await t.flush();
  await relayTo(dead);
  for (let i = 0; i < 12; i++) { await due(); await drain(); }
  let rows = await statesOf(u);
  assert.ok(rows.every((d) => d.status === 'deferred' && d.failure === 'service' && /can’t reach its sending service/.test(d.detail)));
  assert.ok(rows.every((d) => !/127\.0\.0\.1/.test(d.detail)) && rows[0]!.fault, 'the technical answer is for operators');
  assert.equal((await db.query('select sending_paused_until from users where id = $1', [u.id]))[0]!.sending_paused_until, null);
  assert.ok(!(await u.list()).some((m) => /^Not/.test(m.subject)));
  const relay = delivery.relay(); relay.close(); (config.outbound as any).smtpUrl = `smtp://127.0.0.1:${sinkPort}`; await relayTo(sinkPort);
  await due(); await drain();
  rows = await statesOf(u);
  assert.ok(rows.every((d) => d.status === 'accepted')); assert.equal(relayed.length, 40, 'each exactly once');
});

test('4. the relay refusing Tomex itself is nobody’s bounce; refusing a recipient is', async () => {
  for (const r of [{ at: 'from', code: 550, text: '5.7.1 Domain not verified' }, { at: 'rcpt', code: 554, text: '5.7.1 Relay access denied' }, { at: 'data', code: 554, text: '5.7.1 Daily sending quota exceeded' }, { at: 'rcpt', code: 550, text: '5.7.1 Client host blocked using Spamhaus' }] as Refusal[]) {
    const u = await make(); refusal = r;
    await u.send(crowd(16, 'x'), 'Not their fault'); await t.flush(); await drain();
    assert.ok((await statesOf(u)).every((d) => d.status === 'deferred' && d.failure === 'service'), r!.text);
    assert.equal((await db.query('select sending_paused_until from users where id = $1', [u.id]))[0]!.sending_paused_until, null, r!.text);
    refusal = null; await db.query('delete from deliveries where user_id = $1', [u.id]);
  }
  const u = await make(); refusal = { at: 'rcpt', code: 452, text: '4.2.2 Mailbox full' };
  await u.send(crowd(16, 'full'), 'Their mailbox is full'); await t.flush();
  for (let i = 0; i < 8; i++) { await due(); await drain(); }
  refusal = null;
  assert.ok((await statesOf(u)).every((d) => d.status === 'bounced' && d.failure === 'busy'), 'given up in the end, and said so');
  assert.equal((await db.query('select sending_paused_until from users where id = $1', [u.id]))[0]!.sending_paused_until, null, 'without blame');
});

test('4. after five days the sender is told whose fault it was, and can try again', async () => {
  const u = await make(), id = await u.send(['zoe@friend.example'], 'A very long outage'); await t.flush();
  await relayTo(dead); await db.query(`update deliveries set queued_at = now() - interval '6 days' where user_id = $1`, [u.id]); await drain();
  assert.equal((await statesOf(u))[0]!.status, 'held');
  assert.match((await u.get(`/api/mail/messages/${(await find(u, 'Not sent: A very long outage')).id}`)).body.html, /problem was on our side/);
  await relayTo(sinkPort);
  assert.equal((await u.post(`/api/mail/messages/${id}/retry`)).body.queued, 1); await drain();
  assert.equal((await statesOf(u))[0]!.status, 'accepted');
});

test('4. answers from other providers are read for what they say', () => {
  for (const [stage, code, text, want] of [
    ['recipient', 550, '5.1.1 user unknown', 'recipient'], ['recipient', 550, 'No such user here', 'recipient'], ['recipient', 550, '5.7.1 Message rejected as spam', 'spam'],
    ['message', 554, 'Message contains spam', 'spam'], ['message', 552, '5.3.4 Message too big', 'content'], ['recipient', 550, '5.7.26 Unauthenticated mail', 'service'],
    ['message', 550, 'SPF check failed', 'service'], ['recipient', 421, 'Try again later', 'busy'], ['recipient', 451, '4.7.0 IP address rate limited', 'service'],
    ['relay', 535, 'Bad credentials', 'service'], ['recipient', undefined, '', 'service'], ['report', 550, '5.2.1 mailbox disabled', 'recipient'], ['report', 550, '5.4.7 delivery time expired', 'content'],
  ] as const) assert.equal(classify(stage, code, text), want, text);
});

test('4. a late report about a deleted message still finds its delivery', async () => {
  const u = await make(); await u.send(['zoe@friend.example'], 'Reported later'); await t.flush(); await drain(); await eraseSent(u);
  const [d] = await db.query('select * from deliveries where user_id = $1', [u.id]);
  const said = await readReport(db, reportAddress(returnPath(d!.id))!, Buffer.from('Action: failed\r\nStatus: 5.1.1\r\nDiagnostic-Code: smtp; 550 5.1.1 unknown\r\n'));
  assert.equal(said, 'Bounce recorded');
  assert.ok((await u.list()).some((m) => m.subject.startsWith('Not delivered:')));
});

test('4. one account can’t spend the whole service’s outside allowance, and reset links never wait for it', async () => {
  const u = await make(); await t.confirmed(u, 'me@friend.example');
  await db.query(`update deliveries set sent_at = now() - interval '2 hours' where sent_at is not null`);
  await ops.setLimit(db, 'Test', 'outside', 5, 'Test');
  await u.send(crowd(12, 'cap'), 'Over the ceiling'); await t.flush(); await drain();
  assert.equal((await statesOf(u)).filter((d) => d.status === 'accepted').length, 5);
  await new t.User().post('/api/auth/recover/request', { address: u.address }); relayed.length = 0; await drain();
  assert.deepEqual(relayed.map((r) => r.to), ['me@friend.example']);
  await ops.setLimit(db, 'Test', 'outside', 1000, 'Test'); await drain();
  assert.equal((await statesOf(u)).filter((d) => d.status === 'accepted').length, 12, 'the rest follow');
  await assert.rejects(ops.setLimit(db, 'Test', 'nonsense', 5, 'x'), /Choose one of/);
});

// --- 7. Reply-To ---

test('7. a reply goes where the sender asked, and only there', async () => {
  const u = await make(), start = async (id: string, mode: string) => (await u.get(`/api/mail/messages/${(await u.post('/api/mail/drafts', { mode, sourceId: id })).body.id}`)).body;
  await arrive(ODD.replace('kept-1', 'r-1').replace('Kept exactly', 'Answer the desk').replace('To: someone@list.example', `To: ${u.address}, max@friend.example`), u.address);
  const m = await find(u, 'Answer the desk');
  assert.deepEqual((await start(m.id, 'reply')).to.map((p: any) => p.address), ['desk@friend.example']);
  const all = await start(m.id, 'reply_all');
  assert.deepEqual([all.to.map((p: any) => p.address), all.cc.map((p: any) => p.address)], [['desk@friend.example'], ['max@friend.example']]);
  assert.deepEqual((await u.get(`/api/mail/messages/${m.id}`)).body.replyTo.map((p: any) => p.address), ['desk@friend.example'], 'and the reader can see it');
  await arrive(ODD.replace('kept-1', 'r-2').replace('Kept exactly', 'No reply address').replace(/Reply-To:.*\r\n/, ''), u.address);
  assert.deepEqual((await start((await find(u, 'No reply address')).id, 'reply')).to.map((p: any) => p.address), ['zoe@friend.example']);
});

// --- 9. Spam ---

const clean = { subject: 'Lunch', text: 'See you at noon', html: '<p>See you at noon</p>', attachments: [] };
const proven = { spf: 'pass', dkim: 'pass', dmarc: 'pass', verified: 'friend.example' }, nothing = { spf: 'none', dkim: 'none', dmarc: 'none', verified: null };

test('9. every point of a spam score has a named reason, and a group of rules has a ceiling', async () => {
  assert.deepEqual(judge({ ...clean, from: { name: 'Zoe', address: 'zoe@friend.example' }, auth: proven }), { score: 0, signals: [] });
  const rules = (m: object) => judge({ ...clean, ...m } as any).signals.map((s) => s.rule);
  assert.deepEqual(rules({ auth: { ...nothing, dmarc: 'fail', policy: 'none' } }), ['dmarc_fail', 'nothing_proven']);
  assert.deepEqual(rules({ from: { name: 'PayPal Service', address: 'x@crook.example' }, auth: { ...proven, verified: 'crook.example' } }), ['poses_as_company']);
  assert.deepEqual(rules({ from: { name: 'PayPal', address: 'x@paypal.com' }, auth: { ...proven, verified: 'paypal.com' } }), []);
  assert.deepEqual(rules({ from: { name: 'Apple Bakery', address: 'x@bakery.example' }, auth: { ...proven, verified: 'bakery.example' } }), [], 'a business that shares a word isn’t a fraud');
  assert.deepEqual(rules({ from: { name: 'ceo@bank.example', address: 'x@crook.example' }, auth: proven }), ['name_shows_other_address']);
  assert.deepEqual(rules({ html: '<a href="http://192.0.2.1/x">Open</a>', auth: proven }), ['link_to_bare_number']);
  assert.deepEqual(rules({ attachments: [{ filename: 'invoice.html' }], auth: proven }), ['web_page_attached']);
  assert.deepEqual(rules({ attachments: [{ filename: 'invoice.html' }] }), [], 'a person’s own mail isn’t judged by rules for strangers');
  const loud = judge({ ...clean, subject: 'YOU HAVE WON $$$!!!', text: 'you have won, claim your prize, wire transfer, act now, no risk, next of kin, 100% free', auth: proven });
  assert.equal(loud.score, 7, 'the content group stops at its ceiling');

  const u = await make(); await arrive(ODD.replace('kept-1', 's-1').replace('Kept exactly', 'With reasons'), u.address);
  const [m] = await db.query(`select spam_score, spam_signals from messages where user_id = $1 and subject = 'With reasons'`, [u.id]);
  assert.equal(m!.spam_signals[0].rule, 'nothing_proven'); assert.equal(Number(m!.spam_score), 1);
});

test('9. names that borrow Tomex’s are caught, and names that only resemble it aren’t', () => {
  for (const name of ['TomexMail Support', 'TomexSupport', 'tomex-security', 'Τоmex Tеam', 'T0mex', 'TomexMail', 'Tomex Account Team', 'to\u200bmex']) assert.ok(posesAsUs(name), name);
  for (const name of ['Automex Ltd', 'Tomexico Travel', 'Tom Exley', 'Customex']) assert.ok(!posesAsUs(name), name);
});

test('9. an outside filter adds its opinion, can’t excuse what Tomex’s own rules caught, and may fail without harm', async () => {
  const u = await make();
  useScorer(async () => ({ rule: 'rspamd: add header', points: 5 }));
  await arrive(ODD.replace('kept-1', 'f-1').replace('Kept exactly', 'Filter says junk'), u.address);
  assert.ok(await find(u, 'Filter says junk', 'spam'));
  useScorer(async () => ({ rule: 'rspamd: no action', points: 0 }));
  await arrive(ODD.replace('kept-1', 'f-2').replace('Kept exactly', 'YOU HAVE WON BIG!!!').replace('Hello ', 'claim your prize, act now, wire transfer '), u.address);
  assert.ok(await find(u, 'YOU HAVE WON BIG!!!', 'spam'));
  useScorer(async () => { throw new Error('filter is down'); });
  await arrive(ODD.replace('kept-1', 'f-3').replace('Kept exactly', 'Filter is down'), u.address);
  assert.ok(await find(u, 'Filter is down'));
  useScorer(null);
});

test('9. the Rspamd adapter sends what it needs and reads its answer (against a stand-in, not a real Rspamd)', async () => {
  const { createServer: http } = await import('node:http');
  let seen: any, answer: object = { score: 18, action: 'reject' };
  const s = http((req, res) => { const c: Buffer[] = []; req.on('data', (d) => c.push(d)); req.on('end', () => { seen = { url: req.url, headers: req.headers, body: Buffer.concat(c).toString() }; res.end(JSON.stringify(answer)); }); });
  await new Promise<void>((r) => s.listen(0, '127.0.0.1', r));
  const ask = rspamd(`http://127.0.0.1:${(s.address() as any).port}`, 'secret');
  assert.deepEqual(await ask({ raw: Buffer.from(ODD), ip: '192.0.2.9', helo: 'mail.x', from: 'zoe@friend.example', to: ['a@tomex.com'] }), { rule: 'rspamd: reject', points: 10 });
  assert.deepEqual([seen.url, seen.headers.ip, seen.headers.from, seen.headers.rcpt, seen.headers.password, seen.body], ['/checkv2', '192.0.2.9', 'zoe@friend.example', 'a@tomex.com', 'secret', ODD]);
  answer = { hello: 1 }; await assert.rejects(ask({ raw: Buffer.from('x'), from: '', to: [] }), /does not understand/);
  s.close();
});

// --- Other findings from the audit ---

test('strangers can’t lock someone out, guessing from everywhere is still limited, and one /64 is one connection', async () => {
  const u = await make(), from = (ip: string) => (password: string) => t.app.inject({ method: 'POST', url: '/api/auth/login', remoteAddress: ip, headers: { 'x-tomex': '1', 'user-agent': 'x' }, payload: { address: u.address, password } }).then((r) => r.statusCode);
  await db.query('delete from rate_limits');
  for (let i = 0; i < 10; i++) assert.equal(await from('203.0.113.5')('wrong-guess-here'), 401);
  assert.equal(await from('203.0.113.5')(PASSWORD), 429, 'the guesser is stopped');
  assert.equal(await from('198.51.100.7')(PASSWORD), 200, 'someone else, elsewhere, is not');
  await db.query('delete from rate_limits');
  for (let i = 0; i < 60; i++) await from(`203.0.113.${i}`)('wrong-guess-here');
  assert.equal(await from('192.0.2.200')('wrong-guess-here'), 429, 'many places at once share a second limit');
  assert.equal(await from('127.0.0.1')(PASSWORD), 200, 'which doesn’t apply where the holder has signed in before');
  await db.query('delete from rate_limits');
  for (let i = 0; i < 10; i++) await from(`2001:db8:1:2::${i + 1}`)('wrong-guess-here');
  assert.equal(await from('2001:db8:1:2:ffff::9')('wrong-guess-here'), 429);
  assert.equal(await from('2001:db8:1:3::1')('wrong-guess-here'), 401);
  assert.deepEqual(['1.2.3.4', '::ffff:1.2.3.4', '2001:DB8::1', '2001:db8:0:0:1::', 'fe80::1%eth0', '::1'].map(networkOf), ['1.2.3.4', '1.2.3.4', '2001:db8:0:0::/64', '2001:db8:0:0::/64', 'fe80:0:0:0::/64', '0:0:0:0::/64']);
  await db.query('delete from rate_limits');
});

test('a stranger asking for resets can’t stop the holder asking, or fill their recovery inbox', async () => {
  const u = await make(); await t.confirmed(u, 'me2@friend.example'); await db.query('delete from rate_limits');
  const ask = (ip: string) => t.app.inject({ method: 'POST', url: '/api/auth/recover/request', remoteAddress: ip, headers: { 'x-tomex': '1' }, payload: { address: u.address } }).then((r) => r.statusCode);
  for (let i = 0; i < 6; i++) await ask('203.0.113.5');
  assert.equal(await ask('203.0.113.5'), 429); assert.equal(await ask('198.51.100.7'), 200);
  await drain(); relayed.length = 0;
  for (let i = 0; i < 40; i++) { assert.equal(await ask(`203.0.113.${100 + i}`), 200, 'the answer gives nothing away'); await drain(); }
  assert.ok(relayed.length <= 10, `${relayed.length} mails`);
  await db.query('delete from rate_limits');
});

test('a recovery address at Tomex doesn’t raise the sending limit', async () => {
  const u = await make(0); await t.confirmed(u, 'person1@tomex.com');
  const res = await u.post(`/api/mail/drafts/${await u.draft(crowd(51, 'z'), 'Too many')}/send`);
  assert.equal(res.body.error.code, 'daily_limit'); assert.match(res.body.error.message, /recovery email at another provider doubles/);
  await t.confirmed(u, 'real@friend.example');
  assert.equal((await u.post(`/api/mail/drafts/${await u.draft(crowd(51, 'z'), 'Now fine')}/send`)).status, 200);
});

test('passwords: stronger hashes, renewed quietly at sign-in, and easy ones refused', async () => {
  const u = await make(), { scryptSync } = await import('node:crypto'), salt = Buffer.from('0123456789abcdef');
  const old = `scrypt$32768$8$1$${salt.toString('base64')}$${scryptSync(PASSWORD, salt, 32, { N: 32768, r: 8, p: 1, maxmem: 2 ** 27 }).toString('base64')}`;
  await db.query('update users set password_hash = $2 where id = $1', [u.id, old]);
  assert.equal((await new t.User().post('/api/auth/login', { address: u.address, password: 'not-the-password' })).status, 401);
  assert.equal((await db.query('select password_hash from users where id = $1', [u.id]))[0]!.password_hash, old, 'a wrong password changes nothing');
  assert.equal((await new t.User().post('/api/auth/login', { address: u.address, password: PASSWORD })).status, 200);
  const [{ password_hash: now }] = await db.query('select password_hash from users where id = $1', [u.id]) as any;
  assert.match(now, /^scrypt\$32768\$8\$3\$/); assert.ok(await verifyPassword(PASSWORD, now));
  for (const easy of ['Password123!', 'P@ssw0rd2024', 'qwertyuiop12', 'liverpool1892', 'sunshine-2023', 'abcabcabcabc', '1qaz2wsx3edc', 'iloveyou!!!!', '123456789012', 'tomexmail2025', 'dragonmonkey1', 'aaaaaaaaaaaa']) assert.ok(easyToGuess(easy), easy);
  for (const fine of [PASSWORD, 'maple stove ticket', 'xK9#mP2vLq8w', 'my-dog-eats-lemons', 'Reykjavik-harbour-9', 'a-new-long-phrase']) assert.ok(!easyToGuess(fine), fine);
});

test('old sign-in records lose their network address, then go', async () => {
  const u = await make(), add = (days: number) => db.query(`insert into security_events (user_id, kind, detail, ip, user_agent, created_at) values ($1,'sign_in','','203.0.113.9','x', now() - make_interval(days => $2))`, [u.id, days]);
  await add(10); await add(100); await add(400); await sweep(ctx);
  assert.deepEqual((await db.query(`select ip from security_events where user_id = $1 and user_agent = 'x' order by created_at desc`, [u.id])).map((r) => r.ip), ['203.0.113.9', '']);
});

test('a relay without encryption is refused in production, except on the same machine', async () => {
  const relay = (url: string, requireTls: boolean) => { delivery.resetRelay(); Object.assign(config.outbound, { smtpUrl: url, requireTls }); const o = (delivery.relay().transporter as any).options; return o.requireTLS; };
  assert.deepEqual([relay('smtp://relay.example:587', true), relay('smtp://127.0.0.1:25', true), relay('smtp://relay.example:587', false)], [true, false, false]);
  Object.assign(config.outbound, { requireTls: false }); await relayTo(sinkPort);
});
