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

const HULL = 0x8b9097, DARK = 0x2a2e35, RUST = 0xa45a2c, PALE = 0xb9b4a8, RAD = 0x1b1e22;

/** The Harrow Refinery, ~4 km long, axis along +x. Returns { hull, glass, drum, lights } geometries. */
function refineryParts() {
  const hull = [], glass = [], drum = [], lights = [];
  const L = 400;
  // Spine: twin box girders with cross-bracing.
  for (const z of [-5, 5]) hull.push(painted(new THREE.BoxGeometry(L, 3, 3), DARK, M(0, 0, z)));
  for (let x = -L / 2; x <= L / 2; x += 20) {
    hull.push(painted(new THREE.BoxGeometry(1.2, 1.2, 10), DARK, M(x, 0, 0)));
    hull.push(painted(new THREE.BoxGeometry(1, 1, 14), DARK, M(x + 10, 0, 0, 0, .78, 0)));
  }
  // Gas-processing column: pressure vessels in pairs along the spine, some in hazard paint.
  for (let i = 0; i < 6; i++) {
    const x = -120 + i * 44;
    for (const z of [-17, 17]) {
      hull.push(painted(new THREE.CylinderGeometry(12, 12, 38, 14, 1, true), i % 3 === 1 ? RUST : HULL, M(x, 0, z, 0, 0, Math.PI / 2)));
      hull.push(painted(new THREE.SphereGeometry(12, 12, 4, 0, Math.PI * 2, 0, Math.PI / 2), PALE, M(x + 19, 0, z, 0, 0, -Math.PI / 2)));
      hull.push(painted(new THREE.SphereGeometry(12, 12, 4, 0, Math.PI * 2, 0, Math.PI / 2), PALE, M(x - 19, 0, z, 0, 0, Math.PI / 2)));
    }
    hull.push(painted(new THREE.BoxGeometry(4, 4, 24), HULL, M(x, 0, 0)));           // manifolds to the spine
  }
  // Storage spheres clustered at the aft end.
  for (const [x, y, z, r] of [[-175, 16, -20, 20], [-175, -16, 20, 20], [-205, 18, 18, 17], [-205, -18, -18, 17], [-232, 0, 0, 15]]) {
    hull.push(painted(new THREE.SphereGeometry(r, 16, 10), PALE, M(x, y, z)));
    hull.push(painted(new THREE.CylinderGeometry(r * .3, r * .3, r * 2.4, 8), DARK, M(x, y, z, Math.PI / 2, 0, 0)));
  }
  // Radiators: large dark panels on booms, edge-on to the sun (as real radiators fly).
  for (const [x, s] of [[-60, 1], [60, 1], [-60, -1], [60, -1]]) {
    hull.push(painted(new THREE.BoxGeometry(2, 2, 46), DARK, M(x, 0, s * 46)));
    hull.push(painted(new THREE.BoxGeometry(70, .8, 30), RAD, M(x, 0, s * 84)));
    hull.push(painted(new THREE.BoxGeometry(70, 1.2, 1.4), HULL, M(x, 0, s * 69)));
  }
  // Forward command block with lit windows.
  hull.push(painted(new THREE.BoxGeometry(34, 26, 30), HULL, M(186, 6, 0)));
  hull.push(painted(new THREE.BoxGeometry(20, 10, 22), DARK, M(208, 18, 0)));
  for (let r = 0; r < 4; r++) for (let c = 0; c < 6; c++) glass.push(painted(new THREE.PlaneGeometry(2.6, 1.4), 0xffd9a8, M(186 - 12.5 + c * 5, -2 + r * 4, 15.1)));
  for (let c = 0; c < 4; c++) glass.push(painted(new THREE.PlaneGeometry(3.4, 1.6), 0xcfe6ff, M(218.1, 18, -7 + c * 4.6, 0, Math.PI / 2, 0)));
  // Docking arms with berths.
  for (const [x, s] of [[100, 1], [20, -1], [-90, 1]]) {
    hull.push(painted(new THREE.BoxGeometry(3, 3, 60), HULL, M(x, -18, s * 30, 0, 0, 0)));
    hull.push(painted(new THREE.BoxGeometry(12, 6, 6), RUST, M(x, -18, s * 62)));
    lights.push([x, -14, s * 64, 0], [x, -22, s * 64, 0]);
  }
  // Flare stacks: tall thin towers; their flames are drawn as glow sprites.
  for (const x of [-140, 30]) hull.push(painted(new THREE.CylinderGeometry(1.6, 2.4, 60, 8), HULL, M(x, 32, 0)));
  // A slowly turning crew drum on the spine (its own mesh so it can turn).
  drum.push(painted(new THREE.CylinderGeometry(22, 22, 16, 28, 1, true), HULL, M(140, 0, 0, 0, 0, Math.PI / 2)));
  drum.push(painted(new THREE.CylinderGeometry(22.5, 22.5, 3, 28, 1, true), RUST, M(140, 0, 0, 0, 0, Math.PI / 2)));
  for (let k = 0; k < 4; k++) drum.push(painted(new THREE.BoxGeometry(1.6, 44, 1.6), DARK, M(140, 0, 0, k * Math.PI / 4, 0, 0)));
  // Running lights along the spine and on the extremities: [x, y, z, kind] (0 red, 1 white strobe, 2 green).
  for (let x = -200; x <= 200; x += 40) lights.push([x, 3, -6, 0], [x, 3, 6, 2]);
  lights.push([226, 26, 0, 1], [-250, 0, 0, 1], [-60, 0, 99, 1], [60, 0, -99, 1]);
  return { hull, glass, drum, lights, flares: [[-140, 64, 0], [30, 64, 0]] };
}

function tankerGeo() {
  const parts = [];
  parts.push(painted(new THREE.BoxGeometry(30, 1.6, 1.6), DARK, M(0, 0, 0)));
  for (const [y, z] of [[2.6, 0], [-1.3, 2.25], [-1.3, -2.25]]) parts.push(painted(new THREE.CylinderGeometry(2.2, 2.2, 22, 10), PALE, M(-1, y, z, 0, 0, Math.PI / 2)));
  parts.push(painted(new THREE.BoxGeometry(5, 4, 4), HULL, M(13.5, 0, 0)));
  parts.push(painted(new THREE.CylinderGeometry(1.2, 2.2, 3, 10), DARK, M(-16, 0, 0, 0, 0, Math.PI / 2)));
  return mergeBufferGeometries(parts);
}
function tugGeo() {
  const parts = [];
  parts.push(painted(new THREE.BoxGeometry(8, 3, 3.5), RUST, M(0, 0, 0)));
  parts.push(painted(new THREE.BoxGeometry(3, 2, 6), HULL, M(-1, 0, 0)));
  parts.push(painted(new THREE.CylinderGeometry(.8, 1.4, 2, 8), DARK, M(-5, 0, 0, 0, 0, Math.PI / 2)));
  return mergeBufferGeometries(parts);
}

const LIGHT_VERT = `attribute float aKind; uniform float uT, uS; varying vec3 vC; varying float vA;
  void main(){
    vec4 mv = modelViewMatrix * vec4(position, 1.);
    float ph = fract(uT * (aKind > .5 && aKind < 1.5 ? .5 : .8) + position.x * .013 + position.z * .007);
    float on = aKind > 2.5 ? .8 + .2 * sin(uT * 9. + position.x * 3.) * sin(uT * 5.3 + position.x) : aKind > .5 ? step(ph, .06) : (.35 + .65 * step(ph, .55));
    vC = aKind < .5 ? vec3(1., .25, .18) : aKind < 1.5 ? vec3(1.) : aKind < 2.5 ? vec3(.3, 1., .45) : vec3(1., .62, .3);
    vA = on;
    gl_PointSize = clamp(uS * (aKind > 2.5 ? 60. : 4.) / -mv.z * 300., aKind > 2.5 ? 2.5 : 1.5, aKind > 2.5 ? 30. : 5.);
    gl_Position = projectionMatrix * mv;
  }`;
const LIGHT_FRAG = `uniform sampler2D uMap; varying vec3 vC; varying float vA;
  void main(){ gl_FragColor = vec4(vC * texture2D(uMap, gl_PointCoord).a * vA, 1.); }`;

function pointsOf(list, uniforms) {
  const pos = new Float32Array(list.length * 3), kind = new Float32Array(list.length);
  list.forEach((l, i) => { pos.set(l.slice(0, 3), i * 3); kind[i] = l[3]; });
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('aKind', new THREE.BufferAttribute(kind, 1));
  const p = new THREE.Points(geo, new THREE.ShaderMaterial({
    uniforms, vertexShader: LIGHT_VERT, fragmentShader: LIGHT_FRAG,
    blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, fog: false,
  }));
  p.frustumCulled = false;
  return p;
}

let st = null;

export function buildRegional(scene, world, tier) {
  if (st || !world.regional) return;
  const R = world.regional, env = hangarEnvironment();
  const hullMat = new THREE.MeshStandardMaterial({ vertexColors: true, metalness: .45, roughness: .58, envMap: env, envMapIntensity: .9, fog: false });
  const glassMat = new THREE.MeshBasicMaterial({ vertexColors: true, fog: false, side: THREE.DoubleSide });
  const parts = refineryParts();
  const refinery = new THREE.Group();
  const hull = new THREE.Mesh(mergeBufferGeometries(parts.hull), hullMat);
  const glass = new THREE.Mesh(mergeBufferGeometries(parts.glass), glassMat);
  const drum = new THREE.Mesh(mergeBufferGeometries(parts.drum), hullMat);
  const lightU = { uT: { value: 0 }, uS: { value: 1 }, uMap: { value: glowTexture() } };
  const lights = pointsOf([...parts.lights, ...parts.flares.map(f => [...f, 3])], lightU);
  refinery.add(hull, glass, drum, lights);
  refinery.userData.refinery = true;
  refinery.rotation.y = (90 - R.refinery.heading) * Math.PI / 180;      // data gives the heading of the spine
  scene.add(refinery);
  const refPos = new THREE.Vector3(...R.refinery.pos);

  // Traffic.
  const lanes = R.lanes.map(l => {
    const from = refPos.clone();
    const to = l.toDir ? from.clone().addScaledVector(dirOf(...l.toDir), l.length) : new THREE.Vector3(...l.to);
    const bend = new THREE.Vector3().crossVectors(to.clone().sub(from), new THREE.Vector3(0, 1, 0)).normalize().multiplyScalar(from.distanceTo(to) * .08);
    return { ...l, from, to, bend };
  });
  const tankers = lanes.filter(l => l.kind === 'tanker').reduce((n, l) => n + l.count, 0);
  const tugs = lanes.filter(l => l.kind === 'tug').reduce((n, l) => n + l.count, 0);
  const tankMesh = new THREE.InstancedMesh(tankerGeo(), hullMat, tankers);
  const tugMesh = new THREE.InstancedMesh(tugGeo(), hullMat, tugs);
  for (const m of [tankMesh, tugMesh]) { m.frustumCulled = false; scene.add(m); }
  const engU = { uT: { value: 0 }, uS: { value: 1 }, uMap: { value: glowTexture() } };
  const engList = []; for (let i = 0; i < tankers + tugs; i++) engList.push([0, 0, 0, 3]);
  const engines = pointsOf(engList, engU);
  engines.material.vertexShader = engines.material.vertexShader;  // same shader; sizes come from uS per frame below
  scene.add(engines);

  let tris = 0;
  for (const m of [hull, glass, drum]) tris += m.geometry.index ? m.geometry.index.count / 3 : m.geometry.attributes.position.count / 3;
  const tTris = (tankMesh.geometry.index.count / 3) * tankers + (tugMesh.geometry.index.count / 3) * tugs;
  st = {
    world, refinery, refPos, drum, lightU, lanes, tankMesh, tugMesh, engines, engU,
    info: { refinery: { triangles: tris, lights: parts.lights.length, lengthKm: 4 }, traffic: { tankers, tugs, triangles: tTris }, drawCalls: 6, triangles: tris + tTris },
  };
}

const _p = new THREE.Vector3(), _d = new THREE.Vector3(), _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _s = new THREE.Vector3(), _x = new THREE.Vector3(1, 0, 0);

// Where ship i of a lane is at time t: true position, heading vector, and whether it is outbound.
function lanePose(l, i, t, out, dir) {
  const ph = ((t / l.periodS + i / l.count) % 1 + 1) % 1;
  const outbound = i % 2 === 0;
  // Ease in and out at the ends (docking), cruise in between.
  const u = outbound ? ph : 1 - ph;
  const e = u * u * (3 - 2 * u);
  const arc = Math.sin(e * Math.PI);
  out.copy(l.from).lerp(l.to, e).addScaledVector(l.bend, arc * (outbound ? 1 : -1));
  // Inbound and outbound ships keep to opposite sides of the lane.
  out.y += outbound ? 18 : -18;
  dir.copy(l.to).sub(l.from).normalize().multiplyScalar(outbound ? 1 : -1);
  return outbound;
}

export function updateRegional(camera, t) {
  if (!st) return;
  const cam = camera.position;
  st.t = t;
  // Refinery: scaled along its true direction; the crew drum turns; lights blink; flares flicker.
  const s = scaleFor(st.refPos, cam);
  st.refinery.position.copy(cam).addScaledVector(_d.subVectors(st.refPos, cam), s);
  st.refinery.scale.setScalar(s);
  st.drum.rotation.x = t * .05;
  st.lightU.uT.value = t; st.lightU.uS.value = s;
  // Traffic.
  let ti = 0, gi = 0, ei = 0;
  const eng = st.engines.geometry.attributes.position;
  for (const l of st.lanes) {
    const mesh = l.kind === 'tanker' ? st.tankMesh : st.tugMesh;
    for (let i = 0; i < l.count; i++) {
      lanePose(l, i, t, _p, _d);
      const k = scaleFor(_p, cam);
      _q.setFromUnitVectors(_x, _d);
      _s.setScalar(k);
      const drawn = _p.clone().sub(cam).multiplyScalar(k).add(cam);
      _m.compose(drawn, _q, _s);
      mesh.setMatrixAt(l.kind === 'tanker' ? ti++ : gi++, _m);
      // Engine glow at the stern.
      const stern = drawn.addScaledVector(_d, -(l.kind === 'tanker' ? 17 : 6) * k);
      eng.setXYZ(ei++, stern.x, stern.y, stern.z);
    }
  }
  st.tankMesh.instanceMatrix.needsUpdate = true; st.tugMesh.instanceMatrix.needsUpdate = true;
  eng.needsUpdate = true;
  st.engU.uT.value = t; st.engU.uS.value = .02;
}

export function regionalInfo() {
  if (!st) return null;
  const cam = new THREE.Vector3(), tanker = new THREE.Vector3();
  // Where the first ship of each lane is (true position, km-scale arena units): the ambient state, for restore checks.
  const now = st.lanes.map(l => { lanePose(l, 0, st.t || 0, tanker, _d); return tanker.toArray().map(v => +v.toFixed(3)); });
  return { ...JSON.parse(JSON.stringify(st.info)), refineryTrue: st.refPos.toArray(), refineryScale: scaleFor(st.refPos, cam), refineryDistanceKm: +(st.refPos.length() / 100).toFixed(1), now: { t: st.t, ships: now, drum: st.drum.rotation.x } };
}
