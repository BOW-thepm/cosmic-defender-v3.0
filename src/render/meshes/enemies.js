// Enemy spacecraft and the boss dreadnought.
//
// Each archetype is built once as a template; pooled instances are clones that
// share its geometry and lights material and get their own hull material (the
// hit flash changes its emissive intensity). Models face +z, towards the player.
import * as THREE from 'three';
import { ENEMY_LIVERY, BOSS_LIVERY } from '../theme.js';
import { Kit, plateGeo, mirror, bodyGeo, boxGeo } from './kit.js';

const BUILD = [
  // Drone: small fast dart with swept blades and a single red sensor eye.
  (k, L) => {
    k.hull(bodyGeo(.05, .2, 1.0, 5), L.hull, [0, 0, 0]);
    k.hull(plateGeo(mirror([[0, -.1], [.62, .42], [.55, .52], [0, .3]]), .05, .01), L.hull2, [0, 0, 0]);
    k.pair('hull', () => boxGeo(.03, .22, .3), L.hull, [.5, .06, .38], [0, 0, -.5]);
    k.glow(new THREE.SphereGeometry(.07, 8, 6), L.accent, [0, .05, -.45]);
    k.pair('glow', () => boxGeo(.36, .02, .03), L.accent, [.34, .03, .15], [0, -.66, 0]);
    k.engine(0, 0, .52, .1, '#151212', L.accent);
  },
  // Fighter: central pod between two forward-curving split wings ("claws").
  (k, L) => {
    k.hull(bodyGeo(.08, .24, 1.1, 6), L.hull, [0, 0, .05], [0, 0, 0], [1, .8, 1]);
    k.pair('hull', () => plateGeo([[0, .1], [.5, .2], [.8, -.35], [.72, -.62], [.55, -.3], [.2, -.1]], .06, .012), L.hull2, [.12, 0, 0]);
    k.pair('hull', () => bodyGeo(.03, .05, .4, 5), '#151212', [.8, 0, -.62]);
    k.pair('glow', () => boxGeo(.04, .04, .14), L.accent, [.78, .04, -.42]);
    k.glow(new THREE.SphereGeometry(.08, 8, 6), L.accent, [0, .09, -.42], [0, 0, 0], [1.6, .6, 1]);
    k.engine(.14, 0, .6, .09, '#151212', L.accent).engine(-.14, 0, .6, .09, '#151212', L.accent);
  },
  // Bomber: broad armoured wedge with two engine pods and a glowing bomb bay.
  (k, L) => {
    k.hull(plateGeo(mirror([[0, -.75], [.35, -.65], [.95, .35], [.85, .6], [0, .5]]), .26, .03), L.hull, [0, 0, 0]);
    k.hull(plateGeo(mirror([[0, -.55], [.22, -.45], [.4, .3], [0, .38]]), .12, .02), L.hull2, [0, .18, 0]);
    k.pair('hull', () => bodyGeo(.13, .17, .9, 8), L.hull2, [.62, -.08, .2]);
    k.glow(boxGeo(.42, .03, .3), L.accent, [0, -.14, -.05]);
    k.pair('glow', () => boxGeo(.3, .03, .03), L.accent, [.55, .14, -.24], [0, -.86, 0]);
    k.glow(new THREE.SphereGeometry(.06, 8, 6), L.accent, [0, .26, -.5]);
    k.engine(.62, -.08, .68, .13, '#151212', L.accent).engine(-.62, -.08, .68, .13, '#151212', L.accent);
  },
];

// Boss: dreadnought with a heavy prow, armoured flanks, a red-lit command trench and a shield ring.
function buildBossKit(k, L) {
  k.hull(plateGeo(mirror([[0, -2.1], [.55, -1.9], [1.25, -.6], [2.3, .45], [2.2, .95], [1.2, 1.0], [.7, 1.5], [0, 1.5]]), .55, .06), L.hull, [0, 0, 0]);
  k.hull(plateGeo(mirror([[0, -1.7], [.4, -1.5], [.8, -.3], [.75, 1.2], [0, 1.3]]), .3, .04), L.hull2, [0, .38, 0]);
  k.hull(boxGeo(.7, .35, .7), L.hull2, [0, .66, .6]);
  k.glow(boxGeo(.08, .03, 1.9), L.accent, [0, .54, -.4]);
  k.pair('glow', () => boxGeo(.12, .05, .5), L.accent, [1.8, .05, .55], [0, .5, 0]);
  k.pair('hull', () => bodyGeo(.16, .22, 1.6, 8), L.trim, [1.4, -.25, -.1]);
  k.pair('glow', () => new THREE.SphereGeometry(.11, 8, 6), L.accent, [1.4, -.25, -.92]);
  k.pair('hull', () => boxGeo(.24, .18, .4), L.trim, [.55, .38, -1.0]);
  k.glow(new THREE.SphereGeometry(.22, 10, 8), L.accent, [0, .2, -1.95], [0, 0, 0], [1.6, .6, .6]);
  [-.9, -.3, .3, .9].forEach(x => k.engine(x, 0, 1.55, .2, L.trim, '#ff8a5a'));
}

const templates = [];
let bossTemplate = null;

function instance(tpl) {
  const g = tpl.clone();
  g.children[0].material = tpl.children[0].material.clone();
  g.userData = { ...tpl.userData };
  return g;
}

/** A new enemy craft of archetype `ti`, scaled to its gameplay size. */
export function createEnemyModel(ti, size) {
  if (!templates[ti]) {
    const L = ENEMY_LIVERY[ti] || ENEMY_LIVERY[0];
    const k = new Kit(L.accent, { emissive: L.accent, flare: 11, flareOpacity: .85 });
    BUILD[ti](k, L);
    const g = k.build('enemy:' + ti);
    g.scale.setScalar(size / .65 * .72);
    templates[ti] = g;
  }
  return instance(templates[ti]);
}

/** A new boss model: hull (children[0]), lights, flares and a shield ring (userData.ring). */
export function createBossModel() {
  if (!bossTemplate) {
    const k = new Kit(BOSS_LIVERY.accent, { emissive: BOSS_LIVERY.accent, flare: 7, flareOpacity: .8 });
    buildBossKit(k, BOSS_LIVERY);
    const g = k.build('boss');
    const ring = new THREE.Mesh(new THREE.TorusGeometry(2.7, .05, 6, 64),
      new THREE.MeshBasicMaterial({ color: 0xff3b30, transparent: true, opacity: .55, blending: THREE.AdditiveBlending, depthWrite: false }));
    ring.rotation.x = Math.PI / 2; ring.name = 'ring';
    g.add(ring);
    bossTemplate = g;
  }
  const g = instance(bossTemplate);
  g.userData.ring = g.getObjectByName('ring');
  return g;
}
