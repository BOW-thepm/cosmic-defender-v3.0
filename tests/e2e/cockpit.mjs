// Phase 2.3b: 3D cockpit tests (C1–C15), on a preview-style build (VITE_SORTIE=1) in Chromium.
//   node tests/e2e/cockpit.mjs            (env COCKPIT_ONLY=C1,C5 to run some groups)
// C1 keep-out  C2 occlusion  C3 budgets  C4 lighting  C5 values, mirror and contrast  C6 repaint rate
// C7 seven identities  C8 wave banner  C9 presentation only  C10 fixed to the eye (motion, reduced motion)
// Performance correction: C11 hit flash (look, timing, no forced layout)  C12 hit flash with reduced motion
// C13 cockpit modes on / off / legacy  C14 same seed and inputs, same mission (perf autopilot)
// C15 paint and raster cost during scripted combat
import { createRequire } from 'node:module';
import { execSync, spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const require = createRequire(import.meta.url);
let chromium; try { ({ chromium } = require('playwright')); } catch { ({ chromium } = require('/opt/node22/lib/node_modules/playwright')); }

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const OUT = path.join(ROOT, 'tests/e2e/artifacts/cockpit');
mkdirSync(OUT, { recursive: true });
const PORT = 4193, BASE = `http://127.0.0.1:${PORT}`;
const ONLY = (process.env.COCKPIT_ONLY || '').split(',').filter(Boolean);
const want = id => !ONLY.length || ONLY.includes(id);
const results = [], metrics = {};
const record = (id, name, ok, detail = '') => {
  results.push({ id, name, status: ok ? 'PASS' : 'FAIL', detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${id} ${name}${detail ? ' — ' + detail : ''}`);
};
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function up(url) { try { return (await fetch(url)).ok; } catch { return false; } }
async function until(fn, ms = 10000, step = 50) { const t0 = Date.now(); for (;;) { const v = await fn().catch(() => null); if (v) return v; if (Date.now() - t0 > ms) return null; await sleep(step); } }

const vite = path.join(ROOT, 'node_modules/vite/bin/vite.js');
let server = null;
async function buildAndServe() {
  if (await up(BASE + '/')) throw new Error(`port ${PORT} is already serving something: stop it first (a stale server would be tested instead of this build)`);
  execSync(`"${process.execPath}" "${vite}" build --outDir dist-cockpit --emptyOutDir --logLevel warn`, { cwd: ROOT, stdio: 'inherit', env: { ...process.env, VITE_SORTIE: '1', VERCEL_ENV: '' } });
  server = spawn(process.execPath, [vite, 'preview', '--outDir', 'dist-cockpit', '--port', String(PORT), '--strictPort', '--host', '127.0.0.1', '--bypass-lock'], { cwd: ROOT, stdio: 'ignore', detached: true });
  if (!(await until(() => up(BASE + '/'), 20000, 200))) throw new Error('preview did not start');
}

const VIEWS = {
  'desktop-1280x720': { viewport: { width: 1280, height: 720 } },
  'desktop-1920x1080': { viewport: { width: 1920, height: 1080 } },
  'laptop-1366x768': { viewport: { width: 1366, height: 768 } },
  'short-window-1100x480': { viewport: { width: 1100, height: 480 } },
  'phone-landscape-844x390': { viewport: { width: 844, height: 390 }, isMobile: true, hasTouch: true },
  'phone-portrait-390x844': { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true },
  'tablet-portrait-820x1180': { viewport: { width: 820, height: 1180 }, isMobile: true, hasTouch: true },
  'small-phone-360x640': { viewport: { width: 360, height: 640 }, isMobile: true, hasTouch: true },
};
const EXPECT = { 'desktop-1280x720': 'full', 'desktop-1920x1080': 'full', 'laptop-1366x768': 'full', 'short-window-1100x480': 'minimal',
  'phone-landscape-844x390': 'minimal', 'phone-portrait-390x844': 'helmet', 'tablet-portrait-820x1180': 'helmet', 'small-phone-360x640': 'helmet' };
const SHIPS = ['viper', 'titan', 'zeus', 'wraith', 'seraph', 'phantom', 'nova'];

let browser;
const errors = [];
async function open(view, query = '', { reduced = false, storage = null } = {}) {
  const ctx = await browser.newContext({ ...VIEWS[view], reducedMotion: reduced ? 'reduce' : 'no-preference' });
  await ctx.route(/fonts\.(googleapis|gstatic)\.com/, r => r.fulfill({ body: '', contentType: 'text/css' }));
  if (storage) await ctx.addInitScript(s => localStorage.setItem('cd_v3', s), JSON.stringify(storage));
  const page = await ctx.newPage();
  page.on('pageerror', e => errors.push(`${view}: ${e.message}`));
  page.on('console', m => { if (m.type() === 'error' && !/WebSocket|ERR_CONNECTION_REFUSED|Failed to load resource/.test(m.text())) errors.push(`${view} console: ${m.text()}`); });
  await page.goto(`${BASE}/?sortie=1&quality=low${query}`);
  await page.waitForFunction(() => window.__CD__ && window.__CD__.sortie && window.__CD__.sortie.cockpit, null, { timeout: 20000 });
  return { ctx, page };
}

// The S5 framing: launch seed 31 and turn onto the nearest enemy until a few are in view.
const fight = (page, ship = 'viper', seed = 31) => page.evaluate(({ ship, seed }) => {
  const C = window.__CD__, G = C.G; C.sortie.launch(seed, C.SHIPS.findIndex(s => s.id === ship)); C.sortie.hold(true);
  const wrap = a => { a %= 2 * Math.PI; if (a > Math.PI) a -= 2 * Math.PI; if (a <= -Math.PI) a += 2 * Math.PI; return a; };
  for (let t = 0; t < 60 * 40; t++) {
    const S = G.sortie, sp = G.ship.pos, h = S.flight.heading;
    let best = null, bd = 1e9; for (const e of G.enemies) { const d = Math.hypot(e.pos.x - sp.x, e.pos.z - sp.z); if (d < bd) { bd = d; best = e; } }
    const inp = { mx: 0, my: 0, sx: 0, sy: 0, fire: false, taps: 0, spc: 0, sec: 0, dx: 0, dy: 0 };
    if (best) { const want = Math.atan2(best.pos.x - sp.x, -(best.pos.z - sp.z)), d = wrap(want - h) + .06; inp.mx = Math.max(-1, Math.min(1, d * 4)); inp.fire = Math.abs(d) < .1; }
    C.step(inp);
    if (t > 600 && G.kills >= 2 && best && bd > 12 && bd < 26 && Math.abs(wrap(Math.atan2(best.pos.x - sp.x, -(best.pos.z - sp.z)) - h)) < .15 && G.enemies.length >= 3) break;
  }
  return G.tick;
}, { ship, seed });
const frames = (page, n = 3) => page.evaluate(n => new Promise(r => { let k = 0; const f = () => (++k >= n ? r() : requestAnimationFrame(f)); requestAnimationFrame(f); }), n);

// Coverage (from the cockpit pass alone) checked against the keep-out rules.
const keepOut = page => page.evaluate(() => {
  const q = window.__CD__.sortie.cockpit, cov = q.coverage(4), L = q.limits, mode = q.mode(), W = innerWidth, H = innerHeight, s = cov.scale;
  const at = (x, y) => { const cx = Math.floor(x / s), cy = Math.floor(y / s); return cx >= 0 && cy >= 0 && cx < cov.w && cy < cov.h && cov.rows[cy][cx] === '#'; };
  const dashLim = mode === 'full' ? L.DASH : mode === 'minimal' ? L.LIP : 0;
  // Central combat area: |x| < .80 of the half-width, between the bow band and the dash band.
  let combat = 0, cells = 0;
  for (let y = H * L.BOW + s; y < H * (1 - dashLim) - s; y += s) for (let x = W / 2 - W / 2 * L.STRUT_FULL + s; x < W / 2 + W / 2 * L.STRUT_FULL - s; x += s) { cells++; if (at(x, y)) combat++; }
  // Bow and dash depth on the centre column.
  let bow = 0; for (let y = 0; y < H && at(W / 2, y + s / 2); y += s) bow += s;
  let dash = 0; for (let y = H - 1; y >= 0 && at(W / 2, y - s / 2); y -= s) dash += s;
  // Innermost covered x in the middle band (rows between 20% and 70% of the height).
  let inner = 1;
  for (let y = H * .2; y < H * .7; y += s) for (let x = 0; x < W; x += s) if (at(x, y)) inner = Math.min(inner, Math.abs(x - W / 2) / (W / 2));
  // Touch controls: the buttons (measured) and the stick's quarter.
  const zones = ['tc-fire', 'tc-spc', 'tc-sec'].map(id => document.getElementById(id)).filter(e => e && e.getBoundingClientRect().width).map(e => e.getBoundingClientRect());
  if (document.body.classList.contains('touch-ui')) zones.push({ left: 0, top: H * .55, right: W * .42, bottom: H });
  let underControls = 0;
  for (const z of zones) for (let y = z.top; y < z.bottom; y += s) for (let x = z.left; x < z.right; x += s) if (at(x, y)) underControls++;
  const hud = window.__CD__.sortie.hud(); let reticle = 0;
  for (let y = hud.reticle.y - 40; y < hud.reticle.y + 40; y += 2) for (let x = hud.reticle.x - 40; x < hud.reticle.x + 40; x += 2) if (at(x, y)) reticle++;
  return { mode, combat, cells, bowPct: +(bow / H * 100).toFixed(2), dashPct: +(dash / H * 100).toFixed(2), dashLimPct: dashLim * 100, inner: +inner.toFixed(3), underControls, zones: zones.length, reticle, info: q.info() };
});

// ── C1 keep-out, C8 banner, mode per screen ──
async function C1() {
  const rows = [];
  for (const view of Object.keys(VIEWS)) {
    const { ctx, page } = await open(view);
    await fight(page); await frames(page, 4);
    const k = await keepOut(page);
    // C8: a three-line wave banner must not sit on the reticle or on a target bracket.
    const banner = await page.evaluate(() => {
      const b = document.getElementById('sx-banner'); b.innerHTML = '<small>WAVE 12</small>SECTOR CLEAR<em>+1500</em>'; b.classList.remove('off'); b.style.transition = 'none';
      const r = b.getBoundingClientRect(), hud = window.__CD__.sortie.hud(), R = 40;
      const hit = (a, c) => a.left < c.right && c.left < a.right && a.top < c.bottom && c.top < a.bottom;
      const ret = { left: hud.reticle.x - R, right: hud.reticle.x + R, top: hud.reticle.y - R, bottom: hud.reticle.y + R };
      const boxes = hud.boxes.filter(q => hit(r, { left: q.x - q.s, right: q.x + q.s, top: q.y - q.s - 14, bottom: q.y + q.s + 6 })).length;
      const inside = r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight;
      return { reticle: hit(r, ret), boxes, inside, top: Math.round(r.top), bottom: Math.round(r.bottom) };
    });
    await page.screenshot({ path: path.join(OUT, `${view}.png`) });
    await page.evaluate(() => document.getElementById('sx-banner').classList.add('off'));
    rows.push({ view, ...k, banner });
    await ctx.close();
  }
  metrics.keepOut = rows;
  record('C1a', 'Layout per screen: desktop full, short window and phone landscape minimal, portrait helmet', rows.every(r => r.mode === EXPECT[r.view]), rows.map(r => `${r.view} ${r.mode}`).join(' · '));
  record('C1b', 'Nothing in the central combat area (|x| < .80 between the bow and the dash) and nothing near the reticle', rows.every(r => r.combat === 0 && r.reticle === 0), rows.map(r => `${r.view} ${r.combat}/${r.cells}`).join(' · '));
  record('C1c', 'Struts in the outer fifth: innermost cockpit pixel in the middle band ≥ .80 of the half-width', rows.every(r => r.inner >= .8), rows.map(r => `${r.view} ${r.inner}`).join(' · '));
  record('C1d', 'Bow ≤ 7% of the height; dash ≤ 18% (full), lip ≤ 7% (minimal), none (helmet)', rows.every(r => r.bowPct <= 7.6 && r.dashPct <= r.dashLimPct + .8 && (r.mode !== 'helmet' || r.dashPct === 0)),
    rows.map(r => `${r.view} bow ${r.bowPct}% dash ${r.dashPct}%`).join(' · '));
  record('C1e', 'Touch screens: no cockpit geometry under the stick or the FIRE / EMP / BOLT buttons', rows.filter(r => r.zones).every(r => r.underControls === 0) && rows.some(r => r.zones),
    rows.filter(r => r.zones).map(r => `${r.view} ${r.underControls}`).join(' · '));
  record('C8', 'Wave banner: on screen, clear of the reticle and of target brackets on every screen', rows.every(r => r.banner.inside && !r.banner.reticle && r.banner.boxes === 0),
    rows.map(r => `${r.view} ${r.banner.top}-${r.banner.bottom}${r.banner.reticle || r.banner.boxes ? ' ✗' : ''}`).join(' · '));
}

// ── C2 occlusion over 60 s of scripted combat ──
async function C2() {
  const rows = [];
  for (const view of ['desktop-1280x720', 'phone-landscape-844x390', 'phone-portrait-390x844']) {
    for (const ship of view.startsWith('desktop') ? ['viper', 'titan', 'phantom', 'wraith'] : ['titan']) {
      const { ctx, page } = await open(view, `&ship=${ship}`);
      await fight(page, ship, 77); await frames(page, 3);
      const r = await page.evaluate(async () => {
        const C = window.__CD__, G = C.G, q = C.sortie.cockpit, cov = q.coverage(4), s = cov.scale, cam = G.camera;
        const at = (x, y) => { const cx = Math.floor(x / s), cy = Math.floor(y / s); return cx >= 0 && cy >= 0 && cx < cov.w && cy < cov.h && cov.rows[cy][cx] === '#'; };
        const wrap = a => { a %= 2 * Math.PI; if (a > Math.PI) a -= 2 * Math.PI; if (a <= -Math.PI) a += 2 * Math.PI; return a; };
        const v = new cam.position.constructor(), c = new cam.position.constructor();
        let nE = 0, hE = 0, nB = 0, hB = 0, hEside = 0, hEdash = 0, hBdash = 0, hEnear = 0, nEnear = 0;
        const dashY = innerHeight * (1 - q.limits.DASH); let outer = 0, outer94 = 0;
        const raf = () => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
        for (let k = 0; k < 600 && !G.over; k++) {
          for (let t = 0; t < 6; t++) {
            const S = G.sortie, sp = G.ship.pos, h = S.flight.heading;
            let best = null, bd = 1e9; for (const e of G.enemies) { const d = Math.hypot(e.pos.x - sp.x, e.pos.z - sp.z); if (d < bd) { bd = d; best = e; } }
            const inp = { mx: 0, my: 0, sx: 0, sy: 0, fire: false, taps: 0, spc: 0, sec: 0, dx: 0, dy: 0 };
            if (best) { const want = Math.atan2(best.pos.x - sp.x, -(best.pos.z - sp.z)), d = wrap(want - h) + .06; inp.mx = Math.max(-1, Math.min(1, d * 4)); inp.fire = Math.abs(d) < .1; }
            C.step(inp);
          }
          await raf();
          const test = p => {
            c.set(p.x, p.y || 0, p.z).applyMatrix4(cam.matrixWorldInverse); if (c.z > -.05) return null;
            v.set(p.x, p.y || 0, p.z).project(cam); if (Math.abs(v.x) > 1 || Math.abs(v.y) > 1) return null;
            const y = (-v.y * .5 + .5) * innerHeight, hid = at((v.x * .5 + .5) * innerWidth, y);
            if (Math.abs(v.x) > .8) outer++; if (Math.abs(v.x) > .94) outer94++;
            return hid ? (y > dashY ? 'dash' : 'side') : false;
          };
          const sp = G.ship.pos;
          for (const e of G.enemies) {
            const h = test(e.pos); if (h === null) continue; nE++;
            const near = Math.hypot(e.pos.x - sp.x, e.pos.z - sp.z) < 15; if (near) nEnear++;
            if (h) { hE++; if (h === 'dash') hEdash++; else hEside++; if (near) hEnear++; }
          }
          for (const b of G.bullets) if (b.type === 'enemy') { const h = test(b.pos); if (h === null) continue; nB++; if (h) { hB++; if (h === 'dash') hBdash++; } }
        }
        const pc = (a, b) => +(a / Math.max(1, b) * 100).toFixed(2);
        return { enemySightings: nE, enemyHiddenPct: pc(hE, nE), enemySidePct: pc(hEside, nE), enemyDashPct: pc(hEdash, nE), nearSightings: nEnear, nearHiddenPct: pc(hEnear, nEnear),
          boltSightings: nB, boltHiddenPct: pc(hB, nB), boltDashPct: pc(hBdash, nB), outerPct: pc(outer, nE + nB), outer94Pct: pc(outer94, nE + nB), mode: q.mode() };
      });
      rows.push({ view, ship, ...r });
      await ctx.close();
    }
  }
  metrics.occlusion = rows;
  // Measured against the approved layout. The struts may only cover the outer fifth, which holds 5–10% of all
  // sightings (outerPct); they must leave most of it open: ≤ 4% of enemy sightings hidden overall and ≤ 4% of enemies
  // within 15 u (close enemies sweep past the screen edges). The dash band holds almost no enemies (≤ 1%). Hidden
  // enemies keep their brackets (the head-up glass is drawn above the cockpit). Enemy bolts are reported, not limited:
  // the ones behind the frame are in their last moments before impact, which the damage arcs show.
  record('C2', 'Occlusion over 60 s of combat: ≤ 4% of enemy sightings hidden, ≤ 1% in the dash band, ≤ 4% of enemies within 15 u', rows.every(r => r.enemySightings > 100 && r.enemyHiddenPct <= 4 && r.enemyDashPct <= 1 && r.nearHiddenPct <= 4),
    rows.map(r => `${r.view.split('-')[0]}-${r.view.split('-')[1]} ${r.ship}: enemies ${r.enemyHiddenPct}% (side ${r.enemySidePct}, dash ${r.enemyDashPct}, <15u ${r.nearHiddenPct}% of ${r.nearSightings}) · bolts ${r.boltHiddenPct}% (dash ${r.boltDashPct}) · outer fifth ${r.outerPct}% (>.94: ${r.outer94Pct}%)`).join(' | '));
}

// ── C3 budgets per tier, C7 seven identities ──
async function C3C7() {
  const rows = [], masks = {};
  for (const tier of ['high', 'medium', 'low']) {
    for (const ship of tier === 'low' ? SHIPS : ['titan', 'zeus']) {
      const { ctx, page } = await open('desktop-1280x720', `&ship=${ship}`.replace('quality=low', ''));
      await page.goto(`${BASE}/?sortie=1&quality=${tier}&ship=${ship}`);
      await page.waitForFunction(() => window.__CD__ && window.__CD__.sortie && window.__CD__.sortie.cockpit, null, { timeout: 20000 });
      await fight(page, ship); await frames(page, 4);
      const r = await page.evaluate(() => {
        const C = window.__CD__, q = C.sortie.cockpit, ren = C.renderer();
        const world = (() => { ren.info.reset(); ren.render(C.G.scene, C.G.camera); return { calls: ren.info.render.calls, tris: ren.info.render.triangles }; })();
        const both = (() => { ren.info.reset(); ren.info.autoReset = false; ren.render(C.G.scene, C.G.camera); ren.render(q.scene(), q.camera()); ren.info.autoReset = true; return { calls: ren.info.render.calls, tris: ren.info.render.triangles }; })();
        const st = q.stats(), info = q.info();
        return { mode: q.mode(), shellTris: info.tris, meshes: q.calls(), addCalls: both.calls - world.calls, addTris: both.tris - world.tris, world, atlas: st.atlas, atlasKB: st.kb, rate: st.rate, pages: st.pages,
          textures: ren.info.memory.textures, geometries: ren.info.memory.geometries, programs: ren.info.programs ? ren.info.programs.length : null,
          heapMB: performance.memory ? +(performance.memory.usedJSHeapSize / 1048576).toFixed(1) : null, shows: q.shows(info.ship), contrast: +q.contrast(info.ship).toFixed(2), dpr: ren.getPixelRatio() };
      });
      if (tier === 'low') { const cov = await page.evaluate(() => window.__CD__.sortie.cockpit.coverage(8).rows.join('')); masks[ship] = cov; await page.screenshot({ path: path.join(OUT, `ship-${ship}.png`) }); }
      rows.push({ tier, ship, ...r });
      await ctx.close();
    }
  }
  metrics.budgets = rows;
  const budget = { high: 1500, medium: 1000, low: 600 }, atlasMax = { high: 1024 * 512, medium: 1024 * 512, low: 512 * 512 };
  record('C3a', 'Budgets: ≤ 4 extra draw calls; shell ≤ 1,500 / 1,000 / 600 triangles (high / medium / low)', rows.every(r => r.addCalls <= 4 && r.meshes <= 3 && r.shellTris <= budget[r.tier] && r.addTris <= budget[r.tier]),
    rows.map(r => `${r.tier} ${r.ship} +${r.addCalls} calls ${r.shellTris} tris`).join(' · '));
  record('C3b', 'Display atlas within 1024×512 (512×512 on the low tier); repaint 12 / 8 / 6 Hz by tier', rows.every(r => r.atlas[0] * r.atlas[1] <= atlasMax[r.tier] && r.rate === { high: 12, medium: 8, low: 6 }[r.tier]),
    rows.filter(r => r.ship === 'titan').map(r => `${r.tier} ${r.atlas.join('×')} ${r.atlasKB} KB @${r.rate} Hz`).join(' · '));
  // C7: seven identities.
  const ids = Object.keys(masks);
  let minDiff = 1;
  for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) {
    const a = masks[ids[i]], b = masks[ids[j]]; let d = 0; for (let k = 0; k < a.length; k++) if (a[k] !== b[k]) d++;
    minDiff = Math.min(minDiff, d / a.length);
  }
  const pageSets = new Set(rows.filter(r => r.tier === 'low').map(r => r.pages.join()));
  record('C7', 'Seven distinct cockpits: different shapes on screen (every pair differs) and different display pages', ids.length === 7 && minDiff > .002 && pageSets.size === 7,
    `${ids.length} ships · smallest pairwise shape difference ${(minDiff * 100).toFixed(2)}% of the screen · ${pageSets.size} page sets`);
  // C5 (part): every ship shows every required value somewhere, in text that meets 4.5:1.
  const low = rows.filter(r => r.tier === 'low');
  record('C5a', 'Every ship\'s three displays show hull, shield, energy, speed, throttle, ammo, EMP and bolt; Zeus has mission + reserved fleet pages', low.every(r => !r.shows.missing.length) && low.find(r => r.ship === 'zeus').pages.join() === 'status,mission,fleet',
    low.map(r => `${r.ship}: ${r.pages.join('/')}${r.shows.missing.length ? ' ✗ ' + r.shows.missing : ''}`).join(' · '));
  record('C5b', 'Display text contrast ≥ 4.5:1 for every ship', low.every(r => r.contrast >= 4.5), low.map(r => `${r.ship} ${r.contrast}`).join(' · '));
}

// ── C4 lighting, C5 mirror, C6 repaint rate ──
async function C456() {
  const { ctx, page } = await open('desktop-1280x720', '&ship=titan');
  await fight(page, 'titan'); await frames(page, 3);
  const light = await page.evaluate(async () => {
    const C = window.__CD__, G = C.G, q = C.sortie.cockpit, raf = () => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
    C.sortie.hold(true); await raf(); // hold the simulation, so only the heading set here moves the camera
    const a = q.light(); const h0 = G.sortie.flight.heading;
    G.sortie.flight.heading = h0 + Math.PI; await raf(); const b = q.light();
    G.sortie.flight.heading = h0; await raf(); const c = q.light();
    C.sortie.hold(false);
    return { a, b, c };
  });
  const dot = (u, v) => u[0] * v[0] + u[1] * v[1] + u[2] * v[2];
  record('C4', 'The cockpit light is the world key light in the eye\'s frame: it swings when the ship turns round and returns when it turns back', dot(light.a, light.b) < .5 && dot(light.a, light.c) > .999,
    `facing ${light.a.join(',')} · turned ${light.b.join(',')} · back ${light.c.join(',')}`);

  const mirror = await page.evaluate(() => {
    const C = window.__CD__, G = C.G, d = document.querySelector('.sx-dash'), cs = getComputedStyle(d), r = d.getBoundingClientRect();
    const txt = d.textContent.replace(/\s+/g, ' ');
    const hidden = r.width <= 1 && r.height <= 1 && cs.display !== 'none' && cs.visibility !== 'hidden' && d.getAttribute('aria-hidden') === null;
    const want = [['HULL', Math.ceil(G.hp)], ['SHIELD', Math.ceil(G.shield)], ['ENERGY', Math.ceil(G.energy)]];
    const vals = want.every(([l, v]) => new RegExp(l + '\\s*' + v).test(txt));
    const ammo = G.reloading ? /reloading/.test(txt) : txt.includes(`Ammunition ${G.ammo} of ${G.maxAmmo}`);
    const dispRects = C.sortie.cockpit.displays().every(x => x.x >= 0 && x.x + x.w <= innerWidth && x.y >= innerHeight * .82 && x.y + x.h <= innerHeight);
    return { hidden, vals, ammo, throttle: /throttle \d+%/.test(txt), emp: /EMP( ready| \d+%)/.test(txt), bolt: /BOLT( ready| charging)/.test(txt), role: d.getAttribute('role'), label: d.getAttribute('aria-label'), dispRects, sample: txt.slice(0, 140) };
  });
  const aria = await page.locator('[aria-label="Flight instruments"]').ariaSnapshot().catch(e => 'ERR ' + e.message);
  record('C5c', 'Full layout: the DOM gauges are a visually hidden but accessible mirror with current values; the 3D displays sit in the bottom 18%',
    mirror.hidden && mirror.vals && mirror.ammo && mirror.throttle && mirror.emp && mirror.bolt && mirror.role === 'group' && mirror.dispRects && /HULL/.test(aria), mirror.sample + ' | aria: ' + aria.replace(/\s+/g, ' ').slice(0, 160));

  // C6: live repaint rate (real time, not held) and no repaint while nothing changes.
  const rate = await page.evaluate(async () => {
    const C = window.__CD__, q = C.sortie.cockpit;
    C.sortie.hold(false);
    const s0 = q.stats(); const t0 = performance.now();
    await new Promise(r => setTimeout(r, 3000));
    const s1 = q.stats(), sec = (performance.now() - t0) / 1000;
    C.sortie.hold(true); await new Promise(r => setTimeout(r, 400));
    const s2 = q.stats(); await new Promise(r => setTimeout(r, 1500)); const s3 = q.stats();
    return { uploadsPerSec: +((s1.uploads - s0.uploads) / sec).toFixed(2), paintsPerSec: +((s1.paints - s0.paints) / sec).toFixed(2), rate: s1.rate, heldUploads: s3.uploads - s2.uploads, paintMs: s1.lastPaintMs };
  });
  metrics.repaint = rate;
  record('C6', 'Displays repaint at most at the tier rate while flying, and not at all while nothing changes', rate.uploadsPerSec <= rate.rate + .5 && rate.uploadsPerSec > 0 && rate.heldUploads === 0,
    `${rate.uploadsPerSec} uploads/s (${rate.paintsPerSec} page paints/s, limit ${rate.rate} Hz) · held: ${rate.heldUploads} · last paint ${rate.paintMs} ms`);
  await ctx.close();
}

// ── C9 presentation only, C10 fixed to the eye ──
async function C9C10() {
  const run = async (query, opts) => {
    const { ctx, page } = await open('desktop-1280x720', query, opts);
    const r = await page.evaluate(async () => {
      const C = window.__CD__, G = C.G; C.sortie.launch(4242, 2); C.sortie.hold(true);
      const raf = () => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
      for (let k = 0; k < 40; k++) {
        for (let t = 0; t < 30; t++) C.step({ mx: Math.sin(G.tick / 50), my: 0, sx: 0, sy: 0, fire: G.tick % 9 === 0, taps: 0, spc: 0, sec: 0, dx: 0, dy: 0 });
        await raf();
      }
      return { hash: C.sortie.hash(), tick: G.tick, mode: C.sortie.cockpit.mode() };
    });
    await ctx.close(); return r;
  };
  const a = await run(''), b = await run('&cockpit=helmet'), c = await run('&cockpit=minimal'), d = await run('&cockpit=off'), e = await run('&cockpit=on'), f = await run('&cockpit=legacy');
  const all9 = [a, b, c, d, e, f];
  record('C9a', 'Presentation only: the same inputs give the same Sortie state whatever the cockpit layout or mode (on / off / legacy)', all9.every(r => r.hash === a.hash) && a.mode === 'full' && b.mode === 'helmet' && c.mode === 'minimal' && d.mode === 'off' && e.mode === 'full' && f.mode === 'legacy',
    `${all9.map(r => `${r.mode} ${r.hash}`).join(' · ')} (tick ${a.tick})`);
  // Setting override (cd_v3.settings.cockpitDetail) and the touch rule.
  const { ctx: c1, page: p1 } = await open('desktop-1280x720', '', { storage: { settings: { touchUI: 'auto', controls: 'stick', sens: 1, cockpitDetail: 'helmet' } } });
  const m1 = await p1.evaluate(() => window.__CD__.sortie.cockpit.mode()); await c1.close();
  const { ctx: c2, page: p2 } = await open('phone-landscape-844x390', '&cockpit=full');
  const m2 = await p2.evaluate(() => window.__CD__.sortie.cockpit.mode()); await c2.close();
  record('C9b', 'Layout override from the cd_v3 settings works; touch screens never get the full dashboard', m1 === 'helmet' && m2 === 'minimal', `setting helmet → ${m1} · phone ?cockpit=full → ${m2}`);

  // C10: hits shake and turns bank the world camera, never the cockpit; with reduced motion neither moves.
  for (const reduced of [false, true]) {
    const { ctx, page } = await open('desktop-1280x720', '', { reduced });
    await fight(page); await frames(page, 3);
    const r = await page.evaluate(async () => {
      const C = window.__CD__, G = C.G, q = C.sortie.cockpit, raf = () => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
      const before = q.coverage(4).rows.join(''), camBefore = q.camera().matrixWorld.elements.join();
      // Turn hard and take damage: the world camera rolls and shakes (normal motion).
      C.sortie.hold(false);
      const t0 = performance.now(); let rolled = 0;
      while (performance.now() - t0 < 900) { G.sortie.turnIn = 1; await raf(); rolled = Math.max(rolled, Math.abs(G.camera.up.x) + Math.abs(G.camera.rotation.z)); }
      C.sortie.hold(true);
      const after = q.coverage(4).rows.join(''), camAfter = q.camera().matrixWorld.elements.join();
      return { same: before === after, camSame: camBefore === camAfter };
    });
    record(reduced ? 'C10b' : 'C10a', `Cockpit fixed to the eye${reduced ? ' with reduced motion' : ''}: identical on screen before and after turning`, r.same && r.camSame, JSON.stringify(r));
    await ctx.close();
  }
}

// ── Performance correction: C11–C15 ──
const MODES = { on: '&cockpit=on', off: '&cockpit=off', legacy: '&cockpit=legacy' };
// The original flash (CSS box-shadow keyframes, 0.6 s ease-out): strength (1 - ease(t))², sampled.
const FADE = [[0, 1], [150, .387], [300, .099], [450, .009]];
// Mean colour of the outer 48 px band of a screenshot (decoded in the page).
const edgeMean = (page, png) => page.evaluate(async b64 => {
  const img = new Image(); img.src = 'data:image/png;base64,' + b64; await img.decode();
  const c = document.createElement('canvas'); c.width = img.width; c.height = img.height;
  const x = c.getContext('2d'); x.drawImage(img, 0, 0); const d = x.getImageData(0, 0, c.width, c.height).data, B = 48;
  const m = [0, 0, 0]; let n = 0;
  for (let y = 0; y < c.height; y += 2) for (let X = 0; X < c.width; X += 2) {
    if (X >= B && X < c.width - B && y >= B && y < c.height - B) continue;
    const i = (y * c.width + X) * 4; m[0] += d[i]; m[1] += d[i + 1]; m[2] += d[i + 2]; n++;
  }
  return m.map(v => v / n);
}, png.toString('base64'));
const glowAnims = page => page.evaluate(() => document.getAnimations().filter(a => a.effect && a.effect.target && a.effect.target.classList && a.effect.target.classList.contains('sx-glow'))
  .map(a => ({ id: a.effect.target.id, state: a.playState, t: a.currentTime })));
// Fly with no input until the ship takes a real hit; return the glow animations seen right after it.
const untilHit = page => page.evaluate(async () => {
  const C = window.__CD__, raf = () => new Promise(r => requestAnimationFrame(r));
  const idle = { mx: 0, my: 0, sx: 0, sy: 0, fire: false, taps: 0, spc: 0, sec: 0, dx: 0, dy: 0 };
  const seen = () => document.getAnimations().filter(a => a.effect && a.effect.target && a.effect.target.classList && a.effect.target.classList.contains('sx-glow')).map(a => a.effect.target.id);
  for (let k = 0; k < 400; k++) {
    for (let t = 0; t < 15; t++) C.step(idle);
    await raf();
    const s = seen(); if (s.length) return { tick: C.G.tick, anims: s };
  }
  return { tick: C.G.tick, anims: [] };
});

async function C11C12() {
  const rows = [], reducedRows = [];
  for (const [mode, q] of Object.entries(MODES)) {
    const { ctx, page } = await open('desktop-1280x720', q);
    await page.evaluate(() => { const C = window.__CD__; C.sortie.launch(31, 0); C.sortie.hold(true); });
    await frames(page, 3);
    // Appearance: the two layers carry the original first-keyframe shadows and rest invisible.
    const look = await page.evaluate(() => {
      const g = id => { const e = document.getElementById(id), c = getComputedStyle(e); return { shadow: c.boxShadow, opacity: c.opacity, willChange: c.willChange, display: c.display, pe: c.pointerEvents }; };
      return { sh: g('sx-glow-sh'), hull: g('sx-glow-hull'), vigAnims: document.getAnimations().filter(a => a.effect && a.effect.target && a.effect.target.id === 'sx-vig').length };
    });
    const lookOk = /rgba\(90, 200, 255, 0\.45\) 0px 0px 120px 0px inset/.test(look.sh.shadow) && /rgba\(255, 70, 60, 0\.6\) 0px 0px 160px 0px inset/.test(look.hull.shadow)
      && look.sh.opacity === '0' && look.hull.opacity === '0' && look.sh.willChange === 'opacity' && look.sh.pe === 'none' && look.vigAnims === 0;
    // Timing: 0.6 s, opacity only, following the original fade; a new hit restarts it in its own colour.
    const timing = await page.evaluate(FADE => {
      const C = window.__CD__, out = [];
      C.sortie.hitFlash(true);
      const a = document.getElementById('sx-glow-sh').getAnimations()[0];
      const props = a.effect.getKeyframes().flatMap(k => Object.keys(k).filter(p => !['offset', 'easing', 'composite', 'computedOffset'].includes(p)));
      const dur = a.effect.getTiming().duration;
      a.pause();
      for (const [ms] of FADE) { a.currentTime = ms; out.push(+getComputedStyle(a.effect.target).opacity); }
      a.currentTime = 599; const end = +getComputedStyle(a.effect.target).opacity;
      a.play(); C.sortie.hitFlash(false);
      const list = document.getAnimations().filter(x => x.effect && x.effect.target && x.effect.target.classList.contains('sx-glow'));
      const restart = { count: list.length, id: list[0] && list[0].effect.target.id, t: list[0] && list[0].currentTime, shState: a.playState };
      list.forEach(x => x.finish());
      return { props: [...new Set(props)], dur, out, end, restart, after: +getComputedStyle(document.getElementById('sx-glow-hull')).opacity };
    }, FADE);
    const timingOk = timing.dur === 600 && timing.props.join() === 'opacity' && timing.out.every((v, i) => Math.abs(v - FADE[i][1]) < .03) && timing.end < .01
      && timing.restart.count === 1 && timing.restart.id === 'sx-glow-hull' && timing.restart.t < 50 && timing.restart.shState === 'idle' && timing.after === 0;
    // No forced layout: starting a flash never makes the browser lay the page out.
    const cdp = await ctx.newCDPSession(page); await cdp.send('Performance.enable');
    const metric = async () => Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map(m => [m.name, m.value]));
    const forced = await page.evaluate(() => { const C = window.__CD__; document.body.offsetWidth; const t0 = performance.now(); for (let i = 0; i < 40; i++) C.sortie.hitFlash(i % 2 === 0); return performance.now() - t0; });
    const m0 = await metric();
    await page.evaluate(() => { const C = window.__CD__; for (let i = 0; i < 40; i++) C.sortie.hitFlash(i % 2 === 0); });
    const m1 = await metric();
    const layouts = m1.LayoutCount - m0.LayoutCount;
    await page.evaluate(() => document.getAnimations().filter(a => a.effect && a.effect.target && a.effect.target.classList && a.effect.target.classList.contains('sx-glow')).forEach(a => a.finish()));
    // On screen, frozen at fixed times: the edge band is tinted blue (shield) or red (hull), in every mode.
    const shot = async (kind, ms) => {
      if (kind) await page.evaluate(({ kind, ms }) => { window.__CD__.sortie.hitFlash(kind === 'shield'); document.getAnimations().filter(a => a.effect.target.classList && a.effect.target.classList.contains('sx-glow')).forEach(a => { a.pause(); a.currentTime = ms; }); }, { kind, ms });
      await frames(page, 2);
      const png = await page.screenshot(); if (kind && ms === 0) await page.screenshot({ path: path.join(OUT, `flash-${mode}-${kind}.png`) });
      return edgeMean(page, png);
    };
    const base = await shot(null), sh0 = await shot('shield', 0), sh300 = await shot('shield', 300), hu0 = await shot('hull', 0);
    await page.evaluate(() => document.getAnimations().filter(a => a.effect && a.effect.target && a.effect.target.classList && a.effect.target.classList.contains('sx-glow')).forEach(a => a.finish()));
    const tint = { shieldB: +(sh0[2] - base[2]).toFixed(1), shieldR: +(sh0[0] - base[0]).toFixed(1), shield300B: +(sh300[2] - base[2]).toFixed(1), hullR: +(hu0[0] - base[0]).toFixed(1), hullB: +(hu0[2] - base[2]).toFixed(1) };
    // A real hit from the simulation starts the flash.
    const hit = await untilHit(page);
    rows.push({ mode, lookOk, look, timingOk, timing, layouts, forcedMs: +forced.toFixed(2), tint, hit });
    await ctx.close();

    // C12: reduced motion: no flash at all (the layers are not even drawn), whatever the mode.
    const r = await open('desktop-1280x720', q, { reduced: true });
    await r.page.evaluate(() => { const C = window.__CD__; C.sortie.launch(31, 0); C.sortie.hold(true); C.sortie.hitFlash(true); C.sortie.hitFlash(false); });
    const direct = await glowAnims(r.page);
    const disp = await r.page.evaluate(() => [...document.querySelectorAll('.sx-glow')].map(e => getComputedStyle(e).display));
    const rHit = await untilHit(r.page);
    reducedRows.push({ mode, direct: direct.length, disp, hitTick: rHit.tick, hitAnims: rHit.anims.length, pastHit: rHit.tick > hit.tick });
    await r.ctx.close();
  }
  metrics.hitFlash = rows; metrics.hitFlashReduced = reducedRows;
  record('C11a', 'Hit flash look: shield and hull layers carry the original inset glows (120 px blue .45, 160 px red .6), rest invisible, opacity-only layers',
    rows.every(r => r.lookOk), rows.map(r => `${r.mode} ${r.lookOk ? 'ok' : JSON.stringify(r.look)}`).join(' · '));
  record('C11b', 'Hit flash timing: 0.6 s, opacity only, follows the original fade (1 · .39 · .10 · .01 at 0/150/300/450 ms); a new hit restarts it in its own colour',
    rows.every(r => r.timingOk), rows.map(r => `${r.mode} ${r.timing.out.map(v => v.toFixed(3)).join('/')} end ${r.timing.end}${r.timingOk ? '' : ' ✗ ' + JSON.stringify(r.timing)}`).join(' · '));
  record('C11c', 'Hit flash forces no layout (40 flashes in a row: 0 layouts)', rows.every(r => r.layouts === 0), rows.map(r => `${r.mode} ${r.layouts} layouts`).join(' · '));
  record('C11d', 'Hit flash on screen in every mode: blue edge for shield hits, red for hull hits, fading by 300 ms',
    rows.every(r => r.tint.shieldB > 6 && r.tint.shieldB > r.tint.shieldR && r.tint.hullR > 12 && r.tint.hullR > r.tint.hullB && r.tint.shield300B < r.tint.shieldB / 3),
    rows.map(r => `${r.mode} ${JSON.stringify(r.tint)}`).join(' · '));
  const tR = rows.map(r => r.tint.hullR), tB = rows.map(r => r.tint.shieldB);
  record('C11e', 'Hit flash the same strength in every cockpit mode (within 25%)', Math.min(...tR) / Math.max(...tR) > .75 && Math.min(...tB) / Math.max(...tB) > .75, `hull red ${tR.join('/')} · shield blue ${tB.join('/')}`);
  record('C11f', 'A real hit from the simulation starts the flash', rows.every(r => r.hit.anims.length === 1), rows.map(r => `${r.mode} tick ${r.hit.tick} ${r.hit.anims.join()}`).join(' · '));
  record('C12', 'Reduced motion: no hit flash in any mode (layers not drawn, no animation, also on real hits)',
    reducedRows.every(r => r.direct === 0 && r.disp.every(d => d === 'none') && r.hitAnims === 0 && r.pastHit), reducedRows.map(r => `${r.mode} ${JSON.stringify(r)}`).join(' · '));
}

async function C13() {
  const rows = [];
  for (const view of ['desktop-1280x720', 'phone-landscape-844x390', 'phone-portrait-390x844']) {
    for (const [mode, q] of [['default', ''], ...Object.entries(MODES)]) {
      const { ctx, page } = await open(view, q);
      await fight(page); await frames(page, 4);
      const r = await page.evaluate(() => {
        const C = window.__CD__, q = C.sortie.cockpit, root = document.querySelector('.sx'), canopy = document.querySelector('.sx-canopy'), dash = document.querySelector('.sx-dash');
        const shown = e => !!e && getComputedStyle(e).display !== 'none' && getComputedStyle(e).visibility !== 'hidden' && e.getBoundingClientRect().width > 4;
        let cov = 0; try { cov = q.coverage(4).rows.join('').split('#').length - 1; } catch { cov = -1; }
        const ren = C.renderer(); ren.info.autoReset = false; ren.info.reset();
        return new Promise(res => requestAnimationFrame(() => requestAnimationFrame(() => { const calls = ren.info.render.calls; ren.info.autoReset = true;
          res({ mode: q.mode(), off: q.off(), legacy: q.legacy(), shell: root.classList.contains('sx-shell'), canopy: shown(canopy), dash: shown(dash), cov, calls }); })));
      });
      await page.screenshot({ path: path.join(OUT, `mode-${mode}-${view}.png`) });
      rows.push({ view, cfg: mode, ...r });
      await ctx.close();
    }
  }
  metrics.modes = rows;
  const by = m => rows.filter(r => r.cfg === m);
  record('C13a', 'cockpit=on is the approved 3D cockpit: same layout as the default on every screen, 3D pass drawn, 2D canopy hidden',
    by('on').every(r => { const d = rows.find(x => x.view === r.view && x.cfg === 'default'); return r.mode === d.mode && r.mode === EXPECT[r.view] && r.off === false && r.shell && !r.canopy && r.cov > 0 && d.cov === r.cov; }) && by('default').every(r => r.cov > 0 && !r.canopy),
    rows.filter(r => r.cfg === 'on' || r.cfg === 'default').map(r => `${r.view} ${r.cfg} ${r.mode}: ${r.cov} cells, canopy ${r.canopy}`).join(' · '));
  record('C13b', 'cockpit=off: no 3D cockpit frame and no legacy canopy; instruments still shown',
    by('off').every(r => r.off && !r.legacy && r.shell && !r.canopy && r.dash && r.cov <= 0), by('off').map(r => `${r.view}: canopy ${r.canopy}, dash ${r.dash}, cockpit cells ${r.cov}`).join(' · '));
  record('C13c', 'cockpit=legacy: the original 2D canopy, no 3D cockpit frame',
    by('legacy').every(r => r.off && r.legacy && r.canopy && r.dash && r.cov <= 0), by('legacy').map(r => `${r.view}: canopy ${r.canopy}, cockpit cells ${r.cov}`).join(' · '));
  record('C13d', 'Draw calls per frame: the 3D cockpit adds its pass; off and legacy draw only the world',
    rows.every(r => r.calls > 0) && by('on').every(r => r.calls > rows.find(x => x.view === r.view && x.cfg === 'off').calls), rows.map(r => `${r.view} ${r.cfg} ${r.calls}`).join(' · '));
  // Keep-out and control clearances for cockpit=on (as C1 checks the default) on the phone screens.
  const keep = [];
  for (const view of ['phone-landscape-844x390', 'phone-portrait-390x844', 'desktop-1280x720']) {
    const { ctx, page } = await open(view, '&cockpit=on'); await fight(page); await frames(page, 4);
    keep.push({ view, ...(await keepOut(page)) }); await ctx.close();
  }
  record('C13e', 'cockpit=on keeps the C1 clearances: nothing in the combat area or at the reticle, nothing under the touch controls',
    keep.every(k => k.combat === 0 && k.reticle === 0 && k.underControls === 0 && k.mode === EXPECT[k.view]), keep.map(k => `${k.view} ${k.mode} combat ${k.combat} controls ${k.underControls}`).join(' · '));
}

// The perf autopilot: same seed, same scripted inputs, so the same mission in every cockpit mode.
async function C14() {
  const SEED = 777, rows = [];
  for (const [mode, q] of Object.entries(MODES)) {
    const { ctx, page } = await open('phone-landscape-844x390', `${q}&perf=1&autopilot=1&seed=${SEED}&ship=viper`);
    const r = await page.evaluate(async () => {
      const C = window.__CD__, G = C.G; C.sortie.hold(true); C.sortie.launch();
      // Human input must not matter: feed random inputs, the autopilot replaces them.
      const noise = t => ({ mx: Math.sin(t * 7.3), my: Math.cos(t * 3.1), sx: 0, sy: 0, fire: (t * 13) % 7 < 3, taps: 0, spc: t % 97 === 0 ? 1 : 0, sec: t % 61 === 0 ? 1 : 0, dx: 0, dy: 0 });
      const raf = () => new Promise(r => requestAnimationFrame(r));
      while (G.tick < 1800 && !G.over) { for (let i = 0; i < 30; i++) C.step(noise(G.tick + Math.random() * 1000 | 0)); await raf(); }
      await raf(); await raf();
      return { ...C.sortie.perf(), hash: C.sortie.hash(), over: G.over, mode: C.sortie.cockpit.mode() };
    });
    rows.push({ cfg: mode, ...r }); await ctx.close();
  }
  // Real time (not stepped): the loop runs at whatever frame rate this machine gives; the check hash must agree.
  const { ctx, page } = await open('phone-landscape-844x390', `&cockpit=off&perf=1&autopilot=1&seed=${SEED}&ship=viper`);
  await page.evaluate(() => document.getElementById('sx-perf-run').click());
  await page.evaluate(() => window.__CD__.sortie.launch());
  const live = await until(() => page.evaluate(() => { const p = window.__CD__.sortie.perf(); return p.check ? p : null; }), 70000, 500);
  const probe = await page.evaluate(() => ({ res: document.getElementById('sx-perf-res').textContent }));
  await ctx.close();
  metrics.sameWorkload = { rows, live, probe };
  const h = rows.map(r => r.check && r.check.hash);
  record('C14a', `Same seed + autopilot: identical mission in every cockpit mode (state hash at tick 1800, hits taken)`,
    rows.every(r => r.check && r.check.tick === 1800 && r.check.hash === h[0] && r.hits === rows[0].hits && r.hash === rows[0].hash && r.seed === SEED && r.seedFixed && r.autopilot && r.ship === 'viper') && rows[0].hits > 0,
    rows.map(r => `${r.cfg} seed ${r.seed} check ${r.check && r.check.hash} hits ${r.hits} end ${r.hash}`).join(' · '));
  record('C14b', 'Real-time autopilot run (variable frame rate, probe armed) reaches the same state at tick 1800', !!live && live.check.hash === h[0] && live.seed === SEED,
    live ? `live check ${live.check.hash} hits ${live.hits} · probe "${probe.res}"` : 'no check within 70 s');
}

// C15: paint and raster cost of the hit flash while fighting with the autopilot, in an iPhone-like page
// (896×414 at 2×, two cores: the low tier at 1.25 resolution, as on the iPhone XR). Each mode is traced three
// times for 8 s on top of the same scripted combat: no flash (glow layers hidden), the new flash every 250 ms, and
// the old flash (the replaced box-shadow keyframes, restarted with a forced layout) every 250 ms. The difference
// from "no flash" is what each flash technique costs. Absolute raster depends on the machine; the comparison does not.
const OLD_FLASH_CSS = `.sx-vig.hit { animation: sxHit .6s ease-out; }
@keyframes sxHit { 0% { box-shadow: inset 0 0 120px rgba(90, 200, 255, .45); } 100% { box-shadow: inset 0 0 0 rgba(90, 200, 255, 0); } }
.sx-vig.hit.hull { animation-name: sxHull; }
@keyframes sxHull { 0% { box-shadow: inset 0 0 160px rgba(255, 70, 60, .6); } 100% { box-shadow: inset 0 0 0 rgba(255, 70, 60, 0); } }`;
async function C15() {
  const rows = [];
  for (const [mode, q] of Object.entries(MODES)) {
    const ctx = await browser.newContext({ viewport: { width: 896, height: 414 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true,
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1' });
    await ctx.addInitScript(() => { Object.defineProperty(navigator, 'hardwareConcurrency', { get: () => 2 }); });
    await ctx.route(/fonts\.(googleapis|gstatic)\.com/, r => r.fulfill({ body: '', contentType: 'text/css' }));
    const page = await ctx.newPage(); page.on('pageerror', e => errors.push(`C15 ${mode}: ${e.message}`));
    await page.goto(`${BASE}/?sortie=1${q}&perf=1&autopilot=1&seed=4242&ship=viper`);
    await page.waitForFunction(() => window.__CD__ && window.__CD__.sortie && window.__CD__.sortie.cockpit, null, { timeout: 20000 });
    await page.evaluate(css => { const s = document.createElement('style'); s.id = 'c15-old'; s.textContent = css; document.head.appendChild(s);
      const h = document.createElement('style'); h.id = 'c15-hide'; h.textContent = '.sx-glow { display: none !important; }'; document.head.appendChild(h);
      window.__CD__.sortie.launch(); }, OLD_FLASH_CSS);
    await sleep(3000);
    const cdp = await ctx.newCDPSession(page); await cdp.send('DOM.enable');
    const { root } = await cdp.send('DOM.getDocument', { depth: 0 });
    const backend = async sel => { const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: root.nodeId, selector: sel }); return (await cdp.send('DOM.describeNode', { nodeId })).node.backendNodeId; };
    const glowIds = [await backend('#sx-glow-sh'), await backend('#sx-glow-hull')], vigId = await backend('#sx-vig');
    const trace = async kind => {
      await page.evaluate(kind => {
        clearInterval(window.__flashes); document.getElementById('c15-hide').disabled = kind !== 'none' && kind !== 'old';
        const vig = document.getElementById('sx-vig'); let k = 0;
        if (kind === 'new') window.__flashes = setInterval(() => window.__CD__.sortie.hitFlash(k++ % 3 !== 0), 250);
        if (kind === 'old') window.__flashes = setInterval(() => { const hull = k++ % 3 === 0; vig.classList.toggle('hull', hull); vig.classList.remove('hit'); void vig.offsetWidth; vig.classList.add('hit'); }, 250);
      }, kind);
      await sleep(400);
      const events = [], on = d => events.push(...d.value); cdp.on('Tracing.dataCollected', on);
      const h0 = await page.evaluate(() => window.__CD__.sortie.perf().hits);
      await cdp.send('Tracing.start', { categories: 'devtools.timeline,disabled-by-default-devtools.timeline', transferMode: 'ReportEvents' });
      await sleep(8000);
      const done = new Promise(res => cdp.once('Tracing.tracingComplete', res)); await cdp.send('Tracing.end'); await done; cdp.off('Tracing.dataCollected', on);
      const h1 = await page.evaluate(() => window.__CD__.sortie.perf().hits);
      let raster = 0, paint = 0, forced = 0, glowPaints = 0, vigPaints = 0;
      for (const e of events) {
        if (e.name === 'RasterTask' && e.dur) raster += e.dur / 1000;
        if (e.name === 'Paint' && e.dur) paint += e.dur / 1000;
        if (e.name === 'Paint' && e.args && e.args.data) { if (glowIds.includes(e.args.data.nodeId)) glowPaints++; if (e.args.data.nodeId === vigId) vigPaints++; }
        if (e.name === 'Layout' && e.args && e.args.beginData && e.args.beginData.stackTrace) forced++;
      }
      return { hits: h1 - h0, rasterMs: +raster.toFixed(1), paintMs: +paint.toFixed(1), forced, glowPaints, vigPaints };
    };
    const none = await trace('none'), neu = await trace('new'), old = await trace('old');
    await page.evaluate(() => clearInterval(window.__flashes));
    rows.push({ mode, none, new: neu, old, newCost: +(neu.rasterMs - none.rasterMs).toFixed(1), oldCost: +(old.rasterMs - none.rasterMs).toFixed(1) });
    await ctx.close();
  }
  metrics.paintCost = rows;
  record('C15a', 'Scripted combat (real hits) plus a flash every 250 ms: the new flash never repaints (0 paints of the glow layers); the old one repainted the full-screen vignette every frame',
    rows.every(r => r.new.glowPaints === 0 && r.old.vigPaints > 20 && r.none.hits + r.new.hits + r.old.hits > 0),
    rows.map(r => `${r.mode}: new ${r.new.glowPaints} glow paints · old ${r.old.vigPaints} vignette paints · hits ${r.none.hits}+${r.new.hits}+${r.old.hits}`).join(' · '));
  record('C15b', 'Raster added by the flash: new at most half of the old technique\'s, in every cockpit mode',
    rows.every(r => r.newCost < r.oldCost / 2), rows.map(r => `${r.mode}: none ${r.none.rasterMs} ms · new +${r.newCost} · old +${r.oldCost} (per 8 s)`).join(' · '));
}

try {
  await buildAndServe();
  browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist', '--enable-precise-memory-info'] });
  for (const [id, fn] of [['C1', C1], ['C2', C2], ['C3', C3C7], ['C4', C456], ['C9', C9C10], ['C11', C11C12], ['C13', C13], ['C14', C14], ['C15', C15]]) {
    if (!want(id)) continue;
    try { await fn(); } catch (e) { record(id, 'threw', false, e.stack.split('\n').slice(0, 3).join(' | ')); }
  }
  record('C0', 'No page errors in any cockpit page', errors.length === 0, errors.slice(0, 5).join(' | '));
} finally {
  if (browser) await browser.close();
  if (server) { try { process.kill(-server.pid); } catch { /* gone */ } }
}
writeFileSync(path.join(OUT, 'results.json'), JSON.stringify({ results, metrics }, null, 1));
const pass = results.filter(r => r.status === 'PASS').length;
console.log(`\nCockpit: ${pass}/${results.length} passed`);
process.exit(pass === results.length ? 0 : 1);
