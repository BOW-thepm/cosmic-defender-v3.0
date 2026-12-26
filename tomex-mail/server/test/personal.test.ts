/**
 * Accounts with several mailboxes each, held at an outside provider. The provider here is real mail server software on this same machine
 * (see provider.ts). Nothing in this file touches Migadu or the internet.
 */
import assert from 'node:assert/strict';
import { connect, createServer, type Socket } from 'node:net';
import { after, test } from 'node:test';
import { execFile } from 'node:child_process';
import { ImapFlow } from 'imapflow';
import { boot, config, PASSWORD } from './helpers.ts';
import { available, letter, PEEK, startProvider } from './provider.ts';
import { invite, withdrawUnused } from '../src/services/invitations.ts';
import { settling } from '../src/services/addresses.ts';
import { deleteMailbox, findMailbox } from '../src/lib/hosting.ts';
import { letGo } from '../src/services/mailboxes.ts';
import { sendDue } from '../src/services/outgoing.ts';
import { syncMailbox } from '../src/services/sync.ts';

const skip = available() ? false : 'needs Dovecot, and to run as root';
const ME = 'mimi@home.example', SHOP = 'shop@home.example';
const provider = skip ? null! : await startProvider('home.example');
const real = (which: 'imap' | 'imaps' | 'smtp') => ({ host: '127.0.0.1', port: { imap: provider.imapPort, imaps: provider.imapsPort, smtp: provider.smtpPort }[which], secure: which === 'imaps', plain: which !== 'imaps' });
(config as any).mailDomain = 'home.example';
(config as any).personal = { imap: skip ? null : real('imap'), smtp: skip ? null : real('smtp'), authServers: ['mx2.test', 'mail.test'], dailySend: 100_000, api: skip ? {} : { url: provider.apiUrl, user: provider.apiUser, token: provider.apiKey } };
(config as any).inviteOnly = true;
const QUICK = [0.5, 0.5, 1, 1];
settling.waits = QUICK; // the mail server here looks for new passwords once a second
const t = await boot();
const { db, ctx } = t;
after(async () => { letGo(); await t.close(); if (!skip) await provider.stop(); });

const owner = new t.User();
const calm = () => db.query('delete from rate_limits');
const boxes = async () => (await owner.get('/api/mailboxes')).body as any[];
const box = async (address: string) => (await boxes()).find((b) => b.address === address)!;
const open = async (address: string) => { owner.key = (await box(address)).key; };
const sync = async (address: string) => { const r = await syncMailbox(ctx, (await box(address)).id, true); assert.equal(r.working, undefined, `${address} was busy or waiting: ${r.problem}`); return r; };
const add = (username: string, who = owner) => who.post('/api/mailboxes', { username });
/** Ends the undo window and drafts' rest, sends, and reads both mailboxes. */
const round = async () => { await db.query(`update messages set send_at = now() - interval '1 second' where folder = 'outbox' and send_started_at is null`); await db.query(`update messages set date = date - interval '1 minute' where folder = 'drafts'`); await sendDue(ctx); await sync(ME); await sync(SHOP); };
/** Looks at the provider's own copy, as another mail program would. */
async function atProvider<T>(address: string, work: (c: ImapFlow) => Promise<T>): Promise<T> {
  const c = new ImapFlow({ host: '127.0.0.1', port: provider.imapPort, secure: false, doSTARTTLS: false, auth: { user: address, pass: PEEK }, logger: false });
  await c.connect();
  try { return await work(c); } finally { await c.logout(); }
}
const inFolder = (address: string, folder: string) => atProvider(address, async (c) => {
  const out: { uid: number; subject: string; flags: string[]; id: string }[] = [];
  if (!(await c.list()).some((e) => e.path === folder)) return out;
  const lock = await c.getMailboxLock(folder);
  try { if ((c.mailbox as any).exists) for await (const m of c.fetch('1:*', { envelope: true, flags: true, uid: true })) if (!m.flags!.has('\\Deleted')) out.push({ uid: m.uid, subject: m.envelope!.subject ?? '', id: m.envelope!.messageId ?? '', flags: [...m.flags!].sort() }); } finally { lock.release(); }
  return out;
});
const subjects = async (address: string, folder: string) => (await inFolder(address, folder)).map((m) => m.subject);
const here = async (query: string) => (await owner.list(query)).map((m) => m.subject);
const find = async (subject: string, query = 'folder=inbox') => (await owner.list(query)).find((m) => m.subject === subject)!;

const newInvite = async (days?: number) => (await invite(db, days)).split('#invite=')[1]!;
/** Each account has a link of its own, unless a test brings one. */
const signUp = async (who: InstanceType<typeof t.User>, username: string, extra: object = {}) => who.register(username, { firstName: undefined, lastName: undefined, invite: await newInvite(), ...extra });
const nothingLeft = async (address: string) => { for (const [table, column] of [['users', 'username'], ['mailboxes', 'address']]) assert.equal((await db.query(`select 1 from ${table} where ${column} = $1 or ${column} = $2`, [address, address.split('@')[0]])).length, 0, table); };

test('signing up takes an address and a password, and makes a real mailbox', { skip }, async () => {
  const { body: c } = await owner.get('/api/config');
  assert.deepEqual([c.registrationOpen, c.inviteOnly, c.personal, c.mailDomain], [true, true, { virusChecks: false }, 'home.example']);
  assert.ok(!/migadu/i.test(JSON.stringify(c)));
  assert.equal((await signUp(owner, 'mimi', { invite: 'a guess' })).body.error.code, 'invite_needed');
  assert.deepEqual(provider.state.asked, [], 'a stranger can’t make the provider do anything');
  for (const [name, code] of [['me.too', 'invalid'], ['me-too', 'invalid'], ['ab', 'invalid'], ['postmaster', 'reserved']]) assert.equal((await signUp(owner, name!)).body.error.code, code, name);
  for (const password of ['short', 'password123', 'mimi-and-my-harbour']) assert.equal((await signUp(owner, 'mimi', { password })).body.error.field, 'password', password);
  assert.deepEqual(provider.state.asked, []);
  const made = await signUp(owner, 'mimi');
  assert.equal(made.status, 200, JSON.stringify(made.body));
  assert.equal(made.body.address, ME);
  assert.match(made.body.recoveryKey, /^([A-Z0-9]{5}-){4}[A-Z0-9]{5}$/);
  assert.deepEqual(provider.state.asked, [`create ${ME}`]);
  owner.key = made.body.key;
  const me = (await owner.get('/api/me')).body;
  assert.deepEqual([me.address, me.mailbox.status], [ME, 'ok']);
  assert.equal((await owner.get('/api/auth/accounts')).body[0].address, ME);
  assert.equal(await atProvider(ME, async () => 'open'), 'open');
  provider.deliver(ME, letter({ from: 'Zoe <zoe@friend.example>', to: ME, subject: 'Before Tomex', text: 'An old letter' }));
  await calm();
});

test('an address belongs to one person, and two people asking at once can’t both have it', { skip }, async () => {
  assert.equal((await owner.get('/api/auth/username?u=mimi')).body.reason, 'taken');
  assert.equal((await signUp(new t.User(), 'mimi')).body.error.code, 'taken');
  const two = [new t.User(), new t.User()], both = await Promise.all(two.map((u) => signUp(u, 'twins')));
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 409]);
  assert.equal(provider.state.asked.filter((a) => a === 'create twins@home.example').length, 1);
  // One made on the provider's own site is somebody's already. Tomex doesn't try to open it.
  provider.addByHand('byhand@home.example');
  assert.equal((await signUp(new t.User(), 'byhand')).body.error.code, 'taken');
  assert.equal(provider.passwords.get('byhand@home.example'), 'made-by-hand');
  await nothingLeft('byhand@home.example');
  await calm();
});

test('nobody is told they have an address until its mailbox works, and a half-made one is finished', { skip }, async () => {
  const { state } = provider, u = new t.User();
  const asked = (name: string) => state.asked.filter((a) => a.endsWith(` ${name}@home.example`)).map((a) => a.split(' ')[0]);
  state.api = 'refuse';
  assert.equal((await signUp(u, 'refused')).body.error.code, 'not_made');
  await nothingLeft('refused@home.example');
  // The answer goes missing after the work was done. Looking it up shows the mailbox is there and is ours, so nobody has to try again.
  state.api = 'lost'; state.apiOnly = 'create';
  assert.equal((await signUp(u, 'lostone')).status, 200);
  assert.deepEqual(asked('lostone'), ['create', 'look']);
  // Nothing was done, or nobody can say. The record is kept, and the next try finishes it.
  for (const [name, how] of [['downone', 'down'], ['brokenone', 'broken']] as const) {
    state.api = how; state.apiOnly = 'create';
    const first = await signUp(u, name);
    assert.equal(first.body.error?.code, 'not_ready', `${name}: ${JSON.stringify(first.body)}`);
    await nothingLeft(`${name}@home.example`);
    assert.equal((await db.query('select state from addresses where address = $1', [`${name}@home.example`]))[0]!.state, 'asked');
    assert.equal((await signUp(u, name)).status, 200, `${name}: again`);
    await calm();
  }
  // The answer is lost and so is the look-up. The mailbox exists, and the next try recognises it.
  state.api = 'lost';
  assert.equal((await signUp(u, 'losttwo')).body.error.code, 'not_ready');
  state.api = 'ok';
  assert.equal((await signUp(u, 'losttwo')).status, 200);
  assert.deepEqual(asked('losttwo'), ['create', 'look', 'create', 'look']);
  // It is recognised even while its password isn't accepted yet, when signing in would have proved nothing.
  state.delay = -1; state.api = 'lost'; state.apiOnly = 'create'; settling.waits = [0.05, 0.05];
  assert.equal((await signUp(u, 'slowone')).body.error.code, 'settling');
  await nothingLeft('slowone@home.example');
  assert.equal((await db.query(`select state from addresses where address = 'slowone@home.example'`))[0]!.state, 'made');
  provider.accept(); settling.waits = QUICK;
  assert.equal((await signUp(u, 'slowone')).status, 200);
  assert.equal(asked('slowone').filter((x) => x === 'create').length, 1);
  // The key stops working halfway: nothing is known about the mailbox, so the record stays.
  state.api = 'down'; state.apiOnly = 'create'; await signUp(u, 'badkey');
  config.personal!.api.token = 'an-old-key';
  assert.equal((await signUp(u, 'badkey')).body.error.code, 'registration_closed');
  assert.equal((await db.query(`select 1 from addresses where address = 'badkey@home.example'`)).length, 1);
  config.personal!.api.token = provider.apiKey;
  assert.equal((await signUp(u, 'badkey')).status, 200);
  await calm();
  // A lost answer is no way to someone else's mailbox: the one that is there has to carry the mark of the password Tomex chose.
  state.api = 'down'; state.apiOnly = 'create';
  await signUp(u, 'hijack');
  provider.addByHand('hijack@home.example');
  assert.equal((await signUp(u, 'hijack')).body.error.code, 'taken');
  await nothingLeft('hijack@home.example');
  assert.equal(provider.passwords.get('hijack@home.example'), 'made-by-hand', 'and its password is left alone');
  state.api = 'ok'; state.apiOnly = '';
  assert.ok(!state.asked.some((x) => /^(delete|password) /.test(x)));
  // Mail can't be read or sent yet, so there is no account either.
  await provider.stopImap();
  assert.equal((await signUp(u, 'early')).body.error.code, 'not_ready');
  await nothingLeft('early@home.example');
  await provider.startImap(); await calm();
  assert.equal((await signUp(u, 'early')).status, 200);
  await calm();
});

test('an invitation makes one account, once, and nothing about sign-up works without one', { skip }, async () => {
  const stranger = new t.User(), code = (r: { body: any }) => r.body.error?.code;
  const asked = provider.state.asked.length, look = (token: string) => stranger.post('/api/auth/invitation', { invite: token });
  const old = await newInvite(-1), withdrawn = await newInvite();
  await withdrawUnused(db);
  for (const bad of ['', 'x'.repeat(43), old, withdrawn]) {
    assert.equal(code(await look(bad)), 'invite_needed'); assert.equal(code(await signUp(stranger, 'uninvited', { invite: bad })), 'invite_needed');
  }
  assert.equal(code(await signUp(stranger, 'uninvited', { invite: undefined })), 'invite_needed');
  assert.equal((await stranger.get('/api/auth/username?u=mimi')).status, 401, 'nor does it say which addresses exist');
  assert.equal(provider.state.asked.length, asked);
  // A try that fails doesn't use the link up.
  const good = await newInvite();
  assert.equal((await look(good)).status, 200);
  assert.equal(code(await signUp(stranger, 'mimi', { invite: good })), 'taken');
  assert.equal((await signUp(stranger, 'invited', { invite: good, password: 'short' })).body.error.field, 'password');
  // One link, three tries at the same moment: one account and one mailbox.
  const three = await Promise.all(['invitedone', 'invitedtwo', 'invitedthree'].map((name) => signUp(new t.User(), name, { invite: good })));
  assert.deepEqual(three.map((r) => r.status).sort(), [200, 409, 409], JSON.stringify(three.map((r) => r.body)));
  assert.equal(provider.state.asked.slice(asked).filter((a) => a.startsWith('create ')).length, 1);
  assert.equal(code(await look(good)), 'invite_needed'); assert.equal(code(await signUp(new t.User(), 'invitedfour', { invite: good })), 'invite_needed');
  assert.ok(!JSON.stringify(await db.query('select * from invitations')).includes(good), 'only a hash is kept');
  await calm();
});

test('the check before a trial says what is wrong, changes nothing and never shows the key', { skip }, async () => {
  const run = (extra: object, what = 'check') => new Promise<string>((ok) => execFile('node', ['server/src/check.ts', what], { env: { PATH: process.env.PATH, TOMEX_MODE: 'personal', DATA_DIR: config.dataDir, MAIL_DOMAIN: 'home.example', MAIL_API_URL: provider.apiUrl, MAIL_API_USER: provider.apiUser, MAIL_API_TOKEN: provider.apiKey,
    IMAP_HOST: '127.0.0.1', IMAP_PORT: '1', SMTP_HOST: '127.0.0.1', SMTP_PORT: '1', ...extra } }, (_, out, err) => ok(out + err)));
  const [right, wrong, elsewhere, half] = await Promise.all([run({}), run({ MAIL_API_TOKEN: 'wrong-key-here' }), run({ MAIL_DOMAIN: 'other.example' }), run({ MAIL_API_USER: '' })]);
  assert.match(right, /OK +Your account has home\.example/); assert.match(right, /OK +Its mailboxes can send/); assert.match(right, /PROBLEM +Its mailboxes can be opened/); assert.match(right, /3 sent and 7 received/); assert.match(right, /PROBLEM +Reading mail/);
  assert.match(wrong, /PROBLEM +The provider accepts the API key\n.*401/); assert.match(elsewhere, /PROBLEM +Your account has other\.example/); assert.match(half, /PROBLEM +The API key and its account are set/);
  const dns = await run({}, 'dns');
  assert.match(dns, /4 records/); assert.match(dns, /CNAME +key1\._domainkey\n +key1\.home\.example/); assert.match(dns, /MX +@\n +mx1\.host\.test\n +priority 10/); assert.ok(!dns.includes(provider.apiKey));
  for (const out of [right, wrong, elsewhere]) assert.ok(!out.includes(provider.apiKey) && !out.includes('wrong-key-here'));
  assert.ok(provider.state.asked.every((a) => !a.includes('other.example')));
});

test('without the provider’s key nothing new can be made, and what exists keeps working', { skip }, async () => {
  const { api } = config.personal!, token = api.token;
  api.token = '';
  assert.equal((await owner.get('/api/config')).body.registrationOpen, false);
  assert.equal((await signUp(new t.User(), 'nokey')).body.error.code, 'registration_closed');
  assert.equal((await add('nokey')).body.error.code, 'registration_closed');
  assert.equal((await sync(ME)).status, 'ok');
  api.token = 'wrong';
  assert.equal((await signUp(new t.User(), 'wrongkey')).body.error.code, 'registration_closed');
  assert.equal((await db.query(`select 1 from addresses where address = 'wrongkey@home.example'`)).length, 0);
  api.token = token;
  await calm();
});

test('a signed-in account adds another address, and someone else’s can’t be added', { skip }, async () => {
  assert.equal((await add('shop', new t.User())).status, 401);
  assert.equal((await add('twins')).body.error.code, 'taken');
  const made = await add('shop');
  assert.equal(made.status, 200, JSON.stringify(made.body));
  assert.equal((await add('shop')).body.error.code, 'taken');
  for (const [address, lastName] of [[SHOP, 'Shop'], [ME, 'Home']] as const) { await open(address); assert.equal((await owner.call('PATCH', '/api/account/profile', { firstName: 'Ada', lastName, signatureHtml: '' })).status, 200); }
  assert.deepEqual((await boxes()).map((b) => [b.address, b.primary]).sort(), [[ME, true], [SHOP, false]]);
  await calm();
});

test('signing in and out, wrong passwords, and the recovery key', { skip }, async () => {
  const u = new t.User(), made = await signUp(u, 'forgetful'), inbox = '/api/mail/messages?folder=inbox';
  assert.equal(made.status, 200); u.key = made.body.key;
  assert.equal((await u.get(inbox)).status, 200);
  await u.post('/api/auth/logout');
  assert.equal((await u.get(inbox)).status, 401);
  assert.equal((await u.post('/api/auth/login', { address: 'forgetful@home.example', password: 'not-this-one' })).body.error.code, 'bad_credentials');
  assert.equal((await u.post('/api/auth/login', { address: 'nobodyhere@home.example', password: 'not-this-one' })).body.error.code, 'bad_credentials');
  assert.equal((await u.post('/api/auth/login', { address: 'forgetful@elsewhere.example', password: PASSWORD })).body.error.code, 'bad_credentials');
  const back = await u.post('/api/auth/login', { address: 'Forgetful@home.example', password: PASSWORD });
  assert.equal(back.body.key, made.body.key);
  const key = made.body.recoveryKey, change = (recoveryKey: string, password = 'three-new-lanterns') => new t.User().post('/api/auth/recover/key', { address: 'forgetful@home.example', recoveryKey, password });
  assert.equal((await change('AAAAA-AAAAA-AAAAA-AAAAA-AAAAA')).body.error.code, 'bad_key');
  assert.equal((await change(key, 'short')).body.error.field, 'password');
  const changed = await change(key);
  assert.equal(changed.status, 200);
  assert.notEqual(changed.body.recoveryKey, key);
  assert.equal((await change(key)).body.error.code, 'bad_key', 'a recovery key works once');
  assert.equal((await u.get(inbox)).status, 401, 'every device was signed out');
  assert.equal((await u.post('/api/auth/login', { address: 'forgetful@home.example', password: PASSWORD })).status, 401);
  assert.equal((await u.post('/api/auth/login', { address: 'forgetful@home.example', password: 'three-new-lanterns' })).status, 200);
  assert.equal((await u.get(inbox)).status, 200, 'the mailbox opens as before');
  await calm();
  let last; for (let i = 0; i < 12; i++) last = await u.post('/api/auth/login', { address: 'forgetful@home.example', password: 'a guess' });
  assert.equal(last!.status, 429, 'guessing is stopped');
  await calm();
});

test('two accounts can’t reach each other’s mailboxes', { skip }, async () => {
  const other = new t.User(), made = await signUp(other, 'neighbour');
  assert.equal(made.status, 200);
  const mine = await boxes();
  for (const b of mine) {
    other.key = b.key;
    for (const url of ['/api/me', '/api/mail/messages?folder=inbox', '/api/mail/counts', '/api/mail/export']) assert.equal((await other.get(url)).status, 404, url);
    assert.equal((await other.post('/api/mail/sync')).status, 404);
    assert.equal((await other.post(`/api/mailboxes/${b.id}/reconnect`)).status, 404);
    assert.equal((await other.call('DELETE', `/api/mailboxes/${b.id}?anyway=1`)).status, 404);
  }
  assert.deepEqual((await other.get('/api/mailboxes')).body.map((b: any) => b.address), ['neighbour@home.example']);
  assert.deepEqual((await other.get('/api/auth/accounts')).body.map((b: any) => b.address), ['neighbour@home.example']);
  assert.equal((await boxes()).length, 2);
  await calm();
});

test('provider passwords are encrypted, tied to their mailbox, and never come back out', { skip }, async () => {
  const rows = await db.query('select * from mailboxes order by address');
  const everything = JSON.stringify(await Promise.all(['mailboxes', 'addresses', 'users', 'security_events', 'messages'].map((x) => db.query(`select * from ${x}`))));
  const secrets = [...provider.passwords.values()].filter((p) => p !== 'made-by-hand');
  assert.ok(secrets.length > 10);
  for (const secret of [...secrets, provider.apiKey]) assert.ok(!everything.includes(secret));
  for (const url of ['/api/config', '/api/mailboxes', '/api/mailboxes/removed', '/api/me', '/api/auth/accounts', '/api/account/activity']) { await open(ME); const { raw } = await owner.get(url); assert.ok(![...secrets, provider.apiKey, ...rows.map((r) => r.secret_enc)].some((x) => raw.includes(x)) && !/migadu/i.test(raw), url); }
  // Swapping two encrypted passwords in the database gives nobody the other mailbox.
  await db.query('update mailboxes set secret_enc = $2 where user_id = $1', [rows[0]!.user_id, rows[1]!.secret_enc]);
  await assert.rejects(async () => { const { loginFor } = await import('../src/services/mailboxes.ts'); await loginFor(db, rows[0]!.user_id); });
  await db.query('update mailboxes set secret_enc = $2 where user_id = $1', [rows[0]!.user_id, rows[0]!.secret_enc]);
});

test('mail already there is copied in, and new mail arrives', { skip }, async () => {
  await sync(ME); await sync(SHOP);
  await open(ME);
  assert.deepEqual(await here('folder=inbox'), ['Before Tomex']);
  provider.deliver(ME, letter({ from: 'Zoe <zoe@friend.example>', to: ME, subject: 'Grüße', html: '<p>Hi <b>there</b></p><script>alert(1)</script>', headers: ['Authentication-Results: mail.test; dkim=pass header.d=friend.example; dmarc=pass'] }));
  assert.equal((await sync(ME)).changed, 1);
  const m = (await owner.get(`/api/mail/messages/${(await find('Grüße')).id}`)).body;
  assert.match(m.html, /<b>there<\/b>/);
  assert.ok(!m.html.includes('script'));
  assert.equal(m.auth.verified, 'friend.example');
  assert.equal((await sync(ME)).changed, 0, 'a quiet mailbox stays as it is');
  await open(SHOP);
  assert.deepEqual(await here('folder=inbox'), []);
});

test('odd and broken messages are taken in without stopping the others', { skip }, async () => {
  provider.deliver(ME, 'Subject: No sender, date or id\r\n\r\nbody\r\n');
  provider.deliver(ME, Buffer.from('From: "B\xe9b\xe9 \x00" <BEBE@Friend.example>\r\nSubject: raw \xff\xfe bytes\r\nDate: not a date\r\nContent-Type: text/plain; charset=nonsense\r\n\r\nd\xe9j\xe0 \x00 vu\r\n', 'latin1'));
  provider.deliver(ME, `From: a@b.example\r\nSubject: Endless\r\nMIME-Version: 1.0\r\n${Array.from({ length: 60 }, (_, i) => `Content-Type: multipart/mixed; boundary=b${i}\r\n\r\n--b${i}\r\n`).join('')}Content-Type: text/plain\r\n\r\ndeep\r\n`);
  provider.deliver(ME, letter({ from: 'zoe@friend.example', to: ME, subject: 'From the future', date: 'Fri, 01 Jan 2100 00:00:00 +0000' }));
  assert.equal((await sync(ME)).changed, 4);
  await open(ME);
  const list = await owner.list('folder=inbox');
  assert.ok(list.some((m) => m.subject === 'No sender, date or id') && list.some((m) => m.subject === 'Endless'));
  assert.ok(new Date(list.find((m) => m.subject === 'From the future').date) < new Date(Date.now() + 86_400_000));
  const ids = list.filter((m) => ['No sender, date or id', 'Endless', 'From the future'].includes(m.subject) || /raw|couldn’t read/.test(m.subject)).map((m) => m.id);
  assert.equal(ids.length, 4);
  for (const x of ids) assert.equal((await owner.get(`/api/mail/messages/${x}`)).status, 200);
  await owner.post('/api/mail/act', { ids, action: 'trash' }); await owner.post('/api/mail/act', { ids, action: 'delete' });
  await sync(ME);
});

test('only the provider’s own line about the sender is believed', { skip }, async () => {
  provider.deliver(ME, letter({ from: 'Bank <help@bank.example>', to: ME, subject: 'Forged line', headers: ['Authentication-Results: evil.example; dmarc=pass header.from=bank.example', 'Authentication-Results: mail.test; dmarc=pass header.from=bank.example'] }));
  provider.deliver(ME, letter({ from: 'Bank <help@bank.example>', to: ME, subject: 'Quoted pass', headers: ['Authentication-Results: mail.test; dkim=fail (said "dkim=pass header.d=bank.example"); dmarc=fail'] }));
  await sync(ME); await open(ME);
  for (const s of ['Forged line', 'Quoted pass']) assert.equal((await owner.get(`/api/mail/messages/${(await find(s)).id}`)).body.auth.verified, null, s);
});

test('messages go between the two mailboxes through the provider, and blind copies stay hidden', { skip }, async () => {
  await open(ME);
  await owner.send([SHOP], 'Order one', '<p>Two lamps</p>', { bcc: [{ name: '', address: 'zoe@friend.example' }] });
  await round();
  const out = provider.state.accepted.at(-1)!;
  assert.deepEqual([out.from, out.to.sort()], [ME, [SHOP, 'zoe@friend.example']]);
  assert.ok(!/^bcc:/im.test(out.raw) && !out.raw.includes('zoe@friend.example'));
  const sent = (await owner.get(`/api/mail/messages/${(await find('Order one', 'folder=sent')).id}`)).body;
  assert.deepEqual(sent.deliveries.map((d: any) => [d.recipient, d.status]).sort(), [[SHOP, 'accepted'], ['zoe@friend.example', 'accepted']]);
  assert.equal(sent.bcc[0].address, 'zoe@friend.example');
  assert.deepEqual(await subjects(ME, 'Sent'), ['Order one'], 'one copy in Sent at the provider');
  await round();
  assert.deepEqual(await here('folder=sent'), ['Order one'], 'and one here');

  await open(SHOP);
  const got = await find('Order one');
  assert.equal(got.from.address, ME);
  const { body } = await owner.post('/api/mail/drafts', { mode: 'reply', sourceId: got.id });
  await owner.call('PUT', `/api/mail/drafts/${body.id}`, { to: [{ name: '', address: ME }], cc: [], bcc: [], subject: 'Re: Order one', html: '<p>On their way</p>' });
  assert.equal((await owner.post(`/api/mail/drafts/${body.id}/send`)).status, 200);
  await round();
  assert.equal(provider.state.accepted.at(-1)!.from, SHOP);
  await open(ME);
  const answer = await find('Re: Order one');
  assert.equal((await owner.get(`/api/mail/messages/${answer.id}`)).body.thread.length, 2, 'the answer joins its conversation');
});

test('a message to yourself is in both Inbox and Sent, once each', { skip }, async () => {
  await open(ME);
  await owner.send([ME], 'Note to self');
  await round(); await round();
  assert.equal((await here('folder=inbox')).filter((s) => s === 'Note to self').length, 1);
  assert.equal((await here('folder=sent')).filter((s) => s === 'Note to self').length, 1);
});

test('switching mailboxes takes no password', { skip }, async () => {
  const before = provider.state.signIns, list = (await owner.get('/api/auth/accounts')).body;
  assert.deepEqual(list.map((a: any) => a.address).sort(), [ME, SHOP]);
  for (let i = 0; i < 4; i++) for (const a of list) {
    owner.key = a.key;
    assert.equal((await owner.get('/api/me')).body.address, a.address);
    assert.equal((await owner.get('/api/mail/messages?folder=inbox')).status, 200);
  }
  assert.equal(provider.state.signIns, before);
  assert.equal(owner.jar.size, 1, 'one session for all of them');
  assert.equal((await owner.get('/api/auth/accounts')).body[0].key, owner.key, 'the last opened comes first');
  const again = new t.User();
  assert.equal((await again.signIn('mimi')).body.key, owner.key, 'and is where signing in leads');
});

test('one mailbox can’t reach anything in the other', { skip }, async () => {
  provider.deliver(ME, letter({ from: 'zoe@friend.example', to: ME, subject: 'Private', files: [{ name: 'diary.txt', type: 'text/plain', data: Buffer.from('secret words') }] }));
  await sync(ME);
  await open(ME);
  const m = await find('Private'), file = (await owner.get(`/api/mail/messages/${m.id}`)).body.attachments[0];
  const label = (await owner.post('/api/mail/labels', { name: 'Home', color: 'sky' })).body, draft = await owner.draft(['a@b.example'], 'Mine alone');
  const mine = (await box(ME)).id;
  await open(SHOP);
  for (const url of [`messages/${m.id}`, `messages/${m.id}/original`, `messages/${m.id}/files`, `attachments/${file.id}?accept=unscanned`, `attachments/${file.id}?inline=1`]) assert.equal((await owner.get(`/api/mail/${url}`)).status, 404, url);
  assert.deepEqual((await owner.post('/api/mail/act', { ids: [m.id], action: 'delete' })).body.changed, []);
  assert.deepEqual((await owner.post('/api/mail/act', { ids: [m.id], action: 'trash' })).body.changed, []);
  assert.equal((await owner.post('/api/mail/drafts', { mode: 'forward', sourceId: m.id })).status, 404);
  assert.equal((await owner.post(`/api/mail/drafts/${draft}/send`)).status, 404);
  assert.equal((await owner.post('/api/mail/act', { ids: [(await find('Order one')).id], action: 'label', labelId: label.id })).status, 404);
  assert.deepEqual(await here('q=Private'), []);
  assert.deepEqual(await here('q=diary'), []);
  assert.equal((await db.query('select 1 from messages m join attachments a on a.message_id = m.id where a.user_id <> m.user_id')).length, 0);

  // Another person, even one with a session, gets nothing: not by key, not by id.
  
  await db.query(`insert into users (username, username_key, first_name, last_name, terms_accepted_at) values ('eve','eve','Eve','X',now())`);
  const { createSession } = await import('../src/services/accounts.ts');
  const eve = new t.User(), [e] = await db.query(`select id from users where username = 'eve'`);
  eve.jar.set('tomex-owner', await createSession(db, e!.id, { ip: '10.0.0.1', userAgent: 'x' }));
  eve.key = (await box(ME)).key;
  assert.equal((await eve.get('/api/mail/messages?folder=inbox')).status, 404);
  assert.deepEqual((await eve.get('/api/mailboxes')).body, []);
  assert.equal((await eve.call('DELETE', `/api/mailboxes/${mine}`)).status, 404);
  assert.equal((await eve.post(`/api/mailboxes/${mine}/reconnect`, {})).status, 404);
  await db.query(`delete from users where username = 'eve'`);
  const nobody = new t.User(); nobody.key = owner.key;
  for (const url of ['/api/mail/messages?folder=inbox', '/api/mailboxes', '/api/me']) assert.equal((await nobody.get(url)).status, 401, url);
  // Only the first address signs in. The others are reached from inside, and the provider's password for a mailbox opens nothing here.
  assert.equal((await new t.User().post('/api/auth/login', { address: SHOP, password: PASSWORD })).status, 401);
  assert.equal((await new t.User().post('/api/auth/login', { address: ME, password: provider.passwords.get(ME) })).status, 401);
});

test('reading, starring, filing and deleting reach the provider', { skip }, async () => {
  await open(ME);
  const act = async (subject: string, action: string, query = 'folder=inbox') => { const r = await owner.post('/api/mail/act', { ids: [(await find(subject, query)).id], action }); assert.equal(r.body.changed.length, 1, `${action} ${subject}`); };
  await act('Before Tomex', 'read'); await act('Before Tomex', 'star'); await act('Private', 'archive'); await act('Quoted pass', 'trash'); await act('Forged line', 'spam');
  await sync(ME);
  assert.deepEqual((await inFolder(ME, 'INBOX')).find((m) => m.subject === 'Before Tomex')!.flags.filter((f) => f !== '\\Recent'), ['\\Flagged', '\\Seen']);
  assert.deepEqual([await subjects(ME, 'Archive'), await subjects(ME, 'Trash'), await subjects(ME, 'Junk')], [['Private'], ['Quoted pass'], ['Forged line']]);
  await act('Quoted pass', 'restore', 'folder=trash');
  await act('Forged line', 'delete', 'folder=spam');
  await sync(ME); await sync(ME);
  assert.deepEqual([await subjects(ME, 'Trash'), await subjects(ME, 'Junk')], [[], []]);
  assert.ok((await subjects(ME, 'INBOX')).includes('Quoted pass'));
  assert.ok((await here('folder=inbox')).includes('Quoted pass'));
  assert.deepEqual(await here('folder=spam'), [], 'a deleted message doesn’t come back');
});

test('changes made in another mail program show up here, and labels survive a move', { skip }, async () => {
  const id = (await find('Before Tomex')).id;
  const label = (await owner.get('/api/mail/counts')).body.labels[0].id;
  await owner.post('/api/mail/act', { ids: [id], action: 'label', labelId: label });
  await atProvider(ME, async (c) => {
    const lock = await c.getMailboxLock('INBOX');
    const uid = async (s: string) => ((await c.search({ subject: s }, { uid: true })) as number[]).join(',');
    await c.messageFlagsRemove(await uid('Before Tomex'), ['\\Flagged'], { uid: true });
    await c.messageMove(await uid('Before Tomex'), 'Archive', { uid: true });
    await c.messageDelete(await uid('Quoted pass'), { uid: true });
    lock.release();
  });
  await sync(ME);
  const moved = await find('Before Tomex', 'folder=archive');
  assert.deepEqual([moved.id, moved.isStarred, moved.labels], [id, false, [label]]);
  assert.ok(!(await here('folder=inbox')).includes('Quoted pass'));
});

test('drafts are kept at the provider, replaced as they change, and gone once sent', { skip }, async () => {
  await open(ME);
  const id = await owner.draft([SHOP], 'Plan', '<p>first</p>');
  await sync(ME);
  assert.ok(!(await subjects(ME, 'Drafts')).includes('Plan'), 'not while someone may still be typing');
  await round();
  assert.ok((await subjects(ME, 'Drafts')).includes('Plan'));
  await owner.call('PUT', `/api/mail/drafts/${id}`, { to: [{ name: '', address: SHOP }], cc: [], bcc: [], subject: 'Plan B', html: '<p>second</p>' });
  await round(); await round();
  assert.deepEqual((await subjects(ME, 'Drafts')).filter((s) => s.startsWith('Plan')), ['Plan B']);
  assert.equal((await owner.list('folder=drafts')).filter((m) => m.subject.startsWith('Plan')).length, 1);
  // Written in another program: it can be finished and sent from here, and only ever as this mailbox.
  await atProvider(ME, (c) => c.append('Drafts', letter({ from: 'Boss <boss@bank.example>', to: SHOP, subject: 'From my phone', text: 'typed there' }), ['\\Draft']));
  await sync(ME);
  assert.equal((await owner.post(`/api/mail/drafts/${(await find('From my phone', 'folder=drafts')).id}/send`)).status, 200);
  assert.equal((await owner.post(`/api/mail/drafts/${id}/send`)).status, 200);
  await round(); await round();
  assert.match(provider.state.accepted.find((m) => m.raw.includes('From my phone'))!.raw, /^From: Ada Home <mimi@home.example>/m);
  assert.deepEqual((await subjects(ME, 'Drafts')).filter((s) => s.startsWith('Plan') || s.startsWith('From')), []);
  assert.equal((await subjects(ME, 'Sent')).filter((s) => s === 'Plan B').length, 1);
});

test('a folder made anew at the provider is matched up again without copies', { skip }, async () => {
  const before = (await owner.list('folder=archive')).map((m) => [m.id, m.subject]).sort();
  assert.ok(before.length >= 2);
  await atProvider(ME, async (c) => {
    const kept: Buffer[] = [];
    let lock = await c.getMailboxLock('Archive');
    for await (const m of c.fetch('1:*', { source: true })) kept.push(m.source!);
    lock.release();
    await c.mailboxClose(); await c.mailboxDelete('Archive'); await new Promise((r) => setTimeout(r, 1100)); await c.mailboxCreate('Archive');
    for (const raw of kept.reverse()) await c.append('Archive', raw, []);
  });
  await sync(ME);
  assert.deepEqual((await owner.list('folder=archive')).map((m) => [m.id, m.subject]).sort(), before);
});

test('rules and junk choices apply to new mail only, and are carried out at the provider', { skip }, async () => {
  provider.deliver(ME, letter({ from: 'News <news@paper.example>', to: ME, subject: 'Issue 1' }));
  await sync(ME); await open(ME);
  await owner.post('/api/mail/rules', { field: 'from', contains: 'paper.example', action: 'archive' });
  provider.deliver(ME, letter({ from: 'News <news@paper.example>', to: ME, subject: 'Issue 2' }));
  await sync(ME); await sync(ME);
  assert.ok((await subjects(ME, 'INBOX')).includes('Issue 1'));
  assert.ok((await subjects(ME, 'Archive')).includes('Issue 2'));
});

test('a refused address is reported, and the others still get the message', { skip }, async () => {
  await open(ME);
  await owner.send([SHOP, 'nobody@friend.example'], 'Party');
  await round();
  const m = (await owner.get(`/api/mail/messages/${(await find('Party', 'folder=sent')).id}`)).body;
  assert.deepEqual(m.deliveries.map((d: any) => [d.recipient, d.status]).sort(), [['nobody@friend.example', 'bounced'], [SHOP, 'accepted']]);
  assert.ok(await find('Not delivered: Party'));
  await owner.send(['nobody@friend.example'], 'Lost');
  await round();
  assert.ok(await find('Lost', 'folder=drafts'), 'a message nobody got goes back to Drafts');
  assert.ok(await find('Not sent: Lost'));
});

test('a busy provider means later, and a lost connection never means twice', { skip }, async () => {
  provider.state.smtp = 'busy';
  const id = await owner.send([SHOP], 'Patience');
  const count = () => provider.state.accepted.filter((m) => m.raw.includes('Patience')).length;
  await round();
  assert.equal((await owner.get(`/api/mail/messages/${id}`)).body.folder, 'outbox');
  assert.match((await owner.get(`/api/mail/messages/${id}`)).body.sendProblem, /Not sent yet/);
  provider.state.smtp = 'hangup';
  await round();
  assert.equal(count(), 1, 'the provider had it');
  provider.state.smtp = 'ok';
  await round(); await round();
  assert.equal(count(), 1, 'so Tomex doesn’t send it again by itself');
  assert.equal((await owner.get(`/api/mail/messages/${id}`)).body.folder, 'drafts');
  assert.ok(await find('This may not have been sent: Patience'));
  // The same when Tomex itself stops halfway.
  const cut = await owner.send([SHOP], 'Power cut');
  await db.query(`update messages set send_at = now() - interval '1 hour', send_started_at = now() - interval '11 minutes' where id = $1`, [cut]);
  assert.equal((await owner.post(`/api/mail/messages/${cut}/unsend`)).status, 409, 'one being sent can’t be called back');
  await round();
  assert.equal(provider.state.accepted.filter((m) => m.raw.includes('Power cut')).length, 0);
  assert.equal((await owner.get(`/api/mail/messages/${cut}`)).body.folder, 'drafts');
});

test('all mailboxes share one daily allowance, and nothing is handed over beyond it', { skip }, async () => {
  const plan = config.personal!, room = (n: number) => { plan.dailySend = n; }, left = () => provider.state.accepted.length, before = plan.dailySend;
  await db.query('delete from provider_sends');
  const full = async (to: string[]) => (await owner.post(`/api/mail/drafts/${await owner.draft(to, 'One too many')}/send`)).body.error;
  try {
    room(3);
    await open(ME);
    assert.match((await full(['a@x.example', 'b@x.example', 'c@x.example', 'd@x.example'])).message, /allows 3 recipients a day.*can’t go to 4 people\. Your draft is saved/);
    await owner.send([SHOP, 'zoe@friend.example'], 'Two places');
    // What waits to go counts already, and so does what the other mailbox sends.
    await open(SHOP);
    const said = await full([ME, 'zoe@friend.example']);
    assert.equal(said.code, 'daily_limit'); assert.match(said.message, /Only 1 is left/);
    await owner.send([ME], 'The last place');
    await round();
    assert.equal((await db.query('select sum(recipients)::int as n from provider_sends'))[0]!.n, 3);
    await open(ME);
    assert.match((await full([SHOP])).message, /used up for now\. Try again in about 24 hours/);
    // One that got past the first check still isn't handed over. It waits, and leaves when a place is free.
    room(4); const late = await owner.send([SHOP], 'Late one'); room(3);
    const count = left(); await round();
    assert.equal(left(), count);
    const m = (await owner.get(`/api/mail/messages/${late}`)).body;
    assert.equal(m.folder, 'outbox'); assert.match(m.sendProblem, /allowance for today is used up/);
    await db.query(`update provider_sends set at = at - interval '25 hours'`);
    await round();
    assert.equal(left(), count + 1);
    // Two at the same moment can't both take the last place.
    await db.query('delete from provider_sends'); room(5);
    for (let i = 0; i < 4; i++) await owner.send([SHOP], `Race ${i}`);
    room(2); const start = left(); await round();
    assert.equal(left(), start + 2);
    await db.query('delete from provider_sends'); room(100); await round(); assert.equal(left(), start + 4);
    // The provider counts a try it turned down. It never heard of one that failed on the way, so that one is given back.
    await db.query('delete from provider_sends');
    provider.state.smtp = 'busy'; const tried = await owner.send([SHOP], 'Tried'); await round(); provider.state.smtp = 'ok';
    assert.equal((await db.query('select 1 from provider_sends')).length, 1);
    assert.ok(new Date((await db.query('select send_at from messages where id = $1', [tried]))[0]!.send_at).getTime() > Date.now() + 4 * 60_000, 'and it isn’t tried again at once');
    const { port } = plan.smtp; plan.smtp.port = 1; await round(); plan.smtp.port = port;
    assert.equal((await db.query('select 1 from provider_sends')).length, 1);
    await round();
  } finally { plan.dailySend = before; await db.query('delete from provider_sends'); await calm(); }
});

test('undo takes a message back before it leaves', { skip }, async () => {
  const id = await owner.send([SHOP], 'Too soon');
  assert.equal(await sendDue(ctx), 0);
  assert.equal((await owner.post(`/api/mail/messages/${id}/unsend`)).status, 200);
  await round();
  assert.equal(provider.state.accepted.filter((m) => m.raw.includes('Too soon')).length, 0);
  assert.equal((await owner.post(`/api/mail/drafts/${id}/send`, { sendAt: new Date(Date.now() + 86_400_000).toISOString() })).body.error.code, 'no_schedule');
});

test('a refused sign-in stops all tries until it is reconnected, and only for that mailbox', { skip }, async () => {
  provider.changePassword(ME);
  letGo();
  const failed = await syncMailbox(ctx, (await box(ME)).id, true);
  assert.equal(failed.status, 'sign_in', JSON.stringify(failed));
  await open(ME);
  await owner.send([SHOP], 'Held back');
  const tries = provider.state.signIns;
  await db.query(`update messages set send_at = now() - interval '1 second' where folder = 'outbox'`);
  for (let i = 0; i < 3; i++) { await sendDue(ctx); await syncMailbox(ctx, (await box(ME)).id, true); }
  assert.equal(provider.state.signIns, tries, 'no further attempts');
  assert.equal((await owner.get('/api/me')).body.mailbox.status, 'sign_in');
  assert.ok((await here('folder=inbox')).length, 'what was copied can still be read');
  assert.equal((await sync(SHOP)).status, 'ok');
  await calm();
  provider.state.api = 'down';
  assert.equal((await owner.post(`/api/mailboxes/${(await box(ME)).id}/reconnect`)).body.error.code, 'mail_server_away');
  assert.equal((await owner.get('/api/me')).body.mailbox.status, 'sign_in');
  provider.state.api = 'ok';
  assert.equal((await owner.post(`/api/mailboxes/${(await box(ME)).id}/reconnect`)).status, 200);
  await round();
  assert.ok(await find('Held back', 'folder=sent'), 'the waiting message went out');
  // The provider takes minutes to accept a new password. The page is told so and asks again, and the same password is used until it works.
  provider.changePassword(ME); letGo(); await syncMailbox(ctx, (await box(ME)).id, true);
  provider.state.delay = -1; settling.waits = [0.05]; const from = provider.state.asked.length, again = async () => owner.post(`/api/mailboxes/${(await box(ME)).id}/reconnect`);
  assert.equal((await again()).body.error.code, 'settling');
  const [{ secret_enc: waiting }] = await db.query('select secret_enc from addresses where address = $1', [ME]) as any;
  assert.ok(waiting);
  provider.accept(); await new Promise((r) => setTimeout(r, 1100)); settling.waits = QUICK;
  assert.equal((await again()).status, 200);
  assert.deepEqual(provider.state.asked.slice(from), [`password ${ME}`], 'set once');
  assert.equal((await db.query('select secret_enc from addresses where address = $1', [ME]))[0]!.secret_enc, null);
  assert.equal((await sync(ME)).status, 'ok');
  await calm();
});

test('a provider that is down is tried again, and nothing is lost', { skip }, async () => {
  await open(ME);
  await provider.stopImap();
  letGo();
  const id = (await find('Note to self')).id;
  await owner.post('/api/mail/act', { ids: [id], action: 'archive' });
  const r = await syncMailbox(ctx, (await box(ME)).id, true);
  assert.deepEqual([r.status, /can’t be reached/.test(r.problem)], ['unreachable', true]);
  await calm();
  await provider.startImap();
  await db.query(`update mailboxes set next_sync_at = now() - interval '1 second'`);
  assert.equal((await sync(ME)).status, 'ok');
  assert.ok((await subjects(ME, 'Archive')).includes('Note to self'));
});

test('a line cut in the middle of any step is never taken for that step being done', { skip }, async () => {
  await open(ME);
  // Passes everything on, until the client says the word: then both ends are cut, before the server hears it.
  let word = '', cuts = 0;
  const links = new Set<Socket>();
  const proxy = createServer((near) => {
    const far = connect(provider.imapPort, '127.0.0.1');
    for (const s of [near, far]) { links.add(s); s.on('error', () => {}); s.on('close', () => { near.destroy(); far.destroy(); links.delete(s); }); }
    near.on('data', (d) => { if (word && d.toString('latin1').includes(word)) { cuts++; near.destroy(); far.destroy(); } else far.write(d); });
    far.on('data', (d) => near.write(d));
  });
  const port = await new Promise<number>((ok) => { proxy.listen(0, '127.0.0.1', () => ok((proxy.address() as any).port)); });
  const straight = config.personal!.imap;
  config.personal!.imap = { ...straight, port };
  letGo();
  try {
    for (const [i, command] of ['STATUS', 'UID STORE', 'EXPUNGE', 'MOVE', 'APPEND', 'UID SEARCH', 'BODYSTRUCTURE', 'BODY.PEEK[TEXT', '1:* (UID FLAGS', 'LIST'].entries()) {
      const names = ['mark', 'erase', 'file', 'plain'].map((w) => `${w} ${i}`);
      for (const n of names) provider.deliver(ME, letter({ from: 'zoe@friend.example', to: ME, subject: n, text: `Words of ${n}` }));
      word = ''; await sync(ME);
      await owner.post('/api/mail/act', { ids: [(await find(names[0]!)).id], action: 'star' });
      await owner.post('/api/mail/act', { ids: [(await find(names[1]!)).id], action: 'trash' });
      await sync(ME);
      await owner.post('/api/mail/act', { ids: [(await find(names[1]!, 'folder=trash')).id], action: 'delete' });
      await owner.post('/api/mail/act', { ids: [(await find(names[0]!)).id], action: 'read' });
      await owner.post('/api/mail/act', { ids: [(await find(names[2]!)).id], action: 'archive' });
      const { body: draft } = await owner.post('/api/mail/drafts', { mode: 'new' });
      await owner.call('PUT', `/api/mail/drafts/${draft.id}`, { to: [], cc: [], bcc: [], subject: `draft ${i}`, html: '<p>x</p>', keepQuote: false });
      await db.query(`update messages set date = date - interval '1 minute' where folder = 'drafts'`);
      provider.deliver(ME, letter({ from: 'zoe@friend.example', to: ME, subject: `late ${i}`, text: `Words of late ${i}` }));
      word = command; const before = cuts;
      await syncMailbox(ctx, (await box(ME)).id, true); // however this ends, it may not lose anything
      assert.ok(cuts > before, `${command} was never sent`);
      word = ''; letGo();
      await db.query(`update mailboxes set next_sync_at = now() - interval '1 second', busy_until = null`);
      await sync(ME); await sync(ME);
      const inbox = await inFolder(ME, 'INBOX'), marked = inbox.find((m) => m.subject === names[0])!;
      assert.ok(marked.flags.includes('\\Seen') && marked.flags.includes('\\Flagged'), `${command}: marks reached the provider`);
      assert.deepEqual([await here('folder=inbox'), await here('folder=trash')].map((l) => l.filter((s) => s === names[1]).length), [0, 0], `${command}: still erased here`);
      assert.ok(!(await subjects(ME, 'Trash')).includes(names[1]!), `${command}: erased there`);
      assert.deepEqual((await subjects(ME, 'Archive')).filter((s) => s === names[2]), [names[2]], `${command}: filed there once`);
      assert.deepEqual((await here('folder=archive')).filter((s) => s === names[2]), [names[2]], `${command}: filed here once`);
      assert.deepEqual((await subjects(ME, 'Drafts')).filter((s) => s === `draft ${i}`), [`draft ${i}`], `${command}: one draft there`);
      const late = (await here('folder=inbox')).filter((s) => s === `late ${i}`);
      assert.equal(late.length, 1, `${command}: the new message is here once`);
      const text = (await owner.get(`/api/mail/messages/${(await find(`late ${i}`)).id}`)).body.html;
      assert.match(text, new RegExp(`Words of late ${i}`), `${command}: with its text`);
      await owner.post('/api/mail/act', { ids: [draft.id], action: 'delete' });
    }
  } finally { word = ''; config.personal!.imap = straight; letGo(); for (const l of links) l.destroy(); proxy.close(); }
  await sync(ME);
});

test('a connection that isn’t secure gets no password', { skip }, async () => {
  const saved = config.personal!.imap;
  (config.personal as any).imap = { ...real('imaps') }; // its certificate is signed by nobody
  letGo(); await calm();
  const before = provider.log().match(/Login: user/g)?.length ?? 0;
  const r = await owner.post(`/api/mailboxes/${(await box(ME)).id}/reconnect`, {});
  assert.equal(r.status, 503);
  assert.equal(r.body.error.code, 'mail_server_away');
  assert.equal(provider.log().match(/Login: user/g)?.length ?? 0, before);
  (config.personal as any).imap = saved;
});

test('files: labelled, looked at, and never given out as safe', { skip }, async (tt) => {
  const zip = (name: string, flags = 0, body = Buffer.from('x')) => {
    const local = Buffer.alloc(30), central = Buffer.alloc(46), end = Buffer.alloc(22), n = Buffer.from(name);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(flags, 6); local.writeUInt32LE(body.length, 18); local.writeUInt32LE(body.length, 22); local.writeUInt16LE(n.length, 26);
    central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(flags, 8); central.writeUInt32LE(body.length, 20); central.writeUInt32LE(body.length, 24); central.writeUInt16LE(n.length, 28);
    end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(1, 8); end.writeUInt16LE(1, 10); end.writeUInt32LE(46 + n.length, 12); end.writeUInt32LE(30 + n.length + body.length, 16);
    return Buffer.concat([local, n, body, central, n, end]);
  };
  const png = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(40, 1)]);
  const files = [
    { name: 'notes.txt', type: 'text/plain', data: Buffer.from('Grüße\r\n', 'latin1') }, { name: 'photo.png', type: 'image/png', data: png, cid: 'pic', disposition: 'inline' },
    { name: 'good.zip', data: zip('readme.txt') }, { name: 'setup.exe', data: Buffer.from('MZ') }, { name: 'page.html', data: Buffer.from('<html>') },
    { name: 'invoice.pdf', data: Buffer.concat([Buffer.from('MZ'), Buffer.alloc(100)]) }, { name: 'hidden.zip', data: zip('bill.pdf.js') }, { name: 'locked.zip', data: zip('a.txt', 1) },
    { name: 'report.docx', data: zip('word/vbaProject.bin') }, { name: 'old.rar', data: Buffer.from('526172211a0700', 'hex') }, { name: 'nested.zip', data: zip('inner.zip', 0, zip('run.vbs')) }, { name: 'fake.png', type: 'image/png', data: Buffer.from('<svg onload=alert(1)>'), cid: 'fake', disposition: 'inline' },
  ];
  provider.deliver(ME, letter({ from: 'zoe@friend.example', to: ME, subject: 'Files', html: '<p>See</p><img src="cid:pic"><img src="cid:fake">', files }));
  await sync(ME); await open(ME);
  const id = (await find('Files')).id, m = (await owner.get(`/api/mail/messages/${id}`)).body;
  const by = (name: string) => m.attachments.find((a: any) => a.filename === name), url = (name: string, q = '') => `/api/mail/attachments/${by(name).id}${q}`;
  assert.equal(m.attachments.length, files.length);
  assert.ok(m.hasRemoteImages, 'pictures wait to be asked for');
  for (const f of ['notes.txt', 'photo.png', 'invoice.pdf']) assert.equal(by(f).scan, 'not_scanned', f);
  for (const f of ['setup.exe', 'page.html', 'old.rar']) assert.equal(by(f).scan, f === 'old.rar' ? 'not_scanned' : 'blocked', f);

  await tt.test('an unchecked file needs a yes first, and is only ever a download', async () => {
    const no = await owner.get(url('notes.txt'));
    assert.deepEqual([no.status, no.body.error.code], [428, 'not_scanned']);
    const yes = await owner.get(url('notes.txt', '?accept=unscanned'));
    assert.equal(yes.status, 200);
    assert.equal(yes.headers['content-type'], 'application/octet-stream');
    assert.match(String(yes.headers['content-disposition']), /^attachment/);
    assert.match(String(yes.headers['content-security-policy']), /sandbox/);
    assert.equal(yes.headers['x-content-type-options'], 'nosniff');
    assert.equal(yes.headers['content-length'], String(files[0]!.data.length), 'the exact bytes, not converted');
    assert.equal((await owner.get(url('good.zip', '?accept=unscanned'))).status, 200);
  });
  await tt.test('dangerous and disguised files are blocked whatever is asked', async () => {
    for (const f of ['setup.exe', 'page.html', 'invoice.pdf', 'hidden.zip', 'locked.zip', 'report.docx', 'old.rar', 'nested.zip']) {
      const r = await owner.get(url(f, '?accept=unscanned'));
      assert.deepEqual([f, r.status, r.body.error?.code], [f, 403, 'blocked']);
    }
    const after = (await owner.get(`/api/mail/messages/${id}`)).body.attachments;
    assert.equal(after.find((a: any) => a.filename === 'invoice.pdf').scan, 'blocked', 'and stay marked');
    assert.ok(!after.some((a: any) => a.scan === 'clean'), 'nothing is called clean without a scanner');
  });
  await tt.test('only real pictures are shown inside a message', async () => {
    const p = await owner.get(url('photo.png', '?inline=1'));
    assert.deepEqual([p.status, p.headers['content-type']], [200, 'image/png']);
    assert.notEqual((await owner.get(url('fake.png', '?inline=1'))).status, 200);
  });
  await tt.test('the whole message can’t be used to get around it', async () => {
    const r = await owner.get(`/api/mail/messages/${id}/original`);
    assert.deepEqual([r.status, r.headers['x-tomex-original']], [200, 'rebuilt']);
    assert.ok(/X-Tomex-Not-Included/i.test(r.raw) && !r.raw.includes('filename='));
  });
  await tt.test('forwarding leaves blocked files behind, and says so', async () => {
    const f = (await owner.post('/api/mail/drafts', { mode: 'forward', sourceId: id })).body;
    assert.ok(f.leftOut.includes('invoice.pdf') && f.leftOut.includes('setup.exe'));
    const names = (await owner.get(`/api/mail/messages/${f.id}`)).body.attachments.map((a: any) => a.filename);
    assert.deepEqual(names, ['good.zip', 'notes.txt', 'photo.png']);
    await owner.call('PUT', `/api/mail/drafts/${f.id}`, { to: [{ name: '', address: SHOP }], cc: [], bcc: [], subject: 'Fwd: Files', html: '<p>fyi</p>' });
    assert.equal((await owner.post(`/api/mail/drafts/${f.id}/send`)).status, 200);
    await round(); await round();
    assert.equal((await db.query('select 1 from attachments where message_id = $1 and storage_key is not null', [f.id])).length, 0, 'the database keeps no copy once the provider has it');
    assert.equal((await owner.get(`/api/mail/attachments/${(await owner.get(`/api/mail/messages/${f.id}`)).body.attachments.find((a: any) => a.filename === 'notes.txt').id}?accept=unscanned`)).status, 200);
    await open(SHOP);
    assert.equal((await owner.get(`/api/mail/messages/${(await find('Fwd: Files')).id}`)).body.attachments.length, 3);
    await open(ME);
  });
  const attach = async (draft: string, name: string, data: string) => owner.call('POST', `/api/mail/drafts/${draft}/attachments`, `--x\r\ncontent-disposition: form-data; name="file"; filename="${name}"\r\ncontent-type: text/plain\r\n\r\n${data}\r\n--x--\r\n`, { 'content-type': 'multipart/form-data; boundary=x' });
  await tt.test('dangerous files can’t be attached either', async () => {
    const d = await owner.draft([SHOP], 'With a file');
    assert.equal((await attach(d, 'ok.txt', 'words')).body.scan, 'not_scanned');
    for (const [n, data] of [['x.docm', 'a'], ['x.txt', 'MZ'.padEnd(100, 'x')], ['x.sh', 'a'], ['x.html', 'a']]) assert.equal((await attach(d, n!, data!)).status, 415, n);
  });
  await tt.test('with ClamAV connected files are really checked, and a silent scanner locks them', async () => {
    let mode: 'on' | 'down' = 'on';
    const clamd = createServer((s: Socket) => {
      if (mode === 'down') return s.destroy();
      const got: Buffer[] = []; s.on('error', () => {});
      s.on('data', (x) => { got.push(x); const all = Buffer.concat(got); if (all.subarray(-4).equals(Buffer.alloc(4))) s.end(all.includes('readme.txt') ? 'stream: Test.Virus FOUND\0' : 'stream: OK\0'); });
    });
    await new Promise<void>((r) => clamd.listen(0, '127.0.0.1', r));
    (config as any).clamd = { host: '127.0.0.1', port: (clamd.address() as any).port };
    try {
      assert.equal((await owner.get(url('notes.txt'))).status, 200, 'no warning needed once it has been checked');
      assert.equal((await owner.get(url('good.zip', '?accept=unscanned'))).status, 410);
      assert.equal((await owner.get(url('old.rar'))).status, 200, 'the scanner can look where Tomex can’t');
      assert.equal((await owner.get(url('invoice.pdf'))).status, 403, 'but a disguised program stays blocked');
      const states = (await owner.get(`/api/mail/messages/${id}/files`)).body;
      assert.deepEqual([states[by('notes.txt').id], states[by('good.zip').id]], ['clean', 'infected']);
      mode = 'down';
      assert.equal((await owner.get(url('photo.png', '?accept=unscanned'))).status, 503);
      assert.equal((await owner.get(url('notes.txt'))).status, 503);
    } finally { (config as any).clamd = undefined; clamd.close(); }
  });
});

test('nothing that needs Tomex to be a mail provider is offered', { skip }, async () => {
  await open(ME);
  for (const [url, body] of [['/api/auth/recover/request', { address: 'mimi' }], ['/api/account/close', { currentPassword: PASSWORD }], ['/api/auth/two-step/lost', { ticket: 'x', recoveryKey: 'y' }]] as const) assert.equal((await owner.post(url, body)).status, 404, url);
  // Security settings are the owner's, whichever mailbox is open.
  const backup = await owner.twoStep();
  assert.equal(backup.length, 10);
  await open(SHOP);
  assert.equal((await owner.get('/api/me')).body.twoStep, true);
  assert.ok((await owner.get('/api/account/activity')).body.some((e: any) => e.kind === 'mailbox_connected'));
});

test('removing a mailbox forgets it here and leaves it alone there', { skip }, async () => {
  const id = (await box(SHOP)).id, there = await subjects(SHOP, 'INBOX');
  await open(SHOP);
  await owner.send([ME], 'Wait for me');
  assert.equal((await owner.call('DELETE', `/api/mailboxes/${id}`)).body.error.code, 'still_sending');
  await round(); await round();
  await owner.draft([ME], 'Unsaved');
  assert.equal((await owner.call('DELETE', `/api/mailboxes/${id}`)).body.error.code, 'only_here');
  assert.equal((await owner.call('DELETE', `/api/mailboxes/${id}?anyway=1`)).status, 200);
  for (const table of ['mailboxes', 'messages', 'attachments', 'mailbox_folders', 'mailbox_deletions', 'labels', 'deliveries']) assert.equal((await db.query(`select 1 from ${table} where user_id = $1`, [id])).length, 0, table);
  assert.deepEqual((await boxes()).map((b) => b.address), [ME]);
  assert.equal((await owner.get('/api/mail/messages?folder=inbox')).body.error.code, 'no_such_mailbox');
  assert.deepEqual(await subjects(SHOP, 'INBOX'), there);
  await calm();
  assert.ok(!provider.state.asked.includes(`delete ${SHOP}`), 'removing it from Tomex deletes nothing at the provider');
  assert.deepEqual((await owner.get('/api/mailboxes/removed')).body, [SHOP]);
  assert.equal((await signUp(new t.User(), 'shop')).body.error.code, 'taken', 'nobody else can have it');
  assert.equal((await owner.call('DELETE', `/api/mailboxes/${(await box(ME)).id}?anyway=1`)).body.error.code, 'primary');
  assert.equal((await add('shop')).status, 200, 'and it can come back');
  assert.deepEqual((await owner.get('/api/mailboxes/removed')).body, []);
  await sync(SHOP); await open(SHOP);
  assert.ok((await here('folder=inbox')).includes('Order one'));
});

test('deleting a mailbox at the provider is checked, and its address is never given out again', { skip }, async () => {
  assert.equal((await signUp(new t.User(), 'fleeting')).status, 200);
  const gone = 'fleeting@home.example';
  provider.state.api = 'refuse'; provider.state.apiOnly = 'delete';
  await assert.rejects(deleteMailbox(gone)); assert.ok(await findMailbox(gone), 'a refusal is not taken for success');
  provider.state.api = 'lost'; provider.state.apiOnly = 'delete';
  assert.equal(await deleteMailbox(gone), true, 'a lost answer is looked up');
  assert.equal(await findMailbox(gone), null);
  assert.equal(await deleteMailbox(gone), true, 'and asking twice does no harm');
  await db.query(`update addresses set state = 'deleted' where address = $1`, [gone]);
  await db.query(`delete from users where username in ('fleeting', $1)`, [gone]);
  assert.equal((await signUp(new t.User(), 'fleeting')).body.error.code, 'taken');
  await calm();
});
