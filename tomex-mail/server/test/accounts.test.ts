import './public.ts';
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
  const base = { firstName: 'A', lastName: 'B', username: 'abraham', password: PASSWORD, acceptTerms: true };
  assert.equal((await u.post('/api/auth/register', base)).status, 409);
  assert.equal((await u.post('/api/auth/register', { ...base, username: 'fresh', password: 'password123' })).body.error.field, 'password');
  assert.equal((await u.post('/api/auth/register', { ...base, username: 'fresh', acceptTerms: false })).body.error.field, 'acceptTerms');
});

test('two people racing for one username: exactly one wins', async () => {
  const body = { firstName: 'A', lastName: 'B', username: 'racer', password: PASSWORD, acceptTerms: true };
  const results = await Promise.all([1, 2, 3].map(() => new t.User().post('/api/auth/register', body)));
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

test('admin: members are refused everywhere, roles are enforced, suspension is immediate', async () => {
  const member = await t.signUp('plain');
  const support = await t.signUp('helperstaff');
  const owner = await t.signUp('boss');
  await t.db.query(`update users set role = 'support' where username = 'helperstaff'`);
  await t.db.query(`update users set role = 'owner' where username = 'boss'`);
  const uid = async (n: string) => (await t.db.query('select id from users where username = $1', [n]))[0]!.id;
  const plain = await uid('plain');

  const routes = t.app.printRoutes({ commonPrefix: false });
  assert.match(routes, /admin/);
  for (const [m, url] of [['GET', 'overview'], ['GET', 'users'], ['GET', `users/${plain}`], ['GET', 'delivery'], ['GET', 'domain'], ['GET', 'reports'], ['GET', 'settings'], ['GET', 'audit'],
    ['POST', `users/${plain}/suspend`], ['POST', `users/${plain}/restore`], ['POST', `users/${plain}/plan`], ['POST', `users/${plain}/role`], ['POST', 'domain/check'], ['POST', `reports/${plain}`], ['PUT', 'settings'], ['PUT', 'plans/free']] as const) {
    assert.equal((await member.call(m, `/api/admin/${url}`, m === 'GET' ? undefined : {})).status, 403, `${m} ${url}`);
    assert.equal((await new t.User().call(m, `/api/admin/${url}`, m === 'GET' ? undefined : {})).status, 401, `${m} ${url}`);
  }
  assert.equal((await support.get('/api/admin/users')).status, 200);
  assert.equal((await support.post(`/api/admin/users/${plain}/role`, { role: 'owner' })).status, 403);
  assert.equal((await support.post(`/api/admin/users/${await uid('boss')}/suspend`, { reason: 'a coup' })).status, 403);
  assert.equal((await owner.post(`/api/admin/users/${await uid('boss')}/role`, { role: 'member', currentPassword: PASSWORD })).status, 409, 'nobody edits themselves');

  assert.equal((await support.post(`/api/admin/users/${plain}/suspend`, { reason: 'Sent spam' })).status, 200);
  assert.equal((await member.get('/api/me')).status, 401);
  assert.equal((await member.post('/api/auth/login', { address: 'plain', password: PASSWORD })).status, 403);
  assert.equal((await support.post(`/api/admin/users/${plain}/restore`)).status, 200);
  assert.ok((await owner.get('/api/admin/audit')).body.entries.some((e: any) => e.detail.includes('Sent spam')));
  const soon = new Date(Date.now() + 3.6e6).toISOString();
  assert.equal((await member.signIn('plain')).status, 200);
  assert.equal((await member.post(`/api/mail/drafts/${await member.draft(['boss@tomex.com'], 'Later')}/send`, { sendAt: soon })).body.error.code, 'plan', 'Premium features stay behind their plan');
  assert.equal((await owner.get('/api/config')).body.plans.length, 2);
  assert.equal((await owner.post('/api/account/premium-interest')).status, 200);
});
