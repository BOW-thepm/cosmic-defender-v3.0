import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { boot, config } from './helpers.ts';
import { cleanHtml, htmlToText } from '../src/lib/html.ts';
import { deliverLocal } from '../src/services/delivery.ts';
import { sweep } from '../src/worker.ts';

const t = await boot();
after(t.close);
const ada = await t.signUp('ada');
const ben = await t.signUp('ben');
const cat = await t.signUp('cat');

test('a message between Tomex accounts is really delivered, with bcc kept private', async () => {
  const id = await ada.draft(['ben@tomex.com'], 'Lunch?', '<p>Noon at the <b>usual</b> place</p>', { bcc: [{ name: '', address: 'cat@tomex.com' }] });
  assert.equal((await ada.post(`/api/mail/drafts/${id}/send`)).status, 200);
  assert.equal((await ben.list()).some((m) => m.subject === 'Lunch?'), false, 'waits for the undo window');
  await t.flush();
  for (const who of [ben, cat]) {
    const got = (await who.list()).find((m) => m.subject === 'Lunch?');
    const { body } = await who.get(`/api/mail/messages/${got.id}`);
    assert.match(body.html, /<b>usual<\/b>/);
    assert.equal(body.from.address, 'ada@tomex.com');
    assert.deepEqual(body.bcc, []);
    assert.ok(!JSON.stringify(body).includes('cat@tomex.com'));
  }
  const sent = (await ada.get(`/api/mail/messages/${id}`)).body;
  assert.equal(sent.folder, 'sent');
  assert.deepEqual(sent.deliveries.map((d: any) => d.status), ['delivered', 'delivered']);
});

test('undo returns the message to drafts; too late is refused', async () => {
  const id = await ada.send(['ben@tomex.com'], 'Oops');
  assert.equal((await ada.post(`/api/mail/messages/${id}/unsend`)).status, 200);
  assert.equal(await t.flush(), 0);
  await ada.post(`/api/mail/drafts/${id}/send`);
  await t.flush();
  assert.equal((await ada.post(`/api/mail/messages/${id}/unsend`)).status, 409);
});

test('outside mail is held and labelled, never claimed as sent', async () => {
  const id = await ada.send(['friend@example.org', 'nobody.home@tomex.com'], 'Hello out there');
  await t.flush();
  const m = (await ada.get(`/api/mail/messages/${id}`)).body;
  assert.equal(m.deliveries.find((d: any) => d.recipient === 'friend@example.org').status, 'held');
  assert.equal(m.deliveries.find((d: any) => d.recipient === 'nobody.home@tomex.com').status, 'bounced');
  assert.ok((await ada.list()).some((x) => x.subject === 'Not delivered: Hello out there'));
  assert.equal((await ada.post(`/api/mail/messages/${id}/retry`)).status, 409);
  assert.equal((await ada.list('folder=sent')).find((x) => x.id === id).undelivered, true);
});

test('nobody can read, change, attach to, label or download another person’s mail', async () => {
  const id = await ada.draft(['ben@tomex.com'], 'Private');
  const form = '--x\r\ncontent-disposition: form-data; name="file"; filename="a.txt"\r\ncontent-type: text/plain\r\n\r\nsecret\r\n--x--\r\n';
  const multipart = { 'content-type': 'multipart/form-data; boundary=x' };
  const file = await ada.call('POST', `/api/mail/drafts/${id}/attachments`, form, multipart);
  assert.equal(file.status, 200);
  assert.equal(file.body.scan, 'not_scanned');
  const label = (await ada.post('/api/mail/labels', { name: 'Mine', color: 'sea' })).body;
  assert.equal((await ben.get(`/api/mail/messages/${id}`)).status, 404);
  assert.equal((await ben.call('PUT', `/api/mail/drafts/${id}`, { to: [], cc: [], bcc: [], subject: 'x', html: '' })).status, 404);
  assert.equal((await ben.post(`/api/mail/drafts/${id}/send`)).status, 404);
  assert.equal((await ben.call('POST', `/api/mail/drafts/${id}/attachments`, form, multipart)).status, 404);
  assert.equal((await ben.get(`/api/mail/attachments/${file.body.id}`)).status, 404);
  assert.equal((await ben.post('/api/mail/drafts', { mode: 'forward', sourceId: id })).status, 404);
  assert.equal((await ben.post(`/api/mail/messages/${id}/report`, { reason: 'spam', shareExcerpt: true })).status, 404);
  assert.deepEqual((await ben.post('/api/mail/act', { ids: [id], action: 'trash' })).body.changed, []);
  assert.deepEqual((await ben.post('/api/mail/act', { ids: [id], action: 'delete' })).body.changed, []);
  const own = (await ben.list())[0]!;
  assert.equal((await ben.post('/api/mail/act', { ids: [own.id], action: 'label', labelId: label.id })).status, 404);
  assert.equal((await ben.list(`label=${label.id}`)).length, 0);
  assert.equal((await ada.get(`/api/mail/attachments/${file.body.id}`)).body, 'secret');
});

test('replies thread, exclude yourself, and carry history; forwards carry files', async () => {
  const id = await ada.draft(['ben@tomex.com', 'cat@tomex.com'], 'Plan');
  await ada.call('POST', `/api/mail/drafts/${id}/attachments`, '--x\r\ncontent-disposition: form-data; name="file"; filename="plan.txt"\r\ncontent-type: text/plain\r\n\r\nstep one\r\n--x--\r\n', { 'content-type': 'multipart/form-data; boundary=x' });
  await ada.post(`/api/mail/drafts/${id}/send`);
  await t.flush();
  const got = (await ben.list()).find((m) => m.subject === 'Plan');
  assert.equal(got.attachmentCount, 1);
  const reply = (await ben.post('/api/mail/drafts', { mode: 'reply_all', sourceId: got.id })).body.id;
  const draft = (await ben.get(`/api/mail/messages/${reply}`)).body;
  assert.deepEqual(draft.to.map((a: any) => a.address), ['ada@tomex.com']);
  assert.deepEqual(draft.cc.map((a: any) => a.address), ['cat@tomex.com']);
  assert.equal(draft.subject, 'Re: Plan');
  await ben.post(`/api/mail/drafts/${reply}/send`);
  await t.flush();
  const back = (await ada.list()).find((m) => m.subject === 'Re: Plan');
  const thread = (await ada.get(`/api/mail/messages/${back.id}`)).body;
  assert.equal(thread.thread.length, 2);
  assert.match(thread.html, /<blockquote/);
  const fwd = (await ben.post('/api/mail/drafts', { mode: 'forward', sourceId: got.id })).body.id;
  const f = (await ben.get(`/api/mail/messages/${fwd}`)).body;
  assert.equal(f.attachments[0].filename, 'plan.txt');
  assert.equal((await ben.get(`/api/mail/attachments/${f.attachments[0].id}`)).body, 'step one');
});

test('shared attachment bytes survive until the last copy is deleted', async () => {
  const mine = (await ada.list('folder=sent')).find((m) => m.subject === 'Plan');
  const theirs = (await cat.list()).find((m) => m.subject === 'Plan');
  const file = (await cat.get(`/api/mail/messages/${theirs.id}`)).body.attachments[0].id;
  await ada.post('/api/mail/act', { ids: [mine.id], action: 'trash' });
  await ada.post('/api/mail/act', { ids: [mine.id], action: 'delete' });
  await sweep(t.ctx);
  assert.equal((await cat.get(`/api/mail/attachments/${file}`)).body, 'step one');
});

test('search: words, prefixes, operators, quoting and hostile input', async () => {
  await ada.send(['ben@tomex.com'], 'Quarterly budget', '<p>The spreadsheet is ready for review</p>');
  await t.flush();
  const find = async (q: string) => (await ben.list(`q=${encodeURIComponent(q)}`)).map((m) => m.subject);
  assert.deepEqual(await find('spreadsh'), ['Quarterly budget']);
  assert.deepEqual(await find('from:ada subject:"quarterly budget"'), ['Quarterly budget']);
  assert.deepEqual(await find('from:cat budget'), []);
  assert.ok((await find('has:attachment')).includes('Plan'));
  assert.deepEqual(await find('budget before:2001-01-01'), []);
  for (const q of [`'); drop table users;--`, '!!! & | ():*', '%', 'from:%', 'before:2024-99-99', "in:'x'", '\\']) {
    assert.equal((await ben.get(`/api/mail/messages?q=${encodeURIComponent(q)}`)).status, 200, q);
  }
  assert.deepEqual(await find('from:%'), [], 'wildcards are literal');
});

test('spam choices teach the next delivery; moves are reversible; rules run', async () => {
  const last = async () => (await ben.list()).find((m) => m.from.address === 'cat@tomex.com');
  await cat.send(['ben@tomex.com'], 'Buy now');
  await t.flush();
  const m = await last();
  await ben.post('/api/mail/act', { ids: [m.id], action: 'spam' });
  await cat.send(['ben@tomex.com'], 'Buy again');
  await t.flush();
  assert.ok((await ben.list('folder=spam')).some((x) => x.subject === 'Buy again'));
  await ben.post('/api/mail/act', { ids: [m.id], action: 'not_spam' });
  const label = (await ben.post('/api/mail/labels', { name: 'Shop', color: 'leaf' })).body;
  await ben.post('/api/mail/rules', { field: 'subject', contains: 'BUY', action: 'label', labelId: label.id });
  await ben.post('/api/mail/rules', { field: 'from', contains: 'cat@', action: 'star' });
  await cat.send(['ben@tomex.com'], 'Buy thrice');
  await t.flush();
  const hit = (await ben.list()).find((x) => x.subject === 'Buy thrice');
  assert.deepEqual([hit.isStarred, hit.labels], [true, [label.id]]);
  await ben.post('/api/mail/act', { ids: [hit.id], action: 'trash' });
  await ben.post('/api/mail/act', { ids: [hit.id], action: 'restore' });
  assert.ok((await ben.list()).some((x) => x.id === hit.id));
});

test('limits: program files, storage and daily sends', async () => {
  const id = await ada.draft(['ben@tomex.com'], 'Files');
  const exe = await ada.call('POST', `/api/mail/drafts/${id}/attachments`, '--x\r\ncontent-disposition: form-data; name="file"; filename="run.exe"\r\n\r\nMZ\r\n--x--\r\n', { 'content-type': 'multipart/form-data; boundary=x' });
  assert.equal(exe.status, 415);
  const later = await ada.draft(['ben@tomex.com'], 'Later');
  assert.equal((await ada.post(`/api/mail/drafts/${later}/send`, { sendAt: new Date(Date.now() + 3.6e6).toISOString() })).status, 200, 'anyone can send later');
  assert.equal((await ada.post(`/api/mail/messages/${later}/unsend`)).status, 200);
  assert.equal((await ada.post(`/api/mail/drafts/${await ada.draft([], 'x')}/send`)).body.error.code, 'no_recipients');
  assert.equal((await ada.post(`/api/mail/drafts/${await ada.draft(['not-an-address'], 'x')}/send`)).body.error.code, 'bad_address');

  const small = await t.signUp('tiny');
  const [row] = await t.db.query(`select storage_used, (select sum(size_bytes)::bigint from messages where user_id = u.id) as actual from users u where username = 'tiny'`);
  assert.equal(Number(row!.storage_used), Number(row!.actual), 'storage is tracked by trigger');
  await t.db.query(`insert into plans (id, name, storage_bytes, daily_send_limit, max_labels, max_rules) values ('nano','Nano',1,10,1,1)`);
  await t.db.query(`update users set plan_id = 'nano' where username = 'tiny'`);
  assert.equal((await small.post('/api/mail/drafts', { mode: 'new' })).status, 413);
  await ada.send(['tiny@tomex.com'], 'Too much');
  await t.flush();
  assert.ok((await ada.list()).some((m) => m.subject === 'Not delivered: Too much'));
});

test('paging walks every message once', async () => {
  const pat = await t.signUp('pat');
  const [u] = await t.db.query(`select id from users where username = 'pat'`);
  await t.db.query(`insert into messages (user_id, thread_id, folder, subject, message_id, date) select $1, gen_random_uuid(), 'inbox', 'n' || g, 'm' || g, now() - (g / 3) * interval '1 minute' from generate_series(1, 95) g`, [u!.id]);
  const seen = new Set<string>();
  let cursor = '';
  do {
    const { body } = await pat.get(`/api/mail/messages?folder=inbox${cursor && `&cursor=${encodeURIComponent(cursor)}`}`);
    for (const m of body.items) { assert.ok(!seen.has(m.id)); seen.add(m.id); }
    cursor = body.nextCursor;
  } while (cursor);
  assert.equal(seen.size, 96);
});

test('html is sanitised', () => {
  const out = cleanHtml(`<p onclick="x()" style="color:red;position:fixed;background-image:url(//e)">Hi</p><script>1</script><a href="javascript:alert(1)">a</a><img src="data:text/html,x"><img src=x onerror=1><iframe src="//e"></iframe><form action="/api"><input></form><svg onload=1><style>*{}</style>`);
  assert.doesNotMatch(out, /script|onclick|onerror|onload|javascript|position|url\(|iframe|form|input|svg|style>/);
  assert.match(out, /color:red/);
  assert.equal(htmlToText('<p>a &amp; b</p><ul><li>one</li></ul>'), 'a & b\n\n• one');
  const deep = '<div>'.repeat(50_000);
  const start = Date.now();
  htmlToText(cleanHtml(deep));
  assert.ok(Date.now() - start < 4000, 'deep nesting stays cheap');
});

test('config has no outside relay in tests', () => assert.equal(config.outbound.smtpUrl, undefined));

/** Mail from outside, as the receiving server would file it. */
const arrive = async (to: { id: string }, from: string, subject: string) => {
  const [box] = await t.db.query('select u.*, p.storage_bytes from users u join plans p on p.id = u.plan_id where u.id = $1', [to.id]);
  const r = await deliverLocal(t.db, box!, { from: { name: '', address: from }, to: [], cc: [], subject, html: '<p>Hi</p>', text: 'Hi', messageId: `<${Math.random()}@x.example>`, files: [] });
  assert.ok(r.ok);
};

test('Social: part of the Inbox, also a view of its own, and people decide what belongs there', async () => {
  const u = await t.signUp('sociable');
  const social = [['a@facebookmail.com', 'Someone tagged you'], ['b@linkedin.com', 'You have a new connection'], ['c@mail.instagram.com', 'New posts'], ['d@redditmail.com', 'Popular today']] as const;
  const primary = [['a@facebookmail.com', 'Your security code is 123456'], ['e@linkedin.com', 'Reset your password'], ['f@notfacebook.com', 'Offer'], ['g@facebook.com.evil.example', 'Hello'], ['h@shop.example', 'Your facebook.com order']] as const;
  for (const [from, subject] of [...social, ...primary]) await arrive(u, from, subject);
  const names = async (q: string) => (await u.list(q)).map((m) => m.subject).filter((s) => !s.startsWith('Welcome')).sort();
  const all = [...social, ...primary].map(([, s]) => s).sort();
  assert.deepEqual(await names('folder=inbox'), all, 'the Inbox shows everything');
  assert.deepEqual(await names('folder=inbox&view=social'), social.map(([, s]) => s).sort());
  assert.deepEqual(await names('folder=inbox&view=primary'), primary.map(([, s]) => s).sort());
  const counts = async () => (await u.get('/api/mail/counts')).body.socialUnread;
  assert.equal(await counts(), 4);

  const find = async (s: string) => (await u.list()).find((m) => m.subject === s)!;
  await u.post('/api/mail/act', { ids: [(await find('Popular today')).id], action: 'primary' });
  await u.post('/api/mail/act', { ids: [(await find('Offer')).id], action: 'social' });
  await arrive(u, 'd@redditmail.com', 'Popular tomorrow'); await arrive(u, 'f@notfacebook.com', 'Another offer');
  assert.deepEqual((await names('folder=inbox&view=social')).filter((s) => /Popular|ffer/.test(s)), ['Another offer', 'Offer'], 'the choice is kept for that sender');
  await arrive(ben, 'f@notfacebook.com', 'For ben');
  assert.ok(!(await ben.list('folder=inbox&view=social')).some((m) => m.subject === 'For ben'), 'and only in that mailbox');
  assert.equal((await ben.post('/api/mail/act', { ids: [(await find('Offer')).id], action: 'primary' })).body.changed.length, 0);

  // Junk is a folder, not a category.
  await u.post('/api/mail/act', { ids: [(await find('New posts')).id], action: 'spam' });
  assert.ok(!(await names('folder=inbox')).includes('New posts')); assert.ok(!(await names('folder=inbox&view=social')).includes('New posts'));
  assert.deepEqual(await names('folder=spam'), ['New posts']);
  assert.deepEqual((await u.list('q=in:junk')).map((m) => m.subject), ['New posts']);
});

test('outside sending limits rise with age and a confirmed recovery email, and leave mail inside Tomex alone', async () => {
  const u = await t.signUp('sender.one');
  const people = (n: number, domain: string) => Array.from({ length: n }, (_, i) => `p${i}@${domain}`);
  const send = async (to: string[]) => u.post(`/api/mail/drafts/${await u.draft(to, 'Hello all')}/send`);
  assert.equal((await send(people(40, 'friend.example'))).status, 200); await t.flush();
  const over = await send(people(11, 'friend.example'));
  assert.equal(over.body.error.code, 'daily_limit'); assert.match(over.body.error.message, /50 people outside Tomex.*rises to 150 tomorrow.*recovery email doubles/);
  assert.equal((await send(people(11, 'tomex.com'))).status, 200); await t.flush();
  await t.confirmed(u, 'x@friend.example');
  assert.equal((await send(people(11, 'friend.example'))).status, 200); await t.flush();
  assert.equal((await send(people(50, 'friend.example'))).status, 429);
  await t.db.query(`update users set created_at = now() - interval '2 days' where id = $1`, [u.id]);
  assert.equal((await send(people(50, 'friend.example'))).status, 200);
});

test('a message that reads as spam is kept as a draft instead of being sent outside', async () => {
  const body = '<p>Your account has been suspended. Verify your account now. Act now, claim your prize.</p><p><a href="https://a.example/x">www.yourbank.example.com</a></p>';
  const id = await ada.draft(['zoe@friend.example'], 'URGENT!!! YOU HAVE WON', body);
  assert.equal((await ada.post(`/api/mail/drafts/${id}/send`)).body.error.code, 'looks_like_spam');
  assert.equal((await ada.get(`/api/mail/messages/${id}`)).body.folder, 'drafts');
});
