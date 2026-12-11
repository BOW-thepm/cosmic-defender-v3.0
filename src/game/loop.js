// Fixed-step game loop (Phase 2.0, D5).
//
// The simulation advances in fixed 1/60 s ticks, independent of the display's
// refresh rate. Each rendered frame:
//   1. input is sampled once (sim/tickInput.js);
//   2. the accumulator decides how many ticks to run (0 on a 120 Hz frame
//      between ticks, 1 normally, at most MAX_STEPS_PER_FRAME when the device
//      falls behind; time beyond that is dropped so it can never spiral);
//   3. each tick runs step() in a fixed order;
//   4. presentation interpolates between the last two ticks and renders.
// step() reads only SessionState and one TickInput, so the same snapshot and
// the same inputs give the same mission on any device.
import { G, isLive } from '../core/state.js';
import { updateHUD, rapidFireIndicator } from '../ui/hud.js';
import { updateParticles } from '../render/fx.js';
import { present, capturePrev, resetInterpolation } from '../render/present.js';
import { measureSafeZones } from '../render/viewport.js';
import { moveShip, stepCamera } from './player.js';
import { updateBullets, tickReload, handleFire } from './weapons.js';
import { handleAbilities } from './abilities.js';
import { input } from '../input/index.js';
import { updateEnemies } from './enemies.js';
import { updatePowerups } from './powerups.js';
import { spawnLogic, checkWave } from './waves.js';
import { updateCombo, renderCombo, checkAchs } from './scoring.js';
import { STEP, FixedStepper } from '../sim/time.js';
import { runTimers } from '../sim/timers.js';
import { sampleInput, emptyInput } from '../sim/tickInput.js';

export const stepper = new FixedStepper();
/** QA/handoff: while held, frames keep rendering but no ticks run (the mission is frozen exactly). */
export const loopControl = { hold: false };
const tickIn = emptyInput();

/**
 * Phase 2.2b: a second game mode (the hidden Sortie prototype) plugs in here. The hooks are
 * only set by the Sortie entry (src/sortie/boot.js) and only used while G.sortie is set, so
 * Classic runs exactly the code it ran before (tests/e2e/classicHash.mjs checks this).
 *   step(inp)                  replaces step()'s body;
 *   capture()                  replaces capturePrev() before each tick;
 *   render(alpha, ran, dt)     replaces the HUD/present part of the frame.
 */
export const modeHooks = { step: null, capture: null, render: null };

export function resetFrameTiming() { stepper.resetFrame(); }

/** Frame hook for the render loop; returns true when it rendered the frame. */
export function frame() {
  input.update();
  if (!isLive()) { input.discardTaps(); stepper.resetFrame(); return false; }
  gameLoop();
  return true;
}

let lastZoneMeasure = 0, lastFrame = 0;
function gameLoop() {
  const now = performance.now();
  const n = loopControl.hold ? (stepper.resetFrame(), 0) : stepper.advance(now);
  let ran = 0;
  const mode = G.sortie && modeHooks.render ? modeHooks : null;
  for (let i = 0; i < n && isLive(); i++) {
    if (mode) mode.capture(); else capturePrev();
    step(sampleInput(input, 0, i === 0, tickIn));
    ran++;
  }
  const frameDt = lastFrame ? Math.min((now - lastFrame) / 1000, .1) : 0; lastFrame = now;
  updateParticles(frameDt);
  if (mode) { mode.render(loopControl.hold ? 1 : stepper.alpha(), ran, frameDt); G.renderer.render(G.scene, G.camera); return; }
  updateHUD(); rapidFireIndicator(); renderCombo();
  // The HUD changes width as the score grows: re-measure the ship's no-fly zones now and then.
  if (now - lastZoneMeasure > 1000) { lastZoneMeasure = now; measureSafeZones(); }
  present(loopControl.hold ? 1 : stepper.alpha(), ran);
  G.renderer.render(G.scene, G.camera);
}

/**
 * One simulation tick (1/60 s) with one tick of input. The order is fixed:
 * clock and timers, player, weapons, abilities, bullets, enemies, power-ups,
 * spawning, wave state, combo, regeneration, timed effects, camera, medals.
 * Within each list, entities update from last to first, as in the original.
 */
export function step(inp = emptyInput()) {
  if (G.sortie && modeHooks.step) return modeHooks.step(inp);
  const dt = STEP;
  G.tick++;
  runTimers();
  moveShip(dt, inp); handleFire(dt, inp);
  handleAbilities(dt, inp.spc, inp.sec);
  updateBullets(dt); updateEnemies(dt);
  updatePowerups(dt); spawnLogic(dt);
  checkWave(); updateCombo(dt);

  // Regen
  G.energy = Math.min(G.maxEnergy, G.energy + dt * 10);
  G.shield = Math.min(G.maxShield, G.shield + dt * G.sRegen);

  // Timed power-ups and reload
  if (G.rf) { G.rfT -= dt; if (G.rfT <= 0) G.rf = false; }
  if (G.ds) { G.dsT -= dt; if (G.dsT <= 0) G.ds = false; }
  tickReload(dt);
  stepCamera(dt);

  // Throttled achievement check (once per second of mission time)
  const sec = Math.floor(G.tick / 60);
  if (sec !== G._achSec) { G._achSec = sec; checkAchs(); }
}

/** Run ticks with no rendering while play stays live. inputs: one TickInput, or a function (tickIndex) => TickInput. Returns ticks run. */
export function runTicks(count, inputs = null) {
  let n = 0;
  const fixed = inputs && typeof inputs !== 'function' ? inputs : null;
  while (n < count && isLive()) {
    step(fixed || (inputs ? inputs(n) : emptyInput()));
    n++;
  }
  resetInterpolation();
  return n;
}

/** QA: run up to `seconds` of game time in fixed ticks; stops early when play stops being live. Returns seconds run. */
export function fastForward(seconds) {
  const n = runTicks(Math.round(seconds * 60));
  updateHUD();
  return +(n * STEP).toFixed(3);
}
