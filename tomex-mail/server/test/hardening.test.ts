/** The checks asked for before any outside provider is connected: files, handovers, setup links and owners.
 *  All mail here is simulated on this machine with invented senders. No outside provider is involved. */
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { createServer, type Socket } from 'node:net';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { SMTPServer } from 'smtp-server';
import { boot, config, delivery, PASSWORD } from './helpers.ts';
import { sha256, s3Store } from '../src/lib/storage.ts';
import { brief } from '../src/lib/errors.ts';
import { deliverLocal, findMailbox, lookUpAt } from '../src/services/delivery.ts';
import { changeRole, createMailbox, ownerReadiness } from '../src/services/mailboxes.ts';
import { scanDue } from '../src/services/scanning.ts';
import { posesAsUs, spamScore } from '../src/services/spam.ts';
import { beat } from '../src/services/status.ts';

const t = await boot();
const { db, ctx } = t;
const blobs = { ...ctx.blobs };
const setRole = (id: string, role: string) => db.query('update users set role = $2 where id = $1', [id, role]);
const owner = await t.signUp('boss'), second = await t.signUp('chair'), operator = await t.signUp('office');
await setRole(owner.id, 'owner'); await setRole(second.id, 'owner'); await setRole(operator.id, 'operator');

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
const details = (over: object = {}) => ({ username: `room${++n}`, holderName: 'Ada Obi', holderContact: `room${n}@friend.example`, purpose: 'Claude account for research', ...over });
const handover = (over: object = {}) => ({ holderName: 'New Holder', holderContact: `new${++n}@friend.example`, purpose: 'Next project', reason: 'Moved teams', currentPassword: PASSWORD, ...over });
async function make(over: object = {}) {
  await db.query('delete from rate_limits');
  const res = await operator.post('/api/admin/users', details(over)); assert.equal(res.status, 200, JSON.stringify(res.body));
  const holder = new t.User(); assert.equal((await holder.setUp(res.body.handoff.link)).status, 200);
  await db.query('update users set recovery_email_verified_at = now() where id = $1', [res.body.id]);
  await db.query('delete from deliveries where user_id = $1', [res.body.id]);
  return Object.assign(holder, { address: res.body.address as string, admin: `/api/admin/users/${res.body.id}` });
}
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

// --- 1. Files ---

test('a file replaced in storage is never delivered: it is locked, recorded, and both owners are told once', async () => {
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
    for (const o of [owner, second]) assert.equal((await subjects(o)).filter((s) => s === 'A stored file was changed or damaged').length, 1);
    const entry = await lastAudit('Locked a damaged file');
    assert.equal(entry.target, u.address); assert.doesNotMatch(entry.detail, /terms\.pdf|zoe/, 'the log names no file and no sender');
    assert.equal((await owner.get('/api/admin/overview')).body.queues.damaged, 1);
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
    const { body: draft } = await u.post('/api/mail/drafts', { mode: 'forward', sourceId: from.id, to: [{ name: '', address: 'boss@tomex.com' }] });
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

// --- 2. Handing a mailbox on ---

test('a handover makes the administrator choose, and moving mail takes the address typed out', async () => {
  const u = await make();
  await arrive(u.address, 'Private matter');
  const ask = (over: object) => owner.post(`${u.admin}/reassign`, handover(over));
  assert.equal((await ask({})).body.error.field, 'history', 'there is no default');
  for (const confirmAddress of [undefined, '', 'yes', 'room@tomex.com']) assert.equal((await ask({ history: 'transfer', confirmAddress })).body.error.field, 'confirmAddress');
  assert.equal((await ask({ history: 'transfer', confirmAddress: u.address, currentPassword: 'wrong-password' })).body.error.field, 'currentPassword');
  assert.equal((await ask({ history: 'fresh', currentPassword: undefined })).body.error.field, 'currentPassword');
  assert.equal((await u.get('/api/me')).status, 200, 'nothing has changed yet');
  const done = await ask({ history: 'transfer', confirmAddress: u.address.toUpperCase() });
  assert.equal(done.status, 200); assert.equal(done.body.archive, null);
  assert.equal((await u.get('/api/me')).status, 401);
  assert.match((await lastAudit('Reassigned mailbox')).detail, /Existing mail transferred to the new holder, confirmed by typing the address/);
  const heir = new t.User(); await heir.setUp(done.body.handoff.link);
  assert.ok((await subjects(heir)).includes('Private matter'));
});

test('starting fresh: the new holder sees nothing old, and the old mail is kept where nobody can sign in', async () => {
  const u = await make({ username: 'mei.tanaka' });
  const { url } = await withFile(u, 'secret plan', 'Old secret');
  await u.send(['zoe@friend.example'], 'Not gone yet');
  await u.post('/api/mail/rules', { field: 'subject', contains: 'invoice', action: 'trash' });
  const oldMail = (await u.list())[0].id, oldKey = u.recoveryKey, before = new Date();
  const res = await owner.post(`${u.admin}/reassign`, handover({ history: 'fresh' }));
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.deepEqual([res.body.history, res.body.archive], ['fresh', { id: u.id, address: 'mei.tanaka.archive1@tomex.com' }]);

  assert.equal((await u.get('/api/me')).status, 401, 'every session has ended');
  for (const address of ['mei.tanaka', 'mei.tanaka.archive1']) {
    assert.equal((await new t.User().post('/api/auth/login', { address, password: PASSWORD })).status, 401);
    assert.equal((await new t.User().post('/api/auth/recover/key', { address, recoveryKey: oldKey, password: 'a-new-long-phrase' })).status, 400);
  }
  const heir = new t.User(); await heir.setUp(res.body.handoff.link);
  assert.equal(heir.id, res.body.mailboxId); assert.notEqual(heir.id, u.id);
  for (const folder of ['inbox', 'sent', 'outbox', 'drafts', 'archive', 'trash', 'spam']) assert.ok(!(await subjects(heir, folder)).some((s) => /Old secret|Not gone/.test(s)), folder);
  assert.deepEqual((await heir.get('/api/mail/rules')).body, []);
  assert.equal((await heir.get('/api/mail/messages?q=secret')).body.items.length, 0);
  assert.equal((await heir.get(`/api/mail/messages/${oldMail}`)).status, 404); assert.equal((await heir.get(url)).status, 404);

  const kept = await db.query('select subject, folder from messages where user_id = $1', [u.id]);
  assert.ok(kept.some((m) => m.subject === 'Old secret') && kept.some((m) => m.subject === 'Not gone yet' && m.folder === 'drafts'), 'all kept, and nothing leaves later');
  const [archive] = await db.query('select * from users where id = $1', [u.id]);
  assert.deepEqual([archive!.status, archive!.password_hash, archive!.recovery_key_hash, archive!.totp_secret_enc, archive!.role], ['archived', null, null, null, 'member']);
  assert.equal((await owner.post(`${u.admin}/status`, { status: 'active', reason: 'Open it' })).body.error.code, 'archived');
  assert.equal(await findMailbox(db, 'mei.tanaka.archive1@tomex.com'), null, 'the archive takes no mail');

  // Accepted for the previous holder, but not filed until after the handover.
  const late = await lookUpAt(db, 'mei.tanaka@tomex.com', before);
  assert.equal(late.box!.id, u.id); assert.equal((await lookUpAt(db, 'mei.tanaka@tomex.com', new Date(Date.now() + 1000))).box!.id, heir.id);

  const panel = (await owner.get(`/api/admin/users/${heir.id}`)).body, old = (await owner.get(u.admin)).body;
  assert.deepEqual([panel.earlier.address, old.replacedBy.address, panel.history.length, old.history[0].reason], ['mei.tanaka.archive1@tomex.com', 'mei.tanaka@tomex.com', 1, 'Moved teams']);
  assert.match((await lastAudit('Reassigned mailbox')).detail, /archived as mei\.tanaka\.archive1@tomex\.com; the new holder starts with an empty mailbox/);
  assert.ok((await subjects(second)).includes('mei.tanaka@tomex.com has a new holder'));

  const again = await owner.post(`/api/admin/users/${heir.id}/reassign`, handover({ history: 'fresh' }));
  assert.equal(again.body.archive.address, 'mei.tanaka.archive2@tomex.com');
  assert.equal((await lookUpAt(db, 'mei.tanaka@tomex.com', before)).box!.id, u.id, 'found through two handovers');
  // An archive opens the usual way: an owner assigns it, on record, with its own confirmation.
  assert.equal((await owner.post(`${u.admin}/reassign`, handover({ history: 'transfer', confirmAddress: 'mei.tanaka@tomex.com' }))).body.error.field, 'confirmAddress');
  assert.equal((await owner.post(`${u.admin}/reassign`, handover({ history: 'transfer', confirmAddress: 'mei.tanaka.archive1@tomex.com' }))).status, 200);
});

test('a handed-over address stops being anyone else’s way back in', async () => {
  for (const history of ['transfer', 'fresh']) {
    const x = await make(), friend = await make(), pending = (await operator.post('/api/admin/users', details({ holderContact: x.address }))).body;
    await db.query('update users set recovery_email = $2, recovery_email_verified_at = now() where id = $1', [friend.id, x.address.toUpperCase()]);
    const ask = () => new t.User().post('/api/auth/recover/request', { address: friend.address });
    await ask(); await t.flush();
    const links = (await db.query(`select body_text from messages where user_id = $1 and body_text like '%#token=%'`, [x.id])).map((m) => m.body_text.match(/(\w+)#token=([\w-]+)/).slice(1));
    assert.deepEqual(links.map((l) => l[0]).sort(), ['recover', 'setup'], 'both links are sitting in the mail about to be handed over');
    await ask();
    assert.equal((await owner.post(`${x.admin}/reassign`, handover({ history, confirmAddress: x.address }))).status, 200);
    for (const [page, token] of links) assert.equal((await new t.User().post(page === 'setup' ? '/api/auth/setup' : '/api/auth/recover/token', { token, password: 'someone-elses-phrase' })).status, 400, page);
    const sent = async () => (await db.query(`select 1 from messages where body_text like '%/recover#token=%'`)).length, was = await sent();
    await db.query('delete from rate_limits'); await ask(); await t.flush();
    assert.equal(await sent(), was, 'and no new one arrives, not even the one that was waiting');
    assert.equal((await db.query('select recovery_email from users where id = $1', [friend.id]))[0]!.recovery_email, null);
    assert.ok((await subjects(friend)).includes('Add a new recovery email'));
    assert.equal((await owner.post(`/api/admin/users/${pending.id}/setup-link`)).body.error.code, 'no_recovery');
  }
});

test('long names still get a valid archive name', async () => {
  const u = await make({ username: 'a.very.long.address.of.thirty1' });
  const { body } = await owner.post(`${u.admin}/reassign`, handover({ history: 'fresh' }));
  assert.equal(body.archive.address, 'a.very.long.address.o.archive1@tomex.com');
  assert.ok(body.archive.address.split('@')[0].length <= 30);
});

// --- 3. Setup links ---

test('setup links: how long they last is a setting, and each works once', async () => {
  const settings = (await owner.get('/api/admin/settings')).body.settings;
  assert.equal(settings.setup_link_hours, 24);
  for (const bad of [0, 73, 1.5]) assert.equal((await owner.call('PUT', '/api/admin/settings', { ...settings, setup_link_hours: bad })).body.error.field, 'setup_link_hours');
  assert.equal((await owner.call('PUT', '/api/admin/settings', { ...settings, setup_link_hours: 2 })).status, 200);
  const { body } = await operator.post('/api/admin/users', details());
  assert.equal(body.handoff.hours, 2);
  const [tok] = await db.query('select *, extract(epoch from expires_at - now())::float as left from tokens where user_id = $1', [body.id]);
  assert.ok(tok!.left > 7100 && tok!.left <= 7200);
  const link = new URL(body.handoff.link), token = link.hash.slice('#token='.length);
  assert.deepEqual([link.pathname, link.search], ['/setup', ''], 'the secret is after the #, which browsers never send');
  assert.equal(Buffer.from(token, 'base64url').length, 32);
  assert.ok(!JSON.stringify(tok).includes(token), 'only a hash is stored');
  const newer = (await operator.post(`/api/admin/users/${body.id}/setup-link`)).body.link.split('token=')[1];
  const a = new t.User();
  assert.equal((await a.post('/api/auth/setup', { token, password: PASSWORD })).status, 400, 'a newer link replaces it');
  assert.equal((await a.post('/api/auth/setup', { token: newer, password: PASSWORD })).status, 200);
  for (const path of ['setup', 'setup/check']) assert.equal((await new t.User().post(`/api/auth/${path}`, { token: newer, password: 'another-long-phrase' })).status, 400, 'used up');
  await owner.call('PUT', '/api/admin/settings', settings);
});

test('either kind of handover kills a link that is still out', async () => {
  for (const history of ['transfer', 'fresh']) {
    const { body } = await operator.post('/api/admin/users', details());
    const token = body.handoff.link.split('token=')[1];
    assert.equal((await owner.post(`/api/admin/users/${body.id}/reassign`, handover({ history, confirmAddress: body.address }))).status, 200);
    assert.equal((await new t.User().post('/api/auth/setup', { token, password: PASSWORD })).status, 400, history);
  }
});

test('in production the control panel never shows a link, and refuses rather than leave a holder stranded', async () => {
  const u = await make(), was = config.production, count = async () => (await db.query('select count(*)::int as n from users'))[0]!.n, before = await count();
  (config as any).production = true;
  try {
    const actor = { id: owner.id, name: 'boss@tomex.com' };
    await assert.rejects(createMailbox(ctx, actor, details()), /no safe way to reach the holder/);
    assert.equal(await count(), before, 'no half-made mailbox');
    const shell = await createMailbox(ctx, { id: null, name: 'Server shell' }, details());
    assert.equal(shell.handoff.via, 'show', 'only the server’s own shell can, for the first owner');
  } finally { (config as any).production = was; }
  assert.equal((await u.get('/api/me')).status, 200);
});

test('no link or token reaches the application’s output', async () => {
  const lines: string[] = [], keep = { info: console.info, error: console.error, log: console.log, warn: console.warn };
  for (const k of ['info', 'error', 'log', 'warn'] as const) console[k] = (...a: unknown[]) => { lines.push(a.map(String).join(' ')); };
  const file = join(config.dataDir, 'dev-mail.txt');
  try {
    await outgoing(false);
    const { body } = await operator.post('/api/admin/users', details());
    const token = body.handoff.link.split('token=')[1];
    await new t.User().post('/api/auth/setup/check', { token });
    await db.query(`insert into deliveries (user_id, system_mail, recipient, route, status) select id, '{"kind":"mailbox_setup"}', recovery_email, 'external', 'queued' from users where id = $1`, [body.id]);
    await delivery.deliverExternal(ctx);
    const query = db.query; // an error halfway through using a link
    (db as any).query = async (sql: string, p?: unknown[]) => { if (/mailbox_setup/.test(sql)) throw Object.assign(new Error('gone'), { code: '57P01', detail: `Failing row contains (${token})` }); return query(sql, p); };
    try { assert.equal((await new t.User().post('/api/auth/setup/check', { token })).status, 500); } finally { (db as any).query = query; }
    const out = lines.join('\n');
    assert.match(out, /\[dev\] Outside delivery is off/); assert.match(out, /gone/);
    assert.ok(!out.includes(token)); assert.doesNotMatch(out, /token=|Failing row/);
  } finally { Object.assign(console, keep); }
  assert.match(readFileSync(file, 'utf8'), /\/setup#token=[\w-]{43}/, 'a developer still finds it in a private file');
  assert.ok(existsSync(file) && !brief(Object.assign(new Error('x'), { detail: 'secret' })).includes('secret'));
});

// --- 4. Owners ---

test('nobody becomes an owner without their own two-step sign-in and an outside recovery email of their own', async () => {
  const u = await make(), grant = (by = owner, currentPassword = PASSWORD) => by.post(`${u.admin}/role`, { role: 'owner', currentPassword });
  assert.equal((await grant(operator)).status, 403);
  assert.equal((await grant(owner, 'not-my-password')).body.error.code, 'bad_password');
  const block = async (sql: string, why: RegExp) => { await db.query(sql, [u.id]); const r = await grant(); assert.equal(r.body.error?.code, 'owner_not_ready'); assert.match(r.body.error.message, why); };
  await block('update users set recovery_email_verified_at = null where id = $1', /no confirmed recovery email/);
  await block(`update users set recovery_email_verified_at = now(), recovery_email = 'chair@tomex.com' where id = $1`, /inside Tomex/);
  await block(`update users set recovery_email = 'BOSS@outside.example' where id = $1`, /also used by boss@tomex\.com/);
  await db.query(`update users set recovery_email = 'third@friend.example', totp_enabled_at = null where id = $1`, [u.id]);
  assert.match((await grant()).body.error.message, /two-step sign-in is off/);
  await db.query('update users set totp_enabled_at = now() where id = $1', [u.id]);

  await outgoing(true);
  try {
    await delivery.deliverExternal(ctx); relayed.length = 0;
    assert.equal((await grant()).status, 200);
    assert.equal((await u.get('/api/me')).status, 401, 'a session opened as a member never turns into an owner’s');
    assert.match((await lastAudit('Changed ownership')).detail, /member to owner/);
    assert.ok((await subjects(second)).includes(`${u.address} was made an owner`));
    await delivery.deliverExternal(ctx);
    assert.match(relayed.find((m) => m.to === 'third@friend.example')!.text, /Your access to Tomex was changed/);
    await u.signIn(u.address);
    const recovery = (recoveryEmail: string) => u.call('PUT', '/api/account/recovery', { currentPassword: PASSWORD, recoveryEmail });
    assert.equal((await recovery('chair@tomex.com')).status, 400, 'an owner can’t later make Tomex their only way back');
    assert.equal((await recovery('boss@outside.example')).status, 409);
    relayed.length = 0;
    assert.equal((await recovery('third-new@friend.example')).status, 200);
    await delivery.deliverExternal(ctx);
    assert.match(relayed.find((m) => m.to === 'third@friend.example')!.text, /no longer gets password reset links/, 'the old address is warned');
    const { body } = await owner.get('/api/admin/overview');
    assert.deepEqual(body.ownership.owners.find((o: any) => o.id === u.id).gaps, ['there is no confirmed recovery email']);
    assert.equal(body.ownership.ready, 2);
    assert.equal((await operator.get('/api/admin/overview')).body.ownership, null);
    assert.equal((await second.post(`${u.admin}/role`, { role: 'member', currentPassword: PASSWORD })).status, 200);
  } finally { await outgoing(false); }
});

test('one owner can bring Tomex back when the other is lost, and can replace them', async () => {
  const lost = await make({ username: 'cofounder', holderContact: 'cofounder@friend.example' });
  await setRole(lost.id, 'owner');
  await outgoing(true);
  try {
    // Lost phone and password: a link goes to that owner's own confirmed inbox.
    relayed.length = 0;
    assert.equal((await owner.post(`${lost.admin}/reset-access`, { twoStep: true, reason: 'Lost phone' })).body.error.code, 'bad_password');
    assert.equal((await owner.post(`${lost.admin}/reset-access`, { twoStep: true, reason: 'Lost phone', currentPassword: PASSWORD })).status, 200);
    await delivery.deliverExternal(ctx);
    const token = relayed.map((m) => m.text.match(/setup#token=([\w-]+)/)?.[1]).find(Boolean)!;
    const back = new t.User();
    assert.equal((await back.post('/api/auth/setup', { token, password: 'marble-violin-dusk' })).body.signedIn, true);
    back.id = lost.id; await back.twoStep();
    assert.equal((await back.get('/api/admin/overview')).status, 200, 'still an owner');
    // Lost recovery inbox as well: the other owner gives the mailbox to someone, who starts as an ordinary member.
    assert.equal((await owner.post(`${lost.admin}/status`, { status: 'suspended', reason: 'Left' })).body.error.field, 'currentPassword');
    const gone = await owner.post(`${lost.admin}/reassign`, handover({ history: 'fresh' }));
    assert.equal(gone.status, 200);
    assert.equal((await back.get('/api/me')).status, 401);
    assert.equal((await db.query('select role from users where id = $1', [gone.body.mailboxId]))[0]!.role, 'member', 'ownership is never inherited with an address');
    const { ready } = await ownerReadiness(db); assert.equal(ready, 2);
  } finally { await outgoing(false); }
});

test('two owners removing each other at the same moment can’t leave Tomex without one', async () => {
  const [a, b] = await Promise.all([
    owner.post(`/api/admin/users/${second.id}/role`, { role: 'member', currentPassword: PASSWORD }),
    second.post(`/api/admin/users/${owner.id}/role`, { role: 'member', currentPassword: PASSWORD }),
  ]);
  assert.deepEqual([a.status, b.status].sort(), [200, 403]);
  assert.equal((await db.query(`select 1 from users where role = 'owner' and status = 'active'`)).length, 1);
  await setRole(owner.id, 'owner'); await setRole(second.id, 'owner');
  await db.query(`update users set status = 'active' where id = any($1::uuid[])`, [[owner.id, second.id]]);
  for (const [u, name] of [[owner, 'boss'], [second, 'chair']] as const) assert.equal((await u.signIn(name)).status, 200);
});

test('an administrator who loses their role mid-request changes nothing, and the last owner can’t be removed', async () => {
  const u = await make(), { viewerFor } = await import('../src/services/accounts.ts');
  const tx = db.tx;
  (db as any).tx = async (work: any) => { (db as any).tx = tx; await setRole(operator.id, 'member'); return tx(work); }; // demoted after the first check
  try { assert.equal((await operator.post(`${u.admin}/status`, { status: 'archived', reason: 'Grudge' })).status, 403); } finally { (db as any).tx = tx; await setRole(operator.id, 'operator'); }
  assert.equal((await u.get('/api/me')).status, 200);
  assert.ok(await viewerFor(db, operator.cookie.split('=')[1]));
  await db.query(`update users set role = 'member' where id = $1`, [second.id]);
  const [me] = await db.query('select * from users where id = $1', [owner.id]);
  await assert.rejects(db.tx((q) => changeRole(q, { id: null, name: 'Server shell' }, me!, 'member')), /only active owner/);
  await setRole(second.id, 'owner');
});

test('operators can’t touch staff, raise their own limits, or restore what they may not change', async () => {
  for (const [path, body] of [['plan', { plan: 'premium' }], ['status', { status: 'suspended', reason: 'nope' }]] as const) {
    assert.equal((await operator.post(`/api/admin/users/${owner.id}/${path}`, body)).status, 403);
    assert.equal((await operator.post(`/api/admin/users/${operator.id}/${path}`, body)).body.error.code, 'self');
  }
  assert.equal((await operator.call('PUT', `/api/admin/users/${owner.id}/purpose`, { purpose: 'Something else' })).status, 403);
  assert.equal((await operator.call('PUT', `/api/admin/users/${operator.id}/purpose`, { purpose: 'Something else' })).body.error.code, 'self');
});

// --- 5. Spoofing ---

test('outside mail that poses as Tomex, or shows one of our addresses as its name, goes to Spam', () => {
  for (const name of ['Tomex Security', 'TOMEX', '“Tomex” support', 'boss@tomex.com', 'Ｔomex Mail', 'boss＠tomex.com']) assert.ok(posesAsUs(name), name);
  for (const name of ['Zoe', 'Automex Ltd', 'Zoe at Friend']) assert.ok(!posesAsUs(name), name);
  const mail = (name: string, verified: string | null) => spamScore({ from: { name }, subject: 'Hello', text: 'Hi', html: '<p>Hi</p>', attachments: [], auth: { spf: 'pass', dkim: 'pass', dmarc: 'pass', verified } });
  assert.ok(mail('Tomex Security', 'crook.example') >= 5, 'even with a valid signature from its own domain');
  assert.equal(mail('Zoe', 'friend.example'), 0); assert.equal(mail('Tomex Security', 'tomex.com'), 0);
});
