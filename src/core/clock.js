// GameClock — simulation time that only advances while gameplay is live.
//
// The render loop keeps running in menus and while paused, but the clock only
// ticks inside the gameplay step, so anything measured or scheduled on it
// (cooldowns, enemy motion, the level-up delay, boss warnings) freezes on pause
// and resumes exactly where it left off. reset() also drops pending timers, so
// a restarted run can never inherit callbacks from the previous one.
export const MAX_STEP = 0.05; // seconds; same frame-time cap as the original loop

export class GameClock {
  constructor() { this.reset(); }

  /** Start a new run: time 0, no pending timers. */
  reset() {
    this.time = 0;
    this._last = 0;
    this._timers = [];
    this._nextId = 1;
  }

  /** Forget the last frame timestamp so the next tick yields dt = 0 (after pause, menus, level-up). */
  resetFrame() { this._last = 0; }

  /** Game time in milliseconds. */
  get ms() { return this.time * 1000; }

  /** Advance by the real time elapsed since the previous tick (capped) and fire due timers. Returns dt in seconds. */
  tick(nowMs) {
    const dt = this._last === 0 ? 0 : Math.min((nowMs - this._last) / 1000, MAX_STEP);
    this._last = nowMs;
    this.advance(dt);
    return dt;
  }

  /** Advance by an explicit amount (used by tick and by tests). */
  advance(dt) {
    this.time += dt;
    if (!this._timers.length) return;
    const due = this._timers.filter(t => t.at <= this.time).sort((a, b) => a.at - b.at || a.id - b.id);
    if (!due.length) return;
    this._timers = this._timers.filter(t => t.at > this.time);
    for (const t of due) t.fn();
  }

  /** Run fn after `seconds` of game time. Returns an id for cancel(). */
  after(seconds, fn) {
    const id = this._nextId++;
    this._timers.push({ id, at: this.time + seconds, fn });
    return id;
  }

  cancel(id) { this._timers = this._timers.filter(t => t.id !== id); }

  get pending() { return this._timers.length; }
}

export const clock = new GameClock();
