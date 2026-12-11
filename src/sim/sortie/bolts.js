// Sortie player bolts: fired from the ship frame, moved in fixed ticks and
// tested with swept collision against each target's hit shape.
//
// Records follow the existing entity convention ({ id, type, pos: Vector3, ... })
// so the presentation layer and snapshots handle them like Classic bullets;
// `vel` is a Vector3 too (snapshot v2 restores it).
import * as THREE from 'three';
import { BOLT, BOSS_CIRCLES, enemyRadius } from '../../data/sortie.js';
import { muzzles, boltVelocity, modelYaw } from './frame.js';
import { sweptTargetHit } from './collide.js';

/** New bolt records for one trigger pull. `nextId` supplies stable entity ids (state.newId in the game). */
export function fireBolts(shipPos, heading, dual, nextId) {
  const v = boltVelocity(heading);
  return muzzles(shipPos, heading, dual).map(m => ({
    id: nextId(), type: 'player',
    pos: new THREE.Vector3(m.x, m.y, m.z), vel: new THREE.Vector3(v.x, v.y, v.z),
    range: BOLT.RANGE,
  }));
}

/** Hit shape of a target record: the boss's circles in its own frame, or one circle by enemy type (drawn size, 2.2b). */
export function hitShape(target) {
  return target.boss ? BOSS_CIRCLES : enemyRadius(target.ti);
}

/**
 * Move every bolt one tick and resolve hits.
 *   bolts:   array of bolt records (edited in place: spent and expired bolts are removed)
 *   targets: [{ id, ti, boss, pos: {x,z}, px?, pz? (position at the start of the tick), heading? }]
 * Returns hits in bolt order: [{ boltId, targetId, t }] (t = contact point as a share of the tick).
 * A bolt hits the first target along its path this tick (earliest contact), then is spent.
 */
export function advanceBolts(bolts, targets, dt) {
  const hits = [];
  const bolt = { px: 0, pz: 0, x: 0, z: 0 };
  const tgt = { px: 0, pz: 0, x: 0, z: 0, yaw: 0 };
  for (let i = 0; i < bolts.length; i++) {
    const b = bolts[i];
    bolt.px = b.pos.x; bolt.pz = b.pos.z;
    b.pos.x += b.vel.x * dt; b.pos.z += b.vel.z * dt;
    b.range -= Math.hypot(b.vel.x, b.vel.z) * dt;
    bolt.x = b.pos.x; bolt.z = b.pos.z;
    let best = -1, who = null;
    for (const e of targets) {
      tgt.x = e.pos.x; tgt.z = e.pos.z; tgt.px = e.px ?? e.pos.x; tgt.pz = e.pz ?? e.pos.z;
      tgt.yaw = modelYaw(e.heading || 0);
      const t = sweptTargetHit(bolt, tgt, hitShape(e));
      if (t >= 0 && (best < 0 || t < best)) { best = t; who = e; }
    }
    if (who) { hits.push({ boltId: b.id, targetId: who.id, t: best }); b.spent = true; }
    else if (b.range <= 1e-6) b.spent = true; // (float tolerance: 90 ticks × 2/3 u = exactly the range)
  }
  for (let i = bolts.length - 1; i >= 0; i--) if (bolts[i].spent) bolts.splice(i, 1);
  return hits;
}
