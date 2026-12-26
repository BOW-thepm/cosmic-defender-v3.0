/**
 * Browser checks for a personal Tomex: accounts whose addresses are real mailboxes, made while signing up. The provider is Dovecot,
 * a small SMTP server and a stand-in for the provider's own interface, all on this same machine (server/test/provider.ts), so nothing here proves how Migadu itself behaves.
 * Two halves with a server and a provider each run at the same time: everyday mail, and things going wrong.
 * Usage: npm run build && node e2e/personal.mjs        Needs Dovecot, and root to start it. Without them it says so and skips.
 */
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { available, letter, startProvider } from '../server/test/provider.ts';

if (!available()) { console.log('personal: skipped. It needs Dovecot, and to run as root.'); process.exit(0); }
const part = process.argv[2];
if (!part) process.exit(Math.max(...await Promise.all(['mail', 'trouble'].map((p) => new Promise((ok) => spawn('node', [import.meta.filename, p], { stdio: 'inherit' }).on('exit', ok))))));
const { chromium } = createRequire(import.meta.url)('playwright');
const root = resolve(import.meta.dirname, '..'), shots = join(root, 'e2e/shots'), PORT = part === 'mail' ? 4104 : 4105, base = `http://localhost:${PORT}`;
mkdirSync(shots, { recursive: true });
const ME = 'ruth@home.example', SHOP = 'shop@home.example', PASSWORD = 'harbour-lantern-42';
const provider = await startProvider('home.example'); provider.state.pause = 1200;
const env = { ...process.env, DATA_DIR: mkdtempSync(join(tmpdir(), 'tomex-personal-')), PORT: String(PORT), APP_ORIGIN: base, TOMEX_MODE: 'personal', MAIL_DOMAIN: 'home.example', MAIL_API_URL: provider.apiUrl, MAIL_API_USER: provider.apiUser, MAIL_API_TOKEN: provider.apiKey, SIGNUP_WORK: '10', AUTH_RESULTS_SERVER: 'mail.test',
  IMAP_HOST: '127.0.0.1', IMAP_PORT: String(provider.imapPort), IMAP_TLS: 'off', SMTP_HOST: '127.0.0.1', SMTP_PORT: String(provider.smtpPort), SMTP_TLS: 'off' };
for (const k of ['DATABASE_URL', 'OUTBOUND_SMTP_URL', 'CLAMD_HOST']) delete env[k];
// Settings for another run of the same checks, such as a real PostgreSQL with PROCESSES=api, where nothing runs between requests.
Object.assign(env, JSON.parse(process.env.PERSONAL_ENV ?? '{}'));
// Without a database of its own this is what "npm run personal" does. With one, invitations come from the operator's tool, as they will online.
const operator = process.env.PERSONAL_OPS_URL;
const server = spawn('node', operator ? ['server/src/main.ts'] : ['scripts/personal.mjs'], { cwd: root, env, stdio: ['ignore', 'pipe', 'inherit'] });
let printed = ''; server.stdout.on('data', (d) => { printed += d; });
for (let i = 0; i < 50; i++) { if (await fetch(`${base}/api/health`).then((r) => r.ok, () => false)) break; await new Promise((r) => setTimeout(r, 200)); }

if (operator) printed = execFileSync('node', ['server/src/ops.ts', 'invite', '--by', 'Test', '--reason', 'First account'], { cwd: root, env: { ...env, DATABASE_URL: operator }, encoding: 'utf8' });
for (let i = 0; i < 25 && !printed.includes('#invite='); i++) await new Promise((r) => setTimeout(r, 200));
const INVITE = printed.match(/register#invite=([\w-]+)/)[1];

const browser = await chromium.launch(), problems = [];
const seen = (loc, timeout = 8000) => loc.first().waitFor({ state: 'visible', timeout });
const gone = (loc) => loc.first().waitFor({ state: 'hidden', timeout: 8000 });
/** Each step starts where the last one ended, so the first failure ends the run. */
let tab, failed = false;
const check = async (name, fn) => { if (failed) return console.log(`-     ${part}: ${name} (not reached)`); try { await fn(); console.log(`ok    ${part}: ${name}`); } catch (e) { failed = true; await tab?.screenshot({ path: join(shots, `personal-failure-${part}.png`) }).catch(() => {}); const m = e.message.split('\n').slice(0, 8); problems.push(`${name}: ${m.join(' | ')}`); console.log(`FAIL  ${part}: ${name}\n      ${m.join('\n      ')}`); } };
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

try {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
  ctx.setDefaultTimeout(8000);
  const page = tab = await ctx.newPage();
  page.on('pageerror', (e) => problems.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/status of [45]\d\d|Content Security Policy/.test(m.text())) problems.push(m.text()); });
  /** Every screen is looked at wide, narrow and dark: no sideways scrolling, no unnamed controls. */
  const look = async (name) => {
    for (const [size, width, height, colorScheme] of [['desktop', 1440, 900, 'light'], ['phone', 390, 844, 'light'], ['desktop-dark', 1440, 900, 'dark']]) {
      await page.setViewportSize({ width, height }); await page.emulateMedia({ colorScheme }); await page.waitForTimeout(120);
      if (await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth)) problems.push(`${name} scrolls sideways at ${size}`);
      const unnamed = await page.evaluate(() => [...document.querySelectorAll('button, a, input:not([type=hidden]):not([hidden])')].filter((e) => e.checkVisibility({ visibilityProperty: true }) && !(e.innerText?.trim() || e.getAttribute('aria-label') || e.labels?.length)).map((e) => e.outerHTML.slice(0, 120)));
      if (unnamed.length) problems.push(`${name} has unnamed controls: ${unnamed[0]}`);
      await page.screenshot({ path: join(shots, `personal-${name}-${size}.png`) });
    }
    await page.setViewportSize({ width: 1440, height: 900 }); await page.emulateMedia({ colorScheme: 'light' });
  };
  /** What a page got from Tomex never names the provider. */
  page.on('response', async (r) => { if (r.url().includes('/api/') && !r.url().includes('/files')) { const t = await r.text().catch(() => ''); if (/migadu/i.test(t)) problems.push(`${r.url()} names the provider`); } });
  const inbox = page.locator('.mail-row .subject');
  const keyNow = () => page.url().match(/\/u\/([0-9a-f]{12})/)[1];
  const go = (path) => page.goto(`${base}/u/${keyNow()}${path}`);
  const refresh = () => page.getByRole('button', { name: 'Refresh' }).click();
  const menu = () => page.locator('.who-am-i').click();
  const switchTo = async (address) => { await menu(); await page.locator('.menu .account-link', { hasText: address }).click(); await seen(page.locator('.who-am-i', { hasText: address })); };
  const newMailbox = async (name) => { const d = page.getByRole('dialog', { name: 'Add mailbox' }); await d.getByLabel('New email address').fill(name); await seen(d.getByText(`${name}@home.example is available.`)); await d.getByRole('button', { name: 'Create mailbox' }).click(); };
  const labels = () => page.locator('main input').evaluateAll((x) => x.map((i) => i.labels[0].innerText));
  const keys = {}; let recoveryKey = '';

  await check('the site opens on sign-in: two boxes, one button, two links', async () => {
    await page.goto(base); await seen(page.getByRole('heading', { name: 'Sign in' }));
    assert.deepEqual(await labels(), ['Email address', 'Password']); assert.deepEqual(await page.locator('main a').allInnerTexts(), ['Forgot password?', 'Create account']); await look('sign-in');
    await page.getByRole('link', { name: 'Create account' }).click(); await seen(page.getByRole('heading', { name: 'You need an invitation' })); await look('invitation');
    await page.goto('about:blank'); await page.goto(`${base}/register#invite=made-up`); await seen(page.getByRole('heading', { name: 'This invitation no longer works' })); assert.equal(await page.locator('main input').count(), 0); await look('invitation-bad');
  });
  await check('sign up: an address and a password, and a real mailbox is behind it before it says so', async () => {
    await page.goto('about:blank'); await page.goto(`${base}/register#invite=${INVITE}`); await seen(page.getByRole('heading', { name: 'Create your account' })); assert.ok(!page.url().includes(INVITE), 'the invitation leaves the address bar');
    assert.deepEqual(await labels(), ['New email address', 'Password', 'Confirm password']); await look('sign-up');
    const address = page.getByLabel('New email address'), create = page.getByRole('button', { name: 'Create account' });
    await address.fill('ruth.ade'); await seen(page.getByText('Use only letters and numbers.')); await address.fill('ruth'); await seen(page.getByText('ruth@home.example is available.'));
    await page.getByLabel('Password', { exact: true }).fill(PASSWORD); await page.getByLabel('Confirm password').fill('something else'); await create.click(); await seen(page.getByText('These passwords don’t match.')); await look('sign-up-problem');
    await page.getByLabel('Confirm password').fill(PASSWORD); await seen(page.getByText('Passwords match.')); await look('sign-up-filled');
    // The provider doesn't answer. Nobody is told it worked, and trying again finishes it.
    provider.state.api = 'down'; provider.state.apiOnly = 'create'; await create.click(); await seen(page.getByText('ruth@home.example isn’t ready yet')); await look('sign-up-unfinished');
    await create.click(); await seen(page.getByRole('heading', { name: 'ruth@home.example is ready' }), 40_000); assert.ok(provider.passwords.has(ME)); recoveryKey = await page.getByLabel('Recovery key', { exact: true }).innerText(); await look('sign-up-done');
    provider.deliver(ME, letter({ from: 'Zoe <zoe@friend.example>', to: ME, subject: 'Your first letter', text: 'An older letter' }));
    await page.getByRole('checkbox').check(); await page.getByRole('button', { name: 'Open my inbox' }).click(); await page.waitForURL('**/mail/inbox'); keys[ME] = keyNow();
    for (let i = 0; i < 8 && !await inbox.count(); i++) { await refresh(); await page.waitForTimeout(1000); } await seen(inbox.filter({ hasText: 'Your first letter' }));
  });
  await check('the used invitation opens nothing, and the app never mentions invitations', async () => {
    const other = await (await browser.newContext()).newPage(); await other.goto(`${base}/register#invite=${INVITE}`); await seen(other.getByRole('heading', { name: 'This invitation no longer works' })); await other.context().close();
    await menu(); assert.equal(await page.getByText(/invit/i).count(), 0); await page.keyboard.press('Escape');
  });
  await check('add another address from the account menu', async () => {
    await menu(); await page.getByRole('link', { name: 'Add mailbox' }).click(); const d = page.getByRole('dialog', { name: 'Add mailbox' }); await seen(d); await look('add-mailbox');
    await d.getByLabel('New email address').fill('ruth'); await seen(d.getByText('ruth@home.example is taken.'));
    if (part === 'mail') provider.state.delay = 34_000; // longer than one request waits, so the page has to ask again by itself
    await newMailbox('shop'); if (part === 'mail') { await seen(page.getByText('The mail server can take about 3 minutes'), 45_000); await look('add-mailbox-slow'); }
    await page.waitForURL(new RegExp(`/u/(?!${keys[ME]}).*/mail/inbox`), { timeout: 60_000 }); provider.state.delay = 0; keys[SHOP] = keyNow();
    await seen(page.getByText('Your inbox is clear')); assert.equal(await inbox.count(), 0);
  });
  if (part === 'mail') {
  await check('switch between them without a password', async () => {
    await switchTo(ME); assert.equal(keyNow(), keys[ME]); await menu(); await look('switcher'); await page.keyboard.press('Escape');
    await switchTo(SHOP); assert.equal(keyNow(), keys[SHOP]); await switchTo(ME);
    assert.equal(await page.locator('input[type=password]').count(), 0);
  });
  await check('write from one, and it reaches the other through the provider', async () => {
    await page.getByRole('button', { name: 'Compose a message' }).first().click();
    await page.getByRole('combobox', { name: 'To' }).fill('shop'); await page.keyboard.press('Enter'); await seen(page.locator('.chip[title="shop@home.example"]'));
    await page.getByLabel('Subject').fill('Do you have blue ones?'); await page.locator('.write-body [contenteditable]').fill('Asking for a friend.');
    assert.equal(await page.getByRole('button', { name: 'Send later' }).count(), 0);
    await page.getByRole('button', { name: 'Send', exact: true }).click(); await seen(page.getByText('Sending in 10 seconds'));
    await page.locator('.side').getByRole('link', { name: 'Sent' }).click(); await seen(inbox.filter({ hasText: 'Do you have blue ones?' }), 20_000);
    assert.equal(provider.state.accepted.length, 1);
    await inbox.filter({ hasText: 'Do you have blue ones?' }).click(); await page.getByText('Delivery status').click(); await seen(page.getByText('Accepted by their provider'));
    await switchTo(SHOP); await refresh(); await seen(inbox.filter({ hasText: 'Do you have blue ones?' }));
    await inbox.filter({ hasText: 'Do you have blue ones?' }).click(); await seen(page.getByText('Confirmed as sent by home.example')); await look('received');
  });
  await check('answer it, and the answer comes back', async () => {
    await page.getByRole('button', { name: 'Reply', exact: true }).click(); await seen(page.locator('.chip[title="ruth@home.example"]')); await page.locator('.write-body [contenteditable]').fill('We do, in two sizes.');
    await page.getByRole('button', { name: 'Send', exact: true }).click(); await seen(page.getByText('Sending in 10 seconds'));
    // Straight to the other mailbox: its page sends what is waiting in this one.
    await switchTo(ME); await page.waitForTimeout(11_000);
    for (let i = 0; i < 10 && !await inbox.filter({ hasText: 'Re: Do you have blue ones?' }).count(); i++) { await refresh(); await page.waitForTimeout(1500); }
    await seen(inbox.filter({ hasText: 'Re: Do you have blue ones?' }));
  });
  await check('neither mailbox shows anything of the other’s', async () => {
    await page.goto(`${base}/u/${keys[ME]}/mail/search?q=${encodeURIComponent('Your first')}`); await seen(inbox.filter({ hasText: 'Your first letter' })); await inbox.first().click(); await page.waitForURL(/search\/[0-9a-f-]{36}/);
    const id = page.url().match(/search\/([0-9a-f-]{36})/)[1];
    await page.goto(`${base}/u/${keys[SHOP]}/mail/inbox/${id}`); await seen(page.locator('.reader', { hasText: /isn’t here|no longer|find/ })); assert.equal(await page.getByText('An older letter').count(), 0);
    await page.goto(`${base}/u/${keys[SHOP]}/mail/search?q=${encodeURIComponent('Your first')}`); await seen(page.getByText('Nothing matches'));
  });
  await check('files: labelled as unchecked, saved only after a yes, dangerous ones blocked', async () => {
    provider.deliver(ME, letter({ from: 'Zoe <zoe@friend.example>', to: ME, subject: 'Papers', html: '<p>See attached</p><img src="cid:pic" alt="A dot" width="40">', files: [
      { name: 'notes.txt', type: 'text/plain', data: Buffer.from('plain notes') }, { name: 'holiday.pdf.exe', data: Buffer.from('MZ\x90\0nothing') }, { name: 'invoice.pdf', type: 'application/pdf', data: Buffer.from('MZ\x90\0nothing') }, { name: 'dot.png', type: 'image/png', data: PNG, cid: 'pic', disposition: 'inline' }] }));
    await page.goto(`${base}/u/${keys[ME]}/mail/inbox`); await refresh(); await inbox.filter({ hasText: 'Papers' }).click();
    const files = page.locator('.files'); await seen(files); await seen(files.getByText(/not checked for viruses/i)); await seen(files.getByText(/^Blocked/));
    const picture = page.frameLocator('.body-frame').locator('img'); assert.equal(await picture.evaluate((i) => i.naturalWidth), 0, 'the picture waits');
    await look('files');
    let saved = 0; page.on('download', () => saved++);
    await files.getByRole('button', { name: 'Download notes.txt' }).click(); await seen(page.getByRole('dialog', { name: 'Save a file that wasn’t checked?' })); await look('unchecked-file');
    await page.getByRole('button', { name: 'Don’t save' }).click(); assert.equal(saved, 0);
    await files.getByRole('button', { name: 'Download notes.txt' }).click();
    const [file] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Save it anyway' }).click()]); assert.equal(file.suggestedFilename(), 'notes.txt');
    // A program named as a PDF can only be recognised once its bytes are here.
    await files.getByRole('button', { name: 'Download invoice.pdf' }).click(); await page.getByRole('button', { name: 'Save it anyway' }).click(); await seen(files.locator('li', { hasText: 'invoice.pdf' }).getByText(/program|blocked/i));
    assert.equal(await files.getByRole('button', { name: /exe/ }).count(), 0); assert.equal(saved, 1);
    await page.getByRole('button', { name: 'Load images' }).click(); await page.waitForTimeout(800); assert.equal(await picture.evaluate((i) => i.naturalWidth), 1, 'the picture loads once asked');
  });
  await check('a dangerous file can’t be attached', async () => {
    await page.getByRole('button', { name: 'Compose a message' }).first().click(); await seen(page.getByRole('combobox', { name: 'To' }));
    await page.locator('input[type=file]').setInputFiles({ name: 'setup.exe', mimeType: 'application/octet-stream', buffer: Buffer.from('MZ\x90\0') }); await seen(page.getByText('setup.exe can’t be attached.'));
    await page.locator('input[type=file]').setInputFiles({ name: 'list.txt', mimeType: 'text/plain', buffer: Buffer.from('eggs') }); await seen(page.locator('.write-files', { hasText: 'Not checked for viruses' }));
    await page.getByRole('button', { name: 'Discard draft' }).click();
  });
  } else {
  await check('provider down: it says so, keeps the mail in view, and recovers', async () => {
    provider.deliver(SHOP, letter({ from: 'zoe@friend.example', to: SHOP, subject: 'Hello, shop' })); await provider.stopImap(); await page.goto(`${base}/u/${keys[ME]}/mail/inbox`); await refresh(); await seen(page.getByText('Tomex can’t reach the mail server right now.'), 40_000); await seen(inbox.filter({ hasText: 'Your first letter' })); await look('unreachable');
    provider.deliver(ME, letter({ from: 'zoe@friend.example', to: ME, subject: 'Sent during the outage' }));
    await provider.startImap(); await refresh(); await seen(inbox.filter({ hasText: 'Sent during the outage' }), 40_000); await gone(page.getByText('Tomex can’t reach the mail server right now.'));
  });
  await check('sign-in to one mailbox refused: only that one stops, and one press brings it back', async () => {
    provider.changePassword(ME); await provider.stopImap(); await provider.startImap(); await refresh();
    await seen(page.getByText('This mailbox is disconnected'), 40_000); await look('disconnected');
    await switchTo(SHOP); await refresh(); await page.waitForTimeout(1500); assert.equal(await page.getByText('is disconnected').count(), 0);
    await menu(); await seen(page.locator('.menu .account-link', { hasText: 'Disconnected' })); await page.keyboard.press('Escape');
    await go('/account/mailboxes'); await seen(page.getByText('Disconnected')); await look('mailboxes');
    await page.getByRole('button', { name: `Reconnect ${ME}` }).click(); await seen(page.getByText(`${ME} is connected`), 40_000); assert.equal(await page.locator('input[type=password]').count(), 0);
    provider.deliver(ME, letter({ from: 'zoe@friend.example', to: ME, subject: 'After reconnecting' })); await page.goto(`${base}/u/${keys[ME]}/mail/inbox`); await refresh(); await seen(inbox.filter({ hasText: 'After reconnecting' }), 15_000);
  });
  await check('settings only offer what works here', async () => {
    for (const s of ['profile', 'security', 'storage']) { await go(`/account/${s}`); await seen(page.locator('.block')); await look(`account-${s}`); assert.equal(await page.getByText(/Recovery email|Close my account|after 30 days|of 5 GB/).count(), 0, s); }
  });
  await check('remove one: it leaves the menu, its mail is kept, and it can come back', async () => {
    await go('/account/mailboxes'); assert.equal(await page.getByRole('button', { name: `Remove ${ME}` }).count(), 0, 'the address you sign in with stays');
    await page.getByRole('button', { name: `Remove ${SHOP}` }).click(); await seen(page.getByText('Its messages are kept')); await look('remove');
    await page.getByRole('dialog').getByRole('button', { name: 'Remove mailbox' }).click(); await seen(page.getByText(`${SHOP} removed`));
    await page.goto(`${base}/u/${keys[SHOP]}/mail/inbox`); await page.waitForURL(`**/u/${keys[ME]}/mail/inbox`);
    await go('/account/mailboxes'); await seen(page.getByText('Removed mailboxes')); await look('removed'); await page.getByRole('button', { name: `Add back ${SHOP}` }).click(); await page.waitForURL('**/mail/inbox', { timeout: 20_000 }); await refresh(); await seen(inbox.filter({ hasText: 'Hello, shop' }), 15_000);
  });
  await check('sign out ends all of it, and one sign-in opens all of it', async () => {
    await page.getByRole('button', { name: 'Logout' }).click(); await page.waitForURL('**/login'); await seen(page.getByLabel('Email address'));
    await page.goto(`${base}/u/${keys[ME]}/mail/inbox`); await page.waitForURL('**/login?next=*');
    const signIn = async (password) => { await page.getByLabel('Email address').fill(ME); await page.getByLabel('Password', { exact: true }).fill(password); await page.getByRole('button', { name: 'Sign in', exact: true }).click(); };
    await signIn('not the password'); await seen(page.getByText(/don.t match/)); await signIn(PASSWORD); await page.waitForURL('**/mail/inbox');
    await menu(); await seen(page.locator('.menu .account-link')); assert.equal(await page.locator('.menu .account-link').count(), 1); for (const path of ['', '/login', '/register']) { await page.goto(base + path); await page.waitForURL('**/mail/inbox'); }
  });
  await check('forgotten password: the recovery key sets a new one', async () => {
    await go('/account/mailboxes'); await page.getByRole('button', { name: `Remove ${SHOP}` }).click(); await page.getByRole('dialog').getByRole('button', { name: 'Remove mailbox' }).click(); await page.waitForURL('**/mail/inbox'); await go('/account/mailboxes'); await seen(page.getByRole('button', { name: `Add back ${SHOP}` })); await go('/mail/inbox');
    await page.getByRole('button', { name: 'Logout' }).click(); await page.waitForURL('**/login'); await page.getByRole('link', { name: 'Forgot password?' }).click(); await seen(page.getByLabel('New password')); await look('recover');
    await page.getByLabel('Email address').fill(ME); await page.getByLabel('Recovery key', { exact: true }).last().fill(recoveryKey); await page.getByLabel('New password').fill('violet-harbour-train'); await page.getByRole('button', { name: 'Change password' }).click(); await seen(page.getByText('Your password is changed'));
    await page.goto(base); await page.getByLabel('Email address').fill(ME); await page.getByLabel('Password', { exact: true }).fill('violet-harbour-train'); await page.getByRole('button', { name: 'Sign in', exact: true }).click(); await page.waitForURL('**/mail/inbox');
  });
  }
} finally {
  await browser.close();
  const over = new Promise((r) => server.once('exit', r)), asked = Date.now();
  server.kill(); await over; if (Date.now() - asked > 5000) problems.push(`Tomex took ${Math.round((Date.now() - asked) / 1000)} seconds to stop`);
  // Deleting for good happens in the terminal, with Tomex stopped, and only for a mailbox that was removed first.
  if (part === 'trouble' && !failed && !operator) await check('delete a removed mailbox for good, from the terminal', async () => {
    const run = (address, typed) => new Promise((ok) => { const c = spawn('node', ['scripts/personal.mjs', 'delete', address], { cwd: root, env, stdio: ['pipe', 'pipe', 'pipe'] }); let out = ''; c.stdout.on('data', (d) => { out += d; }); c.stderr.on('data', (d) => { out += d; }); c.stdin.end(`${typed}\n`); c.on('exit', (code) => ok([code, out])); });
    let [code, out] = await run(ME, ME); assert.equal(code, 1); assert.match(out, /still open in Tomex/); assert.ok(provider.passwords.has(ME));
    [code, out] = await run(SHOP, 'something else'); assert.equal(code, 1); assert.match(out, /Nothing was deleted/); assert.ok(provider.passwords.has(SHOP));
    [code, out] = await run(SHOP, SHOP); assert.equal(code, 0, out); assert.ok(!provider.passwords.has(SHOP)); assert.ok(!out.includes(provider.apiKey));
    [code, out] = await run(SHOP, SHOP); assert.equal(code, 1); assert.match(out, /deleted before/);
  });
  await provider.stop();
}
writeFileSync(join(shots, `problems-personal-${part}.txt`), problems.join('\n'));
console.log(problems.length ? `\n${problems.length} problems:\n${[...new Set(problems)].join('\n')}` : `\npersonal, ${part}: no problems found.`);
process.exit(problems.length ? 1 : 0);
