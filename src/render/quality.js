// Quality tiers for weaker devices.
//
// The tier is chosen once from the device (touch-first, CPU cores, memory,
// Data Saver) and then adjusted at run time: if frames stay slow for a few
// seconds the renderer's pixel ratio steps down, and back up when there is
// headroom again. Nothing here touches the simulation: only how much is drawn.
//
//   high    desktop:         pixel ratio up to 2, full starfield, full sparks
//   medium  phones/tablets:  pixel ratio up to 1.75, lighter starfield
//   low     weak devices:    pixel ratio up to 1.25, sparse starfield, 60% sparks
const TIERS = {
  high: { name: 'high', maxDpr: 2, stars: 1, dust: 1, fx: 1, nebula: 1024 },
  medium: { name: 'medium', maxDpr: 1.75, stars: .7, dust: .7, fx: .85, nebula: 768 },
  low: { name: 'low', maxDpr: 1.25, stars: .45, dust: .4, fx: .6, nebula: 512 },
};

let current = null;

export function detectTier(env = globalThis) {
  const nav = env.navigator || {};
  const coarse = typeof env.matchMedia === 'function' && env.matchMedia('(pointer: coarse)').matches;
  const cores = nav.hardwareConcurrency || 4, mem = nav.deviceMemory || 4;
  const saveData = !!(nav.connection && nav.connection.saveData);
  const forced = (() => { try { return new URLSearchParams(env.location && env.location.search).get('quality'); } catch { return null; } })();
  if (forced && TIERS[forced]) return forced;
  if (saveData || cores <= 2 || mem <= 2) return 'low';
  if (coarse) return cores <= 4 || mem <= 3 ? 'low' : 'medium';
  return 'high';
}

/** True when the URL forces a tier (?quality=): resolution then stays fixed. */
export function qualityForced(env = globalThis) {
  try { return !!TIERS[new URLSearchParams(env.location && env.location.search).get('quality')]; } catch { return false; }
}

/** Lowest render scale the governor may choose: below 1 only as a last resort for slow devices. */
export const MIN_DPR = .6;

export function quality() {
  if (!current) current = { ...TIERS[detectTier()], dpr: 0 };
  return current;
}

export const tierSettings = name => TIERS[name];

/** Device pixel ratio to render at for the current tier. */
export function pixelRatio(devicePixelRatio = (globalThis.devicePixelRatio || 1)) {
  const q = quality();
  return Math.min(devicePixelRatio, q.dpr || q.maxDpr);
}

/**
 * Adaptive resolution: feed it each frame's duration (ms). After ~3 s of slow
 * frames (> 24 ms on average) the pixel ratio drops by .25 (not below `min`); after
 * ~8 s of fast frames (< 12 ms) it climbs back towards the tier's maximum.
 * Returns the new pixel ratio when it changes, otherwise 0.
 */
export function createGovernor({ max, min = 1, slowMs = 24, fastMs = 12 } = {}) {
  let avg = 16, slow = 0, fast = 0, dpr = max;
  return {
    get dpr() { return dpr; },
    frame(ms) {
      if (!(ms > 0) || ms > 250) return 0;           // tab switches and stalls are not load
      avg += (ms - avg) * .05;
      slow = avg > slowMs ? slow + ms : 0;
      fast = avg < fastMs ? fast + ms : 0;
      if (slow > 3000 && dpr > min) { dpr = Math.max(min, +(dpr - .25).toFixed(2)); slow = 0; return dpr; }
      if (fast > 8000 && dpr < max) { dpr = Math.min(max, +(dpr + .25).toFixed(2)); fast = 0; return dpr; }
      return 0;
    },
  };
}
