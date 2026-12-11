// In-game HUD: bars, score, wave, counters, ammo, radar and power-up timers.
//
// Element references are looked up once and every write goes through the
// write-if-changed helpers; radar dots and power-up timers reuse a fixed set of
// elements instead of being rebuilt every frame as in the original build.
import { tone, PU_TONE } from '../render/theme.js';
import { G } from '../core/state.js';
import { $, fmtN } from '../core/utils.js';
import { setText, setStyle, setClass, setVar, toggleClass, pct } from './dom.js';
import { SPECIAL_MAX, BOLT_ENERGY } from '../game/abilities.js';

const HP_OK = 'linear-gradient(90deg,#4fd6a6,#6fd8e8)', HP_LOW = 'linear-gradient(90deg,#ff5a4f,#f08f3c)';
let el = null;

function refs() {
  if (el) return el;
  el = {
    hpb: $('hpb'), shb: $('shb'), enb: $('enb'), sc: $('sc-d'), wv: $('wv-d'), en: $('en-d'), kl: $('kl-d'),
    mm: $('mmap'), pu: $('pu-timers'), ammo: $('ammo-d'), rf: $('rf-ind'), rfFill: $('rf-fill'),
    shipDot: null, dots: [], ammoDots: [], rfTimer: null, dsTimer: null,
    abSpc: $('ab-spc'), abSpcF: $('ab-spc-f'), abSec: $('ab-sec'), tcSpc: $('tc-spc'), tcSec: $('tc-sec'),
  };
  return el;
}

export function updateHUD() {
  const r = refs(), hpP = G.hp / G.maxHp;
  setStyle(r.hpb, 'width', pct(hpP));
  setStyle(r.hpb, 'background', hpP < .25 ? HP_LOW : HP_OK);
  setStyle(r.shb, 'width', pct(G.shield / G.maxShield));
  setStyle(r.enb, 'width', pct(G.energy / G.maxEnergy));
  setText(r.sc, fmtN(G.score));
  setText(r.wv, 'WAVE ' + G.wave);
  setText(r.en, G.enemies.length);
  setText(r.kl, G.kills);
  minimap(); puTimers(); abilities(r);
}

// ── Special / secondary readiness (HUD row and touch buttons) ──
function abilities(r) {
  const sp = Math.min(1, (G.special || 0) / SPECIAL_MAX), spReady = sp >= 1;
  const en = Math.min(1, G.energy / BOLT_ENERGY), boltReady = G.energy >= BOLT_ENERGY;
  setStyle(r.abSpcF, 'width', pct(sp));
  toggleClass(r.abSpc, 'ready', spReady); toggleClass(r.abSec, 'ready', boltReady);
  setVar(r.tcSpc, '--p', pct(sp)); toggleClass(r.tcSpc, 'ready', spReady);
  setVar(r.tcSec, '--p', pct(en)); toggleClass(r.tcSec, 'ready', boltReady);
}

// ── Ammo ──
export function buildAmmo() {
  const r = refs(); if (!r.ammo) return;
  while (r.ammoDots.length < G.maxAmmo) { const d = document.createElement('div'); r.ammo.appendChild(d); r.ammoDots.push(d); }
  while (r.ammoDots.length > G.maxAmmo) r.ammoDots.pop().remove();
  for (let i = 0; i < r.ammoDots.length; i++) setClass(r.ammoDots[i], 'ad' + (i >= G.ammo ? (G.reloading ? ' e rel' : ' e') : ''));
}

// ── Radar ──
function dot(r, i) {
  let d = r.dots[i];
  if (!d) { d = document.createElement('div'); d.className = 'mp'; r.mm.appendChild(d); r.dots.push(d); }
  return d;
}

function placeDot(d, bg, size, left, top, opacity) {
  setStyle(d, 'display', '');
  setStyle(d, 'background', bg);
  setStyle(d, 'width', size); setStyle(d, 'height', size);
  setStyle(d, 'left', left); setStyle(d, 'top', top);
  setStyle(d, 'opacity', opacity);
}

const radarPct = v => (Math.round(v * 10) / 10) + '%';

function minimap() {
  const r = refs(); if (!r.mm) return;
  if (!r.shipDot) { r.shipDot = document.createElement('div'); r.shipDot.className = 'mp'; r.mm.insertBefore(r.shipDot, r.mm.firstChild); }
  if (G.ship) placeDot(r.shipDot, '#9fe6ff', '6px', radarPct(50 + G.ship.pos.x / 13 * 44), radarPct(50 - G.ship.pos.y / 10 * 36), '');
  else setStyle(r.shipDot, 'display', 'none');
  let n = 0;
  for (const e of G.enemies) placeDot(dot(r, n++), tone(e.col), e.boss ? '8px' : '', radarPct(50 + e.pos.x / 27 * 44), radarPct(50 + e.pos.z / 56 * 44), '');
  for (const p of G.powerups) placeDot(dot(r, n++), PU_TONE[p.type] || tone(p.col), '', radarPct(50 + p.pos.x / 27 * 44), radarPct(50 + p.pos.z / 56 * 44), '.7');
  for (let i = n; i < r.dots.length; i++) setStyle(r.dots[i], 'display', 'none');
}

// ── Power-up timers ──
function timerEl(r, colour) {
  const d = document.createElement('div'); d.className = 'put';
  d.style.borderColor = colour; d.style.color = colour; d.style.display = 'none';
  r.pu.appendChild(d); return d;
}

export function puTimers() {
  const r = refs(); if (!r.pu) return;
  if (!r.rfTimer) { r.rfTimer = timerEl(r, PU_TONE.RAPID); r.dsTimer = timerEl(r, PU_TONE.SCORE); }
  setStyle(r.rfTimer, 'display', G.rf ? '' : 'none');
  if (G.rf) setText(r.rfTimer, '⚡ RF ' + Math.ceil(G.rfT) + 's');
  setStyle(r.dsTimer, 'display', G.ds ? '' : 'none');
  if (G.ds) setText(r.dsTimer, '✨ ×2 ' + Math.ceil(G.dsT) + 's');
}

// ── Rapid-fire indicator ──
export function rapidFireIndicator() {
  const r = refs();
  setStyle(r.rf, 'display', G.rf ? 'block' : 'none');
  if (G.rf) setStyle(r.rfFill, 'width', pct(Math.max(0, G.rfT / G.rfMax)));
}

export function resetHUD() {
  const r = refs();
  setStyle(r.rf, 'display', 'none');
  if (r.rfTimer) { setStyle(r.rfTimer, 'display', 'none'); setStyle(r.dsTimer, 'display', 'none'); }
  $('kfeed').innerHTML = '';
}

/** Hide the rapid-fire bar when leaving a run (shares the diff cache with the frame updates). */
export function hideRapidFire() { setStyle(refs().rf, 'display', 'none'); }
