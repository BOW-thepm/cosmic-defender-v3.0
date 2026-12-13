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

const EQUIRECT_MAIN = `
      void main(){
        float lon = (vUv.x - .5) * 6.2831853, lat = (vUv.y - .5) * 3.1415927;
        vec3 d = vec3(cos(lat) * cos(lon), sin(lat), cos(lat) * sin(lon));
        gl_FragColor = surface(d, lat, lon);
      }`;

// A bake is set up first and drawn later: bakeSurfaces compiles every bake program before it draws
// any of them. Compiling ends with a link-status check that waits for all GPU work queued before it,
// so compiling between draws would hold the main thread until each large bake had finished filling.
function bakeJob(renderer, w, h, body, uniforms = {}, main = EQUIRECT_MAIN) {
  const rt = new THREE.WebGLRenderTarget(w, h, {
    wrapS: THREE.RepeatWrapping, wrapT: THREE.ClampToEdgeWrapping,
    minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: true,
    depthBuffer: false, stencilBuffer: false,
  });
  const mat = new THREE.ShaderMaterial({
    uniforms, vertexShader: VERT, depthTest: false, depthWrite: false,
    fragmentShader: `precision highp float; varying vec2 vUv; ${NOISE}
      ${body}
      ${main}`,
  });
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat);
  const scene = new THREE.Scene(); scene.add(quad);
  return { rt, mat, quad, scene, cam: new THREE.Camera() };
}

/** Compile all jobs, then draw them all, then free the materials. Jobs with the same source share a program. */
function runBakes(renderer, jobs) {
  for (const j of jobs) renderer.compile(j.scene, j.cam);
  const prev = renderer.getRenderTarget(), ac = renderer.autoClear;
  renderer.autoClear = true;
  for (const j of jobs) { renderer.setRenderTarget(j.rt); renderer.render(j.scene, j.cam); }
  renderer.setRenderTarget(prev); renderer.autoClear = ac;
  for (const j of jobs) { j.quad.geometry.dispose(); j.mat.dispose(); j.rt.texture.anisotropy = 4; }
}

// ── Vael: belts and zones from a band table, turbulence at several scales, storms (rgb); shear for runtime turbulence (a) ──
//
// The band table (bandTable below) gives every latitude its colour and the strength of the jet at
// its edges. The painting then does what a real banded atmosphere does: each point is carried a
// little way along the jets and nudged across them, several times at falling scale, so features
// are drawn out into long filaments where the jets shear and stay compact where they do not.
// Storms deflect the bands around them and leave a turbulent wake downstream. Oval chains and
// dark "barges" sit in the belts that have them on real giants.
const GIANT = `
  uniform sampler2D uBands;  // 512×1: rgb colour, a: jet (0.5 = none)
  uniform vec4 uStorm[6];    // lat, lon (rad), size (rad), kind (0 great oval, 1 white oval, 2 dark barge, 3 convective outbreak)
  uniform vec4 uStormB[6];   // aspect (lon/lat), intensity, wake length, 0
  vec4 band(float lat){ return texture2D(uBands, vec2(clamp(lat / 3.1415927 + .5, .001, .999), .5)); }
  vec3 dirLL(float la, float lo){ return vec3(cos(la) * cos(lo), sin(la), cos(la) * sin(lo)); }
  // Storm-local coordinates: x east (in storm radii, stretched by the aspect), y north.
  vec2 stormLocal(vec4 s, vec4 b, float la, float lo){
    float dl = mod(lo - s.y + 3.1415927, 6.2831853) - 3.1415927;
    return vec2(dl * cos(s.x) / (s.z * b.x), (la - s.x) / s.z);
  }
  vec4 surface(vec3 d, float lat, float lon){
    float la = lat, lo = lon, turb = 0.;
    // Storm influence: the bands part around each storm and churn in its wake (west of it, downstream of the jet).
    float wakeAll = 0.;
    for (int i = 0; i < 6; i++){
      vec4 s = uStorm[i], b = uStormB[i]; if (s.z <= 0.) continue;
      vec2 e = stormLocal(s, b, la, lo);
      if (abs(e.y) > 3.) continue;               // push and wake both < 1e-4 this far north or south
      float r = length(e);
      float push = exp(-pow(max(r - .85, 0.) * 1.6, 2.)) * smoothstep(.55, .95, r);
      la += sign(e.y) * push * s.z * .35;                                   // flow goes round, not through
      float wake = exp(-pow(e.y * 1.1, 2.)) * smoothstep(.6, 1.6, -e.x) * (1. - smoothstep(1.6, b.z, -e.x));
      wakeAll = max(wakeAll, wake * b.y);
    }
    // Advection: six passes at falling scale. Across-jet nudges from noise; along-jet slip that differs
    // with latitude, which draws every feature out into filaments where the jets shear.
    for (int i = 0; i < 6; i++){
      float k = pow(2., float(i));
      vec4 bd = band(la);
      float jet = bd.a - .5;
      float t = .25 + abs(jet) * 2.4 + wakeAll * 1.6;
      vec3 p = dirLL(la, lo);
      float n = vnoise(vec3(p.x * 2.6 * k, p.y * 11. * k, p.z * 2.6 * k) + float(i) * 7.31);
      float m = vnoise(vec3(p.x * 4.1 * k, p.y * 5.2 * k, p.z * 4.1 * k) + float(i) * 3.17 + 20.);
      la += (n - .5) * .055 / k * t;
      lo += (m - .5) * .09 / k * t + jet * .045 / k;
      turb += abs(jet) / k;
    }
    vec4 bd = band(la);
    vec3 c = bd.rgb;
    float jetHere = abs(band(lat).a - .5);
    vec3 p = dirLL(la, lo);
    // Inside a band: slow brightness swells, long fine streaks, mottling in the turbulent belts.
    float swell = fbm4(vec3(p.x * 3., p.y * 9., p.z * 3.) + 4.);
    float streak = fbm6(vec3(p.x * 14., p.y * 130., p.z * 14.) + 9.);
    float mott = fbm4(p * 38. + 2.);
    c *= .9 + .2 * swell;
    c *= .93 + .14 * streak;
    c *= 1. + (mott - .5) * (.06 + jetHere * .8);
    // Festoons: blue-grey plumes trailing off the edges of the equatorial zone.
    float edge = exp(-pow((abs(la) - .155) / .02, 2.));
    if (edge > .003) {
      float fest = smoothstep(.62, .8, fbm4(vec3(p.x * 9., p.y * 45., p.z * 9.) + 31.));
      c = mix(c, c * vec3(.62, .68, .78), edge * fest * .75);
    }
    // Oval chains: small white anticyclones strung along two belts, each one a little different.
    for (int j = 0; j < 2; j++){
      float bl = j == 0 ? -.58 : .71, nO = j == 0 ? 14. : 10.;
      float cell = floor((lo + 3.1415927) / 6.2831853 * nO);
      float h = hash3(vec3(cell, float(j), 3.));
      if (h > .72) continue;
      float cl = (cell + .3 + .4 * hash3(vec3(cell, float(j), 5.))) / nO * 6.2831853 - 3.1415927;
      float cla = bl + (hash3(vec3(cell, float(j), 7.)) - .5) * .03;
      float sz = .010 + .009 * hash3(vec3(cell, float(j), 9.));
      float dl = mod(lo - cl + 3.1415927, 6.2831853) - 3.1415927;
      float r = length(vec2(dl * cos(cla) / (sz * 1.6), (la - cla) / sz));
      c = mix(c, c * .8, (1. - smoothstep(.9, 1.35, r)) * smoothstep(.8, 1., r) * .6);
      c = mix(c, vec3(.93, .91, .86) * (.95 + .1 * mott), 1. - smoothstep(.45, 1., r));
    }
    // Dark barges: long red-brown cyclones in the northern belt.
    {
      float nB = 7., cell = floor((lo + 3.1415927) / 6.2831853 * nB);
      if (hash3(vec3(cell, 4., 1.)) < .65){
        float cl = (cell + .5) / nB * 6.2831853 - 3.1415927, cla = .29 + (hash3(vec3(cell, 4., 2.)) - .5) * .02;
        float dl = mod(lo - cl + 3.1415927, 6.2831853) - 3.1415927;
        float r = length(vec2(dl * cos(cla) / .032, (la - cla) / .009));
        c = mix(c, vec3(.36, .21, .15), (1. - smoothstep(.5, 1., r)) * .8);
      }
    }
    // The named storms.
    float shear = clamp(turb * 2.2, 0., 1.);
    for (int i = 0; i < 6; i++){
      vec4 s = uStorm[i], b = uStormB[i]; if (s.z <= 0.) continue;
      vec2 e = stormLocal(s, b, lat, lon);
      float r = length(e);
      if (r > 1.45) continue;                     // nothing of this storm reaches here (collar < e^-10)
      float a = atan(e.y, e.x);
      // Internal structure: spiral cloud lanes winding into the centre, broken up by small-scale noise.
      float lanes = .5 + .5 * sin(a * 2. - log(r + .05) * 5. + fbm4(vec3(e * 2.2, float(i))) * 3.);
      float inner = fbm4(vec3(e.x * cos(r * 3.) - e.y * sin(r * 3.), e.y * cos(r * 3.) + e.x * sin(r * 3.), float(i) + 5.) * 3.);
      float core = 1. - smoothstep(.62, 1., r);
      float collar = exp(-pow((r - 1.02) / .12, 2.));
      vec3 sc;
      if (s.w < .5) sc = mix(vec3(.62, .33, .22), vec3(.80, .52, .36), lanes * .6 + inner * .4) * (1. - .25 * exp(-r * r * 6.));
      else if (s.w < 1.5) sc = mix(vec3(.84, .82, .78), vec3(.96, .95, .92), lanes * .5 + inner * .5);
      else if (s.w < 2.5) sc = mix(vec3(.30, .19, .14), vec3(.42, .27, .19), inner);
      else sc = mix(c, vec3(.97, .96, .93), smoothstep(.35, .7, inner + lanes * .3));
      float body = s.w > 2.5 ? core * smoothstep(.3, .6, fbm4(vec3(e * 1.7, 9.)) + .25 * (1. - r)) : core;
      c = mix(c, sc, body * b.y);
      if (s.w < 1.5) c = mix(c, s.w < .5 ? vec3(.93, .89, .82) : c * .82, collar * .55 * b.y);  // pale collar round the great oval; dark rim round white ones
      shear = max(shear, (1. - smoothstep(.8, 1.3, r)) * .5);
    }
    shear = max(shear, wakeAll * .9);
    // Polar haze: the high latitudes lose contrast under blue-grey methane haze.
    float pol = smoothstep(1.05, 1.4, abs(lat));
    c = mix(c, mix(vec3(.47, .54, .60), c, .3), pol);
    return vec4(c, shear);
  }`;

/** Vael's band table: colour and jet per latitude, from a seeded list of zones and belts. */
export function bandTable(seed = 0x6a17, n = 512) {
  let s = seed; const r = () => (s = (s * 16807) % 2147483647) / 2147483647;
  const ZONE = [.90, .85, .72], BELT = [.70, .54, .39], DEEP = [.55, .38, .27];
  // Band edges (degrees) from the equator outwards, narrower towards the poles; north and south differ.
  const edges = h => { const e = [0, 9.5 + r() * 2]; let w = 8.5; while (e[e.length - 1] < 74) { e.push(e[e.length - 1] + w * (.75 + r() * .5)); w = Math.max(3.2, w * .88); } return e.map(x => x * h); };
  const bands = [];
  for (const h of [1, -1]) {
    const e = edges(h);
    for (let i = 0; i < e.length - 1; i++) {
      const zone = i % 2 === 0, k = .9 + r() * .2;
      let col = zone ? ZONE : (r() < .3 ? DEEP : BELT);
      col = col.map((c, j) => c * k * (1 + (r() - .5) * (j === 2 ? .12 : .06)));
      // Equatorial zone: warmer and a little darker than the zones next to it (as on Saturn).
      if (i === 0) col = [.86, .76, .58];
      bands.push({ a: Math.min(e[i], e[i + 1]), b: Math.max(e[i], e[i + 1]), col, zone, jet: (zone ? 1 : -1) * h * (.5 + r() * .5) / (1 + i * .12) });
    }
  }
  const data = new Uint8Array(n * 4);
  for (let i = 0; i < n; i++) {
    const lat = (i + .5) / n * 180 - 90;
    let col = [.48, .54, .60], jet = 0;
    for (const bd of bands) if (lat >= bd.a && lat < bd.b) {
      const w = bd.b - bd.a, x = (lat - bd.a) / w;
      // Soft-edged within a band, with a sub-stripe; jets peak at the band edges.
      const inner = 1 - .08 * Math.sin(x * Math.PI * 3 + bd.a);
      col = bd.col.map(c => c * inner);
      jet = bd.jet * Math.exp(-(((Math.min(x, 1 - x)) / .18) ** 2));
    }
    data.set([...col.map(c => Math.max(0, Math.min(255, c * 255))), Math.max(0, Math.min(255, (.5 + jet * .5) * 255))], i * 4);
  }
  // Blend across each edge over ~0.6° so the bands are crisp but not pixel-sharp.
  const out = new Uint8Array(data);
  for (let i = 2; i < n - 2; i++) for (let k = 0; k < 3; k++) out[i * 4 + k] = (data[(i - 2) * 4 + k] + 2 * data[(i - 1) * 4 + k] + 3 * data[i * 4 + k] + 2 * data[(i + 1) * 4 + k] + data[(i + 2) * 4 + k]) / 9;
  const tex = new THREE.DataTexture(out, n, 1, THREE.RGBAFormat);
  tex.magFilter = tex.minFilter = THREE.LinearFilter; tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping; tex.needsUpdate = true;
  return tex;
}

// ── Ithra: one packed texture for surface and clouds ──
//   r: height relative to sea level (0.5 = coast; below: ocean depth, tinted by eddies; above: land)
//   g: sea state (0–0.6: calm slicks to wind-roughened water; 1: sea ice)
//   b: low and middle cloud (optical thickness, 0–1)
//   a: high cirrus (0–1)
// Surface and clouds move at different rates, so the body shader reads r,g at the surface's
// position and b,a at the clouds' position.
const ITHRA_FIELDS = `
  uniform float uSea;
  vec2 worley(vec3 p){
    vec3 i = floor(p), f = fract(p); float d1 = 8., d2 = 8.;
    for (int z = -1; z <= 1; z++) for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++){
      vec3 o = vec3(float(x), float(y), float(z));
      vec3 c = o + vec3(hash3(i + o), hash3(i + o + 7.1), hash3(i + o + 3.7)) * .9 + .05;
      float d = length(f - c);
      if (d < d1) { d2 = d1; d1 = d; } else if (d < d2) d2 = d;
    }
    return vec2(d1, d2);
  }
  vec2 oceanField(vec3 d){
    float lat = asin(clamp(d.y, -1., 1.));
    vec3 w = vec3(fbm4(d * 1.7 + 4.), fbm4(d * 1.7 + 9.), fbm4(d * 1.7 + 1.)) - .5;
    float h = fbm8(d * 2.4 + w * .9);
    h += pow(1. - abs(fbm6(d * 6. + 2.) * 2. - 1.), 3.) * .06;            // ridges: island arcs, not blobs
    float coast = h - uSea, r;
    if (coast < 0.) {
      // Open ocean: depth, and the mesoscale eddies and current filaments that tint real seas.
      vec3 q = d * 9. + w * 3.;
      float ed = fbm6(q + vec3(fbm4(q * 1.7), fbm4(q * 1.7 + 5.), 0.) * 1.4);
      r = clamp(.5 + coast * 2.2 + (ed - .5) * .16 * smoothstep(-.015, -.1, coast), 0., .499);
    } else r = .5 + clamp(coast * 3., .004, .5);
    float sea = clamp(.08 + .55 * fbm4(d * 4. + 13.) + .12 * (fbm4(vec3(d.x * 30., d.y * 90., d.z * 30.)) - .5), 0., .6);
    float ice = smoothstep(1.12, 1.26, abs(lat) + (fbm4(d * 8.) - .5) * .18);
    return vec2(r, mix(sea, 1., ice));
  }
  vec2 cloudField(vec3 d){
    float lat = asin(clamp(d.y, -1., 1.)), al = abs(lat);
    // Climate: a convergence band at the equator, clear subtropics, storm tracks at mid-latitudes, polar stratus.
    float cover = .46 + .2 * exp(-pow(lat / .1, 2.)) - .14 * exp(-pow((al - .42) / .13, 2.)) + .2 * exp(-pow((al - .9) / .2, 2.));
    vec3 w = vec3(fbm4(d * 2.5 + 2.), fbm4(d * 2.5 + 7.), fbm4(d * 2.5 + 5.)) - .5;
    vec3 dd = d + w * .22;
    // Mid-latitude cyclones: spiral cloud arms round a clear eye, each a different size, turning the
    // way its hemisphere turns, with a long frontal band trailing from it.
    float spiral = 0.;
    for (int i = 0; i < 7; i++){
      float fi = float(i);
      float hl = hash3(vec3(fi, 3., 1.)) > .45 ? 1. : -1.;
      float clat = hl * (.6 + .35 * hash3(vec3(fi, 2., 9.))), clon = hash3(vec3(fi, 5., 7.)) * 6.2831853;
      vec3 c = vec3(cos(clat) * cos(clon), sin(clat), cos(clat) * sin(clon));
      vec3 ex = normalize(cross(vec3(0., 1., 0.), c)), ey = cross(c, ex);
      float sz = .07 + .1 * hash3(vec3(fi, 8., 4.));
      vec2 l = vec2(dot(dd, ex), dot(dd, ey)) / sz;
      if (dot(dd, c) < .5) continue;
      float r = length(l), a = atan(l.y, l.x);
      float arms = .5 + .5 * cos(2. * (a - hl * log(r + .03) * 2.4) + fbm4(vec3(l * 2., fi)) * 2.);
      float env = exp(-r * r * .55) * (1. - exp(-r * r * 60.));
      float front = exp(-pow((l.y + hl * .35 * l.x * l.x - .2 * hl) / .28, 2.)) * smoothstep(-.3, -1.2, l.x * hl) * exp(-r * .25);
      spiral += env * (arms - .3) * 1.1 + front * .55;
    }
    float n = fbm8(dd * 4.6);
    float streak = fbm6(vec3(dd.x * 8., dd.y * 22., dd.z * 8.));
    float base = n * .68 + streak * .3 + spiral * .42 + (cover - .5);
    float low = smoothstep(.46, .6, base);
    // Stratocumulus decks over the cool subtropical sea: closed cells (packed blobs) grading into open cells (rings).
    // (Cell patterns cost the most, so they are worked out only where they can show.)
    float deck = exp(-pow((al - .55) / .16, 2.));
    if (deck > .004) deck *= smoothstep(.36, .56, fbm4(d * 3.2 + 11.));
    if (deck * .85 > low) {
      vec2 F = worley(dd * 42.);
      float closed = 1. - smoothstep(.18, .55, F.x), open = smoothstep(.06, .2, F.y - F.x) * (1. - smoothstep(.25, .55, F.y - F.x));
      float sc = mix(open, closed, smoothstep(.45, .7, fbm4(d * 6. + 3.)));
      low = max(low, deck * sc * .85);
    }
    // Fair-weather cumulus: scattered small cells in the clear air.
    float cuW = (1. - low) * .7 * (1. - smoothstep(.9, 1.2, al));
    if (cuW > low) {
      cuW *= smoothstep(.3, .55, fbm4(d * 5. + 21.));
      if (cuW > low) low = max(low, smoothstep(.64, .8, vnoise(dd * 170.) * .55 + fbm4(dd * 55.) * .45) * cuW);
    }
    low *= .72 + .28 * fbm4(dd * 36.);                                     // thickness varies inside every cloud
    // Cirrus: thin, high, streaked along the jet; most common in the storm tracks.
    float ci = smoothstep(.56, .82, fbm6(vec3(dd.x * 5., dd.y * 34., dd.z * 5.) + 17. + w * 2.));
    ci *= (.25 + .75 * exp(-pow((al - .78) / .22, 2.))) * .6;
    return vec2(clamp(low, 0., 1.), clamp(ci, 0., 1.));
  }
  vec4 surface(vec3 d, float lat, float lon){ return vec4(oceanField(d), cloudField(d)); }`;

// The patch: a gnomonic (tangent-plane) view of the part of Ithra the pilot can see, centred on the
// point below the orbit at mid-mission and wide enough to cover the drift of a long mission, at
// about 5 km a texel. Surface and clouds have their own centres (they drift at different rates).
// The same program also paints the global map (uTanMax = 0), so the large Ithra shader compiles once.
const PATCH_MAIN = `
  uniform vec3 uCS, uS1, uS2, uCC, uC1, uC2; uniform float uTanMax;
  void main(){
    vec3 dS, dC;
    if (uTanMax > 0.) {
      vec2 q = (vUv * 2. - 1.) * uTanMax;
      dS = normalize(uCS + uS1 * q.x + uS2 * q.y); dC = normalize(uCC + uC1 * q.x + uC2 * q.y);
    } else {
      float lon = (vUv.x - .5) * 6.2831853, lat = (vUv.y - .5) * 3.1415927;
      dS = dC = vec3(cos(lat) * cos(lon), sin(lat), cos(lat) * sin(lon));
    }
    gl_FragColor = vec4(oceanField(dS), cloudField(dC));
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
export function bakeSurfaces(renderer, world, tier, patch) {
  const t0 = performance.now();
  // Sizes per tier, chosen to keep the world's GPU textures (these bakes + the sky cube) within
  // Budget B: ≤ 16 MB on low, ≤ 32 MB elsewhere. Vael, the largest body on screen, gets the most;
  // Ithra's visible region gets its own patch, 1024² (768² on low; it fills half the view); the global Ithra map is only
  // a fallback beyond the patch, which the pilot's 14° horizon never reaches, so 256 × 128 is enough.
  // Corrin is 2.5° across (about 40 px on a desktop view): 256 × 128 is still several texels a pixel.
  const SZ = {
    low: { vael: 1024, ithra: 256, patch: 768, corrin: 256 },
    medium: { vael: 2048, ithra: 256, patch: 1024, corrin: 256 },
    high: { vael: 2048, ithra: 256, patch: 1024, corrin: 256 },
  }[tier] || { vael: 1024, ithra: 256, patch: 768, corrin: 256 };
  const v = world.bodies.vael, deg = Math.PI / 180;
  const KIND = { greatOval: 0, whiteOval: 1, barge: 2, outbreak: 3 };
  const storms = [], stormsB = [];
  for (let i = 0; i < 6; i++) {
    const s = v.storms[i];
    storms.push(s ? new THREE.Vector4(s.lat * deg, s.lon * deg, s.size, KIND[s.kind] ?? 1) : new THREE.Vector4(0, 0, 0, 0));
    stormsB.push(s ? new THREE.Vector4(s.aspect ?? 1.6, s.intensity ?? 1, s.wake ?? 5, 0) : new THREE.Vector4(1, 0, 1, 0));
  }
  const bands = bandTable(world.seed);
  const jobs = {
    vael: bakeJob(renderer, SZ.vael, SZ.vael / 2, GIANT, { uStorm: { value: storms }, uStormB: { value: stormsB }, uBands: { value: bands } }),
    ithra: bakeJob(renderer, SZ.ithra, SZ.ithra / 2, ITHRA_FIELDS, {
      uSea: { value: world.bodies.ithra.seaLevel }, uTanMax: { value: 0 },
      uCS: { value: patch.s[0] }, uS1: { value: patch.s[1] }, uS2: { value: patch.s[2] },
      uCC: { value: patch.c[0] }, uC1: { value: patch.c[1] }, uC2: { value: patch.c[2] },
    }, PATCH_MAIN),
    ithraPatch: bakeJob(renderer, SZ.patch, SZ.patch, ITHRA_FIELDS, {
      uSea: { value: world.bodies.ithra.seaLevel }, uTanMax: { value: patch.tanMax },
      uCS: { value: patch.s[0] }, uS1: { value: patch.s[1] }, uS2: { value: patch.s[2] },
      uCC: { value: patch.c[0] }, uC1: { value: patch.c[1] }, uC2: { value: patch.c[2] },
    }, PATCH_MAIN),
    corrin: bakeJob(renderer, SZ.corrin, SZ.corrin / 2, ROCK),
  };
  runBakes(renderer, Object.values(jobs));
  bands.dispose();
  const out = Object.fromEntries(Object.entries(jobs).map(([k, j]) => [k, j.rt]));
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
