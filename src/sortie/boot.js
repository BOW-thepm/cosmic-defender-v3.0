// Sortie prototype entry (Phase 2.2b). Loaded only by the guarded dynamic import
// in main.js (?sortie=1 on a dev or preview build), never in production builds.
//
// It turns this page into a Sortie page: the Classic menu is put away, the Sortie
// tick, capture and render plug into the existing fixed-step loop (game/loop.js
// modeHooks), and the cockpit replaces the Classic HUD. Classic's records are
// never written: Sortie has its own start, restart, damage, game over and exit,
// and leaving the Sortie reloads the page as Classic.
import './cockpit.css';
import { G, isLive } from '../core/state.js';
import { $, fmtTime } from '../core/utils.js';
import { SHIPS } from '../data/ships.js';
import { RULES } from '../data/sortie.js';
import { initAudio, getAudioContext } from '../audio/audio.js';
import { input } from '../input/index.js';
import { modeHooks, resetFrameTiming, loopControl } from '../game/loop.js';
import { pauseGame, resumeGame } from '../game/lifecycle.js';
import { setClassicEnvironment } from '../render/scene.js';
import { clearParticles, updateParticles } from '../render/fx.js';
import { stopShowcase } from '../ui/menuShowcase.js';
import { menuShipIndex } from '../ui/screens.js';
import { randomSeed } from '../sim/rng.js';
import { applySnapshot, snapshot, stateHash } from '../sim/snapshot.js';
import { startSortie, sortieStep } from '../sim/sortie/mission.js';
import { isSortieSnapshot } from '../sim/sortie/state.js';
import { clearEvents } from '../sim/sortie/events.js';
import { buildSortieEnvironment } from './environment.js';
import { backdropInfo } from './backdrop.js';
import { lightingInfo } from './lighting.js';
import { worldInfo, areaInfo } from './world/index.js';
import { AREAS, DEFAULT_AREA } from '../data/areas.js';
import { capture, render, renderIdle, clearSortiePresentation, setEventHandler, sortieViewStats } from './present.js';
import { cockpitFov } from '../render/sortieCamera.js';
import { mountCockpit, showPanel, clearMarks, hudState, setAmmoPips, setInstrumentMode, hitFlash, zoneQA } from './cockpit.js';
import { mountCockpit3d, renderCockpit3d, compileCockpit3d, cockpitQA } from './cockpit3d/index.js';

const params = new URLSearchParams(location.search);
let sel = 0, phase = 'brief', debriefT = 0, lastSeed = 0;

// Reproducible runs (Phase 2.3b performance correction). ?seed=N fixes the mission seed for every launch,
// FLY AGAIN included. With ?perf=1&autopilot=1 the ship is flown by a fixed script of inputs computed from
// the simulation tick (human flight input is ignored), so two runs with the same seed and ship fly exactly
// the same mission at any frame rate, whatever the cockpit mode: the device A/B compares like with like.
// Both are URL-only test aids; without them nothing changes.
const URL_SEED = /^\d{1,10}$/.test(params.get('seed') || '') ? Number(params.get('seed')) >>> 0 : null;
// ?area=harrow-industrial-zone (or ?area=harrow) starts in the Harrow Industrial Zone (Phase 2.3c-4a).
const AREA_IDS = Object.keys(AREAS);
const AREA_ALIASES = { harrow: 'harrow-industrial-zone', zone: 'harrow-industrial-zone', arena: DEFAULT_AREA };
const areaFromParams = () => { const v = (params.get('area') || '').toLowerCase(); return AREAS[v] ? v : AREA_ALIASES[v] || DEFAULT_AREA; };
let areaSel = DEFAULT_AREA;
const PERF = params.get('perf') === '1', AUTOPILOT = PERF && params.get('autopilot') === '1';
const CHECK_TICK = 1800; // the probe records the state hash here (30 s into a mission) to prove identical runs
const perf = { hits: 0, launches: 0, check: null };
function autopilotInput(t) {
  return { mx: Math.sin(t / 95) * .85, my: Math.sin(t / 233) * .5, sx: 0, sy: 0, fire: t % 50 < 34, taps: 0,
    spc: t > 0 && t % 600 === 0 ? 1 : 0, sec: t % 240 === 120 ? 1 : 0, dx: 0, dy: 0 };
}
const perfInfo = () => ({ seed: lastSeed, ship: SHIPS[sel] ? SHIPS[sel].id : sel, hits: perf.hits, tick: G.tick, launches: perf.launches,
  check: perf.check, autopilot: AUTOPILOT, seedFixed: URL_SEED !== null });
function perfStep(inp) {
  const r = sortieStep(AUTOPILOT ? autopilotInput(G.tick) : inp);
  if (G.tick === CHECK_TICK && !perf.check) perf.check = { tick: G.tick, hash: stateHash(snapshot(), ['runId']) };
  return r;
}

/** The Classic page URL (this page without the Sortie parameter). */
export function classicUrl() {
  const u = new URL(location.href); u.searchParams.delete('sortie'); u.searchParams.delete('seed'); u.searchParams.delete('ship'); u.searchParams.delete('area');
  return u.pathname + u.search + u.hash;
}
const exitToClassic = () => location.assign(classicUrl());

function shipFromParams() {
  const v = params.get('ship');
  if (v !== null) {
    const i = /^\d+$/.test(v) ? +v : SHIPS.findIndex(s => s.id === v.toLowerCase());
    if (SHIPS[i]) return i;
  }
  return menuShipIndex(); // the Hangar choice (read only)
}

const controlsHtml = () => `
  <table>
    <tr><td>TURN</td><td>A / D · ← / → · mouse left/right of centre · stick</td></tr>
    <tr><td>THROTTLE</td><td>W / S · ↑ / ↓ · stick up/down (centred = cruise)</td></tr>
    <tr><td>FIRE</td><td>Space · left click · FIRE</td></tr>
    <tr><td>EMP / HEAVY BOLT</td><td>E or Shift / Q or right click · EMP / BOLT</td></tr>
    <tr><td>PAUSE</td><td>P or Esc · II · phone pause</td></tr>
  </table>`;

function briefingHtml() {
  const s = SHIPS[sel], A = AREAS[areaSel];
  const text = A.hostiles
    ? `Fly <b>${s.name}</b> from the cockpit. Hostiles attack from every direction: watch the threat arrows and the radar,
    turn onto them and fire when the reticle turns amber. The amber diamond shows where to aim at a moving target.`
    : `Fly <b>${s.name}</b> to Harrow Refinery. <b>Free flight, no hostiles</b>: approach through the lit gate, follow the
    inspection lane along the spine and watch the tankers at the traffic berth. The radar shows the zone, the station and its
    structures; the cockpit names each sector as you pass it. No missions are flown here yet.`;
  return `<div class="sx-k">DEVELOPMENT BUILD · HIDDEN TEST MODE</div>
    <h2>SORTIE</h2>
    <div class="sx-btns"><button class="btn bsm" id="sx-area">AREA: ${A.name} ⇄</button></div>
    <p>${text}</p>
    ${controlsHtml()}
    <div class="sx-btns"><button class="btn bg" id="sx-launch">▶ LAUNCH</button><button class="btn bsm" id="sx-exit">CLASSIC</button></div>
    <div class="sx-note">Prototype: results are not saved and do not count towards Classic records.</div>`;
}

function debriefHtml() {
  const S = G.sortie, acc = S && S.shots ? Math.round(S.hits / S.shots * 100) : 0;
  return `<div class="sx-k">SORTIE ENDED</div><h2>SHIP LOST</h2>
    <div class="sx-stats">
      <div><b>${G.score.toLocaleString('en-US')}</b><span>SCORE</span></div>
      <div><b>${G.wave}</b><span>WAVE</span></div>
      <div><b>${G.kills}</b><span>KILLS</span></div>
      <div><b>${acc}%</b><span>ACCURACY</span></div>
      <div><b>×${G.bestCombo}</b><span>BEST COMBO</span></div>
      <div><b>${fmtTime(Math.floor(G.tick / 60))}</b><span>TIME</span></div>
    </div>
    <div class="sx-btns"><button class="btn bg" id="sx-again">▶ FLY AGAIN</button><button class="btn bsm" id="sx-exit2">EXIT TO CLASSIC</button></div>
    <div class="sx-note">Prototype: results are not saved.</div>`;
}

/** Start (or restart) a Sortie. */
export function launch(seed = URL_SEED !== null ? URL_SEED : randomSeed(), ship = sel, area = areaSel) {
  if (!getAudioContext()) initAudio();
  sel = SHIPS[ship] ? ship : sel; lastSeed = seed >>> 0;
  clearSortiePresentation(); clearParticles(); clearEvents(); clearMarks();
  areaSel = AREAS[area] ? area : DEFAULT_AREA;
  startSortie(lastSeed, sel, areaSel);
  perf.launches++; perf.check = null;
  setAmmoPips(G.maxAmmo);
  $('pause-panel').classList.add('off'); $('guide-ov').classList.add('off');
  document.body.classList.add('in-game');
  showPanel(null);
  phase = 'fly';
  resetFrameTiming();
  return G.runId;
}

/** Restore a Sortie snapshot (v2) into this page. Classic's restore() still refuses them. */
export function restoreSortie(snap) {
  const s = typeof snap === 'string' ? JSON.parse(snap) : snap;
  if (!isSortieSnapshot(s)) throw new Error('restoreSortie: not a Sortie snapshot');
  clearSortiePresentation(); clearParticles(); clearEvents(); clearMarks();
  G.enemies = []; G.bullets = []; G.powerups = []; G.timers = []; G.ship = null;
  applySnapshot(s);
  sel = G.sel; areaSel = (G.sortie && G.sortie.area) || DEFAULT_AREA; setAmmoPips(G.maxAmmo);
  const inGame = G.running && !G.over;
  document.body.classList.toggle('in-game', inGame);
  $('pause-panel').classList.toggle('off', !(G.paused && inGame));
  showPanel(G.over ? 'debrief' : null, G.over ? debriefHtml() : '');
  phase = G.over ? 'debrief' : 'fly';
  resetFrameTiming();
  renderIdle();
  return G.runId;
}

function onSimEvent(ev) {
  if (ev.type === 'damage') perf.hits++;
  if (ev.type === 'destroyed') {
    phase = 'lost'; debriefT = performance.now() + 1400;
    document.body.classList.remove('in-game');
  }
}

// Clicks on Classic controls that would start, restart or leave a Classic mission
// are taken over here (capture phase, before ui/actions.js sees them).
function interceptActions(e) {
  const t = e.target.closest && e.target.closest('[data-action]');
  if (!t) return;
  const a = t.dataset.action;
  if (a === 'quitGame' || a === 'quitConfirm') { e.stopPropagation(); e.preventDefault(); exitToClassic(); }
  else if (['restartGame', 'startGame', 'quickLaunch', 'startDaily', 'goTo'].includes(a)) { e.stopPropagation(); e.preventDefault(); }
}

// Launch / fly-again from any device: Enter, or a fresh fire press (keyboard, mouse, gamepad, touch or the paired phone).
let fireWas = true;
function idleLoop() {
  requestAnimationFrame(idleLoop);
  const fire = !!input.player(0).fireHeld;
  const press = fire && !fireWas; fireWas = fire;
  if (phase === 'brief' && press) launch();
  else if (phase === 'lost') {
    updateParticles(1 / 60); renderIdle();
    if (performance.now() >= debriefT) { phase = 'debrief'; showPanel('debrief', debriefHtml()); wire(); fireWas = true; }
  } else if (phase === 'debrief' && (press || (AUTOPILOT && performance.now() > debriefT + 1500))) launch();
  else if (phase === 'brief') renderIdle();
  else if (phase === 'fly' && !isLive()) renderIdle(); // paused, or the frame the ship was lost (drains the events)
  // The 3D cockpit pass, every frame, after the world: this callback runs after the render loop's
  // (render/scene.js) in each animation frame, so the world for this frame is already in the canvas.
  renderCockpit3d();
}

function wire() {
  const on = (id, fn) => { const b = document.getElementById(id); if (b) b.onclick = fn; };
  on('sx-launch', () => launch());
  on('sx-exit', exitToClassic); on('sx-exit2', exitToClassic);
  on('sx-again', () => launch());
  on('sx-area', () => {
    areaSel = AREA_IDS[(AREA_IDS.indexOf(areaSel) + 1) % AREA_IDS.length];
    parkIn(areaSel); showPanel('brief', briefingHtml()); wire();
  });
}

/** The parked Sortie behind the briefing, in the chosen area (not running). */
function parkIn(area) {
  startSortie(URL_SEED !== null ? URL_SEED : randomSeed(), sel, area);
  G.running = false; clearEvents();
  renderIdle();
}

export function bootSortie() {
  if (document.body.classList.contains('sortie')) return;
  document.body.classList.add('sortie');
  sel = shipFromParams(); areaSel = areaFromParams();
  // Put the Classic menu away.
  stopShowcase();
  document.querySelectorAll('.screen').forEach(s => s.classList.add('off'));
  document.body.classList.remove('on-splash');
  ['hud', 'chint'].forEach(id => { const x = $(id); if (x) x.style.display = 'none'; });
  const abort = document.querySelector('#pause-panel [data-action="quitGame"]'); if (abort) abort.textContent = '✕ EXIT SORTIE';
  window.addEventListener('click', interceptActions, true);
  addEventListener('keydown', e => {
    if ((e.key !== 'Enter' && e.key !== ' ') || e.repeat) return;
    if (phase === 'brief' || phase === 'debrief') { e.preventDefault(); launch(); }
  });

  // World, cockpit and loop hooks.
  setClassicEnvironment(false);
  buildSortieEnvironment();
  mountCockpit();
  mountCockpit3d(setInstrumentMode);
  modeHooks.step = PERF ? perfStep : sortieStep; modeHooks.capture = capture; modeHooks.render = render;
  setEventHandler(onSimEvent);

  // A parked Sortie behind the briefing: the cockpit view of an empty arena (not running).
  startSortie(URL_SEED !== null ? URL_SEED : randomSeed(), sel, areaSel);
  G.running = false; clearEvents();
  setAmmoPips(G.maxAmmo);
  G.camera.fov = cockpitFov(innerWidth / innerHeight); G.camera.updateProjectionMatrix();
  renderIdle();
  if (G.renderer.compile) G.renderer.compile(G.scene, G.camera); // the Sortie world's shaders, before launch
  compileCockpit3d();
  showPanel('brief', briefingHtml()); wire();
  requestAnimationFrame(idleLoop);

  // QA hook additions (the page's existing window.__CD__).
  if (window.__CD__) {
    window.__CD__.sortie = {
      launch, restore: restoreSortie, rules: RULES, classicUrl,
      state: () => G.sortie, phase: () => phase, hud: () => ({ ...hudState }), views: sortieViewStats,
      hash: () => stateHash(snapshot(), ['runId']), hold: on => { loopControl.hold = !!on; },
      pause: pauseGame, resume: resumeGame, seed: () => lastSeed, cockpit: cockpitQA, hitFlash, perf: perfInfo, env: backdropInfo, lighting: lightingInfo, world: worldInfo, area: () => ({ ...areaInfo(), zone: zoneQA.status, callouts: zoneQA.callouts.slice() }), areaSel: () => areaSel,
    };
  }
  // Phase 2.3b: on-device frame timing (?perf=1), loaded only when asked for.
  if (PERF) import('./perfProbe.js').then(m => m.startPerfProbe(cockpitQA, () => phase === 'fly' && isLive(), perfInfo));
}
