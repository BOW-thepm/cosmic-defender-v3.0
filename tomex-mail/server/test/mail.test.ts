import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { boot, config } from './helpers.ts';
import { cleanHtml, htmlToText } from '../src/lib/html.ts';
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

test('limits: program files, plan features, storage and daily sends', async () => {
  const id = await ada.draft(['ben@tomex.com'], 'Files');
  const exe = await ada.call('POST', `/api/mail/drafts/${id}/attachments`, '--x\r\ncontent-disposition: form-data; name="file"; filename="run.exe"\r\n\r\nMZ\r\n--x--\r\n', { 'content-type': 'multipart/form-data; boundary=x' });
  assert.equal(exe.status, 415);
  const later = await ada.draft(['ben@tomex.com'], 'Later');
  assert.equal((await ada.post(`/api/mail/drafts/${later}/send`, { sendAt: new Date(Date.now() + 3.6e6).toISOString() })).status, 200, 'every company mailbox can send later');
  assert.equal((await ada.post(`/api/mail/messages/${later}/unsend`)).status, 200);
  assert.equal((await ada.post(`/api/mail/drafts/${await ada.draft([], 'x')}/send`)).body.error.code, 'no_recipients');
  assert.equal((await ada.post(`/api/mail/drafts/${await ada.draft(['not-an-address'], 'x')}/send`)).body.error.code, 'bad_address');
  await t.db.query(`update settings set value = '1' where key = 'new_account_daily_limit'`);
  assert.equal((await ada.post(`/api/mail/drafts/${id}/send`)).status, 429);
  await t.db.query(`update settings set value = '50' where key = 'new_account_daily_limit'`);

  const small = await t.signUp('tiny');
  const [row] = await t.db.query(`select storage_used, (select sum(size_bytes)::bigint from messages where user_id = u.id) as actual from users u where username = 'tiny'`);
  assert.equal(Number(row!.storage_used), Number(row!.actual), 'storage is tracked by trigger');
  await t.db.query(`insert into plans values ('nano','Nano',1,10,1,1,false,false,false)`);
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
