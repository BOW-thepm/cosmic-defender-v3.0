// Named, serialisable timers on simulation time (Phase 2.0, D5).
//
// A timer is plain data: { name, at (tick), seq, arg }. Handlers are
// registered by name in code, so a snapshot can carry pending timers and a
// restored mission fires them on the same tick. Ties fire in scheduling order.
import { G } from '../core/state.js';
import { TICK_HZ } from './time.js';

const handlers = new Map();

export function onTimer(name, fn) { handlers.set(name, fn); }

export function schedule(name, seconds, arg = null) {
  const t = { name, at: G.tick + Math.round(seconds * TICK_HZ), seq: G.timerSeq++, arg };
  G.timers.push(t);
  return t;
}

export function cancelTimers(name) { G.timers = G.timers.filter(t => t.name !== name); }

/** Fire every timer due at or before the current tick. */
export function runTimers() {
  if (!G.timers.length) return;
  const due = G.timers.filter(t => t.at <= G.tick);
  if (!due.length) return;
  G.timers = G.timers.filter(t => t.at > G.tick);
  due.sort((a, b) => a.at - b.at || a.seq - b.seq);
  for (const t of due) { const h = handlers.get(t.name); if (h) h(t.arg); }
}

export const timerNames = () => [...handlers.keys()];
