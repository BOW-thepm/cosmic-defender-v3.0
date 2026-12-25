/**
 * Browser checks against a freshly seeded server: whole journeys first, then every screen at five sizes.
 * Usage: npm run build && npm run e2e        Screenshots land in e2e/shots.
 * The parts share nothing, so they run at the same time: `node e2e/run.mjs journeys`, `screens` or `public` runs one.
 * "public" turns PUBLIC_SERVICE on, to prove that sign-up and the public pages still work when they are wanted.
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
  const codes = await Promise.all(['journeys', 'screens', 'public'].map((p) => new Promise((ok) => spawn('node', [import.meta.filename, p], { stdio: 'inherit' }).on('exit', ok))));
  process.exit(Math.max(...codes));
}
mkdirSync(shots, { recursive: true });
const PORT = { journeys: 4101, screens: 4102, public: 4103 }[part], base = `http://localhost:${PORT}`, PASSWORD = 'harbour-lantern-42', TWO_STEP = 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP';
const env = { ...process.env, DATA_DIR: mkdtempSync(join(tmpdir(), 'tomex-e2e-')), PORT: String(PORT), DEMO_PASSWORD: PASSWORD, DEMO_TWO_STEP_KEY: TWO_STEP, PUBLIC_SERVICE: String(part === 'public'), APP_ORIGIN: `http://localhost:${PORT}`, DATABASE_URL: '', OUTBOUND_SMTP_URL: '' };
delete env.DATABASE_URL; delete env.OUTBOUND_SMTP_URL;
const seeded = spawnSync('node', ['server/src/seed.ts'], { cwd: root, env, encoding: 'utf8' });
assert.equal(seeded.status, 0, seeded.stderr);
// The embedded database allows one process at a time, so the command line goes first.
const made = part === 'public' ? null : spawnSync('node', ['server/src/admin-cli.ts', 'create', 'from.shell', '--holder', 'Shell Holder', '--contact', 'shell@staff.example', '--purpose', 'Checking the command line', '--role', 'member'], { cwd: root, env, encoding: 'utf8' });
if (made) assert.equal(made.status, 0, made.stderr);
const setupLink = made?.stdout.match(/http\S+\/setup#token=\S+/)?.[0];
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
const signIn = async (page, user, twoStep = true) => {
  await page.goto(`${base}/login`);
  await page.getByLabel('Tomex address').fill(user);
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  if (part !== 'public' && twoStep) { await page.getByLabel('Code').fill(totp(TWO_STEP, user)); await page.getByRole('button', { name: 'Sign in' }).click(); }
  await page.waitForURL(twoStep ? '**/mail/inbox' : '**/two-step');
};
/** From a setup link to an open inbox, the way a new holder does it. */
const setUp = async (page, link, password, shot) => {
  await page.goto(link);
  await page.getByLabel('Password', { exact: true }).fill(password); await page.getByLabel('Type it again').fill('something-else-here');
  if (shot) await page.screenshot({ path: join(shots, 'setup-password.png') });
  await page.getByRole('button', { name: 'Save password' }).click(); await seen(page.getByText('These passwords don’t match.'));
  await page.getByLabel('Type it again').fill(password);
  await page.getByRole('button', { name: 'Save password' }).click();
  await seen(page.getByText('Save your recovery key'));
  const key = await page.getByLabel('Recovery key', { exact: true }).innerText();
  assert.match(key, /^([A-Z0-9]{5}-){4}[A-Z0-9]{5}$/);
  if (shot) await page.screenshot({ path: join(shots, 'setup-key.png') });
  await page.getByRole('button', { name: 'Set up two-step sign-in' }).click(); await seen(page.getByText('Save my recovery key and tick the box to continue.'));
  await page.getByRole('checkbox').check(); await page.getByRole('button', { name: 'Set up two-step sign-in' }).click();
  await page.waitForURL('**/two-step');
  await page.goto(`${base}/mail/inbox`); await page.waitForURL('**/two-step'); // mail stays shut until it's done
  await page.getByRole('button', { name: 'I have an app ready' }).click();
  await page.getByText('Can’t scan it?').click();
  const secret = await page.locator('details .key').innerText();
  if (shot) await page.screenshot({ path: join(shots, 'setup-two-step.png') });
  await page.getByLabel('Code from the app').fill(totp(secret)); await page.getByRole('button', { name: 'Turn on' }).click();
  await seen(page.getByText('These backup codes get you in without your phone.'));
  await page.getByRole('checkbox').check(); await page.getByRole('button', { name: 'Continue' }).click();
  await page.waitForURL('**/mail/inbox');
  return { key, secret };
};
/** Reloads until mail lands, rather than sitting through the 15-second poll. */
const arrives = async (page, subject) => { for (let i = 0; i < 16; i++) { await page.goto(`${base}/mail/inbox`); if (await page.locator('.subject', { hasText: subject }).first().waitFor({ timeout: 1000 }).then(() => true, () => false)) return; } throw new Error(`${subject} never arrived`); };
const seen = (loc) => loc.first().waitFor({ state: 'visible', timeout: 8000 });

try {
  // --- Journeys ---
  let handOver; const ruthLink = new Promise((r) => { handOver = r; });
  if (part === 'journeys') await Promise.all([(async () => {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  ctx.setDefaultTimeout(8000);
  const page = await ctx.newPage(); watch(page, 'ruth');
  let key = '', secret = '';
  await check('an administrator creates a mailbox; its holder sets the password and two-step sign-in', async () => {
    ({ key, secret } = await setUp(page, await ruthLink, 'marble-otter-sunday', true));
    await page.goto(await ruthLink); await seen(page.getByText('This link doesn’t work'));
    await page.goto(`${base}/mail/inbox`); await seen(page.getByText('Two-step sign-in is on'));
  });
  const other = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage(); watch(other, 'david');
  await check('compose: recipient chips, formatting, attachment, outside notice, undo, then real delivery', async () => {
    await page.getByRole('button', { name: 'Write a message' }).click();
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
    await page.goto(`${base}/mail/sent`);
    await page.getByText('Hello from Ruth').first().click();
    await page.getByText('Delivery status').click();
    await seen(page.getByText('Delivered', { exact: true }));
    await arrives(page, 'Re: Hello from Ruth');
  });
  await check('reload mid-draft keeps the text; closing an empty draft leaves nothing behind', async () => {
    await page.getByRole('button', { name: 'Write a message' }).click();
    await page.getByLabel('Subject').fill('Half a thought');
    await page.waitForTimeout(1200); await page.getByText('Saved to drafts').waitFor();
    await page.reload(); await page.getByLabel('Subject').waitFor();
    assert.equal(await page.getByLabel('Subject').inputValue(), 'Half a thought');
    await page.getByRole('button', { name: 'Discard draft' }).click();
    await page.getByRole('button', { name: 'Write a message' }).click();
    await page.getByRole('button', { name: 'Save and close' }).click();
    await page.waitForTimeout(600);
    await page.goto(`${base}/mail/drafts`);
    await seen(page.getByText('No drafts'));
  });
  await check('recovery key resets the password', async () => {
    await page.getByRole('button', { name: /Ruth Adeyemi/ }).click();
    await page.getByRole('button', { name: 'Sign out' }).click();
    await page.waitForURL('**/login');
    await page.getByRole('link', { name: 'Forgot your password?' }).click(); await seen(page.getByRole('heading', { name: 'Get back into your account' }));
    await page.getByLabel('Tomex address').fill('ruth.adeyemi'); await page.getByLabel('Recovery key', { exact: true }).last().fill(key);
    await page.getByLabel('New password').fill('violet-harbour-train');
    await page.getByRole('button', { name: 'Change password' }).click();
    await seen(page.getByText('Your password is changed'));
    await page.getByRole('link', { name: 'Sign in' }).click(); await page.getByLabel('Tomex address').fill('ruth.adeyemi'); await page.getByLabel('Password', { exact: true }).fill('violet-harbour-train');
    await page.getByRole('button', { name: 'Sign in' }).click(); await page.getByLabel('Code').fill(totp(secret)); await page.getByRole('button', { name: 'Sign in' }).click();
    await page.waitForURL('**/mail/inbox');
  });
  await check('moving two-step sign-in to a new phone needs the password and an old code', async () => {
    await page.goto(`${base}/account/security`);
    await page.getByRole('button', { name: 'Move to a new phone' }).click();
    await page.getByLabel('Your password').fill('violet-harbour-train'); await page.getByLabel('Code from your old phone').fill('000000');
    await page.getByRole('button', { name: 'Continue' }).click(); await seen(page.locator('dialog .error, dialog .notice.bad'));
    await page.getByLabel('Code from your old phone').fill(totp(secret)); await page.getByRole('button', { name: 'Continue' }).click();
    await page.waitForURL('**/two-step');
  });

  })(), (async () => {
  const ab = await browser.newContext({ viewport: { width: 1440, height: 900 } }); ab.setDefaultTimeout(8000);
  const mail = await ab.newPage(); watch(mail, 'abraham');
  await check('inbox: search, star, bulk select, archive with undo, label', async () => {
    await signIn(mail, 'abraham');
    await mail.getByLabel('Search mail').fill('from:sarah lake'); await mail.keyboard.press('Enter'); await mail.waitForURL('**/search?q=*'); await mail.waitForTimeout(500);
    await seen(mail.locator('.mail-row', { hasText: 'lake' }));
    assert.equal(await mail.locator('.mail-row').count(), 2);
    await mail.goto(`${base}/mail/inbox`);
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
    await mail.getByRole('button', { name: 'Save and close' }).click(); await seen(mail.locator('.letter h1'));
    await mail.keyboard.press('Escape'); await seen(mail.locator('.rest'));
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
  await check('nothing public or commercial is on show', async () => {
    const stranger = await (await browser.newContext()).newPage(); watch(stranger, 'stranger');
    for (const path of ['/', '/register', '/terms', '/privacy']) { await stranger.goto(base + path); await stranger.waitForURL('**/login'); }
    await seen(stranger.getByText('Mailboxes are created by your Tomex administrator.'));
    assert.equal(await stranger.getByText('Create an account').count(), 0);
    assert.equal((await stranger.request.get(`${base}/api/auth/username?u=abraham`)).status(), 404);
    await mail.goto(`${base}/account`);
    for (const word of ['Plan', 'Premium', 'Close account']) assert.equal(await mail.getByText(word, { exact: true }).count(), 0, word);
    await mail.goto(`${base}/account/plan`); await seen(mail.getByRole('heading', { name: 'Profile' }));
  });
  await check('members are kept out of the control panel', async () => {
    await mail.goto(`${base}/admin`);
    await seen(mail.getByText('You don’t have access to this'));
  });
  })(), (async () => {
  const am = await browser.newContext({ viewport: { width: 1440, height: 900 } }); am.setDefaultTimeout(8000);
  const admin = await am.newPage(); watch(admin, 'amara');
  await check('owner: creates a mailbox and is given its link once', async () => {
    try {
      await signIn(admin, 'amara');
      await admin.goto(`${base}/admin/accounts`);
      await admin.getByRole('button', { name: 'Create mailbox' }).click();
      const form = admin.getByRole('dialog');
      await form.getByLabel('Address').fill('abraham'); await form.getByLabel('Holder’s full name').fill('Ruth Adeyemi'); await form.getByLabel('Holder’s own email').fill('ruth@staff.example'); await form.getByLabel('What it’s for').fill('Claude account for the pilot');
      await form.getByRole('button', { name: 'Create mailbox' }).click(); await seen(form.getByText(/is taken/));
      await form.getByLabel('Address').fill('ruth.adeyemi');
      await admin.screenshot({ path: join(shots, 'admin-create.png') });
      await form.getByRole('button', { name: 'Create mailbox' }).click();
      await seen(admin.getByText('ruth.adeyemi@tomex.com is ready'));
      await admin.screenshot({ path: join(shots, 'admin-link.png') });
      handOver(await admin.getByLabel('Setup link').innerText());
      await admin.getByRole('button', { name: 'Done' }).click();
    } finally { handOver('about:blank'); }
  });
  const openPanel = async (who) => { await admin.goto(`${base}/admin/accounts?q=${who}`); await admin.getByRole('link', { name: new RegExp(who) }).click(); await admin.getByRole('dialog').getByText('What it’s for').waitFor(); };
  const move = async (button, confirm, reason) => { await admin.getByRole('button', { name: button, exact: true }).click(); await admin.getByLabel('Reason').fill(reason); await admin.getByRole('button', { name: confirm }).click(); };
  await check('owner: suspend signs the holder out, restore lets them back, deactivate and archive close it', async () => {
    const tomas = await (await browser.newContext()).newPage(); watch(tomas, 'tomas'); await signIn(tomas, 'tomas');
    await openPanel('tomas');
    await admin.getByRole('button', { name: 'Suspend', exact: true }).click(); await admin.getByLabel('Reason').fill('On leave');
    await admin.screenshot({ path: join(shots, 'admin-suspend.png') });
    await admin.getByRole('button', { name: 'Suspend mailbox' }).click(); await seen(admin.getByText(/^Suspended .*: On leave/));
    await tomas.goto(`${base}/mail/inbox`); await tomas.waitForURL('**/login**');
    await move('Restore', 'Restore mailbox', 'Back at work'); await seen(admin.getByRole('button', { name: 'Suspend', exact: true }));
    await move('Deactivate', 'Deactivate mailbox', 'Project ended'); await seen(admin.getByText(/^Deactivated .*: Project ended/));
    await move('Archive', 'Archive mailbox', 'Kept for records'); await seen(admin.getByText(/^Archived .*: Kept for records/));
    assert.equal(await admin.getByRole('button', { name: 'Restore', exact: true }).count(), 0, 'an archive opens only by assigning a holder');
  });
  await check('owner: reassigns a mailbox and its whole history is on record', async () => {
    await openPanel('mei');
    await admin.getByRole('button', { name: 'Reassign' }).click();
    await admin.getByRole('button', { name: 'Reassign mailbox' }).click(); await seen(admin.getByText('Choose what happens to the mail already in this mailbox.'));
    await admin.getByLabel(/^Hand it over/).check();
    await admin.getByLabel('Your own password').fill('not-the-password'); await admin.getByLabel('Holder’s full name').fill('Hana Mori'); await admin.getByLabel('Holder’s own email').fill('hana@staff.example'); await admin.getByLabel('Reason').fill('Mei moved to sales');
    await admin.screenshot({ path: join(shots, 'admin-reassign.png') });
    await admin.getByRole('button', { name: 'Reassign mailbox' }).click(); await seen(admin.getByText('That isn’t your current password.').or(admin.getByText("That isn't your current password.")));
    await admin.getByLabel('Your own password').fill(PASSWORD);
    await admin.getByRole('button', { name: 'Reassign mailbox' }).click(); await seen(admin.getByText('To hand over the existing mail, type mei@tomex.com.'));
    await admin.getByLabel('Type mei@tomex.com to confirm').fill('mei@tomex.com');
    await admin.getByRole('button', { name: 'Reassign mailbox' }).click(); await seen(admin.getByText('tell them yourself that their access has ended'));
    const link = await admin.getByLabel('Setup link').innerText();
    await admin.getByRole('button', { name: 'Done' }).click();
    await seen(admin.getByText('Held by Hana Mori')); await admin.getByText('Holders', { exact: true }).click();
    await seen(admin.getByText('Ines Duarte')); await seen(admin.getByText(/Ended by amara@tomex.com: Mei moved to sales/));
    await admin.screenshot({ path: join(shots, 'admin-history.png') });
    const hana = await (await browser.newContext()).newPage(); watch(hana, 'hana'); await setUp(hana, link, 'lantern-bicycle-rain');
  });
  await check('owner: gives an address a fresh start, and the old mail is archived where the new holder can’t see it', async () => {
    await openPanel('kwame');
    await admin.getByRole('button', { name: 'Reassign' }).click(); await admin.getByLabel(/^Archive it and start empty/).check();
    await admin.getByLabel('Holder’s full name').fill('Lena Fischer'); await admin.getByLabel('Holder’s own email').fill('lena@staff.example'); await admin.getByLabel('Reason').fill('Kwame left the company'); await admin.getByLabel('Your own password').fill(PASSWORD);
    await admin.screenshot({ path: join(shots, 'admin-reassign-fresh.png') });
    await admin.getByRole('button', { name: 'Reassign mailbox' }).click(); await seen(admin.getByText('kwame.archive1@tomex.com'));
    await admin.screenshot({ path: join(shots, 'admin-fresh-done.png') });
    const link = await admin.getByLabel('Setup link').innerText(); await admin.getByRole('button', { name: 'Done' }).click();
    await seen(admin.getByText('Held by Lena Fischer')); await admin.getByRole('link', { name: 'kwame.archive1@tomex.com', exact: true }).click();
    await seen(admin.getByText('This archive holds the earlier mail of')); await admin.screenshot({ path: join(shots, 'admin-archive.png') });
    const lena = await (await browser.newContext()).newPage(); watch(lena, 'lena');
    const asked = []; lena.on('request', (r) => asked.push(r.url()));
    await setUp(lena, link, 'lantern-bicycle-rain');
    assert.ok(!asked.some((u) => u.includes('token')), 'the secret is never part of an address the server sees'); assert.ok(!lena.url().includes('token'));
    await lena.goBack().catch(() => {}); assert.ok(!lena.url().includes('token'), 'nor left in the browser’s history');
    await lena.goto(`${base}/mail/inbox`); await lena.waitForTimeout(500); assert.equal(await lena.locator('.mail-row').count(), 1, 'only the two-step notice');
  });
  await check('owner: is warned while there is only one, and makes a second', async () => {
    await admin.goto(`${base}/admin`); await seen(admin.getByText(/Only one owner could recover Tomex|No owner is fully set up/)); await admin.screenshot({ path: join(shots, 'admin-one-owner.png') });
    await openPanel('sarah'); await admin.getByLabel('Role').selectOption('owner'); await seen(admin.getByText(/An owner can reassign any mailbox/));
    await admin.screenshot({ path: join(shots, 'admin-make-owner.png') });
    await admin.getByLabel('Your own password').fill(PASSWORD); await admin.getByRole('button', { name: 'Change role' }).click();
    await admin.getByRole('button', { name: 'Change role' }).waitFor({ state: 'detached' });
    await admin.goto(`${base}/admin`); await seen(admin.getByText('Owners ready to recover Tomex')); assert.equal(await admin.getByText('Only one owner could recover Tomex').count(), 0);
  });
  await check('owner: the activity log can be searched and exported, and trusted senders managed', async () => {
    await admin.goto(`${base}/admin/audit`); await admin.getByLabel(/^Search by person/).fill('Mei moved to sales');
    await seen(admin.locator('tbody tr', { hasText: 'Reassigned mailbox' })); await admin.waitForTimeout(400); assert.equal(await admin.locator('tbody tr').count(), 1);
    const [file] = await Promise.all([admin.waitForEvent('download'), admin.getByRole('button', { name: 'Export' }).click()]);
    assert.match(file.suggestedFilename(), /^tomex-activity-.*\.csv$/);
    await admin.goto(`${base}/admin/trusted`);
    await admin.getByLabel('Domain or full address').fill('gmail.com'); await admin.getByLabel('Why you trust it').fill('Everyone'); await admin.getByRole('button', { name: 'Trust sender' }).click(); await seen(admin.locator('.field .error'));
    await admin.getByLabel('Domain or full address').fill('mail.supplier.example'); await admin.getByRole('button', { name: 'Trust sender' }).click();
    await seen(admin.getByText('mail.supplier.example', { exact: true })); await admin.locator('li', { hasText: 'mail.supplier.example' }).getByRole('button', { name: 'Remove' }).click();
    await admin.getByRole('button', { name: 'Stop trusting' }).click(); await admin.getByText('mail.supplier.example', { exact: true }).waitFor({ state: 'detached' });
  });

  })()]);

  if (part === 'public') {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } }); ctx.setDefaultTimeout(8000);
  const page = await ctx.newPage(); watch(page, 'ruth');
  await check('landing: live availability and claiming carries the name over', async () => {
    await page.goto(base);
    await page.getByLabel('Choose your address').fill('abraham');
    await seen(page.getByText('abraham@tomex.com is taken.'));
    await page.getByLabel('Choose your address').fill('ruth.adeyemi');
    await seen(page.getByText('ruth.adeyemi@tomex.com is available.'));
    await page.waitForTimeout(400);
    await page.screenshot({ path: join(shots, 'landing-claimed.png') });
    await page.getByRole('button', { name: 'Claim it' }).click();
    await page.waitForURL('**/register?u=ruth.adeyemi');
  });
  await check('registration: every step, with validation', async () => {
    await page.getByRole('button', { name: 'Continue' }).click();
    await seen(page.getByText('Enter your first name.'));
    await page.getByLabel('First name').fill('Ruth'); await page.getByLabel('Last name').fill('Adeyemi');
    await page.getByRole('button', { name: 'Continue' }).click();
    await page.getByLabel('Username').fill('security');
    await seen(page.getByText('This address is reserved for Tomex.'));
    await page.getByLabel('Username').fill('ruth.adeyemi');
    await seen(page.getByText('ruth.adeyemi@tomex.com is available.'));
    await page.screenshot({ path: join(shots, 'register-address.png') });
    await page.getByRole('button', { name: 'Continue' }).click();
    await page.getByLabel('Password', { exact: true }).fill('marble-otter-sunday'); await page.getByLabel('Type it again').fill('marble-otter-sundae');
    await page.getByRole('button', { name: 'Continue' }).click();
    await seen(page.getByText("These passwords don't match."));
    await page.getByLabel('Type it again').fill('marble-otter-sunday');
    await page.getByRole('button', { name: 'Continue' }).click();
    await page.getByRole('button', { name: 'Create account' }).click();
    await seen(page.getByText('Accept the terms and privacy policy to continue.'));
    await page.getByRole('checkbox').check();
    await page.getByRole('button', { name: 'Create account' }).click();
    await seen(page.getByText('ruth.adeyemi@tomex.com is yours'));
    assert.match(await page.getByLabel('Recovery key', { exact: true }).innerText(), /^([A-Z0-9]{5}-){4}[A-Z0-9]{5}$/);
    await page.screenshot({ path: join(shots, 'register-done.png') });
    await page.getByRole('button', { name: 'Open my inbox' }).click();
    await seen(page.getByText('Save the key and tick the box to continue.'));
    await page.getByRole('checkbox').check();
    await page.getByRole('button', { name: 'Open my inbox' }).click();
    await page.waitForURL('**/mail/inbox');
    await seen(page.getByText('Welcome to Tomex, Ruth'));
  });
  await check('public mode: plans, terms, privacy and closing an account are back', async () => {
    await page.goto(`${base}/account/plan`); await seen(page.getByText('Your plan')); await page.goto(`${base}/account/profile`); await seen(page.getByRole('button', { name: 'Close my account' }));
    for (const path of ['/terms', '/privacy']) { await page.goto(base + path); await seen(page.locator('.legal h1')); }
  });
  }

  // --- Every screen, five sizes, all at once ---
  if (part === 'screens') {
  const ab = await browser.newContext(), am = await browser.newContext(), nc = await browser.newContext();
  const mail = await ab.newPage(), admin = await am.newPage();
  await Promise.all([signIn(mail, 'abraham'), signIn(admin, 'amara'), signIn(await nc.newPage(), 'noor', false)]);
  const box = (q) => admin.evaluate(async (x) => (await (await fetch(`/api/admin/users?q=${x}`)).json()).users[0].id, q);
  const [mei, kwame, joseph] = await Promise.all(['mei', 'kwame', 'joseph'].map(box));
  const sizes = { desktop: [1440, 900], laptop: [1180, 760], tablet: [820, 1100], phone: [390, 844], small: [340, 640] };
  const idOf = (text) => mail.evaluate(async (t) => (await (await fetch(`/api/mail/messages?q=${encodeURIComponent(t)}`)).json()).items[0], text);
  const lake = await idOf('packing list'), news = await idOf('glut'), slides = await idOf('Thursday draft'), held = await idOf('in:sent flat'), draft = await idOf('in:drafts pottery');
  const screens = [
    ['login', '/login', null], ['recover', '/recover', null], ['setup', setupLink.replace(base, ''), null], ['setup-expired', '/setup#token=nothing', null], ['two-step', '/two-step', 'n'], ['missing', '/nowhere', null],
    ['inbox', '/mail/inbox', 'm'], ['read', `/mail/inbox/${lake.id}`, 'm'], ['read-newsletter', `/mail/inbox/${news.id}`, 'm'], ['read-files', `/mail/inbox/${slides.id}`, 'm'], ['sent-held', `/mail/sent/${held.id}`, 'm'],
    ['compose', `/mail/drafts?compose=${draft.id}`, 'm'], ['starred', '/mail/starred', 'm'], ['sent', '/mail/sent', 'm'], ['drafts', '/mail/drafts', 'm'], ['archive', '/mail/archive', 'm'], ['spam', '/mail/spam', 'm'], ['trash', '/mail/trash', 'm'],
    ['search', '/mail/search?q=receipt', 'm'], ['search-none', '/mail/search?q=zebra', 'm'],
    ...['profile', 'security', 'organise', 'appearance', 'storage'].map((s) => [`account-${s}`, `/account/${s}`, 'm']), ['account-index', '/account', 'm'],
    ...['overview', 'accounts', 'reports', 'delivery', 'trusted', 'domain', 'settings', 'audit'].map((s) => [`admin-${s}`, `/admin/${s}`, 'a']),
    ['admin-panel', `/admin/accounts/${mei}`, 'a'], ['admin-panel-deactivated', `/admin/accounts/${kwame}`, 'a'], ['admin-panel-setup', `/admin/accounts/${joseph}`, 'a'],
  ];
  const states = { m: await ab.storageState(), a: await am.storageState(), n: await nc.storageState() };
  const runs = Object.entries(sizes).flatMap(([size, [width, height]]) => (['desktop', 'phone'].includes(size) ? [false, true] : [false]).map((dark) => ({ size, width, height, dark })));
  await Promise.all(runs.map(async ({ size, width, height, dark }) => {
      const tabs = {};
      let id = '';
      for (const [name, url, who] of screens) {
        id = `${size}${dark ? '-dark' : ''}-${name}`;
        if (!tabs[who]) {
          const c = await browser.newContext({ viewport: { width, height }, colorScheme: dark ? 'dark' : 'light', hasTouch: width < 900, isMobile: width < 500, ...(who ? { storageState: states[who] } : {}) });
          tabs[who] = await c.newPage(); watch(tabs[who], () => id);
        }
        const p = tabs[who];
        await p.goto(base + url); await p.waitForLoadState('networkidle'); await p.waitForTimeout(150);
        const wide = await p.evaluate(() => {
          const over = document.documentElement.scrollWidth - document.documentElement.clientWidth;
          if (over <= 0) return null;
          const bad = [...document.querySelectorAll('body *')].filter((e) => e.getBoundingClientRect().right > innerWidth + 1).slice(0, 3).map((e) => e.className || e.tagName);
          return `${over}px: ${bad.join(', ')}`;
        });
        if (wide) problems.push(`${id} scrolls sideways by ${wide}`);
        const unnamed = await p.evaluate(() => [...document.querySelectorAll('button, a, input:not([type=hidden]):not([hidden]), select, textarea')].filter((e) => e.checkVisibility() && !(e.innerText?.trim() || e.getAttribute('aria-label') || e.labels?.length || e.title)).map((e) => e.outerHTML.slice(0, 120)));
        if (unnamed.length) problems.push(`${id} has unnamed controls: ${unnamed[0]}`);
        await p.screenshot({ path: join(shots, `${id}.png`) });
        if (/account-|admin-/.test(name) && !dark && ['desktop', 'phone'].includes(size)) await p.screenshot({ path: join(shots, `${id}-full.png`), fullPage: true });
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
