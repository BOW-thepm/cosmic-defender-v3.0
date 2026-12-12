// Main Three.js scene: renderer, camera, lighting and the space environment.
//
// The environment is drawn with very few objects: a nebula sky dome (one
// procedurally painted texture), a distant gas giant with its atmosphere, two
// star layers, drifting space dust that sells forward motion, and a faint
// tactical grid below the arena. Everything is generated at start-up (no image
// files) and scaled by the device's quality tier (render/quality.js).
import * as THREE from 'three';
import { G } from '../core/state.js';
import { fitCamera, measureSafeZones } from './viewport.js';
import { quality, pixelRatio, createGovernor, qualityForced, MIN_DPR } from './quality.js';
import { glowTexture, reducedMotion } from './theme.js';

let frameHook = null;
const uniforms = { uT: { value: 0 }, uMove: { value: 1 } };
let governor = null, lastFrame = 0;
let classicGrid = null, classicDust = null;
const classicBackdrop = [];          // sky dome, wisps, star shells, near stars (hidden by the Sortie)
let classicBodies = null;            // { giant, ring, moon }
let lights = null;                   // { fill, key, rim }

/**
 * Phase 2.2b: the hidden Sortie prototype flies freely in every direction, so it hides
 * Classic's forward-streaming dust and scrolling grid and brings its own fixed-world
 * environment. Classic never calls this.
 */
export function setClassicEnvironment(on) {
  if (classicGrid) classicGrid.visible = on;
  if (classicDust) classicDust.visible = on;
}

/**
 * Phase 2.3c-1: the Sortie draws its own full-circle backdrop, so it hides Classic's sky dome,
 * nebula wisps and star layers (all placed for Classic's fixed camera). Classic never calls this.
 */
export function setClassicBackdrop(on) {
  classicBackdrop.forEach(o => { o.visible = on; });
}

/** Phase 2.3c-1: Classic's gas giant, ring and moon, and the camera rest position they were placed for. */
export function classicDistantBodies() {
  return classicBodies && { ...classicBodies, origin: CAM0.clone() };
}

/** Phase 2.3c-2: the scene's three lights, so the Sortie can light its world from one sun. Classic never calls this. */
export function classicLights() { return lights; }

export function initThree(onFrame) {
  frameHook = onFrame;
  const q = quality();
  const cv = document.getElementById('gc');
  G.renderer = new THREE.WebGLRenderer({ canvas: cv, antialias: q.name !== 'low', powerPreference: 'high-performance' });
  G.renderer.setSize(innerWidth, innerHeight); G.renderer.setPixelRatio(pixelRatio());
  // Dynamic resolution for slow devices; a forced tier (?quality=) keeps it fixed.
  governor = qualityForced() ? null : createGovernor({ max: Math.min(devicePixelRatio || 1, q.maxDpr), min: MIN_DPR });
  G.scene = new THREE.Scene(); G.scene.fog = new THREE.FogExp2(0x060c18, .0088);
  G.scene.background = new THREE.Color(0x03070f);
  G.camera = new THREE.PerspectiveCamera(70, innerWidth / innerHeight, .1, 700);
  G.camera.position.set(0, 5, 14); G.camera.lookAt(0, 0, 0);
  fitCamera(G.camera);
  G.clock = new THREE.Clock();
  // Lighting: cool sky fill, a warm key from a distant star, a teal rim from ahead.
  const fill = new THREE.HemisphereLight(0x5a7aa0, 0x0a0d12, 1.05); G.scene.add(fill);
  const key = new THREE.DirectionalLight(0xffe2c0, 1.7); key.position.set(-8, 12, 9); G.scene.add(key);
  const rim = new THREE.PointLight(0x2fbfae, 2.4, 70); rim.position.set(10, 7, -14); G.scene.add(rim);
  lights = { fill, key, rim };
  buildSky(q); buildWisps(q); buildDistantBodies(); buildStars(q); buildDust(q); buildArena();
  window.addEventListener('resize', () => {
    fitCamera(G.camera);
    G.renderer.setSize(innerWidth, innerHeight);
    requestAnimationFrame(() => measureSafeZones());
  });
  bgLoop();
}

// ── Nebula sky dome ──
function nebulaTexture(W) {
  const H = W / 2, c = document.createElement('canvas'); c.width = W; c.height = H;
  const x = c.getContext('2d');
  const sky = x.createLinearGradient(0, 0, 0, H);
  sky.addColorStop(0, '#020409'); sky.addColorStop(.45, '#050c18'); sky.addColorStop(.6, '#07111f'); sky.addColorStop(1, '#020409');
  x.fillStyle = sky; x.fillRect(0, 0, W, H);
  // Seeded so every run paints the same sky.
  let s = 7; const r = () => (s = (s * 16807) % 2147483647) / 2147483647;
  const blob = (cx, cy, rad, col, a) => {
    for (const ox of [-W, 0, W]) {           // wrap horizontally: no seam
      const g = x.createRadialGradient(cx + ox, cy, 0, cx + ox, cy, rad);
      g.addColorStop(0, `rgba(${col},${a})`); g.addColorStop(1, `rgba(${col},0)`);
      x.fillStyle = g; x.fillRect(cx + ox - rad, cy - rad, rad * 2, rad * 2);
    }
  };
  x.globalCompositeOperation = 'lighter';
  // Main nebula, centred where the camera looks (u ≈ .75), above the horizon.
  const cx = W * .75, cy = H * .42;
  for (let i = 0; i < 70; i++) {
    const a = r() * Math.PI * 2, d = Math.pow(r(), .7) * W * .22;
    const px = cx + Math.cos(a) * d * 1.6, py = cy + Math.sin(a) * d * .45;
    const pick = r();
    const col = pick < .5 ? '40,120,170' : pick < .82 ? '30,150,140' : pick < .95 ? '70,80,160' : '200,130,70';
    blob(px, py, W * (.03 + r() * .08), col, .025 + r() * .04);
  }
  // Faint secondary clouds around the rest of the sky.
  for (let i = 0; i < 26; i++) blob(r() * W, H * (.25 + r() * .5), W * (.05 + r() * .1), r() < .7 ? '30,70,120' : '30,110,110', .015 + r() * .02);
  x.globalCompositeOperation = 'source-over';
  // Dust lanes: dark streaks across the bright core.
  for (let i = 0; i < 22; i++) {
    const px = cx + (r() - .5) * W * .5, py = cy + (r() - .5) * H * .22;
    const g = x.createRadialGradient(px, py, 0, px, py, W * (.02 + r() * .04));
    g.addColorStop(0, 'rgba(2,5,10,.5)'); g.addColorStop(1, 'rgba(2,5,10,0)');
    x.fillStyle = g; x.save(); x.translate(px, py); x.scale(2.6, .5); x.translate(-px, -py); x.fillRect(px - W * .06, py - W * .06, W * .12, W * .12); x.restore();
  }
  const t = new THREE.CanvasTexture(c);
  t.anisotropy = 2;
  return t;
}

function buildSky(q) {
  const dome = new THREE.Mesh(new THREE.SphereGeometry(420, 40, 20),
    new THREE.MeshBasicMaterial({ map: nebulaTexture(q.nebula), side: THREE.BackSide, fog: false, depthWrite: false }));
  dome.renderOrder = -10;
  G.nebulas.push(dome); G.scene.add(dome); classicBackdrop.push(dome);
}

// ── Distant bodies: a ringed gas giant and a small moon on the horizon ──
// Far beyond the arena (inside the star shell, so stars never draw over them),
// a few degrees above the horizon and well off-centre: they frame the sky
// without competing with the combat area or the HUD.
const CAM0 = new THREE.Vector3(0, 5, 14);              // gameplay camera rest position
const SUN = new THREE.Vector3(-.75, .42, .3).normalize(); // light from the upper left, as the key light
function skyPoint(azDeg, elDeg, dist) {                // direction relative to the camera's forward view
  const az = THREE.MathUtils.degToRad(azDeg), el = THREE.MathUtils.degToRad(elDeg);
  return new THREE.Vector3(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el)).multiplyScalar(dist).add(CAM0);
}

function bandTexture() {
  const W = 256, H = 128, c = document.createElement('canvas'); c.width = W; c.height = H;
  const x = c.getContext('2d');
  let s = 11; const r = () => (s = (s * 16807) % 2147483647) / 2147483647;
  for (let y = 0; y < H; y++) {
    const band = Math.sin(y * .21) * .5 + Math.sin(y * .067 + 1) * .5;
    const l = 150 + band * 34 + r() * 10;
    x.fillStyle = `rgb(${Math.round(l * .84)},${Math.round(l * .92)},${Math.round(l)})`;
    x.fillRect(0, y, W, 1);
  }
  x.globalAlpha = .22;
  for (let i = 0; i < 40; i++) { x.fillStyle = r() < .5 ? '#e8f0f4' : '#6a7a88'; x.fillRect(r() * W, r() * H, 20 + r() * 80, 1 + r() * 2); }
  return new THREE.CanvasTexture(c);
}

function craterTexture() {
  const W = 128, H = 64, c = document.createElement('canvas'); c.width = W; c.height = H;
  const x = c.getContext('2d');
  let s = 23; const r = () => (s = (s * 16807) % 2147483647) / 2147483647;
  x.fillStyle = '#b9c0c6'; x.fillRect(0, 0, W, H);
  for (let i = 0; i < 70; i++) {
    const cx = r() * W, cy = r() * H, rad = 1 + Math.pow(r(), 2) * 7;
    x.fillStyle = `rgba(70,78,88,${.18 + r() * .25})`; x.beginPath(); x.arc(cx, cy, rad, 0, Math.PI * 2); x.fill();
    x.fillStyle = 'rgba(235,240,244,.18)'; x.beginPath(); x.arc(cx - rad * .25, cy - rad * .25, rad * .55, 0, Math.PI * 2); x.fill();
  }
  return new THREE.CanvasTexture(c);
}

// One material for every body: textured, lit by the distant sun with a soft
// terminator, a thin atmosphere rim, and the lower limb fading into horizon haze.
function bodyMaterial(map, tint, atmo, atmoStrength) {
  return new THREE.ShaderMaterial({
    uniforms: { uMap: { value: map }, uTint: { value: new THREE.Color(tint) }, uAtmo: { value: new THREE.Color(atmo) },
      uAtmoK: { value: atmoStrength }, uSun: { value: SUN }, uHaze: { value: new THREE.Color(0x0b1626) }, uCam: { value: CAM0 } },
    vertexShader: `uniform vec3 uCam; varying vec2 vUv; varying vec3 vN; varying vec3 vV; varying vec3 vW; varying float vY;
      void main(){ vUv = uv; vec4 w = modelMatrix * vec4(position, 1.); vec3 rel = w.xyz - uCam; vY = rel.y / length(rel.xz);
        vec4 mv = viewMatrix * w; vN = normalize(normalMatrix * normal); vV = normalize(-mv.xyz);
        vW = normalize(mat3(modelMatrix) * normal); gl_Position = projectionMatrix * mv; }`,
    fragmentShader: `uniform sampler2D uMap; uniform vec3 uTint; uniform vec3 uAtmo; uniform float uAtmoK; uniform vec3 uSun;
      uniform vec3 uHaze;
      varying vec2 vUv; varying vec3 vN; varying vec3 vV; varying vec3 vW; varying float vY;
      void main(){
        float d = dot(vW, uSun); float lit = smoothstep(-.12, .55, d);
        vec3 c = texture2D(uMap, vUv).rgb * uTint * (.05 + .95 * lit);
        float rim = pow(1. - max(dot(vN, vV), 0.), 3.) * uAtmoK * (.08 + .92 * smoothstep(-.25, .6, d));
        c += uAtmo * rim;
        c = mix(c, uHaze, (1. - smoothstep(-.004, .03, vY)) * .86);   // lower limb sinks into the horizon haze
        gl_FragColor = vec4(c, 1.); }`,
  });
}

function ringMaterial(inner, outer) {
  // Faint additive ring: brightens where it crosses the planet, barely there against space.
  return new THREE.ShaderMaterial({
    uniforms: { uIn: { value: inner }, uOut: { value: outer }, uCam: { value: CAM0 } },
    vertexShader: `uniform vec3 uCam; varying float vR; varying float vY;
      void main(){ vR = length(position.xy); vec4 w = modelMatrix * vec4(position, 1.); vec3 rel = w.xyz - uCam; vY = rel.y / length(rel.xz);
        gl_Position = projectionMatrix * viewMatrix * w; }`,
    fragmentShader: `uniform float uIn; uniform float uOut; varying float vR; varying float vY;
      void main(){ float t = (vR - uIn) / (uOut - uIn);
        float bands = .55 + .45 * sin(t * 38.) * sin(t * 9. + 1.3);
        float a = smoothstep(0., .1, t) * smoothstep(1., .8, t) * bands * .2 * smoothstep(-.004, .03, vY);
        gl_FragColor = vec4(vec3(.7, .8, .88) * a, 1.); }`,
    transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
  });
}

function buildDistantBodies() {
  // Gas giant: left of the combat lane, resting on the horizon, a thin tilted ring.
  const gDist = 290, gRad = gDist * Math.tan(THREE.MathUtils.degToRad(2.6));
  const giant = new THREE.Mesh(new THREE.SphereGeometry(gRad, 40, 24), bodyMaterial(bandTexture(), 0x8798a8, 0x7cc8e0, .6));
  giant.position.copy(skyPoint(-19, 1.5, gDist)); giant.rotation.z = .32; giant.renderOrder = -9;
  const ring = new THREE.Mesh(new THREE.RingGeometry(gRad * 1.5, gRad * 2.05, 72, 1), ringMaterial(gRad * 1.5, gRad * 2.05));
  ring.position.copy(giant.position); ring.rotation.set(-Math.PI / 2 + .24, .1, .3); ring.renderOrder = -8;
  // Moon: small, airless, a little higher on the right.
  const mDist = 300, mRad = mDist * Math.tan(THREE.MathUtils.degToRad(.85));
  const moon = new THREE.Mesh(new THREE.SphereGeometry(mRad, 24, 16), bodyMaterial(craterTexture(), 0x8f99a3, 0x9fe6ff, .1));
  moon.position.copy(skyPoint(15, 3.2, mDist)); moon.renderOrder = -9;
  G.scene.add(giant, ring, moon);
  classicBodies = { giant, ring, moon };
}

// ── Nebula depth: a few faint wisps between the planets and the sky dome ──
function wispTexture(seed) {
  const W = 256, c = document.createElement('canvas'); c.width = W; c.height = W / 2;
  const x = c.getContext('2d'); let s = seed; const r = () => (s = (s * 16807) % 2147483647) / 2147483647;
  x.globalCompositeOperation = 'lighter';
  for (let i = 0; i < 26; i++) {
    const px = W * (.2 + r() * .6), py = W / 2 * (.35 + r() * .3), rad = W * (.06 + r() * .14);
    const g = x.createRadialGradient(px, py, 0, px, py, rad);
    g.addColorStop(0, `rgba(${r() < .6 ? '60,150,190' : '50,170,160'},${.05 + r() * .06})`); g.addColorStop(1, 'rgba(0,0,0,0)');
    x.fillStyle = g; x.fillRect(0, 0, W, W / 2);
  }
  return new THREE.CanvasTexture(c);
}

function buildWisps(q) {
  // [azimuth, elevation, width (deg), seed]; fewer on lower tiers (each is a soft overdraw).
  const all = [[-36, 4, 36, 3], [28, 5, 30, 5], [-8, 8, 24, 9], [50, 3, 28, 13]];
  const n = q.name === 'high' ? 4 : q.name === 'medium' ? 3 : 2;
  all.slice(0, n).forEach(([az, el, wDeg, seed]) => {
    const d = 360, w = 2 * d * Math.tan(THREE.MathUtils.degToRad(wDeg / 2));
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: wispTexture(seed), transparent: true, opacity: .45,
      blending: THREE.AdditiveBlending, depthWrite: false, fog: false }));
    sp.position.copy(skyPoint(az, el, d)); sp.scale.set(w, w / 2, 1); sp.renderOrder = -9;
    G.nebulas.push(sp); G.scene.add(sp); classicBackdrop.push(sp);
  });
}

// ── Stars: a far shell (crisp points) and a near layer inside the fog ──
function starLayer(n, place, size, fog) {
  const p = new Float32Array(n * 3), c = new Float32Array(n * 3), col = new THREE.Color();
  for (let i = 0; i < n; i++) {
    place(p, i);
    const k = Math.random();
    col.setHSL(k < .7 ? .58 + Math.random() * .04 : k < .92 ? .6 : .08, k < .92 ? .35 : .6, .55 + Math.random() * .4);
    c.set([col.r, col.g, col.b], i * 3);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(p, 3)); geo.setAttribute('color', new THREE.BufferAttribute(c, 3));
  return new THREE.Points(geo, new THREE.PointsMaterial({ size, map: glowTexture(), vertexColors: true, transparent: true, opacity: .95,
    depthWrite: false, blending: THREE.AdditiveBlending, fog, sizeAttenuation: true }));
}

function buildStars(q) {
  const far = starLayer(Math.round(2200 * q.stars), (p, i) => {
    const u = Math.random() * 2 - 1, a = Math.random() * Math.PI * 2, R = 330 + Math.random() * 60, s = Math.sqrt(1 - u * u);
    p.set([R * s * Math.cos(a), R * u, R * s * Math.sin(a)], i * 3);
  }, 1.6, false);
  far.renderOrder = -8;
  G.scene.add(far); classicBackdrop.push(far);
  // A sparse layer of brighter stars on the same shell gives the field depth.
  const bright = starLayer(Math.round(110 * q.stars), (p, i) => {
    const u = Math.random() * 1.3 - .3, a = Math.random() * Math.PI * 2, R = 335 + Math.random() * 40, s = Math.sqrt(1 - u * u);
    p.set([R * s * Math.cos(a), R * u, R * s * Math.sin(a)], i * 3);
  }, 3.4, false);
  bright.renderOrder = -8;
  G.scene.add(bright); classicBackdrop.push(bright);
  G.bgStars = starLayer(Math.round(700 * q.stars), (p, i) => p.set([THREE.MathUtils.randFloatSpread(300), THREE.MathUtils.randFloatSpread(180), THREE.MathUtils.randFloat(-140, -20)], i * 3), .16, true);
  G.scene.add(G.bgStars); classicBackdrop.push(G.bgStars);
}

// ── Space dust: faint motes streaming past the camera ──
function buildDust(q) {
  const n = Math.round(260 * q.dust), p = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) p.set([THREE.MathUtils.randFloatSpread(60), THREE.MathUtils.randFloat(-6, 14), Math.random() * 74], i * 3);
  const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.BufferAttribute(p, 3));
  const dust = new THREE.Points(geo, new THREE.ShaderMaterial({
    uniforms: { ...uniforms, uMap: { value: glowTexture() } },
    vertexShader: `uniform float uT; uniform float uMove; varying float vA;
      void main(){ vec3 p = position; p.z = mod(p.z + uT * 16. * uMove, 74.) - 60.;
        vec4 mv = modelViewMatrix * vec4(p, 1.); float d = -mv.z;
        vA = smoothstep(70., 30., d) * smoothstep(1.5, 6., d);
        gl_PointSize = clamp(40. / d, 1., 3.); gl_Position = projectionMatrix * mv; }`,
    fragmentShader: `uniform sampler2D uMap; varying float vA;
      void main(){ gl_FragColor = vec4(vec3(.62,.8,.92), texture2D(uMap, gl_PointCoord).a * vA * .4); }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  }));
  dust.frustumCulled = false;
  G.scene.add(dust); classicDust = dust;
}

// ── Tactical grid: thin lines that fade with distance and scroll with the flight ──
function buildArena() {
  const grid = new THREE.Mesh(new THREE.PlaneGeometry(240, 240, 1, 1), new THREE.ShaderMaterial({
    uniforms,
    vertexShader: `varying vec3 vP; void main(){ vP = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }`,
    fragmentShader: `uniform float uT; uniform float uMove; varying vec3 vP;
      float line(float v, float w){ float f = abs(fract(v) - .5); float d = fwidth(v); return 1. - smoothstep(w * d, (w + 1.2) * d, .5 - f); }
      void main(){
        vec2 g = vec2(vP.x, vP.y - uT * 6. * uMove) / 4.;
        float l = max(line(g.x, .6), line(g.y, .6));
        vec2 G2 = vec2(vP.x, vP.y - uT * 6. * uMove) / 20.;
        float L = max(line(G2.x, 1.), line(G2.y, 1.));
        float dist = length(vP.xy * vec2(1., 1.25));
        float fade = smoothstep(95., 10., dist) * smoothstep(-60., 40., vP.y);
        vec3 c = mix(vec3(.12,.42,.46), vec3(.25,.7,.72), L);
        gl_FragColor = vec4(c, (l * .06 + L * .1) * fade);
      }`,
    transparent: true, depthWrite: false, extensions: { derivatives: true },
  }));
  grid.rotation.x = -Math.PI / 2; grid.position.y = -5.5; G.scene.add(grid); classicGrid = grid;
}

function bgLoop(now = 0) {
  requestAnimationFrame(bgLoop);
  const t = G.clock.getElapsedTime(), still = reducedMotion();
  uniforms.uT.value = t; uniforms.uMove.value = still ? 0 : 1;
  if (!still) {
    if (G.bgStars) G.bgStars.rotation.z = t * .002;
    G.nebulas.forEach(n => { n.rotation.y = t * .002; });
  }
  if (lastFrame && governor && !document.hidden) {
    const next = governor.frame(now - lastFrame);
    if (next) { G.renderer.setPixelRatio(next); G.renderer.setSize(innerWidth, innerHeight); }
  }
  lastFrame = now;
  if (!(frameHook && frameHook())) G.renderer.render(G.scene, G.camera);
}
