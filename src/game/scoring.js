// Combo decay and medal checks.
import { G } from '../core/state.js';
import { LS } from '../core/storage.js';
import { ACHS } from '../data/achievements.js';
import { $ } from '../core/utils.js';
import { popAch } from '../ui/overlays.js';
import { setText, setClass } from '../ui/dom.js';

export function updateCombo(dt) {
  if (G.combo > 0) { G.comboTimer -= dt; if (G.comboTimer <= 0) { G.combo = 0; G.comboTimer = 0; } }
}

/** Combo banner (presentation; once per rendered frame). */
export function renderCombo() {
  const el = $('combo-d'); if (!el) return;
  if (G.combo >= 2) { setText(el, '×' + G.combo + ' COMBO' + (G.combo === 8 ? ' MAX!' : '')); setClass(el, 'combo-d' + (G.combo >= 6 ? ' hot' : '')); }
  else setText(el, '');
}

export function checkAchs() {
  const earned = LS.get('achs', []); let changed = false;
  ACHS.forEach(a => {
    if (!earned.includes(a.id) && a.chk(G)) { earned.push(a.id); changed = true; G.runAchs.push(a); popAch(a); }
  });
  if (changed) LS.set('achs', earned);
}
