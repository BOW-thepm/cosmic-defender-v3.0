// Cosmetic events from the Sortie tick to presentation (Phase 2.2b): shots, hits, kills, damage
// direction, waves. Not part of the SessionState (never snapshotted or hashed): the tick only
// appends, the render frame drains. Bounded, so ticks run without rendering cannot grow it.
const queue = [];
const LIMIT = 256;

export function emit(type, data = {}) { if (queue.length < LIMIT) queue.push({ type, ...data }); }

/** Hand every queued event to `fn` in order, then empty the queue. */
export function drain(fn) {
  const n = queue.length;
  for (let i = 0; i < n; i++) fn(queue[i]);
  queue.splice(0, n);
}

export function clearEvents() { queue.length = 0; }
