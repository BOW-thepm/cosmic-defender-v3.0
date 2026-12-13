// Sortie cockpit HUD (Phase 2.2b, presentation only).
//
// The instruments belong to the ship: a canopy frame, a dashboard with the hull,
// shield, energy, speed/throttle and weapon gauges either side of a ship-relative
// radar, and a heading tape on the canopy bow. Combat symbology is drawn on one
// canvas each frame: the reticle (projected from the real bolt line, so it is
// exactly where bolts go), a range ladder, target brackets, a lead marker, threat
// arrows for enemies outside the view, hit/kill markers and damage-direction arcs.
// DOM text only changes when a value changes (ui/dom.js helpers).
import * as THREE from 'three';
import { G } from '../core/state.js';
import { SHIPS } from '../data/ships.js';
import { ET } from '../data/enemies.js';
import { BOLT, RETICLE_RANGE, RULES, enemyRadius } from '../data/sortie.js';
import { currentArea, radarRange, drawArea, zoneStatus } from './areaMap.js';
import { setText, setStyle, toggleClass, setVar, pct } from '../ui/dom.js';
import { tone, reducedMotion } from '../render/theme.js';
import { forward, muzzles, wrapAngle } from '../sim/sortie/frame.js';
import { segmentCircle } from '../sim/sortie/collide.js';
import { intercept } from '../sim/sortie/intercept.js';
import { bearingTo } from '../sim/sortie/mission.js';
import { currentOp, opStatus } from './missionHud.js';
import { missionById } from '../data/missions.js';

const TAU = Math.PI * 2;
let root = null, cv = null, cx = null, radar = null, rx = null, dpr = 1, tapeY = 0, domDash = true;
const el = {};
const marks = [];          // transient markers: { kind, t0, life, ... }
const _v = new THREE.Vector3(), _c = new THREE.Vector3();
/** Last frame's symbology, for tests: reticle position, lock state, targets drawn. */
export const hudState = { reticle: null, onTarget: false, lockId: null, lead: null, brackets: 0, threats: 0, w: 0, h: 0, boxes: [] };

const CANOPY = `<svg class="sx-canopy" viewBox="0 0 1000 1000" preserveAspectRatio="none" aria-hidden="true">
  <defs><linearGradient id="sxStrut" x1="0" x2="1"><stop offset="0" stop-color="#0b1119"/><stop offset=".55" stop-color="#1a2430"/><stop offset="1" stop-color="#0b1119"/></linearGradient></defs>
  <path class="sx-bow" d="M0 0 H1000 V34 Q500 92 0 34 Z"/>
  <path class="sx-strut" d="M22 36 L64 46 L196 1000 H150 Z"/>
  <path class="sx-strut" d="M978 36 L936 46 L804 1000 H850 Z"/>
  <path class="sx-side" d="M0 34 L22 36 L150 1000 H0 Z M1000 34 L978 36 L850 1000 H1000 Z"/>
  <path class="sx-edge" d="M64 46 L196 1000 M936 46 L804 1000 M22 36 L150 1000 M978 36 L850 1000 M0 34 Q500 92 1000 34" vector-effect="non-scaling-stroke"/>
</svg>`;

/** Build the cockpit once. */
export function mountCockpit() {
  if (root) return root;
  root = document.createElement('div');
  root.id = 'sx'; root.className = 'sx';
  root.innerHTML = `${CANOPY}
  <div class="sx-vig" id="sx-vig"></div>
  <div class="sx-glow sh" id="sx-glow-sh" aria-hidden="true"></div>
  <div class="sx-glow hull" id="sx-glow-hull" aria-hidden="true"></div>
  <canvas class="sx-sym" id="sx-sym"></canvas>
  <div class="sx-top">
    <button class="sx-pause" data-action="pauseGame" aria-label="Pause">II</button>
    <div class="sx-score"><b id="sx-score">0</b><span>SCORE</span></div>
    <div class="sx-wave"><span>WAVE</span><b id="sx-wave">1</b><i id="sx-left"></i></div>
    <div class="sx-combo" id="sx-combo"></div>
    <div class="sx-tag">SORTIE · PROTOTYPE</div>
  </div>
  <div class="sx-dash" role="group" aria-label="Flight instruments">
    <div class="sx-cl sx-left">
      <div class="sx-g" id="sx-hull"><span>HULL</span><i><em></em></i><b>100</b></div>
      <div class="sx-g sh" id="sx-sh"><span>SHIELD</span><i><em></em></i><b>100</b></div>
      <div class="sx-g en" id="sx-en"><span>ENERGY</span><i><em></em></i><b>100</b></div>
    </div>
    <div class="sx-radar-w" aria-hidden="true"><canvas class="sx-radar" id="sx-radar"></canvas><span class="sx-rl">60u</span></div>
    <div class="sx-cl sx-right">
      <div class="sx-spd"><b id="sx-spd">0</b><span>U/S</span><i class="sx-thr" aria-hidden="true"><em id="sx-thr"></em><u></u></i><span class="sx-sr" id="sx-thr-t"></span></div>
      <div class="sx-ammo" id="sx-ammo" aria-hidden="true"></div><span class="sx-sr" id="sx-ammo-t"></span>
      <div class="sx-ab"><span class="sx-emp" id="sx-emp">EMP <i aria-hidden="true"><em></em></i><span class="sx-sr" id="sx-emp-t"></span></span><span class="sx-hv" id="sx-hv">BOLT<span class="sx-sr" id="sx-hv-t"></span></span></div>
    </div>
  </div>
  <div class="sx-op off" id="sx-op" role="status" aria-live="polite"><div class="sx-op-k" id="sx-op-k"></div><div class="sx-op-l" id="sx-op-l"></div><div class="sx-op-g" id="sx-op-g"><span></span><i><em></em></i><b></b></div></div>
  <div class="sx-banner off" id="sx-banner"></div>
  <div class="sx-msg" id="sx-msg"></div>
  <div class="sx-panel off" id="sx-brief"></div>
  <div class="sx-panel off" id="sx-debrief"></div>`;
  document.body.appendChild(root);
  for (const id of ['vig', 'score', 'wave', 'left', 'combo', 'hull', 'sh', 'en', 'spd', 'thr', 'ammo', 'emp', 'hv', 'banner', 'msg', 'brief', 'debrief', 'op', 'op-k', 'op-l', 'op-g', 'thr-t', 'ammo-t', 'emp-t', 'hv-t']) el[id] = document.getElementById('sx-' + id);
  el.waveL = root.querySelector('.sx-wave span'); el.rl = root.querySelector('.sx-rl');
  cv = document.getElementById('sx-sym'); cx = cv.getContext('2d');
  radar = document.getElementById('sx-radar'); rx = radar.getContext('2d');
  el.tcSpc = document.getElementById('tc-spc'); el.tcSec = document.getElementById('tc-sec');
  addEventListener('resize', fit); fit();
  return root;
}

function fit() {
  dpr = Math.min(devicePixelRatio || 1, 2);
  cv.width = Math.round(innerWidth * dpr); cv.height = Math.round(innerHeight * dpr);
  const r = radar.getBoundingClientRect();
  radar.width = Math.max(40, Math.round(r.width * dpr)); radar.height = Math.max(40, Math.round(r.height * dpr));
  // On touch layouts the dashboard sits at the top: the heading tape goes just below it.
  tapeY = document.body.classList.contains('touch-ui') ? Math.round(document.querySelector('.sx-dash').getBoundingClientRect().bottom + 8) : 0;
  root.style.setProperty('--tape', tapeY + 'px'); // portrait touch layouts hang the objective panel under the tape
  fixedBoxes = null;
}

/**
 * Phase 2.3b: the 3D cockpit took over the canopy. In the full layout its displays carry the gauges, so the
 * DOM dashboard becomes a visually hidden mirror (still read by screen readers, still kept current).
 */
export function setInstrumentMode(mode) {
  if (!root) return;
  root.classList.add('sx-shell');
  domDash = mode !== 'full';
  root.classList.toggle('sx-3d', !domDash);
  fit();
}

export function setAmmoPips(n) {
  el.ammo.innerHTML = '';
  for (let i = 0; i < n; i++) el.ammo.appendChild(document.createElement('i'));
}

// ── Messages, banners, panels ──

let msgT = 0, bannerT = 0;
export function flash(msg, ms = 1300) {
  if (root.classList.contains('sx-done')) return; // the mission is over: no combat chatter over the result
  setText(el.msg, msg); toggleClass(el.msg, 'on', true);
  clearTimeout(msgT); msgT = setTimeout(() => toggleClass(el.msg, 'on', false), ms);
}
export function banner(html, ms = 2200, style = '') {
  el.banner.innerHTML = html; el.banner.className = 'sx-banner' + (style ? ' ' + style : '');
  void el.banner.offsetWidth; // restart the entrance animation when one banner follows another
  fixedBoxes = null; // labels move out of the banner's way while it shows
  clearTimeout(bannerT); bannerT = setTimeout(() => { el.banner.classList.add('off'); fixedBoxes = null; }, ms);
}

export function showPanel(which, html) {
  for (const k of ['brief', 'debrief']) el[k].classList.toggle('off', k !== which);
  if (which) el[which].innerHTML = html;
  root.classList.toggle('sx-modal', !!which);
}

// ── Hit flash ──
// Phase 2.3b correction: the blue (shield) and red (hull) glows are drawn once, each on its own compositor
// layer (cockpit.css .sx-glow), and a hit only fades the layer's opacity from 1 to 0 over 0.6 s (ease-out).
// Before, a full-screen box-shadow was animated, which repainted the whole screen on every frame of every
// flash, and restarting it forced a synchronous layout. Off with reduced motion, as before.
// The hit flash: two glow layers (shield blue, hull red) drawn once with the original inset shadows and
// faded with opacity only, so the compositor fades a cached layer instead of repainting the screen each
// frame. The old animation shrank the shadow's alpha and blur together (0.6 s, ease-out); its visible
// strength fell as (1 - ease(t))^2, and these keyframes follow that curve so the flash looks the same.
export const GLOW_FADE = [[0, 1], [.05, .842], [.1, .705], [.15, .584], [.2, .478], [.3, .308], [.4, .184], [.5, .099], [.6, .046], [.75, .009], [1, 0]]
  .map(([offset, opacity]) => ({ offset, opacity }));
let glowAnim = null;
export function hitFlash(shielded) {
  if (!root || reducedMotion()) return;
  const g = document.getElementById(shielded ? 'sx-glow-sh' : 'sx-glow-hull');
  if (!g || typeof g.animate !== 'function') return;
  if (glowAnim) glowAnim.cancel(); // a new hit restarts the flash, in its own colour
  glowAnim = g.animate(GLOW_FADE, { duration: 600, easing: 'linear' });
}

// ── Events from the simulation (cosmetic) ──

export function cockpitEvent(ev, now) {
  switch (ev.type) {
    case 'hit': marks.push({ kind: 'hit', t0: now, life: 160 }); break;
    case 'kill': marks.push({ kind: 'kill', t0: now, life: 260 }, { kind: 'pts', t0: now, life: 900, x: ev.x, z: ev.z, pts: ev.pts, combo: ev.combo }); break;
    case 'damage': {
      marks.push({ kind: 'dmg', t0: now, life: 750, x: ev.x, z: ev.z, shielded: ev.shielded });
      hitFlash(ev.shielded);
      break;
    }
    case 'reload': flash('RELOADING'); break;
    case 'reloaded': flash('RELOADED', 700); break;
    case 'lowEnergy': flash('LOW ENERGY', 900); break;
    case 'empCharging': flash('EMP CHARGING — ' + ev.pct + '%', 1000); break;
    case 'emp': flash('⚡ EMP BURST', 1100); break;
    case 'waveClear': banner(`<small>WAVE ${ev.wave}</small>SECTOR CLEAR<em>+${ev.bonus}</em>`, 2600); break;
    case 'wave': banner(`<small>INCOMING</small>WAVE ${ev.wave}`, 1800); break;
    case 'start': if (ev.mission) { const M = missionById(ev.mission); banner(`<small>${M.kind.toUpperCase()}</small>${M.code}<em>DEPLOYED · ${M.deploy.name}</em>`, 3200); }
      else if (currentArea().hostiles) banner('<small>WEAPONS FREE</small>WAVE 1', 1800); else banner('<small>FREE FLIGHT · NO HOSTILES</small>HARROW INDUSTRIAL ZONE', 2600); break;
    // Missions (Phase 2.3c-4b)
    case 'opWave': {
      const op = currentOp(), conv = op && op.id === 'convoy';
      banner(`<small>${conv ? 'AMBUSH' : 'RAID'} ${ev.i + 1} OF ${ev.of}</small>${ev.name}<em>FROM ${ev.bearing}</em>`, 3000); break;
    }
    // The convoy's undocking call (Phase 2.3c-4b.1): a compact cinematic strip above the action, not a
    // full-width title, so the tanker and the escort formation stay the focus. It comes in and goes out briefly.
    case 'opPhase': { const [head, tail] = ev.text.split(' · '); banner(`<small>OPERATION CONVOY</small>${head}${tail ? `<em>${tail}</em>` : ''}`, 2400, 'cine'); break; }
    case 'strike': {
      const now2 = performance.now();
      if (now2 - lastStrikeMsg > 2500 || ev.heavy) { lastStrikeMsg = now2; flash(ev.target === 'tanker' ? `TANKER HIT · HULL ${Math.max(0, Math.round(ev.value))}%` : `SECTOR ${ev.sector} UNDER ATTACK · ${Math.max(0, Math.round(ev.value))}%`, 1800); }
      break;
    }
    case 'contact': banner(`<small>SENSOR CONTACT</small>${ev.id}<em>BEARING ${ev.bearing} · RUNNING DARK</em>`, 3000); break;
    case 'identified': banner(`<small>${ev.id} IDENTIFIED</small>HOSTILE · ${ev.n} SHIPS<em>BOMBERS INBOUND · ESCORTS BREAKING</em>`, 2800); break;
    case 'opClear': flash(`${ev.id} DESTROYED`, 2200); break;
    case 'tankerLost': flash('TANKER LOST', 2400); break;
    case 'opEnd': endState(true); banner(ev.result === 'success' ? `<small>MISSION COMPLETE</small>${'★'.repeat(ev.rating)}${'☆'.repeat(3 - ev.rating)}<em>+${ev.bonus} BONUS</em>` : `<small>MISSION FAILED</small>${ev.reason.toUpperCase()}`, 2600); break;
    default: break;
  }
}
let lastStrikeMsg = 0;

// Phase 2.3c-4b.1: once a mission has a result the cockpit goes quiet. The reticle, target brackets,
// lead and threat markers, objective marker and combat messages are put away (the simulation has stopped,
// so there is nothing left to aim at); the world, the result announcement and the objective line stay.
function endState(on) {
  if (!root || root.classList.contains('sx-done') === on) return;
  root.classList.toggle('sx-done', on);
  if (on) { clearTimeout(msgT); toggleClass(el.msg, 'on', false); marks.length = 0; }
}

// ── Per-frame update ──

function project(x, y, z, cam) {
  _c.set(x, y, z).applyMatrix4(cam.matrixWorldInverse);
  const behind = _c.z > -.05;
  _v.set(x, y, z).project(cam);
  return { x: (_v.x * .5 + .5) * innerWidth, y: (-_v.y * .5 + .5) * innerHeight, behind, d: -_c.z };
}

function gauge(g, v, max) {
  const f = max > 0 ? Math.max(0, Math.min(1, v / max)) : 0;
  setVar(g, '--f', pct(f)); setText(g.lastElementChild, Math.ceil(v));
  toggleClass(g, 'low', f < .3);
}

/** Draw the cockpit for this frame. `pose` = interpolated ship { x, z, h }, `cam` = the three.js camera. */
export function updateCockpit(pose, cam, now) {
  if (!root || !G.sortie) return;
  const S = G.sortie, ship = SHIPS[G.sel];
  // Instruments
  setText(el.score, G.score.toLocaleString('en-US'));
  const A = currentArea(), op = S.op || null, st = op ? opStatus(op) : null;
  if (op) {
    setText(el.wave, op.id === 'shield' ? `${Math.min(op.wave + (op.phase === 'active' ? 1 : 0), op.waves)}/${op.waves}`
      : op.id === 'convoy' ? `${op.ambush}/${op.ambushes}` : `${op.groups.filter(g => g.done).length}/${op.groups.length}`);
    if (el.waveL) setText(el.waveL, op.id === 'shield' ? 'RAID' : op.id === 'convoy' ? 'AMBUSH' : 'GROUPS');
    setText(el.left, st.hostile ? st.hostile + ' HOSTILE' : 'CLEAR');
  } else {
    setText(el.wave, A.hostiles ? G.wave : '');
    if (el.waveL) setText(el.waveL, A.hostiles ? 'WAVE' : 'HARROW INDUSTRIAL ZONE');
    setText(el.left, !A.hostiles ? 'FREE FLIGHT' : S.waveT > 0 ? 'CLEAR' : (G.eLeft + G.enemies.length) + ' HOSTILE');
  }
  if (el.rl) setText(el.rl, radarRange(A) + 'u');
  objectivePanel(st);
  endState(!!(op && op.result)); // also right after a finished mission is restored
  if (A.refinery && !op) callouts(A, pose); // during an operation the objective line and marker say where to go
  setText(el.combo, G.combo >= 2 ? '×' + G.combo + ' COMBO' : '');
  gauge(el.hull, G.hp, G.maxHp); gauge(el.sh, G.shield, G.maxShield); gauge(el.en, G.energy, G.maxEnergy);
  const speed = Math.hypot(S.flight.vx, S.flight.vz);
  setText(el.spd, speed.toFixed(1));
  setStyle(el.thr, 'height', pct(Math.max(0, S.thrust)));
  toggleClass(el.thr, 'rev', S.thrust < 0);
  const pips = el.ammo.children;
  if (pips.length !== G.maxAmmo) setAmmoPips(G.maxAmmo);
  for (let i = 0; i < pips.length; i++) toggleClass(pips[i], 'on', !G.reloading && i < G.ammo);
  toggleClass(el.ammo, 'reload', G.reloading);
  setText(el['ammo-t'], G.reloading ? 'Ammunition reloading' : `Ammunition ${G.ammo} of ${G.maxAmmo}`);
  setText(el['thr-t'], ` throttle ${Math.round(S.thrust * 100)}%`);
  const emp = (G.special || 0) / RULES.EMP.MAX, empReady = emp >= 1;
  setVar(el.emp, '--f', pct(emp)); toggleClass(el.emp, 'ready', empReady);
  const boltReady = G.energy >= RULES.HEAVY.ENERGY;
  toggleClass(el.hv, 'ready', boltReady);
  setText(el['emp-t'], empReady ? ' ready' : ` ${Math.round(emp * 100)}%`);
  setText(el['hv-t'], boltReady ? ' ready' : ' charging');
  if (el.tcSpc) { setVar(el.tcSpc, '--p', pct(emp)); toggleClass(el.tcSpc, 'ready', empReady); }
  if (el.tcSec) { setVar(el.tcSec, '--p', pct(G.energy / G.maxEnergy)); toggleClass(el.tcSec, 'ready', boltReady); }
  setVar(root, '--accent', tone(ship.col));

  drawSymbology(pose, cam, now, st);
  if (domDash) drawRadar(pose, st);
}

// The mission's objective panel: operation, current objective, and the one gauge that decides it.
function objectivePanel(st) {
  toggleClass(el.op, 'off', !st);
  hudState.objective = st ? st.line : null;
  if (!st) return;
  setText(el['op-k'], st.title);
  setText(el['op-l'], st.line);
  const g = st.gauge;
  toggleClass(el['op-g'], 'off', !g);
  if (g) {
    setText(el['op-g'].firstElementChild, g.label);
    setVar(el['op-g'], '--f', pct(Math.max(0, Math.min(1, g.value))));
    setText(el['op-g'].lastElementChild, g.text);
    toggleClass(el['op-g'], 'low', g.warn);
  }
}

// Phase 2.3c-4b.1: the marker's label is placed, not just drawn. Candidate places are tried in order
// and the first one that lies wholly inside the safe part of the view and clear of the reticle, the
// objective panel, the top strip and the dashboard is used. When the full name will not fit anywhere,
// the short form is tried ("SECTOR D" for "SECTOR D · PROCESS & HEAT REJECTION"); failing that, the
// best place is clamped into view. Nothing is ever drawn past the screen edge.
const _r = el => { if (!el) return null; const b = el.getBoundingClientRect(); return b.width && b.height ? { x: b.left, y: b.top, w: b.width, h: b.height } : null; };
const hits = (a, b) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
/** The parts of the screen labels must stay clear of, and the safe box, for this frame. */
// The DOM boxes are measured at most twice a second (and after a resize), never every frame, so this
// adds no forced layout to the frame.
let fixedBoxes = null, boxesT = -1e9, boxesKey = '';
function hudLayout(W, H, rp, scale) {
  const now = performance.now(), key = W + 'x' + H + (domDash ? 'd' : '3') + (el.op.classList.contains('off') ? 0 : 1) + (root.querySelector('.sx-comms.on') ? 'c' : '');
  if (!fixedBoxes || key !== boxesKey || now - boxesT > 500) { fixedBoxes = measureBoxes(W, H, scale); boxesT = now; boxesKey = key; }
  const avoid = fixedBoxes.avoid.slice();
  if (rp) avoid.push({ x: rp.x - 34 * scale, y: rp.y - 34 * scale, w: 68 * scale, h: 68 * scale });
  return { avoid, safe: fixedBoxes.safe };
}
function measureBoxes(W, H, scale) {
  const avoid = [];
  const m = Math.max(10, 10 * scale);
  for (const e of [el.op, el.banner, root.querySelector('.sx-score'), root.querySelector('.sx-wave'), root.querySelector('.sx-pause')]) { const r = e && !e.classList.contains('off') ? _r(e) : null; if (r) avoid.push(r); }
  const comms = root.querySelector('.sx-comms.on'); if (comms) avoid.push(_r(comms)); // the Captain's caption (2.3c-5)
  const dash = domDash ? _r(root.querySelector('.sx-dash')) : null;
  if (dash) avoid.push(dash);
  const touch = document.body.classList.contains('touch-ui');
  if (touch) for (const id of ['tc-stick', 'tc-sec', 'tc-spc', 'tc-fire']) { const r = _r(document.getElementById(id)); if (r) avoid.push(r); }
  // Without the DOM dashboard (3D cockpit) the lower part of the view is the cockpit's own panel.
  const bottom = dash && !touch ? Math.min(H - m, dash.y - 4) : H - m - (domDash ? 0 : H * .2);
  const top = Math.max(m, (tapeY || 0) + 26);
  return { avoid, safe: { x: m, y: top, w: W - 2 * m, h: Math.max(40, bottom - top) } };
}
function placeLabel(c, lines, cands, L) {
  const lh = c.__lh;
  const size = ls => ({ w: Math.max(...ls.map(t => c.measureText(t).width)) + 6, h: ls.length * lh + 2 });
  const inside = (r, s) => r.x >= s.x && r.y >= s.y && r.x + r.w <= s.x + s.w && r.y + r.h <= s.y + s.h;
  for (const ls of lines) {
    const { w, h } = size(ls);
    for (const k of cands) {
      const r = { x: k.ax === 'right' ? k.x - w : k.ax === 'left' ? k.x : k.x - w / 2, y: k.ay === 'bottom' ? k.y - h : k.ay === 'top' ? k.y : k.y - h / 2, w, h };
      if (inside(r, L.safe) && !L.avoid.some(a => hits(r, a))) return { r, ls };
    }
  }
  // Nowhere clear: the short form at the first place, clamped into the safe box.
  const ls = lines[lines.length - 1], { w, h } = size(ls), k = cands[0];
  const r = { x: k.ax === 'right' ? k.x - w : k.ax === 'left' ? k.x : k.x - w / 2, y: k.ay === 'bottom' ? k.y - h : k.ay === 'top' ? k.y : k.y - h / 2, w, h };
  r.x = Math.max(L.safe.x, Math.min(L.safe.x + L.safe.w - w, r.x)); r.y = Math.max(L.safe.y, Math.min(L.safe.y + L.safe.h - h, r.y));
  return { r, ls, clamped: true };
}
function drawLabel(c, pl, align) {
  c.textAlign = align; c.textBaseline = 'top';
  const x = align === 'right' ? pl.r.x + pl.r.w - 3 : align === 'left' ? pl.r.x + 3 : pl.r.x + pl.r.w / 2;
  pl.ls.forEach((t, i) => { c.globalAlpha = i ? .75 : .95; c.fillText(t, x, pl.r.y + 1 + i * c.__lh); });
  c.globalAlpha = 1; c.textAlign = 'center'; c.textBaseline = 'alphabetic';
}

// The objective marker: a diamond with name and range on the thing to fly to (the sector under attack, the
// tanker, the contact estimate), or a hollow chevron inside the screen edge when it is out of view.
const MARK_COL = { objective: '#ffd27a', alert: '#ff6a55', friend: '#7dffb2', contact: '#d9a6ff' };
function drawObjective(c, mk, pose, cam, W, H, scale, rp) {
  const col = MARK_COL[mk.kind] || MARK_COL.objective, d = Math.hypot(mk.x - pose.x, mk.z - pose.z);
  const p = project(mk.x, 0, mk.z, cam), L = hudLayout(W, H, rp, scale), S = L.safe;
  c.strokeStyle = col; c.fillStyle = col; c.lineWidth = 1.8 * scale;
  c.__lh = Math.round(13 * scale);
  hudState.marker = { kind: mk.kind, label: mk.label, d: Math.round(d), onScreen: false, box: null, text: null };
  if (mk.r && !p.behind) {
    // The contact's uncertainty, drawn on the flight plane.
    c.globalAlpha = .55; c.setLineDash([5 * scale, 5 * scale]); c.beginPath();
    for (let i = 0; i <= 32; i++) {
      const a = i / 32 * TAU, q = project(mk.x + Math.cos(a) * mk.r, 0, mk.z + Math.sin(a) * mk.r, cam);
      if (q.behind) { c.moveTo(q.x, q.y); continue; }
      if (i === 0) c.moveTo(q.x, q.y); else c.lineTo(q.x, q.y);
    }
    c.stroke(); c.setLineDash([]); c.globalAlpha = 1;
  }
  const dist = Math.round(d) + 'u', short = mk.short || mk.label;
  const lines = [[mk.label, dist], [short, dist], [`${short} · ${dist}`]];
  const onScreen = !p.behind && p.x > S.x && p.x < S.x + S.w && p.y > S.y && p.y < S.y + S.h;
  let pl, align = 'center';
  if (onScreen) {
    hudState.marker.onScreen = true;
    const k = 9 * scale, g = k + 5 * scale;
    c.beginPath(); c.moveTo(p.x, p.y - k); c.lineTo(p.x + k, p.y); c.lineTo(p.x, p.y + k); c.lineTo(p.x - k, p.y); c.closePath(); c.stroke();
    pl = placeLabel(c, lines, [
      { x: p.x, y: p.y - g, ay: 'bottom' }, { x: p.x, y: p.y + g, ay: 'top' },
      { x: p.x + g, y: p.y, ax: 'left' }, { x: p.x - g, y: p.y, ax: 'right' },
    ], L);
  } else {
    // Chevron on an ellipse inside the safe box, on the marker's bearing (0 = dead ahead).
    const rel = wrapAngle(bearingTo(pose.x, pose.z, mk.x, mk.z) - pose.h), sz = 13 * scale;
    const cx0 = S.x + S.w / 2, cy0 = S.y + S.h * .5;
    const ax = cx0 + Math.sin(rel) * (S.w / 2 - sz - 2), ay = cy0 - Math.cos(rel) * (S.h / 2 - sz - 2), a = rel - Math.PI / 2;
    c.lineWidth = 2.4 * scale; c.beginPath();
    c.moveTo(ax + Math.cos(a + 2.3) * sz, ay + Math.sin(a + 2.3) * sz); c.lineTo(ax + Math.cos(a) * sz, ay + Math.sin(a) * sz);
    c.lineTo(ax + Math.cos(a - 2.3) * sz, ay + Math.sin(a - 2.3) * sz); c.stroke();
    // The label sits on the inward side of the chevron.
    const side = Math.sin(rel) > .3 ? 1 : Math.sin(rel) < -.3 ? -1 : 0, g = sz + 6 * scale;
    align = side > 0 ? 'right' : side < 0 ? 'left' : 'center';
    const inward = side > 0 ? { x: ax - g, ax: 'right' } : side < 0 ? { x: ax + g, ax: 'left' } : { x: ax };
    pl = placeLabel(c, lines, side ? [
      { ...inward, y: ay }, { ...inward, y: ay + g, ay: 'top' }, { ...inward, y: ay - g, ay: 'bottom' },
    ] : [
      { x: ax, y: Math.cos(rel) > 0 ? ay + g : ay - g, ay: Math.cos(rel) > 0 ? 'top' : 'bottom' },
      { x: ax + g, y: ay, ax: 'left' }, { x: ax - g, y: ay, ax: 'right' },
    ], L);
    hudState.marker.chevron = { x: Math.round(ax), y: Math.round(ay) };
  }
  if (pl.clamped) align = 'center';
  drawLabel(c, pl, pl.clamped ? 'center' : onScreen ? 'center' : align);
  hudState.marker.box = { x: Math.round(pl.r.x), y: Math.round(pl.r.y), w: Math.round(pl.r.w), h: Math.round(pl.r.h) };
  hudState.marker.text = pl.ls.join(' / ');
}

function drawSymbology(pose, cam, now, st) {
  const W = innerWidth, H = innerHeight, c = cx;
  c.setTransform(dpr, 0, 0, dpr, 0, 0);
  c.clearRect(0, 0, W, H);
  hudState.w = W; hudState.h = H;
  if (root.classList.contains('sx-done')) {
    // Mission over: no combat symbology at all.
    hudState.reticle = null; hudState.onTarget = false; hudState.lockId = null; hudState.lead = null;
    hudState.brackets = 0; hudState.threats = 0; hudState.boxes.length = 0; hudState.marker = null; hudState.done = true;
    return;
  }
  hudState.done = false;
  const f = forward(pose.h), m0 = muzzles({ x: pose.x, z: pose.z }, pose.h)[0];
  const ice = '#9fe6ff', amber = '#f0a94a', red = '#ff5a4f';
  const scale = Math.min(W, H) / 800 + .55;

  // On target: the centre bolt line (muzzle → range) crosses an enemy's hit circle.
  let lock = null, lockT = Infinity;
  const ex = m0.x + f.x * BOLT.RANGE, ez = m0.z + f.z * BOLT.RANGE;
  for (const e of G.enemies) {
    if (e.hid) continue;
    const t = segmentCircle(m0.x, m0.z, ex, ez, e.pos.x, e.pos.z, enemyRadius(e.ti));
    if (t >= 0 && t < lockT) { lockT = t; lock = e; }
  }
  // Designated target: the nearest enemy in front within weapon range (for the lead marker and range readout).
  let tgt = null, best = Infinity;
  for (const e of G.enemies) {
    if (e.hid) continue;
    const dx = e.pos.x - pose.x, dz = e.pos.z - pose.z, d = Math.hypot(dx, dz);
    const off = Math.abs(wrapAngle(Math.atan2(dx, -dz) - pose.h));
    if (d < BOLT.RANGE + 10 && off < .7 && d + off * 30 < best) { best = d + off * 30; tgt = e; }
  }

  // The reticle: on the centre bolt line, RETICLE_RANGE ahead of the muzzle.
  const rp = project(m0.x + f.x * RETICLE_RANGE, 0, m0.z + f.z * RETICLE_RANGE, cam);
  hudState.reticle = { x: rp.x, y: rp.y }; hudState.onTarget = !!lock; hudState.lockId = lock ? lock.id : null;
  const col = lock ? amber : ice, R = 17 * scale;
  c.strokeStyle = col; c.lineWidth = 2 * scale; c.shadowColor = col; c.shadowBlur = 6;
  c.beginPath(); c.arc(rp.x, rp.y, R, 0, TAU); c.stroke();
  for (let k = 0; k < 4; k++) {
    const a = k * Math.PI / 2 + (lock ? now / 600 : 0);
    c.beginPath(); c.moveTo(rp.x + Math.cos(a) * (R + 4 * scale), rp.y + Math.sin(a) * (R + 4 * scale));
    c.lineTo(rp.x + Math.cos(a) * (R + 11 * scale), rp.y + Math.sin(a) * (R + 11 * scale)); c.stroke();
  }
  c.fillStyle = col; c.beginPath(); c.arc(rp.x, rp.y, 2 * scale, 0, TAU); c.fill();
  c.shadowBlur = 0;

  // Target brackets (enemies in view), the designated target's range and lead marker.
  let brackets = 0, threats = 0;
  hudState.boxes.length = 0;
  c.font = `600 ${Math.round(11 * scale)}px 'Saira Condensed','Arial Narrow',sans-serif`; c.textAlign = 'center';
  hudState.lead = null;
  for (const e of G.enemies) {
    if (e.hid) continue; // a group running dark shows only as the sensor estimate until identified
    const p = project(e.pos.x, 0, e.pos.z, cam);
    const onScreen = !p.behind && p.x > 0 && p.x < W && p.y > 0 && p.y < H;
    const ecol = tone(e.col);
    if (onScreen) {
      brackets++;
      const pr = enemyRadius(e.ti) / Math.max(p.d, .1) * (H / 2) / Math.tan(THREE.MathUtils.degToRad(cam.fov / 2));
      const s = Math.max(9 * scale, pr * 1.25), k = s * .45;
      hudState.boxes.push({ x: p.x, y: p.y, s });
      c.strokeStyle = e === lock ? amber : ecol; c.lineWidth = (e === tgt ? 2 : 1.3) * scale; c.globalAlpha = e === tgt || e === lock ? 1 : .75;
      c.beginPath();
      for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
        c.moveTo(p.x + sx * s, p.y + sy * s - sy * k); c.lineTo(p.x + sx * s, p.y + sy * s); c.lineTo(p.x + sx * s - sx * k, p.y + sy * s);
      }
      c.stroke();
      const maxHp = ET[e.ti].hp + Math.floor((G.wave - 1) / 3);
      if (maxHp > 1) { c.fillStyle = ecol; for (let i = 0; i < maxHp; i++) { c.globalAlpha = i < e.hp ? .9 : .2; c.fillRect(p.x - s + i * (2 * s / maxHp), p.y + s + 3 * scale, 2 * s / maxHp - 2, 2.5 * scale); } }
      c.globalAlpha = 1;
      if (e === tgt) {
        c.fillStyle = ecol; c.fillText(Math.round(p.d) + 'u', p.x, p.y - s - 5 * scale);
        const lead = intercept(m0, BOLT.SPEED, e.pos, e.vel || { x: 0, z: 0 });
        if (lead) {
          const lp = project(lead.x, 0, lead.z, cam);
          if (!lp.behind) {
            hudState.lead = { x: lp.x, y: lp.y };
            const dd = 6 * scale;
            c.strokeStyle = 'rgba(240,169,74,.4)'; c.lineWidth = 1; c.beginPath(); c.moveTo(p.x, p.y); c.lineTo(lp.x, lp.y); c.stroke();
            c.strokeStyle = amber; c.lineWidth = 1.6 * scale;
            c.beginPath(); c.moveTo(lp.x, lp.y - dd); c.lineTo(lp.x + dd, lp.y); c.lineTo(lp.x, lp.y + dd); c.lineTo(lp.x - dd, lp.y); c.closePath(); c.stroke();
          }
        }
      }
    } else {
      // Threat arrow on an ellipse around the centre, pointing at the enemy's bearing (0 = dead ahead).
      threats++;
      const d = Math.hypot(e.pos.x - pose.x, e.pos.z - pose.z);
      const rel = wrapAngle(bearingTo(pose.x, pose.z, e.pos.x, e.pos.z) - pose.h);
      const ax = W / 2 + Math.sin(rel) * W * .4, ay = H * .47 - Math.cos(rel) * H * .36;
      const near = d < 20, a = rel - Math.PI / 2, sz = (near ? 11 : 8) * scale;
      c.fillStyle = near ? red : ecol; c.globalAlpha = near ? .95 : .7;
      c.beginPath();
      c.moveTo(ax + Math.cos(a) * sz, ay + Math.sin(a) * sz);
      c.lineTo(ax + Math.cos(a + 2.5) * sz, ay + Math.sin(a + 2.5) * sz);
      c.lineTo(ax + Math.cos(a - 2.5) * sz, ay + Math.sin(a - 2.5) * sz);
      c.closePath(); c.fill(); c.globalAlpha = 1;
    }
  }
  hudState.brackets = brackets; hudState.threats = threats;
  hudState.marker = null;
  if (st && st.marker) drawObjective(c, st.marker, pose, cam, W, H, scale, rp);

  // Heading tape on the canopy bow.
  const deg = ((pose.h * 180 / Math.PI) % 360 + 360) % 360, tw = Math.min(W * .5, 360), ty = tapeY || Math.max(14, H * .045) + 6;
  c.strokeStyle = 'rgba(159,230,255,.55)'; c.fillStyle = 'rgba(159,230,255,.8)'; c.lineWidth = 1;
  for (let k = Math.ceil((deg - 45) / 5) * 5; k <= deg + 45; k += 5) {
    const x = W / 2 + (k - deg) / 45 * tw / 2, kk = ((k % 360) + 360) % 360, major = kk % 30 === 0;
    c.beginPath(); c.moveTo(x, ty); c.lineTo(x, ty + (major ? 8 : 4)); c.stroke();
    if (major) c.fillText({ 0: 'N', 90: 'E', 180: 'S', 270: 'W' }[kk] ?? String(kk / 10).padStart(2, '0'), x, ty + 20 * Math.min(1, scale));
  }
  c.fillStyle = ice; c.beginPath(); c.moveTo(W / 2, ty - 1); c.lineTo(W / 2 - 5, ty - 8); c.lineTo(W / 2 + 5, ty - 8); c.fill();

  // Transient markers.
  for (let i = marks.length - 1; i >= 0; i--) {
    const mk = marks[i], age = (now - mk.t0) / mk.life;
    if (age >= 1) { marks.splice(i, 1); continue; }
    c.globalAlpha = 1 - age;
    if (mk.kind === 'hit' || mk.kind === 'kill') {
      const k = mk.kind === 'kill', r0 = (k ? 8 : 6) * scale, r1 = (k ? 18 : 12) * scale + age * 6 * scale;
      c.strokeStyle = k ? amber : '#ffffff'; c.lineWidth = (k ? 2.6 : 2) * scale;
      c.beginPath();
      for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) { c.moveTo(rp.x + sx * r0, rp.y + sy * r0); c.lineTo(rp.x + sx * r1, rp.y + sy * r1); }
      c.stroke();
    } else if (mk.kind === 'pts') {
      const p = project(mk.x, 0, mk.z, cam);
      if (!p.behind) { c.fillStyle = mk.combo > 4 ? amber : ice; c.fillText('+' + mk.pts, p.x, p.y - 18 * scale - age * 26 * scale); }
    } else if (mk.kind === 'dmg') {
      const rel = wrapAngle(bearingTo(pose.x, pose.z, mk.x, mk.z) - pose.h);
      const a = rel - Math.PI / 2, rr = Math.min(W, H) * .2;
      c.strokeStyle = mk.shielded ? '#7fdcff' : red; c.lineWidth = 5 * scale;
      c.beginPath(); c.arc(W / 2, H / 2, rr, a - .32, a + .32); c.stroke();
    }
  }
  c.globalAlpha = 1;
}

// Harrow Industrial Zone: name the sector abreast of the ship, and say when it crosses into or out of
// the refinery's controlled space. One message per change; nothing on the first frame of a run.
const zone = { run: -1, sector: null, inside: null };
function callouts(A, pose) {
  const z = zoneStatus(A, pose.x, pose.z);
  zoneQA.status = z;
  if (zone.run !== G.runId) { zone.run = G.runId; zone.sector = z.sector && z.sector.id; zone.inside = z.inside; return; }
  if (z.inside !== zone.inside) {
    zone.inside = z.inside;
    flash(z.inside ? 'HARROW CONTROLLED SPACE · REDUCE SPEED' : 'LEAVING HARROW CONTROLLED SPACE', 2200);
  }
  const id = z.sector && z.sector.id;
  if (id !== zone.sector) {
    zone.sector = id;
    if (z.sector) { flash(`HARROW · SECTOR ${z.sector.id} · ${z.sector.name}`, 2400); zoneQA.callouts.push(`${z.sector.id}`); }
  }
}
export const zoneQA = { status: null, callouts: [] };

function drawRadar(pose, st) {
  const A = currentArea();
  const c = rx, w = radar.width, h = radar.height, R = Math.min(w, h) / 2 - 2, k = R / radarRange(A);
  c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, w, h);
  c.translate(w / 2, h / 2);
  c.fillStyle = 'rgba(4,12,20,.78)'; c.beginPath(); c.arc(0, 0, R, 0, TAU); c.fill();
  c.strokeStyle = 'rgba(159,230,255,.22)'; c.lineWidth = 1;
  for (const r of [R / 3, 2 * R / 3, R]) { c.beginPath(); c.arc(0, 0, r, 0, TAU); c.stroke(); }
  // Field of view wedge (straight up = heading).
  c.strokeStyle = 'rgba(159,230,255,.3)';
  c.beginPath(); c.moveTo(0, 0); c.lineTo(-Math.sin(.7) * R, -Math.cos(.7) * R); c.moveTo(0, 0); c.lineTo(Math.sin(.7) * R, -Math.cos(.7) * R); c.stroke();
  c.save(); c.beginPath(); c.arc(0, 0, R, 0, TAU); c.clip();
  // World → radar: rotate by −heading so the heading points up.
  const cs = Math.cos(pose.h), sn = Math.sin(pose.h);
  const toR = (x, z) => { const dx = x - pose.x, dz = z - pose.z; return [(dx * cs + dz * sn) * k, (-dx * sn + dz * cs) * k]; };
  // Arena edge (and, in the zone, the station).
  drawArea(c, A, toR, k);
  for (const b of G.bullets) {
    if (b.type !== 'enemy') continue;
    const [x, y] = toR(b.pos.x, b.pos.z); c.fillStyle = 'rgba(255,120,90,.85)'; c.fillRect(x - 1, y - 1, 2, 2);
  }
  if (st && st.marker) {
    const mk = st.marker, col = MARK_COL[mk.kind] || MARK_COL.objective;
    let [x, y] = toR(mk.x, mk.z); const dd = Math.hypot(x, y);
    if (dd > R - 6) { x *= (R - 6) / dd; y *= (R - 6) / dd; } // beyond range: pinned to the rim on its bearing
    c.strokeStyle = col; c.lineWidth = 1.5;
    if (mk.r) { c.setLineDash([3, 3]); c.beginPath(); c.arc(x, y, Math.max(3, mk.r * k), 0, TAU); c.stroke(); c.setLineDash([]); }
    c.beginPath(); c.moveTo(x, y - 5); c.lineTo(x + 5, y); c.lineTo(x, y + 5); c.lineTo(x - 5, y); c.closePath(); c.stroke();
  }
  for (const e of G.enemies) {
    if (e.hid) continue;
    let [x, y] = toR(e.pos.x, e.pos.z);
    const d = Math.hypot(x, y); if (d > R - 4) { x *= (R - 4) / d; y *= (R - 4) / d; }
    const a = (e.heading || 0) - pose.h, s = 4 + e.ti;
    c.fillStyle = tone(e.col);
    c.beginPath(); c.moveTo(x + Math.sin(a) * s, y - Math.cos(a) * s);
    c.lineTo(x + Math.sin(a + 2.4) * s * .8, y - Math.cos(a + 2.4) * s * .8); c.lineTo(x + Math.sin(a - 2.4) * s * .8, y - Math.cos(a - 2.4) * s * .8);
    c.closePath(); c.fill();
  }
  c.restore();
  c.fillStyle = '#9fe6ff'; c.beginPath(); c.moveTo(0, -6); c.lineTo(4, 4); c.lineTo(-4, 4); c.closePath(); c.fill();
}

export function clearMarks() { marks.length = 0; }
