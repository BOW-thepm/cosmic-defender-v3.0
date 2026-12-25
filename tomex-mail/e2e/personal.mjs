/**
 * Browser checks for a personal Tomex: one owner, two mailboxes at an outside provider. The provider is Dovecot and a small
 * SMTP server on this same machine (server/test/provider.ts), so nothing here proves how Purelymail itself behaves.
 * Two halves with a server and a provider each run at the same time: everyday mail, and things going wrong.
 * Usage: npm run build && node e2e/personal.mjs        Needs Dovecot, and root to start it. Without them it says so and skips.
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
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
const ME = 'ruth@home.example', SHOP = 'shop@home.example', APP = { [ME]: 'abcdefghijklmnopqrst', [SHOP]: 'tsrqponmlkjihgfedcba' }, CODE = 'the-code-from-setup', PASSWORD = 'harbour-lantern-42';
const provider = await startProvider(APP);
const env = { ...process.env, DATA_DIR: mkdtempSync(join(tmpdir(), 'tomex-personal-')), PORT: String(PORT), APP_ORIGIN: base, TOMEX_MODE: 'personal', SETUP_CODE: CODE, AUTH_RESULTS_SERVER: 'mail.test',
  IMAP_HOST: '127.0.0.1', IMAP_PORT: String(provider.imapPort), IMAP_TLS: 'off', SMTP_HOST: '127.0.0.1', SMTP_PORT: String(provider.smtpPort), SMTP_TLS: 'off' };
for (const k of ['DATABASE_URL', 'OUTBOUND_SMTP_URL', 'CLAMD_HOST']) delete env[k];
// Settings for another run of the same checks, such as a real PostgreSQL with PROCESSES=api, where nothing runs between requests.
Object.assign(env, JSON.parse(process.env.PERSONAL_ENV ?? '{}'));
const server = spawn('node', ['server/src/main.ts'], { cwd: root, env, stdio: ['ignore', 'ignore', 'inherit'] });
for (let i = 0; i < 50; i++) { if (await fetch(`${base}/api/health`).then((r) => r.ok, () => false)) break; await new Promise((r) => setTimeout(r, 200)); }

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
  const inbox = page.locator('.mail-row .subject');
  const keyNow = () => page.url().match(/\/u\/([0-9a-f]{12})/)[1];
  const go = (path) => page.goto(`${base}/u/${keyNow()}${path}`);
  const refresh = () => page.getByRole('button', { name: 'Refresh' }).click();
  const menu = () => page.locator('.who-am-i').click();
  const switchTo = async (address) => { await menu(); await page.locator('.menu .account-link', { hasText: address }).click(); await seen(page.locator('.who-am-i', { hasText: address })); };
  const fillMailbox = async (address, appPassword) => { await page.getByLabel('Email address').fill(address); await page.getByLabel('App password', { exact: true }).fill(appPassword); await page.locator('form').getByRole('button', { name: 'Add mailbox' }).click(); };
  const keys = {};

  await check('first visit: set up one sign-in, with the setup code', async () => {
    await page.goto(base); await seen(page.getByRole('heading', { name: 'Set up your Tomex' })); await look('setup');
    await page.getByLabel('Setup code').fill('a wrong guess'); await page.getByLabel('First name').fill('Ruth'); await page.getByLabel('Last name').fill('Adeyemi'); await page.getByLabel('Username').fill('ruth');
    await page.getByLabel('Password', { exact: true }).fill(PASSWORD); await page.getByLabel('Type it again').fill(PASSWORD); await page.getByRole('button', { name: 'Continue' }).click();
    await seen(page.getByText('That isn’t the setup code.'));
    await page.getByLabel('Setup code').fill(CODE); await page.getByRole('button', { name: 'Continue' }).click();
    await seen(page.getByRole('heading', { name: 'Save your recovery key' })); await page.getByRole('checkbox').check(); await page.getByRole('button', { name: 'Add my first mailbox' }).click();
    await seen(page.getByRole('heading', { name: 'Add your first mailbox' })); await look('first-mailbox');
  });
  await check('add a mailbox: a wrong app password is refused, the right one brings the mail in', async () => {
    provider.deliver(ME, letter({ from: 'Zoe <zoe@friend.example>', to: ME, subject: 'Written before Tomex', text: 'An older letter' }));
    await fillMailbox(ME, 'wrongwrongwrong'); await seen(page.getByText('make sure both IMAP and SMTP are ticked'));
    await page.getByLabel('App password', { exact: true }).fill(APP[ME]); await page.locator('form').getByRole('button', { name: 'Add mailbox' }).click();
    await seen(inbox.filter({ hasText: 'Written before Tomex' }), 30_000); keys[ME] = keyNow();
  });
  await check('add a second from the account menu', async () => {
    await menu(); await page.getByRole('link', { name: 'Add mailbox' }).click(); await seen(page.getByRole('dialog', { name: 'Add mailbox' })); await look('add-mailbox');
    await fillMailbox(SHOP, APP[SHOP]); await page.waitForURL(new RegExp(`/u/(?!${keys[ME]}).*/mail/inbox`)); keys[SHOP] = keyNow();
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
    await page.goto(`${base}/u/${keys[ME]}/mail/search?q=${encodeURIComponent('Written before')}`); await seen(inbox.filter({ hasText: 'Written before Tomex' })); await inbox.first().click(); await page.waitForURL(/search\/[0-9a-f-]{36}/);
    const id = page.url().match(/search\/([0-9a-f-]{36})/)[1];
    await page.goto(`${base}/u/${keys[SHOP]}/mail/inbox/${id}`); await seen(page.locator('.reader', { hasText: /isn’t here|no longer|find/ })); assert.equal(await page.getByText('An older letter').count(), 0);
    await page.goto(`${base}/u/${keys[SHOP]}/mail/search?q=${encodeURIComponent('Written before')}`); await seen(page.getByText('Nothing matches'));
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
    provider.deliver(SHOP, letter({ from: 'zoe@friend.example', to: SHOP, subject: 'Hello, shop' })); await provider.stopImap(); await page.goto(`${base}/u/${keys[ME]}/mail/inbox`); await refresh(); await seen(page.getByText('Tomex can’t reach Purelymail right now.'), 40_000); await seen(inbox.filter({ hasText: 'Written before Tomex' })); await look('unreachable');
    provider.deliver(ME, letter({ from: 'zoe@friend.example', to: ME, subject: 'Sent during the outage' }));
    await provider.startImap(); await refresh(); await seen(inbox.filter({ hasText: 'Sent during the outage' }), 40_000); await gone(page.getByText('Tomex can’t reach Purelymail right now.'));
  });
  await check('app password replaced: only that mailbox stops, and reconnecting brings it back', async () => {
    provider.setPassword(ME, 'newpasswordnewpasswo'); await provider.stopImap(); await provider.startImap(); await refresh();
    await seen(page.getByText('no longer accepts this mailbox’s app password'), 40_000); await look('needs-password');
    await switchTo(SHOP); await refresh(); await page.waitForTimeout(1500); assert.equal(await page.getByText('no longer accepts').count(), 0);
    await menu(); await seen(page.locator('.menu .account-link', { hasText: 'Needs a new app password' })); await page.keyboard.press('Escape');
    await go('/account/mailboxes'); await seen(page.getByText('Needs a new app password')); await look('mailboxes');
    await page.getByRole('button', { name: `Reconnect ${ME}` }).click(); await page.getByLabel('New app password').fill('stillnotright'); await page.getByRole('dialog').getByRole('button', { name: 'Reconnect' }).click(); await seen(page.getByText('make sure both IMAP and SMTP are ticked'));
    await page.getByLabel('New app password').fill('newpasswordnewpasswo'); await page.getByRole('dialog').getByRole('button', { name: 'Reconnect' }).click(); await seen(page.getByText(`${ME} is connected`), 30_000); // mail servers answer more slowly after a wrong password
    provider.deliver(ME, letter({ from: 'zoe@friend.example', to: ME, subject: 'After reconnecting' })); await page.goto(`${base}/u/${keys[ME]}/mail/inbox`); await refresh(); await seen(inbox.filter({ hasText: 'After reconnecting' }), 15_000);
  });
  await check('settings only offer what works here', async () => {
    for (const s of ['profile', 'security', 'storage']) { await go(`/account/${s}`); await seen(page.locator('.block')); await look(`account-${s}`); assert.equal(await page.getByText(/Recovery email|Close my account|after 30 days|of 5 GB/).count(), 0, s); }
  });
  await check('remove one: it is disconnected here, and untouched at the provider', async () => {
    await go('/account/mailboxes'); await page.getByRole('button', { name: `Remove ${SHOP}` }).click(); await seen(page.getByText('stay at Purelymail')); await look('remove');
    await page.getByRole('dialog').getByRole('button', { name: 'Remove mailbox' }).click(); await seen(page.getByText(`${SHOP} removed`)); await gone(page.locator('.rows', { hasText: SHOP }));
    await page.goto(`${base}/u/${keys[SHOP]}/mail/inbox`); await page.waitForURL(`**/u/${keys[ME]}/mail/inbox`);
    await go('/account/mailboxes?add=1'); await fillMailbox(SHOP, APP[SHOP]); await page.waitForURL('**/mail/inbox'); await seen(inbox.filter({ hasText: 'Hello, shop' }), 15_000);
  });
  await check('sign out ends all of it, and one sign-in opens all of it', async () => {
    await page.getByRole('button', { name: 'Logout' }).click(); await page.waitForURL('**/login'); await seen(page.getByLabel('Username')); assert.equal(await page.getByText('Create an account').count(), 0); await look('login');
    await page.goto(`${base}/u/${keys[ME]}/mail/inbox`); await page.waitForURL('**/login?next=*'); await page.goto(`${base}/register`); await page.waitForURL('**/login');
    await page.getByLabel('Username').fill('ruth'); await page.getByLabel('Password', { exact: true }).fill(PASSWORD); await page.getByRole('button', { name: 'Sign in', exact: true }).click(); await page.waitForURL('**/mail/inbox');
    await menu(); await seen(page.locator('.menu .account-link')); assert.equal(await page.locator('.menu .account-link').count(), 1); await page.goto(`${base}/login`); await page.waitForURL('**/mail/inbox');
  });
  }
} finally {
  await browser.close();
  const over = new Promise((r) => server.once('exit', r)), asked = Date.now();
  server.kill(); await over; if (Date.now() - asked > 5000) problems.push(`Tomex took ${Math.round((Date.now() - asked) / 1000)} seconds to stop`);
  await provider.stop();
}
writeFileSync(join(shots, `problems-personal-${part}.txt`), problems.join('\n'));
console.log(problems.length ? `\n${problems.length} problems:\n${[...new Set(problems)].join('\n')}` : `\npersonal, ${part}: no problems found.`);
process.exit(problems.length ? 1 : 0);
