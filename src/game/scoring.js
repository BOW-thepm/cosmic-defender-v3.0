// Combo decay and medal checks.
import { G } from '../core/state.js';
import { LS } from '../core/storage.js';
import { ACHS } from '../data/achievements.js';
import { $ } from '../core/utils.js';
import { popAch } from '../ui/overlays.js';

export function updateCombo(dt) {
  if (G.combo > 0) { G.comboTimer -= dt; if (G.comboTimer <= 0) { G.combo = 0; G.comboTimer = 0; } }
  const el = $('combo-d'); if (!el) return;
  if (G.combo >= 2) { el.textContent = '×' + G.combo + ' COMBO' + (G.combo === 8 ? ' MAX!' : ''); el.className = 'combo-d' + (G.combo >= 6 ? ' hot' : ''); }
  else el.textContent = '';
}

export function checkAchs() {
  const earned = LS.get('achs', []); let changed = false;
  ACHS.forEach(a => {
    if (!earned.includes(a.id) && a.chk(G)) { earned.push(a.id); changed = true; G.runAchs.push(a); popAch(a); }
  });
  if (changed) LS.set('achs', earned);
}
