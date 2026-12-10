// Wave flow: spawn quota, wave clear, level-up choice, boss waves, banners.
import { G } from '../core/state.js';
import { clock } from '../core/clock.js';
import { $ } from '../core/utils.js';
import { UPGRADES } from '../data/upgrades.js';
import { playSFX } from '../audio/audio.js';
import { updateHUD, buildAmmo } from '../ui/hud.js';
import { spawnEnemy } from './enemies.js';
import { resetFrameTiming } from './loop.js';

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
    clock.after(1, () => { if (G.running && !G.over) showLvlUp(bon); });
  }
}

function showLvlUp(bon) {
  G.lvlUp = true;
  const lw = $('lu-wv'); if (lw) lw.textContent = 'WAVE ' + G.wave + ' CLEARED';
  const lb = $('lu-bon'); if (lb) lb.innerHTML = `Wave bonus: <b>+${bon} pts</b>` + (G._flawless ? ` + <b style="color:#00ff88">+200 FLAWLESS!</b>` : '');
  const pool = [...UPGRADES].sort(() => Math.random() - .5).slice(0, 3);
  const ch = $('lu-choices'); if (!ch) return; ch.innerHTML = '';
  pool.forEach(u => {
    const d = document.createElement('div'); d.className = 'lu-c';
    d.innerHTML = `<div class="lci">${u.ico}</div><div class="lcn">${u.name}</div><div class="lcd">${u.desc}</div>`;
    d.onclick = () => applyUpgrade(u); ch.appendChild(d);
  });
  $('lvlup').classList.remove('off');
}

export function applyUpgrade(u) {
  u.apply(G); $('lvlup').classList.add('off'); G.lvlUp = false;
  G.wave++; const boss = G.wave % 5 === 0;
  G.eLeft = boss ? 0 : 6 + G.wave * 3; G.lastSpawn = 0; G.wTrans = false; G._flawless = true;
  showWave(G.wave, boss);
  if (boss) {
    G.bossSpawning = true;
    $('boss-warn').classList.remove('off');
    clock.after(2.5, () => $('boss-warn').classList.add('off'));
    clock.after(2.9, () => { G.bossSpawning = false; if (G.running && !G.over) spawnEnemy(true); });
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
