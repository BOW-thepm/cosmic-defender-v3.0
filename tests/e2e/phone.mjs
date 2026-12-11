// Phase 2.1 phone-controller tests (T29–T35, latency, relay usage). Runs everything
// locally: the relay under `wrangler dev --local`, a build with VITE_RELAY_URL pointing
// at it, and Chromium contexts for the desktop and emulated phones. No cloud services.
//   node tests/e2e/phone.mjs            (env PHONE_ONLY=T31,T34 to run some groups)
import { createRequire } from 'node:module';
import { execSync, spawn } from 'node:child_process';
import { mkdirSync, writeFileSync, readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { VIEWPORTS } from './responsive.mjs';

const require = createRequire(import.meta.url);
let chromium, devices;
try { ({ chromium, devices } = require('playwright')); } catch { ({ chromium, devices } = await import('playwright')); }

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const OUT = path.join(ROOT, 'tests/e2e/artifacts/phone');
mkdirSync(OUT, { recursive: true });
const RELAY_PORT = 8787, WEB_PORT = 4191, STD_PORT = 4192;
const RELAY = `ws://127.0.0.1:${RELAY_PORT}`;
const WEB = `http://127.0.0.1:${WEB_PORT}`;
const STD = `http://127.0.0.1:${STD_PORT}`;
const ONLY = (process.env.PHONE_ONLY || '').split(',').filter(Boolean);
const want = id => !ONLY.length || ONLY.includes(id);

const results = [];
const metrics = {};
const record = (id, name, ok, detail = '') => {
  results.push({ id, name, status: ok ? 'PASS' : 'FAIL', detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${id} ${name}${detail ? ' — ' + detail : ''}`);
};
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function until(fn, ms = 10000, step = 50) {
  const t0 = Date.now();
  for (;;) { const v = await fn().catch(() => null); if (v) return v; if (Date.now() - t0 > ms) return null; await sleep(step); }
}
const stats = xs => {
  const a = [...xs].sort((x, y) => x - y);
  const q = p => a.length ? +a[Math.min(a.length - 1, Math.floor(p * a.length))].toFixed(1) : null;
  return { n: a.length, median: q(0.5), p95: q(0.95), max: a.length ? +a[a.length - 1].toFixed(1) : null };
};

// ── Servers ──
const procs = [];
let relayProc = null;
async function up(url) { try { return (await fetch(url)).ok; } catch { return false; } }
const relayUp = () => up(`http://127.0.0.1:${RELAY_PORT}/v1/health`);
async function startRelay() {
  if (await relayUp()) return;
  relayProc = spawn('npx', ['wrangler', 'dev', '--local', '--port', String(RELAY_PORT)], { cwd: path.join(ROOT, 'relay'), stdio: 'ignore', detached: true, env: { ...process.env, WRANGLER_SEND_METRICS: 'false' } });
  if (!(await until(relayUp, 60000, 300))) throw new Error('relay did not start');
}
async function stopRelay() {
  try { execSync("pkill -f 'wrangler dev'"); } catch { /* none */ }
  try { execSync("pkill -f 'workerd serve'"); } catch { /* none */ }
  relayProc = null;
  await until(async () => !(await relayUp()), 10000, 200);
}
function build(outDir, relay) {
  const vite = path.join(ROOT, 'node_modules/vite/bin/vite.js');
  execSync(`"${process.execPath}" "${vite}" build --outDir ${outDir} --emptyOutDir --logLevel warn`, { cwd: ROOT, stdio: 'inherit', env: { ...process.env, VITE_RELAY_URL: relay } });
}
async function serve(outDir, port) {
  const vite = path.join(ROOT, 'node_modules/vite/bin/vite.js');
  procs.push(spawn(process.execPath, [vite, 'preview', '--outDir', outDir, '--port', String(port), '--strictPort', '--host', '127.0.0.1', '--bypass-lock'], { cwd: ROOT, stdio: 'ignore', detached: true }));
  if (!(await until(() => up(`http://127.0.0.1:${port}/`), 20000, 200))) throw new Error('preview did not start on ' + port);
}
function stopServers() { for (const p of procs) { try { process.kill(-p.pid); } catch { /* gone */ } } }

// ── Browser helpers ──
let browser;
const errors = [];
let expectCsp = false;
const watchErrors = (page, who) => {
  page.on('pageerror', e => errors.push(`${who}: ${e.message}`));
  page.on('console', m => { if (m.type() === 'error' && !(expectCsp && /Content Security Policy/.test(m.text())) && !/WebSocket connection|ERR_CONNECTION_REFUSED|net::ERR_INTERNET_DISCONNECTED|Failed to load resource/.test(m.text())) errors.push(`${who} console: ${m.text()}`); });
};
async function ctxFor(opts) {
  const ctx = await browser.newContext(opts);
  await ctx.route(/fonts\.(googleapis|gstatic)\.com/, r => r.fulfill({ body: '', contentType: 'text/css' }));
  return ctx;
}
async function desktop(base = WEB, vp = { width: 1280, height: 720 }) {
  const ctx = await ctxFor({ viewport: vp });
  const page = await ctx.newPage();
  watchErrors(page, 'desktop');
  await page.goto(base + '/');
  await page.waitForFunction(() => window.__CD__ && window.__CD__.G);
  return { ctx, page };
}
async function phoneCtx(name = 'Pixel 7') { return ctxFor({ ...devices[name] }); }
async function phone(url = WEB + '/controller.html', ctx = null) {
  ctx = ctx || await phoneCtx();
  const page = await ctx.newPage();
  watchErrors(page, 'phone');
  await page.goto(url);
  return { ctx, page };
}

async function openPanel(d) {
  await d.page.evaluate(() => document.querySelector('[data-action=openPhone]').click());
  await d.page.waitForSelector('#phone-ov:not(.off) #ph-body > *', { timeout: 10000 });
}
async function newQR(d) {
  await openPanel(d);
  await d.page.click('#ph-link');
  const qr = await d.page.waitForSelector('#ph-qr', { timeout: 10000 });
  return qr.getAttribute('data-text');
}

/** Pair a phone with the desktop through the real UI. */
async function pairViaUI(d, p = null, { confirmPhone = true, confirmDesktop = true } = {}) {
  const url = await newQR(d);
  if (!p) p = await phone(url);
  else await p.page.goto(url);
  const sasP = await (await p.page.waitForSelector('[data-test=sas]', { timeout: 10000 })).textContent();
  const sasD = await (await d.page.waitForSelector('#phone-ov [data-test=sas]', { timeout: 10000 })).textContent();
  if (confirmPhone) await p.page.click('text=IT MATCHES');
  if (confirmDesktop) await d.page.click('#phone-ov [data-test=confirm]');
  if (confirmPhone && confirmDesktop) await d.page.waitForSelector('#ph-ttl:text-is("PHONE LINKED")', { timeout: 10000 });
  return { p, url, sasP, sasD };
}

const deskPath = d => d.page.evaluate(() => { const h = window.__NET__ && window.__NET__.holder(); return h && !h.link.closed ? h.link.path : null; });
const phonePath = p => p.page.evaluate(() => { const l = window.__CTL__ && window.__CTL__.link(); return l && !l.closed ? l.path : null; });
async function connected(d, p, ms = 15000) {
  return until(async () => {
    const a = await deskPath(d), b = await phonePath(p);
    return a && b && a !== 'connecting' && b !== 'connecting' ? a : null;
  }, ms);
}
async function closeDeskPanel(d) { await d.page.evaluate(() => { const ov = document.getElementById('phone-ov'); ov.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); }); }

/** A desktop and a phone, paired and connected (optionally forced onto the relay fallback). */
async function pairedPair({ relayPath = false } = {}) {
  const q = relayPath ? '?netpath=relay' : '';
  const d = await desktop(WEB + (q ? '' : ''));
  if (relayPath) { await d.page.goto(WEB + '/' + q); await d.page.waitForFunction(() => window.__CD__); }
  const r = await pairViaUI(d);
  if (relayPath) await r.p.page.goto(WEB + '/controller.html' + q);
  let path1 = await connected(d, r.p, 20000);
  if (relayPath) {
    // Wait for the new (forced relay) link on both sides, not the one from pairing.
    const trace = [];
    path1 = await until(async () => { const a = await deskPath(d), b = await phonePath(r.p); trace.push(a + '/' + b); return a === 'relay' && b === 'relay' ? a : null; }, 20000, 250);
    if (process.env.PHONE_DEBUG) console.log('relay trace', trace.join(' '), await d.page.evaluate(async () => JSON.stringify({ url: location.href, flag: localStorage.getItem('cd_net'), net: !!window.__NET__, n: window.__NET__ && window.__NET__.sessions.size, ev: window.__NET__ && window.__NET__.events.slice(-5), idb: window.__NET__ && (await window.__NET__.identity.pairings()).length })));
    await sleep(1000);
    path1 = (await deskPath(d)) === 'relay' ? path1 : null;
  }
  await closeDeskPanel(d);
  return { d, p: r.p, path: path1 };
}

// CDP touch on the phone (real pointer events through the Phase 1 touch module).
async function touchOf(p) {
  if (!p.cdp) p.cdp = await p.ctx.newCDPSession(p.page);
  return async (type, touchPoints) => {
    try { await p.cdp.send('Input.dispatchTouchEvent', { type, touchPoints }); }
    catch (e) {
      // A move after every finger lifted: start a new touch instead (CDP is strict about it).
      if (/Must send a TouchStart/.test(String(e)) && touchPoints.length) await p.cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints });
      else if (!/Must send a TouchStart/.test(String(e))) throw e;
    }
  };
}
const centerOf = (p, sel) => p.page.$eval(sel, el => { const r = el.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; });
const remoteState = d => d.page.evaluate(() => { const r = window.__NET__.remote(); return { x: r.state.x, y: r.state.y, b: r.state.buttons, active: r.active, awaitNeutral: r.awaitNeutral, applied: r.stats.applied, dropped: r.stats.dropped, mx: window.__CD__.input.player(0).moveX, my: window.__CD__.input.player(0).moveY, fire: window.__CD__.input.player(0).fireHeld }; });
const startMission = d => d.page.evaluate(() => { window.__CD__.seedNextRun(4242); window.__CD__.setSel(0); window.__CD__.startGame(); });

// ── T29 Pairing ──
async function T29() {
  const d = await desktop();
  const r = await pairViaUI(d);
  record('T29a', 'QR opens the controller; both screens show the same 6-digit check number', r.sasP === r.sasD && /^\d{3} \d{3}$/.test(r.sasP), `${r.sasD} / ${r.sasP}`);
  const path1 = await connected(d, r.p);
  record('T29b', 'Confirming on both devices links and connects', !!path1, `path ${path1}`);
  record('T29c', 'The pairing code is removed from the phone address bar', await r.p.page.evaluate(() => !location.hash));
  const fpP = await r.p.page.evaluate(() => window.__CTL__.key().fingerprint);
  const fpD = await d.page.evaluate(() => window.__NET__.key().fingerprint);
  await d.page.click('text=✓ DONE').catch(() => {});
  await openPanel(d);
  const listFp = await d.page.$eval('#phone-ov [data-test=peer-fp]', e => e.textContent);
  const listPlat = await d.page.$eval('#phone-ov .ph-dev-p', e => e.textContent);
  const listMeta = await d.page.$eval('#phone-ov .ph-meta', e => e.textContent);
  record('T29d', 'Paired-device list: name, platform, key fingerprint, dates, state', listFp === fpP && /Android/.test(listPlat) && /Paired .* last used .*connected/.test(listMeta), `${listPlat} · ${listFp} · ${listMeta}`);
  await r.p.page.click('#c-menu-b');
  const phoneSees = await r.p.page.$eval('[data-test=peer-fp]', e => e.textContent);
  record('T29e', 'The phone shows the computer\'s name, platform and fingerprint', phoneSees === fpD, phoneSees);
  await r.p.page.click('text=✓ CLOSE');
  await closeDeskPanel(d);
  // Remembered pairing: reload both, no QR.
  await d.page.reload(); await d.page.waitForFunction(() => window.__CD__);
  await r.p.page.goto(WEB + '/controller.html');
  const again = await connected(d, r.p, 20000);
  record('T29f', 'Remembered pairing reconnects after reloading both pages (no QR)', !!again, `path ${again}`);
  await d.ctx.close(); await r.p.ctx.close();

  // Cancel on the desktop after the check number: nothing stored on either device.
  const d2 = await desktop();
  const c = await pairViaUI(d2, null, { confirmPhone: true, confirmDesktop: false });
  await d2.page.click('#phone-ov >> text=✕ CANCEL');
  const ended = await until(() => c.p.page.$eval('[data-test=msg]', e => e.textContent).catch(() => null), 8000);
  const storedD = await d2.page.evaluate(async () => (await window.__NET__.identity.pairings()).length);
  const storedP = await c.p.page.evaluate(async () => (await window.__CTL__.identity.pairings()).length);
  record('T29g', 'Cancel after the check number stores nothing on either device', storedD === 0 && storedP === 0 && !!ended, `phone: "${ended}"`);
  // Typed-code path.
  await d2.page.click('#phone-ov >> text=BACK').catch(() => {});
  await openPanel(d2);
  await d2.page.click('#ph-link');
  await d2.page.waitForSelector('#ph-qr');
  await d2.page.click('text=USE A TYPED CODE');
  const typed = await (await d2.page.waitForSelector('[data-test=typed]')).textContent();
  await c.p.page.goto(WEB + '/controller.html');
  await c.p.page.fill('#c-code', typed.toLowerCase().replace('-', ' '));
  await c.p.page.click('#c-body button:text-is("LINK")');
  const s1 = await (await c.p.page.waitForSelector('[data-test=sas]', { timeout: 10000 })).textContent();
  const s2 = await (await d2.page.waitForSelector('#phone-ov [data-test=sas]', { timeout: 10000 })).textContent();
  await c.p.page.click('text=IT MATCHES'); await d2.page.click('#phone-ov [data-test=confirm]');
  const tl = await connected(d2, c.p, 20000);
  record('T29h', 'Typed code (lower case, space) pairs and connects', s1 === s2 && !!tl, `${typed} → ${tl}`);
  await d2.ctx.close(); await c.p.ctx.close();
}

// ── T30 Security refusals ──
async function T30() {
  const { d, p } = await pairedPair();
  const pid = await p.page.evaluate(() => window.__CTL__.session().pairingId);
  // a. The used QR code is refused for another phone.
  const d0 = await desktop();
  const a = await pairViaUI(d0, null);
  const other = await phone(a.url);
  const msgA = await until(() => other.page.$eval('[data-test=msg]', e => e.textContent), 8000);
  record('T30a', 'A used QR code is refused ("already been used")', /already been used/.test(msgA || ''), msgA);
  await other.ctx.close(); await a.p.ctx.close(); await d0.ctx.close();
  // b. Unknown code.
  const x = await phone(WEB + '/controller.html');
  await x.page.fill('#c-code', 'ZZZZZ-ZZZZZ'); await x.page.click('#c-body button:text-is("LINK")');
  const msgB = await until(() => x.page.$eval('[data-test=msg]', e => e.textContent), 8000);
  record('T30b', 'A wrong code is refused ("not found")', /not found/.test(msgB || ''), msgB);
  await x.ctx.close();

  // c. Malformed, old-protocol, old-sequence and reserved-bit packets on the live link are dropped.
  await startMission(d);
  await sleep(300);
  const before = await remoteState(d);
  await p.page.evaluate(() => {
    const l = window.__CTL__.link();
    const junk = [
      Uint8Array.of(0x01, 5, 0, 127, 127, 1, 0, 0),          // protocol 1
      Uint8Array.of(0x21, 1, 0, 0, 0, 127, 127, 1),          // old sequence (1)
      Uint8Array.of(0x21, 0xff, 0xff, 0xff, 0x7f, 127, 0, 0x11), // reserved bit set
      Uint8Array.of(0x21, 0xff, 0xff, 0xff, 0x7f, 0x80, 0, 1),   // stick -128
      Uint8Array.of(0x21, 0, 0, 0, 0x80, 127, 0, 1),         // seq ≥ 2^31
      Uint8Array.of(0x21, 1, 0, 0),                          // short
    ];
    for (const j of junk) l.sendInput(j);
  });
  await sleep(400);
  const after = await remoteState(d);
  const dropped = after.dropped - before.dropped;
  record('T30c', 'Malformed, protocol-1, old-sequence, reserved-bit and out-of-range packets dropped', dropped >= 6 && after.x === 0 && after.b === 0, `dropped ${dropped}, state x=${after.x} buttons=${after.b}`);

  // d. Lease: a second paired phone connects but cannot steer; it takes over only when the first leaves.
  const b = await pairViaUI(d);
  await closeDeskPanel(d);
  const bUp = await until(() => phonePath(b.p), 15000);
  const noLease = await until(() => b.p.page.evaluate(() => document.body.classList.contains('c-nolease')), 5000);
  const touchB = await touchOf(b.p);
  const fireB = await centerOf(b.p, '#tc-fire');
  await touchB('touchStart', [{ x: fireB[0], y: fireB[1], id: 9 }]);
  await sleep(500);
  const whileB = await remoteState(d);
  const holderIsA = await d.page.evaluate(pidA => window.__NET__.holder().session.pairingId === pidA, pid);
  await touchB('touchEnd', []);
  record('T30d', 'A second paired phone sees "in use" and cannot steer', !!bUp && !!noLease && whileB.b === 0 && !whileB.fire && holderIsA, `B path ${bUp}, B FIRE held → desktop buttons=${whileB.b}`);
  await p.page.close();
  const handed = await until(() => d.page.evaluate(() => { const h = window.__NET__.holder(); return h && h.session.pairingId; }).then(id => id && id !== pid ? id : null), 8000);
  await touchB('touchStart', [{ x: fireB[0], y: fireB[1], id: 9 }]);
  await touchB('touchEnd', []);
  await touchB('touchStart', [{ x: fireB[0], y: fireB[1], id: 9 }]);
  const bSteers = await until(async () => (await remoteState(d)).b & 1, 4000);
  await touchB('touchEnd', []);
  record('T30e', 'When the controlling phone leaves, control passes to the other paired phone', !!handed && !!bSteers);

  // f. Revocation: UNPAIR on the desktop removes control at once and the phone is told.
  await d.page.evaluate(() => window.__CD__.pauseGame());
  await openPanel(d);
  const bPid = await b.p.page.evaluate(() => window.__CTL__.session().pairingId);
  const row = await d.page.$(`#phone-ov .ph-row[data-pairing="${bPid}"] [data-test=unpair]`);
  await row.click();
  const t0 = Date.now();
  await d.page.click('#phone-ov [data-test=confirm-unpair]');
  const deskOff = await until(() => d.page.evaluate(() => !window.__NET__.holder() && !window.__NET__.remote().active), 3000, 10);
  const tDesk = Date.now() - t0;
  const told = await until(() => b.p.page.$eval('[data-test=msg]', e => e.textContent).then(t => /no longer linked/.test(t) ? t : null), 5000, 20);
  const tPhone = Date.now() - t0;
  const bStored = await b.p.page.evaluate(async () => (await window.__CTL__.identity.pairings()).length);
  metrics.revocation = { desktopMs: tDesk, phoneToldMs: tPhone };
  record('T30f', 'Revocation is immediate: desktop drops control, phone is told and forgets the pairing', !!deskOff && !!told && bStored === 0, `desktop ${tDesk} ms, phone ${tPhone} ms`);
  // g. The revoked phone, reloaded, has no pairing and cannot reconnect.
  await b.p.page.reload();
  const backToCode = await until(() => b.p.page.$('#c-code'), 5000);
  record('T30g', 'A revoked phone cannot reconnect (needs a new QR)', !!backToCode);
  await b.p.ctx.close();

  // h. Another web origin cannot open the relay.
  const foreign = await phone('http://localhost:' + WEB_PORT + '/controller.html');
  const refused = await foreign.page.evaluate(relay => new Promise(res => {
    const ws = new WebSocket(relay + '/v1/pair/' + 'A'.repeat(22));
    ws.onopen = () => res('opened'); ws.onclose = () => res('refused'); ws.onerror = () => {};
    setTimeout(() => res('timeout'), 4000);
  }), RELAY);
  record('T30h', 'A page on another origin cannot open the relay (Origin check)', refused === 'refused', refused);
  await foreign.ctx.close();

  // i. Content-Security-Policy on both pages; injected inline script does not run.
  const cspD = await d.page.evaluate(() => { const m = document.querySelector('meta[http-equiv="Content-Security-Policy"]'); return m && m.content; });
  const cspOk = /script-src 'self'/.test(cspD || '') && cspD.includes(RELAY) && /object-src 'none'/.test(cspD);
  expectCsp = true;
  const ran = await d.page.evaluate(() => new Promise(res => { window.__inj = false; const s = document.createElement('script'); s.textContent = 'window.__inj = true'; document.body.append(s); setTimeout(() => res(window.__inj), 100); }));
  await sleep(200); expectCsp = false;
  const pc = await phone(WEB + '/controller.html');
  const cspP = await pc.page.evaluate(() => !!document.querySelector('meta[http-equiv="Content-Security-Policy"]'));
  await pc.ctx.close();
  record('T30i', 'Content-Security-Policy on both pages; injected inline script blocked', cspOk && !ran && cspP, cspD);
  await d.ctx.close();

  // j. Fallback frames: tampered, replayed and old-link frames are refused.
  const R = await pairedPair({ relayPath: true });
  await sleep(300);
  const rej0 = await R.d.page.evaluate(() => window.__NET__.holder().link.stats.framesRejected);
  const captured = await R.p.page.evaluate(async () => {
    const { F_INPUT } = { F_INPUT: 0x31 };
    const l = window.__CTL__.link();
    const pkt = Uint8Array.of(0x21, 0xf0, 0xff, 0xff, 0x7f, 127, 0, 1); // valid shape, huge seq, FIRE
    const f = await l.tx.seal(F_INPUT, pkt);
    const bad = f.slice(); bad[6] ^= 1;
    l.sock.sendBinary(bad);                // tampered
    return Array.from(f);
  });
  await sleep(300);
  await R.p.page.evaluate(arr => { const l = window.__CTL__.link(); const f = Uint8Array.from(arr); f[1] = 1; f[2] = 0; f[3] = 0; f[4] = 0; l.sock.sendBinary(f); }, captured); // counter rewritten → MAC fails
  await sleep(300);
  const st1 = await remoteState(R.d);
  const rej1 = await R.d.page.evaluate(() => window.__NET__.holder().link.stats.framesRejected);
  // New link (phone reloads), then replay a frame sealed on the old link.
  await R.p.page.reload();
  await connected(R.d, R.p, 20000);
  await R.p.page.evaluate(arr => window.__CTL__.link().sock.sendBinary(Uint8Array.from(arr)), captured);
  await sleep(400);
  const rej2 = await R.d.page.evaluate(() => window.__NET__.holder().link.stats.framesRejected);
  const st2 = await remoteState(R.d);
  record('T30j', 'Relay fallback: tampered, counter-rewritten and old-link frames refused (no input applied)', rej1 - rej0 >= 2 && rej2 >= 1 && st1.b === 0 && st2.b === 0 && st1.x === 0, `rejected ${rej1 - rej0} on link 1, ${rej2} old-link frame(s) on link 2`);
  await R.d.ctx.close(); await R.p.ctx.close();
}

// ── T31 Controls ──
async function T31() {
  const { d, p } = await pairedPair();
  const touch = await touchOf(p);
  const vp = p.page.viewportSize();
  // a. Stick in 8 directions: the desktop's movement equals the Phase 1 joystick curve (int8 quantised).
  const dirs = [[1, 0], [1, -1], [0, -1], [-1, -1], [-1, 0], [-1, 1], [0, 1], [1, 1]];
  const sx = 120, sy = vp.height - 140, R = 56;
  const rows = [];
  for (const [ux, uy] of dirs) {
    const n = Math.hypot(ux, uy), dx = ux / n * R * 0.8, dy = uy / n * R * 0.8;
    await touch('touchStart', [{ x: sx, y: sy, id: 1 }]);
    await touch('touchMove', [{ x: sx + dx / 2, y: sy + dy / 2, id: 1 }]);
    await touch('touchMove', [{ x: sx + dx, y: sy + dy, id: 1 }]);
    const expect = await p.page.evaluate(() => { const v = window.__CTL__.pad.vec; return [Math.round(v[0] * 127) / 127, Math.round(v[1] * 127) / 127, v[0], v[1]]; });
    const got = await until(async () => { const s = await remoteState(d); return Math.abs(s.x - expect[0]) < 1e-9 && Math.abs(s.y - expect[1]) < 1e-9 ? s : null; }, 3000, 20);
    rows.push({ dir: [ux, -uy], local: [+expect[2].toFixed(4), +expect[3].toFixed(4)], desktop: got ? [+got.x.toFixed(4), +got.y.toFixed(4)] : null, maxErr: got ? +Math.max(Math.abs(got.x - expect[2]), Math.abs(got.y - expect[3])).toFixed(4) : null });
    await touch('touchEnd', []);
    await until(async () => { const s = await remoteState(d); return s.x === 0 && s.y === 0; }, 2000, 20);
  }
  metrics.stick8 = rows;
  record('T31a', 'Stick in 8 directions matches the Phase 1 joystick curve (within int8, ≤ 1/254)', rows.every(r => r.desktop && r.maxErr <= 1 / 254 + 1e-9), rows.map(r => `${r.dir}:${r.maxErr}`).join(' '));

  // b. Same simulation effect as the local controls: state hash over fixed ticks.
  const scen = [
    ['right+fire', [1, 0], true, null], ['up-left', [-1, -1], false, null], ['EMP', null, false, 'special'], ['BOLT', null, false, 'secondary'], ['down-right+fire', [1, 1], true, null],
  ];
  const hashRows = [];
  for (const [name, dir, fire, press] of scen) {
    // Run A: input from the phone, sampled by the desktop's InputManager.
    await d.page.evaluate(() => { const Q = window.__CD__; Q.seedNextRun(4242); Q.setSel(0); Q.startGame(); Q.hold(true); Q.G.special = 100; });
    if (dir) {
      const n = Math.hypot(dir[0], dir[1]), dx = dir[0] / n * R * 0.8, dy = dir[1] / n * R * 0.8;
      await touch('touchStart', [{ x: sx, y: sy, id: 1 }]); await touch('touchMove', [{ x: sx + dx, y: sy + dy, id: 1 }]);
    }
    const pts = [];
    if (dir) pts.push({ x: sx + (dir[0] / Math.hypot(...dir)) * R * 0.8, y: sy + (dir[1] / Math.hypot(...dir)) * R * 0.8, id: 1 });
    if (fire) { const f = await centerOf(p, '#tc-fire'); pts.push({ x: f[0], y: f[1], id: 2 }); await touch('touchStart', pts); }
    if (press) { const sel = press === 'special' ? '#tc-spc' : '#tc-sec'; const c = await centerOf(p, sel); await touch('touchStart', [...pts, { x: c[0], y: c[1], id: 3 }]); await touch('touchEnd', pts.length ? pts : []); }
    const expect = await p.page.evaluate(() => { const v = window.__CTL__.pad.vec; return [Math.round(v[0] * 127) / 127, Math.round(v[1] * 127) / 127]; });
    await until(async () => {
      const s = await d.page.evaluate(() => { const c = window.__CD__.input.player(0); return { mx: c.moveX, my: c.moveY, f: c.fireHeld, sp: c.specialTaps, se: c.secondaryTaps, t: c.fireTaps }; });
      return Math.abs(s.mx - expect[0]) < 1e-9 && Math.abs(s.my - expect[1]) < 1e-9 && s.f === fire && (!press || (press === 'special' ? s.sp : s.se) > 0) && (!fire || s.t > 0);
    }, 3000, 10);
    const A = await d.page.evaluate(() => {
      const Q = window.__CD__, c = Q.input.player(0);
      const first = { mx: c.moveX, my: c.moveY, sx: 0, sy: 0, fire: !!c.fireHeld, taps: Q.input.consumeTaps(0), spc: Q.input.consume(0, 'special'), sec: Q.input.consume(0, 'secondary'), dx: 0, dy: 0 };
      const rest = { ...first, taps: 0, spc: 0, sec: 0 };
      Q.runTicks(180, i => (i ? rest : first));
      return { hash: Q.stateHash(Q.snapshot(), ['runId', 'runAchs']), first, tick: Q.G.tick };
    });
    await touch('touchEnd', []);
    // Run B: the same values as the local on-screen controls would give (same seed).
    await d.page.evaluate(() => { const Q = window.__CD__; Q.seedNextRun(4242); Q.setSel(0); Q.startGame(); Q.hold(true); Q.G.special = 100; });
    const B = await d.page.evaluate(first => {
      const Q = window.__CD__;
      Q.input.discardTaps && Q.input.discardTaps();
      const rest = { ...first, taps: 0, spc: 0, sec: 0 };
      Q.runTicks(180, i => (i ? rest : first));
      return Q.stateHash(Q.snapshot(), ['runId', 'runAchs']);
    }, { mx: expect[0], my: expect[1], sx: 0, sy: 0, fire, taps: fire ? 1 : 0, spc: press === 'special' ? 1 : 0, sec: press === 'secondary' ? 1 : 0, dx: 0, dy: 0 });
    hashRows.push({ name, equal: A.hash === B, ticksA: A.tick, sampled: A.first });
    await d.page.evaluate(() => window.__CD__.hold(false));
  }
  metrics.hashEquivalence = hashRows;
  record('T31b', 'Phone input gives the same simulation state (hash over 180 ticks) as the same local controls', hashRows.every(r => r.equal), hashRows.map(r => `${r.name}:${r.equal ? '=' : '≠'}`).join(' '));

  // c. Live play: FIRE, EMP, BOLT and PAUSE from the phone act on the running mission.
  await startMission(d);
  await d.page.evaluate(() => { window.__CD__.G.special = 100; window.__CD__.G.energy = 100; });
  const g0 = await d.page.evaluate(() => ({ ammo: window.__CD__.G.ammo, special: window.__CD__.G.special, bolt: window.__CD__.G.lastBolt }));
  const tap = async sel => { const c = await centerOf(p, sel); await touch('touchStart', [{ x: c[0], y: c[1], id: 5 }]); await sleep(60); await touch('touchEnd', []); await sleep(250); };
  await tap('#tc-fire');
  await tap('#tc-spc');
  await tap('#tc-sec');
  const g1 = await d.page.evaluate(() => ({ ammo: window.__CD__.G.ammo, special: window.__CD__.G.special, bolt: window.__CD__.G.lastBolt, paused: window.__CD__.G.paused }));
  await tap('#tc-pause');
  const paused = await until(() => d.page.evaluate(() => window.__CD__.G.paused), 2000);
  await tap('#tc-pause');
  const resumed = await until(() => d.page.evaluate(() => !window.__CD__.G.paused), 2000);
  record('T31c', 'Phone FIRE, EMP, BOLT and PAUSE/RESUME act on the live mission', g1.ammo < g0.ammo && g1.special < g0.special && g1.bolt > g0.bolt && !!paused && !!resumed, `ammo ${g0.ammo}→${g1.ammo}, EMP ${g0.special}→${Math.round(g1.special)}, bolt fired ${g1.bolt > g0.bolt}`);
  // d. The desktop keyboard still works alongside the phone.
  const x0 = await d.page.evaluate(() => window.__CD__.posOf(window.__CD__.G.ship).x);
  await d.page.keyboard.down('d'); await sleep(600); await d.page.keyboard.up('d');
  const x1 = await d.page.evaluate(() => window.__CD__.posOf(window.__CD__.G.ship).x);
  record('T31d', 'Desktop keyboard still steers while the phone is connected', x1 > x0 + 0.5, `x ${x0.toFixed(2)} → ${x1.toFixed(2)}`);
  await d.ctx.close(); await p.ctx.close();
}

// ── T32 Authority ──
async function T32() {
  const { d, p } = await pairedPair();
  await startMission(d);
  const t0 = await d.page.evaluate(() => window.__CD__.G.tick);
  await sleep(2000);
  const t1 = await d.page.evaluate(() => window.__CD__.G.tick);
  const phoneSide = await p.page.evaluate(() => ({
    cd: typeof window.__CD__, three: typeof window.THREE, canvas: document.querySelectorAll('canvas').length,
    scripts: performance.getEntriesByType('resource').map(e => e.name).filter(n => /\.js(\?|$)/.test(n)).map(n => n.split('/').pop()),
  }));
  const files = readdirSync(path.join(ROOT, 'dist-net/assets')).filter(f => f.endsWith('.js'));
  const loaded = phoneSide.scripts.map(s => readFileSync(path.join(ROOT, 'dist-net/assets', s), 'utf8'));
  const simInPhone = loaded.some(src => /WebGLRenderer|function step\(|runTimers/.test(src));
  record('T32a', 'Only the desktop advances the simulation; the phone has no game state', t1 > t0 + 60 && phoneSide.cd === 'undefined', `desktop ticks +${t1 - t0} in 2 s`);
  record('T32b', 'The controller bundle loads no simulation or three.js code', phoneSide.three === 'undefined' && phoneSide.canvas === 0 && !simInPhone && !phoneSide.scripts.some(s => /^main-/.test(s)), `phone loaded: ${phoneSide.scripts.join(', ')} (of ${files.length} js files)`);
  await d.ctx.close(); await p.ctx.close();
}

// ── T33 Disconnects ──
async function T33() {
  const { d, p } = await pairedPair();
  await startMission(d);
  const touch = await touchOf(p);
  const vp = p.page.viewportSize();
  await touch('touchStart', [{ x: 120, y: vp.height - 140, id: 1 }]); await touch('touchMove', [{ x: 160, y: vp.height - 140, id: 1 }]);
  await until(async () => (await remoteState(d)).x > 0.3, 3000);
  // a. Phone page closes mid-mission.
  const tClose = Date.now();
  await p.page.close();
  const neutral = await until(async () => { const s = await remoteState(d); return s.mx === 0 && !s.fire ? Date.now() - tClose : null; }, 3000, 10);
  const pausedAt = await until(async () => (await d.page.evaluate(() => window.__CD__.G.paused)) ? Date.now() - tClose : null, 4000, 10);
  const line = await until(() => d.page.$eval('#p-phone:not(.off)', e => e.textContent), 2000);
  const contBtn = await d.page.$('#p-nophone:not(.off)');
  metrics.disconnect = { neutralMs: neutral, autoPauseMs: pausedAt };
  record('T33a', 'Phone closes mid-mission: controls neutral ≤ 0.5 s, auto-pause ≤ 1.5 s (+ test polling)', neutral !== null && neutral <= 650 && pausedAt !== null && pausedAt <= 1800 && /disconnected/.test(line || '') && !!contBtn, `neutral ${neutral} ms, paused ${pausedAt} ms`);
  // b. CONTINUE WITHOUT PHONE.
  await d.page.click('#p-nophone');
  await sleep(2500);
  const cont = await d.page.evaluate(() => ({ paused: window.__CD__.G.paused, running: window.__CD__.G.running }));
  record('T33b', 'CONTINUE WITHOUT PHONE resumes at once and does not re-pause', !cont.paused && cont.running);
  // c. Reconnect while FIRE is held: buttons ignored until released.
  await d.page.evaluate(() => window.__CD__.pauseGame());
  const p2page = await p.ctx.newPage(); watchErrors(p2page, 'phone');
  const p2 = { ctx: p.ctx, page: p2page };
  await p2.page.goto(WEB + '/controller.html');
  await p2.page.waitForSelector('#tc-fire');
  const t2 = await touchOf(p2);
  const f = await centerOf(p2, '#tc-fire');
  await t2('touchStart', [{ x: f[0], y: f[1], id: 2 }]);
  const back = await connected(d, p2, 20000);
  await sleep(800);
  const held = await remoteState(d);
  await t2('touchEnd', []);
  await sleep(300);
  await t2('touchStart', [{ x: f[0], y: f[1], id: 2 }]);
  const fireNow = await until(async () => (await remoteState(d)).b & 1, 3000);
  await t2('touchEnd', []);
  record('T33c', 'Reconnect with FIRE held: ignored until released, then works', !!back && held.active && held.b === 0 && held.awaitNeutral && !!fireNow, `while held: buttons=${held.b}, waiting for neutral=${held.awaitNeutral}`);
  // d. A reconnect never resumes play by itself; the phone's pause button resumes.
  const stillPaused = await d.page.evaluate(() => window.__CD__.G.paused);
  const c = await centerOf(p2, '#tc-pause');
  await t2('touchStart', [{ x: c[0], y: c[1], id: 3 }]); await sleep(60); await t2('touchEnd', []);
  const resumedByPhone = await until(() => d.page.evaluate(() => !window.__CD__.G.paused), 2000);
  record('T33d', 'After reconnecting the game stays paused until resumed (from the phone here)', stillPaused && !!resumedByPhone);
  // e. In menus a disconnect does not pause anything.
  await d.page.evaluate(() => window.__CD__.quitGame());
  await p2.page.close();
  await sleep(2500);
  const menu = await d.page.evaluate(() => ({ running: window.__CD__.G.running, paused: window.__CD__.G.paused, chip: document.getElementById('hb-phone').dataset.state }));
  record('T33e', 'Disconnect in the menu only changes the status chip', !menu.running && !menu.paused && menu.chip !== 'connected', `chip ${menu.chip}`);
  // f. Relay restart mid-session: the direct link keeps working; sockets come back.
  const p3page = await p.ctx.newPage(); watchErrors(p3page, 'phone');
  const p3 = { ctx: p.ctx, page: p3page };
  await p3.page.goto(WEB + '/controller.html');
  await connected(d, p3, 20000);
  await startMission(d);
  await stopRelay();
  const t3 = await touchOf(p3);
  await t3('touchStart', [{ x: 120, y: vp.height - 140, id: 1 }]); await t3('touchMove', [{ x: 160, y: vp.height - 140, id: 1 }]);
  const steerNoRelay = await until(async () => (await remoteState(d)).x > 0.3, 3000);
  await t3('touchEnd', []);
  const reconnecting = await d.page.evaluate(() => [...window.__NET__.sessions.values()].map(s => s.state).join(','));
  await startRelay();
  const relayBack = await until(() => d.page.evaluate(() => [...window.__NET__.sessions.values()].every(s => !!s.sock)), 40000, 250);
  const linkBack = await connected(d, p3, 20000);
  record('T33f', 'Relay restart mid-session: the direct link keeps steering; signalling reconnects', !!steerNoRelay && !!relayBack && !!linkBack, `while relay down: ${reconnecting}`);
  await d.ctx.close(); await p.ctx.close();
}

// ── T34 Fallback path, latency and relay usage ──
async function measureLatency(d, p, label) {
  await startMission(d);
  const touch = await touchOf(p);
  const vp = p.page.viewportSize();
  await d.page.evaluate(() => { window.__NET__.log.recv.length = 0; window.__NET__.log.applied.length = 0; });
  // Steer continuously in a circle for 6 s (stick always changing).
  const t0 = Date.now();
  await touch('touchStart', [{ x: 120, y: vp.height - 140, id: 1 }]);
  let i = 0;
  while (Date.now() - t0 < 6000) { const a = i++ / 10; await touch('touchMove', [{ x: 120 + Math.cos(a) * 45, y: vp.height - 140 + Math.sin(a) * 45, id: 1 }]); await sleep(16); }
  await touch('touchEnd', []);
  const sent = await p.page.evaluate(() => [...window.__CTL__.sentAt.entries()]);
  const log = await d.page.evaluate(() => ({ recv: window.__NET__.log.recv.slice(), applied: window.__NET__.log.applied.slice() }));
  const sentMap = new Map(sent);
  const net = log.recv.filter(([s]) => sentMap.has(s)).map(([s, t]) => t - sentMap.get(s));
  const app = log.applied.filter(([s]) => sentMap.has(s)).map(([s, , f]) => f - sentMap.get(s));
  metrics['latency_' + label] = { sendToReceiveMs: stats(net), sendToFrameMs: stats(app) };
  return metrics['latency_' + label];
}

async function rateWindow(d, p, ms, during) {
  const snap = () => Promise.all([
    p.page.evaluate(() => { const s = window.__CTL__.link().sock.stats; return s.sent + s.sentBin; }),
    d.page.evaluate(() => [...window.__NET__.sessions.values()].reduce((n, s) => n + (s.sock ? s.sock.stats.sent + s.sock.stats.sentBin : 0), 0)),
  ]);
  const [p0, d0] = await snap();
  const t0 = Date.now();
  await during(ms);
  const [p1, d1] = await snap();
  const sec = (Date.now() - t0) / 1000;
  return { phonePerS: +((p1 - p0) / sec).toFixed(2), desktopPerS: +((d1 - d0) / sec).toFixed(2), perHour: Math.round(((p1 - p0) + (d1 - d0)) / sec * 3600) };
}

async function T34() {
  // Direct path.
  const A = await pairedPair();
  const latD = await measureLatency(A.d, A.p, 'direct');
  record('T34a', 'Direct path delivers input; latency measured', A.path === 'direct' && latD.sendToReceiveMs.n > 100, `send→receive median ${latD.sendToReceiveMs.median} ms, p95 ${latD.sendToReceiveMs.p95} ms; send→frame median ${latD.sendToFrameMs.median} ms`);
  const idleDirect = await rateWindow(A.d, A.p, 10000, ms => sleep(ms));
  metrics.relayMessages_direct_idle = idleDirect;
  record('T34b', 'Direct path sends nothing through the relay during play', idleDirect.perHour === 0, `${idleDirect.perHour} relay messages/hour`);
  // Round trip shown in the phone's status bar on the direct path (pings every 2 s).
  const barOk = await until(() => A.p.page.evaluate(() => /direct/.test(document.querySelector('#c-state').textContent)
    && /^\d+ ms$/.test(document.querySelector('#c-rtt').textContent)
    && document.querySelector('#c-menu-b').getBoundingClientRect().right <= innerWidth), 6000, 250);
  const barText = await A.p.page.evaluate(() => document.querySelector('#c-state').textContent + ' · ' + document.querySelector('#c-rtt').textContent);
  await A.d.ctx.close(); await A.p.ctx.close();

  // Forced relay fallback (same as when no direct or TURN path exists).
  const B = await pairedPair({ relayPath: true });
  const latR = await measureLatency(B.d, B.p, 'relay');
  record('T34c', 'Relay fallback delivers authenticated input; latency measured', B.path === 'relay' && latR.sendToReceiveMs.n > 50, `send→receive median ${latR.sendToReceiveMs.median} ms, p95 ${latR.sendToReceiveMs.p95} ms; send→frame median ${latR.sendToFrameMs.median} ms`);
  // Relay usage on the fallback: idle, steering constantly, steering + tapping.
  await startMission(B.d);
  const touch = await touchOf(B.p);
  const vp = B.p.page.viewportSize();
  const idle = await rateWindow(B.d, B.p, 10000, ms => sleep(ms));
  const steer = await rateWindow(B.d, B.p, 10000, async ms => {
    const t0 = Date.now(); let i = 0;
    await touch('touchStart', [{ x: 120, y: vp.height - 140, id: 1 }]);
    while (Date.now() - t0 < ms) { const a = i++ / 10; await touch('touchMove', [{ x: 120 + Math.cos(a) * 45, y: vp.height - 140 + Math.sin(a) * 45, id: 1 }]); await sleep(16); }
    await touch('touchEnd', []);
  });
  const f = await centerOf(B.p, '#tc-fire');
  const play = await rateWindow(B.d, B.p, 10000, async ms => {
    const t0 = Date.now(); let i = 0;
    while (Date.now() - t0 < ms) {
      const a = i++ / 10, moving = (Math.floor((Date.now() - t0) / 1000) % 10) < 6;   // stick moving 60% of the time
      const pts = moving ? [{ x: 120 + Math.cos(a) * 45, y: vp.height - 140 + Math.sin(a) * 45, id: 1 }] : [];
      if (i % 30 === 0) await touch('touchStart', [...pts, { x: f[0], y: f[1], id: 2 }]);         // FIRE about 2 changes a second
      else if (i % 30 === 15) await touch('touchEnd', pts);
      else if (pts.length) await touch('touchMove', pts);
      await sleep(16);
    }
    await touch('touchEnd', []);
  });
  metrics.relayMessages_fallback = { idle, steeringConstantly: steer, typicalPlay: play };
  const naive = (60 + 10) * 3600;
  record('T34d', 'Fallback relay usage is coalesced (well under 60 Hz)', steer.perHour < naive / 2 && idle.phonePerS <= 4.6, `idle ${idle.perHour}/h, typical ${play.perHour}/h, worst ${steer.perHour}/h (60 Hz would be ${naive}/h)`);
  // Connection test (staging tool): round trips over the relay path, copied as JSON.
  await B.p.page.click('#c-menu-b');
  await B.p.page.click('#c-body button:text-is("CONNECTION TEST")');
  const before = await B.p.page.$eval('[data-test=test-out] pre', e => e.textContent);
  await B.p.page.click('#c-body button:text-is("START · WI-FI")');
  const testOk = await until(() => B.p.page.$eval('[data-test=test-out]', e => /relay · wifi: n [3-9]\d*|relay · wifi: n \d{2,}/.test(e.textContent)), 8000, 250);
  const testText = await B.p.page.$eval('[data-test=test-out] pre', e => e.textContent);
  const rep = JSON.parse(await B.p.page.evaluate(() => sessionStorage.getItem('cd_diag')));
  record('T34e', 'Round trip shown on the phone (direct), menu button still on screen; connection test measures the relay path', !!barOk && !!testOk, `bar "${barText.trim()}" · test "${testText.split('\n')[0]}"`);
  record('T34f', 'Before START the test says why nothing is measured; START · WI-FI labels the network and starts', /press START/.test(before) && rep.network === 'wifi' && rep.open === true, `before: "${before}" · network ${rep.network}`);
  await B.d.ctx.close(); await B.p.ctx.close();
}

// ── T36 Background suspension and recovery (iOS Safari findings, Phase 2.1f) ──
// Safari freezes a hidden page: timers stop, nothing is sent, and the relay socket may
// survive as a silent "zombie". Modelled here with a visibility override plus a CDP
// debugger pause of the page. "No direct path" (the iPhone's first test connected via relay) is
// modelled by a phone whose WebRTC has no usable candidates.
const VIS_SCRIPT = () => {
  window.__vis = 'visible';
  Object.defineProperty(Document.prototype, 'hidden', { configurable: true, get() { return window.__vis === 'hidden'; } });
  Object.defineProperty(Document.prototype, 'visibilityState', { configurable: true, get() { return window.__vis; } });
};
const NO_DIRECT_SCRIPT = () => {
  const O = window.RTCPeerConnection;
  window.RTCPeerConnection = function (c = {}) { return new O({ ...c, iceTransportPolicy: 'relay' }); };
  window.RTCPeerConnection.prototype = O.prototype;
};
async function suspendPhone(p, ms) {
  if (!p.cdp) p.cdp = await p.ctx.newCDPSession(p.page);
  await p.page.evaluate(() => { window.__vis = 'hidden'; document.dispatchEvent(new Event('visibilitychange')); });
  await sleep(150);                                   // Safari runs briefly after hiding
  // Headless Chromium ignores the lifecycle freeze for a page it still thinks is shown, so
  // stop the page's JavaScript with the debugger instead: no timers, no sends, socket open.
  await p.cdp.send('Debugger.enable');
  await p.cdp.send('Debugger.pause');
  await sleep(ms);
  await p.cdp.send('Debugger.resume');
  await p.cdp.send('Debugger.disable');
  await p.page.evaluate(() => { window.__vis = 'visible'; document.dispatchEvent(new Event('visibilitychange')); });
  return Date.now();
}
async function pairedT36({ noDirect = false } = {}) {
  const d = await desktop();
  const pctx = await phoneCtx('iPhone 13');
  await pctx.addInitScript(VIS_SCRIPT);
  if (noDirect) await pctx.addInitScript(NO_DIRECT_SCRIPT);
  const url = await newQR(d);
  const p = await phone(url, pctx);
  await p.page.waitForSelector('[data-test=sas]', { timeout: 10000 });
  await p.page.click('text=IT MATCHES');
  await d.page.click('#phone-ov [data-test=confirm]');
  const t0 = Date.now();
  const path1 = await connected(d, p, 25000);
  const connectMs = Date.now() - t0;
  await closeDeskPanel(d);
  return { d, p, path: path1, connectMs };
}
const deskPaused = d => d.page.evaluate(() => !!(window.__CD__.G.paused && window.__NET__.pausedByPhone()));

async function T36() {
  for (const [tag, noDirect] of [['direct', false], ['no-direct', true]]) {
    const A = await pairedT36({ noDirect });
    if (noDirect) {
      // Information: the first link of a session still allows 8 s for a direct path.
      metrics.noDirectFirstConnectMs = A.connectMs;
      record('T36b', 'No direct path: first connection falls back to the relay', A.path === 'relay', `relay in ${A.connectMs} ms (first link of the session)`);
    }
    await startMission(A.d);
    await sleep(1500);
    // Background the phone for 8 s mid-mission (Safari: the page is frozen, the socket may survive).
    const resumedAt = await suspendPhone(A.p, 8000);
    const pausedDuring = await deskPaused(A.d);
    const back = await connected(A.d, A.p, 30000);
    const recoverMs = Date.now() - resumedAt;
    await sleep(500);
    const stillPaused = await deskPaused(A.d);
    const rec = await A.p.page.evaluate(() => (JSON.parse(sessionStorage.getItem('cd_diag') || '{}').recoveries || []).slice(-1)[0] || null);
    metrics['background_' + tag] = { recoverAfterResumeMs: recoverMs, path: back, phoneRecorded: rec };
    const letter = noDirect ? 'c' : 'a';
    // Limits include this test machine's ICE gathering: STUN is unreachable here, so each side
    // waits its full 2 s gathering limit (on a real network that is usually well under 1 s).
    // No direct path: + 2.5 s retry window before the relay (8 s on a session's first link).
    record('T36' + letter, `Backgrounded 8 s (${tag}): desktop paused, phone reconnects within ${noDirect ? 8 : 3} s of returning, game stays paused`,
      pausedDuring && !!back && recoverMs < (noDirect ? 8000 : 3000) && stillPaused && rec && rec.cause === 'background',
      `paused ${pausedDuring}, back on ${back} ${recoverMs} ms after return, still paused ${stillPaused}, phone recorded ${rec && rec.cause + ' ' + rec.ms + ' ms'}`);
    if (!noDirect) {
      // Android keeps hidden pages running: hiding must still release controls and pause at once.
      await A.d.page.evaluate(() => window.__CD__.resumeGame());
      await until(() => A.d.page.evaluate(() => !window.__CD__.G.paused), 3000);
      const touch = await touchOf(A.p);
      const fire = await centerOf(A.p, '#tc-fire');
      await touch('touchStart', [{ x: fire[0], y: fire[1], id: 7 }]);
      const firing = await until(async () => (await remoteState(A.d)).b & 1, 3000);
      const tHide = Date.now();
      await A.p.page.evaluate(() => { window.__vis = 'hidden'; document.dispatchEvent(new Event('visibilitychange')); });
      const released = await until(async () => { const r = await remoteState(A.d); return !r.active || (!(r.b & 1) && !r.fire) ? 1 : null; }, 3000, 20);
      const paused = await until(() => deskPaused(A.d), 3000, 20);
      const pauseMs = Date.now() - tHide;
      await sleep(2000);
      const stayed = await deskPaused(A.d) && !(await remoteState(A.d)).fire;
      await touch('touchEnd', []);
      await A.p.page.evaluate(() => { window.__vis = 'visible'; document.dispatchEvent(new Event('visibilitychange')); });
      const t1 = Date.now();
      const again = await connected(A.d, A.p, 15000);
      const againMs = Date.now() - t1;
      await sleep(500);
      record('T36d', 'Hidden but still running (Android): FIRE released and game paused at once; nothing steers while away; quick return, still paused',
        !!firing && !!released && !!paused && pauseMs < 1000 && stayed && !!again && againMs < 3000 && await deskPaused(A.d),
        `paused ${pauseMs} ms after hiding, back on ${again} in ${againMs} ms`);
    }
    await A.d.ctx.close(); await A.p.ctx.close();
  }
}

// ── T35 Standalone ──
async function T35() {
  // a. Never paired: no network chunk is loaded at startup.
  const d = await desktop();
  await sleep(2500);
  const startup = await d.page.evaluate(() => performance.getEntriesByType('resource').map(e => e.name.split('/').pop()).filter(n => /^(link|pairing|phonePanel|desktopController)-/.test(n)));
  record('T35a', 'Not paired: no network code is loaded at startup', startup.length === 0, startup.join(', ') || 'none');
  await d.ctx.close();
  // b. Relay unreachable: the game plays; the panel explains; no errors.
  const P = await pairedPair();
  await P.p.ctx.close();
  await stopRelay();
  const e0 = errors.length;
  await P.d.page.reload(); await P.d.page.waitForFunction(() => window.__CD__);
  const t0 = Date.now();
  await startMission(P.d);
  await sleep(2500);
  const play = await P.d.page.evaluate(() => ({ running: window.__CD__.G.running, ticks: window.__CD__.G.tick, paused: window.__CD__.G.paused, chip: document.getElementById('hb-phone').dataset.state }));
  await P.d.page.evaluate(() => window.__CD__.pauseGame());
  await openPanel(P.d);
  await P.d.page.click('#ph-link');
  const msg = await until(() => P.d.page.$eval('#phone-ov [data-test=error]', e => e.textContent), 12000);
  record('T35b', 'Relay down: remembered pairing never blocks play; panel explains; no errors', play.running && !play.paused && play.ticks > 100 && /could not be reached/.test(msg || '') && errors.length === e0, `ticks ${play.ticks} in ${Date.now() - t0} ms, chip ${play.chip}`);
  // c. Controller page offline: opens from the cache and says so.
  // A context without request routing: Playwright routing bypasses the service worker.
  const c = await phone(WEB + '/controller.html', await browser.newContext({ ...devices['Pixel 7'] }));
  await c.page.evaluate(() => navigator.serviceWorker.ready.then(() => true));
  await c.page.reload();
  const controlled = await until(() => c.page.evaluate(() => !!navigator.serviceWorker.controller), 8000);
  if (process.env.PHONE_DEBUG) console.log('sw controlled', controlled);
  if (process.env.PHONE_DEBUG) c.page.on('requestfailed', r => console.log('reqfail', r.url(), r.failure() && r.failure().errorText));
  await c.ctx.setOffline(true);
  await c.page.reload();
  const off = await until(() => c.page.$eval('[data-test=msg]', e => e.textContent), 6000);
  if (process.env.PHONE_DEBUG) console.log('offline page', await c.page.evaluate(() => document.body.innerText.slice(0, 200)).catch(e => String(e)));
  record('T35c', 'Controller page offline opens from the cache and shows "No connection"', /offline/i.test(off || ''), off);
  await c.ctx.close(); await P.d.ctx.close();
  await startRelay();
  // d. A build without a relay: the feature says so, the rest is unchanged.
  const s = await desktop(STD);
  await s.page.evaluate(() => document.querySelector('[data-action=openSettings]').click());
  const row = await s.page.$eval('#set-phone-s', e => e.textContent);
  await openPanel(s);
  const una = await s.page.$eval('#phone-ov [data-test=unavailable]', e => e.textContent).catch(() => '');
  const cp = await phone(STD + '/controller.html');
  const cmsg = await until(() => cp.page.$eval('[data-test=msg]', e => e.textContent), 5000);
  record('T35d', 'Build without a relay: Settings row and panel say unavailable; controller page too', /Not available/.test(row) && /not available/.test(una) && /not available/.test(cmsg || ''), `"${row}"`);
  await s.ctx.close(); await cp.ctx.close();
}

// ── T20 additions: the new UI fits at all 15 viewports ──
async function T20p() {
  const rows = [];
  for (const [name, w, h] of VIEWPORTS) {
    const d = await desktop(WEB, { width: w, height: h });
    // `btnSel` limits the 44 px rule to the new phone UI: the Phase 1 Settings screen is unchanged.
    const check = (sel, btnSel = 'button') => d.page.evaluate(([s, bs]) => {
      const box = document.querySelector(s); if (!box) return { ok: false, why: 'missing' };
      const r = box.getBoundingClientRect();
      const inView = r.left >= -1 && r.right <= innerWidth + 1 && r.top >= -1 && r.bottom <= innerHeight + 1;
      const small = [...box.querySelectorAll(bs)].filter(b => b.offsetParent && b.getBoundingClientRect().height < 44).map(b => b.textContent.trim());
      const over = box.scrollWidth > box.clientWidth + 1;
      return { ok: inView && !small.length && !over, inView, small, over };
    }, [sel, btnSel]);
    await d.page.evaluate(() => document.querySelector('[data-action=openSettings]').click());
    await sleep(300);
    const set = await check('#settings-ov .set-box', '.set-phone button');
    await d.page.evaluate(() => { document.querySelector('[data-action=closeSettings]').click(); document.querySelector('[data-action=openPhone]').click(); });
    await d.page.waitForSelector('#ph-link');
    const list = await check('#phone-ov .set-box');
    await d.page.click('#ph-link');
    await d.page.waitForSelector('#ph-qr', { timeout: 10000 }).catch(async e => { throw new Error(name + ': ' + (await d.page.$eval('#ph-body', b => b.innerText.replace(/\s+/g, ' ').slice(0, 200)))); });
    const qr = await check('#phone-ov .set-box');
    const qrSize = await d.page.$eval('#ph-qr', e => Math.round(e.getBoundingClientRect().width));
    if (name === 'desktop-1280x800' || name === 'portrait-390x844') await d.page.screenshot({ path: path.join(OUT, `link-${name}.png`) });
    await d.page.click('#phone-ov >> text=✕ CANCEL');
    rows.push({ name, settings: set.ok, list: list.ok, qr: qr.ok, qrSize, detail: [set, list, qr].filter(x => !x.ok) });
    await d.ctx.close();
  }
  metrics.t20phone = rows;
  record('T20p', 'Settings row, phone panel and QR view fit, ≥ 44 px buttons, at all 15 viewports', rows.every(r => r.settings && r.list && r.qr && r.qrSize >= 120), rows.filter(r => !(r.settings && r.list && r.qr)).map(r => r.name + JSON.stringify(r.detail)).join('; ') || `QR ${Math.min(...rows.map(r => r.qrSize))}–${Math.max(...rows.map(r => r.qrSize))} px`);
}

async function main() {
  await startRelay();
  build('dist-net', RELAY);
  build('dist-std', '');
  await serve('dist-net', WEB_PORT);
  await serve('dist-std', STD_PORT);
  browser = await chromium.launch({ args: ['--disable-features=WebRtcHideLocalIpsWithMdns'] });
  const groups = { T29, T30, T31, T32, T33, T34, T35, T36, T20p };
  try {
    for (const [id, fn] of Object.entries(groups)) {
      if (!want(id)) continue;
      const t0 = Date.now();
      try { await fn(); } catch (e) { record(id, 'group crashed', false, String(e && e.stack || e).split('\n').slice(0, +(process.env.PHONE_ERRLINES || 3)).join(' | ')); }
      console.log(`  (${id}: ${((Date.now() - t0) / 1000).toFixed(1)} s)`);
    }
  } finally {
    await browser.close();
    stopServers();
    if (relayProc) await stopRelay();
  }
  record('T35x', 'No page errors on desktop or phone during the run', errors.length === 0, errors.slice(0, 5).join(' | '));
  writeFileSync(path.join(OUT, 'results.json'), JSON.stringify({ when: new Date().toISOString(), results, metrics }, null, 2));
  const fail = results.filter(r => r.status === 'FAIL').length;
  console.log(`\n${results.length - fail} pass, ${fail} fail`);
  process.exitCode = fail ? 1 : 0;
}
main().catch(e => { console.error(e); stopServers(); process.exit(2); });
