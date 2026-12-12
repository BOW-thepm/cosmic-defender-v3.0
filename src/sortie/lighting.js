// Sortie lighting (Phase 2.3c-2, presentation only).
//
// One sun lights the whole Sortie. Its direction (SUN) is the single source for:
//   • the key light on ships, rocks and everything else lit in the world;
//   • the cockpit's own key light (cockpit3d), turned into cockpit space every frame;
//   • the planet and moon shaders (day side, terminator, phase);
//   • the sun disc and its faint glow baked into the sky (backdrop.js);
//   • the reflection environment the ships' metal sees (warm where the sun is, deep navy elsewhere).
// Fill is restrained: a cool, weak hemisphere light so shadow sides keep readable detail without
// flattening the form. Classic's teal point light (fixed inside the arena, with no source) is
// switched off. No light is added: the Sortie draws with one directional light and one hemisphere
// light plus the shared pool for weapons and explosions. Classic never loads this module.
import * as THREE from 'three';
import { G } from '../core/state.js';
import { classicLights } from '../render/scene.js';
import { hangarEnvironment } from '../render/theme.js';
import WORLD from '../data/worlds/gasGiantFrontier.js';

/** Direction on the sky: heading 0 = −z (north), clockwise; elevation up. */
export const dirOf = (hDeg, eDeg) => {
  const h = THREE.MathUtils.degToRad(hDeg), e = THREE.MathUtils.degToRad(eDeg);
  return new THREE.Vector3(Math.sin(h) * Math.cos(e), Math.sin(e), -Math.cos(h) * Math.cos(e));
};

/** The active world (2.3c-3): the Gas Giant Frontier. Its sun is the one sun of the Sortie. */
export const ACTIVE_WORLD = WORLD;
export const SUN_HEADING = WORLD.sun.heading, SUN_ELEVATION = WORLD.sun.elevation;
export const SUN = dirOf(SUN_HEADING, SUN_ELEVATION);

const KEY = { color: WORLD.sun.colour, intensity: WORLD.sun.intensity };   // warm white, the only strong light
const FILL = { sky: WORLD.fill.sky, ground: WORLD.fill.ground, intensity: WORLD.fill.intensity }; // ocean-shine from below
const FOG = WORLD.fog.colour;
// Reflection environment for metal (2.3c-3: what the hull actually sees): black space above, the
// thin bright haze of Ithra's horizon 14° below level, the sunlit ocean below, Vael's half-lit disc
// and the sun. [elevation stop (sin), rgb].
const DIP = -Math.sin(14 * Math.PI / 180);
const ENV_GRADIENT = [[-1, [16, 34, 52]], [DIP - .06, [22, 44, 64]], [DIP, [70, 92, 112]], [DIP + .03, [16, 20, 28]], [.2, [8, 10, 15]], [1, [6, 8, 12]]];
const ENV_SUN = [255, 216, 168];
const GIANT = dirOf(...WORLD.bodies.vael.dir), GIANT_COS = Math.cos(Math.asin(WORLD.bodies.vael.radiusKm / WORLD.bodies.vael.distanceKm));

let info = null;

function lerpGradient(y) {
  for (let i = 1; i < ENV_GRADIENT.length; i++) {
    const [y1, c1] = ENV_GRADIENT[i];
    if (y <= y1) { const [y0, c0] = ENV_GRADIENT[i - 1], t = (y - y0) / (y1 - y0); return c0.map((v, k) => v + (c1[k] - v) * t); }
  }
  return ENV_GRADIENT[ENV_GRADIENT.length - 1][1].slice();
}

// Repaint the shared 64² reflection cube for the Sortie sun. Three.js samples a CubeTexture made from
// images with x mirrored (world −x lives on the +x face), so each face pixel is painted with the world
// direction (−gx, gy, gz) of its GL cube-map direction g.
function relightEnvironment() {
  const env = hangarEnvironment(), S = 64, faces = [];
  const glDir = (f, sc, tc) => [[1, -tc, -sc], [-1, -tc, sc], [sc, 1, tc], [sc, -1, -tc], [sc, -tc, 1], [-sc, -tc, -1]][f];
  const w = new THREE.Vector3();
  for (let f = 0; f < 6; f++) {
    const c = document.createElement('canvas'); c.width = c.height = S;
    const x = c.getContext('2d'), img = x.createImageData(S, S);
    for (let j = 0; j < S; j++) for (let i = 0; i < S; i++) {
      const g = glDir(f, (i + .5) / S * 2 - 1, (j + .5) / S * 2 - 1);
      w.set(-g[0], g[1], g[2]).normalize();
      const base = lerpGradient(w.y), s = Math.max(w.dot(SUN), 0), glow = Math.pow(s, 28) * .95 + Math.pow(s, 4) * .16;
      // Vael: inside its disc, cream on the side facing the sun and dark on the other.
      if (w.dot(GIANT) > GIANT_COS) { const lit = Math.max(0, w.clone().sub(GIANT).normalize().dot(SUN)); for (let k = 0; k < 3; k++) base[k] = [10, 9, 8][k] + [120, 104, 82][k] * lit; }
      const o = (j * S + i) * 4;
      for (let k = 0; k < 3; k++) img.data[o + k] = Math.min(255, base[k] + ENV_SUN[k] * glow);
      img.data[o + 3] = 255;
    }
    x.putImageData(img, 0, 0); faces.push(c);
  }
  env.image = faces; env.needsUpdate = true;
}

/** Apply once, before the Sortie's shaders are compiled (Sortie pages only). */
export function applySortieLighting() {
  if (info || !G.scene) return info;
  const L = classicLights();
  if (L) {
    L.key.color.set(KEY.color); L.key.intensity = KEY.intensity;
    L.key.position.copy(SUN).multiplyScalar(100); L.key.target.position.set(0, 0, 0); // a directional light: only the direction matters
    L.fill.color.set(FILL.sky); L.fill.groundColor.set(FILL.ground); L.fill.intensity = FILL.intensity;
    L.rim.visible = false;                                                             // the sourceless teal arena light
  }
  if (G.scene.fog) G.scene.fog.color.set(FOG);
  relightEnvironment();
  info = { world: WORLD.id, sun: [SUN_HEADING, SUN_ELEVATION], key: { ...KEY }, fill: { ...FILL }, fog: FOG, tealRimOff: !!L };
  return info;
}

/** QA: the lighting as applied. */
export function lightingInfo() { return info && JSON.parse(JSON.stringify(info)); }
