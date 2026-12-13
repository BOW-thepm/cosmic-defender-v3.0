// The Harrow Refinery's geometry (Phase 2.3c-3, extended in 2.3c-4a), separate from the regional
// layer that places and animates it. Pure geometry: three.js only, no DOM, so tests can build it.
//
// Model units: 1 u ≈ 10 m; the spine along +x (forward = the transfer ring); +z faces the arena
// and the approach. Layout, sectors and keep-out shapes are data (data/harrow.js); this file builds
// the solids that the layout describes. The world's combat plane cuts the model at y 40.
//
// Everything is built from simple solids, painted per vertex and merged by material, so the whole
// station is a handful of draw calls; the few parts that move (crane, dish, transfer booms) are
// separate small meshes.
import * as THREE from 'three';
import { BufferGeometryUtils } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { SECTORS, PERIMETER, LANE, KEEP_OUT } from '../../data/harrow.js';

export const mergeBufferGeometries = geos => BufferGeometryUtils.mergeBufferGeometries(geos);

// ── Geometry helpers: coloured solids, merged by material ──
export function painted(geo, hex, m) {
  if (m) geo.applyMatrix4(m);
  const c = new THREE.Color(hex), n = geo.attributes.position.count, col = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) col.set([c.r, c.g, c.b], i * 3);
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  if (geo.attributes.uv && !geo.userData.keepUv) geo.deleteAttribute('uv');
  return geo;
}
export const M = (x, y, z, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) =>
  new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), new THREE.Vector3(sx, sy, sz));

export const HULL = 0x8b9097, LIGHTGREY = 0xa9adb2, DARK = 0x2a2e35, RUST = 0xa45a2c, PALE = 0xb9b4a8, RAD = 0x8a9097, RADF = 0x7b8188, YEL = 0xb89a3a;
const box = (sx, sy, sz, hex, x, y, z, rx = 0, ry = 0, rz = 0) => painted(new THREE.BoxGeometry(sx, sy, sz), hex, M(x, y, z, rx, ry, rz));
const cyl = (r1, r2, h, seg, hex, m, open = true) => painted(new THREE.CylinderGeometry(r1, r2, h, seg, 1, open), hex, m);
// A thin member between two points (for trusses and braces).
function strut(a, b, t, hex) {
  const A = new THREE.Vector3(...a), B = new THREE.Vector3(...b), d = B.clone().sub(A), L = d.length();
  const g = new THREE.BoxGeometry(t, L, t);
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize());
  return painted(g, hex, new THREE.Matrix4().compose(A.add(B).multiplyScalar(.5), q, new THREE.Vector3(1, 1, 1)));
}

/** Points on the perimeter's rounded rectangle, about `spacing` apart (model x, z). */
export function perimeterPoints(P = PERIMETER) {
  const [x0, x1] = P.x, [z0, z1] = P.z, r = P.corner, pts = [];
  const path = [];
  const arc = (cx, cz, a0) => { for (let k = 0; k <= 8; k++) { const a = a0 + k / 8 * Math.PI / 2; path.push([cx + Math.cos(a) * r, cz + Math.sin(a) * r]); } };
  arc(x1 - r, z1 - r, 0); arc(x0 + r, z1 - r, Math.PI / 2); arc(x0 + r, z0 + r, Math.PI); arc(x1 - r, z0 + r, Math.PI * 1.5);
  path.push(path[0]);
  let carry = 0;
  for (let i = 0; i < path.length - 1; i++) {
    const [ax, az] = path[i], [bx, bz] = path[i + 1], L = Math.hypot(bx - ax, bz - az);
    let s = carry;
    while (s < L) { pts.push([ax + (bx - ax) * s / L, az + (bz - az) * s / L]); s += P.spacing; }
    carry = s - L;
  }
  return pts;
}

/**
 * The refinery. Returns geometry lists by material, light points [x, y, z, kind], vents, berths,
 * sign boards and the moving parts' geometry and pivots.
 *   light kinds: 0 red beacon, 1 white strobe, 2 green, 3 flare, 4 amber floodlight fixture,
 *   5 docking chase, 6 perimeter buoy (amber), 7 lane light (blue-white, sequenced), 8 gate (green, steady),
 *   9 gate (red, steady), 10 corridor (amber, sequenced outbound)
 */
export function refineryParts() {
  const hull = [], glass = [], drum = [], drumGlass = [], lights = [], signs = [];
  const X0 = -230, X1 = 232;
  // ── Spine: a square lattice truss, a pipe bundle along it, crane rails on top ──
  for (const [y, z] of [[5, 5], [5, -5], [-5, 5], [-5, -5]]) hull.push(box(X1 - X0, 1.3, 1.3, DARK, (X0 + X1) / 2, y, z));
  for (let x = X0, k = 0; x < X1; x += 22, k++) {
    const x2 = Math.min(x + 22, X1);
    for (const [y, z, y2, z2] of [[5, 5, 5, -5], [-5, 5, -5, -5], [5, 5, -5, 5], [5, -5, -5, -5]]) {
      hull.push(strut([x, y, z], [x, y2, z2], .9, DARK));                                           // frame
      hull.push(strut([x, k % 2 ? y : y2, k % 2 ? z : z2], [x2, k % 2 ? y2 : y, k % 2 ? z2 : z], .7, DARK)); // diagonals, alternating
    }
  }
  for (const [y, z, r, hex] of [[0, 8, 1.2, YEL], [-2.5, 8.5, .9, LIGHTGREY], [2.5, -8, 1.1, HULL]]) hull.push(cyl(r, r, X1 - X0 - 40, 8, hex, M(-10, y, z, 0, 0, Math.PI / 2)));
  for (const z of [-3.2, 3.2]) hull.push(box(X1 - X0 - 24, .6, .8, LIGHTGREY, (X0 + X1) / 2, 6.1, z));                 // crane rails
  // Walkway lights along the top of the spine (a warm strip each side of the rails).
  for (const z of [-4.6, 4.6]) glass.push(painted(new THREE.PlaneGeometry(X1 - X0 - 30, .35), 0xe8c48a, M((X0 + X1) / 2, 6.0, z, -Math.PI / 2, 0, 0)));

  // ── Sector A: the gas-receiving hub and transfer ring (axis along x) ──
  hull.push(cyl(9, 9, 46, 16, LIGHTGREY, M(250, 0, 0, 0, 0, Math.PI / 2), false));
  hull.push(cyl(9, 14, 12, 16, HULL, M(279, 0, 0, 0, 0, -Math.PI / 2)));                             // receiving cone
  for (let k = 0; k < 4; k++) {                                                                       // collection manifolds round the hub
    const a = k * Math.PI / 2 + Math.PI / 4;
    hull.push(cyl(2.6, 2.6, 26, 10, k % 2 ? PALE : HULL, M(246, Math.cos(a) * 12.5, Math.sin(a) * 12.5, 0, 0, Math.PI / 2)));
  }
  const ring = new THREE.TorusGeometry(36, 2.6, 8, 40); ring.rotateY(Math.PI / 2);
  hull.push(painted(ring, HULL, M(262, 0, 0)));
  for (let k = 0; k < 6; k++) { const a = k * Math.PI / 3; hull.push(strut([262, Math.cos(a) * 9, Math.sin(a) * 9], [262, Math.cos(a) * 34, Math.sin(a) * 34], 2.2, DARK)); }
  // Berths on the ring: two hold a docked tanker, one is kept for the traffic.
  const berths = [];
  for (let k = 0; k < 3; k++) {
    const a = Math.PI / 2 + k * 2 * Math.PI / 3, y = Math.cos(a) * 44, z = Math.sin(a) * 44;
    hull.push(strut([262, Math.cos(a) * 37, Math.sin(a) * 37], [262, y, z], 3, RUST));
    hull.push(box(10, 3, 3, YEL, 262, y, z));
    lights.push([262, Math.cos(a) * 49, Math.sin(a) * 49, 1]);
    berths.push([244, Math.cos(a) * 49, Math.sin(a) * 49]);
    for (let j = 0; j < 5; j++) lights.push([270 + j * 7, Math.cos(a) * 46, Math.sin(a) * 46, 5]);  // lead-in chase
  }
  for (let k = 0; k < 2; k++) for (const g of tankerParts()) { g.applyMatrix4(M(...berths[k])); hull.push(g); }
  for (let k = 0; k < 2; k++) for (const g of tankerGlass()) { g.applyMatrix4(M(...berths[k])); glass.push(g); }
  // The traffic berth works at night as by day: floodlights on the ring round it.
  { const b = berths[2]; for (const dx of [-8, 8, 24]) lights.push([b[0] + dx, b[1] + 7, b[2] - 4, 4]); }

  // ── Sector B: command block (offices and traffic control), lit windows, masts ──
  hull.push(box(30, 22, 26, HULL, 206, 16, 0));
  hull.push(box(18, 9, 20, LIGHTGREY, 210, 31, 0));
  for (let r = 0; r < 4; r++) for (let c = 0; c < 6; c++) if ((r * 7 + c * 3) % 5) glass.push(painted(new THREE.PlaneGeometry(3.2, 1.6), 0xffd9a8, M(194 + c * 4.8, 9 + r * 4.4, 13.1)));
  for (let r = 0; r < 4; r++) for (let c = 0; c < 6; c++) if ((r * 5 + c * 2) % 4) glass.push(painted(new THREE.PlaneGeometry(3.2, 1.6), 0xffd9a8, M(194 + c * 4.8, 9 + r * 4.4, -13.1, 0, Math.PI, 0)));
  for (let c = 0; c < 4; c++) glass.push(painted(new THREE.PlaneGeometry(3.6, 1.8), 0xcfe6ff, M(219.1, 31, -7 + c * 4.6, 0, Math.PI / 2, 0)));
  hull.push(cyl(.5, .5, 34, 6, LIGHTGREY, M(200, 52, -6))); lights.push([200, 69, -6, 0]);
  hull.push(cyl(.4, .4, 22, 6, LIGHTGREY, M(214, 46, 8))); lights.push([214, 57, 8, 1]);
  hull.push(cyl(1.4, 1.8, 6, 8, HULL, M(196, 38, 8)));                                              // dish pedestal (the dish turns: see moving parts)

  // ── Sector C: vertical distillation columns with platforms, joined by pipe racks ──
  const cols = [[80, 16, 6, 70, 1], [104, -16, 7, 92, 1], [128, 16, 5, 58, 1], [150, -16, 6.5, 80, 1], [96, 16, 4.5, 46, -1], [140, -16, 5, 54, -1]];
  for (const [x, z, r, h, up] of cols) {
    const y0 = up * 6, yc = y0 + up * h / 2;
    hull.push(cyl(r, r, h, 12, (x | 0) % 3 ? LIGHTGREY : PALE, M(x, yc, z)));
    hull.push(painted(new THREE.SphereGeometry(r, 12, 3, 0, Math.PI * 2, 0, Math.PI / 2), LIGHTGREY, M(x, y0 + up * h, z, up > 0 ? 0 : Math.PI, 0, 0)));
    hull.push(cyl(r + .15, r + .15, 2.4, 12, SECTORS[2].code, M(x, y0 + up * 12, z)));             // sector band
    for (let k = 1; k <= Math.floor(h / 22); k++) hull.push(cyl(r + 2.2, r + 2.2, .9, 12, DARK, M(x, y0 + up * k * 22, z), false)); // platforms
    hull.push(box(1.6, 1.6, Math.abs(z) - 5, YEL, x, y0 + up * h * .25, z / 2));                    // feed line to the spine (below the plane)
    lights.push([x, y0 + up * (h + r + 1), z, 0]);                                                    // aviation beacon on top
    lights.push([x + r + 2, y0 + up * 22, z, 4]);                                                     // deck floodlight
    glass.push(painted(new THREE.PlaneGeometry(r * 1.6, 3), 0x6b5a40, M(x, y0 + up * 22 + up * 1.2, z + Math.sign(z) * (r + .2), 0, z > 0 ? 0 : Math.PI, 0))); // floodlit patch
  }
  for (const [y, z] of [[30, 16], [52, -16], [-24, 16], [-30, -16]]) hull.push(cyl(1.2, 1.2, 80, 8, HULL, M(115, y, z, 0, 0, Math.PI / 2)));

  // ── Sector D: pressure-vessel farm (bullet tanks in pairs, each pair with a manifold) under the radiators ──
  for (let i = 0; i < 4; i++) {
    const x = -58 + i * 27;
    for (const z of [-17, 17]) {
      hull.push(cyl(8, 8, 18, 14, i === 1 ? RUST : HULL, M(x, 0, z, 0, 0, Math.PI / 2)));
      hull.push(painted(new THREE.SphereGeometry(8, 10, 3, 0, Math.PI * 2, 0, Math.PI / 2), PALE, M(x + 9, 0, z, 0, 0, -Math.PI / 2)));
      hull.push(painted(new THREE.SphereGeometry(8, 10, 3, 0, Math.PI * 2, 0, Math.PI / 2), PALE, M(x - 9, 0, z, 0, 0, Math.PI / 2)));
      hull.push(cyl(8.15, 8.15, 2, 14, SECTORS[3].code, M(x, 0, z, 0, 0, Math.PI / 2)));          // sector band
    }
    hull.push(box(3, 3, 26, YEL, x, 8.5, 0));
  }
  // Radiators: upright wings above and below the spine, broadside to the arena, edge-on to the sun.
  for (const [x, up] of [[-12, 1], [-12, -1], [44, 1], [44, -1]]) {
    hull.push(box(2.2, 70, 2.2, HULL, x, up * 45, 0));                                               // boom
    for (let k = 0; k < 4; k++) {
      const px = x - 22 + k * 14.6, py = up * (16 + 34), tone = k % 2 ? RAD : RADF;
      hull.push(box(13.4, 62, .7, tone, px, py, 0));
      hull.push(box(13.8, .9, 1.1, LIGHTGREY, px, up * 19, 0));
      hull.push(box(13.8, .9, 1.1, LIGHTGREY, px, up * 81, 0));
    }
    lights.push([x, up * 84, 0, 1]);
  }

  // ── Sector E: crew drum (turns slowly; its windows turn with it) ──
  drum.push(cyl(22, 22, 16, 28, HULL, M(-108, 0, 0, 0, 0, Math.PI / 2)));
  drum.push(cyl(22.5, 22.5, 3, 28, RUST, M(-108, 0, 0, 0, 0, Math.PI / 2)));
  for (let k = 0; k < 4; k++) drum.push(box(1.6, 44, 1.6, DARK, -108, 0, 0, k * Math.PI / 4, 0, 0));
  for (let k = 0; k < 28; k++) if (k % 4) {
    const a = k / 28 * Math.PI * 2;
    drumGlass.push(painted(new THREE.PlaneGeometry(4, 2.2), 0xffe2b8, M(-108 + (k % 2 ? 3 : -3), Math.cos(a) * 22.6, Math.sin(a) * 22.6, a - Math.PI / 2, 0, 0)));
  }
  hull.push(cyl(4, 4, 14, 12, LIGHTGREY, M(-108, 0, 0, 0, 0, Math.PI / 2)));                        // drum bearing

  // ── Sector F: storage spheres aft, in a frame; the flare stack; the tug dock ──
  for (const [x, y, z, r] of [[-160, 17, -19, 19], [-160, -17, 19, 19], [-192, 18, 17, 16], [-192, -18, -17, 16], [-218, 0, 0, 14]]) {
    hull.push(painted(new THREE.SphereGeometry(r, 14, 8), PALE, M(x, y, z)));
    hull.push(cyl(r * .995 + .1, r * .995 + .1, 1.6, 14, SECTORS[5].code, M(x, y, z)));               // equator band
    hull.push(strut([x, y, z], [x, 0, 0], 2, DARK));
  }
  for (const x of [-142, -176, -208]) for (const [y, z] of [[30, 30], [30, -30], [-30, 30], [-30, -30]]) hull.push(strut([x, 0, 0], [x + 6, y, z], 1.2, DARK));
  hull.push(cyl(1.6, 2.6, 80, 8, HULL, M(-132, 46, 0), false)); lights.push([-132, 90, 0, 3]);
  hull.push(cyl(1.4, 2.2, 60, 8, HULL, M(20, -36, 0), false)); lights.push([20, -70, 0, 3]);
  hull.push(box(3, 3, 34, HULL, -150, -12, -22)); hull.push(box(8, 5, 5, YEL, -150, -12, -40));
  lights.push([-150, -8, -42, 0], [-150, -16, -42, 2]);

  // ── Sector identity: a painted collar round the spine where each sector starts, and a sign
  //    board on each side (the sign faces come from a generated atlas: see signAtlas()) ──
  SECTORS.forEach((s, i) => {
    const x = Math.min(s.x[1], X1) - 3;
    if (x > X0 + 4) {
      for (const y of [-5.9, 5.9]) hull.push(box(2, .5, 12.3, s.code, x, y, 0));
      for (const z of [-5.9, 5.9]) hull.push(box(2, 12.3, .5, s.code, x, 0, z));
    }
    const mid = (Math.max(s.x[0], X0) + Math.min(s.x[1], 300)) / 2;
    for (const side of [1, -1]) {
      const z = side * 10.5;
      hull.push(box(.8, 8, .8, DARK, mid - 11, 11, side * 8)); hull.push(box(.8, 8, .8, DARK, mid + 11, 11, side * 8));
      hull.push(box(24.6, 7, .5, DARK, mid, 14, z - side * .3));
      signs.push({ cell: i, pos: [mid, 14, z], side, w: 24, h: 6.4, code: s.code });
      lights.push([mid, 18.6, z + side * .6, 4]);
    }
  });
  // The station's name on both faces of the command block.
  signs.push({ cell: 6, pos: [206, 22.5, 13.2], side: 1, w: 26, h: 6.5, code: 0xe8e4da });
  signs.push({ cell: 6, pos: [206, 22.5, -13.2], side: -1, w: 26, h: 6.5, code: 0xe8e4da });

  // ── Navigation and safety lighting ──
  // Running lights along the spine, strobes at the extremities.
  for (let x = -220; x <= 220; x += 40) lights.push([x, 6.5, -6.5, 0], [x, 6.5, 6.5, 2]);
  lights.push([290, 0, 0, 1], [-236, 0, 0, 1]);
  // Perimeter of controlled space: buoys just under the combat plane.
  const buoys = perimeterPoints();
  for (const [x, z] of buoys) lights.push([x, PERIMETER.y + 2.6, z, 6]);
  // The inspection lane along the arena side: two rows of lane lights, sequenced along the lane.
  for (let x = LANE.x[0]; x <= LANE.x[1]; x += LANE.step) for (const z of LANE.z) lights.push([x, LANE.y, z, 7]);
  // The approach gate: two lit pylons, red to port and green to starboard for a pilot heading in.
  const gates = KEEP_OUT.filter(k => k.id.startsWith('gate-'));
  for (const g of gates) {
    const [x, z] = g.a, west = g.id === 'gate-west';
    hull.push(box(1.6, 36, 1.6, HULL, x, 38, z));
    hull.push(box(4, 1.2, 4, YEL, x, 21, z));
    for (const y of [27, 38, 49]) hull.push(box(2.6, .5, 2.6, west ? 0x8a2b22 : 0x2b7a3c, x, y, z));
    for (const y of [30, 45, 56.5]) lights.push([x, y, z, west ? 9 : 8]);
    lights.push([x, 57.5, z, 1]);
  }

  return {
    hull, glass, drum, drumGlass, lights, signs, buoys,
    vents: [[150, 6 + 80 + 7, -16, 0, 1, 0], [-218, 14, 0, -.3, .9, .3], [104, 6 + 92 + 8, -16, .15, 1, 0]],
    berths: { tanker: berths[2], tug: [-150, -12, -46] },
    moving: movingParts(berths[2]),
  };
}

/**
 * Parts that move with world time (each a small separate mesh, placed by the regional layer):
 *   crane — a gantry that runs along the rails on top of the spine
 *   dish  — the approach radar on the command block, turning
 *   booms — two transfer booms at the traffic berth that reach out to a docked tanker
 */
function movingParts(berth) {
  const crane = [];
  crane.push(box(5, 1.4, 10, YEL, 0, 9.2, 0));                         // bridge
  for (const z of [-3.2, 3.2]) { crane.push(box(1, 3, 1, YEL, -1.8, 7.6, z)); crane.push(box(1, 3, 1, YEL, 1.8, 7.6, z)); }
  crane.push(box(2.4, 1.6, 2.4, DARK, 0, 8.1, 2.5));                     // trolley
  crane.push(box(.3, 4, .3, DARK, 0, 6.2, 2.5));                         // hoist line
  const dish = [];
  dish.push(painted(new THREE.ConeGeometry(7, 2.4, 16, 1, true), PALE, M(0, 0, 0, -1.15, 0, 0)));
  dish.push(cyl(.25, .25, 5, 6, LIGHTGREY, M(0, 1.4, -1.2, -1.15, 0, 0)));
  dish.push(box(1.4, 1.4, 1.4, DARK, 0, 0, 0));
  const boom = [];
  boom.push(box(1.4, 1.4, 12, RUST, 0, 0, 6));                           // arm along +z from its hinge
  boom.push(box(2.4, 2.4, 1.6, YEL, 0, 0, 12.2));                        // coupling
  return {
    crane: mergeBufferGeometries(crane), dish: mergeBufferGeometries(dish), boom: mergeBufferGeometries(boom),
    dishAt: [196, 42, 8],
    // Booms hinge on the ring either side of the traffic berth and swing down to the tanker's flank.
    boomHinges: [[berth[0] + 4, berth[1] - 3, berth[2] + 9], [berth[0] - 8, berth[1] - 3, berth[2] + 9]],
    craneX: [-200, 200],
  };
}

/** One perimeter buoy (model units, centred on its base): a float, a mast and a lamp housing. */
export function buoyGeo() {
  return mergeBufferGeometries([
    cyl(1.2, .9, 1.6, 8, 0xc9a23a, M(0, 0, 0), false),
    cyl(.18, .18, 2.2, 5, DARK, M(0, 1.6, 0)),
    cyl(.35, .35, .5, 6, PALE, M(0, 2.6, 0)),
  ]);
}

// Skimmer tanker, ~320 m: an intake scoop at the nose (it dives into Vael's upper atmosphere), a
// bridge module, a keel truss carrying three tanks, radiator fins, a drive block with three nozzles.
export function tankerParts() {
  const parts = [];
  parts.push(painted(new THREE.CylinderGeometry(3.4, 1.6, 6, 12, 1, true), DARK, M(19, 0, 0, 0, 0, -Math.PI / 2)));
  parts.push(box(5, 3.4, 3.8, LIGHTGREY, 13.5, .4, 0));
  parts.push(box(30, 1.1, 1.1, DARK, 0, -2.2, 0));
  for (const [y, z] of [[1.6, 0], [-1.2, 2.3], [-1.2, -2.3]]) {
    parts.push(cyl(2, 2, 17, 8, PALE, M(-.5, y, z, 0, 0, Math.PI / 2)));
    parts.push(painted(new THREE.SphereGeometry(2, 8, 2, 0, Math.PI * 2, 0, Math.PI / 2), PALE, M(8, y, z, 0, 0, -Math.PI / 2)));
    parts.push(painted(new THREE.SphereGeometry(2, 8, 2, 0, Math.PI * 2, 0, Math.PI / 2), PALE, M(-9, y, z, 0, 0, Math.PI / 2)));
  }
  parts.push(box(1.4, 1.4, 1.4, RUST, 8.6, -2.2, 0));
  for (const z of [-4.6, 4.6]) parts.push(box(7, .25, 3.4, RAD, -11.5, 0, z));
  parts.push(box(5.5, 3.6, 3.6, HULL, -14.5, 0, 0));
  for (const [y, z] of [[1, 1], [1, -1], [-1.2, 0]]) parts.push(painted(new THREE.CylinderGeometry(.7, 1.15, 2, 8, 1, true), DARK, M(-18, y, z, 0, 0, Math.PI / 2)));
  return parts;
}
export function tankerGlass() { return [painted(new THREE.PlaneGeometry(3, .9), 0xcfe6ff, M(16.05, 1, 0, 0, Math.PI / 2, 0))]; }
export function tankerGeo() { return mergeBufferGeometries([...tankerParts(), ...tankerGlass().map(g => { const c = g.attributes.color.array; for (let i = 0; i < c.length; i++) c[i] = Math.min(1, c[i] * 1.6); return g; })]); }
// Tug, ~90 m: a compact work boat with a docking clamp, a cabin and four thruster pods.
export function tugGeo() {
  const parts = [];
  parts.push(box(6, 2.6, 3.2, RUST, 0, 0, 0));
  parts.push(box(2.4, 1.6, 2.4, LIGHTGREY, 1.8, 1.9, 0));
  parts.push(box(1.2, 2.2, 3.8, DARK, 3.6, 0, 0));
  for (const z of [-1.4, 1.4]) parts.push(box(1.6, .5, .5, YEL, 4.8, 0, z));
  for (const [y, z] of [[1, 1.9], [1, -1.9], [-1, 1.9], [-1, -1.9]]) parts.push(cyl(.45, .45, 1.6, 6, HULL, M(-1.5, y, z, 0, 0, Math.PI / 2)));
  parts.push(painted(new THREE.CylinderGeometry(.6, 1, 1.4, 8, 1, true), DARK, M(-3.6, 0, 0, 0, 0, Math.PI / 2)));
  return mergeBufferGeometries(parts);
}

/** Sign board quads (with uvs into the atlas: 2 columns × 4 rows). */
export function signGeo(signs) {
  const geos = signs.map(s => {
    const g = new THREE.PlaneGeometry(s.w, s.h); g.userData.keepUv = true;
    const col = s.cell % 2, row = Math.floor(s.cell / 2), uv = g.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, (col + uv.getX(i)) / 2, 1 - (row + 1 - uv.getY(i)) / 4);
    return painted(g, s.code, M(s.pos[0], s.pos[1], s.pos[2], 0, s.side > 0 ? 0 : Math.PI, 0));
  });
  return mergeBufferGeometries(geos);
}
