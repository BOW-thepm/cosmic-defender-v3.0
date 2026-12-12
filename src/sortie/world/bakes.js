// Surface bakes (Phase 2.3c-3, presentation only).
//
// Each body's surface is painted ONCE at start-up into an equirectangular texture on the GPU:
// the expensive fractal detail is paid for once, and each frame only samples the result
// (two or three texture reads per pixel). The painting is a function of a 3D direction on the
// body, so the texture has no seam and no stretching at the poles beyond what the projection
// itself implies. When licensed survey imagery is cleared (docs/ASSET_CREDITS.md), a world pack
// can replace any of these bakes with the same layout: the body shaders do not change.
import * as THREE from 'three';
import { NOISE } from './glsl.js';

const VERT = 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }';

function paint(renderer, w, h, body, uniforms = {}) {
  const rt = new THREE.WebGLRenderTarget(w, h, {
    wrapS: THREE.RepeatWrapping, wrapT: THREE.ClampToEdgeWrapping,
    minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: true,
    depthBuffer: false, stencilBuffer: false,
  });
  const mat = new THREE.ShaderMaterial({
    uniforms, vertexShader: VERT, depthTest: false, depthWrite: false,
    fragmentShader: `precision highp float; varying vec2 vUv; ${NOISE}
      ${body}
      void main(){
        float lon = (vUv.x - .5) * 6.2831853, lat = (vUv.y - .5) * 3.1415927;
        vec3 d = vec3(cos(lat) * cos(lon), sin(lat), cos(lat) * sin(lon));
        gl_FragColor = surface(d, lat, lon);
      }`,
  });
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat);
  const scene = new THREE.Scene(); scene.add(quad);
  const cam = new THREE.Camera();
  const prev = renderer.getRenderTarget(), ac = renderer.autoClear;
  renderer.setRenderTarget(rt); renderer.autoClear = true;
  renderer.render(scene, cam);
  renderer.setRenderTarget(prev); renderer.autoClear = ac;
  quad.geometry.dispose(); mat.dispose();
  rt.texture.anisotropy = 4;
  return rt;
}

// ── Vael: belts, zones, festoons and storms (rgb), shear strength for runtime turbulence (a) ──
const GIANT = `
  uniform vec4 uStorm[4];   // lat (rad), lon (rad), size (rad), kind
  vec3 palette(float p, float lat){
    vec3 zone = vec3(.92, .86, .72), belt = vec3(.70, .53, .37), dark = vec3(.47, .31, .21);
    vec3 c = p > .5 ? mix(belt, zone, smoothstep(.5, .85, p)) : mix(dark, belt, smoothstep(.12, .5, p));
    // Methane haze: the high latitudes go blue-grey and lose contrast.
    float pol = smoothstep(.85, 1.25, abs(lat));
    return mix(c, mix(vec3(.50, .57, .64), c, .25), pol);
  }
  float profile(float lat){
    // A fixed sequence of zones and belts (narrower towards the poles, like real giants).
    float x = sin(lat) * 1.15;
    return .5 + .24 * sin(x * 9.4 + .6) + .14 * sin(x * 19.7 + 1.9) + .08 * sin(x * 37.3 + 2.6) + .04 * sin(x * 71. + .3);
  }
  vec4 surface(vec3 d, float lat, float lon){
    // Stretch the noise east–west: features in a banded atmosphere are long and thin.
    vec3 q = vec3(d.x * 2.2, d.y * 18., d.z * 2.2);
    float w1 = fbm6(q + 3.1), w2 = fbm6(q * 2.3 + 11.);
    float latW = lat + (w1 - .5) * .035 + (w2 - .5) * .012;
    float p = profile(latW);
    float shear = clamp(abs(profile(latW + .01) - profile(latW - .01)) * 9., 0., 1.);
    // Festoons and eddies where the bands shear.
    float f = fbm6(vec3(d.x * 7., d.y * 40., d.z * 7.) + w1 * 3.);
    p += (f - .5) * (.18 + .55 * shear);
    float fine = fbm4(vec3(d.x * 26., d.y * 90., d.z * 26.));
    vec3 c = palette(clamp(p, 0., 1.), latW) * (.9 + .2 * fine);
    // Storms: ovals with a spiral texture and a turbulent wake.
    for (int i = 0; i < 4; i++){
      vec4 s = uStorm[i];
      float dl = mod(lon - s.y + 3.1415927, 6.2831853) - 3.1415927;
      vec2 e = vec2(dl * cos(s.x) / (s.z * 1.7), (lat - s.x) / s.z);
      float r = length(e);
      float a = atan(e.y, e.x) + r * 4.;
      float spiral = .5 + .5 * sin(a * 2. + fbm4(vec3(e * 3., s.w)) * 4.);
      float core = 1. - smoothstep(.55, 1., r);
      vec3 sc = s.w < .5 ? vec3(.70, .36, .22) : vec3(.95, .93, .88);
      c = mix(c, sc * (.85 + .25 * spiral), core * .9);
      c = mix(c, c * .78, (1. - smoothstep(.9, 1.25, r)) * smoothstep(.75, .95, r)); // dark collar
      // Wake: a turbulent trail downstream (east), stronger shear for the runtime turbulence.
      float wake = exp(-pow(e.y * 1.3, 2.)) * smoothstep(-.5, 1.5, -e.x) * (1. - smoothstep(1.5, 6., -e.x));
      shear = max(shear, wake * .8);
      c *= 1. - wake * (fbm4(vec3(e * 2.5, 7.)) - .45) * .35;
    }
    return vec4(c, shear);
  }`;

// ── Ithra: ocean, shelves, islands, ice (rgb); land mask (a) ──
const OCEAN = `
  uniform float uSea;
  vec4 surface(vec3 d, float lat, float lon){
    vec3 w = vec3(fbm4(d * 1.7 + 4.), fbm4(d * 1.7 + 9.), fbm4(d * 1.7 + 1.)) - .5;
    float h = fbm8(d * 2.4 + w * .9);
    h += pow(1. - abs(fbm6(d * 6. + 2.) * 2. - 1.), 3.) * .06;          // ridges: island arcs, not blobs
    float coast = h - uSea;
    vec3 deep = vec3(.010, .045, .095), mid = vec3(.020, .085, .150), shelf = vec3(.045, .190, .230);
    vec3 c = mix(deep, mid, smoothstep(-.18, -.05, coast));
    c = mix(c, shelf, smoothstep(-.035, 0., coast));
    float land = smoothstep(0., .004, coast);
    vec3 lo = vec3(.30, .33, .24), hi = vec3(.46, .41, .33), rock = vec3(.38, .36, .34);
    float detail = fbm6(d * 30.);
    vec3 lc = mix(lo, hi, smoothstep(.0, .09, coast)) * (.8 + .4 * detail);
    lc = mix(lc, rock, smoothstep(.07, .14, coast));
    lc = mix(lc, vec3(.82, .85, .88), smoothstep(.12, .16, coast));     // snow on the highest ground
    c = mix(c, lc, land);
    // Sea ice and polar caps.
    float ice = smoothstep(1.12, 1.26, abs(lat) + (fbm4(d * 8.) - .5) * .18);
    c = mix(c, vec3(.78, .84, .90), ice);
    return vec4(c, max(land, ice));
  }`;

// ── Ithra's clouds: an equatorial convergence band, clear subtropics, storm tracks and cyclones (a) ──
const CLOUDS = `
  vec4 surface(vec3 d, float lat, float lon){
    float al = abs(lat);
    float cover = .48 + .2 * exp(-pow(lat / .12, 2.)) - .22 * exp(-pow((al - .45) / .12, 2.)) + .16 * exp(-pow((al - .95) / .2, 2.));
    vec3 w = vec3(fbm4(d * 3. + 2.), fbm4(d * 3. + 7.), fbm4(d * 3. + 5.)) - .5;
    // Cyclones: spirals at mid latitudes.
    float sw = 0.;
    for (int i = 0; i < 5; i++){
      vec3 cdir = normalize(vec3(hash3(vec3(float(i), 1., 2.)) - .5, (hash3(vec3(float(i), 3., 1.)) > .5 ? .62 : -.62), hash3(vec3(float(i), 5., 7.)) - .5));
      float r = acos(clamp(dot(d, cdir), -1., 1.)) / .16;
      sw += exp(-r * r) * (i < 3 ? 1. : -1.);
    }
    vec3 dd = d + w * .35 + cross(d, vec3(0., 1., 0.)) * sw * .25;
    float n = fbm8(dd * 4.2);
    float streak = fbm6(vec3(dd.x * 9., dd.y * 26., dd.z * 9.));
    float a = smoothstep(1. - cover - .08, 1. - cover + .14, n * .75 + streak * .3);
    a *= .75 + .25 * fbm4(d * 40.);
    return vec4(vec3(1.), clamp(a, 0., 1.));
  }`;

// ── Corrin: grey highlands, darker basins, craters at three scales (rgb); height (a) ──
const ROCK = `
  float craters(vec3 p, float freq, float depth){
    vec3 g = p * freq, i = floor(g), f = fract(g);
    float h = 0.;
    for (int z = -1; z <= 1; z++) for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++){
      vec3 o = vec3(float(x), float(y), float(z)), c = o + vec3(hash3(i + o), hash3(i + o + 7.1), hash3(i + o + 3.7));
      float rad = .18 + .3 * hash3(i + o + 1.3);
      if (hash3(i + o + 9.9) > .55) continue;
      float r = length(f - c) / rad;
      h += (r < 1. ? (r * r - 1.) * .9 : 0.) + exp(-pow((r - 1.) * 4.5, 2.)) * .35;
    }
    return h * depth;
  }
  vec4 surface(vec3 d, float lat, float lon){
    float basin = smoothstep(.52, .62, fbm4(d * 1.4 + 6.));
    float h = fbm6(d * 4.) * .3 - basin * .12;
    h += craters(d, 3., .16) + craters(d, 9., .06) + craters(d, 26., .022);
    vec3 c = mix(vec3(.55, .54, .52), vec3(.30, .30, .31), basin);
    c *= .82 + .36 * fbm6(d * 18.);
    c += vec3(.08) * smoothstep(.04, .12, h);
    return vec4(c, clamp(h * .9 + .5, 0., 1.));
  }`;

/** Bake every surface for one world. Sizes by quality tier. */
export function bakeSurfaces(renderer, world, tier) {
  const t0 = performance.now();
  // Sizes per tier, chosen to keep the world's GPU textures (these bakes + the sky cube) within
  // Budget B: ≤ 16 MB on low, ≤ 32 MB elsewhere. Vael, the largest body on screen, gets the most.
  const SZ = {
    low: { vael: 1024, ithra: 1024, clouds: 1024, corrin: 512 },
    medium: { vael: 2048, ithra: 1024, clouds: 1024, corrin: 512 },
    high: { vael: 2048, ithra: 1024, clouds: 1024, corrin: 512 },
  }[tier] || { vael: 1024, ithra: 1024, clouds: 1024, corrin: 512 };
  const v = world.bodies.vael, deg = Math.PI / 180;
  const storms = v.storms.map((s, i) => new THREE.Vector4(s.lat * deg, s.lon * deg, s.size, i === 0 ? 0 : 1));
  const out = {
    vael: paint(renderer, SZ.vael, SZ.vael / 2, GIANT, { uStorm: { value: storms } }),
    ithra: paint(renderer, SZ.ithra, SZ.ithra / 2, OCEAN, { uSea: { value: world.bodies.ithra.seaLevel } }),
    clouds: paint(renderer, SZ.clouds, SZ.clouds / 2, CLOUDS),
    corrin: paint(renderer, SZ.corrin, SZ.corrin / 2, ROCK),
  };
  let bytes = 0;
  for (const rt of Object.values(out)) bytes += rt.width * rt.height * 4 * 4 / 3;   // RGBA8 with mips
  out.info = { ms: +(performance.now() - t0).toFixed(1), bytes: Math.round(bytes), sizes: Object.fromEntries(Object.entries(out).map(([k, rt]) => [k, rt.width ? [rt.width, rt.height] : null]).filter(e => e[1])) };
  return out;
}

/** A small tiling noise texture (RG) for runtime turbulence, made on the CPU (deterministic). */
export function flowNoise(size = 128) {
  const data = new Uint8Array(size * size * 4);
  let s = 7919;
  const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
  const grid = 8, g = [];
  for (let i = 0; i < grid * grid * 2; i++) g.push(rnd());
  const at = (x, y, k) => g[((((y % grid) + grid) % grid) * grid + (((x % grid) + grid) % grid)) * 2 + k];
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const fx = x / size * grid, fy = y / size * grid, ix = Math.floor(fx), iy = Math.floor(fy);
    const tx = fx - ix, ty = fy - iy, sx = tx * tx * (3 - 2 * tx), sy = ty * ty * (3 - 2 * ty);
    for (let k = 0; k < 2; k++) {
      const a = at(ix, iy, k), b = at(ix + 1, iy, k), c = at(ix, iy + 1, k), e = at(ix + 1, iy + 1, k);
      data[(y * size + x) * 4 + k] = Math.round(255 * (a + (b - a) * sx + (c - a) * sy + (a - b - c + e) * sx * sy));
    }
    data[(y * size + x) * 4 + 3] = 255;
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping; tex.magFilter = THREE.LinearFilter; tex.minFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}
