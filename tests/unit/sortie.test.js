// Phase 2.2a/2.2b: Sortie. Orientation, camera (chase, fixed and the 2.2b cockpit),
// firing and collision must agree with each other; the flight model, the mission tick,
// collision and snapshots must be deterministic; and Sortie must stay reachable only
// through the guarded dynamic import (never from a production build).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import { G } from '../../src/core/state.js';
import { SHIPS } from '../../src/data/ships.js';
import { ET } from '../../src/data/enemies.js';
import { nextFloat } from '../../src/sim/rng.js';
import { rand } from '../../src/sim/random.js';
import { emptyInput, sampleInput } from '../../src/sim/tickInput.js';
import { InputManager } from '../../src/input/InputManager.js';
import { RemoteSource } from '../../src/input/sources/remote.js';
import { encodeInput, decodeInput, PACKET_SIZE, TYPE_INPUT, BTN } from '../../src/input/remoteProtocol.js';
import { fovFor } from '../../src/render/viewport.js';
import { snapshot, applySnapshot, validateSnapshot, stateHash, SCALAR_FIELDS } from '../../src/sim/snapshot.js';
import { PLANE_Y, ARENA, BOLT, HIT_RADIUS, BOSS_CIRCLES, BOSS_OUTLINE, RETICLE_RANGE, FLIGHT, enemyRadius } from '../../src/data/sortie.js';
import { forward, right, shipYaw, modelYaw, localToWorld, muzzles, boltVelocity, reticlePoint, wrapAngle } from '../../src/sim/sortie/frame.js';
import { createFlight, flightParams, controlsFromInput, stepFlight } from '../../src/sim/sortie/flight.js';
import { segmentCircle, sweptTargetHit } from '../../src/sim/sortie/collide.js';
import { intercept } from '../../src/sim/sortie/intercept.js';
import { fireBolts, advanceBolts, hitShape } from '../../src/sim/sortie/bolts.js';
import { createSortieState, spawnRand, isSortieSnapshot } from '../../src/sim/sortie/state.js';
import { chasePose, fixedPose, applyPose, cockpitPose, cockpitFov } from '../../src/render/sortieCamera.js';

const DT = 1 / 60;
const near = (a, b, eps = 1e-9) => Math.abs(a - b) <= eps;
const headings = Array.from({ length: 24 }, (_, i) => -Math.PI + (i + .5) * Math.PI * 2 / 24);
const ASPECTS = { desktop: 16 / 9, portrait: 390 / 844, landscape: 844 / 390 };
const camFor = aspect => new THREE.PerspectiveCamera(fovFor(aspect), aspect, .1, 700);
const ndc = (cam, p) => new THREE.Vector3(p.x, p.y ?? PLANE_Y, p.z).project(cam);
const seq = seed => { const r = { s: seed }; return () => nextFloat(r); };

// ── 1. One frame: heading → visible yaw → muzzles → bolt direction → reticle ──

test('frame: the visible ship yaw (three.js) points exactly along the firing direction', () => {
  const o = new THREE.Object3D();
  for (const h of headings) {
    o.rotation.set(0, shipYaw(h), 0); o.updateMatrixWorld();
    const nose = new THREE.Vector3(0, 0, -1).applyEuler(o.rotation);   // ship models face −z
    const wing = new THREE.Vector3(1, 0, 0).applyEuler(o.rotation);
    const f = forward(h), r = right(h), v = boltVelocity(h);
    assert.ok(near(nose.x, f.x) && near(nose.z, f.z), 'nose = forward at h=' + h);
    assert.ok(near(wing.x, r.x) && near(wing.z, r.z), 'right wing = right at h=' + h);
    assert.ok(near(v.x, f.x * BOLT.SPEED) && near(v.z, f.z * BOLT.SPEED) && v.y === 0, 'bolts fly along the nose');
    o.rotation.set(0, modelYaw(h), 0);                                  // enemy models face +z
    const enemyNose = new THREE.Vector3(0, 0, 1).applyEuler(o.rotation);
    assert.ok(near(enemyNose.x, f.x) && near(enemyNose.z, f.z), 'enemy model faces its heading');
  }
});

test('frame: localToWorld is the same rotation three.js applies', () => {
  const r = seq(3);
  for (let i = 0; i < 200; i++) {
    const yaw = (r() - .5) * 7, lx = (r() - .5) * 6, lz = (r() - .5) * 6;
    const v = new THREE.Vector3(lx, 0, lz).applyEuler(new THREE.Euler(0, yaw, 0));
    const w = localToWorld(lx, lz, yaw);
    assert.ok(near(v.x, w.x, 1e-12) && near(v.z, w.z, 1e-12));
  }
});

test('frame: muzzles, bolt path and reticle are one straight line from the nose', () => {
  for (const h of headings) {
    const pos = { x: 3, y: 0, z: -7 }, f = forward(h);
    const [m] = muzzles(pos, h), ret = reticlePoint(pos, h);
    assert.ok(near(m.x, pos.x + f.x * BOLT.MUZZLE_AHEAD) && near(m.z, pos.z + f.z * BOLT.MUZZLE_AHEAD));
    // The reticle lies on the bolt's path, RETICLE_RANGE ahead of the muzzle.
    const dx = ret.x - m.x, dz = ret.z - m.z;
    assert.ok(near(dx * f.z - dz * f.x, 0, 1e-9), 'collinear');
    assert.ok(near(Math.hypot(dx, dz), RETICLE_RANGE, 1e-9) && dx * f.x + dz * f.z > 0, 'ahead');
    const dual = muzzles(pos, h, true);
    assert.equal(dual.length, 2);
    assert.ok(near(Math.hypot(dual[0].x - dual[1].x, dual[0].z - dual[1].z), BOLT.DUAL_OFFSET * 2, 1e-9));
    assert.ok(near((dual[0].x + dual[1].x) / 2, m.x) && near((dual[0].z + dual[1].z) / 2, m.z), 'dual guns straddle the centre line');
    for (const d of dual) assert.equal(d.y, PLANE_Y);
  }
  assert.ok(near(wrapAngle(3 * Math.PI), Math.PI) && near(wrapAngle(-Math.PI), Math.PI) && near(wrapAngle(.5), .5));
});

// ── 2. Camera ↔ orientation ↔ firing: on screen ──

for (const [rigName, poseOf] of [['chase', (p, h) => chasePose(p, h)], ['fixed', p => fixedPose(p)], ['cockpit', (p, h) => cockpitPose(p, h)]]) {
  // 2.2b: the cockpit uses its own field of view (render/sortieCamera.js cockpitFov).
  const camFor = aspect => new THREE.PerspectiveCamera(rigName === 'cockpit' ? cockpitFov(aspect) : fovFor(aspect), aspect, .1, 700);
  for (const [view, aspect] of Object.entries(ASPECTS)) {
    if (rigName !== 'cockpit') test(`camera (${rigName}, ${view}): the nose, bolt path and reticle line up on screen`, () => {
      const cam = camFor(aspect), o = new THREE.Object3D();
      for (const h of headings) {
        const pos = { x: -4, y: 0, z: 9 };
        applyPose(cam, poseOf(pos, h));
        const s = ndc(cam, pos), ret = ndc(cam, reticlePoint(pos, h));
        const m = muzzles(pos, h)[0];
        if (rigName === 'chase') {
          // The ship sits centred in the lower part of the screen and its nose points straight up.
          assert.ok(near(s.x, 0, 1e-9), `ship centred (x=${s.x})`);
          assert.ok(s.y < -.12 && s.y > -.7, `ship low on screen (y=${s.y.toFixed(3)})`);
          assert.ok(near(ret.x, 0, 1e-9) && ret.y > s.y && ret.y < .8, `reticle straight above the ship (y=${ret.y.toFixed(3)})`);
        }
        // Visible nose: the model's own −z tip, rotated by the yaw the renderer will use.
        o.rotation.set(0, shipYaw(h), 0);
        const tip = new THREE.Vector3(0, 0, -2).applyEuler(o.rotation).add(new THREE.Vector3(pos.x, PLANE_Y, pos.z));
        // A point on the bolt path that is in front of the camera (in the fixed view, flying towards the
        // camera puts the reticle itself behind it: 2.2b must clamp the drawn reticle there).
        const f = forward(h), ahead = { x: m.x + f.x * 3, z: m.z + f.z * 3 };
        const inFront = p => new THREE.Vector3(p.x, PLANE_Y, p.z).applyMatrix4(cam.matrixWorldInverse).z < -cam.near;
        const pathPt = inFront(reticlePoint(pos, h)) ? ret : ndc(cam, ahead);
        const n = ndc(cam, tip), mm = ndc(cam, m);
        // On screen, ship → nose tip and muzzle → path are the same direction (fire where the nose points).
        const ax = (n.x - s.x) * aspect, ay = n.y - s.y, bx = (pathPt.x - mm.x) * aspect, by = pathPt.y - mm.y;
        if (Math.hypot(bx, by) < 1e-6) continue; // fixed rig, heading straight at the camera
        const cross = (ax * by - ay * bx) / (Math.hypot(ax, ay) * Math.hypot(bx, by));
        assert.ok(Math.abs(cross) < 1e-6 && ax * bx + ay * by > 0, `nose and bolt path agree on screen at h=${h.toFixed(2)}`);
      }
    });

    test(`camera (${rigName}, ${view}): the combat plane maps to the screen one-to-one`, () => {
      const cam = camFor(aspect), r = seq(17), ray = new THREE.Raycaster(), plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -PLANE_Y);
      let checked = 0;
      for (let i = 0; i < 400; i++) {
        const pos = { x: (r() - .5) * 80, y: 0, z: (r() - .5) * 80 }, h = (r() - .5) * 6.2;
        applyPose(cam, poseOf(pos, h));
        const f = forward(rigName === 'chase' ? h : 0), rt = right(rigName === 'chase' ? h : 0);
        const p = { x: pos.x + f.x * (r() * 40 - 5) + rt.x * (r() - .5) * 30, z: pos.z + f.z * (r() * 40 - 5) + rt.z * (r() - .5) * 30 };
        const q = ndc(cam, p);
        if (Math.abs(q.x) > 1 || Math.abs(q.y) > 1 || q.z > 1) continue; // only points actually on screen
        ray.setFromCamera(new THREE.Vector2(q.x, q.y), cam);
        const hit = ray.ray.intersectPlane(plane, new THREE.Vector3());
        assert.ok(hit && near(hit.x, p.x, 1e-6) && near(hit.z, p.z, 1e-6), 'screen point maps back to the same plane point');
        checked++;
      }
      assert.ok(checked > (rigName === 'cockpit' ? 60 : 150), 'enough on-screen samples: ' + checked); // a low cockpit eye sees less of the plane
    });

    test(`camera (${rigName}, ${view}): lined up on screen ⇔ hit in the simulation`, () => {
      // For random shots and targets, "the bolt path crosses the target's drawn hit circle on screen"
      // must agree with the simulation's own swept collision. (In Classic this fails: F2 of the assessment.)
      const cam = camFor(aspect), r = seq(29);
      let agree = 0, hits = 0, misses = 0;
      for (let i = 0; i < 1500; i++) {
        const pos = { x: (r() - .5) * 60, y: 0, z: (r() - .5) * 60 }, h = (r() - .5) * 6.2;
        applyPose(cam, poseOf(pos, h));
        const ti = Math.floor(r() * 3), rad = HIT_RADIUS[ti];
        const f = forward(h), rt = right(h), along = 4 + r() * 50, side = (r() - .5) * 6;
        const c = { x: pos.x + f.x * along + rt.x * side, z: pos.z + f.z * along + rt.z * side };
        const [m] = muzzles(pos, h), end = { x: m.x + f.x * BOLT.RANGE, z: m.z + f.z * BOLT.RANGE };
        // Simulation: does the centre bolt's whole flight touch the circle?
        const sim = segmentCircle(m.x, m.z, end.x, end.z, c.x, c.z, rad) >= 0;
        const lineDist = Math.abs((c.x - m.x) * f.z - (c.z - m.z) * f.x);
        if (Math.abs(lineDist - rad) < .03) continue; // tangent cases: polygon approximation below
        // Screen: project the circle (as a 96-gon) and the bolt path, clipped to what is in front of the camera.
        const camSpace = p => new THREE.Vector3(p.x, PLANE_Y, p.z).applyMatrix4(cam.matrixWorldInverse);
        if (camSpace(c).z > -cam.near - rad) continue;
        let a = camSpace(m), b = camSpace(end);
        const zc = -cam.near * 2;
        if (a.z > zc && b.z > zc) continue;
        if (a.z > zc) a = a.clone().lerp(b, (a.z - zc) / (a.z - b.z));
        if (b.z > zc) b = b.clone().lerp(a, (b.z - zc) / (b.z - a.z));
        const P = v => { const w = v.clone().applyMatrix4(cam.projectionMatrix); return [w.x * aspect, w.y]; };
        const A = P(a), B = P(b);
        const poly = Array.from({ length: 96 }, (_, k) => {
          const t = k / 96 * Math.PI * 2;
          return P(camSpace({ x: c.x + Math.cos(t) * rad, z: c.z + Math.sin(t) * rad }));
        });
        const screen = segTouchesPoly(A, B, poly);
        if (screen === sim) agree++; else assert.fail(`disagree at sample ${i}: sim ${sim}, screen ${screen}`);
        sim ? hits++ : misses++;
      }
      assert.ok(hits > 100 && misses > 100, `both outcomes sampled (hits ${hits}, misses ${misses}, agree ${agree})`);
    });
  }
}

function segTouchesPoly(A, B, poly) {
  const inside = p => { let c = false; for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if ((yi > p[1]) !== (yj > p[1]) && p[0] < (xj - xi) * (p[1] - yi) / (yj - yi) + xi) c = !c; } return c; };
  if (inside(A) || inside(B)) return true;
  const cr = (o, p, q) => (p[0] - o[0]) * (q[1] - o[1]) - (p[1] - o[1]) * (q[0] - o[0]);
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const C = poly[j], D = poly[i];
    if (cr(A, B, C) * cr(A, B, D) <= 0 && cr(C, D, A) * cr(C, D, B) <= 0) return true;
  }
  return false;
}

// ── 3. Flight model ──

test('flight: top speed matches Classic (mv × 9), turn rate from agility, momentum and braking', () => {
  const ship = SHIPS[0], p = flightParams(ship);
  assert.equal(p.maxSpeed, ship.mv * 9);
  assert.ok(near(p.turnRate, FLIGHT.TURN_BASE + FLIGHT.TURN_PER_AG * ship.ag));
  assert.ok(flightParams(SHIPS[1]).turnRate < flightParams(SHIPS[2]).turnRate, 'Titan turns slower than Phantom');
  assert.ok(near(flightParams(ship, 1.2).maxSpeed, ship.mv * 9 * 1.2), 'Afterburner bonus applies');

  const pos = { x: 0, y: 0, z: 0 }, fl = createFlight();
  for (let i = 0; i < 180; i++) stepFlight(pos, fl, { turn: 0, thrust: 1 }, p, DT);
  assert.ok(near(fl.vx, 0, 1e-9) && near(-fl.vz, p.maxSpeed, .01), 'full thrust reaches top speed along −z');
  for (let i = 0; i < 60; i++) stepFlight(pos, fl, { turn: 1, thrust: 0 }, p, DT);
  assert.ok(near(fl.heading, wrapAngle(p.turnRate), 1e-9), 'one second of full turn = turnRate radians');
  for (let i = 0; i < 180; i++) stepFlight(pos, fl, { turn: 0, thrust: 0 }, p, DT);
  assert.ok(Math.hypot(fl.vx, fl.vz) < p.maxSpeed * .01, 'coasting slows to a stop');
  for (let i = 0; i < 240; i++) stepFlight(pos, fl, { turn: 0, thrust: -1 }, p, DT);
  const f = forward(fl.heading);
  assert.ok(near(fl.vx * f.x + fl.vz * f.z, -p.maxSpeed * .25, .01), 'reverse thrust is a quarter of top speed');
  assert.equal(pos.y, PLANE_Y);
});

test('flight: world-space arena bounds hold for any screen, and the heading stays wrapped', () => {
  const p = flightParams(SHIPS[2], 1.5), pos = { x: 0, y: 0, z: 0 }, fl = createFlight();
  let maxD = 0;
  for (let i = 0; i < 60 * 60; i++) {
    stepFlight(pos, fl, { turn: i % 600 < 20 ? 1 : 0, thrust: 1 }, p, DT);
    maxD = Math.max(maxD, Math.hypot(pos.x, pos.z));
    assert.ok(fl.heading > -Math.PI && fl.heading <= Math.PI);
  }
  assert.ok(maxD <= ARENA.HARD_RADIUS + 1e-9, 'never beyond the hard edge: ' + maxD);
  assert.ok(maxD > ARENA.SOFT_RADIUS, 'the soft edge can be crossed');
});

test('flight: deterministic: the same inputs give bit-identical state', () => {
  const run = () => {
    const p = flightParams(SHIPS[4]), pos = { x: 1, y: 0, z: -2 }, fl = createFlight(), r = seq(99);
    for (let i = 0; i < 3000; i++) stepFlight(pos, fl, { turn: r() * 2 - 1, thrust: r() * 2 - 1 }, p, DT);
    return JSON.stringify([pos, fl]);
  };
  assert.equal(run(), run());
});

// ── 4. Input: every existing device, phone protocol 2 unchanged ──

test('input: flight controls come from the existing TickInput (keys, sticks, phone)', () => {
  assert.deepEqual(controlsFromInput({ ...emptyInput(), mx: 1, my: 1 }), { turn: 1, thrust: 1 });
  assert.deepEqual(controlsFromInput({ ...emptyInput(), mx: -2, my: -.5 }), { turn: -1, thrust: -.5 });
  assert.deepEqual(controlsFromInput(emptyInput()), { turn: 0, thrust: 0 });
});

test('input: a protocol-2 phone packet drives Sortie flight with no protocol change', () => {
  // The protocol is exactly as shipped in Phase 2.1.
  assert.equal(PACKET_SIZE, 8); assert.equal(TYPE_INPUT, 0x21);
  assert.deepEqual(BTN, { FIRE: 1, ABILITY: 2, PAUSE: 4, SECONDARY: 8 });
  const pkt = encodeInput({ seq: 1, x: .5, y: -1, buttons: 0 });
  assert.deepEqual([...new Uint8Array(pkt)], [0x21, 1, 0, 0, 0, 64, 129, 0]);
  const im = new InputManager(), rs = im.add(new RemoteSource());
  rs.beginLink(); assert.ok(rs.receive(pkt, 1000));
  im.update(1000);
  const ctl = controlsFromInput(sampleInput(im, 0, true));
  assert.ok(near(ctl.turn, decodeInput(pkt).x) && near(ctl.thrust, -1), JSON.stringify(ctl));
});

// ── 5. Collision ──

test('collide: segment vs circle basics', () => {
  assert.ok(near(segmentCircle(-5, 0, 5, 0, 0, 0, 1), .4));
  assert.equal(segmentCircle(-5, 2, 5, 2, 0, 0, 1), -1);
  assert.equal(segmentCircle(0, 0, 5, 0, 0, 0, 1), 0, 'starting inside counts');
  assert.equal(segmentCircle(-5, 0, -2, 0, 0, 0, 1), -1, 'stops short');
  assert.equal(segmentCircle(2, 0, 5, 0, 0, 0, 1), -1, 'already past');
});

test('collide: no tunnelling: a bolt 100× faster than today still hits the smallest target', () => {
  const v = BOLT.SPEED * 100, r = HIT_RADIUS[0];
  // One tick carries the bolt 66 units, straight through a drone; a start/end distance check would miss.
  const t = sweptTargetHit({ px: 0, pz: 30, x: 0, z: 30 - v * DT }, { x: .3, z: 0 }, r);
  assert.ok(t > 0 && t < 1);
  assert.ok(Math.hypot(0 - .3, 30 - v * DT) > r && Math.hypot(0 - .3, 30) > r, 'neither end touches');
});

test('collide: target motion within the tick is accounted for (relative sweep)', () => {
  // The bolt sits still; a fast target crosses it within one tick.
  assert.ok(sweptTargetHit({ px: 0, pz: 0, x: 0, z: 0 }, { px: -3, pz: 0, x: 3, z: 0 }, .64) >= 0);
  // Moving side by side: no false hit.
  assert.equal(sweptTargetHit({ px: 0, pz: 0, x: 0, z: -5 }, { px: 3, pz: 0, x: 3, z: -5 }, .64), -1);
});

test('collide: the boss circles cover its hull outline and turn with the boss', () => {
  const outline = [...BOSS_OUTLINE, ...BOSS_OUTLINE.map(([x, z]) => [-x, z])];
  for (const [x, z] of outline) assert.ok(BOSS_CIRCLES.some(c => Math.hypot(x - c.x, z - c.z) <= c.r), `outline point ${x},${z} covered`);
  // Outer wing tip (2.3, 0.45) in the boss frame: hit in every orientation, where three.js would draw it.
  for (const h of headings) {
    const yaw = modelYaw(h), w = new THREE.Vector3(2.3, 0, .45).applyEuler(new THREE.Euler(0, yaw, 0));
    const bx = 10, bz = -20, f = forward(h + Math.PI / 2);
    const tip = { x: bx + w.x, z: bz + w.z };
    const t = sweptTargetHit({ px: tip.x - f.x * 3, pz: tip.z - f.z * 3, x: tip.x + f.x * 3, z: tip.z + f.z * 3 }, { x: bx, z: bz, yaw }, BOSS_CIRCLES);
    assert.ok(t >= 0, 'wing tip hit at h=' + h.toFixed(2));
  }
  assert.equal(hitShape({ boss: true }), BOSS_CIRCLES);
  assert.equal(hitShape({ ti: 2 }), enemyRadius(2));
  assert.ok(enemyRadius(2) > HIT_RADIUS[2], '2.2b: cockpit craft are drawn larger, and hit as drawn');
  assert.equal(HIT_RADIUS.length, ET.length, 'a hit radius for every enemy type');
});

// ── 6. Intercept (lead) ──

test('intercept: meeting point is consistent and solvable cases are found', () => {
  const s = intercept({ x: 0, z: 0 }, 40, { x: 0, z: -20 }, { x: 0, z: 0 });
  assert.ok(near(s.t, .5) && near(s.z, -20));
  const r = seq(5);
  for (let i = 0; i < 500; i++) {
    const from = { x: r() * 10, z: r() * 10 }, tg = { x: (r() - .5) * 80, z: (r() - .5) * 80 }, v = { x: (r() - .5) * 20, z: (r() - .5) * 20 };
    const k = intercept(from, 40, tg, v);
    assert.ok(k, 'a 40 u/s bolt can always catch a ≤ 15 u/s target');
    assert.ok(near(Math.hypot(k.x - from.x, k.z - from.z), 40 * k.t, 1e-7), 'bolt travel = distance');
    assert.ok(near(k.x, tg.x + v.x * k.t, 1e-9) && near(k.z, tg.z + v.z * k.t, 1e-9), 'target is there then');
  }
  assert.equal(intercept({ x: 0, z: 0 }, 10, { x: 0, z: -20 }, { x: 0, z: -30 }), null, 'faster receding target: no solution');
});

// ── 7. Bolts and the full orientation → hit chain ──

test('bolts: fired from the muzzles along the heading; expire at range; first target in line is hit', () => {
  let id = 1; const nid = () => id++;
  assert.equal(fireBolts({ x: 0, z: 0 }, .3, false, nid).length, 1);
  const two = fireBolts({ x: 0, z: 0 }, .3, true, nid);
  assert.equal(two.length, 2); assert.ok(two[0].pos.isVector3 && two[0].vel.isVector3);
  // Range: a bolt alone lives RANGE / SPEED seconds.
  const lone = fireBolts({ x: 0, z: 0 }, 0, false, nid); let ticks = 0;
  while (lone.length && ticks < 1000) { advanceBolts(lone, [], DT); ticks++; }
  assert.equal(ticks, Math.ceil(BOLT.RANGE / BOLT.SPEED / DT));
  // Two targets in line: the nearer one is hit, once.
  const b = fireBolts({ x: 0, z: 0 }, 0, false, nid);
  const tg = [{ id: 501, ti: 0, pos: { x: 0, z: -30 } }, { id: 500, ti: 2, pos: { x: 0, z: -12 } }];
  const all = [];
  for (let i = 0; i < 120 && b.length; i++) all.push(...advanceBolts(b, tg, DT));
  assert.equal(all.length, 1); assert.equal(all[0].targetId, 500); assert.equal(b.length, 0);
});

test('chain: turn to the lead point, fire, hit: every constant-velocity target is hit', () => {
  // Heading → muzzle → bolt → swept hit, with targets moving each tick as the simulation will move them.
  const run = withLead => {
    const r = seq(4242); let hits = 0, fired = 0; const log = [];
    for (let n = 0; n < 300; n++) {
      const ship = { x: (r() - .5) * 20, y: 0, z: (r() - .5) * 20 };
      const ti = Math.floor(r() * 3), ang = r() * Math.PI * 2, dist = 12 + r() * 30;
      const target = { id: 1000 + n, ti, pos: { x: ship.x + Math.sin(ang) * dist, z: ship.z - Math.cos(ang) * dist } };
      const sp = ET[ti].spd * (1 + r() * .8), va = r() * Math.PI * 2, vel = { x: Math.sin(va) * sp, z: Math.cos(va) * sp };
      // Aim: iterate muzzle ↔ heading (the muzzle moves with the heading).
      let h = Math.atan2(target.pos.x - ship.x, -(target.pos.z - ship.z));
      for (let k = 0; k < 4 && withLead; k++) {
        const m = muzzles(ship, h)[0], sol = intercept(m, BOLT.SPEED, target.pos, vel);
        h = Math.atan2(sol.x - ship.x, -(sol.z - ship.z));
      }
      let id = 1; const bolts = fireBolts(ship, h, false, () => id++); fired++;
      let hitTick = -1;
      for (let t = 0; t < 120 && bolts.length; t++) {
        target.px = target.pos.x; target.pz = target.pos.z;
        target.pos.x += vel.x * DT; target.pos.z += vel.z * DT;     // targets move, then bolts sweep
        if (advanceBolts(bolts, [target], DT).length) { hits++; hitTick = t; }
      }
      log.push(hitTick);
    }
    return { hits, fired, log: log.join(',') };
  };
  const led = run(true), led2 = run(true), plain = run(false);
  assert.equal(led.hits, led.fired, `lead-aimed shots: ${led.hits}/${led.fired}`);
  assert.equal(led.log, led2.log, 'deterministic');
  assert.ok(plain.hits < plain.fired, `without lead some shots miss (${plain.hits}/${plain.fired}): the lead indicator in 2.2c has a purpose`);
});

// ── 8. Separate spawn stream ──

test('rng: Sortie spawns come from their own stream, independent of combat randomness', () => {
  const draw = (seed, combatDraws) => {
    const st = createSortieState(seed); G.rng = { s: seed };
    const out = [];
    for (let i = 0; i < 50; i++) { for (let k = 0; k < combatDraws(i); k++) rand(); out.push(spawnRand(st)); }
    return out;
  };
  const a = draw(77, () => 0), b = draw(77, i => (i * 7) % 5);
  assert.deepEqual(a, b, 'combat draws do not change the spawn sequence');
  assert.notDeepEqual(draw(78, () => 0), a, 'a different seed gives different spawns');
  G.rng = { s: 77 }; const combat = Array.from({ length: 50 }, () => rand());
  assert.notDeepEqual(combat, a, 'the spawn stream is not the combat stream');
});

// ── 9. Snapshots: Classic format unchanged; Sortie as version 2 ──

test('snapshot: a Classic snapshot keeps exactly the version-1 shape', () => {
  G.sortie = null; G.ship = { pos: new THREE.Vector3(1, 2, 5), rz: .1 };
  G.enemies = [{ id: 1, ti: 0, boss: false, pos: new THREE.Vector3(0, 1, -40), hp: 1 }];
  G.bullets = []; G.powerups = [];
  const s = snapshot();
  assert.equal(s.v, 1);
  assert.ok(!('mode' in s) && !('sortie' in s));
  const expected = ['v', 'phase', ...SCALAR_FIELDS, 'rng', 'cam', 'timers', 'lvlChoices', 'runAchs', 'ship', 'enemies', 'bullets', 'powerups'];
  assert.deepEqual(Object.keys(s), expected);
});

test('snapshot: a Sortie mission round-trips as version 2 with velocities, and v1 clears it', () => {
  G.sortie = createSortieState(9);
  G.sortie.flight = { heading: 1.234, vx: 3.5, vz: -2.25 };
  spawnRand(G.sortie);
  G.ship = { pos: new THREE.Vector3(4, 0, -6), rz: 0 };
  let id = 10; G.bullets = fireBolts(G.ship.pos, 1.234, true, () => id++);
  G.enemies = [{ id: 20, ti: 1, boss: false, pos: new THREE.Vector3(9, 0, -30), vel: new THREE.Vector3(1, 0, 2), heading: .5, hp: 2 }];
  G.powerups = [];
  const s = JSON.parse(JSON.stringify(snapshot()));
  assert.equal(s.v, 2); assert.equal(s.mode, 'sortie'); assert.ok(isSortieSnapshot(s));
  validateSnapshot(s);
  const h = stateHash(s);
  G.sortie.flight.heading = 0; // the snapshot holds a copy, not a reference
  assert.equal(s.sortie.flight.heading, 1.234);
  applySnapshot(s);
  assert.deepEqual(G.sortie, s.sortie);
  assert.ok(G.bullets[0].vel.isVector3 && G.enemies[0].vel.isVector3 && G.enemies[0].pos.isVector3);
  assert.equal(stateHash(snapshot()), h, 'restore reproduces the same state');
  // A Classic (v1) snapshot leaves no Sortie state behind.
  G.sortie = null; const v1 = JSON.parse(JSON.stringify(snapshot()));
  G.sortie = createSortieState(1); applySnapshot(v1);
  assert.equal(G.sortie, null);
  assert.throws(() => validateSnapshot({ ...s, sortie: undefined }), /sortie block/);
  assert.throws(() => validateSnapshot({ ...s, v: 3 }), /unsupported version/);
  G.sortie = null;
});

// ── 10. Hidden: reachable only through the guarded dynamic import (2.2b) ──

test('2.2b stays hidden: Classic imports no Sortie module; the only way in is the __SORTIE__-guarded dynamic import', async () => {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
  const entries = ['src/main.js', 'src/controller/main.js'].map(p => join(root, p));
  const seen = new Set(), stack = [...entries], dynamic = [];
  while (stack.length) {
    const f = stack.pop(); if (seen.has(f) || !existsSync(f)) continue; seen.add(f);
    const src = readFileSync(f, 'utf8');
    // Static imports only: they are what every page loads.
    for (const m of src.matchAll(/(?:import|export)\s[^'"]*?from\s*['"](\.[^'"]+)['"]|import\s*['"](\.[^'"]+)['"]/g)) {
      stack.push(resolve(dirname(f), m[1] || m[2]));
    }
    for (const m of src.matchAll(/import\(\s*['"](\.[^'"]+)['"]\s*\)/g)) dynamic.push({ from: f, to: resolve(dirname(f), m[1]) });
  }
  const sortie = [...seen].filter(f => /sortie/i.test(f));
  assert.ok(seen.size > 40, 'import graph walked: ' + seen.size + ' files');
  assert.deepEqual(sortie, [], 'Sortie modules statically reachable from the game: ' + sortie.join(', '));
  // Exactly one dynamic route into Sortie: main.js → sortie/boot.js, behind the build flag and ?sortie=1.
  const routes = dynamic.filter(d => /sortie/i.test(d.to));
  assert.equal(routes.length, 1);
  assert.equal(routes[0].from, join(root, 'src/main.js'));
  assert.equal(routes[0].to, join(root, 'src/sortie/boot.js'));
  const main = readFileSync(join(root, 'src/main.js'), 'utf8');
  assert.match(main, /if \(typeof __SORTIE__ !== 'undefined' && __SORTIE__ && new URLSearchParams\(location\.search\)\.get\('sortie'\) === '1'\) \{\s*import\('\.\/sortie\/boot\.js'\)/);
  // The flag is false for a production build (no VITE_SORTIE, not a Vercel preview), true on the dev server.
  const saved = { a: process.env.VITE_SORTIE, b: process.env.VERCEL_ENV };
  delete process.env.VITE_SORTIE; delete process.env.VERCEL_ENV;
  try {
    const cfg = (await import(join(root, 'vite.config.js'))).default;
    const flag = mode => cfg({ mode, command: mode === 'production' ? 'build' : 'serve' }).define.__SORTIE__;
    assert.equal(flag('production'), 'false');
    assert.equal(flag('development'), 'true');
    process.env.VERCEL_ENV = 'preview'; assert.equal(flag('production'), 'true', 'Vercel preview builds include it');
    process.env.VERCEL_ENV = 'production'; assert.equal(flag('production'), 'false', 'Vercel production builds do not');
  } finally {
    if (saved.a === undefined) delete process.env.VITE_SORTIE; else process.env.VITE_SORTIE = saved.a;
    if (saved.b === undefined) delete process.env.VERCEL_ENV; else process.env.VERCEL_ENV = saved.b;
  }
});

// ── 11. Phase 2.2b: cockpit, controls and the Sortie mission tick ──

import { sortieControls } from '../../src/sim/sortie/flight.js';
import { startSortie, sortieStep, bearingTo } from '../../src/sim/sortie/mission.js';
import { drain, clearEvents } from '../../src/sim/sortie/events.js';
import { RULES, waveSize, ENEMY_SCALE } from '../../src/data/sortie.js';

for (const [view, aspect] of Object.entries(ASPECTS)) {
  test(`cockpit (${view}): the bolt line is the screen's vertical centre line and the reticle sits on it`, () => {
    const cam = new THREE.PerspectiveCamera(cockpitFov(aspect), aspect, .1, 700);
    for (const h of headings) {
      const pos = { x: 7, y: 0, z: -3 };
      applyPose(cam, cockpitPose(pos, h));
      const f = forward(h);
      for (const m of [muzzles(pos, h)[0]]) {
        for (const d of [3, 12, 24, 40, 60]) {
          const q = ndc(cam, { x: m.x + f.x * d, z: m.z + f.z * d });
          assert.ok(near(q.x, 0, 1e-9) && q.z < 1, `bolt line at ${d}u projects to x=0 (x=${q.x})`);
        }
      }
      const ret = ndc(cam, reticlePoint(pos, h));
      assert.ok(near(ret.x, 0, 1e-9) && ret.y < .05 && ret.y > -.3, `reticle on the centre line, just below the middle (y=${ret.y.toFixed(3)})`);
    }
    // A wider view than Classic's on every screen shape, never fish-eyed.
    const hfov = 2 * Math.atan(Math.tan(cockpitFov(aspect) * Math.PI / 360) * aspect) * 180 / Math.PI;
    assert.ok(hfov >= 55 && cockpitFov(aspect) <= 100, `horizontal ${hfov.toFixed(1)}°, vertical ${cockpitFov(aspect).toFixed(1)}°`);
  });
}

test('controls: keys/sticks turn and throttle around cruise; the mouse turns outside a dead zone', () => {
  const c = (o) => sortieControls({ ...emptyInput(), ...o });
  assert.deepEqual(c({}), { turn: 0, thrust: FLIGHT.CRUISE });
  assert.equal(c({ my: 1 }).thrust, 1);
  assert.equal(c({ my: -1 }).thrust, -1, 'full back = reverse (scaled by FLIGHT.REVERSE in stepFlight)');
  assert.equal(c({ mx: 1 }).turn, 1); assert.equal(c({ mx: -.5 }).turn, -.5);
  assert.equal(c({ sx: FLIGHT.MOUSE_DEADZONE * .9 }).turn, 0, 'inside the dead zone');
  assert.equal(c({ sx: -FLIGHT.MOUSE_FULL }).turn, -1, 'full turn at MOUSE_FULL');
  assert.ok(c({ sx: .3 }).turn > 0 && c({ sx: .3 }).turn < 1);
  assert.equal(c({ mx: -1, sx: 1 }).turn, -1, 'a key or stick overrides the mouse');
});

const script = t => ({ ...emptyInput(), mx: Math.sin(t / 41), my: Math.cos(t / 67) * .9, fire: (t % 200) < 120, taps: t % 31 === 0 ? 1 : 0, spc: t % 700 === 350 ? 1 : 0, sec: t % 260 === 90 ? 1 : 0 });
function fly(seed, sel, ticks, from = 0) { for (let t = from; t < from + ticks && G.running; t++) sortieStep(script(t)); }

test('mission: the same seed and inputs give the same Sortie; another seed gives another', () => {
  const run = seed => { startSortie(seed, 0); fly(seed, 0, 3600); clearEvents(); return [stateHash(snapshot(), ['runId']), G.tick, G.kills, G.wave]; };
  const a = run(1234), b = run(1234), c = run(999);
  assert.deepEqual(a, b);
  assert.notEqual(a[0], c[0]);
  assert.ok(a[2] > 0, 'the scripted pilot scores kills: ' + a[2]);
  G.sortie = null;
});

test('mission: snapshot v2 mid-Sortie, restore, continue = uninterrupted', () => {
  startSortie(77, 3); fly(77, 3, 1500);
  const s = JSON.parse(JSON.stringify(snapshot()));
  assert.equal(s.v, 2); assert.equal(s.mode, 'sortie'); assert.ok(isSortieSnapshot(s));
  fly(77, 3, 1200, 1500); const straight = stateHash(snapshot(), ['runId']);
  startSortie(5, 0); fly(5, 0, 300); // something else in between
  applySnapshot(s); fly(77, 3, 1200, 1500);
  assert.equal(stateHash(snapshot(), ['runId']), straight);
  clearEvents(); G.sortie = null;
});

test('mission: enemies come from every direction relative to the nose', () => {
  const quad = [0, 0, 0, 0];
  for (let seed = 1; seed <= 40; seed++) {
    startSortie(seed, 0);
    let seen = new Set();
    for (let t = 0; t < 2400 && G.running; t++) {
      sortieStep({ ...emptyInput(), mx: Math.sin(t / 50) });
      for (const e of G.enemies) if (!seen.has(e.id)) {
        seen.add(e.id);
        if (seen.size === 1) continue; // the very first contact is placed ahead on purpose
        const rel = wrapAngle(bearingTo(G.ship.pos.x, G.ship.pos.z, e.pos.x, e.pos.z) - G.sortie.flight.heading);
        quad[Math.floor((rel + Math.PI) / (Math.PI / 2)) % 4]++;
      }
    }
  }
  const n = quad.reduce((a, b) => a + b);
  assert.ok(quad.every(q => q > n * .12), 'spawns per quadrant (behind-left, left, right, behind-right…): ' + quad.join(','));
  clearEvents(); G.sortie = null;
});

test('mission: the first contact appears ahead; wave sizes grow; enemies are bigger targets than in Classic', () => {
  startSortie(3, 0);
  for (let t = 0; t < 120 && !G.enemies.length; t++) sortieStep(emptyInput());
  const e = G.enemies[0];
  assert.ok(Math.abs(wrapAngle(bearingTo(0, 0, e.pos.x, e.pos.z))) < .45);
  assert.ok(waveSize(1) < waveSize(3) && waveSize(30) === 24);
  assert.ok(ENEMY_SCALE > 1 && hitShape({ ti: 0 }) > HIT_RADIUS[0]);
  clearEvents(); G.sortie = null;
});

test('mission: shield takes hits first, the overflow reaches the hull, and recharge waits after a hit', () => {
  startSortie(8, 0);
  G.shield = 5; G.sortie.regenT = 10; const hp = G.hp; // no recharge before the hit
  // An enemy bolt aimed straight at the ship from 3 units ahead.
  G.bullets.push({ id: 999, type: 'enemy', col: '#ff0000', pos: new THREE.Vector3(0, 0, -3), vel: new THREE.Vector3(0, 0, 20), range: 40 });
  for (let t = 0; t < 12; t++) sortieStep({ ...emptyInput(), my: -1 });
  const dmg = RULES.BOLT_DAMAGE(1);
  assert.equal(G.shield, 0);
  assert.ok(near(G.hp, hp - dmg * (1 - 5 / (dmg * RULES.SHIELD_ABSORB)), 1e-9), `hull ${G.hp}`);
  for (let t = 0; t < 60; t++) sortieStep({ ...emptyInput(), my: -1 });
  assert.equal(G.shield, 0, 'no recharge within the delay');
  for (let t = 0; t < 180; t++) sortieStep({ ...emptyInput(), my: -1 });
  assert.ok(G.shield > 0, 'recharging after the delay');
  const ev = []; drain(x => ev.push(x.type));
  assert.ok(ev.includes('damage'));
  G.sortie = null;
});

test('mission: a destroyed ship ends the Sortie without touching storage or Classic records', () => {
  // The Sortie tick and everything it imports never reach storage, Classic lifecycle or the DOM.
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
  const seen = new Set(), stack = [join(root, 'src/sim/sortie/mission.js')];
  while (stack.length) {
    const f = stack.pop(); if (seen.has(f) || !existsSync(f)) continue; seen.add(f);
    for (const m of readFileSync(f, 'utf8').matchAll(/(?:import|export)\s[^'"]*?from\s*['"](\.[^'"]+)['"]/g)) stack.push(resolve(dirname(f), m[1]));
  }
  const bad = [...seen].filter(f => /core\/storage|game\/|ui\/|render\/|audio\//.test(f));
  assert.deepEqual(bad, [], 'mission.js reaches: ' + bad.join(', '));
  startSortie(4, 2); G.hp = 1; G.shield = 0;
  G.bullets.push({ id: 998, type: 'enemy', col: '#ff0000', pos: new THREE.Vector3(0, 0, -2), vel: new THREE.Vector3(0, 0, 20), range: 40 });
  for (let t = 0; t < 30 && G.running; t++) sortieStep(emptyInput());
  assert.equal(G.over, true); assert.equal(G.running, false);
  const ev = []; drain(x => ev.push(x.type));
  assert.ok(ev.includes('destroyed'));
  G.sortie = null; G.over = false;
});
