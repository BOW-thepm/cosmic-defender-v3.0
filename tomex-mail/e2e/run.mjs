/**
 * Browser checks against a freshly seeded server: whole journeys first, then every screen at five sizes.
 * Usage: npm run build && npm run e2e        Screenshots land in e2e/shots.
 * The two halves share nothing, so they run at the same time: `node e2e/run.mjs journeys` or `screens` runs one.
 */
import { spawn, spawnSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const { chromium } = createRequire(import.meta.url)('playwright');
const root = resolve(import.meta.dirname, '..');
const shots = join(root, 'e2e/shots');
const part = process.argv[2];
if (!part) {
  rmSync(shots, { recursive: true, force: true });
  const codes = await Promise.all(['journeys', 'screens'].map((p) => new Promise((ok) => spawn('node', [import.meta.filename, p], { stdio: 'inherit' }).on('exit', ok))));
  process.exit(Math.max(...codes));
}
mkdirSync(shots, { recursive: true });
const PORT = part === 'journeys' ? 4101 : 4102, base = `http://localhost:${PORT}`, PASSWORD = 'harbour-lantern-42';
const env = { ...process.env, DATA_DIR: mkdtempSync(join(tmpdir(), 'tomex-e2e-')), PORT: String(PORT), DEMO_PASSWORD: PASSWORD, DATABASE_URL: '', OUTBOUND_SMTP_URL: '' };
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
const signIn = async (page, user) => {
  await page.goto(`${base}/login`);
  await page.getByLabel('Tomex address').fill(user);
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.waitForURL('**/mail/inbox');
};
/** Reloads until mail lands, rather than sitting through the 15-second poll. */
const arrives = async (page, subject) => { for (let i = 0; i < 16; i++) { await page.goto(`${base}/mail/inbox`); if (await page.locator('.subject', { hasText: subject }).first().waitFor({ timeout: 1000 }).then(() => true, () => false)) return; } throw new Error(`${subject} never arrived`); };
const seen = (loc) => loc.first().waitFor({ state: 'visible', timeout: 8000 });

try {
  // --- Journeys ---
  if (part === 'journeys') await Promise.all([(async () => {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  ctx.setDefaultTimeout(8000);
  const page = await ctx.newPage(); watch(page, 'ruth');
  let key = '';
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
    key = await page.getByLabel('Recovery key', { exact: true }).innerText();
    assert.match(key, /^([A-Z0-9]{5}-){4}[A-Z0-9]{5}$/);
    await page.screenshot({ path: join(shots, 'register-done.png') });
    await page.getByRole('button', { name: 'Open my inbox' }).click();
    await seen(page.getByText('Save the key and tick the box to continue.'));
    await page.getByRole('checkbox').check();
    await page.getByRole('button', { name: 'Open my inbox' }).click();
    await page.waitForURL('**/mail/inbox');
    await seen(page.getByText('Welcome to Tomex, Ruth'));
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
  await check('members are kept out of the control panel', async () => {
    await mail.goto(`${base}/admin`);
    await seen(mail.getByText('You don’t have access to this'));
  });
  })(), (async () => {
  const am = await browser.newContext({ viewport: { width: 1440, height: 900 } }); am.setDefaultTimeout(8000);
  const admin = await am.newPage(); watch(admin, 'amara');
  await check('owner: find, suspend and restore an account', async () => {
    await signIn(admin, 'amara');
    await admin.goto(`${base}/admin/accounts`);
    await admin.getByLabel('Search by name or address').fill('tomas');
    await admin.getByRole('link', { name: /Tomas Reyes/ }).click();
    await admin.getByRole('button', { name: 'Suspend account' }).click();
    await admin.getByLabel('Reason for suspending').fill('Three harassment reports');
    await admin.screenshot({ path: join(shots, 'admin-suspend.png') });
    await admin.getByRole('button', { name: 'Suspend account' }).click();
    await seen(admin.getByText('Suspended: Three harassment reports'));
    await admin.getByRole('button', { name: 'Restore account' }).click();
    await seen(admin.getByRole('button', { name: 'Suspend account' }));
  });

  })()]);

  // --- Every screen, five sizes, all at once ---
  if (part === 'screens') {
  const ab = await browser.newContext(), am = await browser.newContext();
  const mail = await ab.newPage(), admin = await am.newPage();
  await Promise.all([signIn(mail, 'abraham'), signIn(admin, 'amara')]);
  const sizes = { desktop: [1440, 900], laptop: [1180, 760], tablet: [820, 1100], phone: [390, 844], small: [340, 640] };
  const idOf = (text) => mail.evaluate(async (t) => (await (await fetch(`/api/mail/messages?q=${encodeURIComponent(t)}`)).json()).items[0], text);
  const lake = await idOf('packing list'), news = await idOf('glut'), slides = await idOf('Thursday draft'), held = await idOf('in:sent flat'), draft = await idOf('in:drafts pottery');
  const screens = [
    ['landing', '/', null], ['login', '/login', null], ['register', '/register', null], ['recover', '/recover', null], ['terms', '/terms', null], ['missing', '/nowhere', null],
    ['inbox', '/mail/inbox', 'm'], ['read', `/mail/inbox/${lake.id}`, 'm'], ['read-newsletter', `/mail/inbox/${news.id}`, 'm'], ['read-files', `/mail/inbox/${slides.id}`, 'm'], ['sent-held', `/mail/sent/${held.id}`, 'm'],
    ['compose', `/mail/drafts?compose=${draft.id}`, 'm'], ['starred', '/mail/starred', 'm'], ['sent', '/mail/sent', 'm'], ['drafts', '/mail/drafts', 'm'], ['archive', '/mail/archive', 'm'], ['spam', '/mail/spam', 'm'], ['trash', '/mail/trash', 'm'],
    ['search', '/mail/search?q=receipt', 'm'], ['search-none', '/mail/search?q=zebra', 'm'],
    ...['profile', 'security', 'organise', 'appearance', 'storage', 'plan'].map((s) => [`account-${s}`, `/account/${s}`, 'm']), ['account-index', '/account', 'm'],
    ...['overview', 'accounts', 'reports', 'delivery', 'domain', 'settings', 'audit'].map((s) => [`admin-${s}`, `/admin/${s}`, 'a']),
  ];
  const states = { m: await ab.storageState(), a: await am.storageState() };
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
        if (/landing|account-|admin-/.test(name) && !dark && ['desktop', 'phone'].includes(size)) await p.screenshot({ path: join(shots, `${id}-full.png`), fullPage: true });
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
