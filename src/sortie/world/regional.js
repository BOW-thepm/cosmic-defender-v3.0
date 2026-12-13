// Regional layer (Phase 2.3c-3, presentation only; 2.3c-4a: the refinery can be visited).
//
// Scale without a second render pass: an object whose true position is P (arena units, 1 u ≈ 10 m)
// is drawn at   cam + (P − cam) · s   and scaled by s, with s = g(d) / d, d = |P − cam|. Seen from
// the camera, direction and angular size are exactly the true ones whatever g is; g only decides
// how far away it is drawn. Far off, g squeezes every regional distance into 300–520 u (inside the
// 700 u far plane, beyond the arena and the rock ring), so the refinery 15 km away keeps its true
// (small) parallax. Since 2.3c-4a, g(d) is d itself below about 305 u: close to the refinery, in the
// Harrow Industrial Zone, it is drawn at its true size and place, and a pilot can fly along it.
// g grows with d, so nearer things are still drawn in front of farther ones.
//
// The refinery's geometry is built in harrowModel.js; its layout is data (data/harrow.js). Moving
// parts, lights, vents and all traffic depend only on world time, so a restored mission shows the
// same refinery and the same traffic.
import * as THREE from 'three';
import { hangarEnvironment, glowTexture } from '../../render/theme.js';
import { dirOf } from '../lighting.js';
import { SECTORS, REFINERY_YAW } from '../../data/harrow.js';
import { refineryParts, tankerGeo, tugGeo, buoyGeo, signGeo, mergeBufferGeometries } from './harrowModel.js';

const NEAR = 300, SPAN = 220, FALL = 15000;
const g = d => Math.min(d, NEAR + SPAN * (1 - Math.exp(-d / FALL)));
const _v = new THREE.Vector3();

/** Scale factor for something whose true position is p, seen from cam. */
function scaleFor(p, cam) { const d = Math.max(1, _v.subVectors(p, cam).length()); return g(d) / d; }

// Lights. Steady, blinking and sequenced kinds; sizes in metres-ish, scaled with the regional scale.
const LIGHT_VERT = `attribute float aKind; attribute float aOn; uniform float uT, uS; uniform vec3 uBerth; varying vec3 vC; varying float vA;
  void main(){
    vec4 mv = modelViewMatrix * vec4(position, 1.);
    float k = aKind;
    float ph = fract(uT * (k > .5 && k < 1.5 ? .5 : .8) + position.x * .013 + position.z * .007);
    float on;
    if (k < .5) on = .35 + .65 * step(ph, .5);                                   // red beacons: slow blink
    else if (k < 1.5) on = step(ph, .05);                                         // white strobes
    else if (k < 2.5) on = .35 + .65 * step(ph, .5);                              // green
    else if (k < 3.5) on = .8 + .2 * sin(uT * 9. + position.x * 3.) * sin(uT * 5.3 + position.x); // flare
    else if (k < 4.5) on = .85;                                                   // floodlight fixtures
    else if (k < 5.5) on = step(fract(uT * .7 - position.x * .02), .18);          // docking chase
    else if (k < 6.5) on = .12 + .88 * step(fract(uT * .5), .22);                 // perimeter buoys: all together
    else if (k < 7.5) on = .25 + .75 * step(fract(uT * .45 + position.x * .006), .12); // inspection lane: runs aft
    else if (k < 9.5) on = .9;                                                    // gate pylons, steady
    else on = .15 + .85 * step(fract(uT * .6 - length(position - uBerth) * .004), .14); // departure corridor: runs outbound
    vC = k < .5 ? vec3(1., .22, .16) : k < 1.5 ? vec3(1.) : k < 2.5 ? vec3(.3, 1., .45) : k < 3.5 ? vec3(1., .62, .3)
       : k < 4.5 ? vec3(1., .82, .55) : k < 5.5 ? vec3(1., .75, .3) : k < 6.5 ? vec3(1., .66, .22) : k < 7.5 ? vec3(.62, .84, 1.)
       : k < 8.5 ? vec3(.3, 1., .45) : k < 9.5 ? vec3(1., .25, .18) : vec3(1., .72, .3);
    vA = on * aOn;
    float big = k > 2.5 && k < 3.5 ? 60. : k > 3.5 && k < 4.5 ? 7. : k > 7.5 && k < 9.5 ? 6. : 4.;
    gl_PointSize = clamp(uS * big / -mv.z * 300., k > 2.5 && k < 3.5 ? 2.5 : 1.5, k > 2.5 && k < 3.5 ? 30. : 7.);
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

/**
 * Hull detail for close range (a shader effect, no texture): plate seams on a ~16 m grid along the
 * face's main axes, each plate a slightly different tone and finish. It fades out as plates shrink
 * below a few pixels, so the distant refinery looks as it did.
 */
function withPlating(mat) {
  mat.extensions = { derivatives: true };
  mat.onBeforeCompile = sh => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vDP; varying vec3 vDN;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvDP = position; vDN = normal;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec3 vDP; varying vec3 vDN; float plDetail, plTone;
        float plHash(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        {
          vec3 an = abs(vDN);
          vec2 q = an.x > an.y && an.x > an.z ? vDP.zy : an.y > an.z ? vDP.xz : vDP.xy;
          vec2 gp = q / vec2(2.4, 1.6), w = fwidth(gp);
          plDetail = clamp(1.6 - max(w.x, w.y) * 6., 0., 1.);
          vec2 f = abs(fract(gp) - .5);
          float seam = max(smoothstep(.5 - w.x * 1.3 - .012, .5, f.x), smoothstep(.5 - w.y * 1.3 - .012, .5, f.y));
          plTone = plHash(floor(gp) + floor(vDP.x * .02) * 7.1) - .5;
          diffuseColor.rgb *= 1. + plDetail * (plTone * .12 - seam * .24);
        }`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = clamp(roughnessFactor * (1. + plDetail * plTone * .5), .05, 1.);');
  };
  return mat;
}

/** The sign faces: sector letter and name, and the station's name; a luminance atlas (2 × 4 cells). */
function signAtlas() {
  const W = 1024, H = 512, c = document.createElement('canvas'); c.width = W; c.height = H;
  const x = c.getContext('2d');
  x.fillStyle = '#1a1a1a'; x.fillRect(0, 0, W, H);
  const cell = (i, big, line1, line2) => {
    const cx = (i % 2) * 512, cy = Math.floor(i / 2) * 128;
    x.strokeStyle = '#cfcfcf'; x.lineWidth = 5; x.strokeRect(cx + 8, cy + 8, 496, 112);
    x.fillStyle = '#f2f2f2'; x.textBaseline = 'middle';
    if (big) { x.font = '700 92px sans-serif'; x.textAlign = 'center'; x.fillText(big, cx + 70, cy + 68); x.fillRect(cx + 124, cy + 22, 4, 84); }
    x.textAlign = 'left';
    x.font = `700 ${big ? 34 : 50}px sans-serif`; fitText(x, line1, cx + (big ? 142 : 28), cy + 52, big ? 350 : 456);
    x.font = '600 22px sans-serif'; fitText(x, line2, cx + (big ? 142 : 28), cy + (big ? 92 : 98), big ? 350 : 456);
  };
  SECTORS.forEach((s, i) => cell(i, s.id, s.name, `HARROW · SECTOR ${s.id}`));
  cell(6, '', 'HARROW REFINERY', 'GAS PROCESSING · VAEL HIGH ORBIT');
  const px = x.getImageData(0, 0, W, H).data, lum = new Uint8Array(W * H);
  for (let i = 0; i < W * H; i++) lum[i] = px[i * 4];
  // Rows of a DataTexture start at the bottom: flip so the atlas reads as drawn.
  const flipped = new Uint8Array(W * H);
  for (let r = 0; r < H; r++) flipped.set(lum.subarray(r * W, r * W + W), (H - 1 - r) * W);
  const tex = new THREE.DataTexture(flipped, W, H, THREE.LuminanceFormat);
  tex.minFilter = THREE.LinearMipmapLinearFilter; tex.magFilter = THREE.LinearFilter; tex.generateMipmaps = true; tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}
function fitText(x, s, px, py, maxW) {
  const w = x.measureText(s).width;
  if (w <= maxW) { x.fillText(s, px, py); return; }
  x.save(); x.translate(px, py); x.scale(maxW / w, 1); x.fillText(s, 0, 0); x.restore();
}

let st = null;

export function buildRegional(scene, world, tier) {
  if (st || !world.regional) return;
  const R = world.regional, env = hangarEnvironment();
  const hullMat = withPlating(new THREE.MeshStandardMaterial({ vertexColors: true, metalness: .42, roughness: .56, envMap: env, envMapIntensity: .9, fog: false }));
  const glassMat = new THREE.MeshBasicMaterial({ vertexColors: true, fog: false, side: THREE.DoubleSide });
  const parts = refineryParts();
  const refinery = new THREE.Group();
  refinery.rotation.y = REFINERY_YAW;                                     // data gives the heading of the spine
  refinery.updateMatrix();
  const refPos = new THREE.Vector3(...R.refinery.pos);
  // Model → world (true, arena units: the refinery's model units are arena units) and back.
  const rot = new THREE.Matrix4().makeRotationY(refinery.rotation.y), inv = rot.clone().invert();
  const toWorld = p => new THREE.Vector3(...p).applyMatrix4(rot).add(refPos);
  const toModel = v => v.clone().sub(refPos).applyMatrix4(inv);
  const spine = new THREE.Vector3(1, 0, 0).applyMatrix4(rot);

  // Traffic lanes: every ship runs a round trip with no jumps: out along its lane, a dwell at the
  // far end, back, and a dwell at its berth while it turns round.
  const lanes = R.lanes.map(l => {
    const from = toWorld(l.kind === 'tug' ? parts.berths.tug : parts.berths.tanker);
    const to = l.toDir ? from.clone().addScaledVector(dirOf(...l.toDir), l.length) : new THREE.Vector3(...l.to);
    const bend = new THREE.Vector3().crossVectors(to.clone().sub(from), new THREE.Vector3(0, 1, 0)).normalize().multiplyScalar(from.distanceTo(to) * .06);
    return { ...l, from, to, bend, out: to.clone().sub(from).normalize() };
  });
  // The tankers' departure corridor, marked by sequenced lights for its first 5 km.
  const skim = lanes.find(l => l.kind === 'tanker');
  if (skim) {
    const side = new THREE.Vector3().crossVectors(skim.out, new THREE.Vector3(0, 1, 0)).normalize();
    for (let d = 40; d <= 520; d += 40) for (const k of [-1, 1]) {
      const p = toModel(skim.from.clone().addScaledVector(skim.out, d).addScaledVector(side, k * 16).add(new THREE.Vector3(0, -6, 0)));
      parts.lights.push([p.x, p.y, p.z, 10]);
    }
  }

  const hull = new THREE.Mesh(mergeBufferGeometries(parts.hull), hullMat);
  const glass = new THREE.Mesh(mergeBufferGeometries(parts.glass), glassMat);
  const drum = new THREE.Group();
  drum.add(new THREE.Mesh(mergeBufferGeometries(parts.drum), hullMat), new THREE.Mesh(mergeBufferGeometries(parts.drumGlass), glassMat));
  const atlas = signAtlas();
  const signs = new THREE.Mesh(signGeo(parts.signs), new THREE.MeshStandardMaterial({
    vertexColors: true, map: atlas, emissive: 0xffffff, emissiveMap: atlas, emissiveIntensity: .3, metalness: .1, roughness: .7, fog: false,
  }));
  const buoys = new THREE.InstancedMesh(buoyGeo(), hullMat, parts.buoys.length);
  parts.buoys.forEach(([x, z], i) => buoys.setMatrixAt(i, new THREE.Matrix4().makeTranslation(x, 33, z)));
  // Moving parts.
  const mv = parts.moving;
  const crane = new THREE.Mesh(mv.crane, hullMat);
  const dish = new THREE.Mesh(mv.dish, hullMat); dish.position.set(...mv.dishAt);
  const booms = new THREE.InstancedMesh(mv.boom, hullMat, 2);
  const lightU = { uT: { value: 0 }, uS: { value: 1 }, uMap: { value: glowTexture() }, uBerth: { value: new THREE.Vector3(...parts.berths.tanker) } };
  const lights = pointsOf(parts.lights, lightU);
  const vents = ventsOf(parts.vents, lightU);
  refinery.add(hull, glass, drum, signs, buoys, crane, dish, booms, lights, vents);
  for (const o of [buoys, booms]) o.frustumCulled = false;
  refinery.userData.refinery = true;
  scene.add(refinery);

  const tankers = lanes.filter(l => l.kind === 'tanker').reduce((n, l) => n + l.count, 0);
  const laneTugs = lanes.filter(l => l.kind === 'tug').reduce((n, l) => n + l.count, 0);
  // Two berth tugs work the traffic berth: they wait off the ring and meet each tanker as it comes in
  // and as it leaves (see berthTugPose).
  const berthTugs = skim ? [
    { hold: toWorld([272, 60, -66]), side: 1 },
    { hold: toWorld([222, 56, -70]), side: -1 },
  ] : [];
  const tugs = laneTugs + berthTugs.length;
  const tankMesh = new THREE.InstancedMesh(tankerGeo(), hullMat, tankers);
  const tugMesh = new THREE.InstancedMesh(tugGeo(), hullMat, tugs);
  for (const m of [tankMesh, tugMesh]) { m.frustumCulled = false; scene.add(m); }
  const engU = { uT: { value: 0 }, uS: { value: 1 }, uMap: { value: glowTexture() }, uBerth: { value: new THREE.Vector3() } };
  const engList = []; for (let i = 0; i < tankers + tugs; i++) engList.push([0, 0, 0, 3]);
  const engines = pointsOf(engList, engU);
  scene.add(engines);

  const triOf = g => (g.index ? g.index.count : g.attributes.position.count) / 3;
  let tris = 0;
  for (const m of [hull, glass, signs, crane, dish, ...drum.children]) tris += triOf(m.geometry);
  tris += triOf(buoys.geometry) * buoys.count + triOf(booms.geometry) * 2;
  const tTris = triOf(tankMesh.geometry) * tankers + triOf(tugMesh.geometry) * tugs;
  st = {
    world, refinery, refPos, rot, drum, lightU, hullMat, lanes, skim, berthTugs, tankMesh, tugMesh, engines, engU, spine, crane, dish, booms, mv,
    berthModel: new THREE.Vector3(...parts.berths.tanker), toModel,
    info: {
      refinery: { triangles: tris, lights: parts.lights.length, lengthKm: 5.2, sectors: SECTORS.map(s => s.id), buoys: parts.buoys.length, signs: parts.signs.length, moving: ['crane', 'dish', 'booms', 'drum'] },
      traffic: { tankers, tugs: laneTugs, berthTugs: berthTugs.length, triangles: tTris },
      drawCalls: 15, triangles: tris + tTris,
    },
  };
}

const _p = new THREE.Vector3(), _d = new THREE.Vector3(), _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _s = new THREE.Vector3(), _x = new THREE.Vector3(1, 0, 0);
const _a = new THREE.Vector3(), _up = new THREE.Vector3(0, 1, 0), _b = new THREE.Vector3(), _c = new THREE.Vector3(), _z = new THREE.Vector3(0, 0, 1);
const smoother = u => u * u * u * (u * (u * 6 - 15) + 10), smootherD = u => 30 * u * u * (1 - u) * (1 - u);
const smooth = (a, b, x) => { const u = Math.max(0, Math.min(1, (x - a) / (b - a))); return u * u * (3 - 2 * u); };

// Phase of ship i of a lane at time t (0–1).
const lanePhase = (l, i, t) => ((t / l.periodS + i / l.count) % 1 + 1) % 1;

// Where ship i of a lane is at time t: true position, nose direction, and thrust (0–1).
//   phase [0, .45) out, [.45, .5) dwell far, [.5, .95) back, [.95, 1) dwell at the berth, turning round.
// Departures and arrivals follow a smootherstep: a tanker leaves its berth at a crawl and gathers
// speed as it clears the station (and the other way round on arrival).
function lanePose(l, i, t, out, dir) {
  const ph = lanePhase(l, i, t);
  let e, side, thrust;
  if (ph < .45) { const u = ph / .45; e = smoother(u); side = 1; thrust = smootherD(u) / 1.875; dir.copy(l.out); }
  else if (ph < .5) { e = 1; side = 1; thrust = 0; dir.copy(l.out); }
  else if (ph < .95) { const u = (ph - .5) / .45; e = 1 - smoother(u); side = -1; thrust = smootherD(u) / 1.875; dir.copy(l.out).negate(); }
  else {
    // Docked: turn from inbound (nose to the berth) to outbound, about the vertical.
    e = 0; side = -1; thrust = 0;
    const u = smoother((ph - .95) / .05), a = Math.PI * u;
    dir.copy(l.out).negate().applyAxisAngle(_up, a);
  }
  const arc = Math.sin(e * Math.PI);
  out.copy(l.from).lerp(l.to, e).addScaledVector(l.bend, arc * side);
  out.y += 18 * arc * side;                                    // outbound and inbound keep to their own levels
  return thrust;
}

/**
 * How closely the berth tugs attend the traffic berth at time t (0 = waiting off the ring, 1 =
 * alongside a tanker), and which tanker: they meet each one over its last approach, stay through
 * the turn-round, and see it out.
 */
function berthWork(t) {
  const l = st.skim;
  let best = 0, who = 0;
  for (let i = 0; i < l.count; i++) {
    const ph = lanePhase(l, i, t);
    const w = ph >= .5 ? smooth(.9, .935, ph) : 1 - smooth(.012, .03, ph);
    if (w > best) { best = w; who = i; }
  }
  return { w: best, who };
}

// A berth tug's place at time t: at its holding point (drifting a little), or alongside the tanker.
const _e = new THREE.Vector3(), _f = new THREE.Vector3();
function berthTugPose(k, t, out) {
  const b = st.berthTugs[k], work = berthWork(t);
  out.copy(b.hold).add(_c.set(Math.sin(t * .05 + k * 2) * 6, Math.sin(t * .031 + k) * 3, Math.cos(t * .043 + k * 3) * 6));
  if (work.w > 0) {
    lanePose(st.skim, work.who, t, _e, _f);
    const side = _c.crossVectors(_f, _up).normalize().multiplyScalar(13 * b.side);
    _e.add(side).addScaledVector(_f, k ? -8 : 6).y += 7;
    out.lerp(_e, work.w);
  }
  return out;
}

const _t1 = new THREE.Vector3(), _t2 = new THREE.Vector3(), _td = new THREE.Vector3();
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
  // Moving parts: the gantry crane shuttles along the spine (10 minutes there and back, pausing at
  // each end); the approach radar turns; the transfer booms reach out while a tanker is in the berth.
  const mv = st.mv, ph = (t / 600) % 1, tri = ph < .5 ? ph * 2 : 2 - ph * 2;
  st.crane.position.x = mv.craneX[0] + (mv.craneX[1] - mv.craneX[0]) * smoother(smooth(.06, .94, tri));
  st.dish.rotation.y = t * .6;
  let docked = 0;
  if (st.skim) for (let i = 0; i < st.skim.count; i++) {
    const p = lanePhase(st.skim, i, t);
    if (p >= .95) docked = Math.max(docked, smooth(.952, .962, p) * (1 - smooth(.992, .9995, p)));
  }
  for (let k = 0; k < 2; k++) {
    const h = _a.set(...mv.boomHinges[k]);
    const reach = _b.copy(st.berthModel).add(_c.set(k ? -8 : 6, -1.5, 0)).sub(h).normalize();
    const dir = _c.set(0, 1, 0).lerp(reach, docked).normalize();
    _q.setFromUnitVectors(_z, dir);
    _m.compose(h, _q, _s.set(1, 1, .45 + .45 * docked));
    st.booms.setMatrixAt(k, _m);
  }
  st.booms.instanceMatrix.needsUpdate = true;
  st.docked = docked;

  // Traffic.
  let ti = 0, gi = 0, ei = 0;
  const eng = st.engines.geometry.attributes.position, on = st.engines.geometry.attributes.aOn;
  const place = (mesh, idx, p, dir, thrust, stern) => {
    const k = scaleFor(p, cam);
    _q.setFromUnitVectors(_x, dir);
    const drawn = _a.copy(p).sub(cam).multiplyScalar(k).add(cam);
    _m.compose(drawn, _q, _s.setScalar(k));
    mesh.setMatrixAt(idx, _m);
    // Engine glow at the stern, as bright as the thrust.
    drawn.addScaledVector(dir, -stern * k);
    eng.setXYZ(ei, drawn.x, drawn.y, drawn.z);
    on.setX(ei++, Math.min(1, thrust * 1.4));
  };
  for (const l of st.lanes) {
    const tanker = l.kind === 'tanker';
    for (let i = 0; i < l.count; i++) {
      const thrust = lanePose(l, i, t, _p, _d);
      place(tanker ? st.tankMesh : st.tugMesh, tanker ? ti++ : gi++, _p, _d, thrust, tanker ? 19.5 : 4.5);
    }
  }
  for (let k = 0; k < st.berthTugs.length; k++) {
    berthTugPose(k, t, _t1); berthTugPose(k, t + .5, _t2);
    const v = _t2.sub(_t1), speed = v.length() * 2;
    const dir = speed > .3 ? _td.copy(v).normalize() : _td.copy(st.refPos).sub(_t1).setY(0).normalize();
    place(st.tugMesh, gi++, _t1, dir, Math.min(1, speed / 6), 4.5);
  }
  st.tankMesh.instanceMatrix.needsUpdate = true; st.tugMesh.instanceMatrix.needsUpdate = true;
  eng.needsUpdate = true; on.needsUpdate = true;
  st.engU.uT.value = t; st.engU.uS.value = .02;
}

/** The refinery's plated hull material (shared by the mission tanker, Phase 2.3c-4b), or null before the build. */
export const regionalHullMaterial = () => (st ? st.hullMat : null);

/** Where a true (arena-unit) position is in the refinery's model frame, or null before the build. */
export function refineryFrame(pos) {
  if (!st) return null;
  return st.toModel(pos);
}

export function regionalInfo() {
  if (!st) return null;
  const cam = new THREE.Vector3(), tanker = new THREE.Vector3();
  // Where the first ship of each lane is (true position, km-scale arena units): the ambient state, for restore checks.
  const now = st.lanes.map(l => { lanePose(l, 0, st.t || 0, tanker, _d); return tanker.toArray().map(v => +v.toFixed(3)); });
  const tugs = st.berthTugs.map((b, k) => berthTugPose(k, st.t || 0, new THREE.Vector3()).toArray().map(v => +v.toFixed(3)));
  return {
    ...JSON.parse(JSON.stringify(st.info)), refineryTrue: st.refPos.toArray(), refineryScale: scaleFor(st.refPos, cam), refineryDistanceKm: +(st.refPos.length() / 100).toFixed(1),
    now: { t: st.t, ships: now, berthTugs: tugs, drum: st.drum.rotation.x, crane: +st.crane.position.x.toFixed(3), dish: +(st.dish.rotation.y % (Math.PI * 2)).toFixed(4), docked: +(st.docked || 0).toFixed(4) },
  };
}

/** QA: the refinery's drawn scale and true distance, seen from a camera position. */
export function refineryDrawn(camPos) {
  if (!st) return null;
  return { scale: scaleFor(st.refPos, camPos), distance: st.refPos.distanceTo(camPos) };
}
