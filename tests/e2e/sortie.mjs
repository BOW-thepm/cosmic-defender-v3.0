// Phase 2.2b Sortie prototype tests (S1–S9; S10 reduced motion added in 2.3a; S11 backdrop added in 2.3c-1; S12 lighting added in 2.3c-2; S13 world added in 2.3c-3; S14 Harrow Industrial Zone added in 2.3c-4a; S15 Harrow operations added in 2.3c-4b). Everything runs locally: a preview-style
// build (VITE_SORTIE=1, local relay URL), a production build (no flag), the relay under
// `wrangler dev --local` for the phone controller, and Chromium for desktop and phones.
//   node tests/e2e/sortie.mjs          (env SORTIE_ONLY=S2,S8 to run some groups)
import { createRequire } from 'node:module';
import { execSync, spawn } from 'node:child_process';
import { mkdirSync, writeFileSync, readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { toWorld, KEEP_OUT, OPERATIONS } from '../../src/data/harrow.js';

const require = createRequire(import.meta.url);
let chromium, devices;
try { ({ chromium, devices } = require('playwright')); } catch { ({ chromium, devices } = require('/opt/node22/lib/node_modules/playwright')); }

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const OUT = path.join(ROOT, 'tests/e2e/artifacts/sortie');
mkdirSync(OUT, { recursive: true });
const RELAY_PORT = 8787, PRE_PORT = 4191, PROD_PORT = 4192; // the local relay (relay/wrangler.toml dev) accepts the 4191 origin
const PRE = `http://127.0.0.1:${PRE_PORT}`, PROD = `http://127.0.0.1:${PROD_PORT}`;
const ONLY = (process.env.SORTIE_ONLY || '').split(',').filter(Boolean);
const want = id => !ONLY.length || ONLY.includes(id);
const results = [], metrics = {};
const record = (id, name, ok, detail = '') => {
  results.push({ id, name, status: ok ? 'PASS' : 'FAIL', detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${id} ${name}${detail ? ' — ' + detail : ''}`);
};
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function until(fn, ms = 10000, step = 50) {
  const t0 = Date.now();
  for (;;) { const v = await fn().catch(() => null); if (v) return v; if (Date.now() - t0 > ms) return null; await sleep(step); }
}

// ── Builds and servers ──
const procs = [];
async function up(url) { try { return (await fetch(url)).ok; } catch { return false; } }
const vite = path.join(ROOT, 'node_modules/vite/bin/vite.js');
function build(outDir, env) {
  execSync(`"${process.execPath}" "${vite}" build --outDir ${outDir} --emptyOutDir --logLevel warn`, { cwd: ROOT, stdio: 'inherit', env: { ...process.env, VITE_SORTIE: '', VERCEL_ENV: '', ...env } });
}
async function serve(outDir, port) {
  // Phase 2.3b: a server left running on the port would be tested instead of this build (vite --strictPort fails silently here).
  if (await up(`http://127.0.0.1:${port}/`)) throw new Error(`port ${port} is already serving something: stop it first`);
  procs.push(spawn(process.execPath, [vite, 'preview', '--outDir', outDir, '--port', String(port), '--strictPort', '--host', '127.0.0.1', '--bypass-lock'], { cwd: ROOT, stdio: 'ignore', detached: true }));
  if (!(await until(() => up(`http://127.0.0.1:${port}/`), 20000, 200))) throw new Error('preview did not start on ' + port);
}
const relayUp = () => up(`http://127.0.0.1:${RELAY_PORT}/v1/health`);
async function startRelay() {
  if (await relayUp()) return true;
  procs.push(spawn('npx', ['wrangler', 'dev', '--local', '--port', String(RELAY_PORT)], { cwd: path.join(ROOT, 'relay'), stdio: 'ignore', detached: true, env: { ...process.env, WRANGLER_SEND_METRICS: 'false' } }));
  return !!(await until(relayUp, 60000, 300));
}
function stopAll() {
  for (const p of procs) { try { process.kill(-p.pid); } catch { /* gone */ } }
  try { execSync("pkill -f 'workerd serve'"); } catch { /* none */ }
}

// ── Browser helpers ──
let browser;
const errors = [];
const watch = (page, who) => {
  page.on('pageerror', e => errors.push(`${who}: ${e.message}`));
  page.on('console', m => { if (m.type() === 'error' && !/WebSocket connection|ERR_CONNECTION_REFUSED|Failed to load resource/.test(m.text())) errors.push(`${who} console: ${m.text()}`); });
};
async function open(url, opts = { viewport: { width: 1280, height: 720 } }, who = 'desktop') {
  const ctx = await browser.newContext(opts);
  await ctx.route(/fonts\.(googleapis|gstatic)\.com/, r => r.fulfill({ body: '', contentType: 'text/css' }));
  const page = await ctx.newPage(); watch(page, who);
  await page.goto(url);
  await page.waitForFunction(() => window.__CD__ && window.__CD__.G);
  return { ctx, page };
}
const sortieReady = page => page.waitForFunction(() => window.__CD__.sortie, null, { timeout: 15000 });
const st = page => page.evaluate(() => {
  const C = window.__CD__, G = C.G, S = G.sortie;
  return { tick: G.tick, h: S.flight.heading, vx: S.flight.vx, vz: S.flight.vz, speed: Math.hypot(S.flight.vx, S.flight.vz), shots: S.shots, hits: S.hits, energy: G.energy,
    paused: G.paused, running: G.running, over: G.over, phase: C.sortie.phase(), x: G.ship.pos.x, z: G.ship.pos.z, thrust: S.thrust, turnIn: S.turnIn };
});
const shot = (page, name) => page.screenshot({ path: path.join(OUT, name + '.png') });

// ── S1 Access: hidden, preview-only ──
async function S1() {
  const a = await open(PRE + '/?sortie=1');
  await sortieReady(a.page);
  const s = await a.page.evaluate(() => ({ body: document.body.classList.contains('sortie'), sx: !!document.getElementById('sx'), brief: !document.getElementById('sx-brief').classList.contains('off'), splash: !document.getElementById('splash').classList.contains('off') }));
  record('S1a', 'Preview build: ?sortie=1 opens the Sortie briefing in place of the Classic menu', s.body && s.sx && s.brief && !s.splash, JSON.stringify(s));
  await shot(a.page, 'briefing-desktop');
  await a.ctx.close();
  const b = await open(PRE + '/');
  await sleep(600);
  const c = await b.page.evaluate(() => ({ sortie: !!window.__CD__.sortie, body: document.body.classList.contains('sortie'), sx: !!document.getElementById('sx'), splash: !document.getElementById('splash').classList.contains('off'),
    menu: [...document.querySelectorAll('button')].map(x => x.textContent).filter(t => /sortie/i.test(t)) }));
  record('S1b', 'Without the parameter the page is Classic: menu shown, no Sortie, no menu entry', !c.sortie && !c.body && !c.sx && c.splash && c.menu.length === 0, JSON.stringify(c));
  await b.ctx.close();
  const p = await open(PROD + '/?sortie=1');
  await sleep(1500);
  const d = await p.page.evaluate(() => ({ sortie: !!window.__CD__.sortie, body: document.body.classList.contains('sortie'), sx: !!document.getElementById('sx'), splash: !document.getElementById('splash').classList.contains('off'),
    scripts: performance.getEntriesByType('resource').map(e => e.name.split('/').pop()).filter(n => /\.(js|css)$/.test(n)) }));
  const prodFiles = readdirSync(path.join(ROOT, 'dist-sortie-prod/assets'));
  const prodText = prodFiles.filter(f => /\.(js|css)$/.test(f)).map(f => readFileSync(path.join(ROOT, 'dist-sortie-prod/assets', f), 'utf8')).join('\n');
  const markers = ['sx-canopy', 'SECTOR CLEAR', 'WEAPONS FREE', 'bootSortie', 'sortie/boot', 'SORTIE · PROTOTYPE'];
  const leaked = markers.filter(m => prodText.includes(m));
  const preFiles = readdirSync(path.join(ROOT, 'dist-sortie/assets')).filter(f => /^boot-.*\.js$/.test(f));
  record('S1c', 'Production build: ?sortie=1 stays Classic and no Sortie module, chunk or style is in the bundle', !d.sortie && !d.body && !d.sx && d.splash && !leaked.length && !prodFiles.some(f => /^boot-/.test(f)) && preFiles.length === 1,
    `prod loads ${d.scripts.join(', ')}; markers leaked: ${leaked.join(',') || 'none'}; preview chunk ${preFiles[0]}`);
  metrics.bundles = {
    prodMain: prodFiles.filter(f => /^main-.*\.js$/.test(f)).map(f => readFileSync(path.join(ROOT, 'dist-sortie-prod/assets', f)).length)[0],
    previewSortieChunk: readFileSync(path.join(ROOT, 'dist-sortie/assets', preFiles[0])).length,
  };
  await p.ctx.close();
}

// ── S2 Keyboard and mouse ──
async function S2() {
  const { ctx, page } = await open(PRE + '/?sortie=1&seed=21');
  await sortieReady(page);
  await page.keyboard.press('Enter');
  const flying = await until(async () => (await st(page)).phase === 'fly', 3000);
  record('S2a', 'Enter launches from the briefing', !!flying);
  const p = await page.evaluate(() => { const C = window.__CD__, s = C.SHIPS[C.G.sel]; return { max: s.mv * 9, turn: 1.2 + .016 * s.ag, cruise: .45 }; });
  await sleep(2200);
  const cruise = await st(page);
  await page.keyboard.down('w'); await sleep(2000); const fast = await st(page); await page.keyboard.up('w');
  await page.keyboard.down('s'); await sleep(2500); const back = await st(page); await page.keyboard.up('s');
  const fwdBack = (back.vx * Math.sin(back.h) - back.vz * Math.cos(back.h));
  record('S2b', 'Throttle: cruise with no input, W to full speed, S brakes into reverse', Math.abs(cruise.speed - p.max * p.cruise) < .6 && fast.speed > p.max * .93 && fwdBack < 0,
    `cruise ${cruise.speed.toFixed(2)} (exp ${(p.max * p.cruise).toFixed(2)}), full ${fast.speed.toFixed(2)} / ${p.max.toFixed(2)}, reverse ${fwdBack.toFixed(2)}`);
  // Rates per simulated second (ticks), so a slow software renderer does not skew them.
  const k0 = await st(page); await page.keyboard.down('d'); await sleep(600); const k1 = await st(page); await page.keyboard.up('d');
  await sleep(300); const k2 = await st(page); await page.keyboard.down('a'); await sleep(600); const k3 = await st(page); await page.keyboard.up('a');
  const wrapA = a => ((a + 3 * Math.PI) % (2 * Math.PI)) - Math.PI;
  const rRight = wrapA(k1.h - k0.h) / ((k1.tick - k0.tick) / 60), rLeft = wrapA(k3.h - k2.h) / ((k3.tick - k2.tick) / 60);
  record('S2c', 'D turns right (clockwise), A turns left, at the ship\'s turn rate', rRight > p.turn * .7 && rRight <= p.turn + 1e-6 && rLeft < -p.turn * .7 && rLeft >= -p.turn - 1e-6,
    `right ${rRight.toFixed(2)}, left ${rLeft.toFixed(2)} rad/s (rate ${p.turn.toFixed(2)}, eased in over the first ~0.2 s)`);
  await page.mouse.move(640, 360); await sleep(400);
  const m0 = (await st(page)).h; await sleep(500); const m1 = (await st(page)).h;
  await page.mouse.move(1180, 360); await sleep(700); const m2 = (await st(page)).h;
  await page.mouse.move(100, 360); await sleep(700); const m3 = (await st(page)).h;
  await page.mouse.move(640, 360);
  const w = a => ((a + 3 * Math.PI) % (2 * Math.PI)) - Math.PI;
  record('S2d', 'Mouse: centred holds the heading, right of centre turns right, left turns left', Math.abs(w(m1 - m0)) < .01 && w(m2 - m1) > .5 && w(m3 - m2) < -.5, `${w(m1 - m0).toFixed(3)} / ${w(m2 - m1).toFixed(2)} / ${w(m3 - m2).toFixed(2)}`);
  const s0 = (await st(page)).shots;
  await page.mouse.down(); await sleep(900); await page.mouse.up();
  const s1 = (await st(page)).shots;
  await page.keyboard.press(' '); await sleep(250);
  const s2 = (await st(page)).shots;
  record('S2e', 'Left mouse button fires (held = repeat), Space fires', s1 - s0 >= 4 && s2 > s1, `mouse +${s1 - s0}, space +${s2 - s1}`);
  const e0 = (await st(page)).energy; await page.keyboard.press('q'); await sleep(150); const e1 = (await st(page)).energy;
  await page.keyboard.press('e'); await sleep(150);
  const msg = await page.$eval('#sx-msg', el => el.textContent);
  record('S2f', 'Q fires the heavy bolt (energy −30); E reports EMP charge', e0 - e1 > 25, `energy ${e0.toFixed(1)} → ${e1.toFixed(1)}; "${msg}"`);
  await page.keyboard.press('p'); await sleep(200);
  const paused = await page.evaluate(() => ({ p: window.__CD__.G.paused, panel: !document.getElementById('pause-panel').classList.contains('off'), t: window.__CD__.G.tick, label: document.querySelector('#pause-panel [data-action=quitGame]').textContent }));
  await sleep(400); const tP = (await st(page)).tick;
  await shot(page, 'paused-desktop');
  await page.click('#pause-panel [data-action=resumeGame]'); await sleep(300);
  const resumed = await st(page);
  record('S2g', 'P pauses (time stops, pause panel), RESUME continues', paused.p && paused.panel && tP === paused.t && !resumed.paused && resumed.tick > tP, `${paused.label}`);
  await page.keyboard.press('Escape'); await sleep(150);
  await Promise.all([page.waitForURL(u => !/sortie=1/.test(String(u)), { timeout: 8000 }), page.click('#pause-panel [data-action=quitGame]')]);
  await page.waitForFunction(() => window.__CD__);
  await sleep(500);
  const back2 = await page.evaluate(() => ({ url: location.search, splash: !document.getElementById('splash').classList.contains('off'), sortie: !!window.__CD__.sortie }));
  record('S2h', 'EXIT SORTIE returns to the Classic page', !back2.sortie && back2.splash && !/sortie/.test(back2.url), JSON.stringify(back2));
  await ctx.close();
}

// ── S3 Flight variations (scripted ticks: speeds, turns, reverse, arena edge) ──
async function S3() {
  const { ctx, page } = await open(PRE + '/?sortie=1');
  await sortieReady(page);
  const rows = await page.evaluate(() => {
    const C = window.__CD__, G = C.G, out = [];
    const I = o => ({ mx: 0, my: 0, sx: 0, sy: 0, fire: false, taps: 0, spc: 0, sec: 0, dx: 0, dy: 0, ...o });
    const run = (n, inp) => { for (let i = 0; i < n; i++) { C.step(inp); G.enemies.length = 0; G.bullets = G.bullets.filter(b => b.type !== 'enemy'); G.hp = G.maxHp; } };
    const spd = () => Math.hypot(G.sortie.flight.vx, G.sortie.flight.vz);
    for (const ship of [0, 1, 2, 4]) {
      C.sortie.launch(5, ship); C.sortie.hold(true);
      const s = C.SHIPS[ship], max = s.mv * 9, rate = 1.2 + .016 * s.ag;
      const home = () => G.ship.pos.set(0, 0, 0); // each speed check starts mid-arena, away from the edge
      home(); run(180, I({})); const cruise = spd();
      home(); run(180, I({ my: 1 })); const full = spd();
      home(); run(240, I({ my: -1 })); const rev = G.sortie.flight.vx * Math.sin(G.sortie.flight.heading) - G.sortie.flight.vz * Math.cos(G.sortie.flight.heading);
      // A full right turn at full throttle: time for 360°, and the circle stays in the arena.
      run(60, I({ my: 1 }));
      let turned = 0, prevH = G.sortie.flight.heading, t = 0, maxR = 0;
      while (turned < Math.PI * 2 && t < 1200) { run(1, I({ mx: 1, my: 1 })); let d = G.sortie.flight.heading - prevH; d = ((d + 3 * Math.PI) % (2 * Math.PI)) - Math.PI; turned += d; prevH = G.sortie.flight.heading; t++; maxR = Math.max(maxR, Math.hypot(G.ship.pos.x, G.ship.pos.z)); }
      // Straight at the edge at full throttle for 20 s, then a weaving run: never past the hard edge, never NaN.
      for (let i = 0; i < 1200; i++) { run(1, I({ my: 1 })); maxR = Math.max(maxR, Math.hypot(G.ship.pos.x, G.ship.pos.z)); }
      for (let i = 0; i < 1800; i++) { run(1, I({ my: Math.sin(i / 70), mx: Math.sin(i / 23) })); maxR = Math.max(maxR, Math.hypot(G.ship.pos.x, G.ship.pos.z)); }
      out.push({ ship: s.id, max, cruise, full, rev, rate, t360: t / 60, exp360: 2 * Math.PI / rate, maxR, finite: Number.isFinite(G.ship.pos.x + G.ship.pos.z + G.sortie.flight.heading) });
      C.sortie.hold(false);
    }
    return out;
  });
  metrics.flight = rows;
  record('S3a', 'Speeds per ship: cruise 45 %, full throttle = top speed (mv × 9), reverse ≈ −25 %',
    rows.every(r => Math.abs(r.cruise - .45 * r.max) < .02 * r.max && Math.abs(r.full - r.max) < .02 * r.max && Math.abs(r.rev + .25 * r.max) < .03 * r.max),
    rows.map(r => `${r.ship} ${r.cruise.toFixed(1)}/${r.full.toFixed(1)}/${r.rev.toFixed(1)}`).join(' · '));
  record('S3b', 'Hard turn: a full circle takes 2π / turn rate (plus the short ease-in)', rows.every(r => r.t360 >= r.exp360 && r.t360 < r.exp360 + .3),
    rows.map(r => `${r.ship} ${r.t360.toFixed(2)}s (≥${r.exp360.toFixed(2)})`).join(' · '));
  record('S3c', 'Edge runs, circles and weaving never leave the arena (hard radius 68) or produce NaN', rows.every(r => r.maxR <= 68 + 1e-9 && r.finite), rows.map(r => `${r.ship} max r ${r.maxR.toFixed(2)}`).join(' · '));
  await ctx.close();
}

// ── S4 What lines up on screen is what hits (rendered reticle vs simulated bolts) ──
async function S4() {
  for (const [name, vp, mob] of [['desktop', { width: 1280, height: 720 }, false], ['portrait', { width: 390, height: 844 }, true]]) {
    const { ctx, page } = await open(PRE + '/?sortie=1', { viewport: vp, isMobile: mob, hasTouch: mob });
    await sortieReady(page);
    const n = 48; let agree = 0, locks = 0, hitsN = 0; const bad = [];
    for (let i = 0; i < n; i++) {
      await page.evaluate(i => {
        const C = window.__CD__, G = C.G;
        C.sortie.launch(1000 + i, 0); C.sortie.hold(true);
        G.sortie.spawnT = 1e9; G.enemies.length = 0;
        // Ship at rest pointing at a random heading; one frozen enemy near the reticle line.
        const r = (k => () => (k = (k * 16807) % 2147483647) / 2147483647)(7 + i * 13);
        const h = (r() - .5) * 6; G.sortie.flight.heading = h; G.sortie.flight.vx = 0; G.sortie.flight.vz = 0;
        const d = 14 + r() * 30, side = (r() - .5) * 4.4, ti = Math.floor(r() * 3);
        const f = [Math.sin(h), -Math.cos(h)], rt = [Math.cos(h), Math.sin(h)];
        const x = G.ship.pos.x + f[0] * (1.5 + d) + rt[0] * side, z = G.ship.pos.z + f[1] * (1.5 + d) + rt[1] * side;
        const T = new (G.ship.pos.constructor)(x, 0, z);
        G.enemies.push({ id: 5000 + i, ti, boss: false, pos: T, vel: new (G.ship.pos.constructor)(), px: x, pz: z, heading: 0, turn: 0, hp: 50, col: '#ff4400', spd: 0, sT: 0, sR: 1e9, ph: 0, age: 0, mode: 0, side: 1, mT: 0, want: 0 });
      }, i);
      await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
      const hud = await page.evaluate(() => window.__CD__.sortie.hud());
      const hit = await page.evaluate(() => {
        const C = window.__CD__, G = C.G, I = o => ({ mx: 0, my: -1, sx: 0, sy: 0, fire: false, taps: 0, spc: 0, sec: 0, dx: 0, dy: 0, ...o });
        G.sortie.flight.vx = 0; G.sortie.flight.vz = 0;
        C.step(I({ taps: 1, my: 0 }));
        G.ship.pos.x -= 0; // ship keeps its line: bolts do not inherit velocity
        for (let k = 0; k < 110; k++) C.step(I({}));
        const e = G.enemies[0]; return !e || e.hp < 50;
      });
      if (hud.onTarget) locks++; if (hit) hitsN++;
      if (hud.onTarget === hit) agree++; else bad.push(i);
      if (Math.abs(hud.reticle.x - vp.width / 2) > 1.5) bad.push('x' + i);
    }
    await page.evaluate(() => window.__CD__.sortie.hold(false));
    record('S4' + (name === 'desktop' ? 'a' : 'b'), `${name}: the drawn reticle turns amber exactly when a shot will hit (and sits at screen centre)`, agree === n && !bad.length && locks > 8 && n - locks > 8,
      `${agree}/${n} agree, ${locks} on target, ${hitsN} hits${bad.length ? ', bad ' + bad.join(',') : ''}`);
    await ctx.close();
  }
}

// ── S5 Screen sizes and orientations ──
const VIEWS = [
  ['desktop-1280x720', { viewport: { width: 1280, height: 720 } }],
  ['desktop-1920x1080', { viewport: { width: 1920, height: 1080 } }],
  ['laptop-1366x768', { viewport: { width: 1366, height: 768 } }],
  ['tablet-portrait-820x1180', { viewport: { width: 820, height: 1180 }, isMobile: true, hasTouch: true }],
  ['phone-portrait-390x844', { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }],
  ['phone-landscape-844x390', { viewport: { width: 844, height: 390 }, isMobile: true, hasTouch: true }],
  ['small-phone-360x640', { viewport: { width: 360, height: 640 }, isMobile: true, hasTouch: true }],
];
async function S5() {
  const rows = [];
  for (const [name, opts] of VIEWS) {
    const { ctx, page } = await open(PRE + '/?sortie=1&quality=low', opts, name);
    await sortieReady(page);
    const brief = await page.evaluate(() => { const r = document.getElementById('sx-brief').getBoundingClientRect(); return r.top >= -1 && r.bottom <= innerHeight + 1 && r.left >= -1 && r.right <= innerWidth + 1; });
    await page.evaluate(() => {
      const C = window.__CD__, G = C.G; C.sortie.launch(31, 0); C.sortie.hold(true);
      const wrap = a => { a %= 2 * Math.PI; if (a > Math.PI) a -= 2 * Math.PI; if (a <= -Math.PI) a += 2 * Math.PI; return a; };
      for (let t = 0; t < 60 * 40; t++) {
        const S = G.sortie, sp = G.ship.pos, h = S.flight.heading;
        let best = null, bd = 1e9; for (const e of G.enemies) { const d = Math.hypot(e.pos.x - sp.x, e.pos.z - sp.z); if (d < bd) { bd = d; best = e; } }
        const inp = { mx: 0, my: 0, sx: 0, sy: 0, fire: false, taps: 0, spc: 0, sec: 0, dx: 0, dy: 0 };
        if (best) { const want = Math.atan2(best.pos.x - sp.x, -(best.pos.z - sp.z)), d = wrap(want - h) + .06; inp.mx = Math.max(-1, Math.min(1, d * 4)); inp.fire = Math.abs(d) < .1; }
        C.step(inp);
        if (t > 600 && G.kills >= 2 && best && bd > 12 && bd < 26 && Math.abs(wrap(Math.atan2(best.pos.x - sp.x, -(best.pos.z - sp.z)) - h)) < .15 && G.enemies.length >= 3) break;
      }
    });
    await sleep(400);
    const r = await page.evaluate(() => {
      const box = s => { const e = document.querySelector(s); if (!e || e.offsetParent === null && getComputedStyle(e).position !== 'fixed') return null; const b = e.getBoundingClientRect(); return b.width && b.height ? { l: b.left, t: b.top, r: b.right, b: b.bottom } : null; };
      const inside = b => b && b.l >= -1 && b.t >= -1 && b.r <= innerWidth + 1 && b.b <= innerHeight + 1;
      const hit = (a, b) => a && b && a.l < b.r && b.l < a.r && a.t < b.b && b.t < a.b;
      // Phase 2.3b: in the full cockpit layout the gauges are on the 3D displays (the DOM dash is a hidden mirror).
      const q = window.__CD__.sortie.cockpit, full = q && q.mode() === 'full';
      const disp = full ? q.displays() : [];
      const dash = full ? (disp.length ? { l: Math.min(...disp.map(d => d.x)), t: Math.min(...disp.map(d => d.y)), r: Math.max(...disp.map(d => d.x + d.w)), b: Math.max(...disp.map(d => d.y + d.h)) } : null) : box('.sx-dash');
      const top = box('.sx-top');
      // The Classic menu must never show behind the cockpit (reported once in a 2.3a capture; not reproduced since).
      const classic = [...document.querySelectorAll('.screen')].filter(e => { const c = getComputedStyle(e), b = e.getBoundingClientRect(); return c.display !== 'none' && c.visibility !== 'hidden' && +c.opacity > .01 && b.width > 0 && b.height > 0; }).map(e => e.id);
      const controls = ['#tc-fire', '#tc-spc', '#tc-sec'].map(box).filter(Boolean);
      const touch = document.body.classList.contains('touch-ui');
      // The stick floats where the thumb lands, in the lower-left quarter: keep that area clear too.
      if (touch) controls.push({ l: 0, t: innerHeight * .55, r: innerWidth * .42, b: innerHeight });
      const hud = window.__CD__.sortie.hud();
      return { touch, classic, mode: q ? q.mode() : null, dashIn: inside(dash), topIn: inside(top), overlap: controls.filter(c => hit(dash, c)).length, reticleX: hud.reticle.x, w: innerWidth, brackets: hud.brackets, threats: hud.threats,
        reticleClear: !hit(dash, { l: hud.reticle.x - 20, t: hud.reticle.y - 20, r: hud.reticle.x + 20, b: hud.reticle.y + 20 }), calls: window.__CD__.renderer().info.render.calls, tris: window.__CD__.renderer().info.render.triangles };
    });
    await shot(page, name);
    rows.push({ name, brief, ...r });
    await page.evaluate(() => window.__CD__.sortie.hold(false));
    await ctx.close();
  }
  metrics.views = rows;
  record('S5a', 'Every size: briefing fits, instruments (DOM dash or 3D displays) and top strip on screen, reticle at the centre and not covered, no Classic screen showing', rows.every(r => r.brief && r.dashIn && r.topIn && Math.abs(r.reticleX - r.w / 2) < 1.5 && r.reticleClear && !r.classic.length),
    rows.map(r => `${r.name} ${r.mode}${r.brief && r.dashIn && r.topIn && r.reticleClear && !r.classic.length ? '' : ' ✗' + (r.classic.length ? ' classic:' + r.classic : '')}`).join(' · '));
  record('S5b', 'Touch layouts: instruments never sit under the stick or the FIRE/EMP/BOLT buttons', rows.filter(r => r.touch).every(r => r.overlap === 0) && rows.some(r => r.touch),
    rows.filter(r => r.touch).map(r => `${r.name}: ${r.overlap}`).join(' · '));
  record('S5c', 'Combat is drawn: target brackets in view and threat arrows for the rest', rows.every(r => r.brackets >= 1 && r.brackets + r.threats >= 2), rows.map(r => `${r.name} ${r.brackets}+${r.threats}`).join(' · '));
}

// ── S6 Determinism, fixed step and snapshot/restore in the page ──
async function S6() {
  const { ctx, page } = await open(PRE + '/?sortie=1');
  await sortieReady(page);
  const r = await page.evaluate(() => {
    const C = window.__CD__, G = C.G;
    const inp = t => ({ mx: Math.sin(t / 37), my: Math.cos(t / 53) * .8, sx: 0, sy: 0, fire: (t % 240) < 150, taps: t % 23 === 0 ? 1 : 0, spc: t % 900 === 450 ? 1 : 0, sec: t % 300 === 120 ? 1 : 0, dx: 0, dy: 0 });
    const play = (seed, from, to) => { for (let t = from; t < to && G.running; t++) C.step(inp(t)); return C.sortie.hash(); };
    C.sortie.launch(4242, 0); C.sortie.hold(true); const a = play(4242, 0, 3600);
    C.sortie.launch(4242, 0); C.sortie.hold(true); play(4242, 0, 1800);
    const snap = JSON.parse(JSON.stringify(C.snapshot()));
    const b = play(4242, 1800, 3600);
    C.sortie.launch(999, 2); C.sortie.hold(true); play(999, 0, 500);
    C.sortie.restore(snap); C.sortie.hold(true);
    const c = play(4242, 1800, 3600);
    let classicRefused = '';
    try { C.restore(snap); } catch (e) { classicRefused = e.message; }
    const after = C.sortie.hash();
    // runTicks (the QA fast path) goes through the same step.
    C.sortie.launch(4242, 0); C.sortie.hold(true); for (let t = 0; t < 3600 && G.running; t++) C.runTicks(1, inp(t));
    const d = C.sortie.hash();
    C.sortie.hold(false);
    return { a, b, c, d, snapV: snap.v, mode: snap.mode, classicRefused, unchanged: after === c, kills: G.kills };
  });
  record('S6a', 'Same seed + same inputs → same Sortie (step and runTicks)', r.a === r.b && r.a === r.d, `${r.a} / ${r.b} / ${r.d}`);
  record('S6b', 'Snapshot v2 mid-Sortie → another mission → restore → continue = uninterrupted', r.snapV === 2 && r.mode === 'sortie' && r.c === r.a, `${r.c}`);
  record('S6c', 'Classic restore() still refuses a Sortie snapshot and leaves the mission untouched', /not enabled/.test(r.classicRefused) && r.unchanged, r.classicRefused);
  // Real-time fixed step: simulated time follows the clock, not the frame rate. A frame may run at most
  // 5 ticks (Phase 2.0); time beyond that on a very slow frame is dropped and counted (stepper.dropped).
  await ctx.close();
  // A light page (low tier, small canvas) so this software-GL container can keep frames under the 0.25 s gap limit.
  const L = await open(PRE + '/?sortie=1&quality=low', { viewport: { width: 640, height: 360 } });
  const page2 = L.page; await sortieReady(page2);
  await page2.evaluate(() => window.__CD__.sortie.launch(5, 0)); await sleep(500);
  const snap = () => page2.evaluate(() => [window.__CD__.G.tick, performance.now(), window.__CD__.stepper.dropped]);
  const t0 = await snap(); await sleep(3000); const t1 = await snap();
  const wall = (t1[1] - t0[1]) / 1000, rate = (t1[0] - t0[0]) / wall, accounted = (t1[0] - t0[0] + (t1[2] - t0[2]) * 60) / wall;
  record('S6d', 'Real-time play: ticks run + time dropped on over-long frames = 60 per second of wall time', accounted > 56 && accounted < 63,
    `${rate.toFixed(1)} ticks/s run, ${accounted.toFixed(1)} /s accounted (software GL in this container)`);
  await L.ctx.close();
}

// ── S7 Classic records and storage are untouched ──
async function S7() {
  const { ctx, page } = await open(PRE + '/?sortie=1&seed=8');
  await sortieReady(page);
  const before = await page.evaluate(() => JSON.stringify(Object.fromEntries(Object.keys(localStorage).sort().map(k => [k, localStorage.getItem(k)]))));
  await page.keyboard.press('Enter');
  await page.keyboard.down('Space');
  await page.evaluate(() => { const G = window.__CD__.G; G.hp = 1; G.shield = 0; G.maxShield = 0; G.sRegen = 0; });
  const lost = await until(() => page.evaluate(() => window.__CD__.sortie.phase() === 'debrief'), 90000, 250);
  await page.keyboard.up('Space');
  await shot(page, 'debrief-desktop');
  const deb = await page.evaluate(() => document.getElementById('sx-debrief').textContent.replace(/\s+/g, ' ').trim());
  const after = await page.evaluate(() => JSON.stringify(Object.fromEntries(Object.keys(localStorage).sort().map(k => [k, localStorage.getItem(k)]))));
  record('S7a', 'Ship lost → debrief (score, wave, kills, accuracy) with FLY AGAIN / EXIT', !!lost && /SHIP LOST/.test(deb) && /ACCURACY/.test(deb), deb.slice(0, 120));
  record('S7b', 'A whole Sortie writes nothing to storage: Classic records (cd_v3) unchanged', before === after, `${before.length} chars before, ${after.length} after`);
  await page.click('#sx-again'); await sleep(300);
  const again = await st(page);
  record('S7c', 'FLY AGAIN starts a fresh Sortie', again.phase === 'fly' && again.running && again.tick < 120, `tick ${again.tick}`);
  await ctx.close();
}

// ── S8 Phone controller (paired phone → desktop Sortie over the local relay) ──
async function S8() {
  if (!(await startRelay())) { record('S8', 'Phone controller (local relay)', false, 'relay did not start'); return; }
  const d = await open(PRE + '/');
  await d.page.evaluate(() => document.querySelector('[data-action=openPhone]').click());
  await d.page.waitForSelector('#phone-ov:not(.off) #ph-body > *', { timeout: 10000 });
  await d.page.click('#ph-link');
  const url = await (await d.page.waitForSelector('#ph-qr', { timeout: 10000 })).getAttribute('data-text');
  const pctx = await browser.newContext({ ...devices['Pixel 7'] });
  const p = { ctx: pctx, page: await pctx.newPage() }; watch(p.page, 'phone');
  await p.page.goto(url);
  await p.page.waitForSelector('[data-test=sas]', { timeout: 10000 });
  await d.page.waitForSelector('#phone-ov [data-test=sas]', { timeout: 10000 });
  await p.page.click('text=IT MATCHES'); await d.page.click('#phone-ov [data-test=confirm]');
  await d.page.waitForSelector('#ph-ttl:text-is("PHONE LINKED")', { timeout: 10000 });
  // The desktop switches to the Sortie test page; the remembered pairing reconnects by itself.
  await d.page.goto(PRE + '/?sortie=1&seed=12'); await d.page.waitForFunction(() => window.__CD__ && window.__CD__.sortie);
  const linked = await until(() => d.page.evaluate(() => { const h = window.__NET__ && window.__NET__.holder(); return h && !h.link.closed && h.link.path !== 'connecting' ? h.link.path : null; }), 25000, 250);
  record('S8a', 'Paired phone reconnects to the desktop Sortie page (no new QR)', !!linked, `path ${linked}`);
  if (!linked) { await d.ctx.close(); await pctx.close(); return; }
  const cdp = await pctx.newCDPSession(p.page);
  const touch = async (type, touchPoints) => { try { await cdp.send('Input.dispatchTouchEvent', { type, touchPoints }); } catch (e) { if (!/Must send a TouchStart/.test(String(e))) throw e; } };
  const centre = sel => p.page.$eval(sel, el => { const r = el.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; });
  const tap = async sel => { const c = await centre(sel); await touch('touchStart', [{ x: c[0], y: c[1], id: 5 }]); await sleep(90); await touch('touchEnd', []); await sleep(300); };
  await tap('#tc-fire');
  const fly = await until(async () => (await st(d.page)).phase === 'fly', 4000);
  record('S8b', 'Phone FIRE launches the Sortie from the briefing', !!fly);
  const vp = p.page.viewportSize(), sx = 120, sy = vp.height - 140;
  const a0 = await st(d.page);
  await touch('touchStart', [{ x: sx, y: sy, id: 1 }]); await touch('touchMove', [{ x: sx + 25, y: sy, id: 1 }]); await touch('touchMove', [{ x: sx + 50, y: sy, id: 1 }]);
  await sleep(900);
  const a1 = await st(d.page);
  await touch('touchEnd', []); await sleep(300);
  await touch('touchStart', [{ x: sx, y: sy, id: 1 }]); await touch('touchMove', [{ x: sx, y: sy - 25, id: 1 }]); await touch('touchMove', [{ x: sx, y: sy - 50, id: 1 }]);
  await sleep(1500);
  const a2 = await st(d.page);
  const f = await centre('#tc-fire');
  await touch('touchStart', [{ x: sx, y: sy - 50, id: 1 }, { x: f[0], y: f[1], id: 2 }]);
  await sleep(1200);
  const a3 = await st(d.page);
  await touch('touchEnd', []); await sleep(300);
  const turned = ((a1.h - a0.h + 3 * Math.PI) % (2 * Math.PI)) - Math.PI;
  record('S8c', 'Phone stick right turns the ship right; stick up opens the throttle', turned > .8 && a2.thrust > .85 && a2.speed > a1.speed + 3, `turned +${turned.toFixed(2)} rad, thrust ${a2.thrust.toFixed(2)}, speed ${a1.speed.toFixed(1)} → ${a2.speed.toFixed(1)}`);
  record('S8d', 'Phone FIRE held fires repeatedly (with the stick held)', a3.shots - a2.shots >= 4, `+${a3.shots - a2.shots} shots in 1.2 s`);
  const en0 = (await st(d.page)).energy; await tap('#tc-sec'); const en1 = (await st(d.page)).energy;
  await tap('#tc-pause');
  const pz = await until(async () => (await st(d.page)).paused, 3000);
  await shot(d.page, 'phone-paused-desktop');
  await tap('#tc-pause');
  const rs = await until(async () => !(await st(d.page)).paused, 3000);
  record('S8e', 'Phone BOLT fires the heavy bolt; phone pause pauses and resumes the Sortie', en0 - en1 > 25 && !!pz && !!rs, `energy ${en0.toFixed(0)} → ${en1.toFixed(0)}`);
  await p.page.screenshot({ path: path.join(OUT, 'phone-controller.png') });
  await d.ctx.close(); await pctx.close();
}

// ── S9 Rendering budget (software GL: indicative only) ──
async function S9() {
  const { ctx, page } = await open(PRE + '/?sortie=1&quality=high', { viewport: { width: 1280, height: 720 } });
  await sortieReady(page);
  await page.evaluate(() => window.__CD__.sortie.launch(31, 0));
  await page.keyboard.down('w');
  const samples = [];
  for (let i = 0; i < 10; i++) {
    await sleep(500);
    samples.push(await page.evaluate(() => { const i = window.__CD__.renderer().info; return { calls: i.render.calls, tris: i.render.triangles, geos: i.memory.geometries, tex: i.memory.textures }; }));
  }
  await page.keyboard.up('w');
  const max = k => Math.max(...samples.map(s => s[k]));
  metrics.render = { maxCalls: max('calls'), maxTris: max('tris'), geometries: max('geos'), textures: max('tex') };
  const before = samples[3].geos, after = samples[samples.length - 1].geos; // after the first enemies' pools exist
  record('S9', 'Draw calls and triangles stay within the Classic visual budget (≤ 120 calls, ≤ 30k triangles); no geometry growth', max('calls') <= 120 && max('tris') <= 30000 && after <= before + 2,
    JSON.stringify(metrics.render));
  await ctx.close();
}

// ── S10 Reduced motion (Phase 2.3a): no cockpit roll or camera shake when the system asks for less motion ──
// Each page turns hard (D held) while an enemy is moved onto the ship every frame (rams and
// damage, which shake the camera). The camera is sampled after every rendered frame: its roll
// (the right vector's tilt) and its height change (the eye height is fixed, so any change is shake).
async function S10() {
  const rows = {};
  for (const [name, rm] of [['normal', 'no-preference'], ['reduced', 'reduce']]) {
    const { ctx, page } = await open(PRE + '/?sortie=1&seed=12', { viewport: { width: 1280, height: 720 }, reducedMotion: rm });
    await sortieReady(page);
    await page.keyboard.press('Enter');
    await until(async () => (await st(page)).phase === 'fly', 3000);
    await until(() => page.evaluate(() => window.__CD__.G.enemies.length > 0), 15000);
    await page.keyboard.down('d');
    rows[name] = await page.evaluate(() => new Promise(done => {
      const G = window.__CD__.G, cam = G.camera, right = cam.position.clone(), t0 = performance.now();
      let y0 = null, maxDy = 0, maxRoll = 0, frames = 0;
      const frame = () => {
        G.hp = G.maxHp;
        const e = G.enemies[0]; if (e && G.ship) { e.pos.x = G.ship.pos.x; e.pos.z = G.ship.pos.z; }
        right.set(1, 0, 0).applyQuaternion(cam.quaternion);
        maxRoll = Math.max(maxRoll, Math.abs(Math.asin(Math.max(-1, Math.min(1, right.y)))));
        if (y0 === null) y0 = cam.position.y; maxDy = Math.max(maxDy, Math.abs(cam.position.y - y0));
        frames++;
        if (performance.now() - t0 < 3000) requestAnimationFrame(frame);
        else done({ maxRoll: +maxRoll.toFixed(4), maxDy: +maxDy.toFixed(4), frames, dmg: +G.sortie.dmgTaken.toFixed(1), turnIn: +G.sortie.turnIn.toFixed(2) });
      };
      requestAnimationFrame(frame);
    }));
    await page.keyboard.up('d');
    await ctx.close();
  }
  const n = rows.normal, r = rows.reduced;
  record('S10', 'Reduced motion: no cockpit roll or camera shake (without the setting both are present)',
    r.maxRoll < 1e-4 && r.maxDy < 1e-4 && r.dmg > 0 && n.maxRoll > .01 && n.maxDy > .005 && n.dmg > 0, JSON.stringify(rows));
}

// ── S11 Backdrop (Phase 2.3c-1): a full-circle baked sky and distant bodies that never drift or show parallax ──
async function S11() {
  const idle = "{ mx: 0, my: 0, sx: 0, sy: 0, fire: false, taps: 0, spc: 0, sec: 0, dx: 0, dy: 0 }";
  const pose = (page, x, z, h) => page.evaluate(new Function('a', `return (async () => { const [x, z, hDeg] = a, C = window.__CD__, G = C.G, idle = ${idle};
    G.enemies.forEach(e => { e.pos.y = -999; });
    for (let k = 0; k < 2; k++) { G.sortie.flight.heading = hDeg * Math.PI / 180; G.ship.pos.x = x; G.ship.pos.z = z; G.sortie.flight.vx = 0; G.sortie.flight.vz = 0; C.step(idle); }
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
    const cam = G.camera.position, out = [];
    // 2.3c-3: the world's bodies (Vael, its rings, Corrin) are drawn at the far plane around the camera; measure their direction and angular size.
    G.scene.traverseVisible(o => { if (o.isMesh && o.renderOrder <= -28 && o.renderOrder >= -30) {
      const d = o.position.clone().sub(cam), n = d.length();
      out.push([Math.atan2(d.x, -d.z) * 57.2958, Math.asin(d.y / n) * 57.2958, 2 * Math.atan(o.scale.x / n) * 57.2958]); } });
    return out; })()`), [x, z, h]);
  const rows = {};
  for (const tier of ['low', 'high']) {
    const { ctx, page } = await open(PRE + `/?sortie=1&quality=${tier}`);
    await sortieReady(page);
    await page.evaluate(() => { const C = window.__CD__; C.sortie.launch(31, 0); C.sortie.hold(true); document.querySelectorAll('#sx-banner,#sx-msg').forEach(e => { e.style.display = 'none'; }); });
    const s = await page.evaluate(() => {
      const G = window.__CD__.G, bg = G.scene.background; let dome = 0, classicStars = 0;
      G.scene.traverseVisible(o => { if (o.isMesh && o.renderOrder === -10) dome++; if (o.isPoints && (o.renderOrder === -8 || o === G.bgStars)) classicStars++; });
      return { cube: !!(bg && bg.isTexture && (bg.isCubeTexture || bg.image && bg.image.length === 6 || bg.mapping === 301)), dome, classicStars, wisps: G.nebulas.filter(n => n.visible).length, env: window.__CD__.sortie.env() };
    });
    // The distant bodies from 5 arena positions × 4 headings: bearing, elevation and size must not change.
    const seen = [];
    for (const [x, z] of [[0, 0], [60, 0], [-60, 0], [0, 60], [0, -60]]) for (const h of [0, 90, 180, 270]) seen.push(await pose(page, x, z, h));
    const all = seen.filter(v => v.length), ref = all[0] || [];
    const spread = ref.map((_, i) => Math.max(...[0, 1, 2].map(k => Math.max(...all.map(v => v[i][k])) - Math.min(...all.map(v => v[i][k])))));
    // Drift: the same view 3 s apart (simulation held): the sky must be pixel-identical above the instruments.
    await pose(page, 0, 0, 340);
    const clip = { x: 0, y: 60, width: 1280, height: 180 };
    const a = await page.screenshot({ clip }); await sleep(3000); const b = await page.screenshot({ clip });
    rows[tier] = { ...s, bodies: ref.length, views: all.length, maxSpreadDeg: +Math.max(0, ...spread).toFixed(4), still: Buffer.compare(a, b) === 0 };
    await ctx.close();
  }
  metrics.backdrop = rows;
  const L = rows.low, H = rows.high;
  record('S11a', 'Sortie backdrop: baked cube-map sky as background; Classic dome, wisps, star layers and bodies hidden; low tier ≤ 6 MB and ≤ 150 ms',
    [L, H].every(r => r.cube && !r.dome && !r.classicStars && !r.wisps && r.env && r.env.classicBodiesHidden) && L.env.skyBytes <= 6 * 1048576 && L.env.totalMs <= 150, JSON.stringify({ low: L.env, high: H.env }));
  record('S11b', 'Celestial bodies keep bearing, elevation and size from 5 arena positions × 4 headings (no parallax)',
    [L, H].every(r => r.bodies >= 3 && r.maxSpreadDeg < .01), `low ${L.bodies} bodies in ${L.views} views, spread ${L.maxSpreadDeg}°; high ${H.maxSpreadDeg}°`);
  record('S11c', 'No background drift: the sky is pixel-identical 3 s apart', L.still && H.still, `low ${L.still}, high ${H.still}`);
  // Classic is untouched: its dome, wisps, star layers and bodies are still drawn, and its background is still a colour.
  const c = await open(PRE + '/');
  await sleep(800);
  const k = await c.page.evaluate(() => { const G = window.__CD__.G; let dome = 0, bodies = 0, stars = 0;
    G.scene.traverseVisible(o => { if (o.isMesh && o.renderOrder === -10) dome++; if (o.isMesh && o.renderOrder === -9) bodies++; if (o.isPoints && o.renderOrder === -8) stars++; });
    return { sortie: !!window.__CD__.sortie, bgColour: !!(G.scene.background && G.scene.background.isColor), dome, bodies, stars, wisps: G.nebulas.filter(n => n.visible).length, bgStars: !!(G.bgStars && G.bgStars.visible) }; });
  record('S11d', 'Classic page keeps its own backdrop (dome, wisps, bodies, star layers, colour background)',
    !k.sortie && k.bgColour && k.dome === 1 && k.bodies >= 2 && k.stars === 2 && k.wisps >= 2 && k.bgStars, JSON.stringify(k));
  await c.ctx.close();
}

// ── S12 Lighting (Phase 2.3c-2): one sun drives the key light, the cockpit light, the bodies, the sky and reflections ──
async function S12() {
  const dirs = () => window.__CD__ && (() => {
    const G = window.__CD__.G, deg = v => { const n = v.clone().normalize(); return [Math.atan2(n.x, -n.z) * 57.29578, Math.asin(n.y) * 57.29578]; };
    const L = { dir: [], hemi: [], point: [], spot: 0 };
    G.scene.traverse(o => { if (!o.isLight) return;
      if (o.isDirectionalLight) L.dir.push({ visible: o.visible, i: o.intensity, d: deg(o.position.clone().sub(o.target.position)) });
      else if (o.isHemisphereLight) L.hemi.push({ visible: o.visible, i: o.intensity, sky: o.color.getHexString(), ground: o.groundColor.getHexString() });
      else if (o.isPointLight) L.point.push({ visible: o.visible, i: o.intensity, dist: o.distance, col: o.color.getHexString() }); });
    const bodies = []; G.scene.traverseVisible(o => { if (o.isMesh && o.material && o.material.uniforms && o.material.uniforms.uSun) bodies.push(deg(o.material.uniforms.uSun.value)); }); // drawn bodies only (2.3c-3: Classic's are hidden on Sortie pages)
    return { L, bodies, fog: G.scene.fog && G.scene.fog.color.getHexString(), lighting: window.__CD__.sortie ? window.__CD__.sortie.lighting() : null };
  })();
  const near = (a, b, tol = .05) => Math.abs(((a[0] - b[0]) % 360 + 540) % 360 - 180) < tol && Math.abs(a[1] - b[1]) < tol; // headings compared modulo 360°
  const { ctx, page } = await open(PRE + '/?sortie=1&quality=high&cockpit=on');
  await sortieReady(page);
  await page.evaluate(() => window.__CD__.sortie.launch(31, 0));
  await sleep(500);
  const s = await page.evaluate(dirs);
  // The cockpit key light, back in world space, for three headings.
  const ck = [];
  for (const h of [0, 120, 250]) {
    ck.push(await page.evaluate(async hDeg => { const C = window.__CD__, G = C.G; C.sortie.hold(true); G.sortie.flight.heading = hDeg * Math.PI / 180;
      C.step({ mx: 0, my: 0, sx: 0, sy: 0, fire: false, taps: 0, spc: 0, sec: 0, dx: 0, dy: 0 });
      await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
      const v = new G.camera.position.constructor(...C.sortie.cockpit.light()).transformDirection(G.camera.matrixWorld).normalize();
      return [Math.atan2(v.x, -v.z) * 57.29578, Math.asin(v.y) * 57.29578]; }, h));
  }
  await ctx.close();
  const sun = s.lighting && s.lighting.sun, key = s.L.dir.filter(d => d.visible && d.i > 0);
  const teal = s.L.point.filter(p => p.visible && p.dist === 70);
  metrics.lighting = { sun, key: key.map(k => k.d), cockpit: ck, bodies: s.bodies, fill: s.L.hemi, fog: s.fog, pointLights: s.L.point.length };
  record('S12a', 'One sun: the key light, the planet and moon shaders and the cockpit key light (at 3 headings) all point at the same sun direction',
    !!sun && key.length === 1 && near(key[0].d, sun) && s.bodies.length >= 2 && s.bodies.every(b => near(b, sun)) && ck.every(c => near(c, sun, .25)),
    `sun ${sun}; key ${key.map(k => k.d.map(v => v.toFixed(2)))}; bodies ${s.bodies.map(b => b.map(v => v.toFixed(1)))}; cockpit ${ck.map(c => c.map(v => v.toFixed(1)))}`);
  record('S12b', 'Teal arena light off, fill restrained (hemisphere < 0.9, was 1.05), one directional and one hemisphere light (none added)',
    teal.length === 0 && s.L.hemi.length === 1 && s.L.hemi[0].i < .9 && s.L.dir.length === 1 && !s.L.spot,
    `teal ${teal.length}; hemi ${JSON.stringify(s.L.hemi)}; directional ${s.L.dir.length}; point lights ${s.L.point.length} (the shared pool and the switched-off teal light)`);
  // Classic keeps its lighting.
  const c = await open(PRE + '/');
  await sleep(800);
  const k = await c.page.evaluate(dirs);
  await c.ctx.close();
  const kd = k.L.dir[0], kt = k.L.point.filter(p => p.visible && p.dist === 70 && p.col === '2fbfae' && p.i === 2.4);
  record('S12c', 'Classic page keeps its own lighting: key light, teal light, hemisphere 1.05, fog colour',
    !k.lighting && kd && Math.abs(kd.i - 1.7) < 1e-6 && kt.length === 1 && k.L.hemi[0].i === 1.05 && k.L.hemi[0].sky === '5a7aa0' && k.fog === '060c18', JSON.stringify({ key: kd, teal: kt.length, hemi: k.L.hemi, fog: k.fog }));
}

// ── S13 World (Phase 2.3c-3): the Gas Giant Frontier — built on budget, ambient motion restores exactly, true regional parallax, simulation untouched ──
async function S13() {
  const idle = { mx: 0, my: 0, sx: 0, sy: 0, fire: false, taps: 0, spc: 0, sec: 0, dx: 0, dy: 0 };
  const rows = {};
  for (const tier of ['low', 'high']) {
    const { ctx, page } = await open(PRE + `/?sortie=1&quality=${tier}&cockpit=off`);
    await sortieReady(page);
    rows[tier] = await page.evaluate(async idle => {
      const C = window.__CD__, G = C.G;
      C.sortie.launch(31, 0); C.sortie.hold(true);
      const view = async (x, z, h) => {
        G.enemies.forEach(e => { e.pos.y = -999; });
        G.sortie.flight.heading = h * Math.PI / 180; G.ship.pos.x = x; G.ship.pos.z = z;
        await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
        const i = G.renderer.info.render; return { calls: i.calls, tris: i.triangles };
      };
      let worst = { calls: 0, tris: 0 };
      for (let h = 0; h < 360; h += 45) { const v = await view(0, 0, h); worst = { calls: Math.max(worst.calls, v.calls), tris: Math.max(worst.tris, v.tris) }; }
      const w = C.sortie.world(), env = C.sortie.env();
      // True parallax of the regional layer: the refinery's drawn direction must equal its true direction from two arena positions.
      const par = [];
      for (const [x, z] of [[0, 0], [60, 0]]) {
        await view(x, z, 350);
        const cam = G.camera.position, ref = w.regional.refineryTrue;
        let g = null; G.scene.traverse(o => { if (o.userData && o.userData.refinery) g = o; });
        const d = g.position.clone().sub(cam).normalize(), t = new cam.constructor(...ref).sub(cam).normalize();
        par.push({ drawn: Math.atan2(d.x, -d.z) * 57.29578, true: Math.atan2(t.x, -t.z) * 57.29578, err: d.angleTo(t) * 57.29578 });
      }
      return { worst, w, env, par };
    }, idle);
    await ctx.close();
  }
  metrics.world = rows;
  const L = rows.low, H = rows.high, MB = 1048576;
  const tex = r => r.w.celestial.bake.bytes + r.env.skyBytes;
  record('S13a', 'Gas Giant Frontier built: Vael ~30°, Ithra horizon ~14° below level, Corrin, refinery, 9 ships of traffic (plus 2 berth tugs since 2.3c-4a), 30k-scale sky statistics',
    [L, H].every(r => r.w && r.w.id === 'gas-giant-frontier' && Math.abs(r.w.celestial.bodies.vael.angularDiameterDeg - 30) < 1 && Math.abs(r.w.celestial.bodies.ithra.horizonDipDeg - 14) < .5
      && r.w.regional.traffic.tankers + r.w.regional.traffic.tugs === 9 && r.w.regional.traffic.berthTugs === 2 && r.env.stars.brighterThanMag1 >= 5 && r.env.stars.brighterThanMag1 <= 60),
    JSON.stringify({ bodies: H.w.celestial.bodies, stars: H.env.stars, traffic: H.w.regional.traffic }));
  record('S13b', 'Budget B: world GPU textures ≤ 16 MB (low) and ≤ 32 MB (high); world-only views ≤ 40 draw calls and ≤ 20k triangles; bakes ≤ 250 ms',
    tex(L) <= 16 * MB && tex(H) <= 32 * MB && [L, H].every(r => r.worst.calls <= 40 && r.worst.tris <= 20000 && r.w.celestial.bake.ms <= 250),
    `textures low ${(tex(L) / MB).toFixed(1)} MB, high ${(tex(H) / MB).toFixed(1)} MB; worst view low ${JSON.stringify(L.worst)}, high ${JSON.stringify(H.worst)}; bake ${L.w.celestial.bake.ms}/${H.w.celestial.bake.ms} ms`);
  const pe = H.par.map(p => p.err), shift = Math.abs(((H.par[1].drawn - H.par[0].drawn) % 360 + 540) % 360 - 180);
  record('S13c', 'Regional layer keeps true direction and true parallax (refinery 15 km: drawn = true direction within 0.01°, and it shifts as the pilot crosses the arena)',
    pe.every(e => e < .01) && shift > 1 && shift < 4, `errors ${pe.map(e => e.toFixed(4))}°; shift over 60 u ${shift.toFixed(2)}°`);

  // Ambient motion is a function of mission time: it moves, and a restored mission shows the same world.
  const { ctx, page } = await open(PRE + '/?sortie=1&quality=low&cockpit=off');
  await sortieReady(page);
  const r = await page.evaluate(async idle => {
    const C = window.__CD__, G = C.G;
    const frame = () => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
    const amb = () => { const w = C.sortie.world(); return JSON.stringify({ c: w.celestial.now, t: w.regional.now, rocks: w.asteroids.now }); };
    C.sortie.launch(4242, 0); C.sortie.hold(true);
    await frame(); const a0 = amb();
    for (let t = 0; t < 1200 && G.running; t++) C.step(idle);
    await frame(); const a1 = amb(), h1 = C.sortie.hash();
    const snap = JSON.parse(JSON.stringify(C.snapshot()));
    for (let t = 0; t < 600 && G.running; t++) C.step(idle);
    await frame(); const a2 = amb();
    C.sortie.launch(999, 2); C.sortie.hold(true); for (let t = 0; t < 300; t++) C.step(idle);
    C.sortie.restore(snap); C.sortie.hold(true);
    await frame(); const a3 = amb(), h3 = C.sortie.hash();
    return { moved: a0 !== a1 && a1 !== a2, same: a1 === a3, hashSame: h1 === h3, a1: a1.slice(0, 300), a3: a3.slice(0, 300) };
  }, idle);
  await ctx.close();
  record('S13d', 'Ambient motion follows mission time: the world moves, and after restore it is exactly the world of the snapshot tick (and the simulation hash matches)',
    r.moved && r.same && r.hashSame, JSON.stringify(r).slice(0, 700));

  // The world never touches the simulation: the seeded autopilot mission reaches the same tick-1800 fingerprint as before 2.3c-3.
  const f = await open(PRE + '/?sortie=1&perf=1&autopilot=1&seed=4242&ship=viper&quality=low');
  await sortieReady(f.page); await sleep(500); await f.page.keyboard.press('Enter');
  await f.page.waitForFunction(() => window.__CD__ && window.__CD__.sortie && window.__CD__.sortie.perf && window.__CD__.sortie.perf().check, null, { timeout: 240000 });
  const check = await f.page.evaluate(() => window.__CD__.sortie.perf().check);
  await f.ctx.close();
  record('S13e', 'Simulation untouched: seeded autopilot fingerprint at tick 1800 is still e2e86078 (headless engine)', check && check.hash === 'e2e86078', JSON.stringify(check));
}

// Phase 2.3c-4a: Harrow Industrial Zone, the first explorable destination (free flight).
async function S14() {
  const W = (x, z) => { const w = toWorld(x, 0, z); return [w[0], w[2]]; };
  const shapes = KEEP_OUT.map(k => ({ id: k.id, mid: W((k.a[0] + k.b[0]) / 2, (k.a[1] + k.b[1]) / 2), from: W((k.a[0] + k.b[0]) / 2, Math.max(k.a[1], k.b[1]) + k.r + 40) }));
  const lane = OPERATIONS.find(o => o.id === 'industrial-recon').waypoints.slice(0, 5).map(([x, z]) => W(x, z));
  // Briefing: ?area=harrow chooses the zone, the briefing says what it is, and the area button switches.
  const { ctx, page } = await open(PRE + '/?sortie=1&area=harrow&quality=low&cockpit=off');
  await sortieReady(page); await sleep(300);
  const brief = await page.evaluate(() => {
    const C = window.__CD__, txt = () => document.getElementById('sx-brief').textContent;
    const a = { sel: C.sortie.areaSel(), text: /Free flight, no hostiles/i.test(txt()), parked: C.G.sortie.area };
    document.getElementById('sx-area').click(); const b = { sel: C.sortie.areaSel(), text: /Hostiles attack/.test(txt()), parked: C.G.sortie.area || null };
    document.getElementById('sx-area').click(); const c = C.sortie.areaSel();
    return { a, b, c };
  });
  record('S14a', 'Area choice: ?area=harrow selects Harrow Industrial Zone, the briefing says it is a free flight with no hostiles, and the AREA button switches to the arena and back',
    brief.a.sel === 'harrow-industrial-zone' && brief.a.text && brief.a.parked === 'harrow-industrial-zone' && brief.b.sel === 'harrow-high-orbit' && brief.b.text && brief.b.parked === null && brief.c === 'harrow-industrial-zone', JSON.stringify(brief));

  const r = await page.evaluate(async ({ shapes, lane }) => {
    const C = window.__CD__, G = C.G;
    const frame = () => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
    const inp = (mx = 0, my = 0) => ({ mx, my, sx: 0, sy: 0, fire: false, taps: 0, spc: 0, sec: 0, dx: 0, dy: 0 });
    const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));
    const steer = ([x, z]) => { const p = G.ship.pos, b = Math.atan2(x - p.x, -(z - p.z)); return inp(Math.max(-1, Math.min(1, wrap(b - G.sortie.flight.heading) * 4)), 1); };
    const inside = (A, x, z) => A.keepOut.some(k => { const sx = k.bx - k.ax, sz = k.bz - k.az, L2 = sx * sx + sz * sz, u = L2 > 0 ? Math.max(0, Math.min(1, ((x - k.ax) * sx + (z - k.az) * sz) / L2)) : 0; return Math.hypot(x - k.ax - sx * u, z - k.az - sz * u) < k.r - 1e-6; });
    C.sortie.launch(77, 0); C.sortie.hold(true);
    await frame();
    const A = C.sortie.area(), start = { x: G.ship.pos.x, z: G.sortie && G.ship.pos.z, area: A.id, hud: document.getElementById('sx-left').textContent, startDrawn: A.drawn };
    // Close approach: every structure, straight at it from the arena side. Never inside; the refinery is drawn at true scale up close.
    let breaches = 0, closest = Infinity, scaleNear = 1, enemies = 0;
    for (const s of shapes) {
      G.ship.pos.x = s.from[0]; G.ship.pos.z = s.from[1]; G.sortie.flight.vx = G.sortie.flight.vz = 0;
      for (let t = 0; t < 900 && G.running; t++) {
        C.step(steer(s.mid));
        if (inside(A, G.ship.pos.x, G.ship.pos.z)) breaches++;
        enemies = Math.max(enemies, G.enemies.length);
      }
      await frame();
      const d = C.sortie.area().drawn; scaleNear = Math.min(scaleNear, d.scale); closest = Math.min(closest, d.distance);
    }
    // The inspection lane, sector by sector: the cockpit names each sector as the ship passes it.
    G.ship.pos.x = lane[0][0] + 30; G.ship.pos.z = lane[0][1]; G.sortie.flight.vx = G.sortie.flight.vz = 0;
    await frame();
    const before = C.sortie.area().callouts.length;
    for (let w = 1; w < lane.length; w++) {
      for (let f = 0; f < 200 && Math.hypot(G.ship.pos.x - lane[w][0], G.ship.pos.z - lane[w][1]) > 8; f++) {
        for (let t = 0; t < 10; t++) C.step(steer(lane[w]));
        await new Promise(r => requestAnimationFrame(r));
      }
    }
    const callouts = C.sortie.area().callouts.slice(before);
    // Outwards at full thrust for 60 s: held inside the zone's edge.
    let maxR = 0;
    for (let t = 0; t < 3600; t++) { C.step(steer([A.centre[0] - 4000, A.centre[1] + 2500])); maxR = Math.max(maxR, Math.hypot(G.ship.pos.x - A.centre[0], G.ship.pos.z - A.centre[1])); }
    // Restore in the zone: same state, same area, same world.
    const amb = () => JSON.stringify(C.sortie.world().regional.now);
    await frame(); const h1 = C.sortie.hash(), a1 = amb(), snap = JSON.parse(JSON.stringify(C.snapshot()));
    for (let t = 0; t < 300; t++) C.step(inp());
    C.sortie.launch(5, 1, 'harrow-high-orbit'); C.sortie.hold(true); for (let t = 0; t < 120; t++) C.step(inp());
    C.sortie.restore(snap); C.sortie.hold(true);
    await frame();
    const restored = { area: C.sortie.area().id, sel: C.sortie.areaSel(), hash: C.sortie.hash() === h1, world: amb() === a1 };
    // World-only budget in the zone, worst of eight headings at three places.
    let worst = { calls: 0, tris: 0 };
    for (const p of [lane[2], shapes[0].from, [A.centre[0], A.centre[1] + 330]]) for (let h = 0; h < 360; h += 45) {
      G.ship.pos.x = p[0]; G.ship.pos.z = p[1]; G.sortie.flight.heading = h * Math.PI / 180;
      await frame(); const i = G.renderer.info.render; worst = { calls: Math.max(worst.calls, i.calls), tris: Math.max(worst.tris, i.triangles) };
    }
    return { start, breaches, closest, scaleNear, enemies, callouts, maxR, hard: A.hard, restored, worst, hp: G.hp === G.maxHp };
  }, { shapes, lane });
  await ctx.close();
  metrics.harrow = r;
  record('S14b', 'Zone launch: the ship starts at the staging point in Harrow Industrial Zone, the HUD says FREE FLIGHT, and no hostiles appear',
    r.start.area === 'harrow-industrial-zone' && /FREE FLIGHT/.test(r.start.hud) && r.enemies === 0, JSON.stringify(r.start));
  record('S14c', 'Close approach: flying straight at each of the 11 structures crossing the plane never enters one; the refinery is drawn at true scale up close',
    r.breaches === 0 && r.scaleNear === 1 && r.closest < 60 && r.hp, `breaches ${r.breaches}; nearest drawn distance ${r.closest.toFixed(1)} u at scale ${r.scaleNear}`);
  record('S14d', 'Sector callouts: flying the inspection lane from the berth end names sectors A to E in turn', ['A', 'B', 'C', 'D', 'E'].every((s, i) => r.callouts.indexOf(s) >= 0 && (i === 0 || r.callouts.indexOf(s) > r.callouts.indexOf(['A', 'B', 'C', 'D', 'E'][i - 1]))), JSON.stringify(r.callouts));
  record('S14e', 'Zone edge: full thrust outwards for 60 s stays inside the 400 u hard edge', r.maxR <= r.hard + 1e-6, `max ${r.maxR.toFixed(2)} u`);
  record('S14f', 'Restore in the zone: the area, the simulation hash and the station traffic all match the snapshot tick', r.restored.area === 'harrow-industrial-zone' && r.restored.sel === 'harrow-industrial-zone' && r.restored.hash && r.restored.world, JSON.stringify(r.restored));
  record('S14g', 'Budget B in the zone: world-only views ≤ 40 draw calls and ≤ 20k triangles', r.worst.calls <= 40 && r.worst.tris <= 20000, JSON.stringify(r.worst));
}

// ── S15 Harrow operations (Phase 2.3c-4b): mission choice, briefing, HUD objective, end, debrief, restore ──
async function S15() {
  const { ctx, page } = await open(PRE + '/?sortie=1&mission=convoy&seed=12&quality=low&cockpit=off');
  await sortieReady(page); await sleep(300);
  const brief = await page.evaluate(() => {
    const C = window.__CD__, txt = () => document.getElementById('sx-brief').textContent;
    const a = { sel: C.sortie.missionSel(), area: C.sortie.areaSel(), code: /OPERATION CONVOY/.test(txt()), obj: document.querySelectorAll('#sx-brief .sx-obj li').length, deploy: /TRAFFIC BERTH/.test(txt()), threats: /THREATS/.test(txt()), notSaved: /not saved/i.test(txt()) };
    const seen = [];
    for (let i = 0; i < 4; i++) { document.getElementById('sx-mission').click(); seen.push(C.sortie.missionSel()); }
    document.getElementById('sx-area').click(); const arena = { area: C.sortie.areaSel(), mission: C.sortie.missionSel(), button: !!document.getElementById('sx-mission') };
    document.getElementById('sx-area').click(); document.getElementById('sx-mission').click(); document.getElementById('sx-mission').click();
    return { a, seen, arena, back: C.sortie.missionSel() };
  });
  record('S15a', 'Mission choice: ?mission=convoy opens the Convoy briefing (story, four objectives, deployment, threats, not-saved note); MISSION cycles intercept → free flight → shield → convoy; the arena has no MISSION button, and back in Harrow it starts again from free flight',
    brief.a.sel === 'convoy' && brief.a.area === 'harrow-industrial-zone' && brief.a.code && brief.a.obj === 4 && brief.a.deploy && brief.a.threats && brief.a.notSaved
    && JSON.stringify(brief.seen) === JSON.stringify(['intercept', null, 'shield', 'convoy']) && brief.arena.area === 'harrow-high-orbit' && brief.arena.mission === null && !brief.arena.button && brief.back === 'convoy', JSON.stringify(brief));

  const r = await page.evaluate(async () => {
    const C = window.__CD__, G = C.G;
    const frame = () => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
    const idle = () => ({ mx: 0, my: 0, sx: 0, sy: 0, fire: false, taps: 0, spc: 0, sec: 0, dx: 0, dy: 0 });
    C.sortie.launch(12, 0, undefined, 'convoy'); C.sortie.hold(true);
    await frame();
    const deploy = { op: C.sortie.mission().id, objective: C.sortie.hud().objective, panel: !document.getElementById('sx-op').classList.contains('off'), tanker: !!C.G.scene.getObjectByName('mission-tanker') };
    for (let t = 0; t < 1700; t++) C.step(idle()); // past the first ambush (70 u along the route)
    await frame();
    const moving = { s: C.sortie.mission().tanker.s, marker: C.sortie.hud().marker, objective: C.sortie.hud().objective };
    // Budgets with the tanker and the first ambush in view.
    let worst = { calls: 0, tris: 0 };
    const hostiles = G.enemies.length;
    for (let h = 0; h < 360; h += 45) { G.sortie.flight.heading = h * Math.PI / 180; await frame(); const i = G.renderer.info.render; worst = { calls: Math.max(worst.calls, i.calls), tris: Math.max(worst.tris, i.triangles) }; }
    // Mid-mission restore: hash and tanker match after flying something else.
    const h1 = C.sortie.hash(), snap = JSON.parse(JSON.stringify(C.snapshot())), t1 = JSON.stringify(C.sortie.mission().tanker);
    for (let t = 0; t < 300; t++) C.step(idle());
    C.sortie.launch(3, 1, 'harrow-high-orbit', null); C.sortie.hold(true); for (let t = 0; t < 60; t++) C.step(idle());
    C.sortie.restore(snap); C.sortie.hold(true); await frame();
    const restored = { hash: C.sortie.hash() === h1, tanker: JSON.stringify(C.sortie.mission().tanker) === t1, mission: C.sortie.missionSel(), phase: C.sortie.phase() };
    // Undefended, the tanker is lost: the mission ends and the debrief says so.
    for (let t = 0; t < 60 * 60 * 4 && G.running; t++) C.step(idle());
    C.sortie.hold(false);
    for (let i = 0; i < 200 && C.sortie.phase() !== 'debrief'; i++) await new Promise(r => setTimeout(r, 50));
    const d = document.getElementById('sx-debrief');
    const debrief = { phase: C.sortie.phase(), result: C.sortie.mission().result, failed: /MISSION FAILED/.test(d.textContent), reason: /KESSEL was destroyed/.test(d.textContent), checks: d.querySelectorAll('.sx-check li').length, notSaved: /Not saved/.test(d.textContent), choose: !!document.getElementById('sx-choose') };
    document.getElementById('sx-choose').click();
    const choose = { phase: C.sortie.phase(), mission: C.sortie.missionSel(), brief: /OPERATION CONVOY/.test(document.getElementById('sx-brief').textContent) };
    return { deploy, moving, worst: { ...worst, hostiles }, restored, debrief, choose };
  });
  await ctx.close();
  metrics.missions = r;
  record('S15b', 'Mission launch: the convoy starts with the objective panel, the objective line and the tanker in the world; the tanker sails and the HUD marks it',
    r.deploy.op === 'convoy' && r.deploy.panel && /FORM UP/.test(r.deploy.objective) && r.deploy.tanker && r.moving.s > 10 && r.moving.marker && r.moving.marker.label === 'HTV KESSEL' && /ROUTE/.test(r.moving.objective), JSON.stringify({ deploy: r.deploy, moving: r.moving }));
  record('S15c', 'Mission restore: a snapshot taken mid-convoy restores the same hash, tanker and mission after flying another Sortie', r.restored.hash && r.restored.tanker && r.restored.mission === 'convoy' && r.restored.phase === 'fly', JSON.stringify(r.restored));
  record('S15d', 'Mission end: an undefended tanker is lost; the debrief says MISSION FAILED with the reason, the objective checklist and the not-saved note; CHOOSE MISSION returns to the briefing',
    r.debrief.phase === 'debrief' && r.debrief.result === 'failed' && r.debrief.failed && r.debrief.reason && r.debrief.checks === 4 && r.debrief.notSaved && r.choose.phase === 'brief' && r.choose.brief, JSON.stringify({ debrief: r.debrief, choose: r.choose }));
  record('S15e', 'Budget during a mission: ≤ 120 draw calls and ≤ 30k triangles with the tanker and an ambush in view', r.worst.hostiles > 0 && r.worst.calls <= 120 && r.worst.tris <= 30000, JSON.stringify(r.worst));

  // Phase 2.3c-4b.1 presentation: labels inside the view, briefing and completion states, the undock strip.
  const sizes = [['desktop', { viewport: { width: 1280, height: 720 } }], ['landscape', { viewport: { width: 844, height: 390 }, isMobile: true, hasTouch: true }], ['portrait', { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }]];
  const pres = {};
  for (const [name, opts] of sizes) {
    const o = await open(PRE + '/?sortie=1&mission=shield&seed=7&quality=low&cockpit=off', opts, name);
    await sortieReady(o.page); await sleep(300);
    pres[name] = await o.page.evaluate(async () => {
      const C = window.__CD__, G = C.G, frame = () => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
      const vis = sel => { const e = document.querySelector(sel); return !!e && getComputedStyle(e).visibility !== 'hidden' && getComputedStyle(e).display !== 'none' && +getComputedStyle(e).opacity > .2; };
      const btn = document.getElementById('sx-launch').getBoundingClientRect();
      const brief = { sym: vis('.sx-sym'), score: vis('.sx-score'), wave: vis('.sx-wave'), launchInView: btn.bottom <= innerHeight && btn.top >= 0, scrim: getComputedStyle(document.getElementById('sx'), '::before').opacity };
      const idle = () => ({ mx: 0, my: 0, sx: 0, sy: 0, fire: false, taps: 0, spc: 0, sec: 0, dx: 0, dy: 0 });
      C.sortie.launch(7, 0, undefined, 'shield'); C.sortie.hold(true);
      for (let t = 0; t < 2600; t++) C.step(idle()); // raid 1 under way
      const raid = G.enemies.find(e => e.role === 'raid');
      const boxes = [];
      for (let k = 0; k < 24; k++) { // the marker all round the view
        G.sortie.flight.heading = Math.atan2(raid.tx - G.ship.pos.x, -(raid.tz - G.ship.pos.z)) + k * Math.PI / 12;
        await frame(); const m = C.sortie.hud().marker; if (m && m.box) boxes.push(m.box);
      }
      const out = boxes.filter(b => b.x < 0 || b.y < 0 || b.x + b.w > innerWidth || b.y + b.h > innerHeight);
      for (let t = 0; t < 60 * 60 * 3 && G.running; t++) C.step(idle()); // undefended: the refinery falls
      await frame(); await frame();
      const done = { result: C.sortie.mission().result, done: C.sortie.hud().done, reticle: C.sortie.hud().reticle, marker: C.sortie.hud().marker, msg: vis('.sx-msg.on') };
      return { brief, n: boxes.length, out, done };
    });
    await o.ctx.close();
  }
  record('S15f', 'Objective labels stay wholly inside the view with the marker at 24 bearings, at desktop, landscape-phone and portrait-phone sizes',
    sizes.every(([n]) => pres[n].n === 24 && pres[n].out.length === 0), JSON.stringify(Object.fromEntries(sizes.map(([n]) => [n, { n: pres[n].n, out: pres[n].out.length }]))));
  record('S15g', 'Briefing: the combat HUD (reticle and tape, score, wave) is put away behind a scrim, and LAUNCH is in view at every size',
    sizes.every(([n]) => { const b = pres[n].brief; return !b.sym && !b.score && !b.wave && b.launchInView && +b.scrim > .9; }), JSON.stringify(Object.fromEntries(sizes.map(([n]) => [n, pres[n].brief]))));
  record('S15h', 'Mission end: no reticle, target or objective marker and no combat message once the result is in',
    sizes.every(([n]) => { const d = pres[n].done; return d.result === 'failed' && d.done === true && d.reticle === null && d.marker === null && !d.msg; }), JSON.stringify(pres.desktop.done));
  // The convoy's undocking call is the compact cinematic strip and leaves within about 3 s.
  {
    const o = await open(PRE + '/?sortie=1&mission=convoy&seed=7&quality=low&cockpit=off');
    await sortieReady(o.page); await sleep(300);
    const u = await o.page.evaluate(async () => {
      const C = window.__CD__, G = C.G, idle = () => ({ mx: 0, my: 0, sx: 0, sy: 0, fire: false, taps: 0, spc: 0, sec: 0, dx: 0, dy: 0 });
      C.sortie.launch(7, 0, undefined, 'convoy'); C.sortie.hold(true);
      while (C.sortie.mission().phase === 'deploy') C.step(idle());
      await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
      const b = document.getElementById('sx-banner'), r = b.getBoundingClientRect();
      const a = { cine: b.classList.contains('cine'), text: b.textContent, h: Math.round(r.height), w: Math.round(r.width), frac: +(r.width * r.height / (innerWidth * innerHeight)).toFixed(3) };
      await new Promise(r => setTimeout(r, 3200));
      return { ...a, goneAfter3s: b.classList.contains('off') && C.sortie.hud().marker && C.sortie.hud().marker.label === 'HTV KESSEL' };
    });
    await o.ctx.close();
    record('S15i', 'Convoy undocking: a compact cinematic strip (under 6% of the screen), gone within about 3 s, after which the tanker is the marked focus',
      u.cine && /UNDOCKING/.test(u.text) && u.frac < .06 && u.goneAfter3s, JSON.stringify(u));
  }
}

// ── Run ──
try {
  console.log('Building preview (VITE_SORTIE=1) and production bundles…');
  build('dist-sortie', { VITE_SORTIE: '1', VITE_RELAY_URL: `ws://127.0.0.1:${RELAY_PORT}` });
  build('dist-sortie-prod', { VITE_RELAY_URL: `ws://127.0.0.1:${RELAY_PORT}` });
  await serve('dist-sortie', PRE_PORT); await serve('dist-sortie-prod', PROD_PORT);
  browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist'] });
  for (const [id, fn] of [['S1', S1], ['S2', S2], ['S3', S3], ['S4', S4], ['S5', S5], ['S6', S6], ['S7', S7], ['S8', S8], ['S9', S9], ['S10', S10], ['S11', S11], ['S12', S12], ['S13', S13], ['S14', S14], ['S15', S15]]) {
    if (!want(id)) continue;
    try { await fn(); } catch (e) { record(id, 'group threw', false, String(e && e.stack || e).split('\n').slice(0, 3).join(' | ')); }
  }
  const real = errors.filter(e => !/favicon/.test(e));
  record('S0', 'No page errors in any Sortie page', real.length === 0, real.slice(0, 5).join(' | '));
} finally {
  if (browser) await browser.close();
  stopAll();
}
const pass = results.filter(r => r.status === 'PASS').length;
writeFileSync(path.join(OUT, 'results.json'), JSON.stringify({ results, metrics }, null, 2));
console.log(`\nSortie: ${pass}/${results.length} passed`);
process.exit(pass === results.length ? 0 : 1);
