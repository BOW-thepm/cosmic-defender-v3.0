// Cosmic Defender QA suite — runs the same checks against the legacy single-file game
// (commit f5b30f2) or the new Vite build. Usage: node tests/e2e/qa.mjs [legacy|build]
// Requires the `playwright` package and a Chromium build (pre-installed in CI images,
// or `npm i -g playwright && npx playwright install chromium`).
import { createRequire } from 'node:module';
import { execSync, spawn } from 'node:child_process';
import { mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { runResponsive, summarise } from './responsive.mjs';
import { runTouchControls } from './touchControls.mjs';
import { runMenuInteractions } from './menuInteractions.mjs';
import { runRestore } from './restore.mjs';
import { runOffline } from './offline.mjs';
import { runEdges } from './edges.mjs';

const require = createRequire(import.meta.url);
let chromium;
try { ({ chromium } = require('playwright')); }
catch { ({ chromium } = await import('playwright')); }

const MODE = process.argv[2] === 'legacy' ? 'legacy' : 'build';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const OUT = path.join(ROOT, 'tests/e2e/artifacts', MODE);
mkdirSync(OUT, { recursive: true });
const THREE_JS = path.join(ROOT, 'node_modules/three/build/three.min.js');
const LEGACY_COMMIT = 'f5b30f2';

const SEED = {
  hiScore: 12345, totalKills: 600, bestWave: 6, totalBossKills: 2, gamesPlayed: 9,
  achs: ['firstblood', 'wave5'],
  scores: [{ score: 12345, wave: 6, ship: 'VIPER MK-IV', kills: 120, date: 1700000000000 }],
};

const results = [];
const PHASE1_CHECKS = [
  ['T21', 'No unwinnable waves: idle player, waves 1 and 4 clear; boss keeps its distance'],
  ['T22a', 'UNTOUCHABLE not awarded at the start, awarded after a flawless wave'],
  ['T22b', 'Guide from pause returns to the pause menu (no soft-lock)'],
  ['T22c', 'Nova bomb clears regular enemies and wounds the boss'],
  ['T22d', 'Piercing bolt damages each enemy once'],
  ['T22e', 'Enemy contact damages the ship and resolves'],
  ['T22f', 'Quitting mid-run keeps lifetime kills'],
  ['T22g', 'Run pauses when the page is hidden'],
];
const record = (id, name, ok, detail = '', expectedDeviation = false) => {
  results.push({ id, name, status: ok ? 'PASS' : expectedDeviation ? 'DEVIATION' : 'FAIL', detail });
  console.log(`${ok ? 'PASS' : expectedDeviation ? 'DEV ' : 'FAIL'} ${id} ${name}${detail ? ' — ' + detail : ''}`);
};
// T20 rows. On the original game the layout defects that Phase 1 fixed are expected, so a
// failed layout row there is a DEVIATION; page errors (T20f) always fail.
const recordRow = row => {
  if (MODE === 'legacy' && row.status === 'FAIL' && row.id !== 'T20f') row = { ...row, status: 'DEVIATION' };
  results.push(row);
  console.log(`${row.status === 'DEVIATION' ? 'DEV ' : row.status} ${row.id} ${row.name}${row.detail ? ' — ' + row.detail : ''}`);
};

let server = null;
async function startTarget() {
  if (MODE === 'legacy') {
    const dir = path.join(OUT, 'site'); mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, 'index.html'), execSync(`git -C "${ROOT}" show ${LEGACY_COMMIT}:index.html`));
    return 'file://' + path.join(dir, 'index.html');
  }
  const viteBin = path.join(ROOT, 'node_modules/vite/bin/vite.js');
  execSync(`"${process.execPath}" "${viteBin}" build --logLevel warn`, { cwd: ROOT, stdio: 'inherit' });
  // Run Vite directly (not via npx) so killing the child really stops the server.
  server = spawn(process.execPath, [viteBin, 'preview', '--port', '4173', '--strictPort'], { cwd: ROOT, stdio: 'ignore' });
  for (let i = 0; i < 60; i++) {
    try { const r = await fetch('http://localhost:4173/'); if (r.ok) break; } catch {}
    await new Promise(r => setTimeout(r, 250));
  }
  return 'http://localhost:4173/';
}

const ADAPTER = `(() => {
  if (window.__CD__) { window.__QA__ = window.__CD__; return; }
  window.__QA__ = {
    posOf: o => o.mesh ? o.mesh.position : o.position,
    G, LS, SHIPS, ACHS, UPGRADES, PUS, goTo, startGame, pauseGame, resumeGame, quitGame,
    restartGame, tryShoot, toggleMusic, showGuide, hideGuide,
    hitEnemy: _hitEnemy, spawnEnemy: _spawnEnemy, collectPU: _collectPU, takeDmg: _takeDmg,
    applyUpgrade: _applyUpgrade, setSel: i => { _si = i; G.sel = i; },
    audio: () => audioCtx, renderer: () => G.renderer, scene: () => G.scene,
  };
})()`;

const url = await startTarget();
// Standalone (§12): every host other than this machine is unreachable for the whole suite (all
// traffic goes to a dead local proxy), so no relay, STUN or TURN server, or anything else on the
// internet, can be reached. Fonts and the legacy three.js CDN are answered locally by page routes.
const BLOCK_EXTERNAL = ['--proxy-server=http://127.0.0.1:9', '--proxy-bypass-list=localhost;127.0.0.1'];
const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist', ...BLOCK_EXTERNAL] });
const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', e => errors.push(e.message));
// example.com: the T27 probe, which the page's Content-Security-Policy also refuses (expected).
page.on('console', m => { if (m.type() === 'error' && !/fonts\.g|ERR_|Failed to load resource|https:\/\/example\.com\//.test(m.text())) errors.push(m.text()); });
await page.route(/cdnjs\.cloudflare\.com/, r => r.fulfill({ path: THREE_JS, contentType: 'application/javascript' }));
await page.route(/fonts\.(googleapis|gstatic)\.com/, r => r.fulfill({ body: '', contentType: 'text/css' }));
await page.addInitScript(seed => {
  if (!sessionStorage.getItem('qa-seeded')) { localStorage.setItem('cd_v3', JSON.stringify(seed)); sessionStorage.setItem('qa-seeded', '1'); }
}, SEED);

const ev = (fn, arg) => page.evaluate(fn, arg);
const sleep = ms => page.waitForTimeout(ms);
async function waitFor(fn, timeout = 8000, arg) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) { if (await ev(fn, arg)) return true; await sleep(100); }
  return false;
}
const fresh = async (ship = 0) => ev(i => { const Q = window.__QA__; Q.quitGame(); Q.setSel(i); Q.startGame(); }, ship);
const killAll = () => ev(() => {
  const Q = window.__QA__, G = Q.G; let guard = 0;
  while (G.enemies.length && guard++ < 2000) Q.hitEnemy(0, window.__QA__.posOf(G.enemies[0]).clone());
});

try {
  await page.goto(url);
  await sleep(1500);
  await ev(ADAPTER);

  // T01 Boot
  const splashOn = await ev(() => !document.getElementById('splash').classList.contains('off'));
  const hiTxt = await ev(() => document.getElementById('sp-hi').textContent);
  record('T01', 'Boot', splashOn && errors.length === 0 && hiTxt === '12.3K', `splash=${splashOn} hi=${hiTxt} errors=${errors.length}`);

  // T02 Save preservation (read side)
  await ev(() => window.__QA__.goTo('achievements'));
  const achSub = await ev(() => document.getElementById('ach-sub').textContent);
  await ev(() => window.__QA__.goTo('leaderboard'));
  const lbRows = await ev(() => document.querySelectorAll('#lb-rows .lb-row').length);
  const stored = await ev(() => JSON.parse(localStorage.getItem('cd_v3')));
  record('T02', 'Existing cd_v3 data read, not reset', achSub === '2 / 12 earned' && lbRows === 1 && stored.totalKills === 600,
    `medals="${achSub}" lbRows=${lbRows} totalKills=${stored.totalKills}`);

  // T03 Ship select / locks with seed (600 kills, best wave 6)
  await ev(() => window.__QA__.goTo('ship-select'));
  await sleep(600);
  const locks = await ev(() => [...document.querySelectorAll('.vsl-item')].map(e => e.classList.contains('vsl-locked')));
  await ev(() => document.querySelectorAll('.vsl-item')[5].click());
  const launchLocked = await ev(() => document.getElementById('launch-btn').dataset.locked);
  const expLocks = [false, false, false, false, false, true, true];
  record('T03', 'Ship select and unlock rules', JSON.stringify(locks) === JSON.stringify(expLocks) && launchLocked === 'false',
    `locks=${JSON.stringify(locks)} launchLockedAfterLockedClick=${launchLocked}`);
  await page.screenshot({ path: path.join(OUT, 'desktop-shipselect.png') });

  // T03b Thumbnails keep animating and WebGL contexts stay bounded
  const snap = () => ev(() => [...document.querySelectorAll('.vsl-thumb canvas')].map(c => { try { return c.toDataURL().length + ':' + c.toDataURL().slice(-40); } catch { return 'x'; } }));
  const s1 = await snap(); await sleep(700); const s2 = await snap();
  const moving = s1.filter((v, i) => v !== s2[i]).length;
  await ev(() => window.__QA__.goTo('splash')); await ev(() => window.__QA__.goTo('ship-select')); await sleep(300);
  await ev(() => window.__QA__.goTo('splash')); await ev(() => window.__QA__.goTo('ship-select')); await sleep(300);
  const canvases = await ev(() => document.querySelectorAll('canvas').length);
  record('T03b', 'Ship-select thumbnails animate; canvases do not accumulate', moving >= 6 && canvases <= 9,
    JSON.stringify({ thumbsAnimating: moving, totalCanvasesAfter3Visits: canvases }), MODE === 'legacy');

  // Unlock everything for ship tests
  await ev(() => { window.__QA__.LS.set('totalKills', 1000); window.__QA__.LS.set('bestWave', 10); });

  // T04 All seven ships
  const shipRes = [];
  for (let i = 0; i < 7; i++) {
    await fresh(i);
    shipRes.push(await ev(i => {
      const Q = window.__QA__, G = Q.G, s = Q.SHIPS[i];
      const pb = () => G.bullets.filter(b => b.type === 'player').length;
      const b0 = pb(); Q.tryShoot(); const b1 = pb(); Q.tryShoot(); const b2 = pb();
      const dual = ['nova', 'zeus'].includes(s.id);
      return { id: s.id, ok: G.hp === s.hp && G.maxHp === s.hp && G.shield === s.ms && G.ship != null && b1 - b0 === (dual ? 2 : 1) && b2 === b1 && G.ammo === 9 };
    }, i));
  }
  record('T04', 'All 7 ships: stats, shot pattern, cooldown', shipRes.every(r => r.ok), shipRes.map(r => `${r.id}:${r.ok ? 'ok' : 'BAD'}`).join(' '));

  // T05 Ammo + reload
  await fresh(0);
  const ammo = await ev(() => {
    const Q = window.__QA__, G = Q.G;
    for (let k = 0; k < 10; k++) { G.lastShot = -1e12; Q.tryShoot(); }
    const empty = G.ammo; G.lastShot = -1e12; Q.tryShoot();
    return { empty, reloading: G.reloading };
  });
  const reloaded = await waitFor(() => !window.__QA__.G.reloading && window.__QA__.G.ammo === 10, 12000);
  record('T05', 'Clip of 10 and 1.8 s reload', ammo.empty === 0 && ammo.reloading && reloaded, JSON.stringify({ ...ammo, reloaded }));

  // T06 Spawning
  await fresh(0);
  const spawned = await waitFor(() => window.__QA__.G.eLeft <= 6, 15000);
  const spawn = await ev(() => ({ eLeft: window.__QA__.G.eLeft, live: window.__QA__.G.enemies.length }));
  record('T06', 'Wave 1 spawning against quota of 8', spawned && spawn.eLeft + spawn.live <= 8 && spawn.live > 0, JSON.stringify(spawn));

  // T07 Wave clear → level up → wave 2
  const sBefore = await ev(() => { window.__QA__.G.eLeft = 0; return window.__QA__.G.score; });
  await killAll();
  const lvl = await waitFor(() => window.__QA__.G.lvlUp, 8000);
  const lvlInfo = await ev(() => ({ choices: document.querySelectorAll('#lu-choices .lu-c').length, score: window.__QA__.G.score, visible: !document.getElementById('lvlup').classList.contains('off') }));
  await ev(() => document.querySelector('#lu-choices .lu-c').click());
  const w2 = await ev(() => ({ wave: window.__QA__.G.wave, eLeft: window.__QA__.G.eLeft, lvlUp: window.__QA__.G.lvlUp }));
  record('T07', 'Wave clear, level-up choices, wave 2', lvl && lvlInfo.visible && lvlInfo.choices === 3 && lvlInfo.score >= sBefore + 60 && w2.wave === 2 && w2.eLeft === 12 && !w2.lvlUp,
    JSON.stringify({ ...lvlInfo, ...w2 }));

  // T08 Boss
  await ev(() => { const G = window.__QA__.G; G.wave = 4; G.eLeft = 0; });
  await killAll();
  await waitFor(() => window.__QA__.G.lvlUp, 8000);
  await ev(() => window.__QA__.applyUpgrade(window.__QA__.UPGRADES[6]));
  const warn = await ev(() => ({ wave: window.__QA__.G.wave, warn: !document.getElementById('boss-warn').classList.contains('off') }));
  const bossUp = await waitFor(() => window.__QA__.G.enemies.some(e => e.boss), 12000);
  const bossHp = await ev(() => (window.__QA__.G.enemies.find(e => e.boss) || {}).hp);
  const bk0 = await ev(() => window.__QA__.LS.get('totalBossKills', 0));
  await killAll();
  const bossDone = await ev(() => ({ bossKills: window.__QA__.G.bossKills, total: window.__QA__.LS.get('totalBossKills', 0) }));
  record('T08', 'Boss wave: warning, 30 HP boss, boss kill counted', warn.wave === 5 && warn.warn && bossUp && bossHp === 30 && bossDone.bossKills === 1 && bossDone.total === bk0 + 1,
    JSON.stringify({ ...warn, bossUp, bossHp, ...bossDone }));

  // T09 Power-ups
  await fresh(0);
  const pu = await ev(() => {
    const Q = window.__QA__, G = Q.G, get = t => Q.PUS.find(p => p.type === t), r = {};
    G.shield = 0; Q.collectPU(get('SHIELD')); r.shield = G.shield === 50;
    Q.collectPU(get('RAPID')); r.rapid = G.rf && G.rfT === 5;
    Q.spawnEnemy(false); Q.spawnEnemy(false); const k = G.kills, s = G.score;
    Q.collectPU(get('NOVA')); r.nova = G.enemies.length === 0 && G.kills === k + 2 && G.score === s + 100;
    G.hp = 10; Q.collectPU(get('REPAIR')); r.repair = G.hp === 40;
    Q.collectPU(get('SCORE')); r.score = G.ds && G.dsT === 10;
    return r;
  });
  record('T09', 'Power-ups: shield, rapid, nova, repair, x2', Object.values(pu).every(Boolean), JSON.stringify(pu));

  // T10 Upgrades
  await fresh(0);
  const up = await ev(() => {
    const Q = window.__QA__, G = Q.G, U = n => Q.UPGRADES.find(u => u.name === n), r = {};
    U('OVERDRIVE').apply(G); r.overdrive = G.fBonus === 0.75;
    U('SHIELD REGEN').apply(G); r.regen = G.sRegen === 3.6;
    U('PIERCING').apply(G); r.pierce = G.pierce === true;
    U('EXT. MAG').apply(G); r.mag = G.maxAmmo === 15;
    U('AFTERBURNER').apply(G); r.afterburner = Math.abs(G.spdBonus - 1.2) < 1e-9;
    U('SCORE BOOST').apply(G); r.scoreBoost = G.sMult === 1.5;
    G.hp = 10; U('HULL REPAIR').apply(G); r.hull = G.hp === 35;
    return r;
  });
  record('T10', 'All 7 upgrades apply', Object.values(up).every(Boolean), JSON.stringify(up));

  // T11 Scoring and combo
  await fresh(0);
  const sc = await ev(() => {
    const Q = window.__QA__, G = Q.G, kill = () => { Q.spawnEnemy(false); const e = G.enemies[G.enemies.length - 1]; e.hp = 1; const s = G.score; Q.hitEnemy(G.enemies.length - 1, window.__QA__.posOf(e).clone()); return G.score - s; };
    const a = kill(), b = kill(); G.combo = 8; const c = kill();
    return { a, b, c, combo: G.combo, best: G.bestCombo };
  });
  record('T11', 'Kill score formula and combo cap', sc.a === 15 && sc.b === 30 && sc.c === 120 && sc.combo === 8 && sc.best === 8, JSON.stringify(sc));

  // T12 Achievements
  await sleep(1500); // let any pending legacy wall-clock timers fire before the measured run
  await ev(() => { const a = window.__QA__.LS.get('achs', []).filter(x => x !== 'firstblood'); window.__QA__.LS.set('achs', a); });
  await fresh(0);
  await ev(() => { const Q = window.__QA__, G = Q.G; Q.spawnEnemy(false); const e = G.enemies[0]; e.hp = 1; Q.hitEnemy(0, window.__QA__.posOf(e).clone()); });
  const ach = await waitFor(() => window.__QA__.LS.get('achs', []).includes('firstblood'), 6000);
  record('T12', 'FIRST BLOOD awarded and persisted', ach, JSON.stringify(await ev(() => { const G = window.__QA__.G; return { achs: window.__QA__.LS.get('achs', []), kills: G.kills, running: G.running, paused: G.paused, lvlUp: G.lvlUp, guide: G.guideOpen, over: G.over }; })));

  // T13 Pause / resume
  await fresh(0);
  await ev(() => window.__QA__.spawnEnemy(false));
  await sleep(300);
  const p0 = await ev(() => { window.__QA__.pauseGame(); return window.__QA__.posOf(window.__QA__.G.enemies[0]).z; });
  await sleep(900);
  const p1 = await ev(() => window.__QA__.G.enemies[0] && window.__QA__.posOf(window.__QA__.G.enemies[0]).z);
  const panel = await ev(() => !document.getElementById('pause-panel').classList.contains('off'));
  await ev(() => window.__QA__.resumeGame());
  await sleep(900);
  const p2 = await ev(() => window.__QA__.G.enemies[0] && window.__QA__.posOf(window.__QA__.G.enemies[0]).z);
  record('T13a', 'Pause freezes simulation, resume continues', panel && p0 === p1 && p2 !== p1, JSON.stringify({ panel, p0, p1, p2 }));
  // Timers while paused: start a boss wave then pause straight away
  await ev(() => { const Q = window.__QA__, G = Q.G; G.wave = 4; G.eLeft = 0; G.enemies.slice().forEach(() => Q.hitEnemy(0, window.__QA__.posOf(G.enemies[0]).clone())); });
  await killAll();
  await waitFor(() => window.__QA__.G.lvlUp, 8000);
  await ev(() => { window.__QA__.applyUpgrade(window.__QA__.UPGRADES[6]); window.__QA__.pauseGame(); });
  await sleep(4000);
  const bossWhilePaused = await ev(() => window.__QA__.G.enemies.some(e => e.boss));
  await ev(() => window.__QA__.resumeGame());
  const bossAfter = await waitFor(() => window.__QA__.G.enemies.some(e => e.boss), 12000);
  record('T13b', 'Gameplay timers respect pause', !bossWhilePaused && bossAfter, JSON.stringify({ bossWhilePaused, bossAfter }), MODE === 'legacy');

  // T13c Timers from a previous run must not leak into a restarted run
  await fresh(0);
  await ev(() => { window.__QA__.G.eLeft = 0; });
  await killAll();
  await sleep(100);
  await ev(() => window.__QA__.restartGame());
  await sleep(2000);
  const leaked = await ev(() => window.__QA__.G.lvlUp);
  record('T13c', 'Restart cancels pending timers of the previous run', !leaked, JSON.stringify({ lvlUpInNewRun: leaked }), MODE === 'legacy');

  // T14 Game over + save
  await fresh(0);
  await ev(() => { const Q = window.__QA__, G = Q.G; Q.spawnEnemy(false); const e = G.enemies[0]; e.hp = 1; Q.hitEnemy(0, window.__QA__.posOf(e).clone()); });
  const before = await ev(() => ({ n: window.__QA__.LS.get('scores', []).length, k: window.__QA__.LS.get('totalKills', 0) }));
  await ev(() => { const Q = window.__QA__; let g = 0; while (!Q.G.over && g++ < 100) Q.takeDmg(500); });
  const goShown = await waitFor(() => !document.getElementById('gameover').classList.contains('off'), 5000);
  const after = await ev(() => {
    const L = window.__QA__.LS;
    return { n: L.get('scores', []).length, k: L.get('totalKills', 0), seeded: L.get('scores', []).some(s => s.score === 12345), achsKept: L.get('achs', []).includes('wave5'), sc: document.getElementById('go-sc').textContent };
  });
  record('T14', 'Game over screen and save persistence', goShown && after.n === Math.min(before.n + 1, 20) && after.k === before.k + 1 && after.seeded && after.achsKept,
    JSON.stringify({ goShown, before, after }));

  // T15 Input
  await fresh(0);
  await sleep(300);
  const x0 = await ev(() => window.__QA__.posOf(window.__QA__.G.ship).x);
  await page.keyboard.down('d'); await sleep(700); await page.keyboard.up('d');
  const x1 = await ev(() => window.__QA__.posOf(window.__QA__.G.ship).x);
  await page.mouse.move(640, 400);
  const a0 = await ev(() => window.__QA__.G.ammo);
  await page.mouse.down(); await sleep(900); await page.mouse.up();
  const a1 = await ev(() => window.__QA__.G.ammo);
  await ev(() => { window.__QA__.G.lastShot = -1e12; });
  const t0 = await ev(() => window.__QA__.G.ammo);
  await ev(() => {
    const t = new Touch({ identifier: 1, target: document.body, clientX: 640, clientY: 400 });
    document.body.dispatchEvent(new TouchEvent('touchstart', { touches: [t], changedTouches: [t], bubbles: true }));
    document.body.dispatchEvent(new TouchEvent('touchend', { touches: [], changedTouches: [t], bubbles: true }));
  });
  await sleep(150);
  const t1 = await ev(() => window.__QA__.G.ammo);
  let pad = 'n/a (legacy has no gamepad support)';
  let padOk = true;
  if (MODE === 'build') {
    await fresh(0); await sleep(200);
    const gx0 = await ev(() => window.__QA__.posOf(window.__QA__.G.ship).x);
    const ga0 = await ev(() => window.__QA__.G.ammo);
    await ev(() => {
      const btn = p => ({ pressed: p, value: p ? 1 : 0, touched: p });
      const fake = { id: 'QA pad', index: 0, connected: true, mapping: 'standard', axes: [1, 0, 0, 0], buttons: Array.from({ length: 17 }, (_, i) => btn(i === 0)) };
      navigator.getGamepads = () => [fake];
      window.dispatchEvent(new Event('gamepadconnected'));
    });
    await sleep(800);
    await ev(() => { navigator.getGamepads = () => []; });
    const gx1 = await ev(() => window.__QA__.posOf(window.__QA__.G.ship).x);
    const ga1 = await ev(() => window.__QA__.G.ammo);
    padOk = gx1 > gx0 + 0.3 && ga1 < ga0;
    pad = JSON.stringify({ gx0, gx1, ga0, ga1 });
  }
  record('T15', 'Input: keyboard, mouse hold, touch tap, gamepad', x1 > x0 + 0.3 && a0 - a1 >= 2 && t0 - t1 === 1 && padOk,
    `kbd dx=${(x1 - x0).toFixed(2)} mouseShots=${a0 - a1} touchShots=${t0 - t1} pad=${pad}`);

  // T18 Audio
  const au = await ev(() => { const Q = window.__QA__; const a = Q.audio(); Q.toggleMusic(); Q.toggleMusic(); return { ctx: !!a, btn: document.getElementById('mbtn').textContent }; });
  record('T18', 'Audio context and music toggle', au.ctx && au.btn === '♪', JSON.stringify(au));

  // T16 Layout screenshots
  await fresh(0); await sleep(800);
  await page.screenshot({ path: path.join(OUT, 'desktop-hud.png') });
  await ev(() => window.__QA__.quitGame()); await sleep(500);
  await page.screenshot({ path: path.join(OUT, 'desktop-splash.png') });
  await page.setViewportSize({ width: 390, height: 844 }); await sleep(400);
  await page.screenshot({ path: path.join(OUT, 'mobile-splash.png') });
  await ev(() => window.__QA__.goTo('ship-select')); await sleep(700);
  await page.screenshot({ path: path.join(OUT, 'mobile-shipselect.png') });
  await fresh(0); await sleep(800);
  await page.screenshot({ path: path.join(OUT, 'mobile-hud.png') });
  const hudOk = await ev(() => ['hpb', 'sc-d', 'ammo-d', 'mmap'].every(id => { const r = document.getElementById(id).getBoundingClientRect(); return r.width > 0; }));
  record('T16', 'Desktop and mobile layouts render', hudOk, `screenshots in tests/e2e/artifacts/${MODE}/`);
  await page.setViewportSize({ width: 1280, height: 800 });

  // T17 Memory / rendering
  await fresh(2);
  await ev(() => { window.__QA__.G.hp = window.__QA__.G.maxHp = 1e9; });
  await page.mouse.move(640, 400); await page.mouse.down();
  const sample = () => ev(() => {
    const r = window.__QA__.renderer(), G = window.__QA__.G;
    return { pools: window.__QA__.pools ? Object.values(window.__QA__.pools()).reduce((a, g) => a + Object.values(g).reduce((n, p) => n + p.created, 0), 0) : undefined, geo: r.info.memory.geometries, tex: r.info.memory.textures, programs: r.info.programs.length, live: G.bullets.length + G.particles.length + G.enemies.length + G.powerups.length, heapMB: performance.memory ? +(performance.memory.usedJSHeapSize / 1048576).toFixed(1) : null };
  });
  await sleep(5000); const m5 = await sample();
  await sleep(15000); const m20 = await sample();
  await page.mouse.up();
  const fps = await ev(() => new Promise(res => { let n = 0; const t0 = performance.now(); const f = () => { n++; if (performance.now() - t0 < 3000) requestAnimationFrame(f); else res(+(n / 3).toFixed(1)); }; requestAnimationFrame(f); }));
  const geoGrowth = m20.geo - m5.geo;
  record('T17', 'Memory: no geometry growth during 20 s of fire', geoGrowth <= 5 && m20.programs === m5.programs,
    JSON.stringify({ m5, m20, geoGrowth, fpsSwiftShader: fps }), MODE === 'legacy');

  // T19 Per-frame DOM churn in the HUD
  await fresh(0); await sleep(1500);
  const churn = await ev(() => new Promise(res => {
    let added = 0, removed = 0, frames = 0;
    const mo = new MutationObserver(list => { for (const m of list) { added += m.addedNodes.length; removed += m.removedNodes.length; } });
    mo.observe(document.getElementById('hud'), { childList: true, subtree: true });
    const t0 = performance.now(); const f = () => { frames++; if (performance.now() - t0 < 2000) requestAnimationFrame(f); else { mo.disconnect(); res({ added, removed, frames }); } };
    requestAnimationFrame(f);
  }));
  record('T19', 'HUD does not rebuild DOM nodes every frame', churn.added < churn.frames, JSON.stringify(churn), MODE === 'legacy');

  // T21–T22 Phase 1 stabilisation fixes (build only: the original game has these defects)
  if (MODE === 'legacy') {
    for (const [id, name] of PHASE1_CHECKS) record(id, name, false, 'Phase 1 fix; defect present in the original game', true);
  } else {
    // T21 No unwinnable waves: with no input at all, waves 1 and 4 clear and the boss never parks on the ship
    const t21 = await ev(() => {
      const Q = window.__QA__, G = Q.G, out = {};
      const live = () => G.running && !G.paused && !G.lvlUp && !G.over && !G.guideOpen;
      for (const w of [1, 4]) {
        Q.quitGame(); Q.setSel(0); Q.startGame(); G.hp = G.maxHp = 1e9;
        if (w > 1) { G.wave = w - 1; G.eLeft = 0; Q.fastForward(5); Q.applyUpgrade(Q.UPGRADES[6]); }
        const t = Q.fastForward(120);
        out['wave' + w] = { cleared: G.lvlUp && G.enemies.length === 0, gameSeconds: t };
      }
      Q.quitGame(); Q.startGame(); G.hp = G.maxHp = 1e9; G.wave = 4; G.eLeft = 0; Q.fastForward(5); Q.applyUpgrade(Q.UPGRADES[6]);
      let minDist = 1e9, maxZ = -1e9;
      for (let k = 0; k < 400 && live(); k++) { Q.fastForward(0.5); const b = G.enemies.find(e => e.boss); if (b) { minDist = Math.min(minDist, window.__QA__.posOf(b).distanceTo(window.__QA__.posOf(G.ship))); maxZ = Math.max(maxZ, window.__QA__.posOf(b).z); } }
      out.boss = { minDistance: +minDist.toFixed(1), maxZ: +maxZ.toFixed(1) };
      Q.quitGame();
      return out;
    });
    record('T21', 'No unwinnable waves: idle player, waves 1 and 4 clear; boss keeps its distance',
      t21.wave1.cleared && t21.wave4.cleared && t21.boss.minDistance > 10 && t21.boss.maxZ <= -17.9 && t21.boss.maxZ >= -18.1, JSON.stringify(t21));

    // T22a UNTOUCHABLE only after a wave is actually cleared without damage
    await fresh(0);
    const t22a = await ev(() => {
      const Q = window.__QA__, G = Q.G;
      Q.LS.set('achs', Q.LS.get('achs', []).filter(a => a !== 'flawless'));
      Q.fastForward(2.5);
      const atStart = Q.LS.get('achs', []).includes('flawless');
      G.eLeft = 0; while (G.enemies.length) Q.hitEnemy(0, window.__QA__.posOf(G.enemies[0]).clone());
      Q.fastForward(3);
      Q.applyUpgrade(Q.UPGRADES[6]); Q.fastForward(1.5);
      return { atStart, afterFlawlessWave: Q.LS.get('achs', []).includes('flawless') };
    });
    record('T22a', 'UNTOUCHABLE not awarded at the start, awarded after a flawless wave', !t22a.atStart && t22a.afterFlawlessWave, JSON.stringify(t22a));

    // T22b Guide opened from the pause menu returns to the pause menu
    await fresh(0);
    const t22b = await ev(() => {
      const Q = window.__QA__, G = Q.G, on = id => !document.getElementById(id).classList.contains('off');
      Q.pauseGame(); Q.showGuide(); const guide = on('guide-ov'); Q.hideGuide();
      const back = { paused: G.paused, pausePanel: on('pause-panel'), guideStillOpen: on('guide-ov') };
      Q.resumeGame();
      return { guideShown: guide, ...back, resumed: !G.paused && !on('pause-panel') };
    });
    record('T22b', 'Guide from pause returns to the pause menu (no soft-lock)', t22b.guideShown && t22b.paused && t22b.pausePanel && !t22b.guideStillOpen && t22b.resumed, JSON.stringify(t22b));

    // T22c Nova bomb wounds the boss instead of deleting it
    await fresh(0);
    const t22c = await ev(() => {
      const Q = window.__QA__, G = Q.G;
      Q.spawnEnemy(true); Q.spawnEnemy(false); Q.spawnEnemy(false);
      const hp0 = G.enemies.find(e => e.boss).hp, k0 = G.kills;
      Q.collectPU(Q.PUS.find(p => p.type === 'NOVA'));
      const b = G.enemies.find(e => e.boss);
      return { bossAlive: !!b, hp0, hp1: b && b.hp, regularsLeft: G.enemies.filter(e => !e.boss).length, kills: G.kills - k0 };
    });
    record('T22c', 'Nova bomb clears regular enemies and wounds the boss', t22c.bossAlive && t22c.hp1 === t22c.hp0 - 8 && t22c.regularsLeft === 0 && t22c.kills === 2, JSON.stringify(t22c));

    // T22d A piercing bolt hits each enemy at most once
    await fresh(0);
    const t22d = await ev(() => {
      const Q = window.__QA__, G = Q.G;
      G.pierce = true; G.eLeft = 0;
      Q.spawnEnemy(false); const e = G.enemies[0];
      e.hp = 5; e.spd = 0; window.__QA__.posOf(e).set(window.__QA__.posOf(G.ship).x, window.__QA__.posOf(G.ship).y, window.__QA__.posOf(G.ship).z - 6);
      G.lastShot = -1e12; Q.tryShoot();
      for (let i = 0; i < 40; i++) { window.__QA__.posOf(e).set(window.__QA__.posOf(G.ship).x, window.__QA__.posOf(G.ship).y, window.__QA__.posOf(G.ship).z - 6); Q.fastForward(1 / 60); }
      return { hpAfterOneShot: e.hp };
    });
    record('T22d', 'Piercing bolt damages each enemy once', t22d.hpAfterOneShot === 4, JSON.stringify(t22d));

    // T22e Enemy body contact damages the ship and removes the enemy
    await fresh(0);
    const t22e = await ev(() => {
      const Q = window.__QA__, G = Q.G;
      G.eLeft = 0; G.shield = 0; Q.spawnEnemy(false); const e = G.enemies[0];
      const hp0 = G.hp; window.__QA__.posOf(e).copy(window.__QA__.posOf(G.ship)); Q.fastForward(1 / 60);
      return { removed: !G.enemies.includes(e), damage: hp0 - G.hp };
    });
    record('T22e', 'Enemy contact damages the ship and resolves', t22e.removed && t22e.damage > 0, JSON.stringify(t22e));

    // T22f Quitting mid-run keeps lifetime kills
    await fresh(0);
    const t22f = await ev(() => {
      const Q = window.__QA__, G = Q.G, k0 = Q.LS.get('totalKills', 0);
      Q.spawnEnemy(false); const e = G.enemies[G.enemies.length - 1]; e.hp = 1; Q.hitEnemy(G.enemies.indexOf(e), window.__QA__.posOf(e).clone());
      Q.quitGame();
      return { before: k0, after: Q.LS.get('totalKills', 0) };
    });
    record('T22f', 'Quitting mid-run keeps lifetime kills', t22f.after === t22f.before + 1, JSON.stringify(t22f));

    // T22g Hiding the page pauses a live run
    await fresh(0);
    const t22g = await ev(() => {
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
      document.dispatchEvent(new Event('visibilitychange'));
      delete document.hidden;
      const paused = window.__QA__.G.paused; window.__QA__.resumeGame(); return { paused };
    });
    record('T22g', 'Run pauses when the page is hidden', t22g.paused, JSON.stringify(t22g));
  }

  // T23 Touch controls with real multi-touch input (build only: the original game has none)
  if (MODE === 'legacy') record('T23', 'Touch controls: joystick, hold-to-fire, EMP, bolt, drag mode', false, 'Phase 1 feature; the original game has no touch controls', true);
  else (await runTouchControls({ browser, url, threeJs: THREE_JS, log: console.log })).forEach(recordRow);

  // T24 Main menu (command centre): profile, navigation, quick launch, daily, showcase (build only)
  if (MODE === 'legacy') record('T24', 'Main menu: profile, navigation, quick launch, daily challenge, ship showcase', false, 'Phase 1 feature; the original game has a different main menu', true);
  else (await runMenuInteractions({ browser, url, threeJs: THREE_JS, log: console.log })).forEach(recordRow);

  // T25 Phase 2.0 restore fixtures F1–F6 (§10.1) and T26 offline cache (build only)
  const fontsPrep = async p => { await p.route(/fonts\.(googleapis|gstatic)\.com/, r => r.fulfill({ body: '', contentType: 'text/css' })); };
  if (MODE === 'legacy') {
    record('T25', 'Restore a mission in progress (F1–F6)', false, 'Phase 2.0 feature; the original game has no snapshot/restore', true);
    record('T26', 'Offline start and safe updates (service worker)', false, 'Phase 2.0 feature; the original game loads three.js from a CDN and has no offline cache', true);
  } else {
    const rs = await runRestore({ browser, url, prep: fontsPrep, outDir: path.join(OUT, 'restore'), log: () => {} });
    rs.rows.forEach(recordRow);
    (await runOffline({ browser, prep: fontsPrep, log: () => {} })).rows.forEach(recordRow);
  }
  // T28 Ship at the screen edges and corners with keyboard, joystick and drag (build only:
  // the original game sinks along a side edge, and has no touch controls)
  if (MODE === 'legacy') record('T28', 'Ship at edges and corners: no drift, on screen, clear of HUD, collisions work', false, 'Fixed after Phase 2.0; the original game lets the ship sink along a side edge', true);
  else {
    const ed = await runEdges({ browser, url, prep: async p => { await p.route(/fonts\.(googleapis|gstatic)\.com/, r => r.fulfill({ body: '', contentType: 'text/css' })); }, log: () => {} });
    ed.rows.forEach(recordRow);
    writeFileSync(path.join(OUT, 'edges.json'), JSON.stringify(ed, null, 2));
  }

  // T27 The relay and every other outside host are unreachable during the whole suite.
  const t27 = await ev(async () => { try { await fetch('https://example.com/', { mode: 'no-cors' }); return 'reachable'; } catch { return 'blocked'; } });
  record('T27', 'Standalone: suite runs with relay, STUN, TURN and all outside hosts blocked', t27 === 'blocked', 'probe: ' + t27);

  // T20 Responsive layout at 15 viewports: every layout rule must hold
  if (process.env.QA_SKIP_RESPONSIVE) console.log('T20 skipped (QA_SKIP_RESPONSIVE set)');
  else {
    console.log('T20 responsive layout (15 viewports, about 4 minutes)');
    const shotDir = path.join(OUT, 'responsive'); mkdirSync(shotDir, { recursive: true });
    const resp = await runResponsive({ browser, url, shotDir, log: console.log });
    writeFileSync(path.join(OUT, 'responsive.json'), JSON.stringify(resp, null, 2));
    summarise(resp).forEach(recordRow);
  }

  record('T00', 'No runtime errors during the suite', errors.length === 0, errors.slice(0, 5).join(' | '));
} catch (e) {
  record('ERR', 'Suite aborted', false, e.stack);
} finally {
  writeFileSync(path.join(OUT, 'results.json'), JSON.stringify({ mode: MODE, date: new Date().toISOString(), results }, null, 2));
  await browser.close();
  if (server) server.kill();
  const fails = results.filter(r => r.status === 'FAIL').length;
  console.log(`\n${MODE}: ${results.filter(r => r.status === 'PASS').length} pass, ${results.filter(r => r.status === 'DEVIATION').length} expected deviation, ${fails} fail`);
  process.exit(fails ? 1 : 0);
}
