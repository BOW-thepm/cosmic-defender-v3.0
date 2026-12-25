/** Running the service: abuse, bounces, complaints, known senders and the operators' commands.
 *  All mail here is simulated on this machine with invented senders and a made-up DNS zone. No outside provider is involved. */
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { writeFile, readFile } from 'node:fs/promises';
import { createServer, type Socket } from 'node:net';
import { join } from 'node:path';
import { after, test } from 'node:test';
import nodemailer from 'nodemailer';
import { SMTPServer } from 'smtp-server';
import { boot, config, delivery, PASSWORD } from './helpers.ts';
import * as ops from '../src/services/operations.ts';
import { inboundServer, processInbound } from '../src/services/inbound.ts';
import { noticeDelays, scanDue } from '../src/services/scanning.ts';
import { beat } from '../src/services/status.ts';
import { sweep } from '../src/worker.ts';

const t = await boot();
const { db, ctx } = t;
const owner = await t.signUp('boss.lady');
const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(), pub = publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
const zone: Record<string, string> = {
  's1._domainkey.vendor.example': `v=DKIM1; k=rsa; p=${pub}`, 's1._domainkey.crook.example': `v=DKIM1; k=rsa; p=${pub}`,
  'crook.example': 'v=spf1 ip4:127.0.0.1 -all', 'friend.example': 'v=spf1 ip4:127.0.0.1 -all', '_dmarc.friend.example': 'v=DMARC1; p=none',
};
const mx = inboundServer(ctx, async (name, type) => { if (type === 'TXT' && zone[name]) return [[zone[name]]]; throw Object.assign(new Error('none'), { code: 'ENOTFOUND' }); });
const listen = (s: SMTPServer) => new Promise<number>((ok) => { const l = s.listen(0, '127.0.0.1', () => ok((l.address() as any).port)); });
const mxPort = await listen(mx);
const from = (signer?: string) => nodemailer.createTransport({ host: '127.0.0.1', port: mxPort, ignoreTLS: true, name: 'mail.sender.example', ...(signer ? { dkim: { domainName: signer, keySelector: 's1', privateKey: pem } } : {}) } as any);
const plain = from(), vendor = from('vendor.example'), crook = from('crook.example');
const outside = async (via: any, to: string, subject: string, extra: object = {}) => { await via.sendMail({ from: 'Zoe <zoe@friend.example>', to, subject, text: 'Hello', ...extra }); await processInbound(ctx); };
const SPAMMY = { text: 'Your account has been suspended. Verify your account now. Act now, claim your prize.', html: '<p>Your account has been suspended. Verify your account now. Act now.</p><a href="https://a.example/x">www.b.example</a>' };

const relayed: { from: string; to: string; text: string }[] = [];
const sink = new SMTPServer({ authOptional: true, disabledCommands: ['AUTH', 'STARTTLS'],
  onData(s, session, done) { let raw = ''; s.on('data', (c) => (raw += c)); s.on('end', () => { relayed.push({ from: (session.envelope.mailFrom as any).address, to: session.envelope.rcptTo[0]!.address, text: raw.replace(/=\r\n/g, '').replace(/=3D/g, '=') }); done(); }); } });
const sinkPort = await listen(sink);
const outgoing = async (on: boolean) => { (config.outbound as any).smtpUrl = on ? `smtp://127.0.0.1:${sinkPort}` : undefined; await beat(db, 'worker'); };

let scanner: 'on' | 'down' = 'on';
const clamd = createServer((s: Socket) => {
  if (scanner === 'down') return s.destroy();
  const got: Buffer[] = []; s.on('error', () => {});
  s.on('data', (d) => { got.push(d); const all = Buffer.concat(got); if (all.toString().startsWith('zVERSION')) return s.end('ClamAV 1.0/1/today\0'); if (all.subarray(-4).equals(Buffer.alloc(4))) s.end(all.includes('VIRUS') ? 'stream: Test.Virus FOUND\0' : 'stream: OK\0'); });
});
await new Promise<void>((r) => clamd.listen(0, '127.0.0.1', r));
const scanning = (on: boolean) => { (config as any).clamd = on ? { host: '127.0.0.1', port: (clamd.address() as any).port } : undefined; };
after(async () => { delivery.resetRelay(); for (const s of [mx, sink]) await new Promise<void>((r) => s.close(() => r())); clamd.close(); await t.close(); });

let n = 0;
async function make() {
  const u = await t.signUp(`person${++n}`);
  await db.query(`update users set created_at = now() - interval '30 days' where id = $1`, [u.id]);
  return Object.assign(u, { address: `person${n}@tomex.com` });
}
const subjects = async (u: { list: (q?: string) => Promise<any[]> }, folder = 'inbox') => (await u.list(`folder=${folder}`)).map((m) => m.subject);
const lastAudit = async (action: string) => (await db.query('select * from audit_log where action = $1 order by id desc limit 1', [action]))[0]!;
const refusals = async (recipient: string) => db.query('select sender, outcome, detail, times, mailbox_id from inbound_log where recipient = $1 order by id', [recipient]);

test('suspended: signed out at once, mail keeps arriving, nothing is erased, and it all comes back', async () => {
  const u = await make();
  await outside(plain, u.address, 'Old news');
  await db.query(`update messages set folder = 'trash', trashed_at = now() - interval '29 days' where user_id = $1 and subject = 'Old news'`, [u.id]);
  const pending = await u.draft(['boss.lady@tomex.com'], 'Not yet sent'); await u.post(`/api/mail/drafts/${pending}/send`);
  await ops.suspend(db, 'Test', u.address, 'Sent spam');
  await assert.rejects(ops.suspend(db, 'Test', u.address, 'Again'), /already/);
  assert.equal((await u.get('/api/me')).status, 401);
  assert.equal((await new t.User().post('/api/auth/login', { address: u.address, password: PASSWORD })).body.error.code, 'suspended');
  assert.equal((await new t.User().post('/api/auth/login', { address: u.address, password: 'wrong-password-here' })).status, 401, 'a stranger isn’t told');
  assert.equal((await new t.User().post('/api/auth/recover/key', { address: u.address, recoveryKey: u.recoveryKey, password: 'a-new-long-phrase' })).status, 400);
  assert.equal(await t.flush(), 0, 'mail waiting to leave doesn’t');

  await outside(plain, u.address, 'While suspended'); await outside(plain, u.address, 'With a file', { attachments: [{ filename: 'plan.txt', content: 'plan' }] });
  await owner.send([u.address], 'From inside'); await t.flush();
  await db.query(`update messages set trashed_at = now() - interval '200 days' where user_id = $1 and folder = 'trash'`, [u.id]);
  await sweep(ctx);
  assert.equal((await db.query('select 1 from users where id = $1', [u.id])).length, 1);

  await ops.restore(db, 'Test', u.address, 'It was a mistake');
  assert.equal((await u.signIn(u.address)).status, 200);
  const inbox = await subjects(u);
  for (const s of ['While suspended', 'With a file', 'From inside']) assert.ok(inbox.includes(s), s);
  await sweep(ctx);
  assert.deepEqual(await subjects(u, 'trash'), ['Old news'], 'Trash gets its full 30 days again');
  assert.ok((await subjects(u, 'drafts')).includes('Not yet sent'), 'and unsent mail is back in Drafts');
  const said = await lastAudit('Suspended an account');
  assert.deepEqual([said.actor_name, said.target, said.detail], ['Test', u.address, 'Sent spam']);
});

test('a full suspended mailbox still has room, and a full active one asks senders to wait', async () => {
  const u = await make();
  await db.query('update users set storage_used = (select storage_bytes + 1 from plans p where p.id = plan_id) where id = $1', [u.id]);
  await assert.rejects(outside(plain, u.address, 'Too much'), /452|full/);
  assert.deepEqual((await refusals(u.address)).map((r) => [r.outcome, r.detail]), [['deferred', 'Mailbox full']]);
  await ops.suspend(db, 'Test', u.address, 'Test');
  await outside(plain, u.address, 'Kept anyway');
  assert.equal((await db.query(`select 1 from messages where user_id = $1 and subject = 'Kept anyway'`, [u.id])).length, 1);
});

test('trusted senders skip scoring only when their signature proves the domain', async () => {
  const u = await make();
  for (const [bad, code] of [['gmail.com', 'public_domain'], ['tomex.com', 'own_domain'], ['not a domain', 'invalid'], ['com', 'invalid']]) await assert.rejects(ops.trust(db, 'Test', bad, 'why not'), (e: any) => e.code === code);
  const alert = (via: any, subject: string, o: object = {}) => outside(via, u.address, subject, { from: 'Vendor <alerts@vendor.example>', ...SPAMMY, ...o });
  await alert(vendor, 'Before trust');
  await ops.trust(db, 'Test', '@Vendor.example', 'Sends sign-in links');
  await alert(vendor, 'Signed by them');
  await alert(plain, 'Only says so');                                                      // the right address, no proof
  await alert(crook, 'Signed by someone else');                                             // a valid signature from another domain
  await alert(plain, 'Envelope tricks', { envelope: { from: 'x@crook.example', to: u.address } }); // SPF passes for another domain
  await alert(vendor, 'Subdomain', { from: 'a@mail.vendor.example' });                      // proven, but not the listed domain
  await alert(vendor, 'Lookalike', { from: 'alerts@vendor.example.crook.example' });
  const spam = await subjects(u, 'spam');
  assert.deepEqual((await subjects(u)).filter((s) => ['Before trust', 'Signed by them', 'Only says so'].includes(s)), ['Signed by them']);
  for (const s of ['Before trust', 'Only says so', 'Signed by someone else', 'Envelope tricks', 'Subdomain', 'Lookalike']) assert.ok(spam.includes(s), s);
  const shown = async (subject: string, folder: string) => (await u.get(`/api/mail/messages/${(await u.list(`folder=${folder}`)).find((m) => m.subject === subject)!.id}`)).body.auth;
  assert.deepEqual([(await shown('Signed by them', 'inbox')).trusted, (await shown('Signed by someone else', 'spam')).verified], [true, null]);

  scanning(true);
  try { await alert(vendor, 'Trusted but infected', { text: 'Hi', html: undefined, attachments: [{ filename: 'a.pdf', content: 'VIRUS' }] }); } finally { scanning(false); }
  assert.ok((await subjects(u, 'spam')).includes('Trusted but infected'), 'trust never skips the virus check');
  await assert.rejects(alert(vendor, 'Program', { attachments: [{ filename: 'a.exe', content: 'MZ' }] }), /not accepted/);

  await ops.distrust(db, 'Test', 'vendor.example', 'No longer');
  await alert(vendor, 'After trust ended');
  assert.ok((await subjects(u, 'spam')).includes('After trust ended'));
});

test('a holder’s own “not spam” also needs proof, and nobody outside can sign as a Tomex address', async () => {
  const u = await make(), alert = (via: any, subject: string) => outside(via, u.address, subject, { from: 'Vendor <news@vendor.example>', ...SPAMMY });
  await alert(vendor, 'First');
  const [m] = await u.list('folder=spam'); await u.post('/api/mail/act', { ids: [m.id], action: 'not_spam' });
  await alert(vendor, 'Real'); await alert(plain, 'Fake');
  assert.ok((await subjects(u)).includes('Real')); assert.ok((await subjects(u, 'spam')).includes('Fake'));
  await assert.rejects(outside(crook, u.address, 'Wire the money', { from: 'Boss <boss.lady@tomex.com>' }), /Unauthenticated/, 'any valid signature used to be enough');
});

test('every refusal is on record, repeats are counted, and guessing can’t flood the log', async () => {
  const u = await make();
  for (let i = 0; i < 3; i++) await assert.rejects(outside(plain, 'nobody.here@tomex.com', 'x'));
  assert.deepEqual((await refusals('nobody.here@tomex.com')).map((r) => [r.outcome, r.detail, r.times]), [['rejected', 'No such mailbox', 3]]);
  await assert.rejects(outside(plain, u.address, 'x', { attachments: [{ filename: 'secret-plan.exe', content: 'MZ' }] }));
  await assert.rejects(plain.sendMail({ envelope: { from: 'zoe@friend.example', to: u.address, size: 1 } as any, raw: Buffer.concat([Buffer.from('Subject: big\r\n\r\n'), Buffer.alloc(config.maxMessageBytes * 1.4 + 1000, 'a\r\n')]) }), /too large/i);
  const put = ctx.blobs.put; ctx.blobs.put = async () => { throw new Error('disk full'); };
  await assert.rejects(outside(plain, u.address, 'x'), /451|Temporary/); ctx.blobs.put = put;
  assert.deepEqual((await refusals(u.address)).map((r) => [r.outcome, r.detail]), [['rejected', 'Attachment type not accepted'], ['rejected', 'Message is too large'], ['deferred', 'Tomex could not store it. The sender was asked to try again']]);
  await outside(plain, u.address, 'Second try'); assert.ok((await subjects(u)).includes('Second try'));

  const before = (await db.query('select count(*)::int as n from inbound_log'))[0]!.n;
  for (let i = 0; i < 70; i++) await plain.sendMail({ from: 'guess@friend.example', to: `guess${i}@tomex.com`, text: 'x' }).catch(() => {});
  const rows = (await db.query('select count(*)::int as n from inbound_log'))[0]!.n - before;
  assert.ok(rows > 40 && rows <= 51, `${rows} lines for 70 guesses`);
  assert.ok((await db.query(`select times from inbound_log where detail like 'Guessing addresses%'`))[0]!.times >= 19);
  assert.ok((await ops.trace(db, u.address)).incoming.some((r) => r.detail === 'Message is too large'), 'and operators can find it by address');
});

test('received files: locked while waiting, the holder told of delay, arrival and removal', async () => {
  const u = await make();
  scanning(true); scanner = 'down';
  try {
    await outside(plain, u.address, 'Two files', { attachments: [{ filename: 'good.pdf', content: 'fine' }] });
    await outside(plain, u.address, 'Bad file', { attachments: [{ filename: 'bad.pdf', content: 'VIRUS' }] });
    const id = async (s: string, f = 'inbox') => (await u.list(`folder=${f}`)).find((m) => m.subject === s)!.id;
    const good = (await u.get(`/api/mail/messages/${await id('Two files')}`)).body.attachments[0].id, bad = (await u.get(`/api/mail/messages/${await id('Bad file')}`)).body.attachments[0].id;
    assert.equal((await u.get(`/api/mail/attachments/${good}`)).status, 423);
    const retry = async () => { await db.query('update attachments set next_scan_at = now()'); await scanDue(ctx, 50); };
    for (let i = 0; i < 3; i++) await retry();
    await noticeDelays(ctx); assert.ok(!(await subjects(u)).some((s) => s.startsWith('Files are delayed')), 'not after a moment');
    await db.query(`update attachments set created_at = now() - interval '11 minutes'`);
    await noticeDelays(ctx); await noticeDelays(ctx);
    assert.equal((await subjects(u)).filter((s) => s.startsWith('Files are delayed')).length, 2, 'once for each message');
    scanner = 'on'; await retry();
    assert.equal((await u.get(`/api/mail/attachments/${good}`)).status, 200);
    assert.equal((await u.get(`/api/mail/attachments/${bad}`)).status, 410);
    const inbox = await subjects(u);
    assert.deepEqual([inbox.filter((s) => s === 'Files are ready: Two files').length, inbox.filter((s) => s === 'A file sent to you was removed').length], [1, 1]);
    assert.ok((await subjects(u, 'spam')).includes('Bad file'));
    await outside(plain, u.address, 'Caught on arrival', { attachments: [{ filename: 'x.pdf', content: 'VIRUS' }] });
    assert.equal((await subjects(u)).filter((s) => s === 'A file sent to you was removed').length, 2);
  } finally { scanning(false); scanner = 'on'; }
});

test('a stored file that changed after its check is never handed out', async () => {
  const u = await make();
  await outside(plain, u.address, 'Checked', { attachments: [{ filename: 'a.pdf', content: 'original' }] });
  const [m] = (await u.list()).filter((x) => x.subject === 'Checked');
  const file = (await u.get(`/api/mail/messages/${m.id}`)).body.attachments[0].id;
  assert.equal((await u.get(`/api/mail/attachments/${file}`)).status, 200);
  const key = (await db.query('select storage_key from attachments where id = $1', [file]))[0]!.storage_key.split('/').at(-1);
  const path = join(config.dataDir, 'blobs/blob', key.slice(0, 2), key);
  assert.equal(await readFile(path, 'utf8'), 'original'); await writeFile(path, 'swapped!');
  assert.equal((await u.get(`/api/mail/attachments/${file}`)).status, 409);
});

/** Sends mail to outside addresses through the pretend relay, and gives back each one's return address. */
async function sendOut(u: Awaited<ReturnType<typeof make>>, to: string[], subject: string) {
  await db.query('delete from rate_limits');
  const id = await u.send(to, subject); await t.flush();
  relayed.length = 0; while (await delivery.deliverExternal(ctx)) { /* until the queue is empty */ }
  return { id, sent: [...relayed] };
}
/** What another provider sends back when it took a message and then couldn't deliver it. */
const dsn = (to: string, status: string, action: string) => ({ envelope: { from: '', to }, raw: `From: Mail Delivery <mailer-daemon@friend.example>\r\nTo: ${to}\r\nSubject: Undeliverable\r\nMIME-Version: 1.0\r\nContent-Type: multipart/report; report-type=delivery-status; boundary=b\r\n\r\n--b\r\nContent-Type: text/plain\r\n\r\nSorry.\r\n--b\r\nContent-Type: message/delivery-status\r\n\r\nReporting-MTA: dns; friend.example\r\n\r\nFinal-Recipient: rfc822; x@friend.example\r\nAction: ${action}\r\nStatus: ${status}\r\nDiagnostic-Code: smtp; 550 No such user here\r\n--b--\r\n` });
const feedback = (to: string, original: string) => ({ envelope: { from: 'fbl@friend.example', to }, raw: `From: fbl@friend.example\r\nTo: ${to}\r\nSubject: Complaint\r\nMIME-Version: 1.0\r\nContent-Type: multipart/report; report-type=feedback-report; boundary=b\r\n\r\n--b\r\nContent-Type: message/feedback-report\r\n\r\nFeedback-Type: abuse\r\nVersion: 1\r\n--b\r\nContent-Type: message/rfc822\r\n\r\nReturn-Path: <${original}>\r\nSubject: Hello\r\n--b--\r\n` });
const report = async (mail: any) => { await plain.sendMail(mail); await processInbound(ctx); };

test('bounces after acceptance: matched by a signed return address, told to the sender once, and impossible to fake', async () => {
  await outgoing(true);
  try {
    const u = await make(), { id, sent } = await sendOut(u, ['gone@friend.example'], 'Are you there');
    const back = sent[0]!.from, state = async () => (await u.get(`/api/mail/messages/${id}`)).body.deliveries[0];
    assert.match(back, /^bounces\+[0-9a-f]{32}-[0-9a-f]{16}@tomex\.com$/);
    assert.equal((await state()).status, 'accepted');
    for (const fake of [back.replace(/-[0-9a-f]{16}/, '-0123456789abcdef'), 'bounces@tomex.com', 'bounces+x@tomex.com']) await assert.rejects(report(dsn(fake, '5.1.1', 'failed')), /No such mailbox/);
    await report(dsn(back, '4.4.1', 'delayed')); assert.equal((await state()).status, 'accepted', 'a delay is not a failure');
    await report({ envelope: { from: '', to: back }, raw: `Subject: Out of office\r\n\r\nBack on Monday` }); assert.equal((await state()).status, 'accepted', 'nor is a holiday');
    await report(dsn(back, '5.1.1', 'failed')); await report(dsn(back, '5.1.1', 'failed'));
    assert.equal((await state()).status, 'bounced'); assert.match((await state()).detail, /No such user here/);
    assert.equal((await subjects(u)).filter((s) => s === 'Not delivered: Are you there').length, 1);
  } finally { await outgoing(false); }
});

test('sending pauses for a day when most mail bounces, and a few wrong addresses never cause that', async () => {
  await outgoing(true);
  try {
    const people = (k: number, at = 0) => Array.from({ length: k }, (_, i) => `p${at + i}@friend.example`);
    const careful = await make(); // 14 wrong addresses among 60
    const ok = await sendOut(careful, people(60), 'Club news');
    for (const s of ok.sent.slice(0, 14)) await report(dsn(s.from, '5.1.1', 'failed'));
    assert.equal((await careful.get('/api/me')).body.sendingPausedUntil, null);
    const big = await sendOut(careful, people(60, 100), 'More news'); // now 20 of 120
    for (const s of big.sent.slice(0, 6)) await report(dsn(s.from, '5.1.1', 'failed'));
    assert.equal((await careful.get('/api/me')).body.sendingPausedUntil, null, 'a small share of a long list is ordinary');

    const spammer = await make(), out = await sendOut(spammer, people(30, 300), 'Offer');
    await spammer.draft([], 'x');
    for (const s of out.sent.slice(0, 15)) await report(dsn(s.from, '5.1.1', 'failed'));
    assert.ok((await spammer.get('/api/me')).body.sendingPausedUntil);
    assert.ok((await subjects(spammer)).includes('Sending outside Tomex is paused for a day'), 'they are told');
    const blocked = await spammer.post(`/api/mail/drafts/${await spammer.draft(['z@friend.example'], 'Again')}/send`);
    assert.equal(blocked.body.error.code, 'sending_paused'); assert.match(blocked.body.error.message, /came back undelivered.*draft is saved/);
    await spammer.send(['boss.lady@tomex.com'], 'Inside still works'); await t.flush();
    assert.ok((await subjects(owner)).includes('Inside still works'));
    // What was already waiting waits, and goes out when an operator or the clock ends the pause.
    await db.query(`insert into deliveries (user_id, message_id, recipient, route, status) select $1, $2, 'late@friend.example', 'external', 'queued'`, [spammer.id, out.id]);
    assert.equal(await delivery.deliverExternal(ctx), 0);
    await ops.resumeSending(db, 'Test', spammer.address, 'Explained: an old address book');
    assert.equal((await spammer.get('/api/me')).body.sendingPausedUntil, null);
    assert.equal(await delivery.deliverExternal(ctx), 1);
  } finally { await outgoing(false); }
});

test('complaints from other providers are matched to the sender, and three different people pause it', async () => {
  await outgoing(true);
  try {
    const u = await make(), { sent } = await sendOut(u, ['a@friend.example', 'b@friend.example', 'c@friend.example'], 'Hello');
    const paused = async () => Boolean((await u.get('/api/me')).body.sendingPausedUntil);
    await report(feedback('complaints@tomex.com', 'bounces+made-up@tomex.com'));
    await report(feedback('complaints@tomex.com', sent[0]!.from)); await report(feedback('complaints@tomex.com', sent[0]!.from));
    await report(feedback('complaints@tomex.com', sent[1]!.from));
    assert.equal(await paused(), false, 'one person pressing twice counts once');
    await report(feedback('complaints@tomex.com', sent[2]!.from));
    assert.equal(await paused(), true);
    assert.equal((await ops.suspects(db)).sending.find((s) => s.username === u.address.split('@')[0])!.complained, 3);
  } finally { await outgoing(false); }
});

test('reports from people inside Tomex are kept for operators and never act by themselves', async () => {
  const u = await make(); await u.send(['boss.lady@tomex.com'], 'Annoying'); await t.flush();
  const id = (await owner.list()).find((m) => m.subject === 'Annoying')!.id;
  assert.equal((await owner.post(`/api/mail/messages/${id}/report`, { reason: 'spam', note: 'Stop', shareExcerpt: false })).status, 200);
  assert.equal((await u.get('/api/me')).status, 200);
  const [r] = (await ops.reports(db)).filter((x) => x.sender === u.address);
  await ops.resolveReport(db, 'Test', r!.id, 'dismissed', 'A disagreement');
  await assert.rejects(ops.resolveReport(db, 'Test', r!.id, 'dismissed', 'x'), /no open report/);
});

test('the emergency stop closes registration, and nothing else', async () => {
  const u = await make();
  await ops.setRegistration(db, 'Test', false, 'A flood of robots');
  assert.equal((await u.get('/api/config')).body.registrationOpen, false);
  assert.equal((await new t.User().register('late.comer')).body.error.code, 'registration_closed');
  assert.equal((await new t.User().signIn(u.address)).status, 200);
  await ops.setRegistration(db, 'Test', true, 'Over');
  assert.equal((await new t.User().register('late.comer')).status, 200);
});

test('operators’ log: every change is in it, nothing can be altered, and status shows no mail', async () => {
  assert.ok((await ops.log(db)).some((l) => l.action === 'Closed registration' && l.detail === 'A flood of robots'));
  for (const sql of [`update audit_log set detail = 'x'`, 'delete from audit_log']) await assert.rejects(db.query(sql), /only be added to/);
  const seen = JSON.stringify([await ops.status(db), await ops.suspects(db), await ops.trace(db, 'person1@tomex.com'), await ops.account(db, 'person1')]);
  assert.doesNotMatch(seen, /Old news|password|recovery|totp/);
});
