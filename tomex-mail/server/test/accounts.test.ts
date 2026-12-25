import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { boot, PASSWORD } from './helpers.ts';
import { totpAt, totpStep } from '../src/lib/crypto.ts';
import { purgeClosed } from '../src/services/accounts.ts';

const t = await boot();
after(t.close);

test('usernames: format, reserved, taken and lookalike addresses', async () => {
  await t.signUp('abraham');
  const u = new t.User();
  const check = async (name: string) => (await u.get(`/api/auth/username?u=${encodeURIComponent(name)}`)).body;
  assert.equal((await check('ruth')).available, true);
  for (const name of ['support', 'admin', 'security', 'sup.port', 'tomex.team', 'postmaster', 'admin1']) assert.equal((await check(name)).reason, 'reserved', name);
  for (const name of ['ab', '1abc', 'a..b', 'a b c', '.abc', 'abc-', 'аbraham' /* Cyrillic а */]) assert.equal((await check(name)).reason, 'invalid', name);
  const taken = await check('Abra.ham');
  assert.equal(taken.reason, 'taken');
  assert.ok(taken.suggestions.length);
});

test('registration rejects duplicates, weak passwords and missing consent', async () => {
  const u = new t.User();
  const base = { firstName: 'A', username: 'abraham' }, register = async (o: object) => u.register('', { ...base, ...o });
  assert.equal((await register({})).status, 409);
  assert.equal((await register({ username: 'fresh', password: 'password123' })).body.error.field, 'password');
  assert.equal((await register({ username: 'fresh', acceptTerms: false })).body.error.field, 'acceptTerms');
});

test('two people racing for one username: exactly one wins', async () => {
  const results = await Promise.all([1, 2, 3].map(() => new t.User().register('racer')));
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 409, 409]);
});

test('sign in, sign out, and identical errors for unknown accounts', async () => {
  const u = new t.User();
  const wrong = await u.post('/api/auth/login', { address: 'abraham@tomex.com', password: 'nope-nope-nope' });
  const unknown = await u.post('/api/auth/login', { address: 'ghost', password: 'nope-nope-nope' });
  assert.equal(wrong.status, 401);
  assert.deepEqual(wrong.body, unknown.body);
  assert.equal((await u.post('/api/auth/login', { address: 'Abraham@Tomex.com', password: PASSWORD })).status, 200);
  assert.equal((await u.get('/api/me')).body.address, 'abraham@tomex.com');
  const stale = u.cookie;
  await u.post('/api/auth/logout');
  assert.equal(u.cookie, '');
  u.cookie = stale;
  assert.equal((await u.get('/api/me')).status, 401, 'the old cookie must die on the server too');
});

test('repeated wrong passwords are throttled', async () => {
  await t.signUp('target');
  const u = new t.User();
  let last = 0;
  for (let i = 0; i < 11; i++) last = (await u.post('/api/auth/login', { address: 'target', password: 'wrong-wrong-wrong' })).status;
  assert.equal(last, 429);
  await t.db.query('delete from rate_limits');
});

test('requests without the Tomex header are refused', async () => {
  const res = await t.app.inject({ method: 'POST', url: '/api/auth/logout' });
  assert.equal(res.statusCode, 403);
});

test('recovery key resets the password once, then is replaced', async () => {
  const u = await t.signUp('keyholder');
  const other = new t.User();
  const reset = await other.post('/api/auth/recover/key', { address: 'keyholder', recoveryKey: u.recoveryKey.toLowerCase(), password: 'silver-window-tree' });
  assert.equal(reset.status, 200);
  assert.ok(reset.body.recoveryKey && reset.body.recoveryKey !== u.recoveryKey);
  assert.equal((await u.get('/api/me')).status, 401, 'existing sessions end');
  assert.equal((await other.post('/api/auth/recover/key', { address: 'keyholder', recoveryKey: u.recoveryKey, password: 'another-good-phrase' })).status, 400);
  assert.equal((await other.post('/api/auth/login', { address: 'keyholder', password: 'silver-window-tree' })).status, 200);
});

test('recovery by email: verified addresses only, single use, never reveals accounts', async () => {
  const helper = await t.signUp('helper');
  const u = await t.signUp('forgetful', { recoveryEmail: 'helper@tomex.com' });
  const anon = new t.User();
  const link = async (path: string) => {
    for (const m of await helper.list()) {
      const { body } = await helper.get(`/api/mail/messages/${m.id}`);
      const hit = body.html.match(new RegExp(`/${path}#token=([\\w-]+)`));
      if (hit) return hit[1] as string;
    }
  };
  assert.equal((await anon.post('/api/auth/recover/request', { address: 'forgetful' })).status, 200);
  assert.equal(await link('recover'), undefined, 'nothing goes to an unverified address');
  assert.equal((await anon.post('/api/auth/verify-recovery', { token: await link('verify') })).status, 200);
  assert.equal((await u.get('/api/me')).body.recoveryEmailVerified, true);
  assert.deepEqual((await anon.post('/api/auth/recover/request', { address: 'forgetful' })).body, (await anon.post('/api/auth/recover/request', { address: 'nobody' })).body);
  const token = await link('recover');
  assert.equal((await anon.post('/api/auth/recover/token', { token, password: 'orange-bicycle-lamp' })).status, 200);
  assert.equal((await anon.post('/api/auth/recover/token', { token, password: 'orange-bicycle-lamp2' })).status, 400);
});

test('two-step sign-in: setup, replay protection and backup codes', async () => {
  const u = await t.signUp('careful');
  const begin = await u.post('/api/account/two-step/begin', { currentPassword: PASSWORD });
  const { secret } = begin.body;
  assert.equal((await u.post('/api/account/two-step/enable', { code: '000000' })).status, 400);
  const on = await u.post('/api/account/two-step/enable', { code: totpAt(secret, totpStep()) });
  assert.equal(on.body.backupCodes.length, 10);
  const { rows } = { rows: await t.db.query(`select totp_secret_enc from users where username = 'careful'`) };
  assert.ok(!rows[0]!.totp_secret_enc.includes(secret), 'secret is encrypted at rest');

  const v = new t.User();
  const first = await v.post('/api/auth/login', { address: 'careful', password: PASSWORD });
  assert.equal(first.body.step, 'code');
  assert.equal((await v.get('/api/me')).status, 401, 'a password alone opens nothing');
  assert.equal((await v.post('/api/auth/login/code', { ticket: first.body.ticket, code: totpAt(secret, totpStep()) })).status, 401, 'the setup code was already used');
  assert.equal((await v.post('/api/auth/login/code', { ticket: first.body.ticket, code: totpAt(secret, totpStep() + 1) })).status, 200);
  const again = await v.post('/api/auth/login', { address: 'careful', password: PASSWORD });
  assert.equal((await v.post('/api/auth/login/code', { ticket: again.body.ticket, code: on.body.backupCodes[0] })).status, 200);
  const third = await v.post('/api/auth/login', { address: 'careful', password: PASSWORD });
  assert.equal((await v.post('/api/auth/login/code', { ticket: third.body.ticket, code: on.body.backupCodes[0] })).status, 401);
});

test('changing a password keeps this device and signs out the rest', async () => {
  const a = await t.signUp('mover');
  const b = new t.User();
  await b.post('/api/auth/login', { address: 'mover', password: PASSWORD });
  assert.equal((await a.post('/api/account/password', { currentPassword: 'wrong', password: 'winter-garden-stone' })).status, 403);
  assert.equal((await a.post('/api/account/password', { currentPassword: PASSWORD, password: 'winter-garden-stone' })).status, 200);
  assert.equal((await a.get('/api/me')).status, 200);
  assert.equal((await b.get('/api/me')).status, 401);
});

test('closing an account can be reversed, then erases and retires the address', async () => {
  const u = await t.signUp('leaver');
  assert.equal((await u.post('/api/account/close', { currentPassword: PASSWORD })).status, 200);
  const back = await u.post('/api/auth/login', { address: 'leaver', password: PASSWORD });
  assert.equal(back.body.reopened, true);
  await u.post('/api/account/close', { currentPassword: PASSWORD });
  await t.db.query(`update users set close_after = now() - interval '1 day' where username = 'leaver'`);
  await purgeClosed(t.ctx);
  assert.equal((await t.db.query(`select 1 from users where username = 'leaver'`)).length, 0);
  assert.equal((await u.get('/api/auth/username?u=leaver')).body.reason, 'taken');
});

test('many accounts, one browser: each has its own session, and a page can only be the account it was opened for', async () => {
  const browser = new t.User();
  const keys: Record<string, string> = {};
  for (const name of ['first.me', 'second.me', 'third.me']) {
    const res = await browser.register(name, { password: `${name.slice(0, 5)}-kettle-river-own`, recoveryEmail: `${name}@friend.example` });
    assert.equal(res.status, 200); keys[name] = res.body.key;
  }
  const as = async (key: string, url = '/api/me') => { browser.key = key; return browser.get(url); };
  for (const [name, key] of Object.entries(keys)) {
    const { body } = await as(key);
    assert.deepEqual([body.address, body.recoveryEmail], [`${name}@tomex.com`, `${name}@friend.example`], 'the newest sign-in changes nothing for the others');
  }
  assert.deepEqual((await browser.get('/api/auth/accounts')).body.map((a: any) => a.address).sort(), ['first.me@tomex.com', 'second.me@tomex.com', 'third.me@tomex.com']);
  assert.equal((await new t.User().post('/api/auth/login', { address: 'second.me', password: 'first-kettle-river-own' })).status, 401, 'passwords are not shared');

  // Settings, drafts and messages stay apart, and ids from one are unknown to another.
  browser.key = keys['first.me']!;
  await browser.call('PATCH', '/api/account/prefs', { theme: 'dark' });
  const id = await browser.draft(['someone@tomex.com'], 'Only in first');
  assert.equal((await as(keys['second.me']!, `/api/mail/messages/${id}`)).status, 404);
  assert.deepEqual((await as(keys['second.me']!, '/api/mail/messages?folder=drafts')).body.items, []);
  browser.key = keys['second.me']!;
  assert.equal((await browser.post(`/api/mail/drafts/${id}/send`)).status, 404);
  assert.notDeepEqual((await as(keys['first.me']!)).body.prefs, (await as(keys['second.me']!)).body.prefs);

  // No name, an unknown name, or another account's cookie under this name: nobody is signed in.
  for (const key of ['', 'ffffffffffff', 'constructor']) assert.equal((await as(key)).status, 401, key);
  const crossed = new t.User();
  crossed.jar.set(`tomex-${keys['first.me']}`, browser.jar.get(`tomex-${keys['second.me']}`)!);
  crossed.key = keys['first.me']!;
  assert.equal((await crossed.get('/api/me')).status, 401, 'a session only opens its own account');

  // Out of one, then out of all.
  const saved = new Map(browser.jar);
  browser.key = keys['second.me']!; await browser.post('/api/auth/logout');
  assert.equal((await as(keys['second.me']!)).status, 401);
  assert.equal((await as(keys['first.me']!)).status, 200); assert.equal((await as(keys['third.me']!)).status, 200);
  const before = browser.jar.get(`tomex-${keys['first.me']}`);
  await browser.post('/api/auth/login', { address: 'first.me', password: 'first-kettle-river-own' });
  assert.notEqual(browser.jar.get(`tomex-${keys['first.me']}`), before);
  assert.equal((await browser.get('/api/account/sessions')).body.length, 1, 'signing in again replaces the old session here');
  await browser.post('/api/auth/logout-all');
  assert.equal(browser.cookie, '');
  browser.jar = saved;
  for (const key of Object.values(keys)) assert.equal((await as(key)).status, 401);
});

test('a browser holds up to ten accounts, and making more is only a matter of signing out of one', async () => {
  const browser = new t.User();
  for (let i = 0; i < 10; i++) assert.equal((await browser.register(`many${i}box`)).status, 200);
  const more = await browser.register('many10box');
  assert.equal(more.body.error.code, 'too_many_accounts');
  assert.equal((await t.db.query(`select 1 from users where username = 'many10box'`)).length, 0, 'nothing is half made');
  await browser.post('/api/auth/logout');
  assert.equal((await browser.register('many10box')).status, 200);
});

test('the sign-up check: real answers only, once each, and it gets harder with use', async () => {
  await t.db.query('delete from rate_limits');
  const u = new t.User(), work = await u.work();
  const code = async (w: object) => (await u.register('worker.one', { work: w })).body.error?.code;
  assert.ok(await code({ ...work, answer: work.answer + 1e9 })); assert.ok(await code({ ...work, bits: 0 })); assert.ok(await code({ ...work, expires: work.expires + 1000 }));
  assert.equal((await u.register('worker.one', { work: undefined })).status, 400);
  assert.equal((await u.register('worker.one', { work })).status, 200);
  assert.equal((await new t.User().register('worker.two', { work })).status >= 400, true, 'an answer can’t be used twice');
  const first = work.bits;
  for (let i = 0; i < 8; i++) assert.equal((await new t.User().register(`busy${i}line`)).status, 200, 'a busy household is never blocked');
  assert.ok((await u.get('/api/auth/challenge')).body.bits > first);
  let status = 0; for (let i = 0; i < 25 && status !== 429; i++) { status = (await new t.User().register(`flood${i}line`)).status; }
  assert.equal(status, 429);
  await t.db.query('delete from rate_limits');
});

test('two-step codes: turning it off or replacing backup codes takes the password and a code', async () => {
  const u = await t.signUp('codes.user'), codes = await u.twoStep();
  assert.equal((await u.get('/api/me')).body.backupCodesLeft, 10);
  const post = (path: string, body: object) => u.post(`/api/account/two-step/${path}`, { currentPassword: PASSWORD, ...body });
  for (const path of ['disable', 'codes']) {
    assert.equal((await post(path, {})).status, 400);
    assert.equal((await post(path, { code: '000000' })).status, 401);
    assert.equal((await post(path, { code: codes[0], currentPassword: 'wrong' })).status, 403);
  }
  const fresh = await post('codes', { code: await u.code() });
  assert.equal(fresh.body.backupCodes.length, 10);
  assert.equal((await post('disable', { code: codes[1] })).status, 401, 'old backup codes ended');
  assert.equal((await post('disable', { code: fresh.body.backupCodes[0] })).status, 200);
  assert.equal((await u.get('/api/me')).body.twoStep, false);
  assert.ok((await u.list()).some((m) => m.subject === 'Your backup codes were replaced'));
});

/** The links Tomex mails to the recovery inbox, which here is another Tomex mailbox. */
const linkIn = async (inbox: any, page: string) => {
  for (const m of await inbox.list()) { const hit = (await inbox.get(`/api/mail/messages/${m.id}`)).body.html.match(new RegExp(`/${page}#token=([\\w-]+)`)); if (hit) return hit[1] as string; }
};

test('lost phone: password, recovery key and recovery inbox together, then three days in which anyone can object', async () => {
  const inbox = await t.signUp('rescue.box'), u = await t.signUp('lost.phone');
  await u.twoStep();
  const anon = new t.User(), ticket = async () => (await anon.post('/api/auth/login', { address: 'lost.phone', password: PASSWORD })).body.ticket;
  const ask = async (recoveryKey = u.recoveryKey, tk?: string) => anon.post('/api/auth/two-step/lost', { ticket: tk ?? await ticket(), recoveryKey });
  assert.equal((await ask(u.recoveryKey, 'made-up')).status, 401, 'the password comes first');
  assert.equal((await ask('WRONG-KEY')).status, 400);
  assert.equal((await ask()).body.error.code, 'no_recovery_email');
  await t.db.query(`update users set recovery_email = 'rescue.box@tomex.com' where id = $1`, [u.id]);
  assert.equal((await ask()).body.error.code, 'no_recovery_email', 'an unconfirmed address is no proof');
  await t.confirmed(u, 'rescue.box@tomex.com');
  assert.equal((await ask()).status, 200);
  const start = await linkIn(inbox, 'two-step-off');
  assert.equal((await anon.post('/api/auth/login', { address: 'lost.phone', password: PASSWORD })).body.twoStepOffAt, null, 'asking alone starts nothing');
  assert.equal((await anon.post('/api/auth/two-step/start', { token: start })).status, 200);
  assert.equal((await anon.post('/api/auth/two-step/start', { token: start })).status, 400, 'once');

  const first = (await anon.post('/api/auth/login', { address: 'lost.phone', password: PASSWORD })).body;
  assert.equal(first.step, 'code');
  assert.ok(Math.abs(new Date(first.twoStepOffAt).getTime() - Date.now() - 3 * 86_400_000) < 60_000);
  assert.ok((await u.list()).some((m) => m.subject === 'Two-step sign-in will be turned off in 3 days'), 'the account itself is warned');
  assert.ok((await u.get('/api/me')).body.twoStepOffAt);

  // Objecting from the inbox, from inside, or by simply signing in with a code.
  assert.equal((await anon.post('/api/auth/two-step/cancel', { token: await linkIn(inbox, 'two-step-keep') })).status, 200);
  const pending = async () => (await t.db.query('select 1 from recovery_requests where user_id = $1', [u.id])).length;
  assert.equal(await pending(), 0);
  const begin = async () => { await t.db.query('delete from rate_limits'); await t.db.query('delete from messages where user_id = $1', [inbox.id]); await ask(); await anon.post('/api/auth/two-step/start', { token: await linkIn(inbox, 'two-step-off') }); assert.equal(await pending(), 1); };
  await begin(); await u.post('/api/account/two-step/keep'); assert.equal(await pending(), 0);
  await begin(); assert.equal((await new t.User().post('/api/auth/login/code', { ticket: await ticket(), code: await u.code() })).status, 200); assert.equal(await pending(), 0);
  await begin(); await u.post('/api/account/password', { currentPassword: PASSWORD, password: 'winter-garden-stone' }); assert.equal(await pending(), 0);
  await u.post('/api/account/password', { currentPassword: 'winter-garden-stone', password: PASSWORD });

  // Nobody objected.
  await begin();
  await t.db.query(`update recovery_requests set ready_at = now() - interval '1 minute' where user_id = $1`, [u.id]);
  assert.equal((await anon.post('/api/auth/login', { address: 'lost.phone', password: 'wrong-wrong-wrong' })).status, 401);
  assert.equal((await anon.post('/api/auth/login', { address: 'lost.phone', password: PASSWORD })).body.step, 'done');
  assert.equal((await anon.get('/api/me')).body.twoStep, false);
  // A request nobody used runs out.
  await anon.twoStep(); await t.db.query(`insert into recovery_requests (user_id, ready_at, expires_at) values ($1, now() - interval '8 days', now() - interval '1 minute')`, [u.id]);
  assert.equal((await new t.User().post('/api/auth/login', { address: 'lost.phone', password: PASSWORD })).body.step, 'code');
});

test('without a recovery email an account works fully, and only its own recovery key gets back in', async () => {
  const u = await t.signUp('solo.user');
  assert.deepEqual([(await u.get('/api/me')).body.recoveryEmail, (await u.get('/api/me')).body.recoveryEmailVerified], [null, false]);
  assert.equal((await new t.User().post('/api/auth/recover/request', { address: 'solo.user' })).status, 200, 'the answer is the same as for anyone');
  assert.equal((await t.db.query('select 1 from deliveries where user_id = $1', [u.id])).length, 0);
  assert.equal((await new t.User().post('/api/auth/recover/key', { address: 'solo.user', recoveryKey: u.recoveryKey, password: 'a-new-long-phrase' })).status, 200);
});

test('there is no administration: no route, no role, and nothing in the app that names one', async () => {
  assert.doesNotMatch(t.app.printRoutes({ commonPrefix: false }), /api\/admin|\/setup|owner|staff/);
  const u = await t.signUp('ordinary');
  assert.equal((await u.get('/api/admin/users')).status, 404);
  assert.doesNotMatch(JSON.stringify((await u.get('/api/me')).body), /role|permission/);
  assert.equal((await t.db.query(`select 1 from information_schema.columns where table_name = 'users' and column_name = 'role'`)).length, 0);
});
