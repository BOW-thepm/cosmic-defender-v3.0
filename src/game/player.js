// Player ship: mesh lifecycle, movement, engine trail and damage intake.
import { G } from '../core/state.js';
import { clock } from '../core/clock.js';
import { SHIPS } from '../data/ships.js';
import { createShipMesh } from '../render/meshes/ships.js';
import { trailPuff } from '../render/fx.js';
import { playSFX } from '../audio/audio.js';
import { screenFlash } from '../ui/overlays.js';
import { gameOver } from './lifecycle.js';
import { clampToView } from '../render/viewport.js';

const DRAG_WORLD = 16;
const shipCache = new Map(); // one mesh per ship, built once and reused across runs

export function buildShip(idx) {
  removeShip();
  let g = shipCache.get(idx);
  if (!g) { g = createShipMesh(idx); shipCache.set(idx, g); }
  g.position.set(0, 0, 5); g.rotation.set(0, 0, 0);
  G.ship = g; G.scene.add(g);
}

export function removeShip() {
  if (G.ship) { G.scene.remove(G.ship); G.ship = null; }
}

/**
 * Move the ship from a ControlState (see input/InputManager.js).
 * Digital keys give moveX/moveY of exactly ±1, which reproduces the original
 * movement; analog sticks scale it. Pointer steering keeps its original nudge.
 */
export function moveShip(dt, ctl) {
  if (!G.ship || dt === 0) return;
  const spd = SHIPS[G.sel].mv * G.spdBonus * 9 * dt;
  const p = G.ship.position;
  p.x += ctl.moveX * spd;
  p.y += ctl.moveY * spd * .65;
  // Gentle mouse/touch steering nudge
  p.x += ctl.steerX * spd * .18; p.y += ctl.steerY * spd * .14;
  // Drag-to-steer (touch): the ship follows the finger. Displacement is in screen
  // heights; map one screen height to the visible play height (~16 world units).
  const dragX = ctl.dragX || 0;
  if (ctl.dragX || ctl.dragY) { p.x += ctl.dragX * DRAG_WORLD; p.y += ctl.dragY * DRAG_WORLD; ctl.dragX = 0; ctl.dragY = 0; }
  p.x = Math.max(-12, Math.min(12, p.x));
  p.y = Math.max(-5, Math.min(6.5, p.y));
  clampToView(p); // never off-screen or under the HUD/controls, on any screen shape
  // Bank on horizontal movement
  const bank = -Math.max(-1, Math.min(1, ctl.moveX + dragX / Math.max(dt, 1e-3) * .25)) * .36;
  G.ship.rotation.z += (bank - G.ship.rotation.z) * dt * 7;
  G.ship.rotation.x = -.28 + Math.sin(clock.ms * .0009) * .04;
  G.ship.rotation.y = 0;
  if (Math.random() < .5) trail();
}

function trail() {
  const col = SHIPS[G.sel].col, p = G.ship.position;
  [-0.68, 0, .68].forEach(ox => trailPuff(p.x + ox, p.y, p.z + .97, col));
}

export function pulseShipGlow() {
  const l = G.ship && G.ship.userData.glow;
  if (l) l.intensity = 2.2 + Math.sin(clock.ms * .0045) * .5;
}

export function takeDmg(amt) {
  G._flawless = false;
  if (G.shield > 0) G.shield = Math.max(0, G.shield - amt * .72);
  else { G.hp = Math.max(0, G.hp - amt); screenFlash(); }
  playSFX('hit');
  if (G.hp <= 0) gameOver();
}
