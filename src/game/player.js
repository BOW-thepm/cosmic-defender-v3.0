// Player ship: state, movement and damage intake. The ship's mesh, glow and
// engine trail are presentation (render/present.js).
import * as THREE from 'three';
import { G } from '../core/state.js';
import { SHIPS } from '../data/ships.js';
import { playSFX } from '../audio/audio.js';
import { screenFlash } from '../ui/overlays.js';
import { gameOver } from './lifecycle.js';
import { clampToView } from '../render/viewport.js';

const DRAG_WORLD = 16;
/** Counts ticks where the on-screen clamp moved the ship (QA: the only viewport-dependent rule). */
export const clampStats = { moved: 0 };

/** Create the ship's state record (position in world units, bank angle). */
export function buildShip() {
  G.ship = { pos: new THREE.Vector3(0, 0, 5), rz: 0 };
}

export function removeShip() { G.ship = null; }

// The camera rig is part of the simulation (G.cam) because the on-screen clamp
// projects through it: a restored mission must clamp exactly as the original.
const simCam = new THREE.PerspectiveCamera(70, 1, .1, 700);
function clampCamera() {
  const c = G.camera, s = G.ship.pos;
  if (!c) return null;
  simCam.fov = c.fov; simCam.aspect = c.aspect; simCam.near = c.near; simCam.far = c.far;
  simCam.updateProjectionMatrix();
  simCam.position.set(G.cam.x, G.cam.y, G.cam.z);
  simCam.lookAt(s.x * .07, s.y * .04, 0);
  simCam.updateMatrixWorld();
  return simCam;
}

/** Camera follow, advanced once per tick (the renderer interpolates it). */
export function stepCamera(dt) {
  if (!G.ship) return;
  const s = G.ship.pos, k = Math.min(1, dt * 3.5), c = G.cam;
  c.x += (s.x * .17 - c.x) * k; c.y += (s.y * .07 + 5.5 - c.y) * k; c.z += (14 - c.z) * k;
}

/**
 * Move the ship from one tick's input (see sim/tickInput.js).
 * Digital keys give mx/my of exactly ±1, which reproduces the original
 * movement; analog sticks scale it. Pointer steering keeps its original nudge.
 */
export function moveShip(dt, inp) {
  if (!G.ship || dt === 0) return;
  const spd = SHIPS[G.sel].mv * G.spdBonus * 9 * dt;
  const p = G.ship.pos;
  p.x += inp.mx * spd;
  p.y += inp.my * spd * .65;
  // Gentle mouse/touch steering nudge
  p.x += inp.sx * spd * .18; p.y += inp.sy * spd * .14;
  // Drag-to-steer (touch): one screen height maps to the visible play height (~16 world units).
  if (inp.dx || inp.dy) { p.x += inp.dx * DRAG_WORLD; p.y += inp.dy * DRAG_WORLD; }
  p.x = Math.max(-12, Math.min(12, p.x));
  p.y = Math.max(-5, Math.min(6.5, p.y));
  const cam = clampCamera();
  if (cam && clampToView(p, cam)) clampStats.moved++; // never off-screen or under the HUD/controls, on any screen shape
  // Bank on horizontal movement
  const bank = -Math.max(-1, Math.min(1, inp.mx + (inp.dx || 0) / Math.max(dt, 1e-3) * .25)) * .36;
  G.ship.rz += (bank - G.ship.rz) * dt * 7;
}

export function takeDmg(amt) {
  G._flawless = false;
  if (G.shield > 0) G.shield = Math.max(0, G.shield - amt * .72);
  else { G.hp = Math.max(0, G.hp - amt); screenFlash(); }
  playSFX('hit');
  if (G.hp <= 0) gameOver();
}
