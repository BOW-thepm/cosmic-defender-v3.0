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
const GIANT_FRAG = `${HEAD}
  uniform vec3 uC, uSun, uP, uE, uN; uniform float uC2, uRot, uShear, uFlowT, uRin, uRout;
  uniform sampler2D uTex, uFlow, uRing; uniform vec4 uStorm[4];
  void main(){
    vec3 rd = normalize(vRel);
    float t = raySphere(rd, uC, uC2);
    if (t < 0.) {
      // Limb haze: a thin bright fringe on the day side.
      float b = dot(rd, uC); if (b < 0.) discard;
      float h = sqrt(max(dot(uC, uC) - b * b, 0.)) - 1.;
      if (h > .012) discard;
      vec3 nn = normalize(rd * b - uC);
      float lit = smoothstep(-.12, .35, dot(nn, uSun));
      gl_FragColor = vec4(vec3(.55, .6, .7) * exp(-h / .0025) * lit * .22, 0.);
      return;
    }
    vec3 n = rd * t - uC, S = rd * t;
    float lat = asin(clamp(dot(n, uP), -1., 1.));
    float lon = atan(dot(n, uN), dot(n, uE));
    float cl = cos(lat);
    lon -= uRot * (1. + uShear * (cl * cl - .5));              // differential rotation: the equator runs ahead
    vec2 uv = seamlessUv(lon, lat);
    // Storms turn on themselves: swirl the lookup around each centre, most strongly in the core.
    for (int i = 0; i < 4; i++){
      vec4 s = uStorm[i];
      vec2 sc = vec2(s.y / 6.2831853 + .5, s.x / 3.1415927 + .5), d = uv - sc;
      d.x = fract(d.x + .5) - .5;
      float k = 6.2831853 * cos(s.x);
      vec2 a = vec2(d.x * k, d.y * 3.1415927);
      float r = length(a) / s.z;
      if (r < 2.2) {
        float ang = s.w * exp(-r * r * 1.4), cs = cos(ang), sn = sin(ang);
        a = vec2(cs * a.x - sn * a.y, sn * a.x + cs * a.y);
        uv = sc + vec2(a.x / k, a.y / 3.1415927);
      }
    }
    // Turbulence: the bands' shear (baked in alpha) drives a slow drifting distortion.
    float sh = texture2D(uTex, uv).a;
    vec2 f1 = texture2D(uFlow, vec2(uv.x * 8., uv.y * 22.) + vec2(uFlowT, 0.)).rg - .5;
    vec2 f2 = texture2D(uFlow, vec2(uv.x * 21., uv.y * 55.) - vec2(uFlowT * 1.6, uFlowT * .4)).rg - .5;
    uv += (vec2(f1.x, f1.y * .35) * .0035 + vec2(f2.x, f2.y * .35) * .0014) * (.2 + sh);
    vec3 alb = texture2D(uTex, uv).rgb;
    // Light: a soft terminator (deep atmosphere), limb darkening, a reddened twilight band.
    float mu0 = dot(n, uSun), mu = max(dot(n, -rd), 0.);
    float day = clamp(mu0 * .9 + .1 * smoothstep(-.08, .25, mu0), 0., 1.) * pow(mu + .02, .22);
    vec3 tint = mix(vec3(1., .70, .48), vec3(1.), smoothstep(0., .3, mu0));
    // The rings' shadow: follow the sunlight back to the ring plane.
    float dn = dot(uSun, uP), sd = dot(uC - S, uP) / dn, shade = 1.;
    if (sd > 0.) { float rr = length(S + uSun * sd - uC); if (rr > uRin && rr < uRout) shade = 1. - texture2D(uRing, vec2((rr - uRin) / (uRout - uRin), .5)).a * .88; }
    vec3 col = alb * day * tint * shade * 1.12;
    col += vec3(.42, .52, .68) * pow(1. - mu, 4.) * smoothstep(-.1, .4, mu0) * .2;  // high haze at the limb
    col += alb * .018 * (1. - smoothstep(-.1, .1, mu0));                              // ring-shine on the night side
    gl_FragColor = vec4(col, 1.);
  }`;

// ── The rings ──
const RING_FRAG = `precision highp float; varying vec3 vRel; ${RAY_SPHERE}
  uniform vec3 uC, uSun, uP; uniform float uC2, uR, uRin, uRout; uniform sampler2D uRing;
  void main(){
    vec3 Q = vRel / uR; float dist = length(Q); vec3 rd = Q / dist;
    float tp = raySphere(rd, uC, uC2);
    if (tp > 0. && tp < dist) discard;                          // the planet is in front
    float rr = length(Q - uC), x = (rr - uRin) / (uRout - uRin);
    if (x < 0. || x > 1.) discard;
    vec4 pr = texture2D(uRing, vec2(x, .5));
    float op = pr.a;
    // The planet's shadow across the rings (soft at the edge: the sun is not a point).
    vec3 oc = Q - uC; float b = dot(uSun, oc);
    float miss = sqrt(max(dot(oc, oc) - b * b, 0.));
    float sh = b < 0. ? smoothstep(.985, 1.015, miss) : 1.;
    float sunSide = dot(uSun, uP), camSide = -dot(uC, uP);
    vec3 col;
    if (sunSide * camSide > 0.) col = pr.rgb * (.35 + .9 * abs(sunSide));                 // lit face
    else col = pr.rgb * (1. - op) * 1.8 * (.25 + 2.5 * pow(max(dot(rd, uSun), 0.), 6.)) * (.3 + abs(sunSide)); // seen from the dark side: light through the ring
    gl_FragColor = vec4(col * sh * op, op);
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
    float e = 1. / 512.;
    float hx = texture2D(uTex, uv + vec2(e, 0.)).a - s.a, hy = texture2D(uTex, uv + vec2(0., e * 2.)).a - s.a;
    vec3 east = normalize(cross(uP, n)), north = cross(n, east);
    vec3 nb = normalize(n - (east * hx + north * hy) * 9.);
    float mu0 = max(dot(nb, uSun), 0.), mu = max(dot(n, -rd), 0.);
    float ls = mu0 / (mu0 + mu + 1e-3) * 2.;                     // Lommel–Seeliger: the flat, bright disc of an airless body
    vec3 col = s.rgb * ls * step(0., dot(n, uSun) + .02) * 1.05 + s.rgb * .012;
    gl_FragColor = vec4(col, 1.);
  }`;

// ── Ithra ──
const OCEAN_FRAG = `${HEAD}
  uniform vec3 uC, uSun, uP, uE, uN; uniform float uC2, uRot, uCloudRot, uAtm;
  uniform sampler2D uAlb, uCloud;
  const vec3 BETA = vec3(.030, .072, .175);
  void main(){
    vec3 rd = normalize(vRel);
    float t = raySphere(rd, uC, uC2);
    if (t < 0.) {
      // Above the horizon: the atmosphere seen edge-on, a thin glowing band.
      float b = dot(rd, uC); if (b < 0.) discard;
      float h = sqrt(max(dot(uC, uC) - b * b, 0.)) - 1.;
      if (h > uAtm) discard;
      vec3 nn = normalize(rd * b - uC);
      float mu0 = dot(nn, uSun);
      vec3 sunT = exp(-BETA * 16. / (max(mu0, 0.) + .06));
      float dens = exp(-h / (uAtm * .16));
      float lit = smoothstep(-.12, .05, mu0);
      vec3 col = sunT * vec3(.42, .62, 1.) * dens * lit * .9 + vec3(.9, .45, .2) * dens * exp(-pow(mu0 / .05, 2.)) * .07;
      gl_FragColor = vec4(col, 0.);
      return;
    }
    vec3 n = rd * t - uC;
    float lat = asin(clamp(dot(n, uP), -1., 1.)), lon0 = atan(dot(n, uN), dot(n, uE));
    vec4 g = texture2D(uAlb, seamlessUv(lon0 - uRot, lat));
    float ca = texture2D(uCloud, seamlessUv(lon0 - uCloudRot, lat)).a;
    float land = g.a;
    float mu0 = dot(n, uSun), mu = max(dot(n, -rd), 0.);
    float daylight = smoothstep(-.07, .10, mu0);
    // Air: sunlight is reddened on its way down near the terminator; the view is hazed towards the horizon.
    vec3 sunT = exp(-BETA * 1.0 / (max(mu0, 0.) + .04));
    vec3 viewT = exp(-BETA * .75 / (mu + .05));
    vec3 refl = reflect(rd, n);
    float rs = max(dot(refl, uSun), 0.);
    float glint = (pow(rs, 900.) * 6. + pow(rs, 60.) * .35 + pow(rs, 8.) * .03) * (1. - land) * (1. - ca);
    float fres = .02 + .98 * pow(1. - mu, 5.);
    vec3 surf = g.rgb * max(mu0, 0.) * sunT * 1.25 + glint * sunT + vec3(.03, .07, .12) * fres * (1. - land) * daylight;
    surf *= 1. - .35 * ca * daylight;                                                   // cloud shadow, roughly
    vec3 cloud = vec3(.96, .97, 1.) * (max(mu0, 0.) * .95 + .06 * daylight) * sunT;
    surf = mix(surf, cloud, ca * .94);
    vec3 ins = (1. - viewT) * sunT * vec3(.62, .76, 1.) * daylight * .85;
    vec3 col = surf * viewT + ins + g.rgb * .01 * (1. - daylight);                    // night side: faint light from Vael
    gl_FragColor = vec4(col, 1.);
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

function ringProfile(seed = 4242, n = 1024) {
  let s = seed; const r = () => (s = (s * 16807) % 2147483647) / 2147483647;
  const fine = []; for (let i = 0; i < 160; i++) fine.push(r());
  const fn = x => { const f = x * 159, i = Math.floor(f), t = f - i; return fine[i] + (fine[Math.min(159, i + 1)] - fine[i]) * t; };
  const data = new Uint8Array(n * 4);
  for (let i = 0; i < n; i++) {
    const x = i / (n - 1);
    let op, c;
    if (x < .19) { op = .10 + .05 * Math.sin(x * 140); c = [.55, .53, .50]; }                 // faint inner ring
    else if (x < .56) { op = .62 + .3 * Math.sin((x - .19) * 9) ** 2; c = [.86, .78, .64]; }    // the broad bright ring
    else if (x < .615) { op = .035; c = [.6, .58, .55]; }                                       // the great gap
    else if (x < .925) { op = .5 - (x - .615) * .4; c = [.80, .74, .63]; if (Math.abs(x - .86) < .006) op = .03; } // outer ring and its narrow gap
    else if (Math.abs(x - .965) < .006) { op = .45; c = [.85, .8, .72]; }                      // a thin outer ringlet
    else { op = 0; c = [.8, .75, .65]; }
    op *= .72 + .28 * fn(x) * (.6 + .4 * fn((x * 7.3) % 1));
    const k = .9 + .2 * fn((x * 3.1) % 1);
    data.set([c[0] * k * 255, c[1] * k * 255, c[2] * k * 255, Math.min(1, Math.max(0, op)) * 255], i * 4);
  }
  const tex = new THREE.DataTexture(data, n, 1, THREE.RGBAFormat);
  tex.magFilter = tex.minFilter = THREE.LinearFilter; tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}

let state = null;

/** Build the world's bodies once (Sortie pages only). Returns QA info. */
export function buildCelestial(renderer, scene, world, tier) {
  if (state) return state.info;
  const t0 = performance.now();
  const bakes = bakeSurfaces(renderer, world, tier);
  const flow = flowNoise(128), ringTex = ringProfile();
  const B = world.bodies;

  // Vael
  const V = B.vael, vDir = dirOf(...V.dir), vC = vDir.clone().multiplyScalar(V.distanceKm / V.radiusKm);
  const vF = frame(new THREE.Vector3(...V.pole));
  const storms = V.storms.map(s => new THREE.Vector4(s.lat * DEG, s.lon * DEG, s.size, 0));
  const giantU = {
    uC: { value: vC }, uC2: { value: vC.lengthSq() - 1 }, uSun: { value: SUN }, uP: { value: vF.P }, uE: { value: vF.E }, uN: { value: vF.N },
    uRot: { value: 0 }, uShear: { value: V.bandShear }, uFlowT: { value: 0 }, uRin: { value: V.rings.innerR }, uRout: { value: V.rings.outerR },
    uTex: { value: bakes.vael.texture }, uFlow: { value: flow }, uRing: { value: ringTex }, uStorm: { value: storms },
  };
  const giant = new THREE.Mesh(quad(), new THREE.ShaderMaterial({ uniforms: giantU, vertexShader: CELESTIAL_VERT, fragmentShader: GIANT_FRAG, extensions: { derivatives: true }, ...PREMULT }));
  const vAng = Math.asin(1 / vC.length());

  // Rings: real geometry in the equatorial plane, in km, around the planet.
  const ringGeo = new THREE.RingGeometry(V.rings.innerR * V.radiusKm, V.rings.outerR * V.radiusKm, 240, 1);
  const ringU = {
    uC: giantU.uC, uC2: giantU.uC2, uSun: { value: SUN }, uP: { value: vF.P }, uR: { value: V.radiusKm },
    uRin: giantU.uRin, uRout: giantU.uRout, uRing: { value: ringTex },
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
  const iF = frame(new THREE.Vector3(0, Math.sin(35 * DEG), 0).add(dirOf(200, 0).multiplyScalar(Math.cos(35 * DEG))));
  const oceanU = {
    uC: { value: iC }, uC2: { value: (iD - 1) * (iD + 1) }, uSun: { value: SUN }, uP: { value: iF.P }, uE: { value: iF.E }, uN: { value: iF.N },
    uRot: { value: 0 }, uCloudRot: { value: 0 }, uAtm: { value: I.atmosphereKm / I.radiusKm },
    uAlb: { value: bakes.ithra.texture }, uCloud: { value: bakes.clouds.texture },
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
  W.vael.storms.forEach((st, i) => { s.giantU.uStorm.value[i].w = t * st.spin; });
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
    now: { vaelRot: s.giantU.uRot.value, flowT: s.giantU.uFlowT.value, storm0: s.giantU.uStorm.value[0].w, corrinDir: s.kDir.toArray(), ithraRot: s.oceanU.uRot.value, cloudRot: s.oceanU.uCloudRot.value },
  };
}
