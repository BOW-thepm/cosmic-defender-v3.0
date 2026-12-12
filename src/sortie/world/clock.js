// World clock (Phase 2.3c-3, presentation only).
//
// Ambient motion in a world (planet rotation, cloud drift, moon orbits, traffic, refinery
// activity) is a pure function of this clock. The clock is mission time, read from the
// simulation's tick counter, plus the world's epoch. So:
//   • the same tick always shows the same world (a restored mission matches the live one);
//   • pausing the mission freezes the world with it;
//   • nothing here writes to the simulation.
// Between ticks the renderer passes the interpolation fraction, so motion stays smooth at any
// frame rate without adding state.
import { G } from '../../core/state.js';
import { STEP } from '../../sim/time.js';

/** World time in seconds for this frame: epoch + mission time (+ the fraction of a tick when live). */
export function worldTime(world, alpha = 1) {
  const tick = G.tick || 0;
  const frac = alpha >= 0 && alpha < 1 && tick > 0 ? alpha - 1 : 0;
  return (world.epoch || 0) + (tick + frac) * STEP;
}
