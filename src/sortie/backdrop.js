// Sortie backdrop (Phase 2.3c-1, presentation only).
//
// Everything that is "infinitely far away" in a Sortie: the sky and the distant bodies.
// Classic's backdrop was placed for a camera that never turns (a nebula dome with a texture seam
// due west, slowly rotating; planets about 280 u from the arena, so they changed size and bearing
// as the ship moved). A Sortie pilot turns and travels freely, so here:
//   • the sky is painted ONCE at start-up into a cube map (one 3D noise field over every direction:
//     no texture edge, so no seam) and shown as the scene background. A background is drawn around
//     the camera, so it never shows parallax; it is never rotated, so it never drifts;
//   • the distant bodies (for now Classic's gas giant, ring and moon, unchanged) are moved every frame
//     to the camera position plus a fixed offset: from anywhere in the arena they keep the same
//     bearing, elevation and size, and the same place against the sky.
// Nothing here touches the simulation, and Classic never loads this module.
import * as THREE from 'three';
import { classicDistantBodies } from '../render/scene.js';
import { dirOf, SUN } from './lighting.js';

// Directions on the sky (heading 0 = −z, clockwise; elevation up). Fixed: the same sky every mission.
const BAND_N = new THREE.Vector3(.35, .88, -.32).normalize();   // pole of the tilted galactic plane
const CORE = dirOf(120, -6);                                      // warm galactic core (in the band)
const NEB = dirOf(150, 8);                                        // the one restrained nebula

// Cube face size per quality tier: 384² × 6 × 4 bytes ≈ 3.4 MB on low.
const SKY_SIZE = { low: 384, medium: 512, high: 768 };

const SKY_FRAG = `uniform vec3 uBandN, uNeb, uCore, uSun; varying vec3 vD;
  float hash(vec3 p){ p = fract(p * .3183099 + .1); p *= 17.; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
  float noise(vec3 x){ vec3 i = floor(x), f = fract(x); f = f * f * (3. - 2. * f);
    return mix(mix(mix(hash(i), hash(i + vec3(1,0,0)), f.x), mix(hash(i + vec3(0,1,0)), hash(i + vec3(1,1,0)), f.x), f.y),
               mix(mix(hash(i + vec3(0,0,1)), hash(i + vec3(1,0,1)), f.x), mix(hash(i + vec3(0,1,1)), hash(i + vec3(1,1,1)), f.x), f.y), f.z); }
  float fbm(vec3 p){ float a = .5, s = 0.; for (int i = 0; i < 6; i++){ s += a * noise(p); p = p * 2.03 + vec3(1.7, 9.2, 3.1); a *= .5; } return s; }
  void main(){
    vec3 d = normalize(vD);
    // Deep space: near black with a faint cool ambience, so lit objects carry the image.
    vec3 c = vec3(.007, .012, .022) + vec3(.004, .015, .020) * smoothstep(.3, .8, fbm(d * 1.6 + 4.));
    // Galactic band: a great circle all the way round, broken by dark dust lanes, warmer towards the core.
    float b = dot(d, uBandN), band = exp(-b * b / .03), n = fbm(d * 4.);
    float lanes = smoothstep(.48, .72, fbm(d * 7. + 3.)) * exp(-b * b / .008);
    float core = pow(max(dot(d, uCore), 0.), 5.);
    c += vec3(.50, .58, .70) * band * (.07 + .15 * n) * (1. - .8 * lanes);
    c += vec3(.80, .66, .52) * band * core * (.14 + .10 * n) * (1. - .85 * lanes);
    // One nebula, teal shading to rose, kept faint.
    float neb = pow(max(dot(d, uNeb), 0.), 9.) * smoothstep(.38, .78, fbm(d * 5. + 7.));
    c += mix(vec3(.08, .30, .33), vec3(.34, .12, .17), smoothstep(.3, .7, fbm(d * 3. + 1.))) * neb * .32;
    // Unresolved faint stars, baked (the bright stars stay crisp points in environment.js).
    c += vec3(.7, .78, .9) * pow(noise(d * 380.), 22.) * .5;
    // The sun (2.3c-2): a small white-hot disc, a tight warm corona and a faint wide glow. No bloom pass.
    float s = max(dot(d, uSun), 0.);
    float disc = smoothstep(.99994, .99997, s);                       // about 0.45° across
    c += vec3(1., .86, .68) * (pow(s, 900.) * .55 + pow(s, 90.) * .16 + pow(s, 10.) * .022);
    c = mix(c, vec3(1., .97, .9), disc);
    gl_FragColor = vec4(c, 1.);
  }`;

let skyRT = null, bodies = null, info = null;
const offsets = [];                      // [mesh, offset from the camera]
const camPos = new THREE.Vector3();      // the bodies' shaders read this as their viewpoint

function bakeSky(renderer, size) {
  const scene = new THREE.Scene();
  const geo = new THREE.SphereGeometry(10, 64, 32);
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, depthTest: false,
    uniforms: { uBandN: { value: BAND_N }, uNeb: { value: NEB }, uCore: { value: CORE }, uSun: { value: SUN } },
    vertexShader: 'varying vec3 vD; void main(){ vD = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
    fragmentShader: SKY_FRAG,
  });
  scene.add(new THREE.Mesh(geo, mat));
  const rt = new THREE.WebGLCubeRenderTarget(size, { generateMipmaps: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
  new THREE.CubeCamera(1, 100, rt).update(renderer, scene);
  geo.dispose(); mat.dispose();          // the painting is kept; the painter is not
  return rt;
}

/** Build once (Sortie pages only): bake the sky, adopt the distant bodies into the camera-following layer. */
export function buildSortieBackdrop(renderer, scene, q) {
  if (info) return info;
  const t0 = performance.now();
  const size = SKY_SIZE[q.name] || SKY_SIZE.low;
  skyRT = bakeSky(renderer, size);
  scene.background = skyRT.texture;
  const tSky = performance.now();

  bodies = classicDistantBodies();
  if (bodies) {
    for (const m of [bodies.giant, bodies.ring, bodies.moon]) {
      offsets.push([m, m.position.clone().sub(bodies.origin)]);   // as seen from Classic's camera: same bearing, size and sky position
      const u = m.material.uniforms;
      if (u && u.uCam) u.uCam.value = camPos;                       // horizon fade relative to this camera (own uniform; Classic's CAM0 is untouched)
      if (u && u.uSun) u.uSun.value = SUN;                          // 2.3c-2: day side and phase from the Sortie sun (Classic's SUN is untouched)
    }
  }
  info = { skySize: size, skyBytes: 6 * size * size * 4, bakeMs: +(tSky - t0).toFixed(1), totalMs: +(performance.now() - t0).toFixed(1), bodies: offsets.length };
  return info;
}

/** Per frame, after the camera is placed: carry the distant bodies with the camera. */
export function updateSortieBackdrop(camera) {
  if (!info) return;
  camPos.copy(camera.position);
  for (const [m, off] of offsets) m.position.copy(camPos).add(off);
}

/** QA: what the backdrop costs (bake time, texture memory) and where the bodies sit. */
export function backdropInfo() { return info && { ...info }; }
