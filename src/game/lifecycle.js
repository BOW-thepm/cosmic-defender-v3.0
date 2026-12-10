// Run lifecycle: start, restart, quit, pause/resume, guide, game over, daily challenge.
import { G, ui } from '../core/state.js';
import { LS } from '../core/storage.js';
import { $, fmtN, fmtTime } from '../core/utils.js';
import { SHIPS } from '../data/ships.js';
import { initAudio, getAudioContext } from '../audio/audio.js';
import { explode, clearParticles } from '../render/fx.js';
import { measureSafeZones } from '../render/viewport.js';
import { clearPresentation, present } from '../render/present.js';
import { requestPersistence } from '../core/offline.js';
import { seedFromString, randomSeed, newRunId } from '../sim/rng.js';
import { updateHUD, buildAmmo, resetHUD, hideRapidFire } from '../ui/hud.js';
import { showToast } from '../ui/overlays.js';
import { goTo } from '../ui/screens.js';
import { buildShip, removeShip } from './player.js';
import { clearBullets } from './weapons.js';
import { clearEnemies } from './enemies.js';
import { clearPowerups } from './powerups.js';
import { showWave } from './waves.js';
import { resetFrameTiming } from './loop.js';

/** Reset the simulation core for a new mission: time, timers, ids, generator, run id. */
export function resetSession(seed) {
  G.tick = 0; G.timers = []; G.timerSeq = 0; G.nextId = 1;
  G.seed = seed >>> 0; G.rng = { s: G.seed }; G.runId = newRunId();
  G.cam = { x: 0, y: 5, z: 14 }; G.fireAcc = 0;
  G.lvlChoices = []; G.lvlBonus = 0; G.bossWarn = false;
}

/** Seed for a run: the daily challenge uses the date, so every player gets the same mission that day. */
export const runSeed = () => {
  if (nextSeed.value !== null) { const v = nextSeed.value; nextSeed.value = null; return v; }
  return G.isDaily ? seedFromString('daily:' + new Date().toDateString()) : randomSeed();
};
/** QA: force the seed of the next run (makes a test mission reproducible). */
export const nextSeed = { value: null };

export function startGame() {
  if (!getAudioContext()) initAudio();
  const s = SHIPS[ui.si]; G.sel = ui.si;
  G.hp = s.hp; G.maxHp = s.hp; G.shield = s.ms; G.maxShield = s.ms; G.energy = G.maxEnergy = 100;
  G.score = 0; G.wave = 1; G.kills = 0; G.bossKills = 0;
  G.combo = 0; G.bestCombo = 0; G.comboTimer = 0; G.sMult = 1; G.ds = false; G.dsT = 0;
  G.paused = false; G.running = true; G.over = false; G.guideOpen = false; G.lvlUp = false;
  clearObjs();
  G.ammo = G.maxAmmo = 10; G.reloading = false; G.reloadT = 0;
  G.eLeft = 8; G.lastSpawn = 0; G.wTrans = false; G.bossSpawning = false;
  G.rf = false; G.rfT = 0; G.lastShot = -1e9;
  G.fBonus = 1; G.spdBonus = 1; G.pierce = false; G.sRegen = 1.8;
  G.special = 0; G.lastBolt = -1e9;
  resetSession(runSeed());
  G.startT = 0; G.runAchs = []; G._flawless = true; G._achSec = -1; G.flawlessWaves = 0;
  buildShip();
  document.querySelectorAll('.screen').forEach(el => el.classList.add('off'));
  $('hud').style.display = 'block'; $('chint').style.display = 'block';
  document.body.classList.add('in-game'); document.body.classList.remove('on-splash');
  resetHUD();
  $('lvlup').classList.add('off'); $('boss-warn').classList.add('off'); $('pause-panel').classList.add('off');
  updateHUD(); buildAmmo(); showWave(1, false);
  measureSafeZones();
  LS.set('gamesPlayed', LS.get('gamesPlayed', 0) + 1);
  resetFrameTiming(); present(1, 0);
}

export function restartGame() { saveProgress(); clearObjs(); startGame(); }

export function clearObjs() {
  clearBullets(); clearEnemies(false); clearParticles(); clearPowerups();
  removeShip(); G.timers = []; G.bossWarn = false; G.lvlChoices = [];
  clearPresentation();
}

/** Bank lifetime progress (kills, best wave) for a run that ends without a game over. */
function saveProgress() {
  if (!G.running || G.over) return;
  if (G.kills > 0) LS.set('totalKills', LS.get('totalKills', 0) + G.kills);
  LS.set('bestWave', Math.max(LS.get('bestWave', 0), G.wave));
  G.kills = 0;
}

export function quitGame() {
  saveProgress();
  G.running = false; G.paused = false; G.guideOpen = false; G.lvlUp = false; G.isDaily = false;
  clearObjs(); G.tick = 0;
  ['hud', 'chint'].forEach(id => { const el = $(id); if (el) el.style.display = 'none'; });
  document.body.classList.remove('in-game');
  hideRapidFire();
  ['pause-panel', 'guide-ov', 'lvlup', 'boss-warn'].forEach(id => { const el = $(id); if (el) el.classList.add('off'); });
  goTo('splash');
}

export function quitConfirm() { pauseGame(); }

export function pauseGame() {
  if (!G.running || G.over) return;
  G.paused = true; resetFrameTiming();
  const t = Math.floor(G.tick / 60); // mission time played (simulation time)
  const ps = $('p-sess'); if (ps) ps.textContent = 'Session: ' + fmtTime(t);
  $('pause-panel').classList.remove('off');
}

export function resumeGame() {
  G.paused = false; G.guideOpen = false; resetFrameTiming();
  $('pause-panel').classList.add('off'); $('guide-ov').classList.add('off');
}

export function togglePause() { if (G.running && !G.over) { G.paused ? resumeGame() : pauseGame(); } }

export function showGuide() { G.guideOpen = true; $('guide-ov').classList.remove('off'); $('pause-panel').classList.add('off'); }
export function hideGuide() {
  G.guideOpen = false; $('guide-ov').classList.add('off');
  // Opened from the pause menu: go back to it instead of leaving the game paused with no menu.
  if (G.paused) $('pause-panel').classList.remove('off');
  resetFrameTiming();
}

/** Pause automatically when the tab or app goes to the background. */
export function initAutoPause() {
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && G.running && !G.over && !G.paused && !G.lvlUp) pauseGame();
  });
}
export function toggleGuide() { if (G.running && !G.over) { G.guideOpen ? hideGuide() : showGuide(); } }

export function startDaily() {
  if (LS.get('dailyDate', '') === new Date().toDateString()) { showToast('DAILY ALREADY COMPLETED TODAY'); return; }
  G.isDaily = true; ui.si = 0; G.sel = 0; startGame();
}

export function gameOver() {
  G.over = true; G.running = false;
  if (G.ship) explode(G.ship.pos.clone(), '#ff8800', 1.5);
  const scores = LS.get('scores', []);
  scores.push({ score: G.score, wave: G.wave, ship: SHIPS[G.sel].name, kills: G.kills, date: Date.now() });
  scores.sort((a, b) => b.score - a.score); LS.set('scores', scores.slice(0, 20));
  const newHi = G.score > LS.get('hiScore', 0); if (newHi) LS.set('hiScore', G.score);
  LS.set('totalKills', LS.get('totalKills', 0) + G.kills);
  LS.set('bestWave', Math.max(LS.get('bestWave', 0), G.wave));
  if (G.isDaily) {
    const date = new Date().toDateString();
    LS.set('dailyDate', date);
    LS.set('dailyLast', { date, score: G.score, wave: G.wave, kills: G.kills });
    G.isDaily = false;
  }

  const sec = Math.floor(G.tick / 60); // mission time played (simulation time)
  const ids = { sc: fmtN(G.score), wv: G.wave, kl: G.kills, co: '×' + G.bestCombo, ti: fmtTime(sec), hi: fmtN(LS.get('hiScore', 0)) };
  Object.entries(ids).forEach(([k, v]) => { const el = $('go-' + k); if (el) el.textContent = v; });
  const nr = $('nrec'); if (nr) nr.classList.toggle('off', !newHi);
  const tags = ['Another vessel lost to the void.', 'The stars remain silent.', 'Return when you are ready.', 'The fleet mourns your loss.'];
  const gt = $('go-tag'); if (gt) gt.textContent = tags[G.wave % 4];

  const ga = $('go-achs'), gr = $('go-ach-row');
  if (G.runAchs.length > 0 && gr && ga) {
    gr.innerHTML = '';
    G.runAchs.forEach(a => { const b = document.createElement('div'); b.className = 'go-badge'; b.textContent = a.ico + ' ' + a.name; gr.appendChild(b); });
    ga.style.display = 'block';
  } else if (ga) ga.style.display = 'none';

  $('hud').style.display = 'none'; $('chint').style.display = 'none'; hideRapidFire();
  document.body.classList.remove('in-game');
  setTimeout(() => goTo('gameover'), 950);
  requestPersistence();
}
