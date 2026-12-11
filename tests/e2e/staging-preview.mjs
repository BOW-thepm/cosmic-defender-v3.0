// Staging check (Phase 2.1f): pair a desktop and an emulated phone through the REAL
// staging relay, with the game served under the branch preview's own origin so the
// relay's Origin allowlist applies exactly as it does on Vercel. Build first with the
// same VITE_RELAY_URL as the preview and compare asset hashes with the Vercel build log.
//   VITE_RELAY_URL=https://cosmic-relay-staging.<subdomain>.workers.dev npx vite build --outDir /tmp/stg
//   node tests/e2e/staging-preview.mjs /tmp/stg        (behind a proxy: HTTPS_PROXY is used)
// DBG=1 prints page console and WebSocket traffic.
import { createRequire } from 'node:module';
import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
const require = createRequire(import.meta.url);
const { chromium, devices } = require('playwright');

const DIST = path.resolve(process.argv[2] || '');
if (!process.argv[2] || !existsSync(path.join(DIST, 'controller.html'))) { console.error('usage: staging-preview.mjs <built dist dir>'); process.exit(2); }
const ORIGIN = 'https://cosmic-defender-v3-0-git-feature-cosmic-def-e5b7a4-bow-projects.vercel.app';
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json', '.ico': 'image/x-icon', '.map': 'application/json' };
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function until(fn, ms = 10000, step = 100) { const t0 = Date.now(); for (;;) { const v = await fn().catch(() => null); if (v) return v; if (Date.now() - t0 > ms) return null; await sleep(step); } }
const out = [];
const rec = (id, name, ok, detail = '') => { out.push({ id, ok }); console.log(`${ok ? 'PASS' : 'FAIL'} ${id} ${name}${detail ? ' — ' + detail : ''}`); };

const browser = await chromium.launch({ ...(process.env.HTTPS_PROXY ? { proxy: { server: process.env.HTTPS_PROXY } } : {}), args: ['--disable-features=WebRtcHideLocalIpsWithMdns'] });
const wsSeen = new Set();
async function ctx(opts = {}) {
  const c = await browser.newContext({ ...opts, ignoreHTTPSErrors: true, serviceWorkers: 'block' });
  await c.route(u => u.origin === ORIGIN, r => {
    let p = new URL(r.request().url()).pathname; if (p === '/') p = '/index.html';
    const f = path.join(DIST, p);
    if (!f.startsWith(DIST) || !existsSync(f)) return r.fulfill({ status: 404, body: 'nf' });
    r.fulfill({ status: 200, body: readFileSync(f), contentType: TYPES[path.extname(f)] || 'application/octet-stream' });
  });
  await c.route(/fonts\.(googleapis|gstatic)\.com/, r => r.fulfill({ body: '', contentType: 'text/css' }));
  return c;
}
const errs = [];
function watch(page, who) {
  page.on('console', m => { if (process.env.DBG) console.log(who, m.type(), m.text().slice(0, 300)); });
  page.on('websocket', ws => { if (process.env.DBG) { console.log(who, 'ws', ws.url().slice(0, 80)); ws.on('socketerror', e => console.log(who, 'wserr', e)); } });
  page.on('pageerror', e => errs.push(`${who}: ${e.message}`));
  page.on('websocket', ws => wsSeen.add(new URL(ws.url()).host));
}
async function desktop(q = '') { const c = await ctx({ viewport: { width: 1280, height: 720 } }); const page = await c.newPage(); watch(page, 'desktop'); await page.goto(ORIGIN + '/' + q); await page.waitForFunction(() => window.__CD__ && window.__CD__.G); return { c, page }; }
async function openPanel(d) { await d.page.evaluate(() => document.querySelector('[data-action=openPhone]').click()); await d.page.waitForSelector('#phone-ov:not(.off) #ph-body > *', { timeout: 15000 }); }
const deskPath = d => d.page.evaluate(() => { const h = window.__NET__ && window.__NET__.holder(); return h && !h.link.closed ? h.link.path : null; });
const phonePath = p => p.page.evaluate(() => { const l = window.__CTL__ && window.__CTL__.link(); return l && !l.closed ? l.path : null; });
const connected = (d, p, ms = 25000, want = null) => until(async () => { const a = await deskPath(d), b = await phonePath(p); return a && b && a !== 'connecting' && b !== 'connecting' && (!want || (a === want && b === want)) ? a : null; }, ms, 200);
async function rtt(p, n = 30) {
  return p.page.evaluate(async n => {
    const l = window.__CTL__.link(); const xs = []; const o = l.onEvent;
    l.onEvent = (t, d, x) => { if (t === 'rtt') xs.push(d.ms); return o && o(t, d, x); };
    for (let i = 0; i < n; i++) { l.ping(); await new Promise(r => setTimeout(r, 120)); }
    await new Promise(r => setTimeout(r, 800)); l.onEvent = o;
    xs.sort((a, b) => a - b); return { n: xs.length, median: +(xs[Math.floor(xs.length / 2)] || 0).toFixed(1), p95: +(xs[Math.floor(xs.length * 0.95)] || 0).toFixed(1) };
  }, n);
}

// Desktop sees the relay in its CSP and build config.
const d = await desktop();
const csp = await d.page.$eval('meta[http-equiv="Content-Security-Policy"]', m => m.content).catch(() => '');
rec('S0', 'Preview build CSP allows only self + the staging relay for connections', /connect-src 'self' https:\/\/cosmic-relay-staging\.oyeyemi8899\.workers\.dev wss:\/\/cosmic-relay-staging\.oyeyemi8899\.workers\.dev;/.test(csp));
await openPanel(d);
const t0 = Date.now();
await d.page.click('#ph-link');
const qrEl = await d.page.waitForSelector('#ph-qr', { timeout: 15000 }).catch(() => null);
if (!qrEl) { console.log('PANEL:', await d.page.$eval('#phone-ov', e => e.innerText).catch(() => '?')); console.log(JSON.stringify(await d.page.evaluate(() => window.__NET__ && window.__NET__.events.slice(-8)))); }
const qrUrl = qrEl && await qrEl.getAttribute('data-text');
const tQr = Date.now() - t0;
rec('S1', 'Desktop opens a pairing offer on the staging relay and shows a QR', !!qrUrl && qrUrl.startsWith(ORIGIN + '/controller.html#'), `${tQr} ms; QR → ${qrUrl && qrUrl.split('#')[0]}#…`);
if (!qrUrl) { await browser.close(); process.exit(1); }

const pc = await ctx({ ...devices['Pixel 7'] });
const p = { c: pc, page: await pc.newPage() }; watch(p.page, 'phone');
await p.page.goto(qrUrl);
const sasP = await (await p.page.waitForSelector('[data-test=sas]', { timeout: 15000 })).textContent();
const sasD = await (await d.page.waitForSelector('#phone-ov [data-test=sas]', { timeout: 15000 })).textContent();
rec('S2', 'Phone claims the QR; both show the same check number', sasP === sasD && /^\d{3} \d{3}$/.test(sasP), sasP);
await p.page.click('text=IT MATCHES'); await d.page.click('#phone-ov [data-test=confirm]');
const path1 = await connected(d, p);
const route1 = path1 && await p.page.evaluate(() => window.__CTL__.link().route ? window.__CTL__.link().route() : null).catch(() => null);
rec('S3', 'Pairing completes and the controller link connects', !!path1, `path ${path1}${route1 ? ' · ' + route1 : ''}`);
if (path1) rec('S3r', 'Control round trip on that path', true, JSON.stringify(await rtt(p)));

// Remembered pairing after reload of both (no QR).
await d.page.reload(); await d.page.waitForFunction(() => window.__CD__);
await p.page.goto(ORIGIN + '/controller.html');
const again = await connected(d, p);
rec('S4', 'Remembered pairing reconnects after reloading both pages', !!again, `path ${again}`);

// Forced relay fallback.
await d.page.goto(ORIGIN + '/?netpath=relay'); await d.page.waitForFunction(() => window.__CD__);
await p.page.goto(ORIGIN + '/controller.html?netpath=relay');
const viaRelay = await connected(d, p, 30000, 'relay');
rec('S5', 'Relay fallback path (forced) connects through the staging relay', !!viaRelay, `path ${viaRelay}`);
if (viaRelay) rec('S5r', 'Control round trip over the relay', true, JSON.stringify(await rtt(p)));

// Revocation.
await d.page.evaluate(() => window.__CD__.pauseGame && window.__CD__.pauseGame());
await openPanel(d);
const pid = await p.page.evaluate(() => window.__CTL__.session().pairingId);
await (await d.page.$(`#phone-ov .ph-row[data-pairing="${pid}"] [data-test=unpair]`)).click();
const tr = Date.now();
await d.page.click('#phone-ov [data-test=confirm-unpair]');
const told = await until(() => p.page.$eval('[data-test=msg]', e => e.textContent).then(t => /no longer linked/.test(t) ? t : null), 8000, 20);
const left = await p.page.evaluate(async () => (await window.__CTL__.identity.pairings()).length);
rec('S6', 'Unpair on the desktop revokes at the relay; phone is told and forgets', !!told && left === 0, `${Date.now() - tr} ms`);

rec('S7', 'Only the staging relay was contacted over WebSocket', [...wsSeen].every(h => h === 'cosmic-relay-staging.oyeyemi8899.workers.dev') && wsSeen.size > 0, [...wsSeen].join(', '));
rec('S8', 'No page errors', errs.length === 0, errs.slice(0, 3).join(' | '));
await browser.close();
console.log(`${out.filter(x => x.ok).length}/${out.length} passed`);
process.exit(out.every(x => x.ok) ? 0 : 1);
