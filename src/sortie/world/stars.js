// Star field from astronomical distributions (Phase 2.3c-3, D13).
//
// No catalogue is used (the open ones checked carry share-alike terms, and a fictional system
// would not see our constellations anyway). Instead the stars are drawn from the published
// statistics of a real night sky:
//   • brightness: cumulative counts N(<m) ∝ 10^(0.46 m), roughly ×2.9 per magnitude, which gives
//     ~15–20 stars brighter than magnitude 1 for 12,000 down to magnitude 7.2;
//   • position: uniform on the sphere, with faint stars increasingly crowded towards the galactic
//     plane (bright stars are near and spread evenly; faint ones are far and follow the disc);
//   • colour: the observed shares of spectral classes among naked-eye stars, each at a typical
//     temperature, turned into RGB from a black-body fit and kept near white (as the eye sees them).
import * as THREE from 'three';

function rng(seed) { let s = seed >>> 0 || 1; return () => (s = (s * 16807) % 2147483647) / 2147483647; }

const CLASSES = [ // [share, temperature K]
  [.12, 16000], [.22, 9200], [.19, 6800], [.14, 5700], [.29, 4500], [.04, 3400],
];

/** Approximate sRGB of a black body (Tanner Helland's fit), 0–1. */
export function blackbody(K) {
  const t = K / 100;
  let r, g, b;
  if (t <= 66) { r = 255; g = 99.47 * Math.log(t) - 161.12; b = t <= 19 ? 0 : 138.52 * Math.log(t - 10) - 305.04; }
  else { r = 329.7 * Math.pow(t - 60, -.1332); g = 288.12 * Math.pow(t - 60, -.0755); b = 255; }
  const c = v => Math.min(1, Math.max(0, v / 255));
  return [c(r), c(g), c(b)];
}

/**
 * Generate stars: { dir: Float32Array(n*3), mag: Float32Array(n), col: Float32Array(n*3) }, brightest first.
 * bandPole: the galactic plane's pole (normalised).
 */
export function generateStars(n, { magLimit = 7.2, seed = 1234, bandPole }) {
  const r = rng(seed), pole = new THREE.Vector3(...bandPole).normalize();
  const stars = [];
  const v = new THREE.Vector3();
  while (stars.length < n) {
    // Magnitude from the cumulative count law, truncated at −1.4 (no star brighter than Sirius).
    const m = Math.max(-1.4, magLimit + Math.log10(Math.max(1e-9, r())) / .46);
    const u = r() * 2 - 1, a = r() * Math.PI * 2, s = Math.sqrt(1 - u * u);
    v.set(Math.cos(a) * s, u, Math.sin(a) * s);
    // Galactic concentration grows with faintness: accept with probability ∝ 1 + A·exp(−b²/2σ²).
    const b = Math.asin(Math.max(-1, Math.min(1, v.dot(pole))));
    const A = .3 + 2.7 * Math.min(1, Math.max(0, (m - 2) / 5));
    if (r() * (1 + A) > 1 + A * Math.exp(-(b * b) / (2 * .2 * .2))) continue;
    let k = r(), cls = CLASSES[CLASSES.length - 1];
    for (const c of CLASSES) { if (k < c[0]) { cls = c; break; } k -= c[0]; }
    const bb = blackbody(cls[1] * (.9 + r() * .2));
    const sat = .5;   // eye-perceived saturation of star colour is low
    stars.push({ x: v.x, y: v.y, z: v.z, m, c: bb.map(x => 1 - (1 - x) * sat) });
  }
  stars.sort((p, q) => p.m - q.m);
  const out = { n, dir: new Float32Array(n * 3), mag: new Float32Array(n), col: new Float32Array(n * 3) };
  stars.forEach((s, i) => { out.dir.set([s.x, s.y, s.z], i * 3); out.mag[i] = s.m; out.col.set(s.c, i * 3); });
  return out;
}

/** Relative flux of a magnitude, scaled so that magnitude 0 is 1. */
export const flux = m => Math.pow(10, -.4 * m);
