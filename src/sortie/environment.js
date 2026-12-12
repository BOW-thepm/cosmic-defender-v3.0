// Sortie environment (Phase 2.2b, presentation only).
//
// Classic's world streams past a camera that never turns. A Sortie pilot turns
// freely, so the world here is fixed and the motion comes from the ship:
//   • a polar tactical grid below the combat plane, fixed in the world, with the
//     arena boundary drawn on it;
//   • boundary beacons on the combat plane at the hard edge;
//   • space dust that wraps around the camera (parallax sells speed and turning);
//   • a full star sphere that travels with the camera (stars in every direction);
//   • a ring of rocks far outside the arena as turning landmarks (fixed in the world since 2.3c-1:
//     a landmark that orbits the arena is no landmark);
//   • the backdrop (backdrop.js, 2.3c-1): a baked full-circle sky and the distant bodies, carried with
//     the camera so they show no parallax and no drift. Classic's own backdrop is hidden;
//   • the lighting (lighting.js, 2.3c-2): one sun drives the key light, the bodies, the sky and reflections.
// Counts scale with the quality tier. Everything is built once.
import * as THREE from 'three';
import { G } from '../core/state.js';
import { ARENA, PLANE_Y } from '../data/sortie.js';
import { quality } from '../render/quality.js';
import { glowTexture } from '../render/theme.js';
import { setClassicBackdrop } from '../render/scene.js';
import { buildSortieBackdrop, updateSortieBackdrop } from './backdrop.js';
import { applySortieLighting } from './lighting.js';

const uni = { uCam: { value: new THREE.Vector3() }, uT: { value: 0 } };
let stars = null, rocks = null, built = false;

function seeded(seed) { let s = seed; return () => (s = (s * 16807) % 2147483647) / 2147483647; }

function buildGrid() {
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(320, 320, 1, 1), new THREE.ShaderMaterial({
    uniforms: { ...uni, uHard: { value: ARENA.HARD_RADIUS }, uSoft: { value: ARENA.SOFT_RADIUS } },
    vertexShader: `varying vec2 vW; void main(){ vec4 w = modelMatrix * vec4(position, 1.); vW = w.xz; gl_Position = projectionMatrix * viewMatrix * w; }`,
    fragmentShader: `uniform vec3 uCam; uniform float uHard; uniform float uSoft; uniform float uT; varying vec2 vW;
      float line(float v, float w){ float f = abs(fract(v) - .5); float d = fwidth(v); return 1. - smoothstep(w * d, (w + 1.2) * d, .5 - f); }
      void main(){
        float r = length(vW);
        float a = atan(vW.y, vW.x) / 6.2831853;
        float rings = line(r / 10., .7);
        float spokes = line(a * 24., .7) * smoothstep(4., 14., r);
        float fine = max(line(vW.x / 5., .5), line(vW.y / 5., .5));
        float cam = length(vW - uCam.xz);
        float fade = smoothstep(130., 20., cam) * smoothstep(150., 60., r);
        vec3 c = vec3(.12,.42,.46);
        float alpha = (fine * .035 + max(rings, spokes) * .085) * fade;
        // Arena edge: a warm band at the hard edge, a faint one at the soft edge.
        float edge = 1. - smoothstep(0., .9, abs(r - uHard));
        float soft = (1. - smoothstep(0., .5, abs(r - uSoft))) * .35;
        float pulse = .75 + .25 * sin(uT * 2.2 - a * 40.);
        c = mix(c, vec3(1.,.48,.26), clamp(edge + soft, 0., 1.));
        alpha = max(alpha, (edge * .55 * pulse + soft * .4) * smoothstep(140., 30., cam));
        gl_FragColor = vec4(c, alpha);
      }`,
    transparent: true, depthWrite: false, extensions: { derivatives: true },
  }));
  mesh.rotation.x = -Math.PI / 2; mesh.position.y = PLANE_Y - 4;
  mesh.renderOrder = -1;
  return mesh;
}

function buildBeacons() {
  const n = 64, p = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { const a = i / n * Math.PI * 2; p.set([Math.cos(a) * (ARENA.HARD_RADIUS + 1), PLANE_Y, Math.sin(a) * (ARENA.HARD_RADIUS + 1)], i * 3); }
  const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.BufferAttribute(p, 3));
  const pts = new THREE.Points(geo, new THREE.ShaderMaterial({
    uniforms: { ...uni, uMap: { value: glowTexture() } },
    vertexShader: `uniform float uT; varying float vA;
      void main(){ vec4 mv = modelViewMatrix * vec4(position, 1.); float d = -mv.z;
        vA = smoothstep(120., 25., d) * (.6 + .4 * sin(uT * 3. + position.x));
        gl_PointSize = clamp(240. / d, 2., 14.); gl_Position = projectionMatrix * mv; }`,
    fragmentShader: `uniform sampler2D uMap; varying float vA;
      void main(){ gl_FragColor = vec4(1.,.55,.3, texture2D(uMap, gl_PointCoord).a * vA); }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  }));
  pts.frustumCulled = false;
  return pts;
}

function buildDust(q) {
  const n = Math.round(420 * q.dust), p = new Float32Array(n * 3), r = seeded(91);
  for (let i = 0; i < n; i++) p.set([(r() - .5) * 80, (r() - .5) * 16, (r() - .5) * 80], i * 3);
  const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.BufferAttribute(p, 3));
  const dust = new THREE.Points(geo, new THREE.ShaderMaterial({
    uniforms: { ...uni, uMap: { value: glowTexture() } },
    vertexShader: `uniform vec3 uCam; varying float vA;
      void main(){ vec3 p = position;
        p.xz = mod(p.xz - uCam.xz + 40., 80.) - 40. + uCam.xz;
        p.y = mod(p.y - uCam.y + 8., 16.) - 8. + uCam.y;
        vec4 mv = viewMatrix * vec4(p, 1.); float d = -mv.z;
        vA = smoothstep(40., 14., d) * smoothstep(.6, 3., d);
        gl_PointSize = clamp(36. / d, 1., 3.2); gl_Position = projectionMatrix * mv; }`,
    fragmentShader: `uniform sampler2D uMap; varying float vA;
      void main(){ gl_FragColor = vec4(vec3(.66,.84,.95), texture2D(uMap, gl_PointCoord).a * vA * .55); }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  }));
  dust.frustumCulled = false;
  return dust;
}

function buildStars(q) {
  const n = Math.round(1600 * q.stars), p = new Float32Array(n * 3), c = new Float32Array(n * 3), r = seeded(1234);
  const col = new THREE.Color();
  for (let i = 0; i < n; i++) {
    const u = r() * 2 - 1, a = r() * Math.PI * 2, s = Math.sqrt(1 - u * u);
    p.set([Math.cos(a) * s * 380, u * 380, Math.sin(a) * s * 380], i * 3);
    const k = r(); col.setRGB(.75 + k * .25, .82 + k * .15, 1).multiplyScalar(.45 + r() * .55);
    c.set([col.r, col.g, col.b], i * 3);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(p, 3)); geo.setAttribute('color', new THREE.BufferAttribute(c, 3));
  const pts = new THREE.Points(geo, new THREE.PointsMaterial({ size: 1.6, sizeAttenuation: false, vertexColors: true, fog: false, transparent: true, opacity: .9, depthWrite: false }));
  pts.frustumCulled = false;
  return pts;
}

function buildRocks(q) {
  const n = Math.max(10, Math.round(30 * (q.name === 'low' ? .5 : q.name === 'medium' ? .75 : 1)));
  const mesh = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 0),
    new THREE.MeshStandardMaterial({ color: 0x5a6270, roughness: .95, metalness: .05, flatShading: true }), n);
  const r = seeded(777), m = new THREE.Matrix4(), qn = new THREE.Quaternion(), e = new THREE.Euler(), s = new THREE.Vector3(), t = new THREE.Vector3();
  for (let i = 0; i < n; i++) {
    const a = r() * Math.PI * 2, d = 95 + r() * 70, sc = 1.5 + Math.pow(r(), 2) * 9;
    t.set(Math.cos(a) * d, -8 + r() * 22, Math.sin(a) * d);
    e.set(r() * 6, r() * 6, r() * 6); qn.setFromEuler(e);
    s.set(sc, sc * (.6 + r() * .5), sc * (.7 + r() * .4));
    mesh.setMatrixAt(i, m.compose(t, qn, s));
  }
  mesh.instanceMatrix.needsUpdate = true;
  return mesh;
}

/** Build the Sortie world once (Sortie pages only). */
export function buildSortieEnvironment() {
  if (built || !G.scene) return;
  built = true;
  const q = quality();
  const grid = buildGrid(), beacons = buildBeacons(), dust = buildDust(q);
  stars = buildStars(q); rocks = buildRocks(q);
  G.scene.add(grid, beacons, dust, stars, rocks);
  setClassicBackdrop(false);
  applySortieLighting();
  buildSortieBackdrop(G.renderer, G.scene, q);
  // A Sortie looks further than Classic's corridor: thinner fog so rocks and the arena edge read.
  if (G.scene.fog) G.scene.fog.density = .0058;
}

/** Per frame: follow the camera (dust wrap, star sphere) and animate. */
export function updateSortieEnvironment(camera, t) {
  if (!built) return;
  uni.uCam.value.copy(camera.position);
  uni.uT.value = t;
  stars.position.copy(camera.position);
  updateSortieBackdrop(camera);
}
