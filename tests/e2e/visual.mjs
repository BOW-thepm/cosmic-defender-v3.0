// T37: visual capture and visual regression checks.
//
// Builds the game, opens it at desktop and phone sizes and captures every main
// screen and game state: main menu, hangar, briefing, records, medals, settings,
// gameplay (with enemies, shots and effects), boss fight, pause, level-up and
// game over. The screenshots go to tests/e2e/artifacts/visual/<label>/ for review.
//
// Each capture is also checked automatically:
//   T37a  no page errors in any state
//   T37b  the game canvas is really drawn in gameplay (not blank or flat): enough
//         distinct colours and lit pixels, and the ship and enemies are on screen
//   T37c  scene budgets hold: lights, draw calls, triangles and particles stay
//         within fixed limits during combat and the boss fight
//   T37d  palette discipline: the canvas in gameplay is not dominated by saturated
//         neon (share of pixels that are both very bright and very saturated)
//   T37e  every screen's text keeps WCAG AA contrast (same rule as T20)
//
// Standalone:  node tests/e2e/visual.mjs [label] [--fonts=real|stub] [--only=desktop,phone,...]
// The default label is "current"; --fonts=real loads the web fonts (for review
// screenshots), stub (default) keeps runs deterministic and offline.
import { createRequire } from 'node:module';
import { execSync, spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const args = process.argv.slice(2);
const LABEL = args.find(a => !a.startsWith('--')) || 'current';
const FONTS = (args.find(a => a.startsWith('--fonts=')) || '--fonts=stub').slice(8);
const ONLY = (args.find(a => a.startsWith('--only=')) || '').slice(7).split(',').filter(Boolean);
const OUT = path.join(ROOT, 'tests/e2e/artifacts/visual', LABEL);
mkdirSync(OUT, { recursive: true });

export const BUDGET = { lights: 16, drawCalls: 260, triangles: 160000, particles: 400 };
const NEON_MAX_PCT = 6;

const SEED = { hiScore: 48210, totalKills: 612, bestWave: 7, achs: ['firstblood', 'combo5', 'wave5'], lastShip: 'viper',
  scores: [{ score: 48210, wave: 7, ship: 'VIPER MK-IV', kills: 90, date: 1 }, { score: 22650, wave: 5, ship: 'TITAN CLASS', kills: 61, date: 2 }] };

const VIEWS = [
  ['desktop', 1920, 1080, false, 1],
  ['laptop', 1280, 800, false, 1],
  ['phone', 390, 844, true, 2],
  ['phoneland', 844, 390, true, 2],
];

const require = createRequire(path.join('/opt/node22/lib/node_modules', 'x.js'));
const { chromium } = require('playwright');

const CONTRAST_SRC = `(root) => {
  const BASE = [2, 4, 10];
  const parse = c => { const m = c.match(/rgba?\\(([^)]+)\\)/); if (!m) return null; const p = m[1].split(/[ ,\\/]+/).filter(Boolean).map(Number); return [p[0], p[1], p[2], p.length > 3 ? p[3] : 1]; };
  const lum = c => { const f = v => { v /= 255; return v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }; return .2126 * f(c[0]) + .7152 * f(c[1]) + .0722 * f(c[2]); };
  const over = (top, base) => [0, 1, 2].map(i => top[i] * top[3] + base[i] * (1 - top[3]));
  const out = [];
  document.querySelectorAll(root + ' *').forEach(e => {
    if (![...e.childNodes].some(n => n.nodeType === 3 && n.textContent.trim())) return;
    const b = e.getBoundingClientRect(); if (!b.width || !b.height) return;
    if (e.closest('[aria-hidden="true"], .locked, :disabled, .off, .vsl-locked')) return;
    const cs = getComputedStyle(e); if (cs.visibility === 'hidden') return;
    const fill = cs.webkitTextFillColor && parse(cs.webkitTextFillColor);
    const col = parse(cs.color); if (!col || col[3] === 0 || (fill && fill[3] === 0)) return;
    const chain = []; let opacity = 1;
    for (let n = e; n && n !== document.documentElement; n = n.parentElement) { const s = getComputedStyle(n); opacity *= +s.opacity; const bg = parse(s.backgroundColor); if (bg && bg[3] > 0) chain.push(bg); }
    let bg = BASE; for (let i = chain.length - 1; i >= 0; i--) bg = over(chain[i], bg);
    const fg = over([col[0], col[1], col[2], col[3] * opacity], bg);
    const L1 = lum(fg), L2 = lum(bg), ratio = (Math.max(L1, L2) + .05) / (Math.min(L1, L2) + .05);
    const px = parseFloat(cs.fontSize), large = px >= 24 || (px >= 18.66 && +cs.fontWeight >= 700);
    if (ratio < (large ? 3 : 4.5)) out.push({ text: e.textContent.trim().slice(0, 24), ratio: +ratio.toFixed(2), cls: String(e.className || e.tagName) });
  });
  return out;
}`;

// Canvas statistics from a screenshot of the page, computed in the page on a 2D canvas.
const PIXEL_SRC = `async (b64) => {
  const img = new Image(); img.src = 'data:image/png;base64,' + b64; await img.decode();
  const w = Math.min(480, img.width), h = Math.round(img.height * w / img.width);
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const x = c.getContext('2d'); x.drawImage(img, 0, 0, w, h);
  const d = x.getImageData(0, 0, w, h).data;
  const colours = new Set(); let lit = 0, neon = 0, lumSum = 0;
  for (let i = 0; i < d.length; i += 4) {
    const r = d[i], g = d[i + 1], b = d[i + 2];
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b), sat = mx ? (mx - mn) / mx : 0;
    colours.add((r >> 3) << 10 | (g >> 3) << 5 | (b >> 3));
    if (mx > 40) lit++;
    if (mx > 200 && sat > .75) neon++;
    lumSum += .2126 * r + .7152 * g + .0722 * b;
  }
  const n = d.length / 4;
  return { colours: colours.size, litPct: +(lit * 100 / n).toFixed(1), neonPct: +(neon * 100 / n).toFixed(2), meanLum: +(lumSum / n).toFixed(1) };
}`;

async function startServer() {
  const viteBin = path.join(ROOT, 'node_modules/vite/bin/vite.js');
  execSync(`"${process.execPath}" "${viteBin}" build --logLevel warn`, { cwd: ROOT, stdio: 'inherit' });
  const server = spawn(process.execPath, [viteBin, 'preview', '--port', '4175', '--strictPort'], { cwd: ROOT, stdio: 'ignore' });
  for (let i = 0; i < 100; i++) {
    try { const r = await fetch('http://localhost:4175/'); if (r.ok) break; } catch {}
    await new Promise(r => setTimeout(r, 150));
  }
  return { server, url: 'http://localhost:4175/' };
}

const results = [];
const record = (id, name, ok, detail = '') => {
  results.push({ id, name, status: ok ? 'PASS' : 'FAIL', detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${id} ${name}${detail ? ' — ' + detail : ''}`);
};

/** Render stats for the main scene: lights, draw calls, triangles and live particles. */
const sceneStats = p => p.evaluate(() => {
  const Q = window.__CD__, r = Q.renderer(), s = Q.scene();
  let lights = 0; s.traverse(o => { if (o.isLight && o.visible && o.intensity > 0) lights++; });
  return { lights, calls: r.info.render.calls, triangles: r.info.render.triangles, particles: Q.G.particles.length, views: Q.viewStats(), programs: r.info.programs.length };
});

export async function runVisual({ browser, url, out = OUT, only = ONLY, fonts = FONTS, log = console.log }) {
  const errorsAll = [], contrastAll = [], pixels = {}, budgets = [];
  for (const [name, w, h, phone, dpr] of VIEWS) {
    if (only.length && !only.includes(name)) continue;
    const ctx = await browser.newContext({ viewport: { width: w, height: h }, isMobile: phone, hasTouch: phone, deviceScaleFactor: dpr });
    const p = await ctx.newPage();
    const errors = []; p.on('pageerror', e => errors.push(e.message));
    if (fonts !== 'real') await p.route(/fonts\.(googleapis|gstatic)\.com/, r => r.fulfill({ body: '', contentType: 'text/css' }));
    await p.addInitScript(s => { if (!localStorage.getItem('cd_v3')) localStorage.setItem('cd_v3', s); }, JSON.stringify(SEED));
    // Fixed tier (the one each device class normally gets), so the adaptive
    // resolution of slow software rendering does not blur the captures.
    await p.goto(url + (phone ? '?quality=medium' : '?quality=high')); await p.waitForTimeout(fonts === 'real' ? 2500 : 1500);
    const shot = async (tag, opts = {}) => {
      const file = path.join(out, `${name}-${tag}.png`);
      const buf = await p.screenshot({ path: file, ...opts });
      return buf;
    };
    const contrast = async (tag, root) => {
      const bad = await p.evaluate(`(${CONTRAST_SRC})(${JSON.stringify(root)})`);
      if (bad.length) contrastAll.push({ view: name, tag, bad: bad.slice(0, 6) });
    };
    const go = async id => { await p.evaluate(i => window.__CD__.goTo(i), id); await p.waitForTimeout(900); };

    // Menu and supporting screens
    await shot('menu'); await contrast('menu', '#splash');
    await go('ship-select'); await p.waitForTimeout(600); await shot('hangar'); await contrast('hangar', '#ship-select');
    if (!phone) {
      for (const i of [1, 2, 3]) {
        await p.click(`#vs-list .vsl-item:nth-child(${i + 1})`).catch(() => {}); await p.waitForTimeout(700);
        await shot(`hangar-ship${i}`, { clip: await p.locator('.vs-detail').boundingBox() });
      }
      await p.click('#vs-list .vsl-item:nth-child(1)').catch(() => {}); await p.waitForTimeout(300);
    }
    await go('htp'); await shot('briefing'); await contrast('briefing', '#htp');
    await go('leaderboard'); await shot('records'); await contrast('records', '#leaderboard');
    await go('achievements'); await shot('medals'); await contrast('medals', '#achievements');
    await go('splash');
    await p.evaluate(() => document.querySelector('[data-action="openSettings"]').click()); await p.waitForTimeout(500);
    await shot('settings'); await contrast('settings', '#settings-ov');
    await p.evaluate(() => document.querySelector('#settings-ov [data-action="closeSettings"]').click()); await p.waitForTimeout(400);

    // Gameplay: seeded run, a few seconds in, firing.
    await p.evaluate(() => { const Q = window.__CD__; Q.seedNextRun(1234); Q.setSel(0); Q.startGame(); });
    await p.waitForTimeout(400);
    await p.evaluate(() => { const Q = window.__CD__; Q.fastForward(5); });
    const fire = setFire(p, phone, w, h, true);
    await fire; await p.waitForTimeout(1400);
    const gbuf = await shot('gameplay');
    await contrast('hud', '#hud');
    pixels[name + ':gameplay'] = await p.evaluate(`(${PIXEL_SRC})(${JSON.stringify(gbuf.toString('base64'))})`);
    const s1 = await sceneStats(p); budgets.push({ view: name, state: 'combat', ...s1 });
    // Explosions: destroy a few enemies on screen.
    await p.evaluate(() => { const Q = window.__CD__; for (let n = 0; n < 3 && Q.G.enemies.length; n++) { const e = Q.G.enemies[0]; for (let k = 0; k < 12 && Q.G.enemies[0] === e; k++) Q.hitEnemy(0, e.pos.clone()); } });
    await p.waitForTimeout(120); await shot('explosions');
    const s2 = await sceneStats(p); budgets.push({ view: name, state: 'explosions', ...s2 });
    await setFire(p, phone, w, h, false);

    // Pause
    await p.evaluate(() => window.__CD__.pauseGame()); await p.waitForTimeout(500);
    await shot('pause'); await contrast('pause', '#pause-panel');
    await p.evaluate(() => window.__CD__.resumeGame()); await p.waitForTimeout(300);

    // Boss
    await p.evaluate(() => { const Q = window.__CD__; Q.G.enemies.length = 0; Q.G.wave = 5; Q.spawnEnemy(true); Q.fastForward(4.2); });
    await setFire(p, phone, w, h, true); await p.waitForTimeout(1200);
    const bbuf = await shot('boss');
    pixels[name + ':boss'] = await p.evaluate(`(${PIXEL_SRC})(${JSON.stringify(bbuf.toString('base64'))})`);
    const s3 = await sceneStats(p); budgets.push({ view: name, state: 'boss', ...s3 });
    await setFire(p, phone, w, h, false);
    await p.evaluate(() => { const Q = window.__CD__; Q.G.bossWarn = true; document.getElementById('boss-warn').classList.remove('off'); });
    await p.waitForTimeout(250); await shot('boss-warning');
    await p.evaluate(() => { document.getElementById('boss-warn').classList.add('off'); window.__CD__.G.bossWarn = false; });

    // Level up: clear the wave and let the timer open the panel.
    await p.evaluate(() => { const Q = window.__CD__; Q.G.enemies.length = 0; Q.G.eLeft = 0; Q.G.bossSpawning = false; Q.fastForward(1.6); });
    await p.waitForTimeout(700);
    await shot('levelup'); await contrast('levelup', '#lvlup');
    await p.evaluate(() => { const c = document.querySelector('#lu-choices .lu-c'); if (c) c.click(); }); await p.waitForTimeout(400);

    // Game over
    await p.evaluate(() => { const Q = window.__CD__; Q.G.shield = 0; Q.takeDmg(1e6); });
    await p.waitForFunction(() => !document.getElementById('gameover').classList.contains('off'), null, { timeout: 8000 }).catch(() => {});
    await p.waitForTimeout(900);
    await shot('gameover'); await contrast('gameover', '#gameover');

    errorsAll.push(...errors.map(e => `${name}: ${e}`));
    log(`  ${name}: captured`);
    await ctx.close();
  }

  record('T37a', 'No page errors in any captured state', errorsAll.length === 0, errorsAll.slice(0, 3).join(' | '));
  const blank = Object.entries(pixels).filter(([, s]) => s.colours < 300 || s.litPct < 3);
  const missing = budgets.filter(b => b.state === 'combat' && (!b.views.ship || b.views.enemy < 1));
  record('T37b', 'Gameplay canvas is drawn with the ship and enemies on screen', !blank.length && !missing.length,
    Object.entries(pixels).map(([k, s]) => `${k} ${s.colours}c/${s.litPct}%lit`).join(', '));
  const over = budgets.filter(b => b.lights > BUDGET.lights || b.calls > BUDGET.drawCalls || b.triangles > BUDGET.triangles || b.particles > BUDGET.particles);
  record('T37c', `Scene budgets hold (lights ≤ ${BUDGET.lights}, draw calls ≤ ${BUDGET.drawCalls}, triangles ≤ ${BUDGET.triangles / 1000}k, particles ≤ ${BUDGET.particles})`, !over.length,
    budgets.map(b => `${b.view}/${b.state} L${b.lights} C${b.calls} T${b.triangles} P${b.particles}`).join(', '));
  const neon = Object.entries(pixels).filter(([, s]) => s.neonPct > NEON_MAX_PCT);
  record('T37d', `Palette discipline: saturated neon ≤ ${NEON_MAX_PCT}% of the gameplay frame`, !neon.length,
    Object.entries(pixels).map(([k, s]) => `${k} ${s.neonPct}%`).join(', '));
  record('T37e', 'Text contrast ≥ 4.5:1 on every captured screen', !contrastAll.length, JSON.stringify(contrastAll).slice(0, 600));
  return { results, pixels, budgets };
}

/** Hold or release the fire input: the mouse on desktop, the FIRE button's input path on phones. */
async function setFire(p, phone, w, h, on) {
  if (!phone) {
    await p.mouse.move(w / 2, h * .62);
    if (on) await p.mouse.down(); else await p.mouse.up();
    return;
  }
  await p.evaluate(on => {
    const Q = window.__CD__;
    clearInterval(window.__vfire);
    if (on) window.__vfire = setInterval(() => Q.input.tap(0), 120);
  }, on);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { server, url } = await startServer();
  const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist'] });
  try {
    const r = await runVisual({ browser, url });
    writeFileSync(path.join(OUT, 'results.json'), JSON.stringify(r, null, 2));
    const failed = r.results.filter(x => x.status === 'FAIL').length;
    console.log(`\nT37 visual: ${r.results.length - failed}/${r.results.length} passed — screenshots in ${path.relative(ROOT, OUT)}`);
    process.exitCode = failed ? 1 : 0;
  } finally { await browser.close(); server.kill(); }
}
