// Gameplay random helpers bound to the session's generator (G.rng).
import { G } from '../core/state.js';
import { nextFloat } from './rng.js';

export const rand = () => nextFloat(G.rng);
export const randRange = (lo, hi) => lo + rand() * (hi - lo);
export const randSpread = range => range * (0.5 - rand());
export const randInt = n => Math.floor(rand() * n);
/** Fisher–Yates shuffle with the session generator (replaces sort(() => Math.random() - .5)). */
export function shuffled(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}
