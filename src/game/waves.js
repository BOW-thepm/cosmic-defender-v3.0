// Wave flow: spawn quota, wave clear, level-up choice, boss waves, banners.
// Delays run on named simulation timers (sim/timers.js) so they survive a
// snapshot/restore and fire on the same tick.
import { G } from '../core/state.js';
import { $ } from '../core/utils.js';
import { UPGRADES } from '../data/upgrades.js';
import { playSFX } from '../audio/audio.js';
import { updateHUD, buildAmmo } from '../ui/hud.js';
import { schedule, onTimer } from '../sim/timers.js';
import { shuffled } from '../sim/random.js';
import { spawnEnemy } from './enemies.js';
import { resetFrameTiming } from './loop.js';

export const LEVELUP_DELAY = 1, BOSS_WARN_TIME = 2.5, BOSS_SPAWN_DELAY = 2.9;

export function spawnLogic(dt) {
  if (G.eLeft <= 0) return;
  G.lastSpawn += dt;
  const rate = Math.max(.32, 2 - G.wave * .1);
  const max = Math.min(6 + G.wave, 15);
  if (G.lastSpawn > rate && G.enemies.filter(e => !e.boss).length < max) {
    spawnEnemy(false); G.eLeft--; G.lastSpawn = 0;
  }
}

export function checkWave() {
  // Don't trigger wave end if boss is about to spawn
  if (G.bossSpawning) return;
  if (G.eLeft <= 0 && G.enemies.length === 0 && !G.wTrans && G.running) {
    G.wTrans = true;
    const bon = G.wave * 60; G.score += bon;
    if (G._flawless) { G.score += 200; G.flawlessWaves = (G.flawlessWaves || 0) + 1; }
    schedule('levelUp', LEVELUP_DELAY, bon);
  }
}

onTimer('levelUp', bon => { if (G.running && !G.over) openLvlUp(bon); });
onTimer('bossWarnOff', () => { G.bossWarn = false; renderBossWarn(); });
onTimer('bossSpawn', () => { G.bossSpawning = false; if (G.running && !G.over) spawnEnemy(true); });

/** Open the level-up choice: three upgrades drawn with the session generator. */
function openLvlUp(bon) {
  G.lvlUp = true; G.lvlBonus = bon;
  G.lvlChoices = shuffled(UPGRADES.map((_, i) => i)).slice(0, 3);
  renderLvlUp();
}

/** Draw the level-up panel from state (also used after a restore). */
export function renderLvlUp() {
  const panel = $('lvlup'); if (!panel) return;
  if (!G.lvlUp) { panel.classList.add('off'); return; }
  const lw = $('lu-wv'); if (lw) lw.textContent = 'WAVE ' + G.wave + ' CLEARED';
  const lb = $('lu-bon'); if (lb) lb.innerHTML = `Wave bonus: <b>+${G.lvlBonus} pts</b>` + (G._flawless ? ` + <b style="color:#00ff88">+200 FLAWLESS!</b>` : '');
  const ch = $('lu-choices'); if (!ch) return; ch.innerHTML = '';
  G.lvlChoices.forEach(i => {
    const u = UPGRADES[i];
    const d = document.createElement('div'); d.className = 'lu-c'; d.dataset.upgrade = String(i);
    d.innerHTML = `<div class="lci">${u.ico}</div><div class="lcn">${u.name}</div><div class="lcd">${u.desc}</div>`;
    d.onclick = () => applyUpgrade(u); ch.appendChild(d);
  });
  panel.classList.remove('off');
}

export function renderBossWarn() { const el = $('boss-warn'); if (el) el.classList.toggle('off', !G.bossWarn); }

export function applyUpgrade(u) {
  u.apply(G); $('lvlup').classList.add('off'); G.lvlUp = false; G.lvlChoices = []; G.lvlBonus = 0;
  G.wave++; const boss = G.wave % 5 === 0;
  G.eLeft = boss ? 0 : 6 + G.wave * 3; G.lastSpawn = 0; G.wTrans = false; G._flawless = true;
  showWave(G.wave, boss);
  if (boss) {
    G.bossSpawning = true; G.bossWarn = true; renderBossWarn();
    schedule('bossWarnOff', BOSS_WARN_TIME);
    schedule('bossSpawn', BOSS_SPAWN_DELAY);
    playSFX('boss');
  }
  resetFrameTiming(); updateHUD(); buildAmmo();
}

export function showWave(w, boss) {
  const el = $('wann'); if (!el) return;
  el.style.color = boss ? '#ff4455' : '#00f5ff';
  el.style.textShadow = boss ? '0 0 28px #ff445588' : '0 0 28px #00f5ff88';
  el.innerHTML = `<div style="font-size:.5em;letter-spacing:.4em;opacity:.6;margin-bottom:.28em">${boss ? '⚠ WARNING ⚠' : 'INCOMING'}</div>${boss ? 'BOSS WAVE' : 'WAVE ' + w}`;
  el.classList.remove('off'); setTimeout(() => { if (el) el.classList.add('off'); }, 2200);
}
