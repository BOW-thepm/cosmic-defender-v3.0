// Simulation time (Phase 2.0, D5): a fixed 60 Hz tick counter.
//
// Gameplay never reads the wall clock. Time is G.tick / TICK_HZ seconds of
// mission time; it only advances inside step(), so it stops while paused, in
// menus and during the level-up choice, and a restored mission resumes on
// exactly the same tick.
export const TICK_HZ = 60;
export const STEP = 1 / TICK_HZ;
/** At most this many ticks are simulated per rendered frame; time beyond that is dropped (no spiral of death). */
export const MAX_STEPS_PER_FRAME = 5;
/** Longest real-time gap a single frame may contribute (tab switches, debugger pauses). */
export const MAX_FRAME_GAP = 0.25;

/** Fixed-step accumulator. advance() returns how many ticks to run this frame; alpha() is the render interpolation factor. */
export class FixedStepper {
  constructor(step = STEP, maxSteps = MAX_STEPS_PER_FRAME) { this.step = step; this.maxSteps = maxSteps; this.reset(); }
  reset() { this.acc = 0; this.last = 0; this.dropped = 0; }
  /** Forget the previous timestamp so the next frame contributes no time (after pause, menus, restore). */
  resetFrame() { this.last = 0; this.acc = 0; }
  advance(nowMs) {
    const gap = this.last === 0 ? 0 : Math.min(Math.max(0, (nowMs - this.last) / 1000), MAX_FRAME_GAP);
    this.last = nowMs;
    this.acc += gap;
    let n = Math.floor(this.acc / this.step + 1e-9);
    if (n > this.maxSteps) { this.dropped += (n - this.maxSteps) * this.step; n = this.maxSteps; this.acc = 0; }
    else this.acc = Math.max(0, this.acc - n * this.step);
    return n;
  }
  alpha() { return Math.min(1, this.acc / this.step); }
}
