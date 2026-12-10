// T20: responsive layout measurements.
//
// Opens the game at 15 viewports (desktop, short desktop, phone portrait and phone
// landscape) and measures the main menu, ship selection and gameplay screens. Each
// measurement that breaks a layout rule becomes a defect key such as
// `hud.overlap:hudR×hudBtns` or `ship.leavesViewAfterLaunchTap`.
//
// The defects present when Phase 0 was approved are stored in
// tests/e2e/responsive-baseline.json as known issues. A run fails only on a defect
// that is NOT in the baseline (a regression) or on a page error. Known issues are
// reported, not failed. A baseline issue that no longer appears is reported as
// resolved, so the baseline can be tightened once Phase 1 fixes it.
//
// Standalone:  node tests/e2e/responsive.mjs [build|legacy] [--update-baseline]
// From qa.mjs: import { runResponsive } and pass an open browser and the game URL.
import { createRequire } from 'node:module';
import { execSync, spawn } from 'node:child_process';
import { mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const THREE_JS = path.join(ROOT, 'node_modules/three/build/three.min.js');
export const BASELINE_PATH = path.join(ROOT, 'tests/e2e/responsive-baseline.json');

// name, width, height, phone (touch + mobile emulation)
export const VIEWPORTS = [
  ['desktop-1920x1080', 1920, 1080, false], ['desktop-1440x900', 1440, 900, false], ['desktop-1366x768', 1366, 768, false],
  ['desktop-1280x800', 1280, 800, false], ['desktop-1024x768', 1024, 768, false],
  ['short-1280x600', 1280, 600, false], ['short-1280x500', 1280, 500, false], ['short-1024x600', 1024, 600, false], ['short-800x600', 800, 600, false],
  ['portrait-390x844', 390, 844, true], ['portrait-375x667', 375, 667, true], ['portrait-360x740', 360, 740, true],
  ['landscape-844x390', 844, 390, true], ['landscape-667x375', 667, 375, true], ['landscape-740x360', 740, 360, true],
];

// Rules. Changing one changes which defects are detected, so regenerate the baseline.
const RULES = {
  minHudFontPx: 9,           // smallest readable HUD text
  maxHudCoveragePct: 10,     // share of the screen covered by HUD panels
  overlapTolerancePx: 2,     // ignore touching edges
  settleTimeoutSeconds: 45,  // max wait for the ship to come to rest after the launch input
};

// The ship's legal movement range, from src/game/player.js (x ±12, y −5..6.5).
const SHIP_BOUNDS = { xMin: -12, xMax: 12, yMin: -5, yMax: 6.5 };

const HUD_SELECTORS = {
  hudL: '.hud-L', hudC: '.hud-C', hudR: '.hud-R', hudBtns: '.hud-btns', killFeed: '#kfeed',
  medalPop: '#ach-pop .ap-box', puTimers: '#pu-timers', ammo: '.ammo-row', controlHint: '#chint',
  musicBtn: '#mbtn', rapidBar: '#rf-ind', toast: '#toast',
};
const HUD_PANELS = ['hudL', 'hudC', 'hudR', 'hudBtns', 'killFeed', 'medalPop', 'puTimers', 'ammo'];

const ADAPTER = `(() => {
  if (window.__CD__) { window.__QA__ = window.__CD__; return; }
  window.__QA__ = { G, LS, PUS, goTo, startGame, quitGame,
    spawnEnemy: _spawnEnemy, collectPU: _collectPU, hitEnemy: _hitEnemy };
})()`;

const SEED = {
  hiScore: 12345, totalKills: 600, bestWave: 6, totalBossKills: 2, gamesPlayed: 9,
  achs: ['firstblood', 'wave5'],
  scores: [{ score: 12345, wave: 6, ship: 'VIPER MK-IV', kills: 120, date: 1700000000000 }],
};

// Which screen a defect key belongs to, for grouping into T20a–T20d.
export const areaOf = key => key.startsWith('menu.') ? 'menu'
  : key.startsWith('shipselect.') ? 'shipselect'
  : key.startsWith('ship.') ? 'ship'
  : 'hud'; // hud.*, touch.*, page.*

async function measureViewport(browser, url, [name, width, height, phone], shotDir) {
  const ctx = await browser.newContext({ viewport: { width, height }, isMobile: phone, hasTouch: phone, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.route(/cdnjs\.cloudflare\.com/, r => r.fulfill({ path: THREE_JS, contentType: 'application/javascript' }));
  await page.route(/fonts\.(googleapis|gstatic)\.com/, r => r.fulfill({ body: '', contentType: 'text/css' }));
  await page.addInitScript(seed => localStorage.setItem('cd_v3', JSON.stringify(seed)), SEED);
  await page.goto(url);
  await page.waitForTimeout(1200);
  await page.evaluate(ADAPTER);
  const m = { viewport: { width, height, phone } };
  const shot = async step => shotDir && page.screenshot({ path: path.join(shotDir, `${name}-${step}.png`) });

  // ── Main menu ──
  await shot('1-menu');
  m.menu = await page.evaluate(() => {
    const s = document.getElementById('splash');
    const btn = [...s.querySelectorAll('button')].find(b => b.textContent.includes('LAUNCH')).getBoundingClientRect();
    const buttons = [...s.querySelectorAll('button, .daily-btn')].map(e => e.getBoundingClientRect()).filter(b => b.height);
    return {
      overflowPx: s.scrollHeight - s.clientHeight,
      launchVisible: btn.top >= 0 && btn.bottom <= innerHeight && btn.left >= 0 && btn.right <= innerWidth,
      buttonsOutsideViewport: buttons.filter(b => b.top < 0 || b.bottom > innerHeight || b.left < 0 || b.right > innerWidth).length,
      pageHOverflowPx: document.documentElement.scrollWidth - innerWidth,
    };
  });

  // ── Ship selection ──
  await page.evaluate(() => window.__QA__.goTo('ship-select'));
  await page.waitForTimeout(900);
  await shot('2-shipselect');
  m.shipselect = await page.evaluate(() => {
    const box = s => { const e = document.querySelector(s); if (!e) return null; const b = e.getBoundingClientRect(); return { top: Math.round(b.top), bottom: Math.round(b.bottom), left: Math.round(b.left), right: Math.round(b.right), h: Math.round(b.height) }; };
    const det = document.querySelector('.vs-detail'), list = document.querySelector('.vs-list');
    const launch = box('#launch-btn'), back = box('#ship-select .bbtn'), title = box('.vs-hdr-title'), stats = box('.vsd-stats');
    const detBottom = det.getBoundingClientRect().bottom;
    return {
      launch, launchVisible: launch.h > 0 && launch.top >= 0 && launch.bottom <= innerHeight,
      listHiddenPx: list.scrollHeight - list.clientHeight,
      detailHiddenPx: det.scrollHeight - det.clientHeight,
      statsBelowFold: !!stats && stats.top >= detBottom,
      backOverlapsTitle: !!(back && title && back.right > title.left + 2 && back.left < title.right && back.bottom > title.top + 2 && back.top < title.bottom),
      pageHOverflowPx: document.documentElement.scrollWidth - innerWidth,
    };
  });

  // ── Gameplay: start with a real tap/click on LAUNCH, as a player would ──
  // If LAUNCH cannot be reached by real input that is itself a defect; start the game directly so
  // the gameplay measurements still run.
  const launch = await page.$('#launch-btn');
  try { if (phone) await launch.tap({ timeout: 3000 }); else await launch.click({ timeout: 3000 }); m.launchInput = 'real'; }
  catch { m.launchInput = 'unreachable'; await page.evaluate(() => window.__QA__.startGame()); }
  await page.waitForTimeout(400);
  const shipNow = () => page.evaluate(() => {
    const G = window.__QA__.G; if (!G.ship) return null;
    const p = G.ship.position.clone().project(G.camera);
    const sx = (p.x * .5 + .5) * innerWidth, sy = (-p.y * .5 + .5) * innerHeight;
    return { world: [+G.ship.position.x.toFixed(2), +G.ship.position.y.toFixed(2)], screen: [Math.round(sx), Math.round(sy)], onScreen: sx >= 0 && sx <= innerWidth && sy >= 0 && sy <= innerHeight };
  });
  const atSpawn = await shipNow();
  // How much of the ship's legal movement range the camera shows (deterministic).
  const range = await page.evaluate(b => {
    const G = window.__QA__.G, z = G.ship.position.z, V = G.ship.position.constructor;
    const onScreen = (x, y) => { const p = new V(x, y, z).project(G.camera); const sx = (p.x * .5 + .5) * innerWidth, sy = (-p.y * .5 + .5) * innerHeight; return sx >= 0 && sx <= innerWidth && sy >= 0 && sy <= innerHeight; };
    let lo = null, hi = null;
    for (let x = b.xMin; x <= b.xMax + 1e-9; x += .25) if (onScreen(x, 0)) { if (lo === null) lo = x; hi = x; }
    const corners = [[b.xMin, b.yMin], [b.xMin, b.yMax], [b.xMax, b.yMin], [b.xMax, b.yMax]].filter(([x, y]) => !onScreen(x, y)).length;
    return { visibleX: [lo, hi], cornersOffScreen: corners };
  }, SHIP_BOUNDS);
  // The launch tap/click leaves a steering target behind. Wait until the ship has come to rest
  // (not a fixed time, so a slow machine gives the same answer), then check where it ended up.
  const t0 = Date.now(); let afterDrift = await shipNow(), still = 0;
  while (still < 3 && Date.now() - t0 < RULES.settleTimeoutSeconds * 1000) {
    await page.waitForTimeout(500);
    const p = await shipNow();
    still = Math.hypot(p.world[0] - afterDrift.world[0], p.world[1] - afterDrift.world[1]) < 0.02 ? still + 1 : 0;
    afterDrift = p;
  }
  afterDrift.settled = still >= 3; afterDrift.secondsToRest = +((Date.now() - t0) / 1000).toFixed(1);
  m.ship = { atSpawn, afterDrift, legalX: [SHIP_BOUNDS.xMin, SHIP_BOUNDS.xMax], ...range };
  await shot('3-gameplay');

  // ── Gameplay HUD in a busy state: enemies, two power-up timers, kill feed, medal pop-up ──
  await page.evaluate(() => {
    const Q = window.__QA__, G = Q.G;
    for (let i = 0; i < 5; i++) Q.spawnEnemy(false);
    Q.collectPU(Q.PUS.find(p => p.type === 'RAPID')); Q.collectPU(Q.PUS.find(p => p.type === 'SCORE'));
    for (let i = 0; i < 3; i++) { const e = G.enemies[0]; e.hp = 1; Q.hitEnemy(0, e.mesh.position.clone()); }
    document.getElementById('ach-pop').classList.add('show');
  });
  await page.waitForTimeout(1200); // let the medal pop-up finish sliding in
  m.hud = await page.evaluate(({ sel, panels, tol }) => {
    const boxes = {};
    for (const [k, s] of Object.entries(sel)) {
      const e = document.querySelector(s); if (!e) continue;
      const b = e.getBoundingClientRect(), cs = getComputedStyle(e);
      if (b.width && b.height && cs.display !== 'none' && cs.visibility !== 'hidden' && cs.opacity !== '0' && !e.closest('.off')) boxes[k] = [b.left, b.top, b.right, b.bottom].map(Math.round);
    }
    const keys = Object.keys(boxes), overlaps = [];
    for (let i = 0; i < keys.length; i++) for (let j = i + 1; j < keys.length; j++) {
      const a = boxes[keys[i]], c = boxes[keys[j]];
      const ix = Math.min(a[2], c[2]) - Math.max(a[0], c[0]), iy = Math.min(a[3], c[3]) - Math.max(a[1], c[1]);
      if (ix > tol && iy > tol) overlaps.push({ pair: `${keys[i]}×${keys[j]}`, px: [ix, iy] });
    }
    const offscreen = keys.filter(k => { const b = boxes[k]; return b[0] < 0 || b[1] < 0 || b[2] > innerWidth || b[3] > innerHeight; });
    let minFontPx = 99;
    document.querySelectorAll('#hud *').forEach(e => {
      if ([...e.childNodes].some(n => n.nodeType === 3 && n.textContent.trim()) && e.getBoundingClientRect().width) minFontPx = Math.min(minFontPx, parseFloat(getComputedStyle(e).fontSize));
    });
    const area = keys.filter(k => panels.includes(k)).reduce((s, k) => s + (boxes[k][2] - boxes[k][0]) * (boxes[k][3] - boxes[k][1]), 0);
    return {
      boxes, overlaps, offscreen, minFontPx,
      coveragePct: +(area / (innerWidth * innerHeight) * 100).toFixed(1),
      touchControls: !!document.querySelector('[class*="joystick" i], [id*="joystick" i], [class*="touch-ctrl" i], [id*="touch-ctrl" i], [id*="fire-btn" i]'),
      pageHOverflowPx: document.documentElement.scrollWidth - innerWidth,
    };
  }, { sel: HUD_SELECTORS, panels: HUD_PANELS, tol: RULES.overlapTolerancePx });
  await shot('4-hud');

  m.errors = errors;
  await ctx.close();
  return m;
}

// Turn one viewport's measurements into a sorted list of defect keys.
export function defectsOf(m) {
  const d = [];
  if (m.menu.overflowPx > 1) d.push('menu.contentOverflows');
  if (!m.menu.launchVisible) d.push('menu.launchHidden');
  if (m.menu.buttonsOutsideViewport) d.push('menu.buttonsOutsideViewport');
  if (m.menu.pageHOverflowPx > 1) d.push('menu.pageHorizontalScroll');

  const s = m.shipselect;
  if (!s.launchVisible) d.push('shipselect.launchHidden');
  if (s.listHiddenPx > 1) d.push('shipselect.listNeedsScroll');
  if (s.detailHiddenPx > 1) d.push('shipselect.detailNeedsScroll');
  if (s.statsBelowFold) d.push('shipselect.statsBelowFold');
  if (s.backOverlapsTitle) d.push('shipselect.backOverlapsTitle');
  if (s.pageHOverflowPx > 1) d.push('shipselect.pageHorizontalScroll');
  if (m.launchInput === 'unreachable') d.push('shipselect.launchNotClickable');

  const sh = m.ship;
  if (!sh.atSpawn || !sh.atSpawn.onScreen) d.push('ship.notVisibleAtSpawn');
  if (sh.visibleX[0] !== sh.legalX[0] || sh.visibleX[1] !== sh.legalX[1]) d.push('ship.legalRangeWiderThanView');
  if (!sh.afterDrift || !sh.afterDrift.onScreen) d.push('ship.leavesViewAfterLaunchTap');
  if (sh.afterDrift && !sh.afterDrift.settled) d.push('ship.neverComesToRest');

  const h = m.hud;
  for (const o of h.overlaps) d.push(`hud.overlap:${o.pair}`);
  for (const k of h.offscreen) d.push(`hud.offscreen:${k}`);
  if (h.minFontPx < RULES.minHudFontPx) d.push(`hud.textBelow${RULES.minHudFontPx}px`);
  if (h.coveragePct > RULES.maxHudCoveragePct) d.push(`hud.coverageOver${RULES.maxHudCoveragePct}pct`);
  if (h.pageHOverflowPx > 1) d.push('hud.pageHorizontalScroll');
  if (m.viewport.phone && !h.touchControls) d.push('touch.noOnScreenControls');
  return d.sort();
}

export function loadBaseline() {
  return existsSync(BASELINE_PATH) ? JSON.parse(readFileSync(BASELINE_PATH, 'utf8')) : null;
}

// Run every viewport and compare with the baseline.
export async function runResponsive({ browser, url, shotDir, log = () => {}, only = null }) {
  const baseline = loadBaseline();
  const viewports = {};
  for (const vp of VIEWPORTS.filter(v => !only || only.includes(v[0]))) {
    const m = await measureViewport(browser, url, vp, shotDir);
    const defects = defectsOf(m);
    const known = baseline ? baseline.viewports[vp[0]] || [] : [];
    viewports[vp[0]] = {
      measurements: m, defects,
      known: defects.filter(k => known.includes(k)),
      regressions: defects.filter(k => !known.includes(k)),
      resolved: known.filter(k => !defects.includes(k)),
    };
    const v = viewports[vp[0]];
    log(`  ${vp[0].padEnd(18)} known ${String(v.known.length).padStart(2)}  new ${v.regressions.length}  resolved ${v.resolved.length}  errors ${m.errors.length}${v.regressions.length ? '  NEW: ' + v.regressions.join(', ') : ''}`);
  }
  return { rules: RULES, hasBaseline: !!baseline, viewports };
}

// Summarise per area (T20a–T20d) and page errors (T20e).
export function summarise(run) {
  const areas = { menu: 'T20a', shipselect: 'T20b', hud: 'T20c', ship: 'T20d' };
  const names = { menu: 'Responsive: main menu', shipselect: 'Responsive: ship selection', hud: 'Responsive: gameplay HUD, overlap and touch controls', ship: 'Responsive: ship visibility' };
  const out = [];
  for (const [area, id] of Object.entries(areas)) {
    let known = 0, vpsWithKnown = 0; const regressions = [], resolved = [];
    for (const [vp, v] of Object.entries(run.viewports)) {
      const k = v.known.filter(x => areaOf(x) === area).length; known += k; if (k) vpsWithKnown++;
      v.regressions.filter(x => areaOf(x) === area).forEach(x => regressions.push(`${vp}: ${x}`));
      v.resolved.filter(x => areaOf(x) === area).forEach(x => resolved.push(`${vp}: ${x}`));
    }
    const status = regressions.length ? 'FAIL' : known ? 'KNOWN' : 'PASS';
    const detail = [`${Object.keys(run.viewports).length} viewports`, `${known} known baseline issues in ${vpsWithKnown} viewports`, `${regressions.length} new`]
      .concat(resolved.length ? [`${resolved.length} resolved (tighten baseline)`] : [])
      .concat(regressions.length ? ['NEW: ' + regressions.slice(0, 6).join('; ')] : []).join(', ');
    out.push({ id, name: names[area], status, detail });
  }
  const errs = Object.entries(run.viewports).flatMap(([vp, v]) => v.measurements.errors.map(e => `${vp}: ${e}`));
  out.push({ id: 'T20e', name: 'Responsive: no page errors at any viewport', status: errs.length ? 'FAIL' : 'PASS', detail: errs.slice(0, 3).join(' | ') || `${Object.keys(run.viewports).length} viewports` });
  if (!run.hasBaseline) out.push({ id: 'T20', name: 'Responsive baseline file', status: 'FAIL', detail: 'tests/e2e/responsive-baseline.json missing: run with --update-baseline' });
  return out;
}

export function writeBaseline(run, source) {
  const doc = {
    description: 'Known responsive-layout defects recorded at Phase 0 sign-off. They exist in the original single-file game as well (see docs/QA_REPORT.md, T20). A defect listed here is reported as KNOWN and does not fail the suite; any defect not listed here fails it. Remove entries as Phase 1 fixes them.',
    recordedFrom: source, recordedAt: new Date().toISOString().slice(0, 10), rules: run.rules,
    viewports: Object.fromEntries(Object.entries(run.viewports).map(([k, v]) => [k, v.defects])),
  };
  writeFileSync(BASELINE_PATH, JSON.stringify(doc, null, 2) + '\n');
}

// ── Standalone CLI ──
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const require = createRequire(import.meta.url);
  let chromium;
  try { ({ chromium } = require('playwright')); } catch { ({ chromium } = await import('playwright')); }
  const MODE = process.argv.includes('legacy') ? 'legacy' : 'build';
  const UPDATE = process.argv.includes('--update-baseline');
  const OUT = path.join(ROOT, 'tests/e2e/artifacts', MODE, 'responsive');
  mkdirSync(OUT, { recursive: true });
  let server = null, url;
  if (MODE === 'legacy') {
    const dir = path.join(ROOT, 'tests/e2e/artifacts/legacy/site'); mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, 'index.html'), execSync(`git -C "${ROOT}" show f5b30f2:index.html`));
    url = 'file://' + path.join(dir, 'index.html');
  } else {
    const viteBin = path.join(ROOT, 'node_modules/vite/bin/vite.js');
    execSync(`"${process.execPath}" "${viteBin}" build --logLevel warn`, { cwd: ROOT, stdio: 'inherit' });
    server = spawn(process.execPath, [viteBin, 'preview', '--port', '4174', '--strictPort'], { cwd: ROOT, stdio: 'ignore' });
    let up = false;
    for (let i = 0; i < 60 && !up; i++) { try { up = (await fetch('http://localhost:4174/')).ok; } catch {} if (!up) await new Promise(r => setTimeout(r, 250)); }
    if (!up) { server.kill(); console.error('Vite preview did not start on port 4174 (another Vite preview for this project may be running).'); process.exit(2); }
    url = 'http://localhost:4174/';
  }
  const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist'] });
  let code = 0;
  try {
    console.log(`T20 responsive layout (${MODE})`);
    const run = await runResponsive({ browser, url, shotDir: OUT, log: console.log });
    writeFileSync(path.join(OUT, 'responsive.json'), JSON.stringify(run, null, 2));
    if (UPDATE) {
      writeBaseline(run, MODE);
      console.log(`Baseline written to ${path.relative(ROOT, BASELINE_PATH)}`);
      for (const v of Object.values(run.viewports)) { v.known = v.defects; v.regressions = []; v.resolved = []; }
      run.hasBaseline = true;
    }
    const rows = summarise(run);
    for (const r of rows) console.log(`${r.status.padEnd(5)} ${r.id} ${r.name} — ${r.detail}`);
    code = !UPDATE && rows.some(r => r.status === 'FAIL') ? 1 : 0;
  } finally {
    await browser.close();
    if (server) server.kill();
  }
  process.exit(code);
}
