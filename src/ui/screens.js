// Full-screen menus: navigation, splash, leaderboard, medals.
import { LIVERY } from '../render/theme.js';
import { LS } from '../core/storage.js';
import { $, fmtN } from '../core/utils.js';
import { ACHS } from '../data/achievements.js';
import { buildShipSelect, stopShipSelect, isLocked } from './shipSelect.js';
import { G, ui } from '../core/state.js';
import { SHIPS } from '../data/ships.js';
import { pilotSummary, msToLocalMidnight } from '../data/progress.js';
import { startShowcase, stopShowcase } from './menuShowcase.js';

export function goTo(id) {
  if (id !== 'ship-select') stopShipSelect();
  if (id !== 'splash') stopShowcase();
  document.querySelectorAll('.screen').forEach(s => s.classList.add('off'));
  const el = $(id);
  if (!el) return;
  el.classList.remove('off');
  document.body.classList.toggle('on-splash', id === 'splash');
  if (id === 'splash') refreshSplash();
  if (id === 'ship-select') buildShipSelect();
  if (id === 'leaderboard') loadLB();
  if (id === 'achievements') renderAchs();
}

/** The ship the main menu launches: the last one picked in the Hangar, or the Viper if it is locked. */
export function menuShipIndex() {
  const i = SHIPS.findIndex(s => s.id === LS.get('lastShip', 'viper'));
  return i > 0 && !isLocked(SHIPS[i]) ? i : 0;
}

const set = (id, v) => { const e = $(id); if (e) e.textContent = v; };
const hms = ms => { const m = Math.floor(ms / 60000); return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`; };

function refreshDaily() {
  const today = new Date().toDateString();
  const done = LS.get('dailyDate', '') === today;
  const card = document.querySelector('.cc-daily');
  if (card) card.classList.toggle('done', done);
  set('cc-dstat', done ? 'COMPLETED' : 'AVAILABLE');
  const last = LS.get('dailyLast', null);
  const res = done && last && last.date === today ? `Today: ${fmtN(last.score)} · wave ${last.wave} · ` : '';
  set('cc-dres', `${res}Resets in ${hms(msToLocalMidnight())}`);
  const db = $('daily-btn');
  if (db) {
    db.textContent = done ? '✓ COMPLETED' : 'START DAILY';
    db.setAttribute('aria-label', done ? 'Daily challenge completed today' : 'Start daily challenge');
  }
}

export function refreshSplash() {
  // Restore the Hangar choice (a daily run flies the Viper and resets the selection).
  ui.si = G.sel = menuShipIndex();
  const ship = SHIPS[ui.si];
  const p = pilotSummary({
    totalKills: LS.get('totalKills', 0), bestWave: LS.get('bestWave', 0), hiScore: LS.get('hiScore', 0),
    achs: LS.get('achs', []),
  });
  set('sp-hi', fmtN(p.hiScore));
  set('cc-bw', p.bestWave);
  set('cc-kl', fmtN(p.kills));
  set('cc-md', `${p.medals}/${p.medalsTotal}`);
  set('cc-nav-med', `${p.medals} / ${p.medalsTotal} earned`);
  set('cc-rn', p.rank.name);
  set('cc-rx', p.rank.next ? `${fmtN(p.rank.toNext)} kills to ${p.rank.next.name}` : 'Highest rank reached');
  const rb = $('cc-rbar'); if (rb) rb.style.width = (p.rank.pct * 100).toFixed(1) + '%';
  const ins = $('cc-ins');
  if (ins) { ins.innerHTML = '<i></i>'.repeat(Math.min(4, p.rank.idx + 1)); ins.classList.toggle('star', p.rank.idx >= 4); }
  set('cc-ships', `SHIPS ${p.ships}/${p.shipsTotal}`);
  const n = p.nextUnlock;
  set('cc-next', n ? `NEXT: ${n.name} · ${n.byKills ? `${fmtN(n.have)}/${fmtN(n.need)} KILLS` : `WAVE ${n.have}/${n.need}`}` : 'ALL SHIPS UNLOCKED');
  const nb = $('cc-nbar'); if (nb) nb.style.width = ((n ? n.pct : 1) * 100).toFixed(1) + '%';
  set('cc-launch-ship', ship.name);
  set('cc-sn', ship.name);
  set('cc-sc', `${ship.sub} · ${ship.tier}`);
  const show = document.querySelector('.cc-show');
  if (show) show.style.setProperty('--ship', (LIVERY[ship.id] || LIVERY.viper).accent);
  refreshDaily();
  startShowcase(ui.si, refreshDaily);
}

export function loadLB() {
  const scores = LS.get('scores', []);
  const rows = $('lb-rows'); if (!rows) return;
  rows.innerHTML = '';
  if (!scores.length) { rows.innerHTML = '<div style="color:#7f97a8;padding:1.5rem;text-align:center;font-size:.78rem;letter-spacing:.1em">NO RECORDS YET — MAKE HISTORY</div>'; return; }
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
