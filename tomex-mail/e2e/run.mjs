/**
 * Browser checks against a freshly seeded server: whole journeys first, then every screen at five sizes.
 * Usage: npm run build && npm run e2e        Screenshots land in e2e/shots.
 * The parts share nothing, so they run at the same time: `node e2e/run.mjs journeys`, `accounts` or `screens` runs one.
 */
import { spawn, spawnSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { totp } from './totp.mjs';

const { chromium } = createRequire(import.meta.url)('playwright');
const root = resolve(import.meta.dirname, '..');
const shots = join(root, 'e2e/shots');
const part = process.argv[2];
if (!part) {
  rmSync(shots, { recursive: true, force: true });
  const codes = await Promise.all([['run.mjs', 'journeys'], ['run.mjs', 'accounts'], ['run.mjs', 'screens'], ['personal.mjs']].map(([file, ...p]) => new Promise((ok) => spawn('node', [join(import.meta.dirname, file), ...p], { stdio: 'inherit' }).on('exit', ok))));
  process.exit(Math.max(...codes));
}
mkdirSync(shots, { recursive: true });
const PORT = { journeys: 4101, screens: 4102, accounts: 4103 }[part], base = `http://localhost:${PORT}`, PASSWORD = 'harbour-lantern-42';
const env = { ...process.env, DATA_DIR: mkdtempSync(join(tmpdir(), 'tomex-e2e-')), PORT: String(PORT), DEMO_PASSWORD: PASSWORD, APP_ORIGIN: `http://localhost:${PORT}`, DATABASE_URL: '', OUTBOUND_SMTP_URL: '' };
delete env.DATABASE_URL; delete env.OUTBOUND_SMTP_URL;
const seeded = spawnSync('node', ['server/src/seed.ts'], { cwd: root, env, encoding: 'utf8' });
assert.equal(seeded.status, 0, seeded.stderr);
const server = spawn('node', ['server/src/main.ts'], { cwd: root, env, stdio: 'inherit' });
for (let i = 0; i < 50; i++) { if (await fetch(`${base}/api/health`).then((r) => r.ok, () => false)) break; await new Promise((r) => setTimeout(r, 200)); }

const browser = await chromium.launch();
const problems = [];
const watch = (page, label) => {
  const who = { toString: () => (typeof label === 'function' ? label() : label) };
  page.on('pageerror', (e) => problems.push(`${who}: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error' && !/status of 4\d\d|images\.example\.com|ERR_FAILED/.test(m.text()) /* blocked and aborted test images */) problems.push(`${who}: ${m.text()}`); });
};
const check = async (name, fn) => { try { await fn(); console.log(`ok    ${name}`); } catch (e) { problems.push(`${name}: ${e.message.split('\n').slice(0, 6).join(' | ')}`); console.log(`FAIL  ${name}\n      ${e.message.split('\n').slice(0, 8).join('\n      ')}`); } };
/** Opens a page of the account this tab already belongs to, as a link inside the app would. */
const at = (page, path) => page.goto(base + (page.url().match(/\/u\/[0-9a-f]{12}/)?.[0] ?? '') + path);
const enter = async (page, user, password = PASSWORD) => {
  await page.getByLabel('Email address').fill(user); await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
};
const signIn = async (page, user, password) => { await page.goto(`${base}/login`); await enter(page, user, password); await page.waitForURL('**/mail/inbox'); };
/** Registers from the form, the way a person does, and stops at the page with the recovery key. */
const register = async (page, first, username, password, recovery = '') => {
  await page.goto(`${base}/register?u=${username}`);
  await seen(page.getByText(`${username}@tomex.com is available.`));
  await page.getByLabel('Password', { exact: true }).fill(password); await page.getByLabel('Confirm password').fill(password); await page.getByRole('button', { name: 'Create account' }).click();
  await seen(page.getByText(`${username}@tomex.com is ready`));
  // A name and a recovery email are given afterwards, under Account.
  await page.evaluate(async ([address, firstName, currentPassword, recoveryEmail]) => {
    const { key } = (await (await fetch('/api/auth/accounts')).json()).find((x) => x.address === address);
    const say = async (method, path, body) => { const r = await fetch(`/api/account/${path}`, { method, headers: { 'content-type': 'application/json', 'x-tomex': '1', 'x-tomex-account': key }, body: JSON.stringify(body) }); if (!r.ok) throw new Error(`${path}: ${await r.text()}`); };
    await say('PATCH', 'profile', { firstName, lastName: 'Adeyemi', signatureHtml: '' });
    if (recoveryEmail) await say('PUT', 'recovery', { currentPassword, recoveryEmail });
  }, [`${username}@tomex.com`, first, password, recovery]);
  const key = await page.getByLabel('Recovery key', { exact: true }).innerText();
  await page.getByRole('checkbox').check();
  return key;
};
/** Reloads until mail lands, rather than sitting through the 15-second poll. */
const arrives = async (page, subject) => { for (let i = 0; i < 16; i++) { await at(page, '/mail/inbox'); if (await page.locator('.subject', { hasText: subject }).first().waitFor({ timeout: 1000 }).then(() => true, () => false)) return; } throw new Error(`${subject} never arrived`); };
const seen = (loc) => loc.first().waitFor({ state: 'visible', timeout: 8000 });

try {
  // --- Journeys ---
  if (part === 'journeys') await Promise.all([(async () => {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  ctx.setDefaultTimeout(8000);
  const page = await ctx.newPage(); watch(page, 'ruth');
  let key = '';
  await check('the site opens on sign-in, with nothing around it', async () => {
    await page.goto(base); await seen(page.getByRole('heading', { name: 'Sign in' }));
    assert.deepEqual(await page.locator('main input').evaluateAll((x) => x.map((i) => i.labels[0].innerText)), ['Email address', 'Password']);
    assert.deepEqual(await page.locator('main a').allInnerTexts(), ['Forgot password?', 'Create account']);
    for (const path of ['/terms', '/pricing', '/about']) { await page.goto(base + path); await seen(page.getByText(/isn’t here|not found|doesn’t exist/i)); }
    await page.goto(base); await page.getByRole('link', { name: 'Create account' }).click(); await page.waitForURL('**/register');
  });
  await check('sign-up: one form with three boxes, each checked, and nobody to approve it', async () => {
    const address = page.getByLabel('New email address');
    assert.deepEqual(await page.locator('main input').evaluateAll((x) => x.map((i) => i.labels[0].innerText)), ['New email address', 'Password', 'Confirm password']);
    await page.getByRole('button', { name: 'Create account' }).click(); await seen(page.getByText('Choose an address.')); await seen(page.getByText('Use at least 10 characters.'));
    await address.fill('abraham'); await seen(page.getByText('abraham@tomex.com is taken.'));
    await address.fill('security'); await seen(page.getByText('This address is reserved for Tomex.'));
    await address.fill('Ruth.Adeyemi@tomex.com'); assert.equal(await address.inputValue(), 'ruth.adeyemi'); await seen(page.getByText('ruth.adeyemi@tomex.com is available.'));
    await page.getByLabel('Password', { exact: true }).fill('marble-otter-sunday'); await page.getByLabel('Confirm password').fill('marble-otter-sundae');
    await page.getByRole('button', { name: 'Create account' }).click(); await seen(page.getByText('These passwords don’t match.'));
    await page.screenshot({ path: join(shots, 'register-problem.png') });
    await page.getByLabel('Confirm password').fill('marble-otter-sunday'); await page.getByRole('button', { name: 'Create account' }).click();
    await seen(page.getByText('ruth.adeyemi@tomex.com is ready'));
    key = await page.getByLabel('Recovery key', { exact: true }).innerText(); assert.match(key, /^([A-Z0-9]{5}-){4}[A-Z0-9]{5}$/);
    await page.screenshot({ path: join(shots, 'register-done.png') });
    await page.getByRole('button', { name: 'Open my inbox' }).click(); await seen(page.getByText('Save the recovery key and tick the box to continue.'));
    await page.getByRole('checkbox').check(); await page.getByRole('button', { name: 'Open my inbox' }).click();
    await page.waitForURL('**/u/*/mail/inbox'); await seen(page.getByText('Welcome to Tomex'));
    await at(page, '/account/profile'); await page.getByLabel('First name').fill('Ruth'); await page.getByLabel('Last name').fill(''); await page.getByRole('button', { name: /^Save/ }).first().click(); await seen(page.getByText(/saved/i));
    await page.getByLabel('Last name').fill('Adeyemi'); await Promise.all([page.waitForResponse((r) => r.url().includes('/account/profile') && r.ok()), page.getByRole('button', { name: /^Save/ }).first().click()]); await at(page, '/mail/inbox'); await seen(page.getByRole('button', { name: /Ruth Adeyemi/ }));
  });
  const other = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage(); watch(other, 'david');
  await check('compose: recipient chips, formatting, attachment, outside notice, undo, then real delivery', async () => {
    await page.getByRole('button', { name: 'Compose a message' }).first().click();
    const to = page.getByLabel('To', { exact: true });
    await to.fill('david'); await to.press('Enter');
    await seen(page.locator('.chip', { hasText: 'david@tomex.com' }));
    await to.fill('friend@example.org'); await to.press('Enter');
    await seen(page.getByText('Tomex isn’t connected to other email providers yet.'));
    await page.getByRole('button', { name: 'Remove friend@example.org' }).click();
    await page.getByLabel('Subject').fill('Hello from Ruth');
    const body = page.getByRole('textbox', { name: 'Message' });
    await body.click();
    await page.getByRole('button', { name: 'Bold' }).click();
    await page.keyboard.type('Good news'); await page.keyboard.press('Enter');
    await page.keyboard.type('The boat is mended.');
    await page.locator('input[type=file]').setInputFiles({ name: 'boat.txt', mimeType: 'text/plain', buffer: Buffer.from('afloat') });
    await seen(page.getByRole('button', { name: 'Remove boat.txt' }));
    await page.screenshot({ path: join(shots, 'compose-filled.png') });
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    await seen(page.getByText('Sending in 10 seconds'));
    await page.getByRole('button', { name: 'Undo' }).click();
    await seen(page.locator('.chip', { hasText: 'david@tomex.com' }));
    assert.match(await body.innerHTML(), /<strong>Good news<\/strong>/);
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    await seen(page.getByText('Sending in 10 seconds'));
    await signIn(other, 'david');
    await arrives(other, 'Hello from Ruth');
    await other.getByText('Hello from Ruth').first().click();
    await seen(other.frameLocator('.body-frame').getByText('The boat is mended.'));
    const [file] = await Promise.all([other.waitForEvent('download'), other.getByText('boat.txt').click()]);
    assert.equal(file.suggestedFilename(), 'boat.txt');
  });
  await check('reply threads back; delivery status is shown to the sender', async () => {
    await other.getByRole('button', { name: 'Reply', exact: true }).click();
    await seen(other.locator('.chip', { hasText: 'Ruth Adeyemi' }));
    await other.getByRole('textbox', { name: 'Message' }).click();
    await other.keyboard.type('Wonderful. Saturday?');
    await other.getByText('Saved to drafts').waitFor();
    await other.getByRole('button', { name: 'Send', exact: true }).click();
    await at(page, '/mail/sent');
    await page.getByText('Hello from Ruth').first().click();
    await page.getByText('Delivery status').click();
    await seen(page.getByText('Delivered', { exact: true }));
    await arrives(page, 'Re: Hello from Ruth');
  });
  await check('reload mid-draft keeps the text; closing an empty draft leaves nothing behind', async () => {
    await page.getByRole('button', { name: 'Compose a message' }).first().click();
    await page.getByLabel('Subject').fill('Half a thought');
    await page.waitForTimeout(1200); await page.getByText('Saved to drafts').waitFor();
    await page.reload(); await page.getByLabel('Subject').waitFor();
    assert.equal(await page.getByLabel('Subject').inputValue(), 'Half a thought');
    await page.getByRole('button', { name: 'Discard draft' }).click();
    await page.getByRole('button', { name: 'Compose a message' }).first().click();
    await page.getByRole('button', { name: 'Save and close' }).click();
    await page.waitForTimeout(600);
    await at(page, '/mail/drafts');
    await seen(page.getByText('No drafts'));
  });
  await check('recovery key resets the password', async () => {
    await page.getByRole('button', { name: /Ruth Adeyemi/ }).click();
    await page.getByRole('button', { name: 'Sign out of Tomex' }).click();
    await page.waitForURL('**/login');
    await page.getByRole('link', { name: 'Forgot password?' }).click(); await seen(page.getByRole('heading', { name: 'Get back into your account' }));
    await page.getByLabel('Email address').fill('ruth.adeyemi'); await page.getByLabel('Recovery key', { exact: true }).last().fill(key);
    await page.getByLabel('New password').fill('violet-harbour-train');
    await page.getByRole('button', { name: 'Change password' }).click();
    await seen(page.getByText('Your password is changed'));
    await page.getByRole('link', { name: 'Sign in' }).click(); await page.getByLabel('Email address').fill('ruth.adeyemi'); await page.getByLabel('Password', { exact: true }).fill('violet-harbour-train');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await page.waitForURL('**/mail/inbox');
  });
  await check('closing an account needs its name and password, and signing in again keeps it', async () => {
    await at(page, '/account/profile'); await page.getByRole('button', { name: 'Close my account' }).click();
    await page.getByLabel('Type ruth.adeyemi to confirm').fill('ruth.adeyemi'); await page.getByLabel('Your password').fill('violet-harbour-train'); await page.getByRole('button', { name: 'Close account', exact: true }).click();
    await page.waitForURL('**/login'); await enter(page, 'ruth.adeyemi', 'violet-harbour-train'); await page.waitForURL('**/mail/inbox');
  });
  })(), (async () => {
  const ab = await browser.newContext({ viewport: { width: 1440, height: 900 } }); ab.setDefaultTimeout(8000);
  const mail = await ab.newPage(); watch(mail, 'abraham');
  await check('inbox: search, star, bulk select, archive with undo, label', async () => {
    await signIn(mail, 'abraham');
    await mail.getByLabel('Search mail').fill('from:sarah lake'); await mail.keyboard.press('Enter'); await mail.waitForURL('**/search?q=*'); await mail.waitForTimeout(500);
    await seen(mail.locator('.mail-row', { hasText: 'lake' }));
    assert.equal(await mail.locator('.mail-row').count(), 2);
    await at(mail, '/mail/inbox');
    const row = mail.locator('.mail-row', { hasText: 'Harbour Dental' });
    await row.getByRole('button', { name: 'Add star' }).click();
    await seen(row.getByRole('button', { name: 'Remove star' }));
    await row.getByRole('checkbox').check({ force: true });
    await mail.locator('.mail-row', { hasText: 'City Library' }).getByRole('checkbox').check({ force: true });
    await mail.screenshot({ path: join(shots, 'inbox-selected.png') });
    await mail.getByRole('toolbar').getByRole('button', { name: 'Archive' }).click();
    await seen(mail.getByText('2 messages archived'));
    await row.waitFor({ state: 'detached' });
    await mail.getByRole('button', { name: 'Undo' }).click();
    await seen(row);
  });
  await check('keyboard: j opens, e archives, c writes, Escape closes', async () => {
    await mail.keyboard.press('j'); await seen(mail.locator('.reader h1'));
    const title = await mail.locator('.reader h1').innerText();
    await mail.keyboard.press('j'); await mail.waitForFunction((t) => document.querySelector('.reader h1')?.textContent !== t, title);
    await mail.keyboard.press('c'); await seen(mail.getByLabel('Subject'));
    await mail.getByRole('button', { name: 'Save and close' }).click(); await mail.locator('.composer').waitFor({ state: 'detached' }); await seen(mail.locator('.letter h1'));
    await mail.keyboard.press('Escape'); await mail.locator('.pane').waitFor({ state: 'detached' });
  });
  await check('remote images stay blocked until asked for', async () => {
    const asked = [];
    await ab.route('https://images.example.com/**', (r) => { asked.push(r.request().url()); return r.abort(); });
    await mail.locator('.subject', { hasText: 'glut of tomatoes' }).click();
    await seen(mail.frameLocator('.body-frame').getByText('The Slow Kitchen'));
    await mail.waitForTimeout(500);
    assert.equal(asked.length, 0);
    await mail.getByRole('button', { name: 'Load images' }).click();
    await mail.waitForTimeout(500);
    assert.equal(asked.length, 1);
  });
  await check('Social: part of the Inbox, a tab, a folder, and something people decide', async () => {
    const subjects = () => mail.locator('.mail-row .subject').allInnerTexts(), rows = (t) => mail.locator('.mail-row', { hasText: t });
    await at(mail, '/mail/inbox'); await seen(rows('Priya Raman')); assert.ok(await rows('LinkedIn').getByText('Social', { exact: true }).count(), 'shown in All, with a tag');
    await mail.getByRole('tab', { name: 'Primary' }).click(); await rows('LinkedIn').waitFor({ state: 'detached' }); await seen(rows('Harbour Dental'));
    await mail.getByRole('tab', { name: /^Social/ }).click(); await rows('Harbour Dental').waitFor({ state: 'detached' }); await seen(rows('LinkedIn')); assert.equal((await subjects()).length, 3);
    await mail.screenshot({ path: join(shots, 'inbox-social.png') });
    await rows('Reddit').click(); await mail.locator('.reader').getByRole('button', { name: 'More', exact: true }).click(); await mail.getByRole('button', { name: 'Move to Primary' }).click();
    await seen(mail.getByText('Moved to Primary. New mail from this sender will go there too')); await rows('r/film').waitFor({ state: 'detached' });
    await mail.getByRole('button', { name: 'Undo' }).click(); await rows('r/film').waitFor({ state: 'attached' });
    await mail.getByRole('navigation', { name: 'Mailboxes' }).getByRole('link', { name: 'Social' }).click(); await mail.waitForURL('**/mail/social'); await seen(rows('LinkedIn'));
    await mail.getByRole('navigation', { name: 'Mailboxes' }).getByRole('link', { name: 'Junk' }).click(); await seen(rows('CONGRATULATIONS')); assert.equal(await rows('LinkedIn').count(), 0);
  });
  await check('each row: move to Social or Junk and back; Refresh; folding the folders away', async () => {
    const rows = (t) => mail.locator('.mail-row', { hasText: t }), act = async (t, name) => { await rows(t).hover(); await rows(t).getByRole('button', { name: /^More for/ }).click(); await mail.locator('.menu').getByRole('button', { name, exact: true }).click(); };
    await at(mail, '/mail/inbox'); await act('City Library', 'Move to Social'); await seen(rows('City Library').getByText('Social', { exact: true })); await act('City Library', 'Move to Primary'); await rows('City Library').getByText('Social', { exact: true }).waitFor({ state: 'detached' });
    await act('City Library', 'Move to Junk'); await rows('City Library').waitFor({ state: 'detached' }); await at(mail, '/mail/spam'); await act('City Library', 'Not junk'); await rows('City Library').waitFor({ state: 'detached' }); await at(mail, '/mail/inbox'); await seen(rows('City Library'));
    const asked = mail.waitForResponse((r) => r.url().includes('/mail/messages?')); await mail.getByRole('button', { name: 'Refresh' }).click(); await asked;
    const wide = async () => (await mail.locator('.side').boundingBox()).width, before = await wide();
    await mail.getByRole('button', { name: 'Main menu' }).click(); assert.ok(await wide() < 100); await mail.reload(); await seen(rows('City Library')); assert.ok(await wide() < 100, 'remembered');
    await mail.getByRole('button', { name: 'Main menu' }).click(); assert.equal(await wide(), before);
  });
  await check('a long mailbox: pages back and forward, and K and J cross pages (invented messages)', async () => {
    const made = (n) => Array.from({ length: n }, (_, i) => i);
    await mail.route('**/api/mail/messages?*', async (r) => {
      const ask = new URL(r.request().url()); ask.searchParams.delete('cursor'); const real = await r.fetch({ url: ask.href }), body = await real.json(), old = new URL(r.request().url()).searchParams.has('cursor'), base = body.items[0] ?? made.base; made.base ??= base;
      const items = made(old ? 3 : 40).map((i) => ({ ...made.base, id: i || old ? `00000000-0000-4000-8000-${String(i + (old ? 40 : 0)).padStart(12, '0')}` : made.base.id, subject: `Letter ${i + (old ? 41 : 1)}` }));
      return r.fulfill({ json: { items, nextCursor: old ? null : 'older' } });
    });
    await mail.route(/\/api\/mail\/messages\/00000000-/, async (r) => { const real = await r.fetch({ url: r.request().url().replace(/00000000-[\d-]+/, made.base.id) }); return r.fulfill({ json: { ...(await real.json()), id: r.request().url().match(/00000000-[\d-]+/)[0] } }); });
    await at(mail, '/mail/archive'); const first = mail.locator('.mail-row .subject').first(), foot = mail.locator('.list-foot');
    await seen(mail.getByText('Letter 40', { exact: true })); assert.equal(await mail.locator('.mail-row').count(), 40); assert.ok(await foot.getByRole('button', { name: 'Back' }).isDisabled());
    await foot.getByRole('button', { name: 'Forward' }).click(); await seen(mail.getByText('Letter 41', { exact: true })); assert.equal(await mail.locator('.mail-row').count(), 3); assert.match(await foot.innerText(), /41–43 of 43 messages/); assert.ok(await foot.getByRole('button', { name: 'Forward' }).isDisabled());
    await mail.getByRole('button', { name: 'Newer messages' }).click(); await seen(mail.getByText('Letter 40', { exact: true })); assert.equal(await first.innerText(), 'Letter 1');
    await mail.locator('.mail-row-body').last().click(); await mail.locator('.active .subject', { hasText: 'Letter 40' }).waitFor({ state: 'attached' }); await mail.keyboard.press('j'); await mail.locator('.active .subject', { hasText: 'Letter 41' }).waitFor({ state: 'attached' });
    await mail.keyboard.press('k'); await mail.locator('.active .subject', { hasText: 'Letter 40' }).waitFor({ state: 'attached' }); 
    // Back returns to the same page and the same place in it.
    await mail.getByRole('button', { name: 'Back to Archive' }).click(); await foot.getByRole('button', { name: 'Back' }).waitFor(); const scroller = mail.locator('.list-scroll'), top = () => scroller.evaluate((e) => e.scrollTop);
    await scroller.evaluate((e) => e.scrollTo(0, 900)); const was = await top(); assert.ok(was > 500); await mail.locator('.mail-row-body', { hasText: 'Letter 18' }).click(); await seen(mail.locator('.letter h1')); await mail.getByRole('button', { name: 'Back to Archive' }).click(); await seen(foot); assert.equal(await top(), was, 'same place');
    await foot.getByRole('button', { name: 'Forward' }).click(); await mail.locator('.mail-row-body', { hasText: 'Letter 42' }).click(); await seen(mail.locator('.letter h1')); await mail.goBack(); await seen(mail.locator('.list .subject', { hasText: 'Letter 42' })); assert.match(await foot.innerText(), /41–43/, 'same page, with the browser’s own Back');
    await mail.unrouteAll({ behavior: 'wait' });
  });
  await check('search options: fields become a search and come back as fields', async () => {
    await at(mail, '/mail/inbox'); const open = () => mail.getByRole('button', { name: 'Search options' }).click(), panel = mail.getByRole('form', { name: 'Search options' });
    await open(); await panel.getByLabel('From', { exact: true }).fill('sarah lindqvist'); await panel.getByLabel('Has the words').fill('lake'); await panel.getByRole('button', { name: 'Search' }).click(); await panel.waitFor({ state: 'detached' });
    await mail.waitForFunction(() => document.querySelector('#mail-search').value); assert.equal(await mail.getByLabel('Search mail').inputValue(), 'lake from:"sarah lindqvist"'); await mail.waitForFunction(() => document.querySelectorAll('.mail-row').length === 2);
    await open(); assert.equal(await panel.getByLabel('From', { exact: true }).inputValue(), 'sarah lindqvist'); await panel.getByRole('button', { name: 'Clear' }).click(); await panel.getByLabel('Look in').selectOption('junk'); await panel.getByRole('button', { name: 'Search' }).click(); await seen(mail.locator('.mail-row', { hasText: 'CONGRATULATIONS' }));
  });
  await check('compose window: stays open beside the mail; Save draft, larger window, Discard with undo', async () => {
    await at(mail, '/mail/inbox'); await mail.locator('.fab').click(); const w = mail.locator('.composer'); await w.getByLabel('Subject').fill('Window test'); await w.getByRole('button', { name: 'Cc, Bcc' }).click(); await seen(w.getByLabel('Bcc', { exact: true }));
    await mail.locator('.mail-row-body').first().click({ position: { x: 20, y: 30 } }); await seen(mail.locator('.letter h1')); assert.equal(await w.getByLabel('Subject').inputValue(), 'Window test', 'still writing while reading');
    await w.getByRole('button', { name: 'Larger window' }).click(); assert.ok((await w.boundingBox()).width > 900); await w.getByRole('button', { name: 'Smaller window' }).click();
    await w.getByRole('button', { name: 'Save draft' }).click(); await w.waitFor({ state: 'detached' }); await seen(mail.getByText('Saved to Drafts')); await at(mail, '/mail/drafts'); await mail.locator('.mail-row', { hasText: 'Window test' }).click(); await w.getByRole('button', { name: 'Discard draft' }).click(); await mail.locator('.mail-row', { hasText: 'Window test' }).waitFor({ state: 'detached' });
    await mail.getByRole('button', { name: 'Undo' }).click(); await seen(mail.locator('.mail-row', { hasText: 'Window test' }));
  });
  await check('phone: reading and writing fill the screen, and Back returns to the same place', async () => {
    const m = await (await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, storageState: await ab.storageState() })).newPage(); watch(m, 'phone'); m.setDefaultTimeout(8000);
    const full = async (q) => { await m.waitForTimeout(250); const b = await m.locator(q).boundingBox(); assert.deepEqual([b.x, b.y, b.width, b.height].map(Math.round), [0, 0, 390, 844], q); };
    await m.goto(mail.url().replace(/\/mail\/.*/, '/mail/inbox')); await seen(m.locator('.mail-row')); const sc = m.locator('.list-scroll'); await sc.evaluate((e) => e.scrollTo(0, 700)); const was = await sc.evaluate((e) => e.scrollTop);
    await m.locator('.mail-row-body', { hasText: 'Harbour Dental' }).click(); await seen(m.locator('.letter h1')); await full('.pane'); await m.getByRole('button', { name: 'Back to Inbox' }).click(); await seen(m.locator('.fab')); assert.equal(await sc.evaluate((e) => e.scrollTop), was);
    await m.locator('.fab').click(); await seen(m.getByLabel('Subject')); await full('.composer'); await m.getByRole('button', { name: 'Draft options' }).click(); await seen(m.getByRole('button', { name: 'Save draft' })); await m.getByRole('button', { name: 'Discard draft' }).click(); await m.locator('.composer').waitFor({ state: 'detached' }); await m.context().close();
  });
  await check('Logout in the header signs out', async () => { await at(mail, '/mail/inbox'); await mail.getByRole('button', { name: 'Logout' }).click(); await mail.waitForURL('**/login'); await seen(mail.getByLabel('Password', { exact: true })); });
  })()]);

  // --- Security and several accounts in one browser ---
  if (part === 'accounts') await Promise.all([(async () => {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } }); ctx.setDefaultTimeout(8000);
  const one = await ctx.newPage(); watch(one, 'first account');
  let two, keyOne, keyTwo; const keyIn = (p) => p.url().match(/\/u\/([0-9a-f]{12})/)[1];
  await check('a second account is made without leaving the first', async () => {
    await register(one, 'Ines', 'ines.home', 'marble-otter-sunday'); await one.getByRole('button', { name: 'Open my inbox' }).click(); await one.waitForURL('**/mail/inbox'); keyOne = keyIn(one);
    await one.getByRole('button', { name: /Ines Adeyemi/ }).click(); await one.screenshot({ path: join(shots, 'switcher-one.png') });
    const link = one.getByRole('link', { name: 'Create a new account' }); await seen(link); assert.equal(await link.getAttribute('href'), '/register');
    two = await ctx.newPage(); watch(two, 'second account');
    await register(two, 'Studio', 'ines.studio', 'copper-lantern-field'); await two.getByRole('button', { name: 'Open my inbox' }).click(); await two.waitForURL('**/mail/inbox'); keyTwo = keyIn(two);
    assert.notEqual(keyOne, keyTwo);
  });
  await check('two tabs, two accounts: each keeps its own identity, mail and look', async () => {
    await one.reload(); await seen(one.getByRole('button', { name: /ines\.home@tomex\.com/ })); await seen(two.getByRole('button', { name: /ines\.studio@tomex\.com/ }));
    await at(two, '/account/appearance'); await two.getByText('Dark', { exact: true }).click(); await two.waitForTimeout(400);
    await one.reload(); await one.waitForTimeout(300); assert.equal(await one.evaluate(() => document.documentElement.dataset.theme), 'light'); assert.equal(await two.evaluate(() => document.documentElement.dataset.theme), 'dark');
    // Sent from the first tab after the second signed in more recently: it must still leave as the first account.
    await one.getByRole('button', { name: 'Compose a message' }).first().click(); await one.getByLabel('To', { exact: true }).fill('ines.studio'); await one.keyboard.press('Enter'); await one.getByLabel('Subject').fill('From home'); await one.getByRole('button', { name: 'Send', exact: true }).click();
    await at(two, '/mail/inbox'); await arrives(two, 'From home'); await two.getByText('From home').first().click(); await seen(two.locator('.letter-head', { hasText: 'ines.home@tomex.com' }));
    await at(one, '/mail/inbox'); assert.equal(await one.getByText('From home').count(), 0);
    const other = two.url().split('/').at(-1); await one.goto(`${base}/u/${keyOne}/mail/inbox/${other}`); await seen(one.getByText('This didn\'t load')); // a message of the other account
  });
  await check('the switcher moves between accounts, and an unprefixed address opens the last one used', async () => {
    await at(one, '/mail/inbox'); await one.getByRole('button', { name: /Ines Adeyemi/ }).click(); await seen(one.getByRole('link', { name: /ines\.studio/ })); await one.screenshot({ path: join(shots, 'switcher.png') });
    await one.getByRole('link', { name: /ines\.studio/ }).click(); await one.waitForURL(`**/u/${keyTwo}/mail/inbox`); await seen(one.getByRole('button', { name: /ines\.studio@tomex\.com/ }));
    await one.goto(`${base}/u/${keyOne}/mail/inbox`); await seen(one.getByRole('button', { name: /ines\.home@tomex\.com/ }));
    const p = await ctx.newPage(); await p.goto(`${base}/mail/inbox`); await p.waitForURL('**/u/*/mail/inbox'); await p.close();
  });
  await check('signing out of one leaves the other; signing out of all ends both, in every tab', async () => {
    await at(two, '/mail/inbox'); await two.getByRole('button', { name: /Studio Adeyemi/ }).click(); await two.getByRole('button', { name: 'Sign out of ines.studio' }).click();
    await two.waitForURL('**/login'); await seen(two.getByRole('link', { name: /ines\.home/ })); await two.screenshot({ path: join(shots, 'login-add-account.png') });
    await two.goto(`${base}/u/${keyTwo}/mail/inbox`); await two.waitForURL('**/login?next=*');
    await enter(two, 'ines.home', 'marble-otter-sunday'); await two.waitForURL(`**/u/${keyOne}/mail/inbox`); // "next" named the other account, so it is ignored
    await two.goto(`${base}/login`); await enter(two, 'ines.studio', 'copper-lantern-field'); await two.waitForURL(`**/u/${keyTwo}/mail/inbox`);
    await two.getByRole('button', { name: /Studio Adeyemi/ }).click(); await two.getByRole('button', { name: 'Sign out of all accounts' }).click(); await two.waitForURL('**/login'); await seen(two.getByRole('heading', { name: 'Sign in' }));
    await one.goto(`${base}/u/${keyOne}/mail/inbox`); await one.waitForURL('**/login?next=*');
  });
  })(), (async () => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } }); ctx.setDefaultTimeout(8000);
  const page = await ctx.newPage(); watch(page, 'careful');
  const inbox = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage(); watch(inbox, 'recovery inbox');
  let key = '', secret = '', codes = [];
  const link = async (subject, path) => {
    await at(inbox, '/mail/inbox'); await arrives(inbox, subject); await inbox.getByText(subject).first().click();
    return inbox.frameLocator('.body-frame').getByText(new RegExp(`/${path}#token=`)).first().innerText().then((t) => t.match(/http\S+/)[0]);
  };
  await check('two-step sign-in: set up from Security, with backup codes', async () => {
    key = await register(page, 'Careful', 'careful.one', 'marble-otter-sunday', 'sarah@tomex.com');
    await page.getByRole('button', { name: 'Open my inbox' }).click(); await page.waitForURL('**/mail/inbox'); await at(page, '/account/security');
    await page.getByRole('button', { name: 'Turn on' }).click(); await page.getByLabel('Your password').fill('marble-otter-sunday'); await page.getByRole('button', { name: 'Continue' }).click();
    await page.getByText('Can’t scan it?').click(); secret = await page.locator('details .key').innerText();
    await page.getByLabel('Code from the app').fill(totp(secret)); await page.getByRole('dialog').getByRole('button', { name: 'Turn on' }).click();
    codes = (await page.getByLabel('Backup codes', { exact: true }).innerText()).split(/\s+/); assert.equal(codes.length, 10);
    await page.getByRole('dialog').getByRole('checkbox').check(); await page.getByRole('button', { name: 'Done' }).click(); await seen(page.getByText('10 backup codes left'));
    await page.screenshot({ path: join(shots, 'security-on.png') });
  });
  await check('signing in with a backup code uses it up; new codes take the password and a code', async () => {
    await page.goto(`${base}/login`); await enter(page, 'careful.one', 'marble-otter-sunday'); await page.getByLabel('Code').fill(codes[0]); await page.getByRole('button', { name: 'Sign in', exact: true }).click(); await page.waitForURL('**/mail/inbox');
    await at(page, '/account/security'); await seen(page.getByText('9 backup codes left')); await page.getByRole('button', { name: 'Get new backup codes' }).click();
    await page.getByRole('dialog').getByLabel('Your password').fill('marble-otter-sunday'); await page.getByLabel('Code from your app').fill('000000'); await page.getByRole('button', { name: 'Replace codes' }).click(); await seen(page.locator('dialog .error, dialog .notice.bad'));
    await page.getByLabel('Code from your app').fill(codes[1]); await page.getByRole('button', { name: 'Replace codes' }).click();
    await page.getByRole('dialog').getByRole('checkbox').check(); await page.getByRole('button', { name: 'Done' }).click(); await seen(page.getByText('10 backup codes left'));
  });
  await check('lost phone: password, recovery key and recovery inbox start a wait that the account can stop', async () => {
    await signIn(inbox, 'sarah');
    await inbox.goto(await link('Confirm your recovery email', 'verify')); await inbox.getByRole('button', { name: 'Confirm this address' }).click(); await seen(inbox.getByText('Recovery email confirmed')); await signIn(inbox, 'sarah');
    const stranger = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage(); watch(stranger, 'lost phone'); stranger.setDefaultTimeout(8000);
    await stranger.goto(`${base}/login`); await enter(stranger, 'careful.one', 'marble-otter-sunday'); await stranger.getByRole('button', { name: 'Lost your phone and codes?' }).click();
    await stranger.screenshot({ path: join(shots, 'lost-phone.png') });
    await stranger.getByLabel('Recovery key').fill('AAAAA-BBBBB-CCCCC-DDDDD-EEEEE'); await stranger.getByRole('button', { name: 'Send the link' }).click(); await seen(stranger.locator('.field .error'));
    await stranger.getByLabel('Recovery key').fill(key); await stranger.getByRole('button', { name: 'Send the link' }).click(); await seen(stranger.getByText('Check your recovery inbox'));
    const start = await link('Turn off two-step sign-in?', 'two-step-off'), asked = []; stranger.on('request', (q) => asked.push(q.url()));
    await stranger.goto(start); await stranger.getByRole('button', { name: 'Start the wait' }).click(); await seen(stranger.getByText('The wait has started'));
    assert.ok(!asked.some((u) => u.includes('token')) && !stranger.url().includes('token'), 'the secret never reaches a server address or stays in the browser’s');
    await stranger.goto(`${base}/login`); await enter(stranger, 'careful.one', 'marble-otter-sunday'); await seen(stranger.getByText(/will be turned off on/)); // the password alone still opens nothing
    await at(page, '/account/security'); await page.reload(); await seen(page.getByText(/because someone asked/)); await page.screenshot({ path: join(shots, 'security-pending.png') });
    await page.getByRole('button', { name: 'Keep two-step sign-in on' }).click(); await page.getByText(/because someone asked/).waitFor({ state: 'detached' });
    await inbox.goto(await link('will be turned off', 'two-step-keep')); await inbox.getByRole('button', { name: 'Keep it on' }).click(); await seen(inbox.getByText('nothing left to cancel'));
  });
  await check('there is no administration to find', async () => {
    for (const path of ['/admin', '/setup']) { await page.goto(base + path); await seen(page.getByText('This page doesn’t exist')); }
    assert.equal((await page.request.get(`${base}/api/admin/overview`)).status(), 404);
  });
  })()]);

  // --- Every screen, five sizes, all at once ---
  if (part === 'screens') {
  const ab = await browser.newContext(), mail = await ab.newPage();
  await signIn(mail, 'david'); await signIn(mail, 'abraham'); // two accounts, so the switcher has something to show
  const u = mail.url().match(/\/u\/[0-9a-f]{12}/)[0];
  const sizes = { desktop: [1440, 900], laptop: [1180, 760], tablet: [820, 1100], phone: [390, 844], small: [340, 640] };
  const idOf = (text) => mail.evaluate(async (t) => (await (await fetch(`/api/mail/messages?q=${encodeURIComponent(t)}&a=${location.pathname.split('/')[2]}`)).json()).items[0], text);
  const lake = await idOf('packing list'), news = await idOf('glut'), slides = await idOf('Thursday draft'), held = await idOf('in:sent flat'), draft = await idOf('in:drafts pottery');
  const screens = [
    ['start', '/', null], ['register', '/register', null], ['login', '/login', null], ['login-add', '/login', 'p'], ['recover', '/recover', null], ['two-step-off', '/two-step-off#token=nothing', null], ['missing', '/nowhere', null],
    ['inbox', '/mail/inbox', 'm'], ['read', `/mail/inbox/${lake.id}`, 'm'], ['read-newsletter', `/mail/inbox/${news.id}`, 'm'], ['read-files', `/mail/inbox/${slides.id}`, 'm'], ['sent-held', `/mail/sent/${held.id}`, 'm'],
    ['compose', `/mail/drafts?compose=${draft.id}`, 'm'], ['social', '/mail/social', 'm'], ['starred', '/mail/starred', 'm'], ['sent', '/mail/sent', 'm'], ['drafts', '/mail/drafts', 'm'], ['archive', '/mail/archive', 'm'], ['spam', '/mail/spam', 'm'], ['trash', '/mail/trash', 'm'],
    ['search', '/mail/search?q=receipt', 'm'], ['search-none', '/mail/search?q=zebra', 'm'],
    ...['profile', 'security', 'organise', 'appearance', 'notifications', 'storage'].map((s) => [`account-${s}`, `/account/${s}`, 'm']), ['account-index', '/account', 'm'],
  ];
  const states = { m: await ab.storageState() };
  const runs = Object.entries(sizes).flatMap(([size, [width, height]]) => (['desktop', 'phone'].includes(size) ? [false, true] : [false]).map((dark) => ({ size, width, height, dark })));
  await Promise.all(runs.map(async ({ size, width, height, dark }) => {
      const tabs = {};
      let id = '';
      for (const [name, url, who] of screens) {
        id = `${size}${dark ? '-dark' : ''}-${name}`;
        if (!tabs[who]) {
          const c = await browser.newContext({ viewport: { width, height }, colorScheme: dark ? 'dark' : 'light', hasTouch: width < 900, isMobile: width < 500, ...(who ? { storageState: states.m } : {}) });
          tabs[who] = await c.newPage(); watch(tabs[who], () => id);
        }
        const p = tabs[who];
        await p.goto(base + (who === 'm' ? u : '') + url); await p.waitForLoadState('networkidle'); await p.waitForTimeout(150);
        const wide = await p.evaluate(() => {
          const over = document.documentElement.scrollWidth - document.documentElement.clientWidth;
          if (over <= 0) return null;
          const bad = [...document.querySelectorAll('body *')].filter((e) => e.getBoundingClientRect().right > innerWidth + 1).slice(0, 3).map((e) => e.className || e.tagName);
          return `${over}px: ${bad.join(', ')}`;
        });
        if (wide) problems.push(`${id} scrolls sideways by ${wide}`);
        const unnamed = await p.evaluate(() => [...document.querySelectorAll('button, a, input:not([type=hidden]):not([hidden]), select, textarea')].filter((e) => e.checkVisibility({ visibilityProperty: true }) && !(e.innerText?.trim() || e.getAttribute('aria-label') || e.labels?.length || e.title)).map((e) => e.outerHTML.slice(0, 120)));
        if (unnamed.length) problems.push(`${id} has unnamed controls: ${unnamed[0]}`);
        await p.screenshot({ path: join(shots, `${id}.png`) });
        if (/account-/.test(name) && !dark && ['desktop', 'phone'].includes(size)) await p.screenshot({ path: join(shots, `${id}-full.png`), fullPage: true });
      }
      for (const t of Object.values(tabs)) await t.context().close();
      console.log(`ok    all ${screens.length} screens at ${size}${dark ? ', dark' : ''}`);
  }));
  }
} finally {
  await browser.close();
  server.kill();
}
writeFileSync(join(shots, `problems-${part}.txt`), problems.join('\n'));
console.log(problems.length ? `\n${problems.length} problems:\n${[...new Set(problems)].join('\n')}` : `\n${part}: no problems found.`);
process.exit(problems.length ? 1 : 0);
