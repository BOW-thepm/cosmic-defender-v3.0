// Full-screen menus: navigation, splash, leaderboard, medals.
import { LS } from '../core/storage.js';
import { $, fmtN } from '../core/utils.js';
import { ACHS } from '../data/achievements.js';
import { buildShipSelect, stopShipSelect } from './shipSelect.js';

export function goTo(id) {
  if (id !== 'ship-select') stopShipSelect();
  document.querySelectorAll('.screen').forEach(s => s.classList.add('off'));
  const el = $(id);
  if (!el) return;
  el.classList.remove('off');
  if (id === 'splash') refreshSplash();
  if (id === 'ship-select') buildShipSelect();
  if (id === 'leaderboard') loadLB();
  if (id === 'achievements') renderAchs();
}

export function refreshSplash() {
  const hi = $('sp-hi');
  if (hi) hi.textContent = fmtN(LS.get('hiScore', 0));
  const db = $('daily-btn');
  if (!db) return;
  const today = new Date().toDateString();
  db.textContent = LS.get('dailyDate', '') === today
    ? '★ DAILY CHALLENGE — COMPLETED TODAY'
    : '★ DAILY CHALLENGE — CLAIM TODAY’S RECORD';
}

export function loadLB() {
  const scores = LS.get('scores', []);
  const rows = $('lb-rows'); if (!rows) return;
  rows.innerHTML = '';
  if (!scores.length) { rows.innerHTML = '<div style="color:#2a3f50;padding:1.5rem;text-align:center;font-size:.78rem;letter-spacing:.1em">NO RECORDS YET — MAKE HISTORY</div>'; return; }
  scores.slice(0, 15).forEach((s, i) => {
    const cls = i === 0 ? 'gold' : i === 1 ? 'silver' : i === 2 ? 'bronze' : '';
    const d = document.createElement('div'); d.className = 'lb-row';
    d.innerHTML = `<div class="lb-rank ${cls}">${i === 0 ? '👑' : i + 1}</div>
      <div class="lb-name"></div>
      <div class="lb-score">${fmtN(s.score)}</div>
      <div class="lb-wave">W${s.wave}</div>`;
    d.querySelector('.lb-name').textContent = s.ship || 'PILOT';
    rows.appendChild(d);
  });
}

export function clearScores() { LS.set('scores', []); LS.set('hiScore', 0); }

export function renderAchs() {
  const earned = LS.get('achs', []);
  const grid = $('ach-grid'); if (!grid) return;
  grid.innerHTML = '';
  const sub = $('ach-sub'); if (sub) sub.textContent = `${earned.length} / ${ACHS.length} earned`;
  ACHS.forEach(a => {
    const ok = earned.includes(a.id);
    const d = document.createElement('div'); d.className = 'ach-card' + (ok ? ' earned' : '');
    d.innerHTML = `<div class="ach-ico">${ok ? a.ico : '🔒'}</div><div class="ach-name">${a.name}</div><div class="ach-desc">${a.desc}</div>`;
    grid.appendChild(d);
  });
}
