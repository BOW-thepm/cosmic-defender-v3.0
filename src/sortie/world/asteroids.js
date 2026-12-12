// Asteroids and ice (Phase 2.3c-3, presentation only; local layer).
//
// The ring of rocks outside the arena keeps its places (same seed as 2.3c-1, so the landmarks the
// pilot knows stay put), but each rock is now one of six sculpted shapes instead of a flat
// 20-face icosahedron: a lumpy, cratered body with smooth shading, a slow tumble about its own
// axis and a colour of its own (dark carbon rock, grey stony rock, dirty ice). Shapes are made
// once at load from a seeded noise field. The tumble depends only on world time.
//
// Triangle budget: the 10 largest rocks use 320-triangle shapes, the rest 80-triangle shapes.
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

function rockGeometry(detail, seed) {
  // Shared vertices, so the displaced surface shades smoothly.
  const ico = new THREE.IcosahedronGeometry(1, detail);
  ico.deleteAttribute('normal'); ico.deleteAttribute('uv');
  const geo = BufferGeometryUtils.mergeVertices(ico);
  const n = noise3(seed), r = seeded(seed + 9);
  // A few impact craters on each shape.
  const craters = [];
  for (let i = 0; i < 5; i++) {
    const u = r() * 2 - 1, a = r() * Math.PI * 2, s = Math.sqrt(1 - u * u);
    craters.push([new THREE.Vector3(Math.cos(a) * s, u, Math.sin(a) * s), .25 + r() * .35, .08 + r() * .1]);
  }
  const p = geo.attributes.position, v = new THREE.Vector3(), shade = new Float32Array(p.count * 3);
  // Elongate and flatten like a real small body, then roughen.
  const ax = [1 + r() * .5, .65 + r() * .25, .75 + r() * .3];
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i).normalize();
    let k = 1 + (n(v.x * 1.6 + 5, v.y * 1.6, v.z * 1.6) - .5) * .55 + (n(v.x * 4 + 1, v.y * 4, v.z * 4) - .5) * .18;
    let ao = .82 + .36 * n(v.x * 7 + 3, v.y * 7, v.z * 7);                      // mottled regolith
    for (const [c, rad, depth] of craters) {
      const d = v.angleTo(c) / rad;
      if (d < 1.3) {
        k += (d < 1 ? (d * d - 1) * depth : 0) + Math.exp(-(((d - 1) * 4) ** 2)) * depth * .35;
        ao *= d < 1 ? .62 + .38 * d * d : 1 + Math.exp(-(((d - 1) * 4) ** 2)) * .25;  // dark bowls, bright rims
      }
    }
    shade.set([ao, ao, ao], i * 3);
    v.multiplyScalar(k); v.x *= ax[0]; v.y *= ax[1]; v.z *= ax[2];
    p.setXYZ(i, v.x, v.y, v.z);
  }
  geo.computeVertexNormals();
  geo.setAttribute('color', new THREE.BufferAttribute(shade, 3));
  return geo;
}

let st = null;

// Real small bodies are dark (albedo ~0.05–0.25): carbon, stony, stony light, dark, dirty ice.
const TINTS = [0x1c1b1a, 0x272522, 0x302d2a, 0x18191c, 0x4a4f55];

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
  }
  const order = rocks.map((k, i) => i).sort((a, b) => rocks[b].size - rocks[a].size);
  const shapes = [rockGeometry(2, 11), rockGeometry(2, 23), rockGeometry(1, 37), rockGeometry(1, 41), rockGeometry(1, 53), rockGeometry(1, 67)];
  const groups = shapes.map(() => []);
  order.forEach((idx, rank) => groups[rank < 10 ? rank % 2 : 2 + rank % 4].push(rocks[idx]));
  const mat = new THREE.MeshStandardMaterial({ roughness: .95, metalness: .02, color: 0xffffff, vertexColors: true });
  const meshes = [];
  let tris = 0;
  groups.forEach((list, gi) => {
    if (!list.length) return;
    const mesh = new THREE.InstancedMesh(shapes[gi], mat, list.length);
    list.forEach((k, i) => mesh.setColorAt(i, k.tint));
    mesh.instanceColor.needsUpdate = true;
    mesh.userData.rocks = list;
    meshes.push(mesh);
    tris += shapes[gi].index ? shapes[gi].index.count / 3 * list.length : shapes[gi].attributes.position.count / 3 * list.length;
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
