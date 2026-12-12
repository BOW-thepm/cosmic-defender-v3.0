// Phase 2.3b: 3D cockpit tests (C1–C10), on a preview-style build (VITE_SORTIE=1) in Chromium.
//   node tests/e2e/cockpit.mjs            (env COCKPIT_ONLY=C1,C5 to run some groups)
// C1 keep-out  C2 occlusion  C3 budgets  C4 lighting  C5 values, mirror and contrast  C6 repaint rate
// C7 seven identities  C8 wave banner  C9 presentation only  C10 fixed to the eye (motion, reduced motion)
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
  const a = await run(''), b = await run('&cockpit=helmet'), c = await run('&cockpit=minimal'), d = await run('&cockpit=off');
  record('C9a', 'Presentation only: the same inputs give the same Sortie state whatever the cockpit layout, and with the 3D cockpit off', a.hash === b.hash && b.hash === c.hash && c.hash === d.hash && a.mode === 'full' && b.mode === 'helmet' && c.mode === 'minimal' && d.mode === 'off',
    `${a.mode} ${a.hash} · ${b.mode} ${b.hash} · ${c.mode} ${c.hash} · ${d.mode} ${d.hash} (tick ${a.tick})`);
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

try {
  await buildAndServe();
  browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist', '--enable-precise-memory-info'] });
  for (const [id, fn] of [['C1', C1], ['C2', C2], ['C3', C3C7], ['C4', C456], ['C9', C9C10]]) {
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
