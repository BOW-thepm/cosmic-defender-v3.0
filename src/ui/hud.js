// In-game HUD: bars, score, wave, counters, ammo, radar and power-up timers.
import { G } from '../core/state.js';
import { $, fmtN } from '../core/utils.js';

export function updateHUD() {
  const hpP = G.hp / G.maxHp;
  const hpb = $('hpb'); if (hpb) { hpb.style.width = (hpP * 100) + '%'; hpb.style.background = hpP < .25 ? 'linear-gradient(90deg,#ff4444,#ff8800)' : 'linear-gradient(90deg,#00ff88,#00e5ff)'; }
  const sb = $('shb'); if (sb) sb.style.width = (G.shield / G.maxShield * 100) + '%';
  const eb = $('enb'); if (eb) eb.style.width = (G.energy / G.maxEnergy * 100) + '%';
  const sc = $('sc-d'); if (sc) sc.textContent = fmtN(G.score);
  const wv = $('wv-d'); if (wv) wv.textContent = 'WAVE ' + G.wave;
  const en = $('en-d'); if (en) en.textContent = G.enemies.length;
  const kl = $('kl-d'); if (kl) kl.textContent = G.kills;
  minimap(); puTimers();
}

export function buildAmmo() {
  const d = $('ammo-d'); if (!d) return; d.innerHTML = '';
  for (let i = 0; i < G.maxAmmo; i++) { const dot = document.createElement('div'); dot.className = 'ad' + (i >= G.ammo ? (G.reloading ? ' e rel' : ' e') : ''); d.appendChild(dot); }
}

function minimap() {
  const mm = $('mmap'); if (!mm) return; mm.innerHTML = '';
  if (G.ship) { const d = document.createElement('div'); d.className = 'mp'; d.style.cssText = `background:#00f5ff;width:6px;height:6px;left:${50 + G.ship.position.x / 13 * 44}%;top:${50 - G.ship.position.y / 10 * 36}%`; mm.appendChild(d); }
  G.enemies.forEach(e => { const d = document.createElement('div'); d.className = 'mp'; d.style.cssText = `background:${e.col};${e.boss ? 'width:8px;height:8px;' : ''}left:${50 + e.mesh.position.x / 27 * 44}%;top:${50 + e.mesh.position.z / 56 * 44}%`; mm.appendChild(d); });
  G.powerups.forEach(p => { const d = document.createElement('div'); d.className = 'mp'; d.style.cssText = `background:${p.col};opacity:.7;left:${50 + p.mesh.position.x / 27 * 44}%;top:${50 + p.mesh.position.z / 56 * 44}%`; mm.appendChild(d); });
}

export function puTimers() {
  const el = $('pu-timers'); if (!el) return; el.innerHTML = '';
  if (G.rf) { const d = document.createElement('div'); d.className = 'put'; d.style.borderColor = '#ffaa00'; d.style.color = '#ffaa00'; d.textContent = '⚡ RF ' + Math.ceil(G.rfT) + 's'; el.appendChild(d); }
  if (G.ds) { const d = document.createElement('div'); d.className = 'put'; d.style.borderColor = '#ffd700'; d.style.color = '#ffd700'; d.textContent = '✨ ×2 ' + Math.ceil(G.dsT) + 's'; el.appendChild(d); }
}

export function resetHUD() {
  $('rf-ind').style.display = 'none'; $('pu-timers').innerHTML = ''; $('kfeed').innerHTML = '';
}
