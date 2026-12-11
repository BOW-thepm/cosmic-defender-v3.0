// Sortie ship frame: the single source of truth that links heading, the visible
// ship orientation, the muzzles, the bolt direction and the reticle.
//
// Heading h (radians): 0 faces −z (Classic's forward); positive turns right
// (clockwise seen from above). Everything below is a pure function of h and a
// position on the combat plane, so the simulation, the renderer and the tests
// all agree by construction.
import { PLANE_Y, BOLT, RETICLE_RANGE } from '../../data/sortie.js';

/** Wrap an angle to (−π, π]. */
export function wrapAngle(a) {
  const TAU = Math.PI * 2;
  a %= TAU;
  if (a > Math.PI) a -= TAU;
  else if (a <= -Math.PI) a += TAU;
  return a;
}

/** Unit forward vector on the plane for heading h. */
export const forward = h => ({ x: Math.sin(h), y: 0, z: -Math.cos(h) });

/** Unit right vector on the plane for heading h. */
export const right = h => ({ x: Math.cos(h), y: 0, z: Math.sin(h) });

/** three.js rotation.y for a ship model (models face −z) pointing along heading h. */
export const shipYaw = h => -h;

/** three.js rotation.y for an enemy/boss model (models face +z) pointing along heading h. */
export const modelYaw = h => wrapAngle(Math.PI - h);

/**
 * A point given in an object's own frame (x right, z along the model's +z) to world offsets,
 * for an object with three.js rotation.y = yaw (the same rotation three.js applies).
 */
export function localToWorld(lx, lz, yaw) {
  const c = Math.cos(yaw), s = Math.sin(yaw);
  return { x: lx * c + lz * s, z: -lx * s + lz * c };
}

/** Muzzle positions on the plane: one at the nose, or two side by side for dual-cannon ships. */
export function muzzles(pos, h, dual = false) {
  const f = forward(h), r = right(h);
  const ox = pos.x + f.x * BOLT.MUZZLE_AHEAD, oz = pos.z + f.z * BOLT.MUZZLE_AHEAD;
  const offs = dual ? [-BOLT.DUAL_OFFSET, BOLT.DUAL_OFFSET] : [0];
  return offs.map(o => ({ x: ox + r.x * o, y: PLANE_Y, z: oz + r.z * o }));
}

/** Bolt velocity for heading h (bolts do not inherit the ship's velocity, so the reticle line is the bolt path). */
export function boltVelocity(h) {
  const f = forward(h);
  return { x: f.x * BOLT.SPEED, y: 0, z: f.z * BOLT.SPEED };
}

/** The reticle point: on the centre bolt line, `range` units ahead of the nose muzzle. */
export function reticlePoint(pos, h, range = RETICLE_RANGE) {
  const f = forward(h), m = muzzles(pos, h)[0];
  return { x: m.x + f.x * range, y: PLANE_Y, z: m.z + f.z * range };
}
