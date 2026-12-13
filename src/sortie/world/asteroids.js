// Asteroids and ice (Phase 2.3c-3, presentation only; local layer).
//
// The ring of rocks outside the arena keeps its places (same seed as 2.3c-1, so the landmarks the
// pilot knows stay put). Each rock is one of six sculpted shapes: lobed like an aggregate, cut by
// fracture planes, cratered at several sizes, smooth-shaded; finer relief (regolith, boulders, small
// craters) is added per pixel. Colours are those of real small bodies: dark carbon and stony rock,
// and, for about one in five, dirty ice (brighter, smoother, a little glossy). Each tumbles slowly
// about its own axis, as a function of world time only.
//
// Triangle budget: the 2 largest rocks share a 1280-triangle shape (320 on low), the next 8 two
// 320-triangle shapes, the rest three 80-triangle shapes.
import * as THREE from 'three';
import { BufferGeometryUtils } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

function seeded(seed) { let s = seed; return () => (s = (s * 16807) % 2147483647) / 2147483647; }

// Smooth 3D value noise (CPU), for shaping.
function noise3(seed) {
  const r = seeded(seed), P = new Float32Array(512);
  for (let i = 0; i < 512; i++) P[i] = r();
  const h = (x, y, z) => P[((x * 73856093) ^ (y * 19349663) ^ (z * 83492791)) & 511];
  return (x, y, z) => {
    const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
    let fx = x - ix, fy = y - iy, fz = z - iz;
    fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy); fz = fz * fz * (3 - 2 * fz);
    const l = (a, b, t) => a + (b - a) * t;
    return l(l(l(h(ix, iy, iz), h(ix + 1, iy, iz), fx), l(h(ix, iy + 1, iz), h(ix + 1, iy + 1, iz), fx), fy),
      l(l(h(ix, iy, iz + 1), h(ix + 1, iy, iz + 1), fx), l(h(ix, iy + 1, iz + 1), h(ix + 1, iy + 1, iz + 1), fx), fy), fz);
  };
}

function rockGeometry(detail, seed, icy = false) {
  // Shared vertices, so the displaced surface shades smoothly.
  const ico = new THREE.IcosahedronGeometry(1, detail);
  ico.deleteAttribute('normal'); ico.deleteAttribute('uv');
  const geo = BufferGeometryUtils.mergeVertices(ico);
  const n = noise3(seed), r = seeded(seed + 9);
  const rndDir = () => { const u = r() * 2 - 1, a = r() * Math.PI * 2, w = Math.sqrt(1 - u * u); return new THREE.Vector3(Math.cos(a) * w, u, Math.sin(a) * w); };
  // Lobes: most small bodies are lumpy aggregates, some nearly two bodies resting together.
  const lobes = []; for (let i = 0; i < 3; i++) lobes.push([rndDir(), .25 + r() * .35, .35 + r() * .5]);
  // Fracture planes: flat faces and sharp edges where a fragment broke off.
  const cuts = []; for (let i = 0; i < (icy ? 1 : 3); i++) cuts.push([rndDir(), .72 + r() * .22]);
  // Craters at several sizes.
  const craters = [];
  for (let i = 0; i < 9; i++) craters.push([rndDir(), .12 + r() * .38 * (i < 3 ? 1.4 : .8), .06 + r() * .1]);
  const p = geo.attributes.position, v = new THREE.Vector3(), w = new THREE.Vector3(), shade = new Float32Array(p.count * 3);
  // Elongate and flatten like a real small body.
  const ax = [1 + r() * .6, .62 + r() * .25, .72 + r() * .3];
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i).normalize();
    let k = 1;
    for (const [c, a, s] of lobes) k += a * Math.exp(-((1 - v.dot(c)) / s) * 2.2);
    k += (n(v.x * 1.5 + 5, v.y * 1.5, v.z * 1.5) - .5) * .7;
    const ridge = 1 - Math.abs(n(v.x * 3.4 + 1, v.y * 3.4, v.z * 3.4) * 2 - 1);
    k += (ridge * ridge - .4) * (icy ? .06 : .16) + (n(v.x * 7 + 2, v.y * 7, v.z * 7) - .5) * .1;
    let ao = .8 + .4 * n(v.x * 7 + 3, v.y * 7, v.z * 7);                     // mottled regolith
    for (const [c, rad, depth] of craters) {
      const d = v.angleTo(c) / rad;
      if (d < 1.3) {
        k += (d < 1 ? (d * d - 1) * depth : 0) + Math.exp(-(((d - 1) * 4) ** 2)) * depth * .35;
        ao *= d < 1 ? .6 + .4 * d * d : 1 + Math.exp(-(((d - 1) * 4) ** 2)) * .25;  // dark bowls, bright rims
      }
    }
    w.copy(v).multiplyScalar(k);
    for (const [c, h] of cuts) { const e = w.dot(c) - h * 1.15; if (e > 0) { w.addScaledVector(c, -e * .92); ao *= .95; } }
    shade.set([ao, ao, ao], i * 3);
    w.x *= ax[0]; w.y *= ax[1]; w.z *= ax[2];
    p.setXYZ(i, w.x, w.y, w.z);
  }
  geo.computeVertexNormals();
  geo.setAttribute('color', new THREE.BufferAttribute(shade, 3));
  return geo;
}

// Surface detail finer than the mesh, drawn per pixel: regolith, boulders and small craters as a
// height field in each rock's own space, turned into a bumped normal from screen-space derivatives
// (no tangents, no textures). Ice is smoother and a little glossy.
function detailMaterial(tier) {
  const mat = new THREE.MeshStandardMaterial({ roughness: .95, metalness: .02, color: 0xffffff, vertexColors: true });
  if (tier === 'low') return mat;
  mat.extensions = { derivatives: true };
  mat.onBeforeCompile = sh => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aIce; varying float vIce; varying vec3 vObj; varying float vScl;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvIce = aIce; vObj = position; vScl = 1.;\n#ifdef USE_INSTANCING\nvObj += instanceMatrix[3].xyz * .37; vScl = length(instanceMatrix[0].xyz);\n#endif');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
        varying float vIce; varying vec3 vObj; varying float vScl;
        float h3(vec3 p){ p = fract(p * .3183099 + vec3(.1, .17, .13)); p *= 17.; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
        float vn(vec3 x){ vec3 i = floor(x), f = fract(x); f = f * f * (3. - 2. * f);
          return mix(mix(mix(h3(i), h3(i + vec3(1,0,0)), f.x), mix(h3(i + vec3(0,1,0)), h3(i + vec3(1,1,0)), f.x), f.y),
                     mix(mix(h3(i + vec3(0,0,1)), h3(i + vec3(1,0,1)), f.x), mix(h3(i + vec3(0,1,1)), h3(i + vec3(1,1,1)), f.x), f.y), f.z); }
        float rockH(vec3 p, out float alb){
          float n = vn(p * 3.3) * .5 + vn(p * 8.1) * .25 + vn(p * 19.) * .13 + vn(p * 45.) * .06;
          vec3 g = p * 2.6, i = floor(g), f = fract(g); float cr = 0.;
          for (int z = -1; z <= 1; z++) for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++){
            vec3 o = vec3(float(x), float(y), float(z)), c = o + vec3(h3(i + o), h3(i + o + 7.1), h3(i + o + 3.7));
            float rad = .16 + .26 * h3(i + o + 1.3), r = length(f - c) / rad;
            cr += r < 1. ? (r * r - 1.) * .55 : exp(-pow((r - 1.) * 5., 2.)) * .18;
          }
          alb = .86 + .28 * vn(p * 5.7 + 3.) + cr * .12;
          return n * .55 + cr * .35;
        }`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        float rAlb, rH = rockH(vObj, rAlb);
        diffuseColor.rgb *= mix(rAlb, .95 + .1 * rAlb, vIce);`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, .5, vIce);')
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        {
          float hh = rH * mix(.09, .025, vIce) * vScl;                  // in view units: the rock's own scale
          vec3 sp = -vViewPosition, sx = dFdx(sp), sy = dFdy(sp);
          vec3 R1 = cross(sy, normal), R2 = cross(normal, sx);
          float det = dot(sx, R1) * (gl_FrontFacing ? 1. : -1.);
          vec3 grad = sign(det) * (dFdx(hh) * R1 + dFdy(hh) * R2);
          normal = normalize(abs(det) * normal - grad);
        }`);
  };
  return mat;
}

let st = null;

// Real small bodies are dark (albedo ~0.05–0.25): carbon, stony, stony light, dark, dirty ice.
const TINTS = [0x1c1b1a, 0x272522, 0x302d2a, 0x18191c, 0x2b2724];
const ICE = 0x8d969f;   // dirty ice: brighter, faintly blue, about one body in five

export function buildAsteroids(q) {
  const n = Math.max(10, Math.round(30 * (q.name === 'low' ? .5 : q.name === 'medium' ? .75 : 1)));
  // Same placement sequence as 2.3c-1/2.3c-2: positions, base orientations and sizes are unchanged.
  const r = seeded(777), rocks = [];
  for (let i = 0; i < n; i++) {
    const a = r() * Math.PI * 2, d = 95 + r() * 70, sc = 1.5 + Math.pow(r(), 2) * 9;
    const pos = new THREE.Vector3(Math.cos(a) * d, -8 + r() * 22, Math.sin(a) * d);
    const e = new THREE.Euler(r() * 6, r() * 6, r() * 6);
    const s = new THREE.Vector3(sc, sc * (.6 + r() * .5), sc * (.7 + r() * .4));
    rocks.push({ pos, q0: new THREE.Quaternion().setFromEuler(e), s, size: sc });
  }
  const t = seeded(4321);
  for (const k of rocks) {
    const u = t() * 2 - 1, a = t() * Math.PI * 2, w = Math.sqrt(1 - u * u);
    k.axis = new THREE.Vector3(Math.cos(a) * w, u, Math.sin(a) * w);
    k.spin = (.02 + t() * .06) / Math.sqrt(k.size) * (t() < .5 ? -1 : 1);   // big rocks turn slowly
    k.tint = new THREE.Color(TINTS[Math.floor(t() * TINTS.length)]).multiplyScalar(.85 + t() * .3);
    k.ice = t() < .2 ? 1 : 0;
    if (k.ice) k.tint = new THREE.Color(ICE).multiplyScalar(.8 + t() * .3);
  }
  const order = rocks.map((k, i) => i).sort((a, b) => rocks[b].size - rocks[a].size);
  // The two largest rocks get the finest shape; the next eight two medium shapes; the rest four small ones.
  const big = q.name === 'low' ? 2 : 3;
  const shapes = [rockGeometry(big, 11), rockGeometry(2, 23), rockGeometry(2, 29, true), rockGeometry(1, 37), rockGeometry(1, 41), rockGeometry(1, 53, true)];
  const groups = shapes.map(() => []);
  order.forEach((idx, rank) => groups[rank < 2 ? 0 : rank < 10 ? 1 + rank % 2 : 3 + rank % 3].push(rocks[idx]));
  const mat = detailMaterial(q.name);
  const meshes = [];
  let tris = 0;
  groups.forEach((list, gi) => {
    if (!list.length) return;
    const geo = shapes[gi].clone();
    geo.setAttribute('aIce', new THREE.InstancedBufferAttribute(new Float32Array(list.map(k => k.ice)), 1));
    const mesh = new THREE.InstancedMesh(geo, mat, list.length);
    list.forEach((k, i) => mesh.setColorAt(i, k.tint));
    mesh.instanceColor.needsUpdate = true;
    mesh.userData.rocks = list;
    meshes.push(mesh);
    tris += geo.index ? geo.index.count / 3 * list.length : geo.attributes.position.count / 3 * list.length;
  });
  st = { meshes, info: { rocks: n, shapes: meshes.length, triangles: tris } };
  updateAsteroids(0);
  return meshes;
}

const _q = new THREE.Quaternion(), _m = new THREE.Matrix4();
/** Tumble every rock for world time t (seconds). */
export function updateAsteroids(t) {
  if (!st) return;
  st.t = t;
  for (const mesh of st.meshes) {
    mesh.userData.rocks.forEach((k, i) => {
      _q.setFromAxisAngle(k.axis, t * k.spin).multiply(k.q0);
      mesh.setMatrixAt(i, _m.compose(k.pos, _q, k.s));
    });
    mesh.instanceMatrix.needsUpdate = true;
  }
}

export function asteroidInfo() {
  if (!st) return null;
  const e = new THREE.Matrix4(); st.meshes[0].getMatrixAt(0, e);
  return { ...st.info, now: { t: st.t, first: Array.from(e.elements.slice(0, 3)).map(v => +v.toFixed(5)) } };
}
