// Seeded, serialisable random numbers for gameplay (Phase 2.0, D5).
//
// Every gameplay decision that used Math.random (enemy type and placement,
// shot spread, power-up drops, upgrade offers) draws from one mulberry32
// generator whose whole state is a single 32-bit integer kept in the session
// state (G.rng.s). Snapshotting that integer and restoring it makes a restored
// mission draw exactly the same numbers in the same order. Cosmetic effects
// (particles, engine trail) keep using Math.random and never touch this state.

/** Advance the generator stored in `r` ({ s: uint32 }) and return a float in [0, 1). */
export function nextFloat(r) {
  let t = (r.s = (r.s + 0x6D2B79F5) >>> 0);
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

/** 32-bit FNV-1a hash of a string: used to derive the daily run's seed from the date. */
export function seedFromString(str) {
  let h = 0x811C9DC5;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return h >>> 0;
}

/** A fresh unpredictable seed for a normal run. */
export function randomSeed() {
  const c = globalThis.crypto;
  if (c && c.getRandomValues) return c.getRandomValues(new Uint32Array(1))[0];
  return (Math.random() * 4294967296) >>> 0;
}

export function newRunId() {
  const c = globalThis.crypto;
  if (c && c.randomUUID) return c.randomUUID();
  return 'run-' + Date.now().toString(36) + '-' + randomSeed().toString(36);
}
