// Phase 2.3c discovery: environment CONCEPT previews and measurements.
// Injected into a running dev page (VITE_SORTIE=1 vite on 127.0.0.1:5191) only: the game source is not modified,
// and nothing here ships. It shows what the proposals in docs/PHASE2_3C_ENVIRONMENT_DISCOVERY.md would look like
// and what they would cost, before anything is implemented.
//
//   node docs/phase2_3c/concept-env.mjs <outDir>
//
// The concept "sector":
//   sun          heading 200°, 16° up       one light for everything (ships, rocks, planet, moon, station, sky glow)
//   planet       heading 300°, centre 40° below the combat plane, 34° angular radius: its limb is a planetary horizon ~6° below the combat plane
//   moon         heading 118°, 13° up, 3.2° across (82° from the sun: a half phase)
//   station      heading 70°, 230 u out, 16 u up, ~45 u across: medium-distance landmark serving the belt
//   belt         headings 80–200°, 80–185 u out (outside the arena, no collision): a mining field, not random rocks
//   sky          a baked 360° panorama: galactic band, dust lanes, one restrained nebula, faint sun glow
// Infinite-distance layers (sky, sun, planet, moon) follow the camera, so they never shift as the ship moves.
import { createRequire } from 'module';
import fs from 'fs';
const require = createRequire(import.meta.url);
let pw; try { pw = require('playwright'); } catch { pw = require('/opt/node22/lib/node_modules/playwright'); }
const OUT = process.argv[2]; fs.mkdirSync(OUT, { recursive: true });
const URL = process.env.URL || 'http://127.0.0.1:5191/';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const browser = await pw.chromium.launch({ args: ['--use-gl=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist', '--enable-precise-memory-info'] });
const report = { views: [], bake: {}, perf: [] };

async function open(vp, query, extra = {}) {
  const ctx = await browser.newContext({ viewport: vp, ...extra });
  await ctx.route(/fonts\.(googleapis|gstatic)\.com/, r => r.fulfill({ body: '', contentType: 'text/css' }));
  if (extra.iphone) await ctx.addInitScript(() => { Object.defineProperty(navigator, 'hardwareConcurrency', { get: () => 2 }); });
  const page = await ctx.newPage(); const errs = []; page.on('pageerror', e => errs.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
  await page.goto(URL + `?sortie=1${query}`);
  await page.waitForFunction(() => window.__CD__ && window.__CD__.sortie && window.__CD__.sortie.cockpit, null, { timeout: 30000 });
  await page.evaluate(() => { const C = window.__CD__; C.sortie.launch(31, 0); C.sortie.hold(true); document.querySelectorAll('#sx-banner,#sx-msg').forEach(e => { e.style.display = 'none'; }); });
  await sleep(400);
  return { ctx, page, errs };
}

// Put the ship at (x, z) facing heading h (degrees) on this throwaway page; enemies are moved out of shot.
const pose = (page, x, z, hDeg) => page.evaluate(async ({ x, z, hDeg }) => {
  const C = window.__CD__, G = C.G, idle = { mx: 0, my: 0, sx: 0, sy: 0, fire: false, taps: 0, spc: 0, sec: 0, dx: 0, dy: 0 };
  G.enemies.forEach(e => { e.pos.y = -999; });
  for (let k = 0; k < 2; k++) { G.sortie.flight.heading = hDeg * Math.PI / 180; G.ship.pos.x = x; G.ship.pos.z = z; C.step(idle); }
  G.sortie.flight.heading = hDeg * Math.PI / 180; G.ship.pos.x = x; G.ship.pos.z = z;
  await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(r))));
  const i = G.renderer.info.render; return { calls: i.calls, tris: i.triangles };
}, { x, z, hDeg });

// ── The concept environment ──
async function inject(page, tier) {
  return page.evaluate(async tier => {
    const src = await (await fetch('/src/render/scene.js')).text();
    const THREE = await import(src.match(/from\s+["']([^"']*three[^"']*)["']/)[1]);
    const C = window.__CD__, G = C.G, R = G.renderer, t0 = performance.now();
    const LOW = tier === 'low';
    const dirOf = (hDeg, eDeg) => { const h = hDeg * Math.PI / 180, e = eDeg * Math.PI / 180; return new THREE.Vector3(Math.sin(h) * Math.cos(e), Math.sin(e), -Math.cos(h) * Math.cos(e)); };
    const SUN = dirOf(200, 16), PLANET = dirOf(300, -40), MOON = dirOf(118, 13), NEB = dirOf(150, 8), CORE = dirOf(120, -6);
    const BAND_N = new THREE.Vector3(.35, .88, -.32).normalize();   // tilted galactic plane
    const NOISE = `
      float hash(vec3 p){ p = fract(p * .3183099 + .1); p *= 17.; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
      float noise(vec3 x){ vec3 i = floor(x), f = fract(x); f = f * f * (3. - 2. * f);
        return mix(mix(mix(hash(i), hash(i + vec3(1,0,0)), f.x), mix(hash(i + vec3(0,1,0)), hash(i + vec3(1,1,0)), f.x), f.y),
                   mix(mix(hash(i + vec3(0,0,1)), hash(i + vec3(1,0,1)), f.x), mix(hash(i + vec3(0,1,1)), hash(i + vec3(1,1,1)), f.x), f.y), f.z); }
      float fbm(vec3 p){ float a = .5, s = 0.; for (int i = 0; i < 6; i++){ s += a * noise(p); p = p * 2.03 + vec3(1.7, 9.2, 3.1); a *= .5; } return s; }`;

    // Hide what the concept replaces (presentation only, this page only).
    const hidden = [];
    G.scene.traverse(o => {
      if (o === G.scene) return;
      const geo = o.geometry && o.geometry.type;
      const isDome = o.isMesh && o.renderOrder === -10, isWisp = o.isSprite && o.renderOrder === -9;
      const isBody = o.isMesh && (o.renderOrder === -9 || o.renderOrder === -8) && (geo === 'SphereGeometry' || geo === 'RingGeometry');
      const isClassicStars = o.isPoints && (o.renderOrder === -8 || o === G.bgStars);
      const isOldRocks = o.isInstancedMesh && geo === 'IcosahedronGeometry';
      if (isDome || isWisp || isBody || isClassicStars || isOldRocks) { o.visible = false; hidden.push(o.type + ':' + geo); }
    });
    G.nebulas.length = 0;

    // Lighting: one sun. Key light along the sun, a weak cool fill, the teal arena rim light off, a faint planet-shine.
    let key = null, hemi = null, rim = null;
    G.scene.children.forEach(o => { if (o.isDirectionalLight) key = o; if (o.isHemisphereLight) hemi = o; if (o.isPointLight && o.distance === 70) rim = o; });
    key.position.copy(SUN).multiplyScalar(100); key.color.set(0xfff1de); key.intensity = 1.9;
    hemi.color.set(0x2c3a52); hemi.groundColor.set(0x07080b); hemi.intensity = .55;
    if (rim) rim.intensity = 0;
    const shine = new THREE.DirectionalLight(0x5f86a8, .22); shine.position.copy(PLANET).multiplyScalar(100); G.scene.add(shine);

    // 1. Sky: rendered ONCE into a cube map at start-up; at run time it is the scene background (one cheap pass).
    const skyScene = new THREE.Scene();
    skyScene.add(new THREE.Mesh(new THREE.SphereGeometry(10, 64, 32), new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false,
      uniforms: { uSun: { value: SUN }, uBandN: { value: BAND_N }, uNeb: { value: NEB }, uCore: { value: CORE } },
      vertexShader: `varying vec3 vD; void main(){ vD = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }`,
      fragmentShader: `uniform vec3 uSun, uBandN, uNeb, uCore; varying vec3 vD; ${NOISE}
        void main(){ vec3 d = normalize(vD);
          vec3 c = vec3(.006, .011, .020) + vec3(.004, .016, .020) * smoothstep(.3, .8, fbm(d * 1.6 + 4.));
          float b = dot(d, uBandN), band = exp(-b * b / .03), n = fbm(d * 4.);
          float lanes = smoothstep(.48, .72, fbm(d * 7. + 3.)) * exp(-b * b / .008);
          float core = pow(max(dot(d, uCore), 0.), 5.);
          c += vec3(.50, .58, .70) * band * (.07 + .15 * n) * (1. - .8 * lanes);
          c += vec3(.80, .66, .52) * band * core * (.14 + .10 * n) * (1. - .85 * lanes);
          float neb = pow(max(dot(d, uNeb), 0.), 9.) * smoothstep(.38, .78, fbm(d * 5. + 7.));
          c += mix(vec3(.08, .30, .33), vec3(.34, .12, .17), smoothstep(.3, .7, fbm(d * 3. + 1.))) * neb * .32;
          float s = max(dot(d, uSun), 0.); c += vec3(1., .86, .68) * (pow(s, 90.) * .22 + pow(s, 10.) * .025);
          c += vec3(.7, .78, .9) * pow(noise(d * 380.), 22.) * .5;     // unresolved faint stars, baked
          gl_FragColor = vec4(c, 1.); }`,
    })));
    const skySize = LOW ? 384 : 768;
    const cubeRT = new THREE.WebGLCubeRenderTarget(skySize, { format: THREE.RGBFormat, generateMipmaps: false, minFilter: THREE.LinearFilter });
    const cubeCam = new THREE.CubeCamera(1, 100, cubeRT); cubeCam.update(R, skyScene);
    G.scene.background = cubeRT.texture;
    const tSky = performance.now();

    // 2. Bake a planet surface (RGB) + cloud cover (A) into an equirectangular texture once.
    const bake = (w, h, frag) => {
      const rt = new THREE.WebGLRenderTarget(w, h, { generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, wrapS: THREE.RepeatWrapping });
      const sc = new THREE.Scene(), cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
      sc.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
        vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }`,
        fragmentShader: `varying vec2 vUv; ${NOISE}
          vec3 dirOf(vec2 uv){ float phi = uv.x * 6.2831853, th = (1. - uv.y) * 3.14159265; return vec3(-cos(phi) * sin(th), cos(th), sin(phi) * sin(th)); }
          ${frag}` })));
      const prev = R.getRenderTarget(); R.setRenderTarget(rt); R.render(sc, cam); R.setRenderTarget(prev);
      return rt;
    };
    const planetRT = bake(LOW ? 1024 : 2048, LOW ? 512 : 1024, `void main(){ vec3 d = dirOf(vUv);
        vec3 w = d + .35 * vec3(fbm(d * 2. + 11.), fbm(d * 2. + 23.), fbm(d * 2. + 37.));
        float h = fbm(w * 2.4), lat = abs(d.y);
        vec3 ocean = mix(vec3(.015, .045, .08), vec3(.03, .08, .12), smoothstep(.3, .5, h));
        vec3 land = mix(vec3(.22, .19, .15), vec3(.15, .16, .12), smoothstep(.55, .7, fbm(w * 6.)));
        land = mix(land, vec3(.30, .27, .23), smoothstep(.62, .8, h));
        vec3 c = mix(ocean, land, smoothstep(.505, .53, h));
        c = mix(c, vec3(.82, .86, .9), smoothstep(.78, .86, lat + .08 * fbm(d * 8.)));
        vec3 q = vec3(d.x * 1.6, d.y * 4.5, d.z * 1.6);                       // clouds stretched along latitude
        float cl = smoothstep(.55, .8, fbm(q * 2.6 + .6 * fbm(q * 3.)));
        gl_FragColor = vec4(c, cl); }`);
    const moonRT = bake(512, 256, `void main(){ vec3 d = dirOf(vUv);
        float m = fbm(d * 3.), cr = 0.;
        for (int i = 0; i < 3; i++){ float s = 4. + float(i) * 5.; float v = noise(d * s + float(i) * 7.); cr += smoothstep(.72, .8, v) * (1. - smoothstep(.8, .9, v)) * .5 - smoothstep(.8, .95, v) * .25; }
        vec3 c = vec3(.52, .52, .54) * (.75 + .3 * m + cr); c = mix(c, vec3(.36, .37, .4), smoothstep(.55, .7, fbm(d * 1.5 + 5.)));
        gl_FragColor = vec4(c, 0.); }`);
    const tBake = performance.now();

    // 3. Infinite-distance bodies: they follow the camera, so they keep their bearing and size anywhere in the arena.
    const FAR = 600, inf = [];
    const follow = (mesh, dir, dist) => { mesh.onBeforeRender = (r, s, cam) => { mesh.position.copy(cam.position).addScaledVector(dir, dist); mesh.updateMatrixWorld(); }; mesh.frustumCulled = false; inf.push(mesh); return mesh; };
    const bodyMat = (map, atmo, atmoK, clouds) => new THREE.ShaderMaterial({
      uniforms: { uMap: { value: map }, uSun: { value: SUN }, uAtmo: { value: new THREE.Color(atmo) }, uK: { value: atmoK }, uClouds: { value: clouds }, uT: { value: 0 } },
      vertexShader: `varying vec2 vUv; varying vec3 vN; varying vec3 vV;
        void main(){ vUv = uv; vec4 w = modelMatrix * vec4(position, 1.); vN = normalize(mat3(modelMatrix) * normal); vV = normalize(cameraPosition - w.xyz);
          gl_Position = projectionMatrix * viewMatrix * w; }`,
      fragmentShader: `uniform sampler2D uMap; uniform vec3 uSun, uAtmo; uniform float uK, uClouds; varying vec2 vUv; varying vec3 vN; varying vec3 vV;
        void main(){ vec4 t = texture2D(uMap, vUv); vec3 N = normalize(vN);
          float ndl = dot(N, uSun), day = smoothstep(-.06, .3, ndl), mu = max(dot(N, normalize(vV)), 0.), fr = pow(1. - mu, 5.);
          vec3 surf = mix(t.rgb, vec3(.62, .66, .70), t.a * uClouds * .65);
          vec3 c = surf * day * .75;
          c = mix(c, uAtmo * smoothstep(-.2, .45, ndl), fr * uK);                               // limb brightening on the day side
          c += vec3(1., .42, .18) * fr * uK * exp(-ndl * ndl * 30.) * .15;                        // warm band at the terminator
          gl_FragColor = vec4(c, 1.); }`,
      depthWrite: false, fog: false,
    });
    const haloMat = (atmo, k) => new THREE.ShaderMaterial({
      uniforms: { uSun: { value: SUN }, uAtmo: { value: new THREE.Color(atmo) }, uK: { value: k } },
      vertexShader: `varying vec3 vN; varying vec3 vV; void main(){ vec4 w = modelMatrix * vec4(position, 1.); vN = normalize(mat3(modelMatrix) * normal); vV = normalize(cameraPosition - w.xyz); gl_Position = projectionMatrix * viewMatrix * w; }`,
      fragmentShader: `uniform vec3 uSun, uAtmo; uniform float uK; varying vec3 vN; varying vec3 vV;
        void main(){ float e = 1. - abs(dot(normalize(vN), normalize(vV))); float g = pow(e, 7.) * smoothstep(-.35, .5, dot(normalize(vN), uSun));
          gl_FragColor = vec4(uAtmo * g * uK, 1.); }`,
      side: THREE.BackSide, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false,
    });
    const pR = FAR * Math.sin(34 * Math.PI / 180);
    const planet = follow(new THREE.Mesh(new THREE.SphereGeometry(pR, LOW ? 64 : 80, LOW ? 32 : 40), bodyMat(planetRT.texture, 0x3f6fb8, .55, 1)), PLANET, FAR);
    planet.rotation.set(1.35, 1.1, .3); planet.renderOrder = -9;
    const halo = follow(new THREE.Mesh(new THREE.SphereGeometry(pR * 1.02, 64, 32), haloMat(0x4f86e0, .9)), PLANET, FAR); halo.renderOrder = -8;
    const mR = FAR * Math.sin(1.6 * Math.PI / 180);
    const moon = follow(new THREE.Mesh(new THREE.SphereGeometry(mR, 32, 16), bodyMat(moonRT.texture, 0x9aa4b0, .05, 0)), MOON, FAR * .9); moon.renderOrder = -9;
    // Sun: a small disc and a restrained glare sprite (no full-screen bloom).
    const glowTex = (() => { const c = document.createElement('canvas'); c.width = c.height = 128; const x = c.getContext('2d'); const g = x.createRadialGradient(64, 64, 0, 64, 64, 64);
      g.addColorStop(0, 'rgba(255,250,240,1)'); g.addColorStop(.12, 'rgba(255,236,205,.9)'); g.addColorStop(.18, 'rgba(255,214,170,.22)'); g.addColorStop(.5, 'rgba(255,200,150,.05)'); g.addColorStop(1, 'rgba(255,190,140,0)');
      x.fillStyle = g; x.fillRect(0, 0, 128, 128); return new THREE.CanvasTexture(c); })();
    const sun = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, blending: THREE.AdditiveBlending, depthWrite: false, fog: false, transparent: true }));
    const sunSize = 2 * FAR * Math.tan(7 * Math.PI / 180); sun.scale.set(sunSize, sunSize, 1); follow(sun, SUN, FAR); sun.renderOrder = -7;
    G.scene.add(planet, halo, moon, sun);

    // 4. Asteroid field: four base shapes deformed once, instanced; colour varies by rock and by distance (baked aerial perspective).
    const vnoise = (x, y, z) => { const s = Math.sin(x * 1.7 + y * 9.1 + z * 4.3) * 43758.5453; return s - Math.floor(s); };
    const smooth3 = (x, y, z) => { const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z), fx = x - ix, fy = y - iy, fz = z - iz, u = t => t * t * (3 - 2 * t);
      let v = 0; for (let a = 0; a < 2; a++) for (let b = 0; b < 2; b++) for (let c = 0; c < 2; c++) v += vnoise(ix + a, iy + b, iz + c) * (a ? u(fx) : 1 - u(fx)) * (b ? u(fy) : 1 - u(fy)) * (c ? u(fz) : 1 - u(fz)); return v; };
    const rockGeo = (seed, detail, stretch) => {
      let g = new THREE.IcosahedronGeometry(1, detail); g = g.toNonIndexed ? g : g;
      const p = g.attributes.position, col = new Float32Array(p.count * 3), v = new THREE.Vector3();
      const key = new Map();
      for (let i = 0; i < p.count; i++) {
        v.fromBufferAttribute(p, i); const k = v.toArray().map(n => n.toFixed(4)).join();
        let d = key.get(k);
        if (d === undefined) { const n1 = smooth3(v.x * 1.3 + seed, v.y * 1.3, v.z * 1.3), n2 = smooth3(v.x * 3.1, v.y * 3.1 + seed, v.z * 3.1);
          d = .72 + n1 * .45 + n2 * .14 - (smooth3(v.x * 2 + seed * 3, v.y * 2, v.z * 2) > .78 ? .12 : 0); key.set(k, d); }
        v.multiplyScalar(d); v.x *= stretch[0]; v.y *= stretch[1]; v.z *= stretch[2]; p.setXYZ(i, v.x, v.y, v.z);
        const sh = .78 + .22 * smooth3(v.x * 2.5 + seed, v.y * 2.5, v.z * 2.5); col.set([sh, sh, sh], i * 3);
      }
      g.setAttribute('color', new THREE.BufferAttribute(col, 3)); g.computeVertexNormals(); return g;
    };
    const shapes = [[1.3, 2, [1, .8, .9]], [4.7, 2, [1.4, .7, .8]], [8.1, 1, [1, 1, .75]], [2.9, 1, [1.2, .9, 1.1]]].map(([s, d, st]) => rockGeo(s, LOW && d === 2 ? 1 : d, st));
    const rockMat = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true, fog: false });
    const rnd = (() => { let s = 4242; return () => (s = (s * 16807) % 2147483647) / 2147483647; })();
    const per = [[], [], [], []], m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), sc = new THREE.Vector3(), tp = new THREE.Vector3();
    const place = (n, rMin, rMax, hFrom, hTo, ySpread, sMin, sMax, pow) => { for (let i = 0; i < n; i++) {
      const h = (hFrom + (hTo - hFrom) * (.5 + (rnd() + rnd() + rnd() - 1.5) / 3)) * Math.PI / 180, r = rMin + (rMax - rMin) * Math.sqrt(rnd());
      const s = sMin + (sMax - sMin) * Math.pow(rnd(), pow), y = (rnd() + rnd() - 1) * ySpread;
      tp.set(Math.sin(h) * r, y, -Math.cos(h) * r); e.set(rnd() * 6.3, rnd() * 6.3, rnd() * 6.3); q.setFromEuler(e);
      const k = Math.floor(rnd() * 4), cs = .55 + rnd() * .5;
      sc.set(s, s, s); per[k].push({ m: m4.clone().compose(tp, q, sc), dist: r, warm: rnd() < .35, cs });
    } };
    place(LOW ? 26 : 40, 80, 185, 80, 200, 16, .8, 5.5, 2.6);     // the belt
    place(LOW ? 40 : 90, 120, 260, 70, 210, 30, .3, 1.2, 1.5);     // fine debris further out
    place(3, 105, 150, 95, 190, 6, 11, 17, 1);                     // three landmark boulders
    const rockMeshes = per.map((list, k) => { const im = new THREE.InstancedMesh(shapes[k], rockMat, list.length); const c = new THREE.Color();
      list.forEach((r, i) => { im.setMatrixAt(i, r.m); const haze = Math.exp(-r.dist / 420);                  // baked aerial perspective
        c.setRGB(r.warm ? .50 : .40, r.warm ? .44 : .41, r.warm ? .38 : .44).multiplyScalar(r.cs).lerp(new THREE.Color(.05, .07, .10), 1 - haze); im.setColorAt(i, c); });
      im.instanceMatrix.needsUpdate = true; if (im.instanceColor) im.instanceColor.needsUpdate = true; G.scene.add(im); return im; });

    // 5. Station: a medium-distance landmark (ring habitat, spine, panels, radiators), merged into two draws (lit + lights).
    const parts = [], lamps = [];
    const add = (geo, pos, rot, col, list = parts) => { geo = geo.index ? geo.toNonIndexed() : geo; const m = new THREE.Matrix4().compose(new THREE.Vector3(...pos), new THREE.Quaternion().setFromEuler(new THREE.Euler(...rot)), new THREE.Vector3(1, 1, 1));
      geo.applyMatrix4(m); const n = geo.attributes.position.count, c = new Float32Array(n * 3); const cc = new THREE.Color(col); for (let i = 0; i < n; i++) c.set([cc.r, cc.g, cc.b], i * 3); geo.setAttribute('color', new THREE.BufferAttribute(c, 3)); list.push(geo); };
    add(new THREE.TorusGeometry(10, 1.1, 8, 48), [0, 0, 0], [Math.PI / 2, 0, 0], 0x8c939c);
    for (let i = 0; i < 6; i++) add(new THREE.CylinderGeometry(.25, .25, 9, 6), [Math.cos(i * Math.PI / 3) * 5, 0, Math.sin(i * Math.PI / 3) * 5], [0, -i * Math.PI / 3, Math.PI / 2], 0x6d747c);
    add(new THREE.CylinderGeometry(1.6, 1.6, 4, 12), [0, 0, 0], [0, 0, 0], 0xa1a7ae);
    add(new THREE.CylinderGeometry(.7, .7, 34, 8), [0, -2, 0], [0, 0, 0], 0x767d86);
    add(new THREE.BoxGeometry(3.2, 3.2, 3.2), [0, -18, 0], [0, .4, 0], 0x5d636b);
    for (const s of [-1, 1]) { add(new THREE.BoxGeometry(16, .12, 4.5), [s * 9.5, -11, 0], [0, 0, 0], 0x23324a); add(new THREE.BoxGeometry(16, .12, 4.5), [s * 9.5, -14.5, 0], [0, 0, 0], 0x23324a);
      add(new THREE.BoxGeometry(.1, 6, 3), [s * 2.4, 9, 0], [0, 0, 0], 0xb9bec4); }
    add(new THREE.CylinderGeometry(2.4, 2.4, .6, 16), [0, 14, 0], [0, 0, 0], 0x8c939c);
    for (let i = 0; i < 24; i++) { const a = i / 24 * Math.PI * 2; add(new THREE.BoxGeometry(.5, .5, .5), [Math.cos(a) * 10, 1.1, Math.sin(a) * 10], [0, -a, 0], i % 6 ? 0xffd9a0 : 0x9fe6ff, lamps); }
    add(new THREE.BoxGeometry(.8, .8, .8), [0, -20, 0], [0, 0, 0], 0xff4a3a, lamps); add(new THREE.BoxGeometry(.8, .8, .8), [0, 15, 0], [0, 0, 0], 0x5cff9a, lamps);
    const merge = list => { const n = list.reduce((a, g) => a + g.attributes.position.count, 0), P = new Float32Array(n * 3), N = new Float32Array(n * 3), Cc = new Float32Array(n * 3); let o = 0;
      for (const g of list) { if (!g.attributes.normal) g.computeVertexNormals(); P.set(g.attributes.position.array, o * 3); N.set(g.attributes.normal.array, o * 3); Cc.set(g.attributes.color.array, o * 3); o += g.attributes.position.count; }
      const out = new THREE.BufferGeometry(); out.setAttribute('position', new THREE.BufferAttribute(P, 3)); out.setAttribute('normal', new THREE.BufferAttribute(N, 3)); out.setAttribute('color', new THREE.BufferAttribute(Cc, 3)); return out; };
    const station = new THREE.Group();
    station.add(new THREE.Mesh(merge(parts), new THREE.MeshLambertMaterial({ vertexColors: true, fog: false })), new THREE.Mesh(merge(lamps), new THREE.MeshBasicMaterial({ vertexColors: true, fog: false })));
    const sDir = (() => { const h = 70 * Math.PI / 180; return new THREE.Vector3(Math.sin(h), 0, -Math.cos(h)); })();
    station.position.copy(sDir).multiplyScalar(230); station.position.y = 16; station.rotation.set(.35, .6, .2); station.scale.setScalar(1.5);
    G.scene.add(station);
    let tris = 0; station.traverse(o => { if (o.isMesh) tris += o.geometry.attributes.position.count / 3; });

    // Slow motion: the station ring turns, the rocks tumble as a field, the planet's clouds drift (presentation only).
    const t1 = performance.now();
    (function spin(now) { requestAnimationFrame(spin); const t = now / 1000; station.children[0].rotation.y = station.children[1].rotation.y = t * .03; rockMeshes.forEach((m, i) => { m.rotation.y = t * .0015 * (i % 2 ? 1 : -1); }); planet.rotation.y = 1.1 + t * .002; })(0);

    const texBytes = 6 * skySize * skySize * 3 + (LOW ? 1024 * 512 : 2048 * 1024) * 4 * 1.33 + 512 * 256 * 4 * 1.33 + 128 * 128 * 4;
    return { hidden, skyMs: +(tSky - t0).toFixed(1), bakeMs: +(tBake - tSky).toFixed(1), totalMs: +(t1 - t0).toFixed(1),
      rocks: per.map(l => l.length), rockTris: per.reduce((a, l, k) => a + l.length * shapes[k].attributes.position.count / 3, 0), stationTris: tris,
      planetTris: planet.geometry.index.count / 3, texMB: +(texBytes / 1048576).toFixed(1), skySize };
  }, tier);
}

const HEADINGS = [0, 45, 90, 135, 180, 225, 270, 315], QUICK = !!process.env.QUICK;
// A. Desktop high tier, cockpit off (clean view) and on, before and after, 8 headings.
for (const cockpit of QUICK ? ['off'] : ['off', 'on']) for (const variant of QUICK ? ['concept'] : ['current', 'concept']) {
  const { ctx, page, errs } = await open({ width: 1280, height: 720 }, `&quality=high${cockpit === 'off' ? '&cockpit=off' : ''}`);
  if (variant === 'concept') report.bake.high = await inject(page, 'high');
  for (const h of HEADINGS) { const r = await pose(page, 0, 0, h); await page.screenshot({ path: `${OUT}/${variant}-${cockpit}-h${String(h).padStart(3, '0')}.png` }); report.views.push({ variant, cockpit, tier: 'high', h, ...r }); }
  if (variant === 'concept' && cockpit === 'off') {
    // Parallax check: the planet keeps its bearing and size from the arena edge (it follows the camera).
    for (const [x, z] of [[0, 0], [60, 0], [-50, -35]]) { await pose(page, x, z, 300); await page.screenshot({ path: `${OUT}/concept-planet-from-${x}_${z}.png` }); }
    await pose(page, 0, 0, 120); await page.screenshot({ path: `${OUT}/concept-belt-h120.png` });
    await pose(page, -20, 30, 70); await page.screenshot({ path: `${OUT}/concept-station-h070.png` });
  }
  if (errs.length) report.errors = (report.errors || []).concat(errs);
  await ctx.close();
}
if (!QUICK) {
// B. Phone landscape at the low tier (the iPhone XR baseline), cockpit on, 4 headings, before and after.
for (const variant of ['current', 'concept']) {
  const { ctx, page } = await open({ width: 896, height: 414 }, '&quality=low', { deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  if (variant === 'concept') report.bake.low = await inject(page, 'low');
  for (const h of [0, 90, 180, 270]) { const r = await pose(page, 0, 0, h); await page.screenshot({ path: `${OUT}/${variant}-phone-h${String(h).padStart(3, '0')}.png` }); report.views.push({ variant, cockpit: 'on', tier: 'low', h, ...r }); }
  await ctx.close();
}
// C. Relative frame cost in an iPhone-like page (896×414 at 2×, two cores, low tier, real-time autopilot flight).
//    Software rendering: only the RATIO between current and concept means anything, not the numbers.
for (const variant of ['current', 'concept', 'current', 'concept']) {
  const ctx = await browser.newContext({ viewport: { width: 896, height: 414 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true,
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1' });
  await ctx.addInitScript(() => { Object.defineProperty(navigator, 'hardwareConcurrency', { get: () => 2 }); });
  await ctx.route(/fonts\.(googleapis|gstatic)\.com/, r => r.fulfill({ body: '', contentType: 'text/css' }));
  const page = await ctx.newPage();
  await page.goto(URL + '?sortie=1&perf=1&autopilot=1&seed=4242&ship=viper&quality=low');
  await page.waitForFunction(() => window.__CD__ && window.__CD__.sortie && window.__CD__.sortie.cockpit, null, { timeout: 30000 });
  if (variant === 'concept') await inject(page, 'low');
  await page.evaluate(() => window.__CD__.sortie.launch());
  await sleep(2500);
  const r = await page.evaluate(() => new Promise(res => { const iv = []; let last = 0; const end = performance.now() + 10000; const R = window.__CD__.G.renderer;
    const f = t => { if (last) iv.push(t - last); last = t; if (t < end) requestAnimationFrame(f); else { const s = iv.slice().sort((a, b) => a - b), i = R.info.render;
      res({ frames: iv.length, avg: +(iv.reduce((a, b) => a + b, 0) / iv.length).toFixed(2), p50: +s[s.length >> 1].toFixed(1), p95: +s[Math.floor(s.length * .95)].toFixed(1), calls: i.calls, tris: i.triangles, dpr: R.getPixelRatio(), check: window.__CD__.sortie.perf().check }); } };
    requestAnimationFrame(f); }));
  report.perf.push({ variant, ...r });
  await ctx.close();
}
}
fs.writeFileSync(`${OUT}/concept-report.json`, JSON.stringify(report, null, 1));
await browser.close();
console.log(JSON.stringify({ bake: report.bake, perf: report.perf, errors: report.errors || [] }, null, 1));
