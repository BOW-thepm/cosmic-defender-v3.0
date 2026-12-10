// Phase 2.1 phone-controller tests (T29–T35, latency). Runs everything locally:
// the relay under `wrangler dev --local`, a build with VITE_RELAY_URL pointing at it,
// and Chromium contexts for the desktop and emulated phones.
//   node tests/e2e/phone.mjs            (env PHONE_ONLY=T31 to run one group)
import { createRequire } from 'node:module';
import { execSync, spawn } from 'node:child_process';
import { mkdirSync, writeFileSync, readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const require = createRequire(import.meta.url);
let chromium, devices;
try { ({ chromium, devices } = require('playwright')); } catch { ({ chromium, devices } = await import('playwright')); }

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const OUT = path.join(ROOT, 'tests/e2e/artifacts/phone');
mkdirSync(OUT, { recursive: true });
const RELAY_PORT = 8787, WEB_PORT = 4191;
const RELAY = `ws://127.0.0.1:${RELAY_PORT}`;
const WEB = `http://127.0.0.1:${WEB_PORT}`;
const DIST = 'dist-net';
const ONLY = process.env.PHONE_ONLY || '';

const results = [];
export const metrics = {};
const record = (id, name, ok, detail = '') => {
  results.push({ id, name, status: ok ? 'PASS' : 'FAIL', detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${id} ${name}${detail ? ' — ' + detail : ''}`);
};
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function until(fn, ms = 10000, step = 50) {
  const t0 = Date.now();
  for (;;) { const v = await fn(); if (v) return v; if (Date.now() - t0 > ms) return null; await sleep(step); }
}

// ── Servers ──
const procs = [];
async function up(url) { try { return (await fetch(url)).ok; } catch { return false; } }
async function startServers() {
  if (!(await up(`http://127.0.0.1:${RELAY_PORT}/v1/health`))) {
    procs.push(spawn('npx', ['wrangler', 'dev', '--local', '--port', String(RELAY_PORT)], { cwd: path.join(ROOT, 'relay'), stdio: 'ignore', detached: true }));
    if (!(await until(() => up(`http://127.0.0.1:${RELAY_PORT}/v1/health`), 60000, 300))) throw new Error('relay did not start');
  }
  const vite = path.join(ROOT, 'node_modules/vite/bin/vite.js');
  execSync(`"${process.execPath}" "${vite}" build --outDir ${DIST} --emptyOutDir --logLevel warn`, { cwd: ROOT, stdio: 'inherit', env: { ...process.env, VITE_RELAY_URL: RELAY } });
  procs.push(spawn(process.execPath, [vite, 'preview', '--outDir', DIST, '--port', String(WEB_PORT), '--strictPort', '--host', '127.0.0.1'], { cwd: ROOT, stdio: 'ignore', detached: true }));
  if (!(await until(() => up(WEB + '/'), 20000, 200))) throw new Error('preview did not start');
}
function stopServers() { for (const p of procs) { try { process.kill(-p.pid); } catch { /* gone */ } } }

// ── Browser ──
let browser;
const errors = [];
async function desktop() {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const page = await ctx.newPage();
  page.on('pageerror', e => errors.push('desktop: ' + e.message));
  await page.goto(WEB + '/');
  await page.waitForFunction(() => window.__CD__ && window.__CD__.G);
  return { ctx, page };
}
async function phone(url = WEB + '/controller.html', name = 'Pixel 7') {
  const ctx = await browser.newContext({ ...devices[name] });
  const page = await ctx.newPage();
  page.on('pageerror', e => errors.push('phone: ' + e.message));
  await page.goto(url);
  return { ctx, page };
}
const dq = (page, sel) => page.$eval(sel, el => el.textContent.trim()).catch(() => null);

/** Pair a phone with the desktop through the real UI. Returns {sasDesktop, sasPhone}. */
async function pairViaUI(d, p, { confirmPhone = true, confirmDesktop = true } = {}) {
  await d.page.evaluate(() => document.querySelector('[data-action=openPhone]').click());
  await d.page.waitForSelector('#ph-link');
  await d.page.click('#ph-link');
  const qr = await d.page.waitForSelector('#ph-qr', { timeout: 10000 });
  const url = await qr.getAttribute('data-text');
  if (!p) p = await phone(url);
  else await p.page.goto(url);
  const sasP = await (await p.page.waitForSelector('[data-test=sas]', { timeout: 10000 })).textContent();
  const sasD = await (await d.page.waitForSelector('#phone-ov [data-test=sas]', { timeout: 10000 })).textContent();
  if (confirmPhone) await p.page.click('text=IT MATCHES');
  if (confirmDesktop) await d.page.click('#phone-ov [data-test=confirm]');
  return { p, url, sasP, sasD };
}

async function connected(d, p, ms = 15000) {
  return until(async () => {
    const a = await d.page.evaluate(() => window.__NET__ && window.__NET__.holder() && window.__NET__.holder().link.path).catch(() => null);
    const b = await p.page.evaluate(() => window.__CTL__ && window.__CTL__.link() && !window.__CTL__.link().closed && window.__CTL__.link().path).catch(() => null);
    return a && b && a !== 'connecting' && b !== 'connecting' ? a : null;
  }, ms);
}

// ── Tests ──
async function T29() {
  const d = await desktop();
  const r = await pairViaUI(d);
  record('T29a', 'QR opens the controller; both screens show the same check number', r.sasP === r.sasD && /^\d{3} \d{3}$/.test(r.sasP), `${r.sasD} / ${r.sasP}`);
  const linked = await d.page.waitForSelector('text=PHONE LINKED', { timeout: 10000 }).catch(() => null);
  const path1 = await connected(d, r.p);
  record('T29b', 'Confirming on both devices links and connects', !!linked && !!path1, `path ${path1}`);
  const fragGone = await r.p.page.evaluate(() => !location.hash);
  record('T29c', 'The pairing code is removed from the phone address bar', fragGone);
  // Device identification on both sides.
  const fpD = await d.page.evaluate(() => window.__NET__.key().fingerprint);
  const fpP = await r.p.page.evaluate(() => window.__CTL__.key().fingerprint);
  await d.page.click('text=✓ DONE').catch(() => {});
  await d.page.evaluate(() => document.querySelector('[data-action=openPhone]').click());
  const listFp = await (await d.page.waitForSelector('#phone-ov [data-test=peer-fp]')).textContent();
  const listPlat = await dq(d.page, '#phone-ov .ph-dev-p');
  record('T29d', 'Paired-device list shows name, platform and key fingerprint', listFp === fpP && /Android/.test(listPlat || ''), `${listPlat} ${listFp}`);
  // Remembered pairing: reload both, no QR.
  await d.page.reload(); await d.page.waitForFunction(() => window.__CD__);
  await r.p.page.goto(WEB + '/controller.html');
  const again = await connected(d, r.p, 20000);
  record('T29e', 'Remembered pairing reconnects after reloading both pages (no QR)', !!again, `path ${again}`);
  return { d, p: r.p, fpD };
}

async function main() {
  await startServers();
  browser = await chromium.launch({ args: ['--disable-features=WebRtcHideLocalIpsWithMdns'] });
  try {
    await T29();
  } finally {
    await browser.close();
    stopServers();
  }
  if (errors.length) record('T35x', 'No page errors on desktop or phone', false, errors.slice(0, 5).join(' | '));
  writeFileSync(path.join(OUT, 'results.json'), JSON.stringify({ results, metrics }, null, 2));
  const fail = results.filter(r => r.status === 'FAIL').length;
  console.log(`\n${results.length - fail} pass, ${fail} fail`);
  process.exitCode = fail ? 1 : 0;
}
main().catch(e => { console.error(e); stopServers(); process.exit(2); });
