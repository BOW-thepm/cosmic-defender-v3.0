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

// Safe area in normalised device coordinates (-1..1, y up).
export function safeRect(w = innerWidth, h = innerHeight) {
  const portrait = h > w;
  const touch = document.body.classList.contains('touch-ui');
  const top = portrait ? .17 : .2;            // share of the height kept clear for the top HUD
  const bottom = touch ? (portrait ? .26 : .2) : .12;
  const side = .02;
  return { xMin: -1 + side * 2, xMax: 1 - side * 2, yMin: -1 + bottom * 2, yMax: 1 - top * 2 };
}

const _v = new THREE.Vector3(), _e = new THREE.Vector3(), _dir = new THREE.Vector3();
export const SHIP_HALF_W = 2.1, SHIP_HALF_H = .8; // world-space half extents of the player ship

/**
 * Move `pos` (in place) so the whole ship (half extents hw × hh) projects
 * inside the safe rectangle. Returns true if it was moved.
 */
export function clampToView(pos, cam = G.camera, rect = safeRect(), hw = SHIP_HALF_W, hh = SHIP_HALF_H) {
  if (!cam) return false;
  _v.copy(pos).project(cam);
  const ex = Math.abs(_e.set(pos.x + hw, pos.y, pos.z).project(cam).x - _v.x);
  const ey = Math.abs(_e.set(pos.x, pos.y + hh, pos.z).project(cam).y - _v.y);
  const nx = Math.max(rect.xMin + ex, Math.min(rect.xMax - ex, _v.x));
  const ny = Math.max(rect.yMin + ey, Math.min(rect.yMax - ey, _v.y));
  if (nx === _v.x && ny === _v.y) return false;
  // Cast a ray through the clamped screen point and intersect it with the ship's depth plane.
  _dir.set(nx, ny, .5).unproject(cam).sub(cam.position).normalize();
  if (Math.abs(_dir.z) < 1e-6) return false;
  const t = (pos.z - cam.position.z) / _dir.z;
  pos.x = cam.position.x + _dir.x * t;
  pos.y = cam.position.y + _dir.y * t;
  return true;
}
