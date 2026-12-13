// Phase 2.3b: the cockpit's onboard displays.
//
// One canvas atlas holds the three display pages (one row each). Pages are small paint functions
// over the existing state, read only: nothing here writes to the simulation. A page is repainted
// only when its inputs changed (a signature of rounded values), and never more often than the tier's
// rate (12 / 8 / 6 Hz); the texture is uploaded only on frames where something was painted.
// The pages a ship carries are chosen (specs.js) so that hull, shield, energy, speed, throttle,
// ammunition, EMP and the heavy bolt are always somewhere on its panel; the same values stay in the
// DOM as a visually hidden mirror for screen readers (cockpit.js).
import * as THREE from 'three';
import { G } from '../../core/state.js';
import { RULES, BOLT, ARENA } from '../../data/sortie.js';
import { tone } from '../../render/theme.js';
import { wrapAngle } from '../../sim/sortie/frame.js';
import { bearingTo } from '../../sim/sortie/mission.js';
import { opStatus } from '../missionHud.js';
import { currentArea, radarRange, drawArea, edgeDistance, zoneStatus } from '../areaMap.js';

const TAU = Math.PI * 2;
const RATE = { high: 12, medium: 8, low: 6 };
const ATLAS = { high: [1024, 512], medium: [1024, 512], low: [512, 256] };
export const BG = '#060b12';
const INK = '#e6f1f7', LABEL = '#8fb0c4', AMBER = '#f0a94a', RED = '#ff6b5e', GREEN = '#4fd6a6', BLUE = '#5fc8ff', TRACK = 'rgba(159,230,255,.14)';
const FONT = "'Saira Condensed','Arial Narrow',sans-serif";

/** Which values each page shows (for the coverage check in tests/e2e/cockpit.mjs C5). */
export const PAGE_SHOWS = Object.freeze({
  radarVitals: ['hull', 'shield', 'energy'], radar: [], radarDim: [], target: [],
  weapons: ['ammo', 'emp', 'bolt', 'speed', 'throttle'], battery: ['ammo', 'emp', 'bolt', 'speed', 'throttle'],
  armour: ['hull', 'shield', 'energy'], status: ['hull', 'shield', 'energy', 'speed', 'throttle', 'ammo', 'emp', 'bolt'],
  mission: [], fleet: [], quiet: ['hull', 'shield', 'energy', 'speed', 'throttle', 'ammo', 'emp', 'bolt'], off: [],
  energy: ['hull', 'shield', 'energy'], nav: [], contacts: ['hull', 'shield', 'energy'], threat: [], reactor: ['energy', 'emp'],
});
/** Pages whose content moves with the contacts: they repaint at the tier rate while anything is in range. */
const LIVE = new Set(['radarVitals', 'radar', 'radarDim', 'target', 'mission', 'nav', 'contacts', 'threat']);

/** The text colours a ship's panel uses (tests: contrast ≥ 4.5:1 against BG). */
export const textColours = accent => [INK, LABEL, AMBER, RED, GREEN, BLUE, accent];

// ── State snapshot (read only) ──
const snap = { hull: 0, maxHull: 1, shield: 0, maxShield: 1, energy: 0, maxEnergy: 1, speed: 0, thrust: 0, ammo: 0, maxAmmo: 0, reloading: false,
  emp: 0, bolt: false, wave: 0, hostile: 0, heading: 0, x: 0, z: 0, clear: false };
function read(pose) {
  const S = G.sortie;
  snap.hull = G.hp; snap.maxHull = G.maxHp || 1; snap.shield = G.shield; snap.maxShield = G.maxShield || 1;
  snap.energy = G.energy; snap.maxEnergy = G.maxEnergy || 1;
  snap.speed = Math.hypot(S.flight.vx, S.flight.vz); snap.thrust = S.thrust;
  snap.ammo = G.ammo; snap.maxAmmo = G.maxAmmo; snap.reloading = !!G.reloading;
  snap.emp = Math.max(0, Math.min(1, (G.special || 0) / RULES.EMP.MAX)); snap.bolt = G.energy >= RULES.HEAVY.ENERGY;
  snap.wave = G.wave; snap.hostile = G.eLeft + G.enemies.length; snap.clear = S.waveT > 0;
  snap.heading = pose.h; snap.x = pose.x; snap.z = pose.z;
  return snap;
}
const degOf = h => Math.round(((h * 180 / Math.PI) % 360 + 360) % 360);
const pad3 = n => String(n).padStart(3, '0');

// ── Drawing helpers (logical units: the page is Lw × 120) ──
const LH = 120;
function frame(c, Lw, accent, title, dim = false) {
  c.fillStyle = BG; c.fillRect(0, 0, Lw, LH);
  c.strokeStyle = accent; c.globalAlpha = dim ? .25 : .45; c.lineWidth = 1.5; c.strokeRect(1.5, 1.5, Lw - 3, LH - 3); c.globalAlpha = 1;
  if (title) { c.fillStyle = accent; c.font = `700 13px ${FONT}`; c.textAlign = 'left'; c.textBaseline = 'alphabetic'; c.fillText(title, 8, 16); }
}
function bar(c, x, y, w, label, v, max, col) {
  const f = Math.max(0, Math.min(1, v / max)), low = f < .3;
  c.textAlign = 'left'; c.fillStyle = LABEL; c.font = `600 12px ${FONT}`; c.fillText(label, x, y + 9);
  const bx = x + 44, bw = w - 44 - 30;
  c.fillStyle = TRACK; c.fillRect(bx, y, bw, 10);
  c.fillStyle = low ? RED : col; c.fillRect(bx, y, bw * f, 10);
  c.textAlign = 'right'; c.fillStyle = low ? RED : INK; c.font = `700 13px ${FONT}`; c.fillText(String(Math.ceil(v)), x + w, y + 10);
}
function radarDisc(c, cx, cy, R, s, { dim = false, accent = '#9fe6ff' } = {}) {
  const A = currentArea(), k = R / radarRange(A), cs = Math.cos(s.heading), sn = Math.sin(s.heading);
  c.strokeStyle = dim ? 'rgba(169,156,240,.28)' : 'rgba(159,230,255,.26)'; c.lineWidth = 1;
  for (const r of [R / 3, 2 * R / 3, R]) { c.beginPath(); c.arc(cx, cy, r, 0, TAU); c.stroke(); }
  c.beginPath(); c.moveTo(cx, cy); c.lineTo(cx - Math.sin(.7) * R, cy - Math.cos(.7) * R); c.moveTo(cx, cy); c.lineTo(cx + Math.sin(.7) * R, cy - Math.cos(.7) * R); c.stroke();
  c.save(); c.beginPath(); c.arc(cx, cy, R, 0, TAU); c.clip();
  const toR = (x, z) => { const dx = x - s.x, dz = z - s.z; return [cx + (dx * cs + dz * sn) * k, cy + (-dx * sn + dz * cs) * k]; };
  drawArea(c, A, toR, k, { dim });
  for (const e of G.enemies) {
    const dx = e.pos.x - s.x, dz = e.pos.z - s.z;
    let x = (dx * cs + dz * sn) * k, y = (-dx * sn + dz * cs) * k; const d = Math.hypot(x, y);
    if (d > R - 3) { x *= (R - 3) / d; y *= (R - 3) / d; }
    c.fillStyle = dim ? 'rgba(169,156,240,.75)' : tone(e.col); c.beginPath(); c.arc(cx + x, cy + y, 2.6, 0, TAU); c.fill();
  }
  c.restore();
  c.fillStyle = accent; c.beginPath(); c.moveTo(cx, cy - 5); c.lineTo(cx + 3.5, cy + 3.5); c.lineTo(cx - 3.5, cy + 3.5); c.closePath(); c.fill();
}
function nearestAhead(s) {
  let tgt = null, best = Infinity;
  for (const e of G.enemies) {
    const dx = e.pos.x - s.x, dz = e.pos.z - s.z, d = Math.hypot(dx, dz);
    const off = Math.abs(wrapAngle(Math.atan2(dx, -dz) - s.heading));
    if (d < BOLT.RANGE + 10 && off < .7 && d + off * 30 < best) { best = d + off * 30; tgt = e; }
  }
  return tgt;
}
function pips(c, x, y, w, h, s, accent) {
  const n = Math.max(1, s.maxAmmo), pw = w / n;
  for (let i = 0; i < n; i++) { c.fillStyle = !s.reloading && i < s.ammo ? accent : TRACK; c.fillRect(x + i * pw, y, pw - 2, h); }
}
function speedBlock(c, x, y, s, accent) {
  c.textAlign = 'left'; c.fillStyle = INK; c.font = `700 22px ${FONT}`; c.fillText(s.speed.toFixed(1), x, y);
  c.fillStyle = LABEL; c.font = `600 11px ${FONT}`; c.fillText('U/S  THR ' + Math.round(s.thrust * 100) + '%', x, y + 13);
  const tx = x + 92; c.fillStyle = TRACK; c.fillRect(tx, y - 24, 6, 30);
  const f = Math.max(-1, Math.min(1, s.thrust)); c.fillStyle = f < 0 ? RED : accent;
  if (f >= 0) c.fillRect(tx, y + 6 - 30 * f, 6, 30 * f); else c.fillRect(tx, y + 6 - 30 * .45, 6, 30 * .45 * -f);
}
function abilities(c, x, y, w, s) {
  c.textAlign = 'left'; c.font = `600 12px ${FONT}`;
  c.fillStyle = s.emp >= 1 ? AMBER : LABEL; c.fillText('EMP ' + (s.emp >= 1 ? 'READY' : Math.round(s.emp * 100) + '%'), x, y);
  c.fillStyle = TRACK; c.fillRect(x, y + 4, w * .45, 5); c.fillStyle = AMBER; c.fillRect(x, y + 4, w * .45 * s.emp, 5);
  c.fillStyle = s.bolt ? AMBER : LABEL; c.fillText('BOLT ' + (s.bolt ? 'READY' : 'CHARGING'), x + w * .55, y);
}

// ── Pages ──
const PAGES = {
  radarVitals(c, Lw, s, a) {
    frame(c, Lw, a, 'SENSORS · VITALS');
    radarDisc(c, 52, 66, 44, s, { accent: a });
    const x = 108, w = Lw - x - 8;
    bar(c, x, 32, w, 'HULL', s.hull, s.maxHull, GREEN); bar(c, x, 56, w, 'SHLD', s.shield, s.maxShield, BLUE); bar(c, x, 80, w, 'ENRG', s.energy, s.maxEnergy, AMBER);
  },
  radar(c, Lw, s, a) {
    frame(c, Lw, a, 'SENSORS · 60u');
    radarDisc(c, Lw / 2, 66, 48, s, { accent: a });
    c.textAlign = 'right'; c.fillStyle = INK; c.font = `700 13px ${FONT}`; c.fillText(G.enemies.length + ' CONTACTS', Lw - 8, 112);
  },
  radarDim(c, Lw, s, a) {
    frame(c, Lw, a, 'PASSIVE ARRAY', true);
    radarDisc(c, Lw / 2, 66, 46, s, { dim: true, accent: a });
  },
  target(c, Lw, s, a) {
    frame(c, Lw, a, 'TARGET');
    const t = nearestAhead(s);
    c.textAlign = 'left';
    if (t) {
      const d = Math.hypot(t.pos.x - s.x, t.pos.z - s.z), rel = wrapAngle(bearingTo(s.x, s.z, t.pos.x, t.pos.z) - s.heading);
      c.fillStyle = INK; c.font = `700 40px ${FONT}`; c.fillText(Math.round(d) + 'u', 8, 64);
      c.fillStyle = LABEL; c.font = `600 12px ${FONT}`; c.fillText('BRG ' + (rel >= 0 ? 'R' : 'L') + Math.abs(Math.round(rel * 180 / Math.PI)) + '°', 8, 84);
      c.fillStyle = d < BOLT.RANGE ? AMBER : LABEL; c.font = `700 13px ${FONT}`; c.fillText(d < BOLT.RANGE ? 'IN RANGE' : 'TRACKING', 8, 104);
      const bx = Lw - 64, by = 62; c.strokeStyle = tone(t.col); c.lineWidth = 2; c.strokeRect(bx - 22, by - 22, 44, 44);
      c.beginPath(); c.arc(bx + Math.sin(rel) * 18, by - Math.cos(rel) * 18, 3, 0, TAU); c.stroke();
    } else { c.fillStyle = LABEL; c.font = `700 18px ${FONT}`; c.fillText('NO TARGET', 8, 64); }
    c.textAlign = 'right'; c.fillStyle = LABEL; c.font = `600 12px ${FONT}`; c.fillText('HDG ' + pad3(degOf(s.heading)), Lw - 8, 16);
  },
  weapons(c, Lw, s, a) {
    frame(c, Lw, a, s.reloading ? 'WEAPONS · RELOADING' : 'WEAPONS');
    pips(c, 8, 26, Lw * .58, 12, s, a);
    c.textAlign = 'left'; c.fillStyle = s.reloading ? AMBER : INK; c.font = `700 13px ${FONT}`; c.fillText(s.reloading ? 'RELOAD' : s.ammo + '/' + s.maxAmmo, 8 + Lw * .58 + 6, 37);
    abilities(c, 8, 62, Lw * .58, s);
    speedBlock(c, Lw - 108, 100, s, a);
  },
  battery(c, Lw, s, a) {
    frame(c, Lw, a, s.reloading ? 'QUAD BATTERY · RELOADING' : 'QUAD BATTERY');
    const gw = (Lw * .6 - 8) / 4, per = Math.ceil(Math.max(1, s.maxAmmo) / 4);
    for (let g = 0; g < 4; g++) {
      const x = 8 + g * gw; c.strokeStyle = a; c.lineWidth = 1.5; c.strokeRect(x, 24, gw - 6, 34);
      for (let i = 0; i < per; i++) { const idx = g * per + i; if (idx >= s.maxAmmo) break; c.fillStyle = !s.reloading && idx < s.ammo ? a : TRACK; c.fillRect(x + 4, 28 + i * (26 / per), gw - 14, 26 / per - 2); }
    }
    c.textAlign = 'left'; c.fillStyle = INK; c.font = `700 12px ${FONT}`; c.fillText('AMMO ' + (s.reloading ? '—' : s.ammo + '/' + s.maxAmmo), 8, 74);
    abilities(c, 8, 94, Lw * .6, s);
    speedBlock(c, Lw - 108, 100, s, a);
  },
  armour(c, Lw, s, a) {
    frame(c, Lw, a, 'ARMOUR · SHIELD');
    const cx = 58, cy = 66, k = 16, hf = s.hull / s.maxHull;
    c.beginPath(); c.moveTo(cx - k * 2.2, cy - k * .9); c.lineTo(cx + k * 2.2, cy - k * .9); c.lineTo(cx + k * 2.2, cy - k * .3); c.lineTo(cx + k * .8, cy - k * .1); c.lineTo(cx + k * .9, cy + k * 1.6); c.lineTo(cx - k * .9, cy + k * 1.6); c.lineTo(cx - k * .8, cy - k * .1); c.lineTo(cx - k * 2.2, cy - k * .3); c.closePath();
    c.fillStyle = hf < .3 ? 'rgba(255,107,94,.55)' : `rgba(79,214,166,${.2 + .5 * hf})`; c.fill(); c.strokeStyle = INK; c.lineWidth = 1.2; c.stroke();
    c.strokeStyle = `rgba(95,200,255,${.15 + .8 * s.shield / s.maxShield})`; c.lineWidth = 3; c.beginPath(); c.ellipse(cx, cy + 4, k * 2.9, k * 2.3, 0, 0, TAU); c.stroke();
    const x = 118, w = Lw - x - 8;
    bar(c, x, 32, w, 'HULL', s.hull, s.maxHull, GREEN); bar(c, x, 56, w, 'SHLD', s.shield, s.maxShield, BLUE); bar(c, x, 80, w, 'ENRG', s.energy, s.maxEnergy, AMBER);
  },
  status(c, Lw, s, a) {
    frame(c, Lw, a, 'VESSEL STATUS');
    const w = Lw * .56 - 8;
    bar(c, 8, 26, w, 'HULL', s.hull, s.maxHull, GREEN); bar(c, 8, 46, w, 'SHLD', s.shield, s.maxShield, BLUE);
    bar(c, 8, 66, w, 'ENRG', s.energy, s.maxEnergy, AMBER); bar(c, 8, 86, w, 'EMP', s.emp * 100, 100, AMBER);
    const x = Lw * .56 + 8;
    c.textAlign = 'left'; c.fillStyle = INK; c.font = `700 20px ${FONT}`; c.fillText(s.speed.toFixed(1) + ' U/S', x, 44);
    c.fillStyle = LABEL; c.font = `600 12px ${FONT}`; c.fillText('THROTTLE ' + Math.round(s.thrust * 100) + '%', x, 60);
    c.fillStyle = s.reloading ? AMBER : INK; c.fillText('AMMO ' + (s.reloading ? 'RELOAD' : s.ammo + '/' + s.maxAmmo), x, 80);
    c.fillStyle = s.bolt ? AMBER : LABEL; c.fillText('BOLT ' + (s.bolt ? 'READY' : 'CHARGING'), x, 98);
  },
  mission(c, Lw, s, a) {
    if (currentArea().refinery) return zoneMap(c, Lw, s, a);
    frame(c, Lw, a, 'MISSION · SECTOR');
    const cx = 64, cy = 66, R = 46, k = R / ARENA.HARD_RADIUS;
    c.strokeStyle = 'rgba(255,122,66,.6)'; c.lineWidth = 1.5; c.beginPath(); c.arc(cx, cy, R, 0, TAU); c.stroke();
    c.strokeStyle = 'rgba(159,230,255,.2)'; c.beginPath(); c.moveTo(cx - R, cy); c.lineTo(cx + R, cy); c.moveTo(cx, cy - R); c.lineTo(cx, cy + R); c.stroke();
    for (const e of G.enemies) { c.fillStyle = tone(e.col); c.fillRect(cx + e.pos.x * k - 2, cy + e.pos.z * k - 2, 4, 4); }
    c.save(); c.translate(cx + s.x * k, cy + s.z * k); c.rotate(s.heading); c.fillStyle = a; c.beginPath(); c.moveTo(0, -6); c.lineTo(4, 4); c.lineTo(-4, 4); c.closePath(); c.fill(); c.restore();
    const x = 126; c.textAlign = 'left';
    c.fillStyle = LABEL; c.font = `600 12px ${FONT}`; c.fillText('OBJECTIVE', x, 34);
    c.fillStyle = INK; c.font = `700 15px ${FONT}`; c.fillText(s.clear ? 'SECTOR CLEAR' : 'HOLD THE SECTOR', x, 50);
    c.fillStyle = LABEL; c.font = `600 12px ${FONT}`; c.fillText('WAVE', x, 72); c.fillText('HOSTILE', x + 56, 72); c.fillText('HEADING', x + 124, 72);
    c.fillStyle = INK; c.font = `700 18px ${FONT}`; c.fillText(String(s.wave), x, 92); c.fillText(s.clear ? '0' : String(s.hostile), x + 56, 92); c.fillText(pad3(degOf(s.heading)) + '°', x + 124, 92);
    const edge = Math.max(0, ARENA.HARD_RADIUS - Math.hypot(s.x, s.z));
    c.fillStyle = edge < 12 ? AMBER : LABEL; c.font = `600 12px ${FONT}`; c.fillText('BOUNDARY ' + Math.round(edge) + 'u', x, 110);
  },
  fleet(c, Lw, s, a) {
    frame(c, Lw, a, 'FLEET LINK', true);
    c.textAlign = 'left'; c.fillStyle = LABEL; c.font = `700 13px ${FONT}`; c.fillText('RESERVED', 8, 40);
    c.font = `600 11px ${FONT}`; c.fillText('NO WINGMEN ASSIGNED', 8, 56);
    c.strokeStyle = 'rgba(143,176,196,.35)'; c.setLineDash([4, 4]); c.lineWidth = 1.2;
    for (let i = 0; i < 3; i++) c.strokeRect(8 + i * ((Lw - 16) / 3), 70, (Lw - 16) / 3 - 8, 38);
    c.setLineDash([]);
  },
  quiet(c, Lw, s, a) {
    frame(c, Lw, a, 'SIGNATURE LOW', true);
    c.textAlign = 'left'; c.font = `700 13px ${FONT}`;
    const row = (y, items) => items.forEach(([l, v, warn], i) => { const x = 8 + i * (Lw - 16) / items.length; c.fillStyle = LABEL; c.font = `600 11px ${FONT}`; c.fillText(l, x, y); c.fillStyle = warn ? AMBER : a; c.font = `700 16px ${FONT}`; c.fillText(v, x, y + 17); });
    row(38, [['HULL', String(Math.ceil(s.hull)), s.hull / s.maxHull < .3], ['SHLD', String(Math.ceil(s.shield)), s.shield / s.maxShield < .3], ['ENRG', String(Math.ceil(s.energy)), false]]);
    row(78, [['SPD', s.speed.toFixed(1)], ['THR', Math.round(s.thrust * 100) + '%'], ['AMMO', s.reloading ? '—' : String(s.ammo), s.reloading], ['EMP', s.emp >= 1 ? 'RDY' : Math.round(s.emp * 100) + '%', s.emp >= 1], ['BOLT', s.bolt ? 'RDY' : '—', s.bolt]]);
  },
  off(c, Lw, s, a) {
    frame(c, Lw, a, '', true);
    c.textAlign = 'center'; c.fillStyle = LABEL; c.font = `600 12px ${FONT}`; c.fillText('— STANDBY —', Lw / 2, 66);
  },
  energy(c, Lw, s, a) {
    frame(c, Lw, a, 'ENERGY FLOW');
    const w = Lw - 16;
    bar(c, 8, 30, w, 'SHLD', s.shield, s.maxShield, BLUE); bar(c, 8, 56, w, 'ENRG', s.energy, s.maxEnergy, a); bar(c, 8, 82, w, 'HULL', s.hull, s.maxHull, GREEN);
  },
  nav(c, Lw, s, a) {
    if (currentArea().refinery) return zoneMap(c, Lw, s, a, true);
    frame(c, Lw, a, 'NAVIGATION');
    const cx = 64, cy = 66, R = 46, k = R / ARENA.HARD_RADIUS;
    c.strokeStyle = 'rgba(255,122,66,.6)'; c.lineWidth = 1.5; c.beginPath(); c.arc(cx, cy, R, 0, TAU); c.stroke();
    for (const e of G.enemies) { c.fillStyle = tone(e.col); c.beginPath(); c.arc(cx + e.pos.x * k, cy + e.pos.z * k, 2.2, 0, TAU); c.fill(); }
    c.save(); c.translate(cx + s.x * k, cy + s.z * k); c.rotate(s.heading); c.strokeStyle = a; c.lineWidth = 1; c.beginPath(); c.moveTo(0, 0); c.lineTo(0, -16); c.stroke();
    c.fillStyle = a; c.beginPath(); c.moveTo(0, -6); c.lineTo(4, 4); c.lineTo(-4, 4); c.closePath(); c.fill(); c.restore();
    const x = 126; c.textAlign = 'left';
    c.fillStyle = LABEL; c.font = `600 12px ${FONT}`; c.fillText('HEADING', x, 36); c.fillText('BOUNDARY', x, 74);
    c.fillStyle = INK; c.font = `700 22px ${FONT}`; c.fillText(pad3(degOf(s.heading)) + '°', x, 58);
    c.fillText(Math.round(Math.max(0, ARENA.HARD_RADIUS - Math.hypot(s.x, s.z))) + 'u', x, 96);
    c.fillStyle = LABEL; c.font = `600 12px ${FONT}`; c.fillText('WAVE ' + s.wave, Lw - 60, 112);
  },
  contacts(c, Lw, s, a) {
    frame(c, Lw, a, 'CONTACTS');
    c.textAlign = 'right'; c.font = `700 12px ${FONT}`;
    c.fillStyle = s.hull / s.maxHull < .3 ? RED : GREEN; c.fillText('H ' + Math.ceil(s.hull), Lw - 96, 16);
    c.fillStyle = BLUE; c.fillText('S ' + Math.ceil(s.shield), Lw - 52, 16);
    c.fillStyle = AMBER; c.fillText('E ' + Math.ceil(s.energy), Lw - 8, 16);
    const list = G.enemies.filter(e => !e.hid).map(e => ({ e, d: Math.hypot(e.pos.x - s.x, e.pos.z - s.z) })).sort((p, q) => p.d - q.d).slice(0, 4);
    c.textAlign = 'left'; c.font = `600 13px ${FONT}`;
    list.forEach(({ e, d }, i) => {
      const rel = wrapAngle(bearingTo(s.x, s.z, e.pos.x, e.pos.z) - s.heading), y = 38 + i * 21;
      c.fillStyle = d < 20 ? RED : INK; c.fillText(`K-${i + 1}`, 8, y); c.fillText(Math.round(d) + 'u', 52, y);
      c.fillStyle = LABEL; c.fillText((rel >= 0 ? 'R' : 'L') + pad3(Math.abs(Math.round(rel * 180 / Math.PI))), 104, y);
      c.fillStyle = tone(e.col); c.fillRect(Lw - 20, y - 9, 10, 10);
    });
    if (!list.length) { c.fillStyle = LABEL; c.fillText('NO CONTACTS', 8, 52); }
  },
  threat(c, Lw, s, a) {
    frame(c, Lw, a, 'THREAT · 360°');
    const cx = Lw / 2, cy = 66, R = 40;
    c.strokeStyle = TRACK; c.lineWidth = 8; c.beginPath(); c.arc(cx, cy, R, 0, TAU); c.stroke();
    let near = 0;
    for (const e of G.enemies) {
      if (e.hid) continue;
      const rel = wrapAngle(bearingTo(s.x, s.z, e.pos.x, e.pos.z) - s.heading), d = Math.hypot(e.pos.x - s.x, e.pos.z - s.z);
      if (d < 20) near++;
      c.strokeStyle = d < 20 ? RED : AMBER; c.lineWidth = 8; c.beginPath(); c.arc(cx, cy, R, rel - Math.PI / 2 - .14, rel - Math.PI / 2 + .14); c.stroke();
    }
    c.textAlign = 'center'; c.fillStyle = INK; c.font = `700 22px ${FONT}`; c.fillText(String(G.enemies.filter(e => !e.hid).length), cx, cy + 8);
    c.textAlign = 'left'; c.fillStyle = near ? RED : LABEL; c.font = `700 12px ${FONT}`; c.fillText(near ? near + ' CLOSE' : 'CLEAR < 20u', 8, 112);
  },
  reactor(c, Lw, s, a) {
    frame(c, Lw, a, 'TWIN-CORE REACTOR');
    const cy = 68, R = 30;
    [[Lw / 2 - 48, s.energy / s.maxEnergy, 'CORE A · ENRG', Math.ceil(s.energy)], [Lw / 2 + 48, s.emp, 'CORE B · EMP', s.emp >= 1 ? 'RDY' : Math.round(s.emp * 100) + '%']].forEach(([cx, f, l, v]) => {
      c.strokeStyle = TRACK; c.lineWidth = 7; c.beginPath(); c.arc(cx, cy, R, 0, TAU); c.stroke();
      c.strokeStyle = a; c.beginPath(); c.arc(cx, cy, R, -Math.PI / 2, -Math.PI / 2 + TAU * Math.max(0, Math.min(1, f))); c.stroke();
      c.textAlign = 'center'; c.fillStyle = INK; c.font = `700 15px ${FONT}`; c.fillText(String(v), cx, cy + 5);
      c.fillStyle = LABEL; c.font = `600 10px ${FONT}`; c.fillText(l, cx, cy + R + 16);
    });
  },
};

/**
 * Harrow Industrial Zone on the mission and navigation pages: the whole zone, north up, with the
 * station, its perimeter and the ship; beside it the sector abreast of the ship, the nearest named
 * point and the distance to the zone's edge. No objective: the zone is a free flight.
 */
function zoneMap(c, Lw, s, a, nav = false) {
  const A = currentArea();
  frame(c, Lw, a, nav ? 'NAVIGATION · HARROW' : 'HARROW INDUSTRIAL ZONE');
  const cx = 64, cy = 66, R = 46, k = R / A.hard;
  c.save(); c.beginPath(); c.arc(cx, cy, R + 1, 0, TAU); c.clip();
  drawArea(c, A, (x, z) => [cx + (x - A.centre[0]) * k, cy + (z - A.centre[1]) * k], k);
  c.restore();
  c.save(); c.translate(cx + (s.x - A.centre[0]) * k, cy + (s.z - A.centre[1]) * k); c.rotate(s.heading);
  c.fillStyle = a; c.beginPath(); c.moveTo(0, -6); c.lineTo(4, 4); c.lineTo(-4, 4); c.closePath(); c.fill(); c.restore();
  const st = G.sortie && G.sortie.op ? opStatus(G.sortie.op) : null;
  if (st) return missionPage(c, Lw, s, st, cx, cy, k, A, nav);
  const z = zoneStatus(A, s.x, s.z), x = 126; c.textAlign = 'left';
  c.fillStyle = LABEL; c.font = `600 12px ${FONT}`; c.fillText(nav ? 'HEADING' : 'FREE FLIGHT · NO HOSTILES', x, 34);
  const where = nav ? pad3(degOf(s.heading)) + '°' : z.sector ? `SECTOR ${z.sector.id} · ${z.sector.name}` : z.inside ? 'CONTROLLED SPACE' : 'OUTSIDE PERIMETER';
  c.fillStyle = INK; c.font = `700 15px ${FONT}`;
  const room = Lw - x - 8, wd = c.measureText(where).width;
  if (wd > room) c.font = `700 ${Math.max(10, Math.floor(15 * room / wd))}px ${FONT}`;
  c.fillText(where, x, 50);
  c.fillStyle = LABEL; c.font = `600 12px ${FONT}`; c.fillText('NEAREST', x, 72);
  c.fillStyle = INK; c.font = `700 14px ${FONT}`; c.fillText(z.nearest ? `${z.nearest.name} ${Math.round(z.nearest.distance)}u` : '—', x, 90);
  const edge = edgeDistance(A, s.x, s.z);
  c.fillStyle = edge < 20 ? AMBER : LABEL; c.font = `600 12px ${FONT}`; c.fillText('ZONE EDGE ' + Math.round(edge) + 'u', x, 110);
}

/** During a Harrow operation: the objective marker on the zone map, and the operation's objective and gauge beside it. */
function missionPage(c, Lw, s, st, cx, cy, k, A, nav) {
  const mk = st.marker;
  if (mk) {
    const mx = cx + (mk.x - A.centre[0]) * k, my = cy + (mk.z - A.centre[1]) * k;
    c.strokeStyle = mk.kind === 'alert' ? RED : mk.kind === 'friend' ? GREEN : AMBER; c.lineWidth = 1.5;
    if (mk.r) { c.setLineDash([2, 2]); c.beginPath(); c.arc(mx, my, Math.max(3, mk.r * k), 0, TAU); c.stroke(); c.setLineDash([]); }
    c.beginPath(); c.moveTo(mx, my - 4); c.lineTo(mx + 4, my); c.lineTo(mx, my + 4); c.lineTo(mx - 4, my); c.closePath(); c.stroke();
  }
  for (const e of G.enemies) if (!e.hid) { c.fillStyle = tone(e.col); c.fillRect(cx + (e.pos.x - A.centre[0]) * k - 1.5, cy + (e.pos.z - A.centre[1]) * k - 1.5, 3, 3); }
  const x = 126, room = Lw - x - 8; c.textAlign = 'left';
  const fit = (t, size, y, col) => { c.fillStyle = col; c.font = `700 ${size}px ${FONT}`; const w = c.measureText(t).width; if (w > room) c.font = `700 ${Math.max(9, Math.floor(size * room / w))}px ${FONT}`; c.fillText(t, x, y); };
  c.fillStyle = LABEL; c.font = `600 12px ${FONT}`; c.fillText(nav ? 'HEADING ' + pad3(degOf(s.heading)) + '°' : st.title, x, 34);
  fit(st.line, 13, 52, INK);
  if (st.gauge) {
    const g = st.gauge, w = room - 44, col = g.warn ? RED : GREEN;
    c.fillStyle = LABEL; c.font = `600 11px ${FONT}`; c.fillText(g.label, x, 74);
    c.fillStyle = TRACK; c.fillRect(x, 80, w, 8); c.fillStyle = col; c.fillRect(x, 80, w * Math.max(0, Math.min(1, g.value)), 8);
    c.fillStyle = col; c.font = `700 14px ${FONT}`; c.fillText(g.text, x + w + 6, 89);
  }
  if (mk) { c.fillStyle = LABEL; c.font = `600 11px ${FONT}`; c.fillText(`${mk.label} · ${Math.round(Math.hypot(mk.x - s.x, mk.z - s.z))}u`.slice(0, 40), x, 110); }
}

/** A rounded signature of what a page shows: it is repainted only when this changes (or, for live pages, at the tier rate). */
function signature(kind, s) {
  const base = [Math.ceil(s.hull), Math.ceil(s.shield), Math.ceil(s.energy), s.speed.toFixed(1), Math.round(s.thrust * 100), s.ammo, s.maxAmmo, s.reloading, Math.round(s.emp * 100), s.bolt, s.wave, s.hostile, s.clear];
  const op = G.sortie && G.sortie.op;
  if (op) base.push(op.phase, op.t | 0, op.integrity | 0, op.tanker ? op.tanker.hull | 0 : '', G.enemies.filter(e => e.hid).length);
  return LIVE.has(kind) ? base.join() + '|' + degOf(s.heading) + '|' + G.enemies.length + '|' + Math.round(s.x) + ',' + Math.round(s.z) : base.join();
}

/** The atlas and its three page slots for one shell. */
export function createDisplays(shell, spec, tier) {
  if (!shell.displays.length) {
    // No dashboard in this layout: no atlas either.
    return { update: () => false, dispose() {}, stats: { paints: 0, uploads: 0, lastPaintMs: 0, rate: 0, atlas: [0, 0], kb: 0 }, canvas: null, tex: null, slots: [] };
  }
  const [AW, AH] = ATLAS[tier] || ATLAS.high;
  const canvas = document.createElement('canvas'); canvas.width = AW; canvas.height = AH;
  const c = canvas.getContext('2d');
  const tex = new THREE.CanvasTexture(canvas);
  tex.minFilter = THREE.LinearFilter; tex.generateMipmaps = false; tex.anisotropy = 1;
  if (shell.displayMat) { shell.displayMat.map = tex; shell.displayMat.needsUpdate = true; }
  const rowH = AH / 3;
  const slots = shell.displays.map((d, i) => ({ kind: d.page, i, Lw: Math.max(160, Math.round(LH * d.w / Math.max(1, d.h))), sig: '', live: LIVE.has(d.page) }));
  const stats = { paints: 0, uploads: 0, lastPaintMs: 0, rate: RATE[tier] || 12, atlas: [AW, AH], kb: Math.round(AW * AH * 4 / 1024) };
  let last = -1e9;

  function update(now, pose, force = false) {
    if (!slots.length) return false;
    if (!force && now - last < 1000 / stats.rate) return false;
    last = now;
    const s = read(pose), t0 = performance.now();
    let painted = false;
    for (const sl of slots) {
      const sig = signature(sl.kind, s);
      if (!force && sig === sl.sig) continue;
      sl.sig = sig;
      c.setTransform(AW / sl.Lw, 0, 0, rowH / LH, 0, sl.i * rowH);
      c.save(); c.beginPath(); c.rect(0, 0, sl.Lw, LH); c.clip();
      (PAGES[sl.kind] || PAGES.off)(c, sl.Lw, s, spec.accent);
      c.restore();
      painted = true; stats.paints++;
    }
    if (painted) { tex.needsUpdate = true; stats.uploads++; stats.lastPaintMs = +(performance.now() - t0).toFixed(2); }
    return painted;
  }
  function dispose() { tex.dispose(); }
  return { update, dispose, stats, canvas, tex, slots };
}
