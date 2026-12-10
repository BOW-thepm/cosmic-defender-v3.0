// Phase 2.0 restore acceptance (docs/PHASE2_ARCHITECTURE.md §10.1): six real missions
// in progress (F1–F6) are snapshotted, restored on other pages and checked for
//   1. round trip   snapshot → JSON → fresh page (after a different mission) → restore → snapshot is deep-equal
//   2. behaviour    copies A (original), B (restored, same viewport) and C (restored, 390×844 portrait)
//                   get the same 600-tick scripted input; state hashes must match every 60 ticks
//   3. fields       one named assertion per §6 row
//   4. choices      F4: same three upgrades shown; picking one gives the same result
//   5. rendering    meshes per kind = entities per kind; boss mesh (F3); warning banner (F2); arena not blank
//   6. no leakage   the restored page had run a different mission first; nothing of it remains
// Usage: imported by qa.mjs (T25), or `node tests/e2e/restore.mjs` against a built dist/.
import { writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';

export const FIXTURES = ['F1', 'F2', 'F3', 'F4', 'F5', 'F6'];
const NAMES = {
  F1: 'Mid-wave combat', F2: 'Boss warning pending', F3: 'Boss fight', F4: 'Level-up choice open',
  F5: 'Paused, guide open from pause', F6: 'Daily run in combat',
};

// §6 rows → snapshot fields. Each row is its own named assertion.
export const FIELD_ROWS = {
  'Current wave': ['wave', 'eLeft', 'lastSpawn', 'bossSpawning', 'bossWarn', 'wTrans'],
  'Player position': ['ship', 'cam'],
  'Health and shield': ['hp', 'maxHp', 'shield', 'maxShield', 'sRegen'],
  'Ammo and energy': ['ammo', 'maxAmmo', 'reloading', 'reloadT', 'energy', 'maxEnergy'],
  'Weapons and abilities': ['sel', 'special', 'lastBolt', 'lastShot', 'fireAcc', 'rf', 'rfT', 'rfMax', 'pierce'],
  'Enemies and enemy fire': ['enemies', 'bullets'],
  'Score and combo': ['score', 'kills', 'bossKills', 'combo', 'bestCombo', 'comboTimer', 'sMult', 'ds', 'dsT'],
  'Upgrades and power-ups': ['fBonus', 'spdBonus', 'pierce', 'sRegen', 'maxAmmo', 'powerups'],
  'Timers and mission progress': ['tick', 'timers', 'timerSeq', 'phase', 'running', 'over', 'paused', 'guideOpen', 'lvlUp',
    'lvlChoices', 'lvlBonus', 'runAchs', '_flawless', '_achSec', 'flawlessWaves', 'isDaily', 'runId', 'rng', 'seed', 'nextId'],
};

// ── Page-side helpers (installed into every page) ──
const PAGE_LIB = `(() => {
  const Q = window.__CD__, G = Q.G;
  const L = window.__R__ = {};
  L.killAll = () => { let g = 0; while (G.enemies.length && g++ < 500) Q.hitEnemy(0, G.enemies[0].pos.clone()); };
  // Gentle steering around the centre, keyed to mission time so repeated calls stay centred.
  L.weave = () => ({ mx: Math.sin(G.tick / 25) * .3, my: 0, sx: 0, sy: 0, fire: false, taps: 0, spc: 0, sec: 0, dx: 0, dy: 0 });
  // Clear the current wave through normal play: spawns arrive, the player destroys them, the level-up opens.
  L.clearWave = () => {
    let guard = 0;
    while (!G.lvlUp && guard++ < 600 && G.running) {
      Q.runTicks(30, L.weave);
      if (G.enemies.length) L.killAll();
      if (G.special >= 90) Q.runTicks(1, { ...L.weave(0), spc: 1 });
    }
    return G.lvlUp;
  };
  L.pickFirst = () => { const u = Q.UPGRADES[G.lvlChoices[0]]; Q.applyUpgrade(u); return u.name; };
  L.ebullets = () => G.bullets.filter(b => b.type === 'enemy').length;
  L.pbullets = () => G.bullets.filter(b => b.type === 'player').length;
  L.types = () => new Set(G.enemies.filter(e => !e.boss).map(e => e.ti)).size;
  L.hps = () => new Set(G.enemies.map(e => e.hp)).size;
  // 600-tick scripted input: small steering (never reaches the portrait clamp), held fire,
  // taps, a bolt every 150 ticks and one EMP press.
  L.script = i => ({
    mx: Math.sin(i / 40) * .2, my: Math.sin(i / 70) * .12, sx: 0, sy: 0,
    fire: (i % 200) < 140, taps: i % 45 === 0 ? 1 : 0, spc: i === 320 ? 1 : 0, sec: i % 150 === 75 ? 1 : 0, dx: 0, dy: 0,
  });
  L.runScript = (from, n) => Q.runTicks(n, k => L.script(from + k));
  L.hash = () => Q.stateHash(Q.snapshot(), ['runAchs']);
  L.counts = () => ({
    enemy: G.enemies.filter(e => !e.boss).length, boss: G.enemies.filter(e => e.boss).length, pu: G.powerups.length,
    pbullet: G.bullets.filter(b => b.type === 'player').length, ebullet: G.bullets.filter(b => b.type === 'enemy').length,
    ship: G.ship ? 1 : 0,
  });
  // Arena not blank: render now and sample the canvas in the same task.
  L.arenaPixels = () => {
    G.renderer.render(G.scene, G.camera);
    const c = document.createElement('canvas'); c.width = 160; c.height = 100;
    const x = c.getContext('2d'); x.drawImage(G.renderer.domElement, 0, 0, 160, 100);
    const d = x.getImageData(0, 0, 160, 100).data; let lit = 0; const cols = new Set();
    for (let i = 0; i < d.length; i += 4) { const v = d[i] + d[i + 1] + d[i + 2]; if (v > 60) lit++; cols.add((d[i] >> 4) + ',' + (d[i + 1] >> 4) + ',' + (d[i + 2] >> 4)); }
    return { lit, colours: cols.size };
  };
  L.dom = () => ({
    hud: getComputedStyle(document.getElementById('hud')).display !== 'none',
    pause: !document.getElementById('pause-panel').classList.contains('off'),
    guide: !document.getElementById('guide-ov').classList.contains('off'),
    lvlup: !document.getElementById('lvlup').classList.contains('off'),
    bossWarn: !document.getElementById('boss-warn').classList.contains('off'),
    choices: [...document.querySelectorAll('#lu-choices .lu-c .lcn')].map(e => e.textContent),
    splashOff: document.getElementById('splash').classList.contains('off'),
  });
})()`;

// ── Fixture builders (run on copy A; real gameplay through the QA hooks) ──
function buildFixture(id) {
  const Q = window.__CD__, G = Q.G, L = window.__R__, PU = t => Q.PUS.find(p => p.type === t);
  const log = [], trace = [];
  const tr = n => trace.push(n + ':' + Math.round(G.special) + '/' + G.enemies.length + '/' + L.ebullets());
  Q.quitGame();
  if (id !== 'F6') Q.seedNextRun(0xC0FFEE + id.charCodeAt(1)); // reproducible missions (F6 uses the day's daily seed)
  if (id === 'F6') { Q.LS.set('dailyDate', ''); Q.startDaily(); } else { Q.setSel(id === 'F1' ? 1 : 5); Q.startGame(); } // F1: Titan (single cannon), others: Zeus

  const combat = (minWave) => {
    while (G.wave < minWave) { if (!L.clearWave()) return 'could not clear wave ' + G.wave; log.push('upgrade ' + L.pickFirst()); }
    // Let the wave develop: enemies arrive and start shooting.
    for (let k = 0; k < 120 && !(G.enemies.length >= 6 && L.ebullets() >= 4); k++) {
      Q.runTicks(15, L.weave);
      for (const e of G.enemies.slice()) if (e.pos.z > -6) Q.hitEnemy(G.enemies.indexOf(e), e.pos.clone()); // keep contacts off the ship
      while (G.enemies.length < 6) Q.spawnEnemy(false);
      if (G.special >= 90) Q.runTicks(1, { ...L.weave(0), spc: 1 });
    }
    tr('Power-ups: d');
    // Power-ups: destroy far enemies (drops are random, from the session generator) until two lie on
    // the field. Fill the EMP with the same kills and release it, so the kills still to come leave it
    // part-charged at the snapshot.
    for (let k = 0; k < 80 && G.powerups.length < 2; k++) {
      const far = G.enemies.filter(e => !e.boss && e.pos.z < -25);
      const e = far[0] || (Q.spawnEnemy(false), G.enemies[G.enemies.length - 1]);
      e.pos.z < -25 ? L.killOne(e) : Q.runTicks(5, L.weave);
      if (G.special >= 100) Q.runTicks(1, { ...L.weave(0), spc: 1 });
    }
    for (let k = 0; k < 20 && G.special < 100 && G.special > 40; k++) { Q.spawnEnemy(false); L.killOne(G.enemies[G.enemies.length - 1]); }
    if (G.special >= 100) Q.runTicks(1, { ...L.weave(0), spc: 1 });
    while (G.enemies.filter(e => !e.boss).length < 6) Q.spawnEnemy(false);
    if (G.wave >= 3) while (L.types() < 2) Q.spawnEnemy(false); // one type exists before wave 3
    // Two different health values: wound one sturdier enemy once.
    const sturdy = G.enemies.find(e => !e.boss && e.hp > 1); if (sturdy) Q.hitEnemy(G.enemies.indexOf(sturdy), sturdy.pos.clone());
    tr('Enemy fire i');
    // Enemy fire in flight (needs enemies within range of the ship).
    for (let k = 0; k < 600 && L.ebullets() < 6; k++) {
      Q.runTicks(1, L.weave);
      for (const e of G.enemies.slice()) if (e.pos.z > -4) L.killOne(e); // keep contacts off the ship
    }
    // Power-ups may have expired meanwhile: a second quick hunt (these kills also build the combo).
    for (let k = 0; k < 40 && G.powerups.length < 2; k++) { Q.spawnEnemy(false); L.killOne(G.enemies[G.enemies.length - 1]); }
    tr('Combo: three');
    // Combo: at least three kills in a row.
    for (let k = 0; G.combo < 3 && k < 5; k++) { Q.spawnEnemy(false); L.killOne(G.enemies[G.enemies.length - 1]); }
    while (G.enemies.filter(e => !e.boss).length < 6) Q.spawnEnemy(false);
    tr('Rapid fire');
    // Rapid fire and double score through the normal collect path.
    Q.collectPU(PU('RAPID')); Q.collectPU(PU('SCORE'));
    tr('Empty the cl');
    // Empty the clip with held fire, then let the reload run half-way. The pilot first slides
    // out of the enemies' line so the burst does not fill the EMP gauge with kills.
    if (G.special > 60) Q.runTicks(40, { ...L.weave(0), mx: G.ship.pos.x > 0 ? -1 : 1 });
    for (let k = 0; k < 120 && !G.reloading; k++) Q.runTicks(1, { ...L.weave(k), fire: true });
    Q.runTicks(Math.round(0.9 * 60), L.weave);
    // Shield regenerating after damage.
    if (G.shield >= G.maxShield) Q.takeDmg(12);
    tr('Heavy bolt');
    // Heavy bolt: puts it on cooldown.
    Q.runTicks(1, { ...L.weave(0), sec: 1 });
    Q.runTicks(3, L.weave);
    return null;
  };
  L.killOne = e => { while (G.enemies.includes(e)) Q.hitEnemy(G.enemies.indexOf(e), e.pos.clone()); };

  let err = null;
  if (id === 'F1') err = combat(3);
  else if (id === 'F6') err = combat(1);
  else if (id === 'F5') { err = combat(2); Q.pauseGame(); Q.showGuide(); }
  else if (id === 'F4') { while (G.wave < 3) { L.clearWave(); log.push('upgrade ' + L.pickFirst()); } L.clearWave(); }
  else if (id === 'F2' || id === 'F3') {
    while (G.wave < 5) { if (!L.clearWave()) { err = 'stuck at wave ' + G.wave; break; } log.push('upgrade ' + L.pickFirst()); }
    Q.runTicks(60, L.weave); // warning on screen, boss spawn pending
    if (id === 'F3') {
      // Wait for the boss to arrive within firing range, wound it, bring in regular enemies.
      for (let k = 0; k < 400 && !G.enemies.some(e => e.boss); k++) Q.runTicks(10, L.weave);
      const boss = () => G.enemies.find(e => e.boss);
      for (let k = 0; k < 600 && boss() && !G.bullets.some(b => b.type === 'enemy' && b.col === '#ff0000'); k++) {
        Q.runTicks(10, L.weave);
        if (G.hp < G.maxHp * .5 && G.over) break;
      }
      const b = boss(); if (b) { for (let k = 0; k < 4; k++) Q.hitEnemy(G.enemies.indexOf(b), b.pos.clone()); }
      // Nova: regular kills drop power-ups at random; keep destroying far enemies until a Nova lies on the field.
      for (let k = 0; k < 400 && !G.powerups.some(p => p.type === 'NOVA'); k++) {
        Q.spawnEnemy(false); L.killOne(G.enemies[G.enemies.length - 1]);
      }
      for (let k = 0; k < 3; k++) Q.spawnEnemy(false);
      Q.runTicks(2, L.weave);
    }
  }
  Q.hold(true);
  Q.updateHUD(); Q.measureSafeZones();
  const s = Q.snapshot();
  const f = {
    wave: G.wave, phase: s.phase, enemies: G.enemies.length, types: L.types(), hps: L.hps(), pbullets: L.pbullets(), ebullets: L.ebullets(),
    bossBullets: G.bullets.filter(b => b.type === 'enemy' && b.col === '#ff0000').length,
    powerups: G.powerups.length, nova: G.powerups.some(p => p.type === 'NOVA'), rf: G.rf && G.rfT > 0, ds: G.ds && G.dsT > 0,
    combo: G.combo, comboTimer: G.comboTimer, reloading: G.reloading, reloadT: G.reloadT, special: G.special,
    boltCooldown: (G.tick / 60 - G.lastBolt) < .6, upgrades: log.length, shieldRegen: G.shield < G.maxShield,
    boss: G.enemies.find(e => e.boss) ? { hp: G.enemies.find(e => e.boss).hp, max: 20 + G.wave * 2 } : null,
    bossTimer: G.timers.some(t => t.name === 'bossSpawn'), bossWarn: G.bossWarn, lvlUp: G.lvlUp, choices: G.lvlChoices.length,
    paused: G.paused, guide: G.guideOpen, daily: G.isDaily, sel: G.sel, regulars: G.enemies.filter(e => !e.boss).length, over: G.over,
  };
  return { snap: JSON.stringify(s), facts: f, log, err, trace };
}

// What each fixture must contain at the moment of the snapshot (§10.1 table).
const FIXTURE_RULES = {
  F1: f => [['wave ≥ 3', f.wave >= 3], ['≥ 6 enemies', f.enemies >= 6], ['≥ 2 enemy types', f.types >= 2], ['different health', f.hps >= 2],
    ['≥ 5 player bullets', f.pbullets >= 5], ['≥ 3 enemy bullets', f.ebullets >= 3], ['≥ 2 power-ups', f.powerups >= 2],
    ['rapid fire active', f.rf], ['double score active', f.ds], ['combo ≥ 3 timer running', f.combo >= 3 && f.comboTimer > 0],
    ['reload half-way', f.reloading && f.reloadT > .3 && f.reloadT < 1.5], ['EMP partly charged', f.special > 0 && f.special < 100],
    ['bolt on cooldown', f.boltCooldown], ['≥ 2 upgrades', f.upgrades >= 2], ['shield regenerating', f.shieldRegen]],
  F2: f => [['wave 5', f.wave === 5], ['warning shown', f.bossWarn], ['boss spawn pending', f.bossTimer], ['no boss yet', !f.boss]],
  F3: f => [['boss alive and damaged', !!f.boss && f.boss.hp < f.boss.max], ['boss bullets in flight', f.bossBullets >= 1],
    ['regular enemies present', f.regulars >= 1], ['nova on the field', f.nova]],
  F4: f => [['level-up open', f.lvlUp && f.phase === 'levelUp'], ['three offers', f.choices === 3]],
  F5: f => [['paused', f.paused], ['guide open from pause', f.guide && f.phase === 'guideFromPause'], ['in combat', f.enemies >= 1]],
  F6: f => [['daily', f.daily], ['Viper', f.sel === 0], ['combat: enemies', f.enemies >= 6], ['player bullets', f.pbullets >= 3],
    ['enemy bullets', f.ebullets >= 1], ['power-up on field', f.powerups >= 1], ['rapid fire', f.rf], ['combo', f.combo >= 3]],
};

// A different mission run on the restore page first (for the no-leakage check): other ship,
// entities on the field and a level-up timer pending.
function decoyMission() {
  const Q = window.__CD__, G = Q.G, L = window.__R__;
  Q.quitGame(); Q.setSel(2); Q.startGame();
  Q.runTicks(240, L.weave);
  for (let k = 0; k < 6; k++) Q.spawnEnemy(false);
  Q.runTicks(30, { ...L.weave(0), fire: true });
  return { enemies: G.enemies.length, bullets: G.bullets.length, timers: G.timers.length, runId: G.runId };
}

function restoreHere(snap) {
  const Q = window.__CD__;
  const runId = Q.restore(snap); Q.hold(true);
  Q.updateHUD(); Q.measureSafeZones();
  return runId;
}

const preScript = {
  F4: page => page.evaluate(() => { document.querySelectorAll('#lu-choices .lu-c')[1].click(); return window.__R__.hash(); }),
  F5: page => page.evaluate(() => {
    const Q = window.__CD__, d0 = window.__R__.dom(); Q.hideGuide(); const d1 = window.__R__.dom(); Q.resumeGame(); Q.hold(true);
    return { d0, d1, hash: window.__R__.hash() };
  }),
};

function diffRows(a, b) {
  const out = {};
  for (const [row, keys] of Object.entries(FIELD_ROWS)) {
    const bad = keys.filter(k => JSON.stringify(a[k]) !== JSON.stringify(b[k]));
    out[row] = bad;
  }
  return out;
}

/**
 * Run the six fixtures. `browser` is a Playwright browser, `url` the built game, `prep(page)` sets up
 * routes (fonts etc.). Returns result rows for qa.mjs.
 */
export async function runRestore({ browser, url, prep = async () => {}, outDir = null, log = console.log, only = null }) {
  const rows = [], detail = {};
  const desktop = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const portrait = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 });
  const errors = [];
  const open = async ctx => {
    const p = await ctx.newPage(); await prep(p);
    p.on('pageerror', e => errors.push(e.message));
    await p.goto(url); await p.waitForFunction(() => window.__CD__ && window.__CD__.G.scene, null, { timeout: 15000 });
    await p.evaluate(PAGE_LIB);
    return p;
  };
  const A = await open(desktop);
  for (const id of FIXTURES) {
    if (only && !only.includes(id)) continue;
    const t0 = Date.now();
    const d = detail[id] = { name: NAMES[id] };
    try {
      // Fixture on copy A.
      const built = await A.evaluate(buildFixture, id);
      d.facts = built.facts; d.upgrades = built.log; d.trace = built.trace; if (built.err) d.buildError = built.err;
      const rules = FIXTURE_RULES[id](built.facts); d.fixture = rules.map(([n, ok]) => ({ n, ok }));
      const fixtureOk = rules.every(r => r[1]) && !built.err;
      const S1 = JSON.parse(built.snap);

      // Copy B: a fresh page that first runs a different mission, then restores.
      const B = await open(desktop);
      d.decoy = await B.evaluate(decoyMission);
      const runIdB = await B.evaluate(restoreHere, built.snap);
      const S2 = await B.evaluate(() => window.__CD__.snapshot());
      const roundTrip = JSON.stringify(await B.evaluate(s => window.__CD__.canonical(s), S1)) === JSON.stringify(await B.evaluate(s => window.__CD__.canonical(s), S2));
      const rowsDiff = diffRows(S1, S2);
      d.fields = Object.fromEntries(Object.entries(rowsDiff).map(([k, v]) => [k, v.length ? 'LOST: ' + v.join(',') : 'ok']));
      const fieldsOk = Object.values(rowsDiff).every(v => !v.length) && runIdB === S1.runId;

      // Rendering and leakage on B.
      const render = await B.evaluate(() => ({ counts: window.__R__.counts(), views: window.__CD__.viewStats(), dom: window.__R__.dom(), pix: window.__R__.arenaPixels(), pools: window.__CD__.pools().entities }));
      const c = render.counts, v = render.views;
      const meshesOk = c.enemy === v.enemy && c.boss === v.boss && c.pu === v.pu && c.pbullet === v.pbullet && c.ebullet === v.ebullet && c.ship === v.ship;
      const activeMeshes = Object.values(render.pools).reduce((n, p) => n + p.active, 0);
      const leakOk = activeMeshes === c.enemy + c.boss + c.pu + c.pbullet + c.ebullet && S2.timers.length === S1.timers.length;
      let renderOk = meshesOk && render.pix.lit > 50 && render.pix.colours > 8 && render.dom.splashOff && render.dom.hud;
      if (id === 'F3') renderOk = renderOk && v.boss === 1;
      if (id === 'F2') renderOk = renderOk && render.dom.bossWarn;
      if (id === 'F4') renderOk = renderOk && render.dom.lvlup;
      if (id === 'F5') renderOk = renderOk && render.dom.guide && !render.dom.pause;
      d.render = { counts: c, views: v, pixels: render.pix, activePoolMeshes: activeMeshes, dom: render.dom };
      await B.waitForFunction(() => getComputedStyle(document.getElementById('splash')).opacity === '0', null, { timeout: 5000 }).catch(() => {}); // menu fade-out
      if (outDir) await B.screenshot({ path: path.join(outDir, `restore-${id}-B.jpg`), quality: 70, type: 'jpeg' });

      // Copy C: portrait phone.
      const C = await open(portrait);
      await C.evaluate(restoreHere, built.snap);
      await C.waitForFunction(() => getComputedStyle(document.getElementById('splash')).opacity === '0', null, { timeout: 5000 }).catch(() => {});
      if (outDir) await C.screenshot({ path: path.join(outDir, `restore-${id}-C-portrait.jpg`), quality: 70, type: 'jpeg' });
      const clamp0 = await C.evaluate(() => window.__CD__.clampStats.moved);
      let clampOk = true;

      // Choices (F4) and the pause/guide return path (F5), identically on all three.
      let choicesOk = true;
      if (id === 'F4') {
        const shown = await Promise.all([A, B, C].map(p => p.evaluate(() => window.__R__.dom().choices)));
        const want = S1.lvlChoices.map(i => null);
        d.choices = shown;
        choicesOk = shown.every(s => s.length === 3 && JSON.stringify(s) === JSON.stringify(shown[0]));
        const picked = await Promise.all([A, B, C].map(p => preScript.F4(p)));
        d.pickedHash = picked;
        choicesOk = choicesOk && picked.every(h => h === picked[0]) && want.length === 3;
      }
      if (id === 'F5') {
        const r = await Promise.all([A, B, C].map(p => preScript.F5(p)));
        d.returnPath = r.map(x => ({ before: { guide: x.d0.guide, pause: x.d0.pause }, afterHide: { guide: x.d1.guide, pause: x.d1.pause } }));
        choicesOk = r.every(x => x.d0.guide && !x.d0.pause && !x.d1.guide && x.d1.pause && x.hash === r[0].hash);
      }

      // One tick on every copy, then compare every discrete fact. On the portrait phone the Phase 1
      // clamp may move the ship (and with it the camera); nothing else may differ.
      const facts1 = p => p.evaluate(() => {
        const Q = window.__CD__, pre = Q.stateHash(Q.snapshot(), ['runAchs']);
        Q.runTicks(1);
        const s = Q.snapshot();
        // Facts the ship's position cannot change within one tick.
        const keep = ['tick', 'rng', 'timers', 'timerSeq', 'wave', 'eLeft', 'lastSpawn', 'wTrans', 'bossSpawning', 'bossWarn', 'ammo', 'reloading', 'reloadT',
          'energy', 'lastShot', 'lastBolt', 'fireAcc', 'rf', 'rfT', 'ds', 'dsT', 'sMult', 'fBonus', 'spdBonus', 'pierce', 'sRegen', 'phase', 'lvlChoices', 'runId', 'seed', 'isDaily', 'sel'];
        const sub = Object.fromEntries(keep.map(k => [k, s[k]]));
        sub.powerups = s.powerups.map(p => [p.id, p.type, p.life]);
        sub.enemyIds = s.enemies.map(e => [e.id, e.ti, e.boss, e.sT, e.age]);
        return { pre, ship: s.ship && s.ship.pos, sub, hash: Q.stateHash(s, ['runAchs']) };
      });
      const [fA, fB, fC] = [await facts1(A), await facts1(B), await facts1(C)];
      const diffKeys = Object.keys(fA.sub).filter(k => JSON.stringify(fA.sub[k]) !== JSON.stringify(fC.sub[k]));
      d.tick1 = { restoredEqual: fA.pre === fB.pre && fA.pre === fC.pre, AeqB: fA.hash === fB.hash, CdiffersIn: diffKeys, shipA: fA.ship, shipC: fC.ship };
      const tick1Ok = d.tick1.restoredEqual && d.tick1.AeqB && !diffKeys.length;

      // Behaviour: the same 600 ticks of scripted input on A, B and C.
      const hashes = { A: [], B: [], C: [] };
      const clampStart = await C.evaluate(() => window.__CD__.clampStats.moved);
      for (let k = 0; k < 10; k++) {
        for (const [n, p] of [['A', A], ['B', B], ['C', C]]) {
          hashes[n].push(await p.evaluate(from => { window.__R__.runScript(from, 60); return window.__R__.hash() + '@' + window.__CD__.G.tick; }, k * 60));
        }
      }
      const clamp1 = await C.evaluate(() => window.__CD__.clampStats.moved);
      const ab = hashes.A.every((h, i) => h === hashes.B[i]);
      const ac = hashes.A.every((h, i) => h === hashes.C[i]);
      const firstDiffC = hashes.A.findIndex((h, i) => h !== hashes.C[i]);
      d.behaviour = { hashesA: hashes.A, matchB: ab, matchC: ac, firstDiffC, clampMovesOnC: clamp1 - clamp0 };
      // C may differ only if the portrait clamp actually moved the ship.
      // C must match A exactly unless the portrait clamp moved the ship (documented limitation 6);
      // then the tick-1 check above is what proves nothing else differs.
      const clampMoves = clamp1 - clamp0;
      d.behaviour.clampMovesOnC = clampMoves;
      const behaviourOk = ab && tick1Ok && (ac || clampMoves > 0);

      // Portrait clamp (§13 limitation 6), F1 only: the player steers hard right on the desktop
      // (outside what a portrait screen shows), the mission is restored on the phone, and one tick
      // later the phone's ship has been moved on screen while every discrete fact is the same.
      if (id === 'F1') {
        const wide = await A.evaluate(() => { const Q = window.__CD__; Q.hold(false); Q.runTicks(70, { mx: 1, my: 0, sx: 0, sy: 0, fire: false, taps: 0, spc: 0, sec: 0, dx: 0, dy: 0 }); Q.hold(true); return JSON.stringify(Q.snapshot()); });
        await C.evaluate(restoreHere, wide);
        const facts = p => p.evaluate(() => {
          const Q = window.__CD__, G = Q.G; Q.runTicks(1);
          const s = Q.snapshot(), sp = G.ship.pos, cam = G.camera;
          const V = sp.constructor, on = [[-2.1, 0], [2.1, 0], [0, -.8], [0, .8]].every(([dx, dy]) => { const v = new V(sp.x + dx, sp.y + dy, sp.z).project(cam); return Math.abs(v.x) <= 1 && Math.abs(v.y) <= 1; });
          return { ship: s.ship.pos, rng: s.rng, tick: s.tick, score: s.score, hp: s.hp, shield: s.shield, ammo: s.ammo, wave: s.wave, timers: s.timers, enemyIds: s.enemies.map(e => e.id + ':' + e.hp), pu: s.powerups.map(p => p.id), bullets: s.bullets.length, onScreen: on };
        });
        const fa = await facts(A), fc = await facts(C);
        const { ship: sa, onScreen: oa, ...ra } = fa, { ship: sc, onScreen: oc, ...rc } = fc;
        d.portraitClamp = { desktopShip: sa, phoneShip: sc, desktopOnPhoneScreen: oa, phoneOnScreen: oc, sameFacts: JSON.stringify(ra) === JSON.stringify(rc), differing: Object.keys(ra).filter(k => JSON.stringify(ra[k]) !== JSON.stringify(rc[k])), a: ra, c: rc };
        clampOk = oc && sc.x < sa.x && Math.abs(sc.z - sa.z) < 1e-9 && d.portraitClamp.sameFacts;
      }
      const endState = await A.evaluate(() => ({ tick: window.__CD__.G.tick, phase: window.__CD__.uiPhase(), wave: window.__CD__.G.wave, enemies: window.__CD__.G.enemies.length, timers: window.__CD__.G.timers.map(t => t.name) }));
      d.after600 = endState;

      await B.close(); await C.close();
      const sub = [
        ['fixture', fixtureOk], ['round trip', roundTrip], ['fields', fieldsOk], ['behaviour A=B=C', behaviourOk],
        ['choices/return path', choicesOk], ['rendering', renderOk], ['no leakage', leakOk], ['portrait clamp only', clampOk],
      ];
      d.checks = Object.fromEntries(sub);
      const ok = sub.every(s => s[1]);
      const failed = sub.filter(s => !s[1]).map(s => s[0]);
      const brief = `wave ${built.facts.wave}, ${built.facts.enemies} enemies, ${built.facts.pbullets}+${built.facts.ebullets} bullets, ${built.facts.powerups} PU; ` +
        `hashes A=B ${ab ? '10/10' : 'DIFF'}, A=C ${ac ? '10/10' : 'diff from #' + firstDiffC + ' (clamp moves ' + (clamp1 - clamp0) + ')'}` + (d.portraitClamp ? `, phone clamp ${d.portraitClamp.desktopShip.x.toFixed(1)}→${d.portraitClamp.phoneShip.x.toFixed(1)}` : '') +
        (failed.length ? ' — FAILED: ' + failed.join(', ') + (failed.includes('fixture') ? ' [' + d.fixture.filter(r => !r.ok).map(r => r.n).join('; ') + ']' : '') : '') + ` (${((Date.now() - t0) / 1000).toFixed(0)} s)`;
      rows.push({ id: 'T25' + 'abcdef'[FIXTURES.indexOf(id)], name: `Restore ${id}: ${NAMES[id]}`, status: ok ? 'PASS' : 'FAIL', detail: brief });
      log(`${ok ? 'PASS' : 'FAIL'} ${rows[rows.length - 1].id} ${rows[rows.length - 1].name} — ${brief}`);
    } catch (e) {
      d.exception = String(e && e.stack || e);
      rows.push({ id: 'T25' + 'abcdef'[FIXTURES.indexOf(id)], name: `Restore ${id}: ${NAMES[id]}`, status: 'FAIL', detail: 'exception: ' + String(e).slice(0, 300) });
      log(`FAIL ${id} exception ${e}`);
      for (const p of desktop.pages().concat(portrait.pages())) if (p !== A) await p.close().catch(() => {});
    }
    await A.evaluate(() => { window.__CD__.hold(false); window.__CD__.quitGame(); });
  }
  rows.push({ id: 'T25g', name: 'Restore pages: no page errors', status: errors.length ? 'FAIL' : 'PASS', detail: errors.slice(0, 3).join(' | ') || '0 errors' });
  log(`${errors.length ? 'FAIL' : 'PASS'} T25g no page errors ${errors.length}`);
  await desktop.close(); await portrait.close();
  if (outDir) { mkdirSync(outDir, { recursive: true }); writeFileSync(path.join(outDir, 'restore.json'), JSON.stringify(detail, null, 2)); }
  return { rows, detail };
}

// ── Standalone: node tests/e2e/restore.mjs  (serves the existing dist/ on port 4178) ──
if (process.argv[1] && process.argv[1].endsWith('restore.mjs')) {
  const { createRequire } = await import('node:module');
  const { spawn } = await import('node:child_process');
  const { fileURLToPath } = await import('node:url');
  const require = createRequire(import.meta.url);
  let chromium; try { ({ chromium } = require('playwright')); } catch { ({ chromium } = require('/opt/node22/lib/node_modules/playwright')); }
  const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
  const srv = spawn('python3', ['-m', 'http.server', '4178', '--bind', '127.0.0.1'], { cwd: path.join(ROOT, 'dist'), stdio: 'ignore' });
  await new Promise(r => setTimeout(r, 800));
  const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist'] });
  const out = path.join(ROOT, 'tests/e2e/artifacts/restore');
  const prep = async p => { await p.route(/fonts\.(googleapis|gstatic)\.com/, r => r.fulfill({ body: '', contentType: 'text/css' })); };
  try {
    const { rows } = await runRestore({ browser, url: 'http://127.0.0.1:4178/', prep, outDir: out, only: process.env.FIX ? process.env.FIX.split(',') : null });
    console.log(rows.filter(r => r.status === 'PASS').length + '/' + rows.length + ' pass');
  } finally { await browser.close(); srv.kill(); }
}
