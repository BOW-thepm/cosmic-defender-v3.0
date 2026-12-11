// Player spacecraft: seven distinct airframes, one per ship in the roster.
//
// Each craft is built procedurally from plates, bodies and nozzles (see kit.js)
// in the livery from theme.js, and merged into a few meshes: painted hull,
// canopy glass, emissive lights and one engine-flare object. The same model
// serves the game, the hangar viewer, the menu showcase and the list
// thumbnails, at different scales. Gameplay size is unchanged: every craft fits
// the ship extents used for the screen-safe bounds (half width 2.1, half height .8).
import * as THREE from 'three';
import { SHIPS } from '../../data/ships.js';
import { LIVERY } from '../theme.js';
import { Kit, plateGeo, mirror, bodyGeo, boxGeo } from './kit.js';

const sphere = (r, w = 10, h = 6) => new THREE.SphereGeometry(r, w, h);

const BUILDERS = {
  // Interceptor: slim needle fuselage, swept delta wings with canted tips, twin engines.
  viper(k, L) {
    k.hull(bodyGeo(.05, .3, 2.5, 6), L.hull, [0, 0, -.1], [0, 0, 0], [1, .78, 1]);
    k.hull(plateGeo(mirror([[0, -.55], [.28, -.35], [1.5, .62], [1.58, .9], [.3, .95], [0, .9]]), .07, .015), L.hull2, [0, -.04, 0]);
    k.hull(plateGeo(mirror([[0, -.1], [.22, .05], [.7, .55], [.62, .78], [0, .7]]), .05), L.hull, [0, .02, 0]);
    k.pair('hull', () => boxGeo(.04, .38, .48), L.hull, [1.56, .14, .72], [0, 0, -.42]);
    k.pair('glow', () => boxGeo(.86, .03, .05), L.accent, [.9, .0, .15], [0, .66, 0]);
    k.pair('glow', () => boxGeo(.05, .05, .12), '#ff5a4a', [1.6, .02, .88]);
    k.pair('hull', () => bodyGeo(.13, .17, .95, 8), L.hull2, [.32, -.02, .62]);
    k.hull(plateGeo([[0, .2], [.03, .2], [.03, .95], [0, .95]], .01), L.trim, [0, 0, 0]);
    k.hull(boxGeo(.04, .42, .55), L.hull, [0, .24, .66], [-.25, 0, 0]);
    k.glass(sphere(.17), [0, .16, -.45], [0, 0, 0], [1, .72, 2.4]);
    k.engine(.32, -.02, 1.08, .15, L.trim, L.engine).engine(-.32, -.02, 1.08, .15, L.trim, L.engine);
  },
  // Assault cruiser: heavy armoured block hull, stub wings with cannon pods, four engines.
  titan(k, L) {
    k.hull(plateGeo(mirror([[0, -1.3], [.32, -1.3], [.6, -.75], [.62, 1.1], [0, 1.15]]), .46, .03), L.hull, [0, 0, 0]);
    k.hull(plateGeo(mirror([[0, -1.05], [.26, -1.05], [.44, -.6], [.46, .55], [0, .6]]), .12, .02), L.hull2, [0, .27, 0]);
    k.pair('hull', () => plateGeo([[0, -.1], [.95, .15], [.95, .8], [0, .95]], .12, .02), L.hull2, [.55, -.06, 0]);
    k.pair('hull', () => bodyGeo(.11, .16, 1.5, 8), L.hull, [1.52, -.05, .1]);
    k.pair('hull', () => bodyGeo(.04, .05, .5, 6), L.trim, [1.52, -.05, -.85]);
    k.pair('hull', () => boxGeo(.18, .3, 1.7), L.trim, [.66, 0, .05]);
    k.pair('glow', () => boxGeo(.05, .04, .5), L.accent, [1.52, .12, .25]);
    k.glow(boxGeo(.5, .03, .06), L.accent, [0, .345, -.62]);
    k.hull(boxGeo(.42, .22, .5), L.hull2, [0, .4, .45]);
    k.glass(boxGeo(.38, .07, .12), [0, .46, .18]);
    k.glass(sphere(.16), [0, .16, -.95], [0, 0, 0], [1.4, .7, 1.6]);
    [-.42, -.14, .14, .42].forEach(x => k.engine(x, -.02, 1.2, .13, L.trim, L.engine));
  },
  // Stealth racer: faceted flying wing, raised spine, canted twin tails, slot engines.
  phantom(k, L) {
    k.hull(plateGeo(mirror([[0, -1.45], [.35, -.7], [1.68, .78], [1.18, .92], [.5, .55], [0, .78]]), .09, .02), L.hull, [0, 0, 0]);
    k.hull(plateGeo(mirror([[0, -1.2], [.3, -.3], [.28, .62], [0, .72]]), .18, .02), L.hull2, [0, .1, 0]);
    k.pair('hull', () => plateGeo([[0, 0], [.06, 0], [.06, .5], [0, .5]], .32), L.hull2, [.36, .22, .36], [0, 0, -.5]);
    k.pair('glow', () => boxGeo(.9, .02, .035), L.accent, [.9, .055, .12], [0, -.84, 0]);
    k.pair('glow', () => boxGeo(.4, .02, .035), L.accent, [1.3, .055, .84], [0, .2, 0]);
    k.glass(sphere(.15), [0, .2, -.55], [0, 0, 0], [1.1, .6, 3]);
    k.engine(.16, .04, .72, .1, L.trim, L.engine).engine(-.16, .04, .72, .1, L.trim, L.engine);
  },
  // Dual-core fighter: twin reactor nacelles joined by a short wing, central cockpit pod.
  nova(k, L) {
    k.hull(bodyGeo(.07, .27, 1.7, 8), L.hull, [0, .05, -.35], [0, 0, 0], [1, .85, 1]);
    k.pair('hull', () => bodyGeo(.2, .26, 2.1, 10), L.hull2, [.78, 0, .1]);
    k.pair('hull', () => bodyGeo(.27, .27, .16, 10), L.trim, [.78, 0, -.95]);
    k.pair('glow', () => bodyGeo(.275, .275, .1, 10), L.accent, [.78, 0, .05]);
    k.hull(plateGeo(mirror([[0, -.15], [.8, -.25], [.9, .45], [0, .55]]), .08, .02), L.hull, [0, -.02, 0]);
    k.pair('hull', () => plateGeo([[0, .0], [.55, .45], [.58, .62], [0, .6]], .05), L.hull, [.98, 0, .1]);
    k.pair('glow', () => boxGeo(.05, .05, .1), '#ff5a4a', [1.55, 0, .7]);
    k.glass(sphere(.16), [0, .2, -.6], [0, 0, 0], [1, .7, 2.2]);
    k.engine(.78, 0, 1.18, .2, L.trim, L.engine).engine(-.78, 0, 1.18, .2, L.trim, L.engine);
  },
  // Shadow striker: long dark needle, forward-swept wings, V-tail, one main engine.
  wraith(k, L) {
    k.hull(bodyGeo(.04, .25, 2.7, 6), L.hull, [0, 0, -.05], [0, 0, 0], [1, .7, 1]);
    k.hull(plateGeo(mirror([[0, .05], [.35, .15], [1.55, -.45], [1.66, -.28], [.5, .85], [0, .8]]), .07, .015), L.hull2, [0, -.03, 0]);
    k.pair('hull', () => plateGeo([[0, 0], [.05, 0], [.05, .55], [0, .55]], .48), L.hull2, [.2, .25, .62], [0, 0, -.62]);
    k.pair('glow', () => boxGeo(1.1, .025, .04), L.accent, [1.0, .02, -.17], [0, -.45, 0]);
    k.pair('glow', () => boxGeo(.05, .04, .08), L.accent, [1.64, 0, -.36]);
    k.glass(sphere(.13), [0, .13, -.6], [0, 0, 0], [1, .7, 3]);
    k.engine(0, 0, 1.28, .2, L.trim, L.engine);
    k.engine(.32, -.04, 1.02, .09, L.trim, L.engine).engine(-.32, -.04, 1.02, .09, L.trim, L.engine);
  },
  // Command carrier: long armoured hull, dorsal bridge tower, side sponsons, triple engine bank.
  zeus(k, L) {
    k.hull(plateGeo(mirror([[0, -1.5], [.36, -1.5], [.72, -.9], [.74, 1.15], [0, 1.2]]), .4, .03), L.hull, [0, 0, 0]);
    k.hull(plateGeo(mirror([[0, -1.3], [.2, -1.3], [.3, -.4], [.3, .9], [0, .9]]), .05), L.trim, [0, .225, 0]);
    k.glow(plateGeo(mirror([[0, -1.2], [.03, -1.2], [.03, .2], [0, .2]]), .02), L.accent, [0, .26, 0]);
    k.hull(boxGeo(.36, .34, .55), L.hull2, [0, .38, .55]);
    k.hull(boxGeo(.26, .12, .3), L.hull, [0, .6, .6]);
    k.glass(boxGeo(.34, .06, .1), [0, .47, .27]);
    k.pair('hull', () => boxGeo(.26, .26, 1.9), L.hull2, [.9, -.04, .05]);
    k.pair('hull', () => new THREE.CylinderGeometry(.09, .11, .1, 8), L.trim, [.9, .14, -.3]);
    k.pair('hull', () => new THREE.CylinderGeometry(.09, .11, .1, 8), L.trim, [.9, .14, .35]);
    k.pair('hull', () => plateGeo([[0, 0], [.6, .45], [.6, .75], [0, .8]], .06), L.hull, [1.0, -.08, .2]);
    k.pair('glow', () => boxGeo(.05, .05, .1), L.accent, [1.6, -.06, .9]);
    [-.42, 0, .42].forEach(x => k.engine(x, 0, 1.28, .17, L.trim, L.engine));
  },
  // Celestial scout: slender fuselage, four swept fins in an X, halo ring around the engine.
  seraph(k, L) {
    k.hull(bodyGeo(.04, .24, 2.5, 8), L.hull, [0, 0, -.1], [0, 0, 0], [1, .9, 1]);
    const fin = () => plateGeo([[.12, .05], [1.3, .7], [1.38, .92], [.16, .9]], .05, .012);
    for (const a of [.42, -.42]) {
      k._add('hull', fin(), L.hull2, [0, 0, 0], [0, 0, a]);
      k._add('hull', plateGeo([[-.12, .05], [-.16, .9], [-1.38, .92], [-1.3, .7]], .05, .012), L.hull2, [0, 0, 0], [0, 0, -a]);
    }
    const ring = new THREE.TorusGeometry(.5, .045, 6, 28);
    k.hull(ring, L.trim, [0, 0, .78]);
    k.glow(new THREE.TorusGeometry(.5, .018, 4, 28), L.accent, [0, 0, .74]);
    k.pair('glow', () => boxGeo(.05, .05, .1), L.accent, [1.25, .5, .9]);
    k.pair('glow', () => boxGeo(.05, .05, .1), L.accent, [1.25, -.5, .9]);
    k.glass(sphere(.15), [0, .14, -.5], [0, 0, 0], [1, .75, 2.6]);
    k.engine(0, 0, 1.15, .17, L.trim, L.engine);
  },
};

/** Build ship `idx` at unit (game) scale. */
export function buildShip(idx) {
  const s = SHIPS[idx], L = LIVERY[s.id] || LIVERY.viper;
  const k = new Kit(L.accent);
  (BUILDERS[s.id] || BUILDERS.viper)(k, L);
  const g = k.build('ship:' + s.id);
  g.userData.livery = L;
  return g;
}

/** In-game ship: the model plus its glow light (pulsed by render/present.js). */
export function createShipMesh(idx) {
  const g = buildShip(idx);
  const sl = new THREE.PointLight(new THREE.Color(g.userData.livery.engine), 2.2, 8);
  sl.position.set(0, .3, 1.3);
  g.add(sl);
  g.userData.glow = sl;
  return g;
}

/** Hangar viewer and menu showcase. */
export function createPreviewMesh(idx) {
  const g = buildShip(idx);
  g.scale.setScalar(.82);
  return g;
}

/** Ship-select list thumbnail. */
export function createThumbMesh(idx) {
  const g = buildShip(idx);
  g.scale.setScalar(.72);
  return g;
}

/** Free GPU resources held by an object tree. */
export function disposeObject(root) {
  root.traverse(o => {
    if (o.geometry) o.geometry.dispose();
    if (o.material) (Array.isArray(o.material) ? o.material : [o.material]).forEach(m => m.dispose());
  });
}
