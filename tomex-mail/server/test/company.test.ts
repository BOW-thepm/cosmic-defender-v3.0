/** The company service: administrators make every mailbox, one named person holds each, and everything done to one is on record.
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
import { inboundServer, processInbound } from '../src/services/inbound.ts';
import { noticeDelays, scanDue } from '../src/services/scanning.ts';
import { beat } from '../src/services/status.ts';
import { sweep } from '../src/worker.ts';

const t = await boot();
const { db, ctx } = t;
const owner = await t.signUp('boss'), second = await t.signUp('chair'), operator = await t.signUp('office'), support = await t.signUp('desk');
for (const [u, role] of [[owner, 'owner'], [second, 'owner'], [operator, 'operator'], [support, 'support']] as const) await db.query('update users set role = $2 where id = $1', [u.id, role]);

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

const relayed: { to: string; text: string }[] = [];
let relay: 'ok' | 'refuse' = 'ok';
const sink = new SMTPServer({ authOptional: true, disabledCommands: ['AUTH', 'STARTTLS'],
  onRcptTo: (_a, _s, done) => done(relay === 'refuse' ? Object.assign(new Error('No such user'), { responseCode: 550 }) : null),
  onData(s, session, done) { let raw = ''; s.on('data', (c) => (raw += c)); s.on('end', () => { relayed.push({ to: session.envelope.rcptTo[0]!.address, text: raw.replace(/=\r\n/g, '').replace(/=3D/g, '=') }); done(); }); } });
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
const details = (over: object = {}) => ({ username: `box${++n}`, holderName: 'Ada Obi', holderContact: `ada${n}@friend.example`, purpose: 'Claude account for research', ...over });
/** Handing over the mail as well takes the address typed out, and every handover takes the owner's own password. */
const handover = (address: string, over: object = {}) => ({ ...details(), reason: 'Handover', history: 'transfer', confirmAddress: address, currentPassword: PASSWORD, ...over });
async function make(over: object = {}) {
  await db.query('delete from rate_limits');
  const res = await operator.post('/api/admin/users', details(over)); assert.equal(res.status, 200, JSON.stringify(res.body));
  const holder = new t.User();
  assert.equal((await holder.setUp(res.body.handoff.link)).status, 200);
  await db.query('update users set recovery_email_verified_at = now() where id = $1', [res.body.id]);
  await db.query('delete from deliveries where user_id = $1', [res.body.id]);
  return Object.assign(holder, { address: res.body.address as string, admin: `/api/admin/users/${res.body.id}` });
}
const status = (box: { admin: string }, to: string, by = operator) => by.post(`${box.admin}/status`, { status: to, reason: `Now ${to}` });
const subjects = async (u: { list: (q?: string) => Promise<any[]> }, folder = 'inbox') => (await u.list(`folder=${folder}`)).map((m) => m.subject);
const lastAudit = async (action: string) => (await db.query('select * from audit_log where action = $1 order by id desc limit 1', [action]))[0]!;
const refusals = async (recipient: string) => db.query('select sender, outcome, detail, times, mailbox_id from inbound_log where recipient = $1 order by id', [recipient]);

test('public sign-up, plans and self-closure are off, and answer nothing useful', async () => {
  const visitor = new t.User();
  const { body } = await visitor.get('/api/config');
  assert.deepEqual([body.publicService, body.requireTwoStep, body.plans], [false, true, []]);
  assert.equal((await visitor.get('/api/auth/username?u=boss')).status, 404);
  await db.query(`update settings set value = 'true' where key = 'registration_open'`);
  const reg = { firstName: 'A', lastName: 'B', username: 'sneaky', password: PASSWORD, acceptTerms: true };
  assert.equal((await visitor.post('/api/auth/register', reg)).body.error.code, 'registration_closed', 'the setting alone can’t open it');
  await db.query(`update settings set value = 'false' where key = 'registration_open'`);
  assert.equal((await support.post('/api/account/premium-interest')).status, 404);
  assert.equal((await support.post('/api/account/close', { currentPassword: PASSWORD })).body.error.code, 'company_mailbox');
});

test('an administrator creates a mailbox; only its holder ever knows the password', async () => {
  assert.equal((await support.post('/api/admin/users', details())).status, 403);
  for (const [field, over] of [['holderName', { holderName: '' }], ['purpose', { purpose: ' ' }], ['holderContact', { holderContact: 'nope' }], ['username', { username: 'security' }], ['username', { username: 'post.master' }], ['username', { username: 'boss' }]] as const) {
    const bad = await operator.post('/api/admin/users', details(over)); assert.equal(bad.body.error?.field, field, JSON.stringify([over, bad.body]));
  }
  assert.equal((await operator.post('/api/admin/users', details({ username: 'loop', holderContact: 'loop@tomex.com' }))).body.error.field, 'holderContact');

  const res = await operator.post('/api/admin/users', details({ username: 'accounts', holderName: 'Ada Obi' }));
  assert.deepEqual([res.status, res.body.address, res.body.handoff.via], [200, 'accounts@tomex.com', 'show']);
  assert.ok((await lastAudit('Was shown a setup link')).target === 'accounts@tomex.com', 'seeing a link is itself on record');
  const { body: before } = await owner.get(`/api/admin/users/${res.body.id}`);
  assert.deepEqual([before.setupPending, before.history.length, before.history[0].holder, before.history[0].by, before.history[0].to], ['created', 1, 'Ada Obi', 'office@tomex.com', null]);
  assert.equal((await new t.User().post('/api/auth/login', { address: 'accounts', password: '' })).status, 400);
  assert.equal((await new t.User().post('/api/auth/login', { address: 'accounts', password: PASSWORD })).status, 401, 'no password exists yet');
  await outside(plain, 'accounts@tomex.com', 'Before anyone moved in');

  const ada = new t.User(), token = res.body.handoff.link.split('token=')[1];
  assert.equal((await ada.post('/api/auth/setup/check', { token })).body.address, 'accounts@tomex.com');
  assert.equal((await ada.post('/api/auth/setup', { token, password: 'short' })).body.error.field, 'password');
  const both = await Promise.all([ada.post('/api/auth/setup', { token, password: PASSWORD }), new t.User().post('/api/auth/setup', { token, password: 'someone-elses-choice' })]);
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 400], 'a link works once');
  const [u] = await db.query('select * from users where id = $1', [res.body.id]);
  assert.match(u!.password_hash, /^scrypt\$/);
  for (const page of [await owner.get('/api/admin/users'), await owner.get(`/api/admin/users/${res.body.id}`), await owner.get('/api/admin/audit')]) {
    const text = JSON.stringify(page.body);
    for (const secret of [PASSWORD, 'someone-elses-choice', token, u!.password_hash, u!.recovery_key_hash]) assert.ok(!text.includes(secret));
  }
});

test('two-step sign-in is required of every holder, and can move but not be dropped', async () => {
  const { body } = await operator.post('/api/admin/users', details());
  const u = new t.User();
  await u.post('/api/auth/setup', { token: body.handoff.link.split('token=')[1], password: PASSWORD });
  u.id = body.id;
  assert.equal((await u.get('/api/me')).body.twoStepNeeded, true);
  for (const url of ['/api/mail/messages?folder=inbox', '/api/mail/counts', '/api/account/sessions', '/api/admin/users']) assert.equal((await u.get(url)).body.error?.code, 'two_step_required', url);
  assert.equal((await u.post('/api/mail/drafts', { mode: 'new' })).status, 403);
  assert.equal((await u.post('/api/account/password', { currentPassword: PASSWORD, password: 'a-new-long-phrase' })).status, 403);
  // A session from another day can't quietly add an authenticator without the password.
  await db.query(`update sessions set created_at = now() - interval '1 hour' where user_id = $1`, [u.id]);
  assert.equal((await u.post('/api/account/two-step/begin')).status, 403);
  const other = new t.User(); await other.post('/api/auth/login', { address: body.address, password: PASSWORD });
  assert.equal((await other.get('/api/me')).status, 200);
  await db.query(`update sessions set created_at = now() where user_id = $1`, [u.id]);
  await u.twoStep();
  assert.equal((await other.get('/api/me')).status, 401, 'sessions from before it was on have ended');
  assert.equal((await u.get('/api/mail/messages?folder=inbox')).status, 200);
  assert.equal((await new t.User().post('/api/auth/login', { address: body.address, password: PASSWORD })).body.step, 'code');

  assert.equal((await u.post('/api/account/two-step/disable', { currentPassword: PASSWORD })).status, 401, 'a password alone can’t take it off');
  assert.equal((await u.post('/api/account/two-step/disable', { currentPassword: PASSWORD, code: await u.code() })).status, 200);
  assert.equal((await u.get('/api/mail/messages?folder=inbox')).body.error.code, 'two_step_required', 'mail stays locked until the new one is set up');
  await u.twoStep();
  assert.equal((await u.get('/api/mail/messages?folder=inbox')).status, 200);
  assert.equal((await u.call('PUT', '/api/account/recovery', { currentPassword: PASSWORD, recoveryEmail: '' })).status, 400, 'a recovery email is required');
});

test('suspended: signed out at once, mail keeps arriving, nothing is erased, and it all comes back', async () => {
  const u = await make();
  await outside(plain, u.address, 'Old news');
  await db.query(`update messages set folder = 'trash', trashed_at = now() - interval '29 days' where user_id = $1 and subject = 'Old news'`, [u.id]);
  const pending = await u.draft(['boss@tomex.com'], 'Not yet sent'); await u.post(`/api/mail/drafts/${pending}/send`);
  assert.equal((await support.post(`${u.admin}/status`, { status: 'suspended', reason: 'x' })).status, 400, 'a reason is required');
  assert.equal((await status(u, 'suspended', support)).status, 200);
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

  assert.equal((await status(u, 'active', operator)).status, 200);
  assert.equal((await u.signIn(u.address)).status, 200);
  const inbox = await subjects(u);
  for (const s of ['While suspended', 'With a file', 'From inside']) assert.ok(inbox.includes(s), s);
  await sweep(ctx);
  assert.deepEqual(await subjects(u, 'trash'), ['Old news'], 'Trash gets its full 30 days again');
  assert.ok((await subjects(u, 'drafts')).includes('Not yet sent'), 'and unsent mail is back in Drafts');
  assert.match((await lastAudit('Suspended mailbox')).detail, /Active to Suspended\. Reason: Now suspended/);
  assert.equal((await lastAudit('Restored mailbox')).actor_name, 'office@tomex.com');
});

test('a full suspended mailbox still has room, and a full active one asks senders to wait', async () => {
  const u = await make();
  await db.query('update users set storage_used = (select storage_bytes + 1 from plans p where p.id = plan_id) where id = $1', [u.id]);
  await assert.rejects(outside(plain, u.address, 'Too much'), /452|full/);
  assert.deepEqual((await refusals(u.address)).map((r) => [r.outcome, r.detail]), [['deferred', 'Mailbox full']]);
  await status(u, 'suspended');
  await outside(plain, u.address, 'Kept anyway');
  assert.equal((await db.query(`select 1 from messages where user_id = $1 and subject = 'Kept anyway'`, [u.id])).length, 1);
});

test('deactivated: mail is kept for the grace period, then refused and logged; reversible', async () => {
  const u = await make();
  assert.equal((await status(u, 'deactivated', support)).status, 403);
  assert.equal((await status(u, 'deactivated')).status, 200);
  assert.equal((await new t.User().post('/api/auth/login', { address: u.address, password: PASSWORD })).body.error.code, 'deactivated');
  await outside(plain, u.address, 'In the grace period');
  await db.query(`update users set status_changed_at = now() - interval '31 days' where id = $1`, [u.id]);
  await assert.rejects(outside(plain, u.address, 'Too late'), /not accepting mail/);
  await assert.rejects(outside(plain, u.address, 'Too late'), /not accepting mail/);
  const [r] = await refusals(u.address).then((l) => l.filter((x) => x.outcome === 'rejected'));
  assert.deepEqual([r!.sender, r!.detail, r!.times, r!.mailbox_id], ['zoe@friend.example', 'Mailbox deactivated', 2, u.id]);
  await owner.send([u.address], 'Inside too'); await t.flush();
  assert.ok((await subjects(owner)).includes('Not delivered: Inside too'), 'colleagues are told');
  await sweep(ctx);
  await status(u, 'active');
  assert.equal((await u.signIn(u.address)).status, 200);
  assert.ok((await subjects(u)).includes('In the grace period'));
});

test('archived: refuses mail at once, keeps everything, and only a new assignment reopens it', async () => {
  const u = await make();
  await outside(plain, u.address, 'For the record');
  assert.equal((await status(u, 'archived')).status, 200);
  await assert.rejects(outside(plain, u.address, 'No'), /not accepting mail/);
  assert.equal((await new t.User().post('/api/auth/login', { address: u.address, password: PASSWORD })).status, 401, 'its credentials are gone');
  for (const to of ['active', 'suspended', 'deactivated']) assert.equal((await status(u, to, owner)).body.error.code, 'archived');
  await db.query(`update messages set folder = 'trash', trashed_at = now() - interval '1 year' where user_id = $1`, [u.id]); await sweep(ctx);
  assert.equal((await db.query(`select 1 from messages where user_id = $1 and subject = 'For the record'`, [u.id])).length, 1);
  const next = await owner.post(`${u.admin}/reassign`, handover(u.address, { reason: 'Audit request' }));
  assert.equal(next.status, 200, JSON.stringify(next.body));
  const reader = new t.User(); assert.equal((await reader.setUp(next.body.handoff.link)).status, 200);
  assert.ok((await subjects(reader, 'trash')).includes('For the record'));
});

test('reassigning: the old holder is out completely, the new one starts clean, and everyone who should know does', async () => {
  const u = await make({ holderName: 'First Holder', holderContact: 'first@friend.example' });
  await outgoing(true);
  try {
    await delivery.deliverExternal(ctx); // whatever earlier tests left waiting
    await outside(plain, u.address, 'Company business');
    const other = new t.User(); Object.assign(other, { secret: u.secret, id: u.id }); assert.equal((await other.signIn(u.address)).status, 200);
    await u.post('/api/mail/rules', { field: 'subject', contains: 'invoice', action: 'trash' });
    await u.post('/api/auth/recover/request', { address: u.address }); // a reset link is still on its way
    const oldKey = u.recoveryKey, code = await u.code();
    const input = { holderName: 'Second Holder', holderContact: 'second@friend.example', purpose: 'Claude account for sales', reason: 'First Holder left', history: 'transfer', confirmAddress: u.address, currentPassword: PASSWORD };
    for (const who of [support, operator]) assert.equal((await who.post(`${u.admin}/reassign`, input)).status, 403);
    assert.equal((await owner.post(`${u.admin}/reassign`, { ...input, reason: '' })).status, 400);
    relayed.length = 0;
    const done = await owner.post(`${u.admin}/reassign`, input);
    assert.deepEqual(done.body, { handoff: { via: 'email', hours: 24 }, previousHolderTold: 'queued', history: 'transfer', mailboxId: u.id, archive: null }, 'no administrator sees a link that can be emailed');
    await delivery.deliverExternal(ctx);

    for (const s of [u, other]) assert.equal((await s.get('/api/mail/messages?folder=inbox')).status, 401);
    assert.equal((await new t.User().post('/api/auth/login', { address: u.address, password: PASSWORD })).status, 401);
    assert.equal((await new t.User().post('/api/auth/recover/key', { address: u.address, recoveryKey: oldKey, password: 'a-new-long-phrase' })).status, 400);
    assert.deepEqual(relayed.map((m) => m.to).sort(), ['first@friend.example', 'second@friend.example'], 'and no reset link went out');
    assert.match(relayed.find((m) => m.to === 'first@friend.example')!.text, /your access to it has ended/);
    assert.doesNotMatch(relayed.find((m) => m.to === 'first@friend.example')!.text, /token=|Second Holder/);

    const heir = new t.User(), link = relayed.find((m) => m.to === 'second@friend.example')!.text.match(/setup#token=([\w-]+)/)![1]!;
    assert.equal((await heir.post('/api/auth/setup', { token: link, password: 'marble-violin-dusk' })).body.signedIn, true);
    assert.equal((await heir.post('/api/account/two-step/enable', { code })).status, 409, 'the old authenticator means nothing now');
    heir.id = u.id; await heir.twoStep();
    const inbox = await subjects(heir);
    assert.ok(inbox.includes('Company business') && inbox.includes('This mailbox was assigned to you'));
    assert.deepEqual((await heir.get('/api/mail/rules')).body, []);
    const me = (await heir.get('/api/me')).body;
    assert.deepEqual([me.firstName, me.lastName, me.recoveryEmail, me.recoveryEmailVerified], ['Second', 'Holder', 'second@friend.example', true], 'opening the link proved the address');

    const { body: panel } = await owner.get(u.admin);
    assert.deepEqual(panel.history.map((h: any) => [h.holder, h.purpose, Boolean(h.to), h.reason]), [['Second Holder', 'Claude account for sales', false, null], ['First Holder', 'Claude account for research', true, 'First Holder left']]);
    const record = (await lastAudit('Reassigned mailbox')).detail;
    for (const part of ['From First Holder to Second Holder', 'Reason: First Holder left', 'Sessions, password, recovery key and two-step sign-in revoked', 'Previous holder sent a notice']) assert.ok(record.includes(part), part);
    assert.ok((await subjects(second)).includes(`${u.address} has a new holder`), 'the other owner is told');
    assert.ok(!(await subjects(owner)).includes(`${u.address} has a new holder`));
    await assert.rejects(db.query('insert into mailbox_assignments (mailbox_id, holder_name, purpose, assigned_by) values ($1, $2, $3, $4)', [u.id, 'Third', 'x', 'y']), { code: '23505' }, 'never two holders');
  } finally { await outgoing(false); }
});

test('a request the old holder had in flight during a handover changes nothing', async () => {
  const u = await make();
  const { setPassword, viewerFor, updateRecovery } = await import('../src/services/accounts.ts');
  const viewer = (await viewerFor(db, u.cookie.split('=')[1]))!;
  await owner.post(`${u.admin}/reassign`, handover(u.address));
  const client = { ip: '127.0.0.1', userAgent: '' };
  await assert.rejects(setPassword(ctx, u.id, 'back-door-phrase', client, 'password_changed'), /administrator/);
  await assert.rejects(updateRecovery(ctx, viewer, 'mine@friend.example', null, client), /administrator/);
  assert.equal((await db.query('select password_hash from users where id = $1', [u.id]))[0]!.password_hash, null);
});

test('resetting access: only the holder’s confirmed address gets the link, and two-step sign-in stays unless asked', async () => {
  const u = await make({ holderContact: 'holder@friend.example' });
  const ask = (twoStep = false) => owner.post(`${u.admin}/reset-access`, { twoStep, reason: 'Lost laptop', currentPassword: PASSWORD });
  assert.equal((await operator.post(`${u.admin}/reset-access`, { twoStep: false, reason: 'Lost laptop' })).status, 403);
  assert.equal((await ask()).body.error.code, 'unreachable', 'nobody is locked out by a link that can’t be sent');
  await outgoing(true);
  try {
    await db.query('update users set recovery_email_verified_at = null where id = $1', [u.id]);
    assert.equal((await ask()).body.error.code, 'no_recovery');
    await db.query('update users set recovery_email_verified_at = now() where id = $1', [u.id]);
    relayed.length = 0;
    const res = await ask(); assert.deepEqual([res.status, res.body], [200, {}]);
    await delivery.deliverExternal(ctx);
    const token = relayed.find((m) => m.to === 'holder@friend.example')!.text.match(/token=([\w-]+)/)![1]!;
    assert.equal((await u.get('/api/me')).status, 401);
    const back = await new t.User().post('/api/auth/setup', { token, password: 'marble-violin-dusk' });
    assert.equal(back.body.signedIn, false, 'the link isn’t a way round the code');
    assert.equal((await u.signIn(u.address, 'marble-violin-dusk')).status, 200);
    assert.ok((await subjects(u)).includes('An administrator reset access to this mailbox'));
    await ask(true); await delivery.deliverExternal(ctx);
    const again = relayed.at(-1)!.text.match(/token=([\w-]+)/)![1]!;
    assert.equal((await u.post('/api/auth/setup', { token: again, password: 'marble-violin-dawn' })).body.signedIn, true);
    assert.equal((await u.get('/api/me')).body.twoStepNeeded, true);

    relay = 'refuse';
    const { body } = await operator.post('/api/admin/users', details());
    await delivery.deliverExternal(ctx);
    const panel = (await operator.get(`/api/admin/users/${body.id}`)).body;
    assert.deepEqual([panel.setupMail.status, /No such user/.test(panel.setupMail.detail)], ['bounced', true], 'a setup mail that failed is shown');
  } finally { relay = 'ok'; await outgoing(false); }
});

test('setup and reset links expire, and die when the mailbox changes', async () => {
  const { body } = await operator.post('/api/admin/users', details());
  const token = body.handoff.link.split('token=')[1], visitor = new t.User();
  await db.query(`update tokens set expires_at = now() - interval '1 second' where user_id = $1`, [body.id]);
  assert.equal((await visitor.post('/api/auth/setup/check', { token })).body.error.code, 'link_expired');
  const again = await operator.post(`/api/admin/users/${body.id}/setup-link`), fresh = again.body.link.split('token=')[1];
  assert.equal((await operator.post(`/api/admin/users/${body.id}/status`, { status: 'suspended', reason: 'Wrong person' })).status, 200);
  assert.equal((await visitor.post('/api/auth/setup', { token: fresh, password: PASSWORD })).body.error.code, 'link_expired');
  await operator.post(`/api/admin/users/${body.id}/status`, { status: 'active', reason: 'Sorted out' });
  const last = (await operator.post(`/api/admin/users/${body.id}/setup-link`)).body.link;
  await owner.post(`/api/admin/users/${body.id}/reassign`, handover(body.address, { reason: 'Other person' }));
  assert.equal((await visitor.post('/api/auth/setup', { token: last.split('token=')[1], password: PASSWORD })).body.error.code, 'link_expired');
  assert.equal((await operator.post(`/api/admin/users/${body.id}/setup-link`)).status, 403, 'a link after a handover needs an owner');
});

test('administrators can’t read mail, and the control panel never carries any', async () => {
  const u = await make();
  await outside(plain, u.address, 'Zebra merger terms', { text: 'The walrus clause', attachments: [{ filename: 'marmalade.txt', content: 'quince' }] });
  await u.send(['zoe@friend.example'], 'Re: Zebra merger terms', '<p>walrus</p>'); await t.flush();
  const [m] = (await u.list()).filter((x) => x.subject === 'Zebra merger terms');
  const file = (await u.get(`/api/mail/messages/${m.id}`)).body.attachments[0].id;
  for (const url of [`/api/mail/messages/${m.id}`, `/api/mail/attachments/${file}`]) assert.equal((await owner.get(url)).status, 404, url);
  await u.post(`/api/mail/messages/${m.id}/report`, { reason: 'other', note: '', shareExcerpt: false });
  await db.query(`insert into abuse_reports (reporter_id, sender, subject, reason) values ($1, 'x@friend.example', 'Zebra, from an older release', 'spam')`, [u.id]);
  for (const url of ['overview', 'users', `users/${u.id}`, 'delivery', 'reports', 'audit', 'domain', 'settings', 'trusted-senders']) {
    const res = await owner.get(`/api/admin/${url}`); assert.equal(res.status, 200, url);
    assert.doesNotMatch(JSON.stringify(res.body), /zebra|walrus|marmalade|quince/i, url);
  }
  const log = (await owner.get('/api/admin/delivery')).body.incoming.find((d: any) => d.recipient === u.address);
  assert.equal(log.sender, '…@friend.example', 'who writes to whom is private when nothing went wrong');
});

test('permissions: each role reaches only its own actions, and nobody acts on themselves', async () => {
  const u = await make(), visitor = new t.User();
  const actions: [string, string, object, string][] = [
    ['POST', 'users', details(), 'operator'], ['POST', `users/${u.id}/status`, { status: 'deactivated', reason: 'test' }, 'operator'], ['PUT', `users/${u.id}/purpose`, { purpose: 'Something' }, 'operator'],
    ['POST', `users/${u.id}/setup-link`, {}, 'operator'], ['POST', 'users/export', {}, 'operator'], ['POST', 'audit/export', {}, 'operator'], ['GET', 'audit', {}, 'operator'],
    ['GET', 'trusted-senders', {}, 'operator'], ['POST', 'trusted-senders', { pattern: 'a.example', note: 'test' }, 'operator'], ['DELETE', `trusted-senders/${u.id}`, {}, 'operator'],
    ['POST', `users/${u.id}/reassign`, { ...details(), reason: 'test', history: 'fresh' }, 'owner'], ['POST', `users/${u.id}/reset-access`, { twoStep: true, reason: 'test' }, 'owner'], ['POST', `users/${u.id}/role`, { role: 'support' }, 'owner'],
  ];
  for (const [method, url, body, least] of actions) {
    const call = async (who: any) => (await who.call(method, `/api/admin/${url}`, method === 'GET' ? undefined : body)).status;
    assert.equal(await call(visitor), 401, url); assert.equal(await call(u), 403, url); assert.equal(await call(support), 403, url);
    if (least === 'owner') assert.equal(await call(operator), 403, url);
  }
  for (const [who, target] of [[owner, owner], [operator, operator]] as const) assert.equal((await who.post(`/api/admin/users/${target.id}/status`, { status: 'suspended', reason: 'myself' })).body.error.code, 'self');
  assert.equal((await owner.post(`/api/admin/users/${owner.id}/reassign`, handover('boss@tomex.com', { reason: 'myself' }))).body.error.code, 'self');
  assert.equal((await operator.post(`/api/admin/users/${support.id}/status`, { status: 'archived', reason: 'nope' })).status, 403);
});

test('trusted senders skip scoring only when their signature proves the domain', async () => {
  const u = await make();
  for (const [bad, code] of [['gmail.com', 'public_domain'], ['tomex.com', 'own_domain'], ['not a domain', 'invalid'], ['com', 'invalid']]) assert.equal((await operator.post('/api/admin/trusted-senders', { pattern: bad, note: 'why not' })).body.error.code, code);
  const alert = (via: any, subject: string, o: object = {}) => outside(via, u.address, subject, { from: 'Vendor <alerts@vendor.example>', ...SPAMMY, ...o });
  await alert(vendor, 'Before trust');
  assert.equal((await operator.post('/api/admin/trusted-senders', { pattern: '@Vendor.example', note: 'Our supplier' })).status, 200);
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

  const [t1] = (await operator.get('/api/admin/trusted-senders')).body.filter((x: any) => x.pattern === 'vendor.example');
  assert.equal((await operator.call('DELETE', `/api/admin/trusted-senders/${t1.id}`)).status, 200);
  await alert(vendor, 'After trust ended');
  assert.ok((await subjects(u, 'spam')).includes('After trust ended'));
});

test('a holder’s own “not spam” also needs proof, and nobody outside can sign as a colleague', async () => {
  const u = await make(), alert = (via: any, subject: string) => outside(via, u.address, subject, { from: 'Vendor <news@vendor.example>', ...SPAMMY });
  await alert(vendor, 'First');
  const [m] = await u.list('folder=spam'); await u.post('/api/mail/act', { ids: [m.id], action: 'not_spam' });
  await alert(vendor, 'Real'); await alert(plain, 'Fake');
  assert.ok((await subjects(u)).includes('Real')); assert.ok((await subjects(u, 'spam')).includes('Fake'));
  await assert.rejects(outside(crook, u.address, 'Wire the money', { from: 'Boss <boss@tomex.com>' }), /Unauthenticated/, 'any valid signature used to be enough');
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
  assert.ok((await owner.get(u.admin)).body.refused.some((r: any) => r.detail === 'Message is too large'));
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

test('the dashboard’s numbers match the database', async () => {
  const { body } = await owner.get('/api/admin/overview');
  const one = async (sql: string) => Number((await db.query(sql))[0]!.n);
  for (const s of ['active', 'suspended', 'deactivated', 'archived']) assert.equal(body.mailboxes[s], await one(`select count(*) as n from users where status = '${s}'`), s);
  assert.equal(body.mailboxes.total, await one('select count(*) as n from users'));
  assert.equal(body.mailboxes.storage, await one('select sum(storage_used) as n from users'));
  assert.equal(body.mailboxes.twoStep, await one(`select count(*) as n from users where totp_enabled_at is not null and status = 'active'`));
  assert.equal(body.inbound.rejected, await one(`select sum(times) as n from inbound_log where outcome = 'rejected'`));
  assert.equal(body.inbound.spam, await one(`select count(*) as n from inbound_log where outcome = 'spam'`));
  assert.ok(body.mailboxes.lastReceivedAt && body.mailboxes.lastSentAt);
  assert.ok(body.health.find((h: any) => h.name === 'Mail host').state === 'working');

  const u = await make({ holderName: 'Quillon Marsh', purpose: 'Claude account for legal' });
  await outside(plain, u.address, 'Counted'); await u.send(['boss@tomex.com'], 'Out'); await t.flush();
  const [row] = (await support.get('/api/admin/users?q=quillon')).body.users;
  assert.deepEqual([row.address, row.holder, row.purpose, row.twoStep, Boolean(row.lastReceivedAt), Boolean(row.lastSentAt)], [u.address, 'Quillon Marsh', 'Claude account for legal', true, true, true]);
  assert.equal((await support.get('/api/admin/users?q=for%20legal')).body.total, 1);
});

test('activity log: append-only, searchable, and exported safely', async () => {
  await owner.call('PUT', `/api/admin/users/${support.id}/purpose`, { purpose: '=HYPERLINK("http://x","y") and "quotes"' });
  const found = (await operator.get('/api/admin/audit?q=hyperlink')).body;
  assert.deepEqual([found.total, found.entries[0].action], [1, 'Changed purpose']);
  assert.equal((await operator.get('/api/admin/audit?q=100%25')).body.total, 0, 'wildcards are taken literally');
  const today = new Date().toISOString().slice(0, 10);
  assert.ok((await operator.get(`/api/admin/audit?from=${today}&to=${today}`)).body.total > 10);
  assert.equal((await operator.get('/api/admin/audit?to=2020-01-01')).body.total, 0);
  assert.equal((await operator.get('/api/admin/audit?from=yesterday')).status, 400);
  const out = (await operator.post('/api/admin/audit/export', { q: 'purpose' })).body;
  assert.match(out.csv, /^\uFEFF"Time \(UTC\)","Who","Action","Target","Detail"\r\n/);
  assert.match(out.csv, /""quotes""/);
  assert.match((await lastAudit('Exported activity log')).detail, /matching "purpose"/);
  const { csv } = await import('../src/lib/csv.ts');
  assert.equal(csv([['=1+1', '-2', 'fine']]), '\uFEFF"\'=1+1","\'-2","fine"\r\n');
  assert.equal((await operator.post('/api/admin/users/export')).body.rows, (await db.query('select 1 from users')).length);
  for (const sql of [`update audit_log set detail = 'nothing to see'`, 'delete from audit_log', `update audit_log set actor_id = null, action = 'x'`]) await assert.rejects(db.query(sql), /only be added to/);
});
