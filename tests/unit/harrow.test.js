// Phase 2.3c-4a: Harrow Industrial Zone. The station's layout data, its geometry and the flight
// model's area rules must agree: every structure that stands up through the combat plane lies
// inside a keep-out shape; the ship can neither leave the zone nor enter a structure; the zone
// is deterministic and restores exactly; and the default arena is untouched.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { G } from '../../src/core/state.js';
import { emptyInput } from '../../src/sim/tickInput.js';
import { snapshot, applySnapshot, stateHash } from '../../src/sim/snapshot.js';
import { wrapAngle } from '../../src/sim/sortie/frame.js';
import { startSortie, sortieStep, bearingTo } from '../../src/sim/sortie/mission.js';
import { clearEvents, drain } from '../../src/sim/sortie/events.js';
import { AREAS, DEFAULT_AREA, areaOf, insideKeepOut } from '../../src/data/areas.js';
import { ARENA, RULES } from '../../src/data/sortie.js';
import { KEEP_OUT, SECTORS, NAV, OPERATIONS, PERIMETER, START, PLANE_MODEL_Y, toWorld, toModel } from '../../src/data/harrow.js';
import { refineryParts, buoyGeo } from '../../src/sortie/world/harrowModel.js';

const ZONE = 'harrow-industrial-zone';
const SLAB = [PLANE_MODEL_Y - 2.5, PLANE_MODEL_Y + 2.5];          // the ship's height either side of the plane
const capsuleDist = (k, x, z) => {
  const sx = k.b[0] - k.a[0], sz = k.b[1] - k.a[1], L2 = sx * sx + sz * sz;
  const u = L2 > 0 ? Math.max(0, Math.min(1, ((x - k.a[0]) * sx + (z - k.a[1]) * sz) / L2)) : 0;
  return Math.hypot(x - k.a[0] - sx * u, z - k.a[1] - sz * u);
};
// A structure point must be inside a keep-out shape with a margin for the ship's own size.
const covered = (x, z, margin = 1.5) => KEEP_OUT.some(k => capsuleDist(k, x, z) <= k.r - margin);

/** Points where a triangle soup meets the slab: vertices inside it, and edge crossings of its faces. */
function slabPoints(geo, matrix) {
  const g = geo.index ? geo.toNonIndexed() : geo, p = g.attributes.position, out = [];
  const v = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  for (let i = 0; i < p.count; i += 3) {
    for (let j = 0; j < 3; j++) { v[j].fromBufferAttribute(p, i + j); if (matrix) v[j].applyMatrix4(matrix); }
    const lo = Math.min(v[0].y, v[1].y, v[2].y), hi = Math.max(v[0].y, v[1].y, v[2].y);
    if (hi < SLAB[0] || lo > SLAB[1]) continue;
    for (const q of v) if (q.y >= SLAB[0] && q.y <= SLAB[1]) out.push([q.x, q.z]);
    for (const y of [SLAB[0], PLANE_MODEL_Y, SLAB[1]]) for (let j = 0; j < 3; j++) {
      const a = v[j], b = v[(j + 1) % 3];
      if ((a.y - y) * (b.y - y) < 0) { const u = (y - a.y) / (b.y - a.y); out.push([a.x + (b.x - a.x) * u, a.z + (b.z - a.z) * u]); }
    }
  }
  return out;
}

test('harrow: every structure crossing the combat plane lies inside a keep-out shape', () => {
  const parts = refineryParts();
  const lists = { hull: parts.hull, glass: parts.glass, drum: parts.drum, drumGlass: parts.drumGlass };
  let n = 0;
  for (const [name, geos] of Object.entries(lists)) for (const geo of geos) for (const [x, z] of slabPoints(geo)) {
    n++; assert.ok(covered(x, z), `${name}: structure at model (${x.toFixed(1)}, ${z.toFixed(1)}) is outside every keep-out shape`);
  }
  assert.ok(n > 100, 'the plane does cut the station: ' + n);
  // Moving parts, over their whole travel: the dish turning, the crane along its rails, the booms reaching.
  const mv = parts.moving;
  for (let a = 0; a < 16; a++) {
    const m = new THREE.Matrix4().compose(new THREE.Vector3(...mv.dishAt), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, a / 16 * Math.PI * 2, 0)), new THREE.Vector3(1, 1, 1));
    for (const [x, z] of slabPoints(mv.dish, m)) assert.ok(covered(x, z), 'dish at ' + a);
  }
  for (let x = mv.craneX[0]; x <= mv.craneX[1]; x += 10) assert.equal(slabPoints(mv.crane, new THREE.Matrix4().makeTranslation(x, 0, 0)).filter(([px, pz]) => !covered(px, pz)).length, 0, 'crane at ' + x);
  const berth = new THREE.Vector3(...parts.berths.tanker);
  for (const docked of [0, .5, 1]) for (let k = 0; k < 2; k++) {
    const h = new THREE.Vector3(...mv.boomHinges[k]);
    const reach = berth.clone().add(new THREE.Vector3(k ? -8 : 6, -1.5, 0)).sub(h).normalize();
    const dir = new THREE.Vector3(0, 1, 0).lerp(reach, docked).normalize();
    const m = new THREE.Matrix4().compose(h, new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), dir), new THREE.Vector3(1, 1, .45 + .45 * docked));
    for (const [x, z] of slabPoints(mv.boom, m)) assert.ok(covered(x, z), `boom ${k} docked ${docked}`);
  }
  // Perimeter buoys stand below the plane, clear of the ship.
  const buoy = buoyGeo(); buoy.computeBoundingBox();
  assert.ok(PERIMETER.y + buoy.boundingBox.max.y < SLAB[0], 'buoy tops under the ship');
});

test('harrow: layout data is coherent (frame, sectors, nav and operational points)', () => {
  for (const p of [[0, 0, 0], [120, 40, -60], [-230, 12, 80]]) {
    const w = toWorld(...p), m = toModel(...w);
    p.forEach((v, i) => assert.ok(Math.abs(m[i] - v) < 1e-9));
  }
  // Sectors tile the spine with no gaps or overlaps.
  const xs = SECTORS.map(s => s.x).sort((a, b) => a[0] - b[0]);
  for (let i = 1; i < xs.length; i++) assert.equal(xs[i][0], xs[i - 1][1]);
  const Z = AREAS[ZONE], inZone = ([x, z]) => { const w = toWorld(x, 0, z); return Math.hypot(w[0] - Z.centre[0], w[2] - Z.centre[1]) < Z.soft; };
  for (const n of NAV) { assert.ok(inZone(n.pos), n.id + ' in the zone'); const w = toWorld(n.pos[0], 0, n.pos[1]); assert.ok(!insideKeepOut(Z, w[0], w[2]), n.id + ' clear of structures'); }
  for (const o of OPERATIONS) {
    assert.equal(o.status, 'planned', o.id + ' is data only');
    const pts = [o.pos, ...(o.waypoints || []), ...(o.intercept ? [o.intercept.to] : [])];
    for (const p of pts) { assert.ok(inZone(p), o.id + ' point in the zone'); const w = toWorld(p[0], 0, p[1]); assert.ok(!insideKeepOut(Z, w[0], w[2]), o.id + ' clear of structures'); }
  }
  assert.ok(inZone(START.model));
});

const steer = (tx, tz, thrust = 1) => {
  const i = emptyInput(), S = G.sortie, p = G.ship.pos;
  i.mx = Math.max(-1, Math.min(1, wrapAngle(bearingTo(p.x, p.z, tx, tz) - S.flight.heading) * 4)); i.my = thrust;
  return i;
};

test('harrow: a zone Sortie starts at the staging point, free of hostiles, and keeps out of structures', () => {
  startSortie(42, 0, ZONE);
  const Z = areaOf(G.sortie), st = toWorld(...START.model.slice(0, 1), 0, START.model[1]);
  assert.equal(G.sortie.area, ZONE);
  assert.ok(Math.abs(G.ship.pos.x - st[0]) < 1e-9 && Math.abs(G.ship.pos.z - st[2]) < 1e-9);
  // Fly straight at every keep-out shape for 30 s each: never inside one, no hostiles ever.
  for (const k of KEEP_OUT) {
    // Start 40 u off the shape on the arena side, at rest, and fly straight at its middle.
    const mx = (k.a[0] + k.b[0]) / 2, mz = (k.a[1] + k.b[1]) / 2, c = toWorld(mx, 0, mz), s0 = toWorld(mx, 0, Math.max(k.a[1], k.b[1]) + k.r + 40);
    G.ship.pos.x = s0[0]; G.ship.pos.z = s0[2]; G.sortie.flight.vx = G.sortie.flight.vz = 0;
    let closest = Infinity;
    for (let t = 0; t < 1800; t++) {
      sortieStep(steer(c[0], c[2]));
      assert.ok(!insideKeepOut(Z, G.ship.pos.x, G.ship.pos.z), `inside ${k.id} at tick ${G.tick}`);
      const m = toModel(G.ship.pos.x, 0, G.ship.pos.z); closest = Math.min(closest, capsuleDist(k, m[0], m[2]) - k.r);
    }
    assert.ok(closest < 1, `the ship reached ${k.id} (closest ${closest.toFixed(2)} u from its surface)`);
    assert.equal(G.enemies.length, 0);
  }
  // And outwards, at full thrust: held inside the zone's hard edge.
  for (let t = 0; t < 3600; t++) {
    sortieStep(steer(Z.centre[0] + 5000, Z.centre[1] + 3000));
    assert.ok(Math.hypot(G.ship.pos.x - Z.centre[0], G.ship.pos.z - Z.centre[1]) <= Z.hard + 1e-6);
  }
  assert.ok(G.running && G.hp === G.maxHp, 'structures and edges never damage the ship');
  clearEvents(); G.sortie = null;
});

test('harrow: bolts stop at structures (zone only)', () => {
  startSortie(9, 0, ZONE);
  const w = toWorld(80, 0, 60);                                  // abreast of column C1, 34 u away
  G.ship.pos.x = w[0]; G.ship.pos.z = w[2];
  const c = toWorld(80, 0, 16); G.sortie.flight.heading = bearingTo(w[0], w[2], c[0], c[2]);
  clearEvents();
  const evs = [];
  for (let t = 0; t < 90; t++) { const i = emptyInput(); i.fire = t < 30; sortieStep(i); drain(e => evs.push(e)); }
  const stops = evs.filter(e => e.type === 'boltStopped');
  assert.ok(stops.length > 0, 'bolts fired at a column stop there');
  for (const s of stops) { const m = toModel(s.x, 0, s.z); assert.ok(Math.hypot(m[0] - 80, m[2] - 16) < 11, 'at the column'); }
  assert.equal(G.bullets.filter(b => b.type !== 'enemy').length, 0);
  clearEvents(); G.sortie = null;
});

test('harrow: the zone is deterministic and restores exactly', () => {
  const route = t => { const p = OPERATIONS.find(o => o.id === 'industrial-recon').waypoints[Math.floor(t / 600) % 7]; const w = toWorld(p[0], 0, p[1]); return steer(w[0], w[2]); };
  const run = () => { startSortie(5, 2, ZONE); for (let t = 0; t < 2400; t++) sortieStep(route(t)); clearEvents(); return stateHash(snapshot(), ['runId']); };
  assert.equal(run(), run());
  startSortie(5, 2, ZONE); for (let t = 0; t < 1200; t++) sortieStep(route(t));
  const s = JSON.parse(JSON.stringify(snapshot()));
  assert.equal(s.sortie.area, ZONE, 'the area is part of the snapshot');
  for (let t = 1200; t < 2400; t++) sortieStep(route(t));
  const straight = stateHash(snapshot(), ['runId']);
  startSortie(1, 0); for (let t = 0; t < 100; t++) sortieStep(emptyInput());
  applySnapshot(s);
  assert.equal(areaOf(G.sortie).id, ZONE);
  for (let t = 1200; t < 2400; t++) sortieStep(route(t));
  assert.equal(stateHash(snapshot(), ['runId']), straight);
  clearEvents(); G.sortie = null;
});

test('harrow: the default arena is unchanged (no area stored, same bounds)', () => {
  startSortie(3, 0);
  assert.ok(!('area' in G.sortie), 'no area id in a default Sortie');
  const A = areaOf(G.sortie);
  assert.equal(A.id, DEFAULT_AREA);
  assert.deepEqual([A.centre, A.soft, A.hard, A.push, A.spawnLimit, A.leash, A.keepOut.length], [[0, 0], ARENA.SOFT_RADIUS, ARENA.HARD_RADIUS, ARENA.PUSH, RULES.SPAWN.LIMIT, RULES.LEASH, 0]);
  clearEvents(); G.sortie = null;
});
