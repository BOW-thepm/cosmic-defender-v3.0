// Player ship: mesh lifecycle, movement, engine trail and damage intake.
import { G } from '../core/state.js';
import { clock } from '../core/clock.js';
import { SHIPS } from '../data/ships.js';
import { createShipMesh } from '../render/meshes/ships.js';
import { trailPuff } from '../render/fx.js';
import { playSFX } from '../audio/audio.js';
import { screenFlash } from '../ui/overlays.js';
import { keys } from '../input/legacy.js';
import { gameOver } from './lifecycle.js';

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

export function moveShip(dt) {
  if (!G.ship || dt === 0) return;
  const spd = SHIPS[G.sel].mv * G.spdBonus * 9 * dt;
  const p = G.ship.position;
  const L = keys['ArrowLeft'] || keys['a'] || keys['A'], R = keys['ArrowRight'] || keys['d'] || keys['D'];
  if (L) p.x -= spd;
  if (R) p.x += spd;
  if (keys['ArrowUp'] || keys['w'] || keys['W']) p.y += spd * .65;
  if (keys['ArrowDown'] || keys['s'] || keys['S']) p.y -= spd * .65;
  // Gentle mouse/touch steering nudge
  p.x += G.mx * spd * .18; p.y += G.my * spd * .14;
  p.x = Math.max(-12, Math.min(12, p.x));
  p.y = Math.max(-5, Math.min(6.5, p.y));
  // Bank on horizontal movement
  const bank = L ? .36 : R ? -.36 : 0;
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
