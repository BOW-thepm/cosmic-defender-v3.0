// InputManager — merges every input device into one ControlState per player.
//
// The game never reads devices directly. Each frame it asks for
// `input.player(slot)` and gets the same shape regardless of where the input
// came from:
//
//   moveX, moveY   -1..1  direct movement (keys, gamepad stick, phone stick)
//   steerX, steerY -1..1  pointer steering nudge (mouse / touch position)
//   fireHeld       bool   a fire control is held (auto-repeat)
//   fireTaps       int    discrete fire presses since the game last consumed them
//
// Sources are bound to a player slot. Single-player binds everything to slot 0;
// co-op only needs `assign(source, 1)` for the second player's device. Discrete
// commands (pause, guide, music) are emitted as actions with the slot attached.
export const MAX_PLAYERS = 2;

export function createControlState() {
  return { moveX: 0, moveY: 0, steerX: 0, steerY: 0, fireHeld: false, fireTaps: 0 };
}

const clamp1 = v => (v > 1 ? 1 : v < -1 ? -1 : v);

export class InputManager {
  constructor({ players = MAX_PLAYERS } = {}) {
    this.players = Array.from({ length: players }, createControlState);
    this.sources = [];
    this._listeners = new Map();
  }

  // ── sources ──
  add(source, slot = 0) {
    source.slot = slot;
    source.manager = this;
    this.sources.push(source);
    if (source.attach) source.attach(this);
    return source;
  }

  remove(source) {
    const i = this.sources.indexOf(source);
    if (i < 0) return;
    this.sources.splice(i, 1);
    if (source.detach) source.detach();
    source.manager = null;
  }

  assign(source, slot) {
    if (slot < 0 || slot >= this.players.length) throw new RangeError('bad player slot ' + slot);
    source.slot = slot;
  }

  get(name) { return this.sources.find(s => s.name === name); }

  // ── per-frame ──
  /** Poll devices and rebuild continuous controls. Call once per frame, live or not. */
  update(nowMs = (typeof performance !== 'undefined' ? performance.now() : Date.now())) {
    for (const p of this.players) { p.moveX = 0; p.moveY = 0; p.fireHeld = false; }
    for (const s of this.sources) {
      const p = this.players[s.slot];
      if (p && s.contribute) s.contribute(p, nowMs);
    }
    for (const p of this.players) { p.moveX = clamp1(p.moveX); p.moveY = clamp1(p.moveY); }
  }

  player(slot = 0) { return this.players[slot]; }

  /** Take the pending fire presses for a player (resets the counter). */
  consumeTaps(slot = 0) {
    const p = this.players[slot]; const n = p.fireTaps; p.fireTaps = 0; return n;
  }

  /** Drop presses made while gameplay is not live (menus, pause, level-up). */
  discardTaps() { for (const p of this.players) p.fireTaps = 0; }

  /** Release everything held (e.g. window lost focus). */
  releaseAll() {
    for (const s of this.sources) if (s.release) s.release();
    for (const p of this.players) { p.moveX = 0; p.moveY = 0; p.fireHeld = false; }
  }

  // ── called by sources ──
  tap(slot) { const p = this.players[slot]; if (p) p.fireTaps++; }
  setSteer(slot, x, y) { const p = this.players[slot]; if (p) { p.steerX = clamp1(x); p.steerY = clamp1(y); } }

  // ── actions ──
  on(action, fn) {
    if (!this._listeners.has(action)) this._listeners.set(action, new Set());
    this._listeners.get(action).add(fn);
    return () => this._listeners.get(action).delete(fn);
  }

  emit(action, slot = 0) {
    const set = this._listeners.get(action);
    if (set) for (const fn of set) fn(slot);
  }
}
