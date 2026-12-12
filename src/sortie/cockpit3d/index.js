// Phase 2.3b: the 3D cockpit pass (presentation only; never writes to the simulation).
//
// The cockpit has its own scene and camera (the eye at the origin, the world camera's field of view)
// and is drawn after the world into the same frame: depth is cleared first, so the world can never cut
// into the cockpit, and the head-up glass (the DOM symbology canvas) stays above both. Its one
// directional light is the world's key light turned into the eye's frame each frame, so turning towards
// the star lights the panel. The shell is fixed to the eye: banking and hit shake move the world, never
// the cockpit, so reduced motion needs nothing extra here.
import * as THREE from 'three';
import { G } from '../../core/state.js';
import { SHIPS } from '../../data/ships.js';
import { settings } from '../../core/settings.js';
import { quality, qualityForced, MIN_DPR } from '../../render/quality.js';
import { cockpitSpec, REQUIRED_VALUES, LIMITS } from './specs.js';
import { pickMode, controlZones } from './layout.js';
import { buildShell, disposeShell } from './shell.js';
import { createDisplays, PAGE_SHOWS, textColours, BG } from './displays.js';
import { SUN } from '../lighting.js';

const KEY = SUN;   // 2.3c-2: the cockpit's key light comes from the Sortie sun (sortie/lighting.js)
const params = new URLSearchParams(location.search);
let scene = null, cam = null, light = null, shell = null, displays = null, sigLast = '', onLayout = null;
let floorSince = 0, lowPower = false, lampSig = '';
const state = { mode: null, ship: null, info: null };

function override() {
  const u = params.get('cockpit') === 'on' ? 'auto' : params.get('cockpit');
  return ['full', 'minimal', 'helmet', 'auto'].includes(u) ? u : (settings.cockpitDetail || 'auto');
}
// Comparison modes (URL only, for on-device A/B timing; the default experience is unchanged):
//   ?cockpit=on      the approved 3D cockpit (same as no parameter, or auto)
//   ?cockpit=off     no cockpit at all: no 3D pass and no canopy; same vignette and DOM instruments as on
//   ?cockpit=legacy  the Phase 2.2b 2D SVG canopy, kept for reference; no 3D pass
const BARE = params.get('cockpit') === 'off', LEGACY = params.get('cockpit') === 'legacy', OFF = BARE || LEGACY;

/** Create the cockpit scene (once). `layoutChanged(mode)` is told whenever the layout mode changes. */
export function mountCockpit3d(layoutChanged) {
  if (scene) return;
  onLayout = layoutChanged || null;
  if (OFF) {
    state.mode = LEGACY ? 'legacy' : 'off'; scene = new THREE.Scene(); cam = new THREE.PerspectiveCamera(); light = new THREE.DirectionalLight();
    if (BARE && onLayout) onLayout('off'); // hides the SVG canopy (cockpit.js setInstrumentMode); legacy keeps it
    return;
  }
  scene = new THREE.Scene();
  cam = new THREE.PerspectiveCamera(70, 1, .01, 10);
  light = new THREE.DirectionalLight(0xffe2c0, .85);
  scene.add(light, new THREE.AmbientLight(0x6f84a0, .38));
  relayout(true);
}

function relayout(force = false) {
  const w = innerWidth, h = innerHeight, touch = document.body.classList.contains('touch-ui');
  const ship = SHIPS[G.sel] ? SHIPS[G.sel].id : 'viper', tier = quality().name;
  const mode = pickMode({ w, h, touch, override: override(), lowPower });
  const fov = G.camera.fov, aspect = w / h;
  const sig = [w, h, touch, ship, mode, fov.toFixed(3), tier, document.body.classList.contains('in-game')].join('|');
  if (!force && sig === sigLast) return false;
  sigLast = sig;
  if (shell) { scene.remove(shell.group); disposeShell(shell); }
  if (displays) displays.dispose();
  const spec = cockpitSpec(ship);
  shell = buildShell(spec, { mode, fov, aspect, w, h, zones: controlZones(w, h, touch), tier });
  displays = createDisplays(shell, spec, tier);
  scene.add(shell.group);
  cam.fov = fov; cam.aspect = aspect; cam.updateProjectionMatrix();
  lampSig = '';
  const changed = state.mode !== mode;
  state.mode = mode; state.ship = ship; state.info = shell.info;
  if (G.sortie && G.ship) displays.update(performance.now(), { x: G.ship.pos.x, z: G.ship.pos.z, h: G.sortie.flight.heading }, true);
  if (changed && onLayout) onLayout(mode);
  return true;
}

/** Compile the cockpit's shaders now (boot), so the first frame never stalls. */
export function compileCockpit3d() {
  if (!OFF && scene && G.renderer.compile) G.renderer.compile(scene, cam);
}

/** Annunciator lamps: hull (left), reload (centre), shield (right); the rest show the accent. Recoloured only on change. */
function lamps(spec) {
  const L = shell.lamps; if (L.start < 0 || !L.count) return;
  const hullLow = G.hp / (G.maxHp || 1) < .3, shLow = G.shield / (G.maxShield || 1) < .3, rel = !!G.reloading;
  const sig = `${hullLow}${shLow}${rel}`; if (sig === lampSig) return; lampSig = sig;
  const n = spec.lamps, per = L.count / n, attr = L.geo.attributes.color, c = new THREE.Color();
  for (let k = 0; k < n; k++) {
    const kind = k === 0 ? (hullLow ? '#ff5a4f' : '#4fd6a6') : k === n - 1 ? (shLow ? '#f0a94a' : '#5fc8ff') : k === (n >> 1) && rel ? '#f0a94a' : spec.accent;
    c.set(kind);
    for (let v = 0; v < per; v++) attr.setXYZ(L.start + k * per + v, c.r, c.g, c.b);
  }
  attr.needsUpdate = true;
}

/** Per frame, after the world has been drawn into the canvas. */
export function renderCockpit3d(now = performance.now()) {
  if (OFF || !scene || !G.renderer || !G.camera) return;
  const r = G.renderer;
  // Auto layout steps down from full to minimal after 10 s at the governor's lowest resolution.
  if (!qualityForced()) {
    if (r.getPixelRatio() <= MIN_DPR + 1e-3) { if (!floorSince) floorSince = now; else if (now - floorSince > 10000 && !lowPower) lowPower = true; }
    else floorSince = 0;
  }
  if (Math.abs(cam.fov - G.camera.fov) > .01) sigLast = '';
  relayout();
  if (G.sortie && G.ship) {
    const pose = { x: G.ship.pos.x, z: G.ship.pos.z, h: G.sortie.flight.heading };
    displays.update(now, pose);
    lamps(cockpitSpec(state.ship));
  }
  light.position.copy(KEY).transformDirection(G.camera.matrixWorldInverse);
  const ac = r.autoClear, ar = r.info.autoReset;
  r.autoClear = false; r.info.autoReset = false;
  r.clearDepth();
  r.render(scene, cam);
  r.autoClear = ac; r.info.autoReset = ar;
}

export const cockpitMode = () => state.mode;

// ── QA (tests/e2e/cockpit.mjs) ──

const lum = hex => { const c = new THREE.Color(hex); const f = v => (v <= .03928 ? v / 12.92 : Math.pow((v + .055) / 1.055, 2.4)); return .2126 * f(c.r) + .7152 * f(c.g) + .0722 * f(c.b); };
const contrast = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + .05) / (Math.min(x, y) + .05); };

/**
 * Render the cockpit alone (flat white on black) into a small target and return a coverage mask:
 * { w, h, scale, rows: string[] } where '#' marks covered cells (each cell = scale CSS px).
 */
function coverage(scale = 4) {
  const r = G.renderer, w = Math.ceil(innerWidth / scale), h = Math.ceil(innerHeight / scale);
  const rt = new THREE.WebGLRenderTarget(w, h);
  const white = new THREE.MeshBasicMaterial({ color: 0xffffff });
  const prevBg = scene.background, prevOverride = scene.overrideMaterial, prevTarget = r.getRenderTarget();
  scene.background = new THREE.Color(0x000000); scene.overrideMaterial = white;
  r.setRenderTarget(rt); r.clear(); r.render(scene, cam);
  const px = new Uint8Array(w * h * 4); r.readRenderTargetPixels(rt, 0, 0, w, h, px);
  r.setRenderTarget(prevTarget); scene.background = prevBg; scene.overrideMaterial = prevOverride;
  rt.dispose(); white.dispose();
  const rows = [];
  for (let y = h - 1; y >= 0; y--) { let s = ''; for (let x = 0; x < w; x++) s += px[(y * w + x) * 4] > 127 ? '#' : '.'; rows.push(s); }
  return { w, h, scale, rows };
}

export const cockpitQA = {
  mode: () => state.mode,
  info: () => ({ ...state.info, ship: state.ship, override: override(), lowPower }),
  stats: () => (displays ? { ...displays.stats, pages: displays.slots.map(s => s.kind) } : null),
  calls: () => (shell ? shell.group.children.filter(o => o.isMesh).length : 0),
  off: () => OFF, legacy: () => LEGACY,
  displays: () => (shell ? shell.displays.map(d => ({ page: d.page, x: d.x, y: d.y, w: d.w, h: d.h })) : []),
  coverage,
  /** What a ship's three pages show, and whether that covers every required value. */
  shows: id => { const spec = cockpitSpec(id), have = new Set(spec.pages.flatMap(p => PAGE_SHOWS[p] || [])); return { pages: spec.pages, missing: REQUIRED_VALUES.filter(v => !have.has(v)) }; },
  /** Lowest text contrast on a ship's displays. */
  contrast: id => Math.min(...textColours(cockpitSpec(id).accent).map(c => contrast(c, BG))),
  /** Repaint the displays now (tests). */
  repaint: () => { if (displays && G.sortie) displays.update(performance.now(), { x: G.ship.pos.x, z: G.ship.pos.z, h: G.sortie.flight.heading }, true); },
  light: () => light.position.toArray().map(v => +v.toFixed(3)),
  limits: LIMITS,
  scene: () => scene, camera: () => cam,
};
