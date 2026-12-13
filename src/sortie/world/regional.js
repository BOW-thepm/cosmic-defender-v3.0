// Regional layer (Phase 2.3c-3, presentation only): infrastructure and traffic kilometres away.
//
// Scale without a second render pass: an object whose true position is P (arena units, 1 u ≈ 10 m)
// is drawn at   cam + (P − cam) · s   and scaled by s, with s = g(d) / d, d = |P − cam|, where g
// squeezes every regional distance into 300–520 u (inside the 700 u far plane, beyond the arena
// and the rock ring). Seen from the camera, direction and angular size are exactly the true ones,
// and because the true P is fixed, moving through the arena gives the true (small) parallax: the
// refinery 25 km away shifts by a fraction of a degree as the pilot crosses the arena, as it should.
// g grows with d, so nearer things are still drawn in front of farther ones.
//
// The refinery is built once from simple solids merged into a handful of meshes (one draw call per
// material), its moving parts and lights animated by world time. Traffic follows fixed lanes;
// where each ship is depends only on world time, so a restored mission shows the same traffic.
import * as THREE from 'three';
import { BufferGeometryUtils } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
const mergeBufferGeometries = geos => BufferGeometryUtils.mergeBufferGeometries(geos);
import { hangarEnvironment, glowTexture } from '../../render/theme.js';
import { dirOf } from '../lighting.js';

const NEAR = 300, SPAN = 220, FALL = 15000;
const g = d => NEAR + SPAN * (1 - Math.exp(-d / FALL));
const _v = new THREE.Vector3();

/** Scale factor for something whose true position is p, seen from cam. */
function scaleFor(p, cam) { const d = Math.max(1, _v.subVectors(p, cam).length()); return g(d) / d; }

// ── Geometry helpers: coloured solids, merged by material ──
function painted(geo, hex, m) {
  geo.applyMatrix4(m);
  const c = new THREE.Color(hex), n = geo.attributes.position.count, col = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) col.set([c.r, c.g, c.b], i * 3);
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  if (geo.attributes.uv) geo.deleteAttribute('uv');
  return geo;
}
const M = (x, y, z, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) =>
  new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), new THREE.Vector3(sx, sy, sz));

const HULL = 0x8b9097, LIGHTGREY = 0xa9adb2, DARK = 0x2a2e35, RUST = 0xa45a2c, PALE = 0xb9b4a8, RAD = 0x8a9097, RADF = 0x7b8188, YEL = 0xb89a3a;
const box = (sx, sy, sz, hex, x, y, z, rx = 0, ry = 0, rz = 0) => painted(new THREE.BoxGeometry(sx, sy, sz), hex, M(x, y, z, rx, ry, rz));
const cyl = (r1, r2, h, seg, hex, m, open = true) => painted(new THREE.CylinderGeometry(r1, r2, h, seg, 1, open), hex, m);
// A thin member between two points (for trusses and braces).
function strut(a, b, t, hex) {
  const A = new THREE.Vector3(...a), B = new THREE.Vector3(...b), d = B.clone().sub(A), L = d.length();
  const g = new THREE.BoxGeometry(t, L, t);
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize());
  return painted(g, hex, new THREE.Matrix4().compose(A.add(B).multiplyScalar(.5), q, new THREE.Vector3(1, 1, 1)));
}

/**
 * The Harrow Refinery: a gas-processing station ~5 km long, spine along +x (forward = +x, towards
 * the transfer ring where the skimmer tankers dock). Built in model units (1 u ≈ 10 m).
 * Returns geometry lists by material, light points [x, y, z, kind], vents and the berths.
 *   kinds: 0 red beacon, 1 white strobe, 2 green, 3 flare, 4 amber floodlight fixture, 5 docking chase
 */
function refineryParts() {
  const hull = [], glass = [], drum = [], drumGlass = [], lights = [];
  const X0 = -230, X1 = 232;
  // ── Spine: a square lattice truss, a pipe bundle along it ──
  for (const [y, z] of [[5, 5], [5, -5], [-5, 5], [-5, -5]]) hull.push(box(X1 - X0, 1.3, 1.3, DARK, (X0 + X1) / 2, y, z));
  for (let x = X0, k = 0; x < X1; x += 22, k++) {
    const x2 = Math.min(x + 22, X1);
    for (const [y, z, y2, z2] of [[5, 5, 5, -5], [-5, 5, -5, -5], [5, 5, -5, 5], [5, -5, -5, -5]]) {
      hull.push(strut([x, y, z], [x, y2, z2], .9, DARK));                                           // frame
      hull.push(strut([x, k % 2 ? y : y2, k % 2 ? z : z2], [x2, k % 2 ? y2 : y, k % 2 ? z2 : z], .7, DARK)); // diagonals, alternating
    }
  }
  for (const [y, z, r, hex] of [[0, 8, 1.2, YEL], [-2.5, 8.5, .9, LIGHTGREY], [2.5, -8, 1.1, HULL]]) hull.push(cyl(r, r, X1 - X0 - 40, 8, hex, M(-10, y, z, 0, 0, Math.PI / 2)));

  // ── Forward: the gas-receiving hub and transfer ring (axis along x) ──
  hull.push(cyl(9, 9, 46, 16, LIGHTGREY, M(250, 0, 0, 0, 0, Math.PI / 2), false));
  hull.push(cyl(9, 14, 12, 16, HULL, M(279, 0, 0, 0, 0, -Math.PI / 2)));                             // receiving cone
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

  // ── Command block: offices and traffic control, lit windows, masts and a dish ──
  hull.push(box(30, 22, 26, HULL, 206, 16, 0));
  hull.push(box(18, 9, 20, LIGHTGREY, 210, 31, 0));
  for (let r = 0; r < 4; r++) for (let c = 0; c < 6; c++) if ((r * 7 + c * 3) % 5) glass.push(painted(new THREE.PlaneGeometry(3.2, 1.6), 0xffd9a8, M(194 + c * 4.8, 9 + r * 4.4, 13.1)));
  for (let c = 0; c < 4; c++) glass.push(painted(new THREE.PlaneGeometry(3.6, 1.8), 0xcfe6ff, M(219.1, 31, -7 + c * 4.6, 0, Math.PI / 2, 0)));
  hull.push(cyl(.5, .5, 34, 6, LIGHTGREY, M(200, 52, -6))); lights.push([200, 69, -6, 0]);
  hull.push(cyl(.4, .4, 22, 6, LIGHTGREY, M(214, 46, 8))); lights.push([214, 57, 8, 1]);
  hull.push(painted(new THREE.ConeGeometry(9, 3, 16, 1, true), PALE, M(196, 40, 8, -.9, 0, .3)));

  // ── Fractionation section: vertical distillation columns with platforms, joined by pipe racks ──
  const cols = [[80, 16, 6, 70, 1], [104, -16, 7, 92, 1], [128, 16, 5, 58, 1], [150, -16, 6.5, 80, 1], [96, 16, 4.5, 46, -1], [140, -16, 5, 54, -1]];
  for (const [x, z, r, h, up] of cols) {
    const y0 = up * 6, yc = y0 + up * h / 2;
    hull.push(cyl(r, r, h, 12, (x | 0) % 3 ? LIGHTGREY : PALE, M(x, yc, z)));
    hull.push(painted(new THREE.SphereGeometry(r, 12, 3, 0, Math.PI * 2, 0, Math.PI / 2), LIGHTGREY, M(x, y0 + up * h, z, up > 0 ? 0 : Math.PI, 0, 0)));
    for (let k = 1; k <= Math.floor(h / 22); k++) hull.push(cyl(r + 2.2, r + 2.2, .9, 12, DARK, M(x, y0 + up * k * 22, z), false)); // platforms
    hull.push(box(1.6, 1.6, Math.abs(z) - 5, YEL, x, y0 + up * h * .35, z / 2));                    // feed line to the spine
    lights.push([x, y0 + up * (h + r + 1), z, 0]);                                                    // aviation beacon on top
    lights.push([x + r + 2, y0 + up * 22, z, 4]);                                                     // deck floodlight
    glass.push(painted(new THREE.PlaneGeometry(r * 1.6, 3), 0x6b5a40, M(x, y0 + up * 22 + up * 1.2, z + Math.sign(z) * (r + .2), 0, z > 0 ? 0 : Math.PI, 0))); // floodlit patch
  }
  for (const [y, z] of [[30, 16], [52, -16], [-24, 16], [-30, -16]]) hull.push(cyl(1.2, 1.2, 80, 8, HULL, M(115, y, z, 0, 0, Math.PI / 2)));

  // ── Pressure-vessel farm: horizontal bullet tanks in pairs, each pair with its own manifold ──
  for (let i = 0; i < 4; i++) {
    const x = -58 + i * 27;
    for (const z of [-17, 17]) {
      hull.push(cyl(8, 8, 18, 14, i === 1 ? RUST : HULL, M(x, 0, z, 0, 0, Math.PI / 2)));
      hull.push(painted(new THREE.SphereGeometry(8, 10, 3, 0, Math.PI * 2, 0, Math.PI / 2), PALE, M(x + 9, 0, z, 0, 0, -Math.PI / 2)));
      hull.push(painted(new THREE.SphereGeometry(8, 10, 3, 0, Math.PI * 2, 0, Math.PI / 2), PALE, M(x - 9, 0, z, 0, 0, Math.PI / 2)));
    }
    hull.push(box(3, 3, 26, YEL, x, 8.5, 0));
  }

  // ── Radiators: upright wings above and below the spine, broadside to the arena, edge-on to the sun ──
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

  // ── Crew drum (turns slowly; its windows turn with it) ──
  drum.push(cyl(22, 22, 16, 28, HULL, M(-108, 0, 0, 0, 0, Math.PI / 2)));
  drum.push(cyl(22.5, 22.5, 3, 28, RUST, M(-108, 0, 0, 0, 0, Math.PI / 2)));
  for (let k = 0; k < 4; k++) drum.push(box(1.6, 44, 1.6, DARK, -108, 0, 0, k * Math.PI / 4, 0, 0));
  for (let k = 0; k < 28; k++) if (k % 4) {
    const a = k / 28 * Math.PI * 2;
    drumGlass.push(painted(new THREE.PlaneGeometry(4, 2.2), 0xffe2b8, M(-108 + (k % 2 ? 3 : -3), Math.cos(a) * 22.6, Math.sin(a) * 22.6, a - Math.PI / 2, 0, 0)));
  }

  // ── Storage spheres aft, in a frame ──
  for (const [x, y, z, r] of [[-160, 17, -19, 19], [-160, -17, 19, 19], [-192, 18, 17, 16], [-192, -18, -17, 16], [-218, 0, 0, 14]]) {
    hull.push(painted(new THREE.SphereGeometry(r, 14, 8), PALE, M(x, y, z)));
    hull.push(strut([x, y, z], [x, 0, 0], 2, DARK));
  }
  for (const x of [-142, -176, -208]) for (const [y, z] of [[30, 30], [30, -30], [-30, 30], [-30, -30]]) hull.push(strut([x, 0, 0], [x + 6, y, z], 1.2, DARK));

  // ── Flare stacks (flames drawn as lights), and a vent on the column section ──
  hull.push(cyl(1.6, 2.6, 80, 8, HULL, M(-132, 46, 0), false)); lights.push([-132, 90, 0, 3]);
  hull.push(cyl(1.4, 2.2, 60, 8, HULL, M(20, -36, 0), false)); lights.push([20, -70, 0, 3]);

  // ── Tug dock aft (−z side) ──
  hull.push(box(3, 3, 34, HULL, -150, -12, -22)); hull.push(box(8, 5, 5, YEL, -150, -12, -40));
  lights.push([-150, -8, -42, 0], [-150, -16, -42, 2]);

  // Running lights along the spine, strobes at the extremities.
  for (let x = -220; x <= 220; x += 40) lights.push([x, 6.5, -6.5, 0], [x, 6.5, 6.5, 2]);
  lights.push([290, 0, 0, 1], [-236, 0, 0, 1]);
  return {
    hull, glass, drum, drumGlass, lights,
    vents: [[150, 6 + 80 + 7, -16, 0, 1, 0], [-218, 14, 0, -.3, .9, .3]],
    berths: { tanker: berths[2], tug: [-150, -12, -46] },
  };
}

// Skimmer tanker, ~320 m: an intake scoop at the nose (it dives into Vael's upper atmosphere), a
// bridge module, a keel truss carrying three tanks, radiator fins, a drive block with three nozzles.
function tankerParts() {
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
function tankerGlass() { return [painted(new THREE.PlaneGeometry(3, .9), 0xcfe6ff, M(16.05, 1, 0, 0, Math.PI / 2, 0))]; }
function tankerGeo() { return mergeBufferGeometries([...tankerParts(), ...tankerGlass().map(g => { const c = g.attributes.color.array; for (let i = 0; i < c.length; i++) c[i] = Math.min(1, c[i] * 1.6); return g; })]); }
// Tug, ~90 m: a compact work boat with a docking clamp, a cabin and four thruster pods.
function tugGeo() {
  const parts = [];
  parts.push(box(6, 2.6, 3.2, RUST, 0, 0, 0));
  parts.push(box(2.4, 1.6, 2.4, LIGHTGREY, 1.8, 1.9, 0));
  parts.push(box(1.2, 2.2, 3.8, DARK, 3.6, 0, 0));
  for (const z of [-1.4, 1.4]) parts.push(box(1.6, .5, .5, YEL, 4.8, 0, z));
  for (const [y, z] of [[1, 1.9], [1, -1.9], [-1, 1.9], [-1, -1.9]]) parts.push(cyl(.45, .45, 1.6, 6, HULL, M(-1.5, y, z, 0, 0, Math.PI / 2)));
  parts.push(painted(new THREE.CylinderGeometry(.6, 1, 1.4, 8, 1, true), DARK, M(-3.6, 0, 0, 0, 0, Math.PI / 2)));
  return mergeBufferGeometries(parts);
}

// Lights. Steady, blinking and sequenced kinds; sizes in metres-ish, scaled with the regional scale.
const LIGHT_VERT = `attribute float aKind; attribute float aOn; uniform float uT, uS; varying vec3 vC; varying float vA;
  void main(){
    vec4 mv = modelViewMatrix * vec4(position, 1.);
    float ph = fract(uT * (aKind > .5 && aKind < 1.5 ? .5 : .8) + position.x * .013 + position.z * .007);
    float on;
    if (aKind < .5) on = .35 + .65 * step(ph, .5);                                  // red beacons: slow blink
    else if (aKind < 1.5) on = step(ph, .05);                                     // white strobes
    else if (aKind < 2.5) on = .35 + .65 * step(ph, .5);                          // green
    else if (aKind < 3.5) on = .8 + .2 * sin(uT * 9. + position.x * 3.) * sin(uT * 5.3 + position.x); // flare
    else if (aKind < 4.5) on = .85;                                               // floodlight fixtures
    else on = step(fract(uT * .7 - position.x * .02), .18);                       // docking chase
    vC = aKind < .5 ? vec3(1., .22, .16) : aKind < 1.5 ? vec3(1.) : aKind < 2.5 ? vec3(.3, 1., .45) : aKind < 3.5 ? vec3(1., .62, .3) : aKind < 4.5 ? vec3(1., .82, .55) : vec3(1., .75, .3);
    vA = on * aOn;
    float big = aKind > 2.5 && aKind < 3.5 ? 60. : aKind > 3.5 && aKind < 4.5 ? 7. : 4.;
    gl_PointSize = clamp(uS * big / -mv.z * 300., aKind > 2.5 && aKind < 3.5 ? 2.5 : 1.5, aKind > 2.5 && aKind < 3.5 ? 30. : 6.);
    gl_Position = projectionMatrix * mv;
  }`;
const LIGHT_FRAG = `uniform sampler2D uMap; varying vec3 vC; varying float vA;
  void main(){ gl_FragColor = vec4(vC * texture2D(uMap, gl_PointCoord).a * vA, 1.); }`;

function pointsOf(list, uniforms) {
  const pos = new Float32Array(list.length * 3), kind = new Float32Array(list.length), on = new Float32Array(list.length).fill(1);
  list.forEach((l, i) => { pos.set(l.slice(0, 3), i * 3); kind[i] = l[3]; });
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('aKind', new THREE.BufferAttribute(kind, 1));
  geo.setAttribute('aOn', new THREE.BufferAttribute(on, 1));
  const p = new THREE.Points(geo, new THREE.ShaderMaterial({
    uniforms, vertexShader: LIGHT_VERT, fragmentShader: LIGHT_FRAG,
    blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, fog: false,
  }));
  p.frustumCulled = false;
  return p;
}

// Vent plumes: process gas let off in slow, thinning puffs (a few dozen particles, each a function
// of mission time: it rises from its vent, spreads and fades, then starts again).
const VENT_VERT = `attribute vec3 aDir; attribute float aSeed; uniform float uT, uS; varying float vA;
  void main(){
    float age = fract(uT * .045 + aSeed);
    vec3 side = normalize(cross(aDir, vec3(.3, .1, 1.)));
    vec3 p = position + aDir * age * 46. + side * (aSeed - .5) * age * 18. + cross(aDir, side) * (fract(aSeed * 7.3) - .5) * age * 14.;
    vec4 mv = modelViewMatrix * vec4(p, 1.);
    vA = (1. - age) * smoothstep(0., .08, age) * .16;
    gl_PointSize = clamp(uS * (6. + age * 34.) / -mv.z * 300., 1., 48.);
    gl_Position = projectionMatrix * mv;
  }`;
const VENT_FRAG = `uniform sampler2D uMap; varying float vA;
  void main(){ gl_FragColor = vec4(vec3(.78, .8, .82) * texture2D(uMap, gl_PointCoord).a * vA, 1.); }`;
function ventsOf(vents, uniforms) {
  const N = 18, pos = [], dir = [], seed = [];
  for (const v of vents) for (let i = 0; i < N; i++) { pos.push(v[0], v[1], v[2]); dir.push(...new THREE.Vector3(v[3], v[4], v[5]).normalize().toArray()); seed.push(i / N); }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('aDir', new THREE.Float32BufferAttribute(dir, 3));
  geo.setAttribute('aSeed', new THREE.Float32BufferAttribute(seed, 1));
  const p = new THREE.Points(geo, new THREE.ShaderMaterial({
    uniforms, vertexShader: VENT_VERT, fragmentShader: VENT_FRAG,
    blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, fog: false,
  }));
  p.frustumCulled = false;
  return p;
}

let st = null;

export function buildRegional(scene, world, tier) {
  if (st || !world.regional) return;
  const R = world.regional, env = hangarEnvironment();
  const hullMat = new THREE.MeshStandardMaterial({ vertexColors: true, metalness: .42, roughness: .56, envMap: env, envMapIntensity: .9, fog: false });
  const glassMat = new THREE.MeshBasicMaterial({ vertexColors: true, fog: false, side: THREE.DoubleSide });
  const parts = refineryParts();
  const refinery = new THREE.Group();
  const hull = new THREE.Mesh(mergeBufferGeometries(parts.hull), hullMat);
  const glass = new THREE.Mesh(mergeBufferGeometries(parts.glass), glassMat);
  const drum = new THREE.Group();
  drum.add(new THREE.Mesh(mergeBufferGeometries(parts.drum), hullMat), new THREE.Mesh(mergeBufferGeometries(parts.drumGlass), glassMat));
  const lightU = { uT: { value: 0 }, uS: { value: 1 }, uMap: { value: glowTexture() } };
  const lights = pointsOf(parts.lights, lightU);
  const vents = ventsOf(parts.vents, lightU);
  refinery.add(hull, glass, drum, lights, vents);
  refinery.userData.refinery = true;
  refinery.rotation.y = (90 - R.refinery.heading) * Math.PI / 180;      // data gives the heading of the spine
  refinery.updateMatrix();
  scene.add(refinery);
  const refPos = new THREE.Vector3(...R.refinery.pos);
  // Berths in true (arena) coordinates: the refinery's model units are arena units.
  const rot = new THREE.Matrix4().makeRotationY(refinery.rotation.y);
  const berth = k => new THREE.Vector3(...parts.berths[k]).applyMatrix4(rot).add(refPos);
  const spine = new THREE.Vector3(1, 0, 0).applyMatrix4(rot);

  // Traffic: every ship runs a round trip with no jumps: out along its lane, a dwell at the far end,
  // back, and a dwell at its berth while it turns round.
  const lanes = R.lanes.map(l => {
    const from = berth(l.kind === 'tug' ? 'tug' : 'tanker');
    const to = l.toDir ? from.clone().addScaledVector(dirOf(...l.toDir), l.length) : new THREE.Vector3(...l.to);
    const bend = new THREE.Vector3().crossVectors(to.clone().sub(from), new THREE.Vector3(0, 1, 0)).normalize().multiplyScalar(from.distanceTo(to) * .06);
    return { ...l, from, to, bend, out: to.clone().sub(from).normalize() };
  });
  const tankers = lanes.filter(l => l.kind === 'tanker').reduce((n, l) => n + l.count, 0);
  const tugs = lanes.filter(l => l.kind === 'tug').reduce((n, l) => n + l.count, 0);
  const tankMesh = new THREE.InstancedMesh(tankerGeo(), hullMat, tankers);
  const tugMesh = new THREE.InstancedMesh(tugGeo(), hullMat, tugs);
  for (const m of [tankMesh, tugMesh]) { m.frustumCulled = false; scene.add(m); }
  const engU = { uT: { value: 0 }, uS: { value: 1 }, uMap: { value: glowTexture() } };
  const engList = []; for (let i = 0; i < tankers + tugs; i++) engList.push([0, 0, 0, 3]);
  const engines = pointsOf(engList, engU);
  scene.add(engines);

  let tris = 0;
  for (const m of [hull, glass, ...drum.children]) tris += m.geometry.index ? m.geometry.index.count / 3 : m.geometry.attributes.position.count / 3;
  const triOf = g => (g.index ? g.index.count : g.attributes.position.count) / 3;
  const tTris = triOf(tankMesh.geometry) * tankers + triOf(tugMesh.geometry) * tugs;
  st = {
    world, refinery, refPos, drum, lightU, lanes, tankMesh, tugMesh, engines, engU, spine,
    info: { refinery: { triangles: tris, lights: parts.lights.length, lengthKm: 5.2 }, traffic: { tankers, tugs, triangles: tTris }, drawCalls: 9, triangles: tris + tTris },
  };
}

const _p = new THREE.Vector3(), _d = new THREE.Vector3(), _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _s = new THREE.Vector3(), _x = new THREE.Vector3(1, 0, 0);

// Where ship i of a lane is at time t: true position, nose direction, and thrust (0–1).
//   phase [0, .45) out, [.45, .5) dwell far, [.5, .95) back, [.95, 1) dwell at the berth, turning round.
const _a = new THREE.Vector3(), _up = new THREE.Vector3(0, 1, 0);
function lanePose(l, i, t, out, dir) {
  const ph = ((t / l.periodS + i / l.count) % 1 + 1) % 1;
  const ease = u => u * u * (3 - 2 * u), easeD = u => 6 * u * (1 - u);
  let e, side, thrust;
  if (ph < .45) { const u = ph / .45; e = ease(u); side = 1; thrust = easeD(u) / 1.5; dir.copy(l.out); }
  else if (ph < .5) { e = 1; side = 1; thrust = 0; dir.copy(l.out); }
  else if (ph < .95) { const u = (ph - .5) / .45; e = 1 - ease(u); side = -1; thrust = easeD(u) / 1.5; dir.copy(l.out).negate(); }
  else {
    // Docked: turn from inbound (nose to the berth) to outbound, about the vertical.
    e = 0; side = -1; thrust = 0;
    const u = ease((ph - .95) / .05), a = Math.PI * u;
    dir.copy(l.out).negate().applyAxisAngle(_up, a);
  }
  const arc = Math.sin(e * Math.PI);
  out.copy(l.from).lerp(l.to, e).addScaledVector(l.bend, arc * side);
  out.y += 18 * arc * side;                                    // outbound and inbound keep to their own levels
  return thrust;
}

export function updateRegional(camera, t) {
  if (!st) return;
  const cam = camera.position;
  st.t = t;
  // Refinery: scaled along its true direction; the crew drum turns; lights blink; vents puff; flares flicker.
  const s = scaleFor(st.refPos, cam);
  st.refinery.position.copy(cam).addScaledVector(_d.subVectors(st.refPos, cam), s);
  st.refinery.scale.setScalar(s);
  st.drum.rotation.x = t * .05;
  st.lightU.uT.value = t; st.lightU.uS.value = s;
  // Traffic.
  let ti = 0, gi = 0, ei = 0;
  const eng = st.engines.geometry.attributes.position, on = st.engines.geometry.attributes.aOn;
  for (const l of st.lanes) {
    const mesh = l.kind === 'tanker' ? st.tankMesh : st.tugMesh;
    for (let i = 0; i < l.count; i++) {
      const thrust = lanePose(l, i, t, _p, _d);
      const k = scaleFor(_p, cam);
      _q.setFromUnitVectors(_x, _d);
      _s.setScalar(k);
      const drawn = _a.copy(_p).sub(cam).multiplyScalar(k).add(cam);
      _m.compose(drawn, _q, _s);
      mesh.setMatrixAt(l.kind === 'tanker' ? ti++ : gi++, _m);
      // Engine glow at the stern, as bright as the thrust.
      drawn.addScaledVector(_d, -(l.kind === 'tanker' ? 19.5 : 4.5) * k);
      eng.setXYZ(ei, drawn.x, drawn.y, drawn.z);
      on.setX(ei++, Math.min(1, thrust * 1.4));
    }
  }
  st.tankMesh.instanceMatrix.needsUpdate = true; st.tugMesh.instanceMatrix.needsUpdate = true;
  eng.needsUpdate = true; on.needsUpdate = true;
  st.engU.uT.value = t; st.engU.uS.value = .02;
}

export function regionalInfo() {
  if (!st) return null;
  const cam = new THREE.Vector3(), tanker = new THREE.Vector3();
  // Where the first ship of each lane is (true position, km-scale arena units): the ambient state, for restore checks.
  const now = st.lanes.map(l => { lanePose(l, 0, st.t || 0, tanker, _d); return tanker.toArray().map(v => +v.toFixed(3)); });
  return { ...JSON.parse(JSON.stringify(st.info)), refineryTrue: st.refPos.toArray(), refineryScale: scaleFor(st.refPos, cam), refineryDistanceKm: +(st.refPos.length() / 100).toFixed(1), now: { t: st.t, ships: now, drum: st.drum.rotation.x } };
}
