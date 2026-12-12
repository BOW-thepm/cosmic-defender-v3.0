// Sortie sky (Phase 2.3c-1; world-driven since 2.3c-3, presentation only).
//
// Everything at "infinity" that is not a body: the galactic band and its dust lanes, the nebula,
// distant galaxies, the sun's disc and glow, and the stars. It is painted ONCE at start-up into a
// cube map and shown as the scene background: drawn around the camera, so it never shows parallax;
// never rotated, so it never drifts; one noise field over every direction, so it has no seam.
//
// Stars (2.3c-3): drawn from astronomical distributions (world/stars.js). The faint ones are baked
// into the cube; the brightest few hundred stay live points so they remain pin-sharp at any cube
// size. The live points are drawn before the celestial bodies, so a planet hides the stars behind it.
//
// The bodies themselves (planet, rings, moons) are no longer Classic's: they are the world's own
// (world/celestial.js). Classic's bodies are hidden on Sortie pages and untouched on Classic pages.
import * as THREE from 'three';
import { classicDistantBodies } from '../render/scene.js';
import { dirOf, SUN } from './lighting.js';
import { generateStars, flux } from './world/stars.js';

// Cube face size per quality tier: 384² × 6 × 4 bytes ≈ 3.4 MB on low.
const SKY_SIZE = { low: 384, medium: 512, high: 768 };

const SKY_FRAG = `uniform vec3 uBandN, uNeb, uCore, uSun; uniform vec4 uGal[14]; varying vec3 vD;
  float hash(vec3 p){ p = fract(p * .3183099 + .1); p *= 17.; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
  float noise(vec3 x){ vec3 i = floor(x), f = fract(x); f = f * f * (3. - 2. * f);
    return mix(mix(mix(hash(i), hash(i + vec3(1,0,0)), f.x), mix(hash(i + vec3(0,1,0)), hash(i + vec3(1,1,0)), f.x), f.y),
               mix(mix(hash(i + vec3(0,0,1)), hash(i + vec3(1,0,1)), f.x), mix(hash(i + vec3(0,1,1)), hash(i + vec3(1,1,1)), f.x), f.y), f.z); }
  float fbm(vec3 p){ float a = .5, s = 0.; for (int i = 0; i < 6; i++){ s += a * noise(p); p = p * 2.03 + vec3(1.7, 9.2, 3.1); a *= .5; } return s; }
  void main(){
    vec3 d = normalize(vD);
    vec3 c = vec3(.006, .010, .018) + vec3(.004, .012, .018) * smoothstep(.3, .8, fbm(d * 1.6 + 4.));
    // Galactic band: unresolved starlight in a great circle, broken by dark dust lanes, warmer towards the core.
    float b = dot(d, uBandN), band = exp(-b * b / .03), n = fbm(d * 4.);
    float lanes = smoothstep(.48, .72, fbm(d * 7. + 3.)) * exp(-b * b / .008);
    float core = pow(max(dot(d, uCore), 0.), 5.);
    float grain = .7 + .6 * noise(d * 160.);                          // star clouds: the band is grainy, not smooth
    c += vec3(.48, .55, .66) * band * (.06 + .14 * n) * grain * (1. - .8 * lanes);
    c += vec3(.80, .66, .52) * band * core * (.14 + .10 * n) * (1. - .85 * lanes);
    // One emission nebula, teal shading to rose, kept faint.
    float neb = pow(max(dot(d, uNeb), 0.), 9.) * smoothstep(.38, .78, fbm(d * 5. + 7.));
    c += mix(vec3(.08, .30, .33), vec3(.34, .12, .17), smoothstep(.3, .7, fbm(d * 3. + 1.))) * neb * .32;
    // Distant galaxies: small tilted ellipses with a bright core.
    for (int i = 0; i < 14; i++){
      vec3 g = uGal[i].xyz; float sz = uGal[i].w;
      float k = dot(d, g); if (k < .999) continue;
      vec3 ax = normalize(cross(g, vec3(hash(g * 9.), hash(g * 5.), hash(g * 3.)) - .5));
      vec3 ay = cross(g, ax);
      vec2 e = vec2(dot(d - g, ax) / sz, dot(d - g, ay) / (sz * (.25 + .6 * hash(g))));
      float r = length(e);
      c += mix(vec3(.62, .66, .78), vec3(.9, .8, .62), exp(-r * 3.)) * (exp(-r * r * 2.) * .05 + exp(-r * r * 40.) * .07);
    }
    // The sun: a white-hot disc, a tight warm corona and a faint wide glow. No bloom pass.
    float s = max(dot(d, uSun), 0.);
    float disc = smoothstep(.99994, .99997, s);
    c += vec3(1., .86, .68) * (pow(s, 900.) * .55 + pow(s, 90.) * .16 + pow(s, 10.) * .022);
    c = mix(c, vec3(1., .97, .9), disc);
    gl_FragColor = vec4(c, 1.);
  }`;

const STAR_VERT = `attribute vec3 color; attribute float aMag; uniform float uPx; varying vec3 vC; varying float vI;
  void main(){
    float f = pow(10., -.4 * aMag);
    vI = clamp(f * 2.2, .035, 1.);
    vC = color;
    gl_PointSize = uPx * clamp(1. + log(1. + f * 6.) * 1.1, 1., 3.4);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
  }`;
const STAR_FRAG = `varying vec3 vC; varying float vI;
  void main(){ vec2 p = gl_PointCoord - .5; float a = exp(-dot(p, p) * 9.); gl_FragColor = vec4(vC * vI * a, 1.); }`;

let skyRT = null, info = null, liveStars = null;

function starPoints(st, from, to, radius, px) {
  const n = to - from, pos = new Float32Array(n * 3), col = new Float32Array(n * 3), mag = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const k = from + i;
    pos.set([st.dir[k * 3] * radius, st.dir[k * 3 + 1] * radius, st.dir[k * 3 + 2] * radius], i * 3);
    col.set(st.col.subarray(k * 3, k * 3 + 3), i * 3); mag[i] = st.mag[k];
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geo.setAttribute('aMag', new THREE.BufferAttribute(mag, 1));
  const mat = new THREE.ShaderMaterial({
    uniforms: { uPx: { value: px } }, vertexShader: STAR_VERT, fragmentShader: STAR_FRAG,
    blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false, transparent: false, fog: false,
  });
  const pts = new THREE.Points(geo, mat);
  pts.frustumCulled = false;
  return pts;
}

function galaxies(count, seed) {
  let s = seed; const r = () => (s = (s * 16807) % 2147483647) / 2147483647;
  const out = [];
  for (let i = 0; i < 14; i++) {
    if (i >= count) { out.push(new THREE.Vector4(0, -1, 0, 1e-4)); continue; }
    const u = r() * 2 - 1, a = r() * Math.PI * 2, q = Math.sqrt(1 - u * u);
    out.push(new THREE.Vector4(Math.cos(a) * q, u, Math.sin(a) * q, .0016 + r() * .0035));
  }
  return out;
}

function bakeSky(renderer, size, world, stars, nLive) {
  const sky = world.sky, scene = new THREE.Scene();
  const geo = new THREE.SphereGeometry(10, 64, 32);
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, depthTest: false,
    uniforms: {
      uBandN: { value: new THREE.Vector3(...sky.bandPole).normalize() }, uNeb: { value: dirOf(...sky.nebula) },
      uCore: { value: dirOf(...sky.core) }, uSun: { value: SUN }, uGal: { value: galaxies(sky.galaxies, sky.stars.seed + 77) },
    },
    vertexShader: 'varying vec3 vD; void main(){ vD = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
    fragmentShader: SKY_FRAG,
  });
  scene.add(new THREE.Mesh(geo, mat));
  // The faint stars, painted over the sky into the cube (the brightest stay live).
  const baked = starPoints(stars, nLive, stars.n, 9, 1);
  baked.renderOrder = 1;
  scene.add(baked);
  const rt = new THREE.WebGLCubeRenderTarget(size, { generateMipmaps: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
  new THREE.CubeCamera(1, 100, rt).update(renderer, scene);
  geo.dispose(); mat.dispose(); baked.geometry.dispose(); baked.material.dispose();
  return rt;
}

/** Build once (Sortie pages only): bake the sky, add the live bright stars, hide Classic's distant bodies. */
export function buildSortieBackdrop(renderer, scene, q, world) {
  if (info) return info;
  const t0 = performance.now();
  const size = SKY_SIZE[q.name] || SKY_SIZE.low;
  const tier = q.name in world.sky.stars.count ? q.name : 'low';
  const n = world.sky.stars.count[tier], nLive = world.sky.stars.live[tier];
  const stars = generateStars(n, { magLimit: world.sky.stars.magLimit, seed: world.sky.stars.seed, bandPole: world.sky.bandPole });
  skyRT = bakeSky(renderer, size, world, stars, nLive);
  scene.background = skyRT.texture;
  const tSky = performance.now();
  // Live bright stars: they follow the camera (infinitely far) and are drawn before the bodies.
  liveStars = starPoints(stars, 0, nLive, 600, Math.min(2, renderer.getPixelRatio()));
  liveStars.renderOrder = -40;
  scene.add(liveStars);
  const classic = classicDistantBodies();
  if (classic) for (const m of [classic.giant, classic.ring, classic.moon]) m.visible = false;
  let bright = 0; for (let i = 0; i < n; i++) if (stars.mag[i] < 1) bright++;
  info = {
    skySize: size, skyBytes: 6 * size * size * 4, bakeMs: +(tSky - t0).toFixed(1), totalMs: +(performance.now() - t0).toFixed(1),
    stars: { total: n, live: nLive, brighterThanMag1: bright, faintest: +stars.mag[n - 1].toFixed(2), brightest: +stars.mag[0].toFixed(2), flux0: flux(0) },
    classicBodiesHidden: !!classic,
  };
  return info;
}

/** Per frame, after the camera is placed: the live stars travel with the camera. */
export function updateSortieBackdrop(camera) {
  if (liveStars) liveStars.position.copy(camera.position);
}

/** QA: what the sky costs (bake time, texture memory) and its star statistics. */
export function backdropInfo() { return info && JSON.parse(JSON.stringify(info)); }
