// Player spacecraft: seven distinct airframes, one per ship in the roster.
//
// Each craft is built procedurally from plates, bodies and nozzles (see kit.js)
// in the livery from theme.js, and merged into a few meshes: painted hull,
// canopy glass, emissive lights and one engine-flare object. The same model
// serves the game, the hangar viewer, the menu showcase and the list
// thumbnails, at different scales. Gameplay size is unchanged: every craft fits
// the ship extents used for the screen-safe bounds (half width 2.1, half height .8).
//
// Phase 2.3a reshaped the silhouettes (Titan and Zeus most, then Viper and Wraith) inside
// the measured pre-2.3a envelope; tests/e2e/vessels.mjs holds them to it.
import * as THREE from 'three';
import { SHIPS } from '../../data/ships.js';
import { LIVERY } from '../theme.js';
import { Kit, plateGeo, mirror, bodyGeo, boxGeo, barrelGeo, wedgeGeo } from './kit.js';

const sphere = (r, w = 10, h = 6) => new THREE.SphereGeometry(r, w, h);

const BUILDERS = {
  // Interceptor: slim needle fuselage, swept delta wings with canted tips, twin engines.
  // 2.3a: a dorsal spine sweeps up into a raked tail fin, a chin sensor sits under the
  // nose and two gun barrels run forward from the wing roots (side profile vs. Wraith).
  // 2.3a refinement: chined needle nose with a pitot, cranked double-delta wing, intakes on
  // the nacelles and small tailplanes behind the wing, so it reads as a pursuit fighter.
  viper(k, L) {
    k.hull(bodyGeo(.03, .29, 2.5, 6), L.hull, [0, 0, -.1], [0, 0, 0], [1, .78, 1]);
    // Nose chines: a thin knife edge either side of the needle.
    k.hull(plateGeo(mirror([[0, -1.3], [.07, -1.05], [.19, -.55], [.24, -.32], [0, -.3]]), .03), L.hull2, [0, -.03, 0]);
    // Cranked delta: steep inboard sweep, shallower outboard panel, notched trailing edge.
    k.hull(plateGeo(mirror([[0, -.5], [.26, -.36], [.56, .12], [1.5, .62], [1.58, .88], [.66, .8], [.34, .96], [0, .92]]), .07, .015), L.hull2, [0, -.04, 0]);
    k.hull(plateGeo(mirror([[0, -.15], [.22, -.02], [.5, .38], [.54, .72], [0, .72]]), .05), L.hull, [0, .02, 0]);
    k.pair('hull', () => boxGeo(.04, .38, .48), L.hull, [1.56, .14, .72], [0, 0, -.42]);
    k.pair('glow', () => boxGeo(.92, .03, .045), L.accent, [1.02, .0, .41], [0, -.49, 0]);
    k.pair('glow', () => boxGeo(.05, .05, .12), '#ff5a4a', [1.6, .02, .88]);
    // Nacelles with square intakes at their mouths.
    k.pair('hull', () => bodyGeo(.13, .17, .95, 8), L.hull2, [.32, -.02, .62]);
    k.pair('hull', () => boxGeo(.24, .2, .14), L.hull, [.33, -.03, .16]);
    k.pair('hull', () => boxGeo(.17, .13, .03), L.trim, [.33, -.03, .085]);
    // Tailplanes behind the wing notch, either side of the nozzles.
    k.pair('hull', () => plateGeo([[0, 0], [.34, .1], [.38, .3], [0, .3]], .035, .01), L.hull, [.44, .02, .96]);
    k.hull(plateGeo([[0, .2], [.03, .2], [.03, .95], [0, .95]], .01), L.trim, [0, 0, 0]);
    k.hull(wedgeGeo([[-.4, .08], [.42, .19], [.62, .74], [.88, .78], [1.02, .2], [1.06, .04], [-.4, .04]], .05), L.hull, [0, 0, 0]);
    k.glow(boxGeo(.06, .03, .12), L.accent, [0, .76, .8]);
    k.hull(bodyGeo(.025, .065, .34, 6), L.trim, [0, -.1, -.78]);
    k.glow(sphere(.035, 6, 4), L.accent, [0, -.1, -.96]);
    k.hull(bodyGeo(.006, .014, .2, 4), L.trim, [0, 0, -1.42]);
    k.pair('hull', () => barrelGeo(.028, .34), L.trim, [.17, -.05, -.62]);
    k.glass(sphere(.17), [0, .16, -.45], [0, 0, 0], [1, .72, 2.4]);
    k.engine(.32, -.02, 1.08, .15, L.trim, L.engine).engine(-.32, -.02, 1.08, .15, L.trim, L.engine);
  },
  // Assault gunship ("Quad Cannon"): a hammerhead gun deck across the bow with four short
  // barrels, a narrower stepped armour body behind it and a raised command step; four engines.
  // 2.3a refinement: a sloped glacis and shoulder buttresses tie the deck into the body,
  // each cannon sits in an armoured mantlet with a sleeve and muzzle brake, and the deck,
  // flanks and engine block carry layered armour plates.
  titan(k, L) {
    k.hull(plateGeo(mirror([[0, -1.1], [.3, -1.1], [.46, -.5], [.46, .3], [.66, .52], [.66, 1.1], [0, 1.15]]), .44, .03), L.hull, [0, 0, 0]);
    // Gun deck: a dark skirt underneath, the deck itself, and a lighter armour layer on top.
    k.hull(plateGeo(mirror([[0, -.98], [1.42, -.98], [1.5, -.88], [1.5, -.5], [.52, -.46], [0, -.5]]), .08), L.trim, [0, -.11, 0]);
    k.hull(plateGeo(mirror([[0, -1.02], [1.36, -1.02], [1.55, -.86], [1.55, -.52], [1.3, -.38], [.6, -.38], [0, -.44]]), .2, .02), L.hull2, [0, .03, 0]);
    k.pair('hull', () => plateGeo([[0, 0], [.4, 0], [.48, .1], [.48, .36], [.36, .46], [0, .46]], .03), L.hull, [.98, .145, -.95]);
    // Shoulder buttresses from the deck's trailing edge back onto the flared body.
    k.pair('hull', () => plateGeo([[.44, -.4], [1.22, -.4], [.6, .08], [.45, .0]], .14), L.hull2, [0, .0, 0]);
    k.pair('hull', () => plateGeo([[.47, -.36], [1.0, -.36], [.56, -.02], [.47, -.06]], .05), L.hull, [0, .095, 0]);
    // Glacis: sloped armour rising from the bow over the deck to the dorsal plate.
    k.hull(wedgeGeo([[-1.08, .12], [-.72, .3], [-.36, .36], [-.36, .12]], .52), L.hull, [0, 0, 0]);
    // Turrets, mantlets, sleeves and muzzle brakes.
    k.pair('hull', () => boxGeo(.3, .1, .34), L.hull, [1.26, .17, -.72]);
    k.pair('hull', () => boxGeo(.26, .1, .3), L.hull, [.42, .26, -.78]);
    k.pair('hull', () => boxGeo(.22, .18, .1), L.trim, [1.26, .06, -1.05]);
    k.pair('hull', () => boxGeo(.2, .18, .1), L.trim, [.42, .08, -1.07]);
    k.pair('hull', () => boxGeo(.15, .15, .12), L.hull2, [1.26, .05, -1.13]);
    k.pair('hull', () => boxGeo(.13, .13, .1), L.hull2, [.42, .05, -1.16]);
    k.pair('hull', () => barrelGeo(.065, .34), L.trim, [1.26, .05, -1.2]);
    k.pair('hull', () => barrelGeo(.065, .44), L.trim, [.42, .05, -1.27]);
    k.pair('hull', () => boxGeo(.1, .1, .06), L.trim, [1.26, .05, -1.34]);
    k.pair('hull', () => boxGeo(.1, .1, .06), L.trim, [.42, .05, -1.44]);
    k.pair('glow', () => boxGeo(.62, .03, .05), L.accent, [1.0, .145, -1.01]);
    // Dorsal armour, command step and bridge glazing.
    k.hull(plateGeo(mirror([[0, -.36], [.36, -.36], [.46, .1], [.46, .75], [0, .8]]), .16, .02), L.hull2, [0, .29, 0]);
    k.hull(plateGeo(mirror([[0, -.2], [.28, -.2], [.36, .1], [.36, .6], [0, .64]]), .04), L.hull, [0, .39, 0]);
    k.hull(boxGeo(.4, .16, .34), L.hull, [0, .48, .25]);
    k.glass(boxGeo(.36, .06, .1), [0, .51, .06]);
    k.glow(boxGeo(.5, .03, .06), L.accent, [0, .375, -.3]);
    k.pair('glow', () => boxGeo(.03, .02, .3), L.accent, [.2, .42, .4]);
    // Stepped flank armour and engine block.
    k.pair('hull', () => boxGeo(.05, .28, .74), L.hull2, [.47, -.01, -.06]);
    k.pair('hull', () => boxGeo(.1, .34, .62), L.trim, [.7, -.02, .8]);
    k.pair('glow', () => boxGeo(.04, .04, .42), L.accent, [.76, .07, .8]);
    k.hull(boxGeo(1.24, .07, .34), L.hull2, [0, .25, 1.0]);
    k.glass(sphere(.13), [0, .1, -1.0], [0, 0, 0], [1.6, .6, 1.1]);
    [-.45, -.15, .15, .45].forEach(x => k.engine(x, -.02, 1.2, .12, L.trim, L.engine));
  },
  // Stealth racer: faceted flying wing, raised spine, canted twin tails, slot engines.
  // 2.3a: two-tone faceted wing panels, engines recessed in slots, amber trailing-edge lights.
  phantom(k, L) {
    k.hull(plateGeo(mirror([[0, -1.45], [.35, -.7], [1.68, .78], [1.18, .92], [.5, .55], [0, .78]]), .09, .02), L.hull, [0, 0, 0]);
    k.hull(plateGeo(mirror([[0, -1.2], [.3, -.3], [.28, .62], [0, .72]]), .18, .02), L.hull2, [0, .1, 0]);
    k.pair('hull', () => plateGeo([[.42, -.4], [1.3, .62], [1.05, .72], [.45, .2]], .02), L.hull2, [0, .055, 0]);
    k.pair('hull', () => plateGeo([[0, 0], [.06, 0], [.06, .5], [0, .5]], .32), L.hull2, [.36, .22, .36], [0, 0, -.5]);
    k.pair('glow', () => boxGeo(.9, .02, .035), L.accent, [.9, .055, .12], [0, -.84, 0]);
    k.pair('glow', () => boxGeo(.4, .02, .035), L.accent, [1.3, .055, .84], [0, .2, 0]);
    k.pair('glow', () => boxGeo(.07, .03, .04), L.accent, [1.6, .03, .8]);
    k.pair('glow', () => boxGeo(.07, .03, .04), L.accent, [.84, .03, .74], [0, .5, 0]);
    k.pair('hull', () => boxGeo(.05, .16, .3), L.trim, [.29, .05, .63]);
    k.hull(boxGeo(.06, .16, .3), L.trim, [0, .05, .63]);
    k.hull(plateGeo(mirror([[0, .48], [.33, .48], [.33, .66], [0, .8]]), .03), L.trim, [0, .14, 0]);
    k.glass(sphere(.15), [0, .2, -.55], [0, 0, 0], [1.1, .6, 3]);
    k.engine(.16, .04, .72, .1, L.trim, L.engine).engine(-.16, .04, .72, .1, L.trim, L.engine);
  },
  // Dual-core fighter: twin reactor nacelles joined by a short wing, central cockpit pod.
  // 2.3a: reactor rings round each nacelle, a collar round the cockpit pod.
  nova(k, L) {
    k.hull(bodyGeo(.07, .27, 1.7, 8), L.hull, [0, .05, -.35], [0, 0, 0], [1, .85, 1]);
    k.pair('hull', () => bodyGeo(.2, .26, 2.1, 10), L.hull2, [.78, 0, .1]);
    k.pair('hull', () => bodyGeo(.27, .27, .16, 10), L.trim, [.78, 0, -.95]);
    k.pair('glow', () => bodyGeo(.275, .275, .1, 10), L.accent, [.78, 0, .05]);
    k.pair('hull', () => new THREE.TorusGeometry(.29, .035, 4, 12), L.trim, [.78, 0, -.5]);
    k.pair('hull', () => new THREE.TorusGeometry(.3, .035, 4, 12), L.trim, [.78, 0, .55]);
    k.hull(plateGeo(mirror([[0, -.15], [.8, -.25], [.9, .45], [0, .55]]), .08, .02), L.hull, [0, -.02, 0]);
    k.pair('hull', () => plateGeo([[0, .0], [.55, .45], [.58, .62], [0, .6]], .05), L.hull, [.98, 0, .1]);
    k.pair('glow', () => boxGeo(.05, .05, .1), '#ff5a4a', [1.55, 0, .7]);
    k.hull(new THREE.TorusGeometry(.2, .045, 4, 12), L.trim, [0, .05, -.22], [0, 0, 0], [1, .85, 1]);
    k.glass(sphere(.16), [0, .2, -.6], [0, 0, 0], [1, .7, 2.2]);
    k.engine(.78, 0, 1.18, .2, L.trim, L.engine).engine(-.78, 0, 1.18, .2, L.trim, L.engine);
  },
  // Shadow striker: a low, faceted blended wing-body with forward-swept wings, a sawtooth
  // trailing edge and anhedral blades hanging from the tips. No tail: the main engine is
  // buried in a dorsal intake hump, and two small engines sit in the trailing-edge notches.
  // 2.3a refinement: the whole airframe was redrawn so it shares no line with Viper.
  wraith(k, L) {
    // Wing-body: a narrow chined centre plate, the diamond body on top of it.
    k.hull(plateGeo(mirror([[0, -1.42], [.14, -1.0], [.3, -.52], [.46, -.36], [.46, .2], [.34, .56], [.36, .86], [.2, .9], [0, 1.0]]), .05, .015), L.hull2, [0, -.02, 0]);
    k.hull(bodyGeo(.02, .32, 2.5, 4), L.hull, [0, .0, -.18], [0, 0, 0], [1, .3, 1]);
    k.hull(plateGeo(mirror([[0, -.9], [.15, -.5], [.3, .1], [.24, .6], [0, .7]]), .05, .01), L.hull, [0, .045, 0]);
    // Outer wing panels: sharply forward-swept, sawtooth trailing edge, drooped (anhedral).
    k.pair('hull', () => plateGeo([[-.06, -.36], [1.08, -.8], [1.24, -.64], [.56, -.12], [.4, -.16], [-.06, .24]], .045, .01), L.hull2, [.42, -.02, 0], [0, 0, -.15]);
    // Dorsal intake hump feeding the buried main engine.
    k.hull(bodyGeo(.1, .24, 1.1, 4), L.hull2, [0, .1, .56], [0, 0, 0], [1.15, .62, 1]);
    k.hull(boxGeo(.22, .06, .04), L.trim, [0, .12, .01]);
    // Anhedral blades hanging from the wingtips.
    k.pair('hull', () => wedgeGeo([[-.84, .0], [-.54, .0], [-.36, -.32], [-.62, -.32]], .035), L.hull2, [1.47, -.17, 0], [0, 0, .42]);
    k.pair('glow', () => boxGeo(.035, .03, .24), L.accent, [1.6, -.46, -.49], [0, 0, .42]);
    // Violet leading-edge and chine lines.
    k.pair('glow', () => boxGeo(1.1, .02, .035), L.accent, [.97, -.09, -.56], [0, .39, -.15]);
    k.pair('glow', () => boxGeo(.02, .02, .58), L.accent, [.23, .055, -.2], [0, -.3, 0]);
    // Flush faceted canopy.
    k.glass(bodyGeo(.02, .12, .6, 4), [0, .085, -.62], [0, 0, 0], [1, .5, 1]);
    k.engine(0, .12, 1.12, .15, L.trim, L.engine);
    k.engine(.44, -.03, .8, .08, L.trim, L.engine).engine(-.44, -.03, .8, .08, L.trim, L.engine);
  },
  // Command carrier: long narrow hull (about 1.1 wide) with a flight deck, a bridge island
  // offset to starboard with two masts, rear-quarter outriggers and a triple engine bank.
  // 2.3a refinement: a tiered island with a glazed band, an overhanging bridge wing and a
  // mast with a crossbar and radar; a marked flight deck (dashed runway, threshold bars,
  // elevators, edge lights) with a launch bay in the bow; an engine block that ties the
  // nozzles and outriggers into the stern.
  zeus(k, L) {
    k.hull(plateGeo(mirror([[0, -1.48], [.3, -1.48], [.6, -1.08], [.6, 1.15], [0, 1.2]]), .3, .03), L.hull, [0, 0, 0]);
    k.hull(plateGeo(mirror([[0, -1.42], [.26, -1.42], [.52, -1.04], [.52, .95], [0, .95]]), .04), L.trim, [0, .17, 0]);
    // Flight deck markings.
    [-1.2, -.92, -.64, -.36, -.08, .2, .48].forEach(z => k.glow(boxGeo(.035, .012, .14), L.accent, [-.12, .196, z]));
    k.glow(boxGeo(.34, .012, .03), L.accent, [-.12, .196, -1.33]);
    k.glow(boxGeo(.34, .012, .03), L.accent, [-.12, .196, .72]);
    k.hull(boxGeo(.22, .01, .22), L.hull2, [-.34, .192, .1]);
    k.hull(boxGeo(.22, .01, .22), L.hull2, [-.34, .192, -.62]);
    [-.9, -.3, .3].forEach(z => k.pair('glow', () => boxGeo(.03, .02, .16), L.accent, [.53, .195, z]));
    // Bow launch bay.
    k.hull(boxGeo(.36, .12, .04), L.trim, [0, .02, -1.465]);
    k.glow(boxGeo(.3, .02, .01), L.accent, [0, .06, -1.495]);
    // Island: base, glazed band, upper deck, overhanging bridge wing, mast and radar.
    k.hull(boxGeo(.22, .2, .7), L.hull2, [.38, .29, .32]);
    k.hull(boxGeo(.2, .12, .52), L.hull, [.38, .45, .3]);
    k.glass(boxGeo(.21, .04, .53), [.38, .41, .3]);
    k.hull(boxGeo(.36, .07, .16), L.hull2, [.32, .545, .08]);
    k.glass(boxGeo(.37, .035, .02), [.32, .545, -.0]);
    k.hull(boxGeo(.14, .08, .26), L.hull, [.38, .55, .4]);
    k.hull(boxGeo(.03, .2, .03), L.trim, [.38, .69, .3]);
    k.hull(boxGeo(.18, .02, .02), L.trim, [.38, .74, .3]);
    k.hull(boxGeo(.16, .05, .02), L.hull2, [.38, .82, .3], [-.3, 0, 0]);
    k.hull(boxGeo(.025, .14, .025), L.trim, [.38, .66, .5]);
    k.glow(boxGeo(.04, .04, .04), L.accent, [.38, .75, .5]);
    // Sponsons, outriggers and the stern engine block.
    k.pair('hull', () => boxGeo(.14, .2, 1.6), L.hull2, [.61, -.06, .05]);
    k.pair('hull', () => plateGeo([[0, 0], [.6, .12], [.66, .5], [0, .62]], .08, .015), L.hull, [.6, -.06, .5]);
    k.pair('hull', () => bodyGeo(.08, .1, .62, 6), L.hull2, [1.2, -.06, .8]);
    k.pair('glow', () => boxGeo(.05, .05, .1), L.accent, [1.2, .04, 1.08]);
    k.hull(boxGeo(.96, .34, .2), L.hull2, [0, 0, 1.08]);
    [-.15, .15].forEach(x => k.hull(boxGeo(.02, .34, .14), L.trim, [x, 0, 1.25]));
    [-.3, 0, .3].forEach(x => k.engine(x, 0, 1.28, .16, L.trim, L.engine));
  },
  // Celestial scout: slender fuselage, four swept fins in an X, halo ring around the engine.
  // 2.3a: sensor booms run forward from the wing roots; a root fairing shows from above.
  seraph(k, L) {
    k.hull(bodyGeo(.04, .24, 2.5, 8), L.hull, [0, 0, -.1], [0, 0, 0], [1, .9, 1]);
    const fin = () => plateGeo([[.12, .05], [1.3, .7], [1.38, .92], [.16, .9]], .05, .012);
    for (const a of [.42, -.42]) {
      k._add('hull', fin(), L.hull2, [0, 0, 0], [0, 0, a]);
      k._add('hull', plateGeo([[-.12, .05], [-.16, .9], [-1.38, .92], [-1.3, .7]], .05, .012), L.hull2, [0, 0, 0], [0, 0, -a]);
    }
    k.hull(plateGeo(mirror([[0, -.15], [.27, .25], [.33, .85], [0, .9]]), .1, .02), L.hull2, [0, 0, 0]);
    k.pair('hull', () => barrelGeo(.028, .9, 5), L.trim, [.22, -.03, -.5]);
    k.pair('glow', () => boxGeo(.035, .035, .06), L.accent, [.22, -.03, -.97]);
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
  // The engine glow light lives in the scene permanently (see present.js), so
  // adding a ship never changes the light count and never recompiles shaders.
  return buildShip(idx);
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
