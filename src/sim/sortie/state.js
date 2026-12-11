// The Sortie block of the SessionState (G.sortie). Null in Classic.
//
// Plain, serialisable data only. Sortie has its own spawn stream: which enemies
// appear, where and when is drawn from `rngSpawn`, never from the combat stream
// (G.rng: shot spread, drops, upgrade offers). Two players on the same seed
// therefore meet the same waves however differently they fight.
import { nextFloat } from '../rng.js';
import { createFlight } from './flight.js';

export const SORTIE_STATE_VERSION = 1;

/** Derive the spawn stream's seed from the run seed (a fixed, documented mix). */
export const spawnSeed = seed => (Math.imul((seed >>> 0) ^ 0x5851F42D, 0x9E3779B1) >>> 0) || 1;

export function createSortieState(seed) {
  return { v: SORTIE_STATE_VERSION, flight: createFlight(), rngSpawn: { s: spawnSeed(seed) } };
}

/** Next float in [0, 1) from the spawn stream. */
export const spawnRand = state => nextFloat(state.rngSpawn);

/** True for a snapshot of a Sortie mission (snapshot v2 with a sortie block). */
export const isSortieSnapshot = s => !!s && s.v === 2 && s.mode === 'sortie' && !!s.sortie;
