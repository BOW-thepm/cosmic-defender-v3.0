// Celestial layer (Phase 2.3c-3, presentation only).
//
// The bodies of a world at their true angular sizes: Vael (ringed gas giant), its rings, Ithra
// (the ocean moon below) and Corrin (a cratered moon). Each body is ONE camera-facing quad whose
// fragment shader intersects the view ray with the true sphere, so:
//   • the outline is exact at any size (no polygon edge on a 30° planet or on a horizon that spans
//     the whole view), for 2 triangles per body;
//   • lighting, limb darkening, terminators, atmospheres and shadows are computed per pixel from
//     the real geometry (sun direction, body centre and radius, ring plane);
//   • everything is drawn at the far plane before the arena, without depth, in back-to-front
//     order (Vael, rings, Corrin, Ithra), so the arena and all ships are always in front.
// Bodies follow the camera (they are effectively infinitely far), so they show no parallax.
// Their motion (rotation, band drift, storms, cloud drift, Corrin's orbit) is a function of world
// time only (clock.js), so a restored mission shows the same sky.
import * as THREE from 'three';
import { dirOf, SUN } from '../lighting.js';
import { CELESTIAL_VERT, SEAMLESS_UV, RAY_SPHERE } from './glsl.js';
import { bakeSurfaces, flowNoise } from './bakes.js';

const DEG = Math.PI / 180;
const PREMULT = {
  blending: THREE.CustomBlending, blendEquation: THREE.AddEquation,
  blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
  transparent: false, depthTest: false, depthWrite: false, fog: false,
};
const HEAD = `precision highp float; varying vec3 vRel; ${RAY_SPHERE} ${SEAMLESS_UV}`;

// ── Vael ──
// Light: Minnaert's law (k ≈ 0.9, the dark limb of a cloudy giant), a terminator softened and
// reddened by the deep atmosphere, and a thin high haze that veils the bands towards the limb
// (it is what gives the disc its depth). The rings' shadow uses their optical depth, so the
// shadow is dense under the opaque ring and only a dimming under the thin ones.
const GIANT_FRAG = `${HEAD}
  uniform vec3 uC, uSun, uP, uE, uN; uniform float uC2, uRot, uShear, uFlowT, uRin, uRout;
  uniform sampler2D uTex, uFlow, uRing; uniform vec4 uStorm[6]; uniform vec4 uStormB[6]; uniform vec2 uSwirl;
  void main(){
    vec3 rd = normalize(vRel);
    float t = raySphere(rd, uC, uC2);
    if (t < 0.) {
      // Above the cloud tops: the upper haze seen edge-on, a thin fringe on the lit limb, brighter towards the sun.
      float b = dot(rd, uC); if (b < 0.) discard;
      float h = sqrt(max(dot(uC, uC) - b * b, 0.)) - 1.;
      if (h > .008) discard;
      vec3 nn = normalize(rd * b - uC);
      float lit = smoothstep(-.12, .3, dot(nn, uSun));
      float fw = pow(max(dot(rd, uSun), 0.), 3.);
      gl_FragColor = vec4(vec3(.66, .68, .72) * exp(-h / .0016) * lit * (.12 + .45 * fw), 0.);
      return;
    }
    vec3 n = rd * t - uC, S = rd * t;
    float lat = asin(clamp(dot(n, uP), -1., 1.));
    float lon = atan(dot(n, uN), dot(n, uE));
    float cl = cos(lat);
    lon -= uRot * (1. + uShear * (cl * cl - .5));              // differential rotation: the equator runs ahead
    vec2 uv0 = seamlessUv(lon, lat);
    // Storms turn on themselves. A vortex that kept turning would wind its own clouds into rings, so
    // the turning is shown the way flow maps show it: two lookups, each twisted by an amount that
    // grows over a short cycle, cross-faded so that neither is seen at its most twisted.
    vec2 uvA = uv0, uvB = uv0;
    for (int i = 0; i < 6; i++){
      vec4 s = uStorm[i]; if (s.z <= 0.) continue;
      float asp = uStormB[i].x;
      vec2 sc = vec2(s.y / 6.2831853 + .5, s.x / 3.1415927 + .5), d = uv0 - sc;
      d.x = fract(d.x + .5) - .5;
      float k = 6.2831853 * cos(s.x);
      vec2 a = vec2(d.x * k / asp, d.y * 3.1415927);
      float r = length(a) / s.z;
      if (r < 2.) {
        float f = exp(-r * r * 1.3);
        float angA = s.w * (uSwirl.x - .5) * f, angB = s.w * (uSwirl.y - .5) * f;
        vec2 aa = vec2(cos(angA) * a.x - sin(angA) * a.y, sin(angA) * a.x + cos(angA) * a.y);
        vec2 ab = vec2(cos(angB) * a.x - sin(angB) * a.y, sin(angB) * a.x + cos(angB) * a.y);
        uvA += vec2((aa.x - a.x) * asp / k, (aa.y - a.y) / 3.1415927);
        uvB += vec2((ab.x - a.x) * asp / k, (ab.y - a.y) / 3.1415927);
      }
    }
    // Turbulence: the bands' shear (baked in alpha) drives a slow drifting distortion.
    float sh = texture2D(uTex, uv0).a;
    vec2 f1 = texture2D(uFlow, vec2(uv0.x * 8., uv0.y * 22.) + vec2(uFlowT, 0.)).rg - .5;
    vec2 f2 = texture2D(uFlow, vec2(uv0.x * 21., uv0.y * 55.) - vec2(uFlowT * 1.6, uFlowT * .4)).rg - .5;
    vec2 turb = (vec2(f1.x, f1.y * .35) * .003 + vec2(f2.x, f2.y * .35) * .0012) * (.15 + sh);
    float wB = abs(2. * uSwirl.x - 1.);
    vec2 uv = uv0 + turb;
    vec3 alb = mix(texture2D(uTex, uvA + turb).rgb, texture2D(uTex, uvB + turb).rgb, wB);
    float mu0 = dot(n, uSun), mu = max(dot(n, -rd), 0.);
    float L = pow(clamp((mu0 + .035) / 1.035, 0., 1.), .9) * pow(max(mu, .05), -.1);
    vec3 tint = mix(vec3(1., .66, .45), vec3(1.), smoothstep(.0, .22, mu0));
    // Upper haze: thin, drifting a little faster than the clouds below; thicker along the slant path near the limb.
    float hz = texture2D(uFlow, vec2(uv.x * 3. - uFlowT * .7, uv.y * 14.)).r;
    float veil = clamp(.05 + .34 * pow(1. - mu, 2.5) + (hz - .5) * .05, 0., .6);
    vec3 hazeCol = vec3(.78, .76, .72) * pow(clamp(mu0 + .1, 0., 1.), .7);
    // The rings' shadow: follow the sunlight back to the ring plane; dim by the ring's optical depth there.
    float dn = dot(uSun, uP), sd = dot(uC - S, uP) / dn, shade = 1.;
    if (sd > 0.) {
      float rr = length(S + uSun * sd - uC);
      if (rr > uRin && rr < uRout) {
        float tau = -log(max(1. - texture2D(uRing, vec2((rr - uRin) / (uRout - uRin), .5)).a, .003));
        shade = mix(exp(-tau / max(abs(dn), .05)), 1., .06);
      }
    }
    vec3 col = mix(alb * L * tint, hazeCol, veil) * shade * 1.18;
    col += alb * .016 * (1. - smoothstep(-.12, .05, mu0));      // night side: sunlight scattered off the rings
    gl_FragColor = vec4(col, 1.);
  }`;

// ── The rings ──
// Each point of the ring is a slab of icy particles with optical depth τ and single-scattering
// albedo ω (per colour). Single scattering gives the light reflected from the lit face and the
// light diffusely transmitted to the unlit face (Chandrasekhar's slab formulae); a small
// multiple-scattering term keeps the dense ring from going fully black. Particles scatter like
// Lambert spheres; where the ring is thin it is dusty, and dust throws light forwards. Vael's own
// day side lights the ring a little. The planet's shadow falls across the far side.
const RING_FRAG = `precision highp float; varying vec3 vRel; ${RAY_SPHERE}
  uniform vec3 uC, uSun, uP; uniform float uC2, uR, uRin, uRout, uGain; uniform sampler2D uRing;
  void main(){
    vec3 Q = vRel / uR; float dist = length(Q); vec3 rd = Q / dist;
    float tp = raySphere(rd, uC, uC2);
    if (tp > 0. && tp < dist) discard;                          // the planet is in front
    vec3 oc = Q - uC;
    float rr = length(oc), x = (rr - uRin) / (uRout - uRin);
    if (x < 0. || x > 1.) discard;
    vec4 pr = texture2D(uRing, vec2(x, .5));
    float tau = -log(max(1. - pr.a, .003));
    vec3 w = pr.rgb;
    float sSun = dot(uSun, uP), sCam = -dot(rd, uP);
    float mu0 = max(abs(sSun), .03), mu = max(abs(sCam), .015);
    float ca = dot(rd, uSun);                                   // cos of the scattering angle
    float al = acos(clamp(-ca, -1., 1.));                       // phase angle
    float pLS = .8488 * (sin(al) + (3.1415927 - al) * cos(al));
    float g = .7, hg = (1. - g * g) / pow(1. + g * g - 2. * g * ca, 1.5);
    float dust = exp(-tau * 5.) * .7;
    float P = mix(pLS, hg, dust);
    float e0 = exp(-tau / mu0), e1 = exp(-tau / mu);
    float I;
    if (sSun * sCam > 0.) I = mu0 / (mu0 + mu) * (1. - e0 * e1);
    else { float dm = mu0 - mu; I = abs(dm) < .004 ? tau / mu * e1 : mu0 / dm * (e0 - e1); }
    vec3 direct = w * P * .25 * I + w * w * .16 * mu0 * (1. - exp(-tau)) * (sSun * sCam > 0. ? 1. : exp(-.6 * tau));
    // The planet's shadow (soft at the edge: the sun is not a point).
    float b = dot(uSun, oc), miss = sqrt(max(dot(oc, oc) - b * b, 0.));
    float sh = b < 0. ? smoothstep(.99, 1.012, miss) : 1.;
    // Planetshine: the part of Vael's disc that is lit, as seen from here, falls off with distance.
    float fp = .5 + .5 * dot(uSun, oc / rr);
    vec3 shine = w * .05 * fp / (rr * rr) * (1. - e1);
    vec3 col = (direct * sh + shine) * uGain;
    gl_FragColor = vec4(col, 1. - e1);
  }`;

// ── Corrin ──
const ROCK_FRAG = `${HEAD}
  uniform vec3 uC, uSun, uP, uE, uN; uniform float uC2, uRot; uniform sampler2D uTex;
  void main(){
    vec3 rd = normalize(vRel);
    float t = raySphere(rd, uC, uC2);
    if (t < 0.) discard;
    vec3 n = rd * t - uC;
    float lat = asin(clamp(dot(n, uP), -1., 1.)), lon = atan(dot(n, uN), dot(n, uE)) - uRot;
    vec2 uv = seamlessUv(lon, lat);
    vec4 s = texture2D(uTex, uv);
    // Relief from the baked height: tilt the normal along the height gradient.
    float e = 1. / 256.;                                          // one texel of the 256 × 128 bake
    float hx = texture2D(uTex, uv + vec2(e, 0.)).a - s.a, hy = texture2D(uTex, uv + vec2(0., e * 2.)).a - s.a;
    vec3 east = normalize(cross(uP, n)), north = cross(n, east);
    vec3 nb = normalize(n - (east * hx + north * hy) * 4.5);
    float mu0 = max(dot(nb, uSun), 0.), mu = max(dot(n, -rd), 0.);
    float ls = mu0 / (mu0 + mu + 1e-3) * 2.;                     // Lommel–Seeliger: the flat, bright disc of an airless body
    vec3 col = s.rgb * ls * step(0., dot(n, uSun) + .02) * 1.05 + s.rgb * .012;
    gl_FragColor = vec4(col, 1.);
  }`;

// ── Ithra ──
// Computed in linear light, then put through one display curve (the bodies are drawn without the
// scene's tone mapping):
//   • air: Rayleigh scattering (blue, from the vertical optical depths in BETA) and a little aerosol
//     (grey, forward-scattering), single scattering along the view, sunlight reddened by its own
//     path (airmass from the sun's height at each point);
//   • water: dark, with depth and eddies; the sun's glint from a wind-roughened sea (Cox–Munk
//     slopes, Beckmann facets), so it stretches into a long, broken path at low sun; the sky
//     reflected by Fresnel;
//   • clouds: reflectance from optical thickness; they shade the sea below, displaced away from the
//     sun by their height; high cirrus veils everything thinly;
//   • the limb: the same air seen tangentially (≈55 vertical columns at the surface), so it glows
//     white-blue just above the horizon and fades through deep blue to black; reddened where the
//     sunlight reaching it has crossed the terminator.
const OCEAN_FRAG = `${HEAD}
  uniform vec3 uC, uSun, uP, uE, uN, uVael; uniform float uC2, uRot, uCloudRot, uAtm, uTanMax, uHc, uExpo;
  uniform sampler2D uGlobal, uPatch, uDetail;
  uniform vec3 uPS, uPS1, uPS2, uPC, uPC1, uPC2;
  const vec3 BETA = vec3(.017, .036, .080), AER = vec3(.018, .017, .016);   // thinner air than Earth's
  float airmass(float mu){ mu = max(mu, 0.); return 1. / (mu + .036 * exp(-mu * 12.)); }
  float rayleigh(float c){ return .75 * (1. + c * c); }
  float hg(float c, float g){ return (1. - g * g) / pow(1. + g * g - 2. * g * c, 1.5); }
  vec3 canon(vec3 n, float r){ float x0 = dot(n, uE), z0 = dot(n, uN), c = cos(r), s = sin(r); return vec3(x0 * c + z0 * s, dot(n, uP), z0 * c - x0 * s); }
  // Patch coordinates (gnomonic) and how far inside the patch this point is (1 inside, 0 outside).
  vec3 patchUv(vec3 b, vec3 c, vec3 e1, vec3 e2){
    float z = dot(b, c);
    vec2 q = vec2(dot(b, e1), dot(b, e2)) / max(z, .05) / uTanMax;
    float w = z > .2 ? 1. - smoothstep(.86, .98, max(abs(q.x), abs(q.y))) : 0.;
    return vec3(q * .5 + .5, w);
  }
  vec3 display(vec3 c){ return pow(1. - exp(-c * uExpo), vec3(.4545)); }
  void main(){
    vec3 rd = normalize(vRel);
    float t = raySphere(rd, uC, uC2);
    float cosT = dot(rd, uSun);
    if (t < 0.) {
      float b = dot(rd, uC); if (b < 0.) discard;
      float h = sqrt(max(dot(uC, uC) - b * b, 0.)) - 1.;
      if (h > uAtm) discard;
      vec3 nn = normalize(rd * b - uC);
      float mu0 = dot(nn, uSun), dens = exp(-h / (uAtm * .14));
      vec3 tauLos = (BETA + AER * .6) * 55. * dens;
      vec3 sunT = exp(-(BETA + AER) * dens * airmass(mu0 + .02)) * smoothstep(-.14, .02, mu0);
      vec3 L = ((vec3(1.) - exp(-BETA * 55. * dens)) * rayleigh(cosT) + (vec3(1.) - exp(-AER * 33. * dens)) * hg(cosT, .72)) * .25 * sunT;
      float a = 1. - exp(-tauLos.g);
      gl_FragColor = vec4(display(L), a);
      return;
    }
    vec3 n = rd * t - uC;
    float mu0 = dot(n, uSun), mu = max(dot(n, -rd), 0.);
    // Surface (r,g) at the surface's own position; clouds (b,a) at theirs.
    vec3 bS = canon(n, uRot), bC = canon(n, uCloudRot);
    vec3 pS = patchUv(bS, uPS, uPS1, uPS2), pC = patchUv(bC, uPC, uPC1, uPC2);
    vec2 gS = seamlessUv(atan(bS.z, bS.x), asin(clamp(bS.y, -1., 1.))), gC = seamlessUv(atan(bC.z, bC.x), asin(clamp(bC.y, -1., 1.)));
    vec2 surf = mix(texture2D(uGlobal, gS).rg, texture2D(uPatch, pS.xy).rg, pS.z);
    vec2 cl = mix(texture2D(uGlobal, gC).ba, texture2D(uPatch, pC.xy).ba, pC.z);
    // Fine detail beyond the patch's resolution: cloud edges break up, the sea's texture shimmers less.
    float dt = texture2D(uDetail, pC.xy * 41.).r * .6 + texture2D(uDetail, pC.xy * 113. + .37).g * .4;
    float low = clamp(cl.x + (dt - .5) * cl.x * (1. - cl.x) * 2.2, 0., 1.), ci = cl.y * (.8 + .4 * dt);
    // Cloud shadow: the cloud above the point the sunlight passed through on its way down.
    vec3 nSh = normalize(n + (uSun - n * mu0) * uHc / max(mu0, .08));
    vec3 pSh = patchUv(canon(nSh, uCloudRot), uPC, uPC1, uPC2);
    float lowSh = mix(cl.x, texture2D(uPatch, pSh.xy).b, pSh.z);
    float tauC = low * low * 34., Rc = tauC * .15 / (2. + tauC * .15);
    float tauSh = lowSh * lowSh * 34., Tsh = 1. - .85 * tauSh * .15 / (2. + tauSh * .15);
    float Rci = ci * .22;
    float day = smoothstep(-.06, .08, mu0), m0 = max(mu0, 0.);
    vec3 Ts = exp(-(BETA + AER) * airmass(mu0)), Tv = exp(-(BETA + AER) * airmass(mu));
    // Ground: water, land, ice.
    float r = surf.x, ice = smoothstep(.75, .95, surf.y), wind = clamp(surf.y / .6, 0., 1.);
    vec3 ground;
    if (r < .5) {
      float c = (r - .5) / 2.2;
      // Deep water varies with depth and with the eddies baked into it; shallow shelves go turquoise.
      vec3 w = mix(vec3(.003, .013, .042), vec3(.006, .03, .072), smoothstep(.04, .46, r));
      w = mix(w, vec3(.016, .075, .085), smoothstep(-.03, 0., c));
      // Sea state: the baked wind field, broken up at small scale (slicks and gusts), which is what
      // makes a real glint streaky instead of a smooth patch.
      vec2 dg = texture2D(uDetail, pS.xy * 57.).rg;
      float gust = clamp(wind * (.55 + .9 * dg.r) + (dg.g - .5) * .25, 0., 1.);
      float s2 = .0025 + .016 * gust * gust;                                  // slope variance (Cox–Munk), calm to fresh wind
      vec3 hv = normalize(uSun - rd); float nh = max(dot(n, hv), 1e-3), t2 = (1. - nh * nh) / (nh * nh);
      float D = exp(-t2 / s2) / (3.1415927 * s2 * nh * nh * nh * nh);
      float F = .02 + .98 * pow(1. - max(dot(hv, -rd), 0.), 5.);
      float spec = 3.1415927 * F * D / (4. * max(mu, .08)) * step(0., mu0) * .16;
      float Fv = .02 + .98 * pow(1. - mu, 5.);
      vec3 sky = vec3(.010, .030, .085) * day;
      ground = w * m0 * Ts + spec * Ts * (1. - ice) + sky * Fv;
    } else {
      float c = (r - .5) / 3.;
      vec3 lc = mix(vec3(.045, .055, .03), vec3(.10, .08, .055), smoothstep(.0, .09, c));
      lc = mix(lc, vec3(.08, .075, .07), smoothstep(.07, .14, c));
      lc = mix(lc, vec3(.55, .57, .6), smoothstep(.12, .16, c));
      ground = lc * (.8 + .4 * dt) * m0 * Ts;
    }
    ground = mix(ground, vec3(.5, .55, .6) * m0 * Ts, ice);
    ground *= Tsh;
    // Clouds over the ground: lit tops, a little light through, cirrus veil.
    vec3 cloudLit = vec3(1.) * (m0 * 1.15 + .07 * day) * Ts;
    vec3 col = ground * (1. - Rc) + cloudLit * Rc;
    col = col * (1. - Rci) + cloudLit * Rci;
    // Air between the pilot and the surface.
    vec3 sunMid = exp(-(BETA + AER) * airmass(mu0) * .5) * smoothstep(-.12, .04, mu0);
    vec3 ins = ((vec3(1.) - exp(-BETA * airmass(mu))) * rayleigh(cosT) + (vec3(1.) - exp(-AER * airmass(mu))) * hg(cosT, .72)) * .25 * sunMid;
    col = col * Tv + ins;
    // Night side: Vael's light, faint and warm.
    col += vec3(.012, .010, .008) * max(dot(n, uVael), 0.) * (1. - day) * (.3 + .7 * (1. - Rc) * .2 + Rc);
    gl_FragColor = vec4(display(col), 1.);
  }`;

function frame(pole) {
  const P = pole.clone().normalize();
  const E = new THREE.Vector3().crossVectors(P, Math.abs(P.z) < .9 ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3(1, 0, 0)).normalize();
  const N = new THREE.Vector3().crossVectors(E, P).normalize();
  return { P, E, N };
}

function quad() {
  const g = new THREE.PlaneGeometry(2, 2);
  return g;
}

// The ring system's radial profile: optical depth and particle albedo, 2048 samples from the inner to
// the outer edge (radii in planet radii). Modelled on the structure of a real massive ring system:
// a faint inner ring with dense plateaus; a broad, very opaque middle ring with structure at every
// scale; a wide gap with a few ringlets; an outer ring with density waves and two clearing gaps; a
// narrow dusty ringlet beyond. Stored as rgb = albedo (ω), a = 1 − e^−τ (normal opacity), mipmapped.
export function ringProfile(innerR, outerR, seed = 4242, n = 2048) {
  let s = seed; const r = () => (s = (s * 16807) % 2147483647) / 2147483647;
  const octave = m => { const v = []; for (let i = 0; i <= m; i++) v.push(r()); return x => { const f = Math.min(Math.max(x, 0), 1) * m, i = Math.min(m - 1, Math.floor(f)), t = f - i, u = t * t * (3 - 2 * t); return v[i] + (v[i + 1] - v[i]) * u; }; };
  const n1 = octave(24), n2 = octave(140), n3 = octave(700), n4 = octave(1900);
  const plateaus = []; for (let i = 0; i < 7; i++) plateaus.push([1.30 + r() * .2, .003 + r() * .008, .25 + r() * .2]);
  const ringlets = []; for (let i = 0; i < 5; i++) ringlets.push([1.96 + r() * .055, .0008 + r() * .0016, .15 + r() * .35]);
  const sm = (a, b, x) => { const t = Math.min(Math.max((x - a) / (b - a), 0), 1); return t * t * (3 - 2 * t); };
  const data = new Uint8Array(n * 4);
  for (let i = 0; i < n; i++) {
    const R = innerR + (outerR - innerR) * (i + .5) / n, u = (R - innerR) / (outerR - innerR);
    const grain = Math.exp(.5 * (n2(u) - .5) + .4 * (n3(u) - .5) + .3 * (n4(u) - .5));
    let tau = 0, w = [.5, .5, .5];
    if (R < 1.525) {                                                     // inner ring: faint, with dense plateaus
      tau = (.05 + .07 * n1(u)) * sm(1.24, 1.27, R) * grain;
      for (const [c, hw, t] of plateaus) if (Math.abs(R - c) < hw) tau = t * (.9 + .2 * n3(u));
      w = [.27, .26, .25];
    } else if (R < 1.945) {                                              // the broad opaque ring
      const base = R < 1.64 ? .9 + 3.5 * (R - 1.525) : R < 1.75 ? 1.8 + .6 * Math.sin((R - 1.64) * 60) ** 2 : R < 1.91 ? 3.0 : 1.6;
      tau = base * grain * (.85 + .3 * n2(u)) * sm(1.525, 1.53, R);
      const k = .95 + .1 * n1(u); w = [.60 * k, .52 * k, .42 * k];
    } else if (R < 2.025) {                                              // the great gap
      tau = .08 + .05 * n3(u);
      if (R < 1.952) tau = .01;
      for (const [c, hw, t] of ringlets) if (Math.abs(R - c) < hw) tau = t;
      if (Math.abs(R - 1.954) < .0022) tau = .8;
      w = [.33, .32, .30];
    } else if (R < 2.215) {                                              // outer ring with density waves and gaps
      tau = (.62 - .9 * (R - 2.025)) * (.92 + .16 * n2(u)) * grain ** .4;
      if (R < 2.09) tau *= 1 + .25 * Math.sin((R - 2.025) * 2400 * (1 + (R - 2.025) * 6)) * Math.exp(-(R - 2.025) * 40);
      if (Math.abs(R - 2.176) < .0018 || Math.abs(R - 2.205) < .0007) tau = .01;
      if (R > 2.212) tau *= Math.max(0, (2.215 - R) / .003);              // a sharp outer edge
      w = [.55, .50, .43];
    } else if (Math.abs(R - 2.236) < .0012) { tau = .3; w = [.5, .5, .5]; } // narrow dusty ringlet
    const a = 1 - Math.exp(-Math.max(0, tau));
    data.set([w[0] * 255, w[1] * 255, w[2] * 255, Math.min(.997, a) * 255], i * 4);
  }
  const tex = new THREE.DataTexture(data, n, 1, THREE.RGBAFormat);
  tex.magFilter = THREE.LinearFilter; tex.minFilter = THREE.LinearMipmapLinearFilter; tex.generateMipmaps = true;
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}

let state = null;

/** Build the world's bodies once (Sortie pages only). Returns QA info. */
export function buildCelestial(renderer, scene, world, tier) {
  if (state) return state.info;
  const t0 = performance.now();
  const B0 = world.bodies;
  // Ithra's frame and the patch the pilot sees: centred below the orbit at mid-mission (surface and
  // clouds separately), wide enough (±32°) to cover what they drift through in over 55 minutes.
  const I0 = B0.ithra;
  const iF0 = frame(new THREE.Vector3(0, Math.sin(35 * DEG), 0).add(dirOf(200, 0).multiplyScalar(Math.cos(35 * DEG))));
  const canon = (n, r) => { const x0 = n.dot(iF0.E), z0 = n.dot(iF0.N), c = Math.cos(r), sn = Math.sin(r); return new THREE.Vector3(x0 * c + z0 * sn, n.dot(iF0.P), z0 * c - x0 * sn); };
  const basis = c => { const e1 = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), c).normalize(), e2 = new THREE.Vector3().crossVectors(c, e1); return [c, e1, e2]; };
  const up = new THREE.Vector3(0, 1, 0), ep = world.epoch;
  const patch = {
    tanMax: Math.tan(32 * DEG),
    s: basis(canon(up, (ep + 1500) * I0.surfaceDegPerSecond * DEG)),
    c: basis(canon(up, (ep + 1000) * I0.cloudDegPerSecond * DEG)),
  };
  const bakes = bakeSurfaces(renderer, world, tier, patch);
  const flow = flowNoise(128), ringTex = ringProfile(world.bodies.vael.rings.innerR, world.bodies.vael.rings.outerR, world.bodies.vael.rings.seed);
  const B = world.bodies;

  // Vael
  const V = B.vael, vDir = dirOf(...V.dir), vC = vDir.clone().multiplyScalar(V.distanceKm / V.radiusKm);
  const vF = frame(new THREE.Vector3(...V.pole));
  const storms = [], stormsB = [];
  for (let i = 0; i < 6; i++) { const s = V.storms[i]; storms.push(new THREE.Vector4(s ? s.lat * DEG : 0, s ? s.lon * DEG : 0, s ? s.size : 0, 0)); stormsB.push(new THREE.Vector4(s ? s.aspect ?? 1.6 : 1, 0, 0, 0)); }
  const giantU = {
    uC: { value: vC }, uC2: { value: vC.lengthSq() - 1 }, uSun: { value: SUN }, uP: { value: vF.P }, uE: { value: vF.E }, uN: { value: vF.N },
    uRot: { value: 0 }, uShear: { value: V.bandShear }, uFlowT: { value: 0 }, uRin: { value: V.rings.innerR }, uRout: { value: V.rings.outerR },
    uTex: { value: bakes.vael.texture }, uFlow: { value: flow }, uRing: { value: ringTex }, uStorm: { value: storms }, uStormB: { value: stormsB }, uSwirl: { value: new THREE.Vector2() },
  };
  const giant = new THREE.Mesh(quad(), new THREE.ShaderMaterial({ uniforms: giantU, vertexShader: CELESTIAL_VERT, fragmentShader: GIANT_FRAG, extensions: { derivatives: true }, ...PREMULT }));
  const vAng = Math.asin(1 / vC.length());

  // Rings: real geometry in the equatorial plane, in km, around the planet.
  const ringGeo = new THREE.RingGeometry(V.rings.innerR * V.radiusKm, V.rings.outerR * V.radiusKm, 240, 1);
  const ringU = {
    uC: giantU.uC, uC2: giantU.uC2, uSun: { value: SUN }, uP: { value: vF.P }, uR: { value: V.radiusKm },
    uRin: giantU.uRin, uRout: giantU.uRout, uRing: { value: ringTex }, uGain: { value: V.rings.gain ?? 2.4 },
  };
  const ring = new THREE.Mesh(ringGeo, new THREE.ShaderMaterial({ uniforms: ringU, vertexShader: CELESTIAL_VERT, fragmentShader: RING_FRAG, side: THREE.DoubleSide, ...PREMULT }));
  ring.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), vF.P);

  // Corrin
  const K = B.corrin, kDir0 = dirOf(...K.dir), kDist = K.distanceKm / K.radiusKm;
  const kAxis = new THREE.Vector3().crossVectors(kDir0, new THREE.Vector3(0, 1, 0)).normalize().negate(); // orbit climbs the sky
  const kF = frame(new THREE.Vector3(.2, 1, .1));
  const rockU = {
    uC: { value: kDir0.clone().multiplyScalar(kDist) }, uC2: { value: kDist * kDist - 1 }, uSun: { value: SUN },
    uP: { value: kF.P }, uE: { value: kF.E }, uN: { value: kF.N }, uRot: { value: 0 }, uTex: { value: bakes.corrin.texture },
  };
  const corrin = new THREE.Mesh(quad(), new THREE.ShaderMaterial({ uniforms: rockU, vertexShader: CELESTIAL_VERT, fragmentShader: ROCK_FRAG, extensions: { derivatives: true }, ...PREMULT }));

  // Ithra: centre straight below; its pole tilted so the orbit runs over mid-latitudes.
  const I = B.ithra, iD = 1 + I.altitudeKm / I.radiusKm;
  const iC = new THREE.Vector3(0, -iD, 0);
  const iF = iF0;
  const oceanU = {
    uC: { value: iC }, uC2: { value: (iD - 1) * (iD + 1) }, uSun: { value: SUN }, uP: { value: iF.P }, uE: { value: iF.E }, uN: { value: iF.N },
    uRot: { value: 0 }, uCloudRot: { value: 0 }, uAtm: { value: I.atmosphereKm / I.radiusKm },
    uGlobal: { value: bakes.ithra.texture }, uPatch: { value: bakes.ithraPatch.texture }, uDetail: { value: flow },
    uPS: { value: patch.s[0] }, uPS1: { value: patch.s[1] }, uPS2: { value: patch.s[2] },
    uPC: { value: patch.c[0] }, uPC1: { value: patch.c[1] }, uPC2: { value: patch.c[2] },
    uTanMax: { value: patch.tanMax }, uHc: { value: (I.cloudKm ?? 7) / I.radiusKm }, uExpo: { value: I.exposure ?? 2 },
    uVael: { value: vDir },
  };
  const ocean = new THREE.Mesh(quad(), new THREE.ShaderMaterial({ uniforms: oceanU, vertexShader: CELESTIAL_VERT, fragmentShader: OCEAN_FRAG, extensions: { derivatives: true }, ...PREMULT }));
  const horizonDipDeg = Math.acos(1 / iD) / DEG;

  giant.renderOrder = -30; ring.renderOrder = -29; corrin.renderOrder = -28; ocean.renderOrder = -27;
  for (const m of [giant, ring, corrin, ocean]) { m.frustumCulled = false; m.matrixAutoUpdate = true; scene.add(m); }

  state = {
    world, giant, ring, corrin, ocean, giantU, rockU, oceanU, vDir, vAng, kDir0, kAxis, kDist, bakes,
    kDir: kDir0.clone(),
    info: {
      ms: +(performance.now() - t0).toFixed(1), bake: bakes.info,
      bodies: {
        vael: { dir: V.dir, angularDiameterDeg: +(2 * vAng / DEG).toFixed(2), ringOuterDeg: +(2 * Math.atan(V.rings.outerR * V.radiusKm / V.distanceKm) / DEG).toFixed(1) },
        corrin: { dir: K.dir, angularDiameterDeg: +(2 * Math.asin(1 / kDist) / DEG).toFixed(2) },
        ithra: { horizonDipDeg: +horizonDipDeg.toFixed(2) },
      },
      triangles: 2 * 3 + ringGeo.index.count / 3,
      drawCalls: 4,
    },
  };
  return state.info;
}

const _q = new THREE.Vector3(), _ax = new THREE.Vector3();
function faceCamera(mesh, cam, dir, angle, dist = 1000) {
  // A square at `dist` along `dir`, facing the camera, large enough to cover a cone of `angle` (radians).
  mesh.position.copy(cam.position).addScaledVector(dir, dist);
  mesh.quaternion.setFromUnitVectors(_ax.set(0, 0, 1), _q.copy(dir).negate());
  mesh.scale.setScalar(dist * Math.tan(Math.min(angle, 1.48)));
}

/** Per frame: follow the camera and set every body's state for world time `t` (seconds). */
export function updateCelestial(camera, t) {
  if (!state) return;
  const s = state, W = s.world.bodies;
  // Vael: rotation, band drift, storm spin.
  s.giantU.uRot.value = (t / (W.vael.rotationHours * 3600)) * Math.PI * 2;
  s.giantU.uFlowT.value = t * W.vael.flowRate;
  // Storm swirl: a 24 s cross-faded cycle; w holds the twist each storm reaches over one cycle.
  const SW = 24, ph = ((t / SW) % 1 + 1) % 1;
  s.giantU.uSwirl.value.set(ph, (ph + .5) % 1);
  W.vael.storms.forEach((st, i) => { s.giantU.uStorm.value[i].w = st.spin * SW; });
  faceCamera(s.giant, camera, s.vDir, s.vAng * 1.04);
  // Rings: centred on the planet, at their true distance (km), seen from the camera.
  s.ring.position.copy(camera.position).addScaledVector(s.vDir, W.vael.distanceKm);
  // Corrin: its orbit carries it slowly up the sky; it turns slowly as it goes.
  s.kDir.copy(s.kDir0).applyAxisAngle(s.kAxis, t * W.corrin.orbitDegPerSecond * DEG);
  s.rockU.uC.value.copy(s.kDir).multiplyScalar(s.kDist);
  s.rockU.uRot.value = t * W.corrin.rotationDegPerSecond * DEG;
  faceCamera(s.corrin, camera, s.kDir, Math.asin(1 / s.kDist) * 1.05);
  // Ithra: the surface and the clouds move beneath the orbit at their own rates.
  s.oceanU.uRot.value = t * W.ithra.surfaceDegPerSecond * DEG;
  s.oceanU.uCloudRot.value = t * W.ithra.cloudDegPerSecond * DEG;
  faceCamera(s.ocean, camera, _down, 81 * DEG);
}
const _down = new THREE.Vector3(0, -1, 0);

/** QA: the bodies and what they cost; plus the current ambient state (for restore checks). */
export function celestialInfo() {
  if (!state) return null;
  const s = state;
  return {
    ...JSON.parse(JSON.stringify(s.info)),
    now: { vaelRot: s.giantU.uRot.value, flowT: s.giantU.uFlowT.value, swirl: s.giantU.uSwirl.value.toArray(), corrinDir: s.kDir.toArray(), ithraRot: s.oceanU.uRot.value, cloudRot: s.oceanU.uCloudRot.value },
  };
}
