// Per-frame simulation step.
import * as THREE from 'three';
import { G, isLive } from '../core/state.js';
import { clock } from '../core/clock.js';
import { updateHUD, rapidFireIndicator } from '../ui/hud.js';
import { updateParticles } from '../render/fx.js';
import { syncEntityLights } from '../render/entities.js';
import { measureSafeZones } from '../render/viewport.js';
import { moveShip, pulseShipGlow } from './player.js';
import { updateBullets, tickReload, handleFire } from './weapons.js';
import { handleAbilities } from './abilities.js';
import { input } from '../input/index.js';
import { updateEnemies } from './enemies.js';
import { updatePowerups } from './powerups.js';
import { spawnLogic, checkWave } from './waves.js';
import { updateCombo, checkAchs } from './scoring.js';

export function resetFrameTiming() { clock.resetFrame(); }

/** Frame hook for the render loop; returns true when it rendered the frame. */
export function frame() {
  input.update();
  if (!isLive()) { input.discardTaps(); return false; }
  gameLoop();
  return true;
}

let lastZoneMeasure = 0;
function gameLoop() {
  const now = performance.now();
  const dt = clock.tick(now);
  step(dt);
  updateHUD(); camLerp(dt);
  // The HUD changes width as the score grows: re-measure the ship's no-fly zones now and then.
  if (now - lastZoneMeasure > 1000) { lastZoneMeasure = now; measureSafeZones(); }
  syncEntityLights();
  G.renderer.render(G.scene, G.camera);
}

/**
 * Advance the simulation by `dt` seconds of game time without rendering
 * (the clock must already have been advanced). The render loop calls it once
 * per frame; the QA hook calls it repeatedly to fast-forward.
 */
export function step(dt) {
  const ctl = input.player(0);
  moveShip(dt, ctl); handleFire(dt, ctl, input.consumeTaps(0));
  handleAbilities(dt, input.consume(0, 'special'), input.consume(0, 'secondary'));
  updateBullets(dt); updateEnemies(dt);
  updateParticles(dt); updatePowerups(dt); spawnLogic(dt);
  checkWave(); updateCombo(dt);

  // Regen
  G.energy = Math.min(G.maxEnergy, G.energy + dt * 10);
  G.shield = Math.min(G.maxShield, G.shield + dt * G.sRegen);

  // Timed power-ups and reload
  if (G.rf) { G.rfT -= dt; if (G.rfT <= 0) G.rf = false; }
  rapidFireIndicator();
  if (G.ds) { G.dsT -= dt; if (G.dsT <= 0) G.ds = false; }
  tickReload(dt);

  pulseShipGlow();

  // Throttled achievement check (once/sec)
  const sec = Math.floor(clock.time);
  if (sec !== G._achSec) { G._achSec = sec; checkAchs(); }
}

/** QA: run up to `seconds` of game time in fixed steps; stops early when play stops being live. */
export function fastForward(seconds, dt = 1 / 60) {
  let t = 0;
  while (t < seconds && isLive()) { clock.advance(dt); step(dt); t += dt; }
  updateHUD();
  return +t.toFixed(3);
}

const _camTarget = new THREE.Vector3();
function camLerp(dt) {
  if (!G.ship) return;
  G.camera.position.lerp(_camTarget.set(G.ship.position.x * .17, G.ship.position.y * .07 + 5.5, 14), dt * 3.5);
  G.camera.lookAt(G.ship.position.x * .07, G.ship.position.y * .04, 0);
}

