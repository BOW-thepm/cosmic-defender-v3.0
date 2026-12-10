// Viewport-aware camera and play bounds.
//
// The original camera used a fixed 70° vertical field of view. On a portrait
// phone that shows only about x = ±3 of the ship's ±12 movement range, so the
// ship could fly off-screen. Two fixes:
//  1. fitCamera() widens the vertical FOV on narrow screens so the horizontal
//     view never drops below MIN_HALF_TAN (landscape/desktop keep exactly 70°).
//  2. clampToView() keeps the ship inside a safe screen rectangle (clear of the
//     HUD at the top and the controls at the bottom), whatever the aspect ratio.
import * as THREE from 'three';
import { G } from '../core/state.js';

export const BASE_FOV = 70;
export const MAX_FOV = 100;
const MIN_HALF_TAN = 0.55;           // tan(horizontal half-FOV) never below this

export function fovFor(aspect) {
  const baseHalfTan = Math.tan(THREE.MathUtils.degToRad(BASE_FOV / 2));
  if (baseHalfTan * aspect >= MIN_HALF_TAN) return BASE_FOV;
  const fov = THREE.MathUtils.radToDeg(2 * Math.atan(MIN_HALF_TAN / aspect));
  return Math.min(MAX_FOV, fov);
}

export function fitCamera(cam = G.camera, w = innerWidth, h = innerHeight) {
  if (!cam) return;
  cam.aspect = w / h;
  cam.fov = fovFor(cam.aspect);
  cam.updateProjectionMatrix();
}

// Safe area in normalised device coordinates (-1..1, y up). Used when the HUD has
// not been measured yet (first frames, or straight after a resize).
export function safeRect(w = innerWidth, h = innerHeight) {
  const portrait = h > w;
  const touch = document.body.classList.contains('touch-ui');
  const top = portrait ? .17 : .2;            // share of the height kept clear for the top HUD
  const bottom = touch ? (portrait ? .26 : .2) : .12;
  const side = .02;
  return { xMin: -1 + side * 2, xMax: 1 - side * 2, yMin: -1 + bottom * 2, yMax: 1 - top * 2 };
}

// Measured screen zones the ship must stay clear of: the top HUD panels and, at the
// bottom, the ammo row and the touch controls. Each zone only limits the ship while the
// ship is horizontally in line with it, so the ship can still fly low between the
// joystick and the fire buttons, and high between the HUD corners.
const TOP_ZONES = '.hud-L, .hud-C, .hud-btns, .hud-R';
const BOTTOM_ZONES = '.ammo-row, #rf-ind, #chint, #tc-fire, #tc-spc, #tc-sec, #tc-stick';
const GAP = 6;                     // px kept between the ship and a zone
let zones = null;

function boxes(sel) {
  return [...document.querySelectorAll(sel)].map(e => e.getBoundingClientRect()).filter(b => b.width > 0 && b.height > 0);
}

/** Measure the HUD and controls. Call when the game starts, on resize and when the control mode changes. */
export function measureSafeZones() {
  if (!document.body.classList.contains('in-game')) { zones = null; return null; }
  const stick = document.getElementById('tc-stick');
  if (stick && stick.classList.contains('active')) return zones; // a thumb is moving it; keep the resting zone
  zones = { w: innerWidth, h: innerHeight, top: boxes(TOP_ZONES), bottom: boxes(BOTTOM_ZONES) };
  return zones;
}
export const safeZones = () => zones;

/** Pixel bounds (top, bottom) for a ship spanning screen x from `l` to `r`, or null if unmeasured. */
export function verticalBounds(l, r, w = innerWidth, h = innerHeight, z = zones) {
  if (!z || z.w !== w || z.h !== h) return null;
  let top = GAP, bottom = h - GAP;
  for (const b of z.top) if (b.right > l && b.left < r) top = Math.max(top, b.bottom + GAP);
  for (const b of z.bottom) if (b.right > l && b.left < r) bottom = Math.min(bottom, b.top - GAP);
  return { top, bottom };
}

const _v = new THREE.Vector3(), _e = new THREE.Vector3();
const _M = new THREE.Matrix4(), _c0 = new THREE.Vector4(), _ca = new THREE.Vector4();
export const SHIP_HALF_W = 2.1, SHIP_HALF_H = .8; // world-space half extents of the player ship
const EPS = 1e-9;

/**
 * Move `pos` along one world axis (x or y, keeping the other two coordinates) so that
 * it projects to normalised screen coordinate `target` on that axis. Solved exactly:
 * along a world line, the projected coordinate is (a + t·b) / (c + t·d).
 */
function solveAxis(pos, cam, axis, target) {
  _M.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
  _c0.set(pos.x, pos.y, pos.z, 1).applyMatrix4(_M);
  _ca.set(axis === 'x' ? 1 : 0, axis === 'y' ? 1 : 0, 0, 0).applyMatrix4(_M);
  const den = _ca[axis] - target * _ca.w;
  if (Math.abs(den) < EPS) return false;
  pos[axis] += (target * _c0.w - _c0[axis]) / den;
  return true;
}

/**
 * Move `pos` (in place) so the whole ship (half extents hw × hh) projects
 * inside the safe area. Returns true if it was moved.
 *
 * A side edge only changes the ship's x and the top/bottom edges only its y.
 * (Phase 1 moved the ship along a camera ray to the clamped screen point; with the
 * angled camera that ray is not level, so holding against a side edge made the ship
 * sink, and holding against the top or bottom pushed it sideways.)
 */
export function clampToView(pos, cam = G.camera, rect = safeRect(), hw = SHIP_HALF_W, hh = SHIP_HALF_H) {
  if (!cam) return false;
  const w = innerWidth, h = innerHeight;
  let moved = false, sideX = 0, sideY = 0;
  // Bounds for the ship where it is now: its on-screen half size, and the vertical
  // limits of the HUD zones it is in line with.
  const measure = () => {
    _v.copy(pos).project(cam);
    const ex = Math.abs(_e.set(pos.x + hw, pos.y, pos.z).project(cam).x - _v.x);
    const ey = Math.abs(_e.set(pos.x, pos.y + hh, pos.z).project(cam).y - _v.y);
    let yMin = rect.yMin, yMax = rect.yMax;
    const vb = verticalBounds((_v.x - ex + 1) / 2 * w, (_v.x + ex + 1) / 2 * w, w, h);
    // Use the measured zones unless they leave too little room for the ship.
    if (vb && (vb.bottom - vb.top) / h * 2 > ey * 2.4) { yMax = 1 - vb.top / h * 2; yMin = 1 - vb.bottom / h * 2; }
    return { x: _v.x, y: _v.y, xMin: rect.xMin + ex, xMax: rect.xMax - ex, yMin: yMin + ey, yMax: yMax - ey };
  };
  // x first (which HUD zones apply depends on x), then y. Moving one axis shifts the
  // other's screen position and the ship's on-screen size slightly (perspective), so a
  // clamped axis is re-aimed at its edge until both settle, in two or three passes.
  for (let pass = 0; pass < 6; pass++) {
    let changed = false, m = measure();
    if (!sideX && (m.x > m.xMax || m.x < m.xMin)) sideX = m.x > m.xMax ? 1 : -1;
    if (sideX) {
      const nx = sideX > 0 ? m.xMax : m.xMin;
      if (Math.abs(nx - m.x) > EPS && solveAxis(pos, cam, 'x', nx)) { changed = true; m = measure(); }
    }
    if (!sideY && (m.y > m.yMax || m.y < m.yMin)) sideY = m.y > m.yMax ? 1 : -1;
    if (sideY) {
      const ny = sideY > 0 ? m.yMax : m.yMin;
      if (Math.abs(ny - m.y) > EPS && solveAxis(pos, cam, 'y', ny)) changed = true;
    }
    if (!changed) break;
    moved = true;
  }
  return moved;
}
