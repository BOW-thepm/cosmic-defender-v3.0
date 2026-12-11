// Model kit: builds a craft from simple parts and merges them into a handful of
// meshes, one per material (painted hull, canopy glass, emissive lights), so a
// detailed ship still costs only three or four draw calls.
//
// Coordinates: nose towards -z, engines towards +z, up is +y. Plates are drawn
// as top-view outlines ([x, z] points) and extruded to a thickness.
import * as THREE from 'three';
import { BufferGeometryUtils } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { hangarEnvironment, glowTexture } from '../theme.js';

const _c = new THREE.Color();

/** Mirror a geometry across x = 0 and restore its triangle winding (so faces still face outwards). */
function mirrorX(geo, s) {
  let g = geo.index ? geo.toNonIndexed() : geo;
  if (g !== geo) geo.dispose();
  if (s) g.scale(...s);
  g.scale(-1, 1, 1);
  for (const a of Object.values(g.attributes)) {
    const n = a.itemSize, arr = a.array;
    for (let t = 0; t < a.count; t += 3) for (let k = 0; k < n; k++) {
      const i1 = (t + 1) * n + k, i2 = (t + 2) * n + k, v = arr[i1]; arr[i1] = arr[i2]; arr[i2] = v;
    }
  }
  return g;
}

function prep(geo, col) {
  let g = geo.index ? geo.toNonIndexed() : geo;
  if (g !== geo) geo.dispose();
  g.deleteAttribute('uv'); g.deleteAttribute('uv2');
  if (!g.attributes.normal) g.computeVertexNormals();
  const n = g.attributes.position.count, arr = new Float32Array(n * 3);
  _c.set(col);
  for (let i = 0; i < n; i++) { arr[i * 3] = _c.r; arr[i * 3 + 1] = _c.g; arr[i * 3 + 2] = _c.b; }
  g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return g;
}

/** Top-view outline [[x, z], ...] extruded `t` thick, centred on y = 0. */
export function plateGeo(pts, t, bevel = 0) {
  const s = new THREE.Shape();
  pts.forEach(([x, z], i) => (i ? s.lineTo(x, z) : s.moveTo(x, z)));
  s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth: t, bevelEnabled: bevel > 0, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 1, curveSegments: 4 });
  g.rotateX(Math.PI / 2);         // outline in XZ, thickness along -y
  g.translate(0, t / 2, 0);
  return g;
}

/** Mirror an outline given for the right side (x >= 0) into a full symmetric outline. */
export const mirror = right => [...right, ...right.slice().reverse().map(([x, z]) => [-x, z]).filter(([x]) => x !== 0)];

/** Tapered body along z: radius rf at the front (-len/2), rb at the back. */
export function bodyGeo(rf, rb, len, seg = 6) {
  const g = new THREE.CylinderGeometry(rf, rb, len, seg);
  g.rotateX(-Math.PI / 2);
  return g;
}

export const boxGeo = (w, h, d) => new THREE.BoxGeometry(w, h, d);

// Phase 2.3a additions (used by the player ships only; the parts above are unchanged).

/** Gun barrel along z: a slim cylinder `len` long, its muzzle at -len/2, slightly wider at the breech. */
export const barrelGeo = (r, len, seg = 6) => bodyGeo(r * .8, r, len, seg);

/** Side-view outline [[z, y], ...] extruded `w` wide across x, centred on x = 0 (fins, spines, keels, drooped noses). */
export function wedgeGeo(pts, w) {
  const s = new THREE.Shape();
  pts.forEach(([z, y], i) => (i ? s.lineTo(z, y) : s.moveTo(z, y)));
  s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth: w, bevelEnabled: false, curveSegments: 4 });
  g.rotateY(-Math.PI / 2);        // outline in ZY, width along x
  g.translate(w / 2, 0, 0);
  return g;
}

const MAT_CACHE = new Map();
function materials(key, tint) {
  let m = MAT_CACHE.get(key);
  if (m) return m;
  const env = hangarEnvironment();
  m = {
    hull: () => new THREE.MeshStandardMaterial({ vertexColors: true, metalness: .62, roughness: .44, flatShading: true, envMap: env, envMapIntensity: 1.15 }),
    glass: () => new THREE.MeshStandardMaterial({ color: 0x0d1a26, metalness: .9, roughness: .12, envMap: env, envMapIntensity: 1.6, emissive: new THREE.Color(tint).multiplyScalar(.18) }),
    glow: () => new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false }),
  };
  MAT_CACHE.set(key, m);
  return m;
}

export class Kit {
  /** tint: accent colour (canopy reflections); own: give the hull its own material (hit flash). */
  constructor(tint, { emissive = null, flare = 3.2, flareOpacity = .6 } = {}) {
    this.tint = tint; this.emissive = emissive; this.flareK = flare; this.flareOpacity = flareOpacity;
    this.parts = { hull: [], glass: [], glow: [] };
    this.engines = [];
  }

  _add(bucket, geo, col, p = [0, 0, 0], r = [0, 0, 0], s = null) {
    if (s) geo.scale(...s);
    if (r[0] || r[1] || r[2]) geo.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(r[0], r[1], r[2])));
    geo.translate(p[0], p[1], p[2]);
    this.parts[bucket].push(prep(geo, col));
    return this;
  }
  hull(geo, col, p, r, s) { return this._add('hull', geo, col, p, r, s); }
  glass(geo, p, r, s) { return this._add('glass', geo, '#ffffff', p, r, s); }
  glow(geo, col, p, r, s) { return this._add('glow', geo, col, p, r, s); }
  /** Same part on both sides: the left copy is a true mirror image of the right one. */
  pair(bucket, make, col, [x, y, z], [rx, ry, rz] = [0, 0, 0], s) {
    this._add(bucket, make(), col, [x, y, z], [rx, ry, rz], s);
    this._add(bucket, mirrorX(make(), s), col, [-x, y, z], [rx, -ry, -rz]);
    return this;
  }

  /** Engine: dark nozzle, plasma disc; remembers its position for flares and exhaust. */
  engine(x, y, z, r, trim, plasma) {
    this.hull(bodyGeo(r * 1.05, r * 1.25, r * 1.4, 10), trim, [x, y, z]);
    this.glow(new THREE.CircleGeometry(r * .92, 12), plasma, [x, y, z + r * .72]);
    this.engines.push({ x, y, z: z + r * .75, r, col: plasma });
    return this;
  }

  build(key) {
    const mats = materials(key, this.tint), g = new THREE.Group();
    const merged = b => BufferGeometryUtils.mergeBufferGeometries(this.parts[b]);
    // children[0] is always the painted hull (enemies flash its emissive on a hit).
    const hullMat = this.emissive ? new THREE.MeshStandardMaterial({ vertexColors: true, metalness: .55, roughness: .5, flatShading: true,
      envMap: hangarEnvironment(), envMapIntensity: 1, emissive: new THREE.Color(this.emissive), emissiveIntensity: .2 }) : mats.hull();
    g.add(new THREE.Mesh(merged('hull'), hullMat));
    if (this.parts.glass.length) g.add(new THREE.Mesh(merged('glass'), mats.glass()));
    if (this.parts.glow.length) g.add(new THREE.Mesh(merged('glow'), mats.glow()));
    for (const b of Object.values(this.parts)) b.forEach(p => p.dispose());
    if (this.engines.length) {
      // Engine flares: one additive point per nozzle, drawn as a single object.
      const pos = new Float32Array(this.engines.length * 3), col = new Float32Array(this.engines.length * 3);
      this.engines.forEach((e, i) => { pos.set([e.x, e.y, e.z + .05], i * 3); _c.set(e.col); col.set([_c.r, _c.g, _c.b], i * 3); });
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(pos, 3)); geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
      const size = Math.max(...this.engines.map(e => e.r)) * this.flareK;
      const flare = new THREE.Points(geo, new THREE.PointsMaterial({ size, map: glowTexture(), vertexColors: true, transparent: true, opacity: this.flareOpacity,
        blending: THREE.AdditiveBlending, depthWrite: false, sizeAttenuation: true }));
      flare.userData.baseSize = size;
      g.add(flare);
      g.userData.flare = flare;
    }
    g.userData.engines = this.engines.map(e => new THREE.Vector3(e.x, e.y, e.z));
    return g;
  }
}
