// T20: responsive layout checks.
//
// Opens the game at 15 viewports (desktop, short desktop, phone portrait and phone
// landscape) and measures the main menu, ship selection and gameplay screens. Each
// measurement that breaks a layout rule becomes a defect key such as
// `hud.overlap:hudR×hudBtns` or `ship.underHudAtCorner:topRight×hudR`.
//
// Phase 0 recorded the original game's defects as a known-issue baseline. Phase 1
// fixed them, so the baseline is gone: T20 now expects the corrected behaviour and
// any defect at any viewport fails the check.
//
// Standalone:  node tests/e2e/responsive.mjs [build|legacy] [--only=name,name]
// From qa.mjs: import { runResponsive } and pass an open browser and the game URL.
import { createRequire } from 'node:module';
import { execSync, spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const THREE_JS = path.join(ROOT, 'node_modules/three/build/three.min.js');

// name, width, height, phone (touch + mobile emulation)
export const VIEWPORTS = [
  ['desktop-1920x1080', 1920, 1080, false], ['desktop-1440x900', 1440, 900, false], ['desktop-1366x768', 1366, 768, false],
  ['desktop-1280x800', 1280, 800, false], ['desktop-1024x768', 1024, 768, false],
  ['short-1280x600', 1280, 600, false], ['short-1280x500', 1280, 500, false], ['short-1024x600', 1024, 600, false], ['short-800x600', 800, 600, false],
  ['portrait-390x844', 390, 844, true], ['portrait-375x667', 375, 667, true], ['portrait-360x740', 360, 740, true],
  ['landscape-844x390', 844, 390, true], ['landscape-667x375', 667, 375, true], ['landscape-740x360', 740, 360, true],
];

// Rules.
const RULES = {
  minHudFontPx: 9,           // smallest readable HUD text
  maxHudCoveragePct: 10,     // share of the screen covered by HUD panels (desktop)
  maxHudCoveragePctPhone: 16,// phones: the HUD may take a little more of a small screen
  overlapTolerancePx: 2,     // ignore touching edges
  settleTimeoutSeconds: 45,  // max wait for the ship to come to rest after the launch input
  minTouchTargetPx: 44,      // WCAG 2.5.5 / platform guidance for touch targets
  minContrast: 4.5,          // WCAG AA for normal-size text
  cornerHoldSeconds: 2.5,    // how long the ship is driven into each corner
};

// Ship extents in world units, from src/render/viewport.js.
export const SHIP_HALF = { w: 2.1, h: .8 };
const CORNERS = { topLeft: ['ArrowLeft', 'ArrowUp'], topRight: ['ArrowRight', 'ArrowUp'], bottomLeft: ['ArrowLeft', 'ArrowDown'], bottomRight: ['ArrowRight', 'ArrowDown'] };
export const SHIP_AVOID = ['hudL', 'hudC', 'hudR', 'hudBtns', 'ammo'];
export const TOUCH_SELECTORS = { stick: '#tc-stick', fire: '#tc-fire', special: '#tc-spc', secondary: '#tc-sec' };

export const HUD_SELECTORS = {
  hudL: '.hud-L', hudC: '.hud-C', hudR: '.hud-R', hudBtns: '.hud-btns', killFeed: '#kfeed',
  medalPop: '#ach-pop .ap-box', puTimers: '#pu-timers', ammo: '.ammo-row', controlHint: '#chint',
  musicBtn: '#mbtn', rapidBar: '#rf-ind', toast: '#toast',
};
const HUD_PANELS = ['hudL', 'hudC', 'hudR', 'hudBtns', 'killFeed', 'medalPop', 'puTimers', 'ammo'];

// Text contrast (WCAG 2): every visible text element under `root` whose contrast against
// its background is below the rule. Backgrounds are composited from the element's
// ancestors over the game's near-black backdrop; gradient text is skipped.
const CONTRAST_SRC = `(root, min) => {
  const BASE = [2, 4, 10];
  const parse = c => { const m = c.match(/rgba?\\(([^)]+)\\)/); if (!m) return null; const p = m[1].split(/[ ,\\/]+/).filter(Boolean).map(Number); return [p[0], p[1], p[2], p.length > 3 ? p[3] : 1]; };
  const lum = c => { const f = v => { v /= 255; return v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }; return .2126 * f(c[0]) + .7152 * f(c[1]) + .0722 * f(c[2]); };
  const over = (top, base) => [0, 1, 2].map(i => top[i] * top[3] + base[i] * (1 - top[3]));
  const out = [];
  document.querySelectorAll(root + ' *').forEach(e => {
    if (![...e.childNodes].some(n => n.nodeType === 3 && n.textContent.trim())) return;
    const b = e.getBoundingClientRect(); if (!b.width || !b.height) return;
    if (e.closest('[aria-hidden="true"], .locked, :disabled, .off')) return;
    const cs = getComputedStyle(e); if (cs.visibility === 'hidden') return;
    const fill = cs.webkitTextFillColor && parse(cs.webkitTextFillColor);
    const col = parse(cs.color); if (!col || col[3] === 0 || (fill && fill[3] === 0)) return;
    const chain = []; let opacity = 1;
    for (let n = e; n && n !== document.documentElement; n = n.parentElement) { const s = getComputedStyle(n); opacity *= +s.opacity; const bg = parse(s.backgroundColor); if (bg && bg[3] > 0) chain.push(bg); }
    let bg = BASE; for (let i = chain.length - 1; i >= 0; i--) bg = over(chain[i], bg);
    const fg = over([col[0], col[1], col[2], col[3] * opacity], bg);
    const L1 = lum(fg), L2 = lum(bg), ratio = (Math.max(L1, L2) + .05) / (Math.min(L1, L2) + .05);
    const px = parseFloat(cs.fontSize), large = px >= 24 || (px >= 18.66 && +cs.fontWeight >= 700);
    if (ratio < (large ? 3 : min)) out.push({ text: e.textContent.trim().slice(0, 24), ratio: +ratio.toFixed(2), color: cs.color, cls: e.className || e.tagName });
  });
  return out;
}`;
// Wait for finite CSS animations (screen fade-ins) to end so text is measured at full opacity.
const settle = page => page.evaluate(() => Promise.all(document.getAnimations()
  .filter(a => a.effect && a.effect.getComputedTiming().iterations !== Infinity).map(a => a.finished.catch(() => {}))));
const contrast = async (page, root) => { await settle(page); return page.evaluate(([src, r, min]) => (0, eval)(src)(r, min), [CONTRAST_SRC, root, RULES.minContrast]); };

const ADAPTER = `(() => {
  if (window.__CD__) { window.__QA__ = window.__CD__; return; }
  window.__QA__ = { posOf: o => o.mesh ? o.mesh.position : o.position, G, LS, PUS, goTo, startGame, quitGame,
    spawnEnemy: _spawnEnemy, collectPU: _collectPU, hitEnemy: _hitEnemy };
})()`;

const SEED = {
  hiScore: 12345, totalKills: 600, bestWave: 6, totalBossKills: 2, gamesPlayed: 9,
  achs: ['firstblood', 'wave5'],
  scores: [{ score: 12345, wave: 6, ship: 'VIPER MK-IV', kills: 120, date: 1700000000000 }],
};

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

  // ── Main menu ── (measured after its fade-in, like the other screens)
  await settle(page);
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

  m.menu.lowContrast = await contrast(page, '#splash');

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

  m.shipselect.lowContrast = await contrast(page, '#ship-select');

  // ── Gameplay: start with a real tap/click on LAUNCH, as a player would ──
  // If LAUNCH cannot be reached by real input that is itself a defect; start the game directly so
  // the gameplay measurements still run.
  const launch = await page.$('#launch-btn');
  try { if (phone) await launch.tap({ timeout: 3000 }); else await launch.click({ timeout: 3000 }); m.launchInput = 'real'; }
  catch { m.launchInput = 'unreachable'; await page.evaluate(() => window.__QA__.startGame()); }
  await page.waitForTimeout(400);
  const shipNow = () => page.evaluate(() => {
    const G = window.__QA__.G; if (!G.ship) return null;
    const p = window.__QA__.posOf(G.ship).clone().project(G.camera);
    const sx = (p.x * .5 + .5) * innerWidth, sy = (-p.y * .5 + .5) * innerHeight;
    return { world: [+window.__QA__.posOf(G.ship).x.toFixed(2), +window.__QA__.posOf(G.ship).y.toFixed(2)], screen: [Math.round(sx), Math.round(sy)], onScreen: sx >= 0 && sx <= innerWidth && sy >= 0 && sy <= innerHeight };
  });
  const atSpawn = await shipNow();
  // The launch tap/click must not leave a steering target behind. Wait until the ship has come to
  // rest (not a fixed time, so a slow machine gives the same answer), then check where it ended up.
  const t0 = Date.now(); let afterDrift = await shipNow(), still = 0;
  while (still < 3 && Date.now() - t0 < RULES.settleTimeoutSeconds * 1000) {
    await page.waitForTimeout(500);
    const p = await shipNow();
    still = Math.hypot(p.world[0] - afterDrift.world[0], p.world[1] - afterDrift.world[1]) < 0.02 ? still + 1 : 0;
    afterDrift = p;
  }
  afterDrift.settled = still >= 3; afterDrift.secondsToRest = +((Date.now() - t0) / 1000).toFixed(1);
  // Drive the ship into each corner with the keyboard and check that the whole ship stays on
  // screen and clear of the HUD panels and the touch controls.
  const corners = {};
  for (const [corner, keys] of Object.entries(CORNERS)) {
    for (const k of keys) await page.keyboard.down(k);
    await page.waitForTimeout(RULES.cornerHoldSeconds * 1000);
    corners[corner] = await page.evaluate(({ half, sel, avoid, touch, tol }) => {
      const G = window.__QA__.G, V = window.__QA__.posOf(G.ship).constructor, p = window.__QA__.posOf(G.ship);
      const pts = [[-half.w, 0], [half.w, 0], [0, -half.h], [0, half.h]].map(([dx, dy]) => {
        const v = new V(p.x + dx, p.y + dy, p.z).project(G.camera);
        return [(v.x * .5 + .5) * innerWidth, (-v.y * .5 + .5) * innerHeight];
      });
      const ship = [Math.min(...pts.map(q => q[0])), Math.min(...pts.map(q => q[1])), Math.max(...pts.map(q => q[0])), Math.max(...pts.map(q => q[1]))].map(Math.round);
      const hits = [];
      const check = (name, s) => {
        const e = document.querySelector(s); if (!e) return;
        const b = e.getBoundingClientRect(); if (!b.width || !b.height || getComputedStyle(e).display === 'none') return;
        const ix = Math.min(ship[2], b.right) - Math.max(ship[0], b.left), iy = Math.min(ship[3], b.bottom) - Math.max(ship[1], b.top);
        if (ix > tol && iy > tol) hits.push(name);
      };
      avoid.forEach(k => check(k, sel[k]));
      Object.entries(touch).forEach(([k, s]) => check('touch-' + k, s));
      const out = { ship, onScreen: ship[0] >= 0 && ship[1] >= 0 && ship[2] <= innerWidth && ship[3] <= innerHeight, hits };
      if (hits.length) {
        // Diagnostics for an intermittent defect (seen once at short-1280x500): the clamp's own
        // view (simulation camera), the measured no-fly zones, and the HUD boxes at this moment.
        const Q = window.__QA__, z = Q.safeZones ? Q.safeZones() : null;
        const sim = G.camera.clone(); sim.position.set(G.cam.x, G.cam.y, G.cam.z); sim.lookAt(p.x * .07, p.y * .04, 0); sim.updateMatrixWorld();
        const sp = [[-half.w, 0], [half.w, 0], [0, -half.h], [0, half.h]].map(([dx, dy]) => { const v = new V(p.x + dx, p.y + dy, p.z).project(sim); return [(v.x * .5 + .5) * innerWidth, (-v.y * .5 + .5) * innerHeight]; });
        out.diag = { tick: G.tick, pos: [p.x, p.y].map(v => +v.toFixed(3)), shipSimCam: [Math.min(...sp.map(q => q[0])), Math.min(...sp.map(q => q[1])), Math.max(...sp.map(q => q[0])), Math.max(...sp.map(q => q[1]))].map(Math.round),
          camLag: +Math.hypot(G.camera.position.x - G.cam.x, G.camera.position.y - G.cam.y).toFixed(3),
          zones: z ? { w: z.w, h: z.h, top: z.top.map(b => [b.left, b.top, b.right, b.bottom].map(Math.round)) } : null,
          hud: Object.fromEntries(hits.map(k => { const e = document.querySelector(sel[k] || touch[k.replace('touch-', '')]); const b = e.getBoundingClientRect(); return [k, [b.left, b.top, b.right, b.bottom].map(Math.round)]; })) };
      }
      return out;
    }, { half: SHIP_HALF, sel: HUD_SELECTORS, avoid: SHIP_AVOID, touch: TOUCH_SELECTORS, tol: RULES.overlapTolerancePx });
    if (corners[corner].hits.length) {
      // Still there a second later, with the keys held? (transient vs. resting position)
      await page.waitForTimeout(1000);
      corners[corner].diag.secondLook = await page.evaluate(() => { const G = window.__QA__.G, p = window.__QA__.posOf(G.ship); return { tick: G.tick, pos: [p.x, p.y].map(v => +v.toFixed(3)) }; });
      console.log(`  T20e diagnostics ${corner}: ${JSON.stringify(corners[corner].diag)}`);
    }
    for (const k of keys) await page.keyboard.up(k);
  }
  m.ship = { atSpawn, afterDrift, corners };
  await shot('3-gameplay');

  // ── Gameplay HUD in a busy state: enemies, two power-up timers, kill feed, medal pop-up ──
  await page.evaluate(() => {
    const Q = window.__QA__, G = Q.G;
    for (let i = 0; i < 5; i++) Q.spawnEnemy(false);
    Q.collectPU(Q.PUS.find(p => p.type === 'RAPID')); Q.collectPU(Q.PUS.find(p => p.type === 'SCORE'));
    for (let i = 0; i < 3; i++) { const e = G.enemies[0]; e.hp = 1; Q.hitEnemy(0, window.__QA__.posOf(e).clone()); }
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
      smallButtons: [...document.querySelectorAll('#hud button')].filter(e => e.getBoundingClientRect().width).map(e => {
        const b = e.getBoundingClientRect(); return { label: e.getAttribute('aria-label') || e.textContent.trim(), w: Math.round(b.width), h: Math.round(b.height) };
      }),
      pageHOverflowPx: document.documentElement.scrollWidth - innerWidth,
    };
  }, { sel: HUD_SELECTORS, panels: HUD_PANELS, tol: RULES.overlapTolerancePx });
  m.hud.lowContrast = await contrast(page, '#hud');
  // Touch controls: present, big enough, on screen, and clear of the HUD and of each other.
  m.touch = await page.evaluate(({ touch, sel, panels, tol }) => {
    const vis = s => { const e = document.querySelector(s); if (!e || getComputedStyle(e).display === 'none') return null; const b = e.getBoundingClientRect(); return b.width && b.height ? [b.left, b.top, b.right, b.bottom].map(Math.round) : null; };
    const boxes = {}; for (const [k, s] of Object.entries(touch)) { const b = vis(s); if (b) boxes[k] = b; }
    const hud = {}; for (const k of panels) { const b = vis(sel[k]); if (b) hud[k] = b; }
    const hit = (a, c) => Math.min(a[2], c[2]) - Math.max(a[0], c[0]) > tol && Math.min(a[3], c[3]) - Math.max(a[1], c[1]) > tol;
    const overlaps = [], keys = Object.keys(boxes);
    for (let i = 0; i < keys.length; i++) {
      for (let j = i + 1; j < keys.length; j++) if (hit(boxes[keys[i]], boxes[keys[j]])) overlaps.push(`${keys[i]}×${keys[j]}`);
      for (const [h, b] of Object.entries(hud)) if (hit(boxes[keys[i]], b)) overlaps.push(`${keys[i]}×${h}`);
    }
    // A tap on the centre of each button must reach the touch layer, not something on top of it.
    const blocked = keys.filter(k => k !== 'stick').filter(k => { const b = boxes[k], e = document.elementFromPoint((b[0] + b[2]) / 2, (b[1] + b[3]) / 2); return !e || !e.closest('#touch-ui'); });
    return { boxes, overlaps, blocked, offscreen: keys.filter(k => { const b = boxes[k]; return b[0] < 0 || b[1] < 0 || b[2] > innerWidth || b[3] > innerHeight; }) };
  }, { touch: TOUCH_SELECTORS, sel: HUD_SELECTORS, panels: [...HUD_PANELS, 'rapidBar', 'toast', 'musicBtn'], tol: RULES.overlapTolerancePx });
  await shot('4-hud');

  m.errors = errors;
  await ctx.close();
  return m;
}

// Turn one viewport's measurements into a sorted list of defect keys.
export function defectsOf(m) {
  const d = [], phone = m.viewport.phone;
  if (m.menu.overflowPx > 1) d.push('menu.contentOverflows');
  if (!m.menu.launchVisible) d.push('menu.launchHidden');
  if (m.menu.buttonsOutsideViewport) d.push('menu.buttonsOutsideViewport');
  if (m.menu.pageHOverflowPx > 1) d.push('menu.pageHorizontalScroll');
  if (m.menu.lowContrast && m.menu.lowContrast.length) d.push('menu.lowContrastText');

  const s = m.shipselect;
  if (!s.launchVisible) d.push('shipselect.launchHidden');
  if (s.listHiddenPx > 1) d.push('shipselect.listNeedsScroll');
  if (s.detailHiddenPx > 1) d.push('shipselect.detailNeedsScroll');
  if (s.statsBelowFold) d.push('shipselect.statsBelowFold');
  if (s.backOverlapsTitle) d.push('shipselect.backOverlapsTitle');
  if (s.pageHOverflowPx > 1) d.push('shipselect.pageHorizontalScroll');
  if (m.launchInput === 'unreachable') d.push('shipselect.launchNotClickable');
  if (s.lowContrast && s.lowContrast.length) d.push('shipselect.lowContrastText');

  const sh = m.ship;
  if (!sh.atSpawn || !sh.atSpawn.onScreen) d.push('ship.notVisibleAtSpawn');
  if (!sh.afterDrift || !sh.afterDrift.onScreen) d.push('ship.leavesViewAfterLaunchTap');
  if (sh.afterDrift && !sh.afterDrift.settled) d.push('ship.neverComesToRest');
  // Phones only: a tap must not steer. (On desktop the ship follows the mouse pointer by design.)
  if (phone && sh.afterDrift && sh.atSpawn && Math.hypot(sh.afterDrift.world[0] - sh.atSpawn.world[0], sh.afterDrift.world[1] - sh.atSpawn.world[1]) > .5) d.push('ship.driftsAfterLaunchTap');
  for (const [corner, c] of Object.entries(sh.corners || {})) {
    if (!c.onScreen) d.push(`ship.leavesViewAtCorner:${corner}`);
    for (const h of c.hits) d.push(`ship.underHudAtCorner:${corner}×${h}`);
  }

  const h = m.hud;
  for (const o of h.overlaps) d.push(`hud.overlap:${o.pair}`);
  for (const k of h.offscreen) d.push(`hud.offscreen:${k}`);
  if (h.minFontPx < RULES.minHudFontPx) d.push(`hud.textBelow${RULES.minHudFontPx}px`);
  const maxCov = phone ? RULES.maxHudCoveragePctPhone : RULES.maxHudCoveragePct;
  if (h.coveragePct > maxCov) d.push(`hud.coverageOver${maxCov}pct`);
  if (h.pageHOverflowPx > 1) d.push('hud.pageHorizontalScroll');
  if (h.lowContrast && h.lowContrast.length) d.push('hud.lowContrastText');
  if (phone) for (const b of h.smallButtons || []) if (b.w < RULES.minTouchTargetPx || b.h < RULES.minTouchTargetPx) d.push(`touch.smallTarget:${b.label}`);

  if (phone) {
    const t = m.touch;
    for (const k of ['fire', 'special', 'secondary', 'stick']) {
      const b = t.boxes[k];
      if (!b) { d.push(`touch.missing:${k}`); continue; }
      if (b[2] - b[0] < RULES.minTouchTargetPx || b[3] - b[1] < RULES.minTouchTargetPx) d.push(`touch.smallTarget:${k}`);
    }
    for (const o of t.overlaps) d.push(`touch.overlap:${o}`);
    for (const k of t.offscreen) d.push(`touch.offscreen:${k}`);
    for (const k of t.blocked || []) d.push(`touch.blockedByOtherElement:${k}`);
  } else if (m.touch && Object.keys(m.touch.boxes).length) d.push('touch.controlsShownOnDesktop');
  return d.sort();
}

// Run every viewport.
export async function runResponsive({ browser, url, shotDir, log = () => {}, only = null }) {
  const viewports = {};
  for (const vp of VIEWPORTS.filter(v => !only || only.includes(v[0]))) {
    const m = await measureViewport(browser, url, vp, shotDir);
    const defects = defectsOf(m);
    viewports[vp[0]] = { measurements: m, defects };
    log(`  ${vp[0].padEnd(18)} defects ${String(defects.length).padStart(2)}  errors ${m.errors.length}${defects.length ? '  ' + defects.join(', ') : ''}`);
  }
  return { rules: RULES, viewports };
}

// Summarise per area (T20a–T20e) and page errors (T20f).
export function summarise(run) {
  const areas = {
    menu: ['T20a', 'Responsive: main menu fits, readable contrast'],
    shipselect: ['T20b', 'Responsive: ship selection fits without scrolling'],
    hud: ['T20c', 'Responsive: HUD has no overlaps, readable text and contrast'],
    touch: ['T20d', 'Responsive: touch controls present, 44px+, clear of the HUD'],
    ship: ['T20e', 'Responsive: ship stays on screen and clear of HUD/controls at every corner'],
  };
  const area = k => k.split('.')[0];
  const n = Object.keys(run.viewports).length;
  const out = [];
  for (const [key, [id, name]] of Object.entries(areas)) {
    const found = Object.entries(run.viewports).flatMap(([vp, v]) => v.defects.filter(x => area(x) === key).map(x => `${vp}: ${x}`));
    out.push({ id, name, status: found.length ? 'FAIL' : 'PASS', detail: found.length ? `${found.length} defects: ${found.slice(0, 6).join('; ')}${found.length > 6 ? '; …' : ''}` : `${n} viewports, 0 defects` });
  }
  const errs = Object.entries(run.viewports).flatMap(([vp, v]) => v.measurements.errors.map(e => `${vp}: ${e}`));
  out.push({ id: 'T20f', name: 'Responsive: no page errors at any viewport', status: errs.length ? 'FAIL' : 'PASS', detail: errs.slice(0, 3).join(' | ') || `${n} viewports` });
  return out;
}

// ── Standalone CLI ──
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const require = createRequire(import.meta.url);
  let chromium;
  try { ({ chromium } = require('playwright')); } catch { ({ chromium } = await import('playwright')); }
  const MODE = process.argv.includes('legacy') ? 'legacy' : 'build';
  const onlyArg = process.argv.find(a => a.startsWith('--only='));
  const only = onlyArg ? onlyArg.slice(7).split(',') : null;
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
    const run = await runResponsive({ browser, url, shotDir: OUT, log: console.log, only });
    writeFileSync(path.join(OUT, 'responsive.json'), JSON.stringify(run, null, 2));
    const rows = summarise(run);
    for (const r of rows) console.log(`${r.status.padEnd(5)} ${r.id} ${r.name} — ${r.detail}`);
    code = rows.some(r => r.status === 'FAIL') ? 1 : 0;
  } finally {
    await browser.close();
    if (server) server.kill();
  }
  process.exit(code);
}
