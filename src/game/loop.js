// Per-frame simulation step.
import * as THREE from 'three';
import { G, isLive } from '../core/state.js';
import { $ } from '../core/utils.js';
import { clock } from '../core/clock.js';
import { updateHUD } from '../ui/hud.js';
import { updateParticles } from '../render/fx.js';
import { syncEntityLights } from '../render/entities.js';
import { moveShip, pulseShipGlow } from './player.js';
import { updateBullets, tickReload, handleFire } from './weapons.js';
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

function gameLoop() {
  const dt = clock.tick(performance.now());

  const ctl = input.player(0);
  moveShip(dt, ctl); handleFire(dt, ctl, input.consumeTaps(0));
  updateBullets(dt); updateEnemies(dt);
  updateParticles(dt); updatePowerups(dt); spawnLogic(dt);
  checkWave(); updateCombo(dt);

  // Regen
  G.energy = Math.min(G.maxEnergy, G.energy + dt * 10);
  G.shield = Math.min(G.maxShield, G.shield + dt * G.sRegen);

  // Timed power-ups and reload
  if (G.rf) { G.rfT -= dt; $('rf-ind').style.display = 'block'; $('rf-fill').style.width = Math.max(0, G.rfT / G.rfMax * 100) + '%'; if (G.rfT <= 0) { G.rf = false; $('rf-ind').style.display = 'none'; } }
  if (G.ds) { G.dsT -= dt; if (G.dsT <= 0) G.ds = false; }
  tickReload(dt);

  pulseShipGlow();

  // Throttled achievement check (once/sec)
  const sec = Math.floor(clock.time);
  if (sec !== G._achSec) { G._achSec = sec; checkAchs(); }

  updateHUD(); camLerp(dt);
  syncEntityLights();
  G.renderer.render(G.scene, G.camera);
}

const _camTarget = new THREE.Vector3();
function camLerp(dt) {
  if (!G.ship) return;
  G.camera.position.lerp(_camTarget.set(G.ship.position.x * .17, G.ship.position.y * .07 + 5.5, 14), dt * 3.5);
  G.camera.lookAt(G.ship.position.x * .07, G.ship.position.y * .04, 0);
}

