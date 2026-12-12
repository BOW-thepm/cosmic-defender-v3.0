// Phase 2.3b discovery: current-cockpit measurements and 3D cockpit CONCEPT previews.
// Injected into the running dev page only; the game source is not modified.
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
let pw; try { pw = require('playwright'); } catch { pw = require('/opt/node22/lib/node_modules/playwright'); }
import fs from 'fs';
const OUT = process.argv[2]; fs.mkdirSync(OUT, { recursive: true });
const URL = process.env.URL || 'http://127.0.0.1:5191/';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const browser = await pw.chromium.launch({ args: ['--use-gl=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist', '--enable-precise-memory-info'] });
const VPS = {
  desktop: { viewport: { width: 1280, height: 720 } },
  landscape: { viewport: { width: 844, height: 390 }, isMobile: true, hasTouch: true },
  portrait: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true },
};
const report = { runs: [] };

async function open(vp, ship) {
  const ctx = await browser.newContext(VPS[vp]);
  await ctx.route(/fonts\.(googleapis|gstatic)\.com/, r => r.fulfill({ body: '', contentType: 'text/css' }));
  const page = await ctx.newPage();
  const errs = []; page.on('pageerror', e => errs.push(e.message));
  await page.goto(URL + `?sortie=1&ship=${ship}`);
  await page.waitForFunction(() => window.__CD__ && window.__CD__.sortie, null, { timeout: 20000 });
  // Same scripted fight as S5: launch seed 31, turn onto the nearest enemy, until a good framing.
  const sample = await page.evaluate((ship) => {
    const C = window.__CD__, G = C.G; C.sortie.launch(31, C.SHIPS.findIndex(s => s.id === ship)); C.sortie.hold(true);
    const wrap = a => { a %= 2 * Math.PI; if (a > Math.PI) a -= 2 * Math.PI; if (a <= -Math.PI) a += 2 * Math.PI; return a; };
    for (let t = 0; t < 60 * 40; t++) {
      const S = G.sortie, sp = G.ship.pos, h = S.flight.heading;
      let best = null, bd = 1e9; for (const e of G.enemies) { const d = Math.hypot(e.pos.x - sp.x, e.pos.z - sp.z); if (d < bd) { bd = d; best = e; } }
      const inp = { mx: 0, my: 0, sx: 0, sy: 0, fire: false, taps: 0, spc: 0, sec: 0, dx: 0, dy: 0 };
      if (best) { const want = Math.atan2(best.pos.x - sp.x, -(best.pos.z - sp.z)), d = wrap(want - h) + .06; inp.mx = Math.max(-1, Math.min(1, d * 4)); inp.fire = Math.abs(d) < .1; }
      C.step(inp);
      if (t > 600 && G.kills >= 2 && best && bd > 12 && bd < 26 && Math.abs(wrap(Math.atan2(best.pos.x - sp.x, -(best.pos.z - sp.z)) - h)) < .15 && G.enemies.length >= 3) break;
    }
    return { tick: G.tick, enemies: G.enemies.length };
  }, ship);
  await sleep(500);
  return { ctx, page, errs, sample };
}

const info = page => page.evaluate(() => {
  const r = window.__CD__.renderer(), i = r.info;
  // One synchronous frame so the counters describe exactly what is on screen now.
  r.info.autoReset = true; r.render(window.__CD__.G.scene, window.__CD__.G.camera);
  const vis = [...document.querySelectorAll('.screen')].filter(s => !s.classList.contains('off') && getComputedStyle(s).display !== 'none' && getComputedStyle(s).visibility !== 'hidden' && +getComputedStyle(s).opacity > 0).map(s => s.id);
  return { calls: i.render.calls, tris: i.render.triangles, points: i.render.points, geometries: i.memory.geometries, textures: i.memory.textures, programs: i.programs ? i.programs.length : null,
    heapMB: performance.memory ? +(performance.memory.usedJSHeapSize / 1048576).toFixed(1) : null, visibleClassicScreens: vis, w: innerWidth, h: innerHeight, dpr: r.getPixelRatio() };
});

// Fraction of enemy and enemy-bullet sightings (over a scripted fight) that would fall behind a dash of a given height.
const occlusion = page => page.evaluate(async () => {
  const C = window.__CD__, G = C.G, cam = G.camera;
  const { cockpitPose, applyPose } = await import('/src/render/sortieCamera.js');
  C.sortie.launch(77, G.sel); C.sortie.hold(true);
  const wrap = a => { a %= 2 * Math.PI; if (a > Math.PI) a -= 2 * Math.PI; if (a <= -Math.PI) a += 2 * Math.PI; return a; };
  const fr = [.07, .12, .18, .24, .30], hidE = fr.map(() => 0), hidB = fr.map(() => 0); let nE = 0, nB = 0, minVis = 1e9;
  const sx = [.5, .6, .7, .8, .9], side = sx.map(() => 0);
  const v = new cam.position.constructor();
  for (let t = 0; t < 60 * 60; t++) {
    const S = G.sortie, sp = G.ship.pos, h = S.flight.heading;
    let best = null, bd = 1e9; for (const e of G.enemies) { const d = Math.hypot(e.pos.x - sp.x, e.pos.z - sp.z); if (d < bd) { bd = d; best = e; } }
    const inp = { mx: 0, my: 0, sx: 0, sy: 0, fire: false, taps: 0, spc: 0, sec: 0, dx: 0, dy: 0 };
    if (best) { const want = Math.atan2(best.pos.x - sp.x, -(best.pos.z - sp.z)), d = wrap(want - h) + .06; inp.mx = Math.max(-1, Math.min(1, d * 4)); inp.fire = Math.abs(d) < .1; }
    C.step(inp);
    if (G.over) break;
    if (t % 6) continue;
    applyPose(cam, cockpitPose({ x: sp.x, z: sp.z }, S.flight.heading)); cam.updateMatrixWorld(true);
    const test = (p, arr) => {
      v.set(p.x, p.y || 0, p.z).applyMatrix4(cam.matrixWorldInverse); if (v.z > -.05) return false;
      v.set(p.x, p.y || 0, p.z).project(cam); if (Math.abs(v.x) > 1 || Math.abs(v.y) > 1) return false;
      const yb = (1 - v.y) / 2; // 0 top .. 1 bottom
      fr.forEach((f, i) => { if (yb > 1 - f) arr[i]++; }); if (arr === hidE) sx.forEach((f, i) => { if (Math.abs(v.x) > f) side[i]++; }); return true;
    };
    for (const e of G.enemies) if (test(e.pos, hidE)) { nE++; minVis = Math.min(minVis, Math.hypot(e.pos.x - sp.x, e.pos.z - sp.z)); }
    for (const b of G.bullets) if (b.type === 'enemy' && test(b.pos, hidB)) nB++;
  }
  return { fractions: fr, sideFractions: sx, enemyBeyondX: side.map(x => +(x / Math.max(1, nE) * 100).toFixed(1)), enemySightings: nE, enemyHidden: hidE.map(x => +(x / Math.max(1, nE) * 100).toFixed(1)), bulletSightings: nB, bulletHidden: hidB.map(x => +(x / Math.max(1, nB) * 100).toFixed(1)), ticks: G.tick };
});

// ── The concept cockpit (proposal only) ──
async function injectConcept(page, ship, mode) {
  return page.evaluate(async ({ ship, mode }) => {
    const src = await (await fetch('/src/render/meshes/ships.js')).text();
    const THREE = await import(src.match(/from\s+["']([^"']*three[^"']*)["']/)[1]);
    const C = window.__CD__, G = C.G, cam = G.camera;
    const SPEC = {
      viper:   { frame: '#3a4a5c', trim: '#9fe6ff', accent: '#9fe6ff', struts: [.86], strutW: .035, bow: .045, dashH: .2, hood: .5, glass: 'bubble', disp: ['radar', 'target', 'weapons'], name: 'VIPER · INTERCEPTOR' },
      titan:   { frame: '#2c3440', trim: '#2fbfae', accent: '#2fbfae', struts: [.66, .93], strutW: .055, bow: .1, dashH: .24, hood: .7, glass: 'armour', disp: ['armour', 'battery', 'radar'], name: 'TITAN · HEAVY ASSAULT' },
      zeus:    { frame: '#334051', trim: '#4fd6a6', accent: '#4fd6a6', struts: [.6, .95], strutW: .026, bow: .06, dashH: .22, hood: .9, glass: 'bridge', disp: ['radar', 'mission', 'status'], name: 'ZEUS · COMMAND' },
      wraith:  { frame: '#1a1d24', trim: '#5c548c', accent: '#a99cf0', struts: [.8], strutW: .045, bow: .07, dashH: .15, hood: .35, glass: 'slit', disp: ['off', 'quiet', 'off'], name: 'WRAITH · STEALTH' },
      seraph:  { frame: '#3b3a48', trim: '#ff8ab8', accent: '#ffb0d0', struts: [.9], strutW: .025, bow: .035, dashH: .18, hood: .45, glass: 'bubble', disp: ['energy', 'nav', 'radar'], name: 'SERAPH · ADVANCED' },
      phantom: { frame: '#2a2f38', trim: '#f0a94a', accent: '#f0a94a', struts: [.64, .9], strutW: .03, bow: .05, dashH: .19, hood: .5, glass: 'facet', disp: ['radar', 'threat', 'contacts'], name: 'PHANTOM · RECON' },
      nova:    { frame: '#34303a', trim: '#ff8800', accent: '#ffb347', struts: [.84], strutW: .045, bow: .06, dashH: .21, hood: .6, glass: 'pod', disp: ['weapons', 'reactor', 'radar'], name: 'NOVA · EXPERIMENTAL' },
    }[ship];
    const D = 1.0, fov = cam.fov * Math.PI / 180, hh = Math.tan(fov / 2) * D, hw = hh * cam.aspect;
    const g = new THREE.Group(); g.name = 'conceptCockpit';
    const mat = c => new THREE.MeshStandardMaterial({ color: c, metalness: .35, roughness: .78, flatShading: true });
    const trimM = new THREE.MeshBasicMaterial({ color: new THREE.Color(SPEC.trim).multiplyScalar(.75), toneMapped: false });
    const frameM = mat(SPEC.frame), darkM = mat('#0d1218');
    const ext = (pts, depth, m) => { const s = new THREE.Shape(); pts.forEach(([x, y], i) => i ? s.lineTo(x, y) : s.moveTo(x, y)); s.closePath(); const mesh = new THREE.Mesh(new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: false }), m); mesh.userData.depth = depth; return mesh; };
    // Shapes are drawn in screen terms at depth D; scale each so its front face projects where it was drawn.
    const add = (m, z = -D) => { m.position.z = z; const front = -(z + (m.userData.depth || 0)); m.scale.set(front / D, front / D, 1); g.add(m); return m; };
    const full = mode === 'full', minimal = mode === 'minimal', helmet = mode === 'helmet';
    // Dash height (fraction of the screen) per mode.
    const dashH = full ? SPEC.dashH : minimal ? .07 : 0;
    const yDash = -hh + dashH * 2 * hh;
    // Canopy bow (top band) and struts.
    const bowY = hh - SPEC.bow * 2 * hh * (helmet ? .6 : 1);
    const bow = []; for (let i = 0; i <= 16; i++) { const x = -hw * 1.05 + i / 16 * hw * 2.1; bow.push([x, bowY + Math.pow(Math.abs(x / hw), 2) * hh * .06]); }
    add(ext([[-hw * 1.1, hh * 1.1], [hw * 1.1, hh * 1.1], ...bow.slice().reverse()], .05, frameM));
    add(ext(bow.map(([x, y]) => [x, y]).concat(bow.slice().reverse().map(([x, y]) => [x, y + .006])), .052, trimM));
    const yTop = bowY, yBot = helmet ? -hh * 1.05 : yDash;
    for (const sx of [-1, 1]) for (const f of (helmet ? SPEC.struts.slice(-1) : SPEC.struts)) {
      const xt = sx * hw * (helmet ? .955 : f), xb = helmet ? sx * hw * .985 : sx * hw * Math.min(1.06, f * (f > .8 ? 1.12 : 1.05) + .02);
      const w = SPEC.strutW * hw * (helmet ? .7 : 1);
      add(ext([[xt - w / 2, yTop + .01], [xt + w / 2, yTop + .01], [xb + w * .7, yBot], [xb - w * .7, yBot]], .06, frameM), -D + .005);
      add(ext([[xt + sx * w / 2, yTop], [xt + sx * w / 2 + sx * .004, yTop], [xb + sx * w * .7 + sx * .004, yBot], [xb + sx * w * .7, yBot]], .062, trimM), -D + .005);
    }
    // Outer side sills (the hull beside the pilot).
    for (const sx of [-1, 1]) add(ext([[sx * hw * 1.1, hh * 1.1], [sx * hw * (helmet ? .99 : .97), yTop], [sx * hw * (helmet ? 1.0 : .985), yBot], [sx * hw * 1.1, -hh * 1.1]], .05, frameM));
    if (SPEC.glass === 'armour' && !helmet) add(ext([[-hw * .25, yTop], [hw * .25, yTop], [hw * .2, yTop - hh * .035], [-hw * .2, yTop - hh * .035]], .05, frameM));
    let displays = [];
    if (dashH > 0) {
      // Dashboard panel with a glare-shield hood over the centre display.
      const hood = SPEC.hood * hw * .5, hoodH = full ? dashH * 2 * hh * .22 : .012;
      add(ext([[-hw * 1.1, -hh * 1.1], [hw * 1.1, -hh * 1.1], [hw * 1.1, yDash - .01], [hood * 1.25, yDash], [hood, yDash + hoodH], [-hood, yDash + hoodH], [-hood * 1.25, yDash], [-hw * 1.1, yDash - .01]], .08, darkM), -D - .02);
      add(ext([[hood, yDash + hoodH], [-hood, yDash + hoodH], [-hood, yDash + hoodH - .005], [hood, yDash + hoodH - .005]], .081, trimM), -D - .02);
      add(ext([[hw * 1.1, yDash - .01], [hood * 1.25, yDash], [hood, yDash + hoodH], [hood, yDash + hoodH - .004], [hood * 1.25, yDash - .004], [hw * 1.1, yDash - .014]], .081, trimM), -D - .02).scale.x = 1;
      add(ext([[-hw * 1.1, yDash - .01], [-hood * 1.25, yDash], [-hood, yDash + hoodH], [-hood, yDash + hoodH - .004], [-hood * 1.25, yDash - .004], [-hw * 1.1, yDash - .014]], .081, trimM), -D - .02);
      if (full) {
        const dh = dashH * 2 * hh * .62, dy = yDash - dashH * 2 * hh * .45;
        const slots = [[-hw * .52, hw * .36], [0, hw * .42], [hw * .52, hw * .36]];
        slots.forEach(([x, w], i) => {
          const kind = SPEC.disp[i]; const cv = document.createElement('canvas'); cv.width = 512; cv.height = Math.round(512 * dh / w);
          const tex = new THREE.CanvasTexture(cv);
          const m = new THREE.Mesh(new THREE.PlaneGeometry(w, dh), new THREE.MeshBasicMaterial({ map: tex, toneMapped: false }));
          const pz = -D + .065; m.position.set(x * -pz / D, dy * -pz / D, pz); m.scale.setScalar(-pz / D); g.add(m);
          const bez = add(ext([[x - w / 2 - .01, dy - dh / 2 - .01], [x + w / 2 + .01, dy - dh / 2 - .01], [x + w / 2 + .01, dy + dh / 2 + .01], [x - w / 2 - .01, dy + dh / 2 + .01]], .06, frameM), -D);
          displays.push({ kind, cv, tex });
        });
        // Annunciator lamps on the hood edge.
        for (let k = -2; k <= 2; k++) { const l = new THREE.Mesh(new THREE.BoxGeometry(.012, .006, .004), new THREE.MeshBasicMaterial({ color: k === 2 && G.shield < G.maxShield * .3 ? '#ff5a4f' : SPEC.accent, toneMapped: false })); l.position.set(k * hood * .3 * .93, (yDash + hoodH + .006) * .93, -D + .07); g.add(l); }
      }
    }
    // Paint the displays from the live state (concept content).
    const ICE = '#9fe6ff', AMB = '#f0a94a', DIM = 'rgba(159,230,255,.35)';
    const paint = ({ kind, cv, tex }) => {
      const c = cv.getContext('2d'), W = cv.width, H = cv.height, S = G.sortie, sp = G.ship.pos, h = S.flight.heading;
      c.fillStyle = kind === 'off' ? '#05070a' : '#04090f'; c.fillRect(0, 0, W, H);
      if (kind === 'off') { c.fillStyle = 'rgba(169,156,240,.18)'; c.font = '600 22px sans-serif'; c.fillText('— STANDBY —', W / 2 - 70, H / 2 + 8); tex.needsUpdate = true; return; }
      c.strokeStyle = SPEC.accent; c.globalAlpha = .5; c.strokeRect(4, 4, W - 8, H - 8); c.globalAlpha = 1;
      const title = t => { c.fillStyle = SPEC.accent; c.font = '700 22px sans-serif'; c.fillText(t, 16, 34); };
      const bar = (y, label, v, max, col) => { c.fillStyle = DIM; c.font = '600 18px sans-serif'; c.fillText(label, 16, y + 14); c.fillStyle = 'rgba(159,230,255,.12)'; c.fillRect(130, y, W - 220, 16); c.fillStyle = col; c.fillRect(130, y, (W - 220) * Math.max(0, v / max), 16); c.fillStyle = '#e6f1f7'; c.fillText(Math.ceil(v), W - 70, y + 14); };
      const radar = (cx, cy, R) => {
        c.strokeStyle = DIM; c.lineWidth = 2; for (const r of [R / 3, 2 * R / 3, R]) { c.beginPath(); c.arc(cx, cy, r, 0, 6.283); c.stroke(); }
        const cs = Math.cos(h), sn = Math.sin(h), k = R / 60;
        for (const e of G.enemies) { const dx = e.pos.x - sp.x, dz = e.pos.z - sp.z; let x = (dx * cs + dz * sn) * k, y = (-dx * sn + dz * cs) * k; const d = Math.hypot(x, y); if (d > R - 6) { x *= (R - 6) / d; y *= (R - 6) / d; } c.fillStyle = '#ff7a4a'; c.beginPath(); c.arc(cx + x, cy + y, 7, 0, 6.283); c.fill(); }
        c.fillStyle = ICE; c.beginPath(); c.moveTo(cx, cy - 10); c.lineTo(cx + 7, cy + 7); c.lineTo(cx - 7, cy + 7); c.fill();
      };
      switch (kind) {
        case 'radar': title('SENSORS · 60u'); radar(W / 2, H / 2 + 14, Math.min(W, H) / 2 - 40); break;
        case 'weapons': case 'battery': {
          title(kind === 'battery' ? 'QUAD CANNON BATTERY' : 'WEAPONS');
          const n = G.maxAmmo; for (let i = 0; i < n; i++) { c.fillStyle = i < G.ammo ? ICE : 'rgba(159,230,255,.12)'; c.fillRect(16 + i * ((W - 32) / n), 58, (W - 32) / n - 6, 26); }
          if (kind === 'battery') for (let i = 0; i < 4; i++) { c.strokeStyle = AMB; c.lineWidth = 3; c.strokeRect(30 + i * (W - 60) / 4, 104, (W - 60) / 4 - 18, H - 150); c.fillStyle = AMB; c.font = '600 18px sans-serif'; c.fillText('GUN ' + (i + 1), 42 + i * (W - 60) / 4, 136); }
          else { bar(110, 'ENERGY', G.energy, G.maxEnergy, AMB); bar(144, 'EMP', G.special || 0, 100, AMB); c.fillStyle = G.energy >= 30 ? AMB : DIM; c.font = '700 20px sans-serif'; c.fillText('HEAVY BOLT ' + (G.energy >= 30 ? 'READY' : '—'), 16, 200); }
          break; }
        case 'armour': {
          title('ARMOUR · SHIELD');
          c.strokeStyle = ICE; c.lineWidth = 3; const cx = W / 2, cy = H / 2 + 20, s = Math.min(W, H) / 4;
          c.beginPath(); c.moveTo(cx - s * 1.6, cy - s * .8); c.lineTo(cx + s * 1.6, cy - s * .8); c.lineTo(cx + s * 1.6, cy - s * .3); c.lineTo(cx + s * .6, cy - s * .2); c.lineTo(cx + s * .7, cy + s); c.lineTo(cx - s * .7, cy + s); c.lineTo(cx - s * .6, cy - s * .2); c.lineTo(cx - s * 1.6, cy - s * .3); c.closePath(); c.stroke();
          c.fillStyle = 'rgba(79,214,166,' + (.15 + .5 * G.hp / G.maxHp) + ')'; c.fill();
          c.strokeStyle = 'rgba(95,200,255,' + (.2 + .7 * G.shield / G.maxShield) + ')'; c.lineWidth = 5; c.beginPath(); c.ellipse(cx, cy, s * 2.1, s * 1.4, 0, 0, 6.283); c.stroke();
          c.fillStyle = '#e6f1f7'; c.font = '700 20px sans-serif'; c.fillText('HULL ' + Math.ceil(G.hp) + ' · SHIELD ' + Math.ceil(G.shield), 16, H - 18); break; }
        case 'mission': case 'nav': {
          title(kind === 'mission' ? 'MISSION · SECTOR MAP' : 'NAVIGATION');
          const cx = W / 2, cy = H / 2 + 16, R = Math.min(W * .45, H / 2 - 34), k = R / 70;
          c.strokeStyle = 'rgba(255,122,66,.6)'; c.lineWidth = 2; c.beginPath(); c.arc(cx, cy, R, 0, 6.283); c.stroke();
          c.strokeStyle = DIM; c.beginPath(); c.moveTo(cx - R, cy); c.lineTo(cx + R, cy); c.moveTo(cx, cy - R); c.lineTo(cx, cy + R); c.stroke();
          for (const e of G.enemies) { c.fillStyle = '#ff7a4a'; c.fillRect(cx + e.pos.x * k - 4, cy + e.pos.z * k - 4, 8, 8); }
          c.fillStyle = ICE; c.save(); c.translate(cx + sp.x * k, cy + sp.z * k); c.rotate(h); c.beginPath(); c.moveTo(0, -12); c.lineTo(8, 8); c.lineTo(-8, 8); c.fill(); c.restore();
          c.fillStyle = '#e6f1f7'; c.font = '600 18px sans-serif'; c.fillText('WAVE ' + G.wave + '  ·  ' + (G.eLeft + G.enemies.length) + ' HOSTILE  ·  HDG ' + String(Math.round(((h * 180 / Math.PI) % 360 + 360) % 360)).padStart(3, '0'), 16, H - 16);
          break; }
        case 'status': title('VESSEL STATUS'); bar(64, 'HULL', G.hp, G.maxHp, '#4fd6a6'); bar(100, 'SHIELD', G.shield, G.maxShield, '#5fc8ff'); bar(136, 'ENERGY', G.energy, G.maxEnergy, AMB); bar(172, 'EMP', G.special || 0, 100, AMB); break;
        case 'energy': title('ENERGY FLOW'); bar(64, 'SHIELD', G.shield, G.maxShield, '#5fc8ff'); bar(100, 'ENERGY', G.energy, G.maxEnergy, '#ffb0d0'); bar(136, 'HULL', G.hp, G.maxHp, '#4fd6a6'); break;
        case 'target': {
          title('TARGET'); let best = null, bd = 1e9; for (const e of G.enemies) { const d = Math.hypot(e.pos.x - sp.x, e.pos.z - sp.z); if (d < bd) { bd = d; best = e; } }
          c.fillStyle = '#e6f1f7'; c.font = '700 56px sans-serif'; c.fillText(best ? Math.round(bd) + 'u' : '—', 16, 110);
          c.font = '600 20px sans-serif'; c.fillStyle = DIM; c.fillText('RANGE · CLOSURE · LEAD', 16, 144);
          c.fillStyle = AMB; c.fillText(best ? 'TRACKING' : 'NO TARGET', 16, 180); break; }
        case 'threat': {
          title('THREAT AWARENESS · 360°'); const cx = W / 2, cy = H / 2 + 18, R = Math.min(W, H) / 2 - 40;
          c.strokeStyle = DIM; c.lineWidth = 10; c.beginPath(); c.arc(cx, cy, R, 0, 6.283); c.stroke();
          for (const e of G.enemies) { const rel = Math.atan2(e.pos.x - sp.x, -(e.pos.z - sp.z)) - h, d = Math.hypot(e.pos.x - sp.x, e.pos.z - sp.z); c.strokeStyle = d < 20 ? '#ff5a4f' : AMB; c.lineWidth = 12; c.beginPath(); c.arc(cx, cy, R, rel - Math.PI / 2 - .15, rel - Math.PI / 2 + .15); c.stroke(); }
          c.fillStyle = ICE; c.font = '700 30px sans-serif'; c.fillText(String(G.enemies.length), cx - 9, cy + 10); break; }
        case 'contacts': {
          title('CONTACTS'); const list = G.enemies.map(e => Math.hypot(e.pos.x - sp.x, e.pos.z - sp.z)).sort((a, b) => a - b).slice(0, 5);
          c.font = '600 20px sans-serif'; list.forEach((d, i) => { c.fillStyle = d < 20 ? '#ff5a4f' : '#e6f1f7'; c.fillText(`K-${i + 1}   ${Math.round(d)}u`, 16, 74 + i * 30); }); break; }
        case 'reactor': {
          title('TWIN CORE REACTOR'); const cy = H / 2 + 20, R = Math.min(W / 4, H / 2 - 40);
          for (const sx of [-1, 1]) { const cx = W / 2 + sx * R * 1.15; c.strokeStyle = 'rgba(255,179,71,.2)'; c.lineWidth = 14; c.beginPath(); c.arc(cx, cy, R * .85, 0, 6.283); c.stroke(); c.strokeStyle = '#ffb347'; c.beginPath(); c.arc(cx, cy, R * .85, -Math.PI / 2, -Math.PI / 2 + 6.283 * G.energy / G.maxEnergy); c.stroke(); }
          c.fillStyle = '#e6f1f7'; c.font = '700 22px sans-serif'; c.fillText(Math.ceil(G.energy) + '%', W / 2 - 22, cy + 8); break; }
        case 'quiet': {
          c.fillStyle = 'rgba(169,156,240,.85)'; c.font = '600 20px sans-serif'; c.fillText('SIGNATURE  LOW', 16, 34);
          c.fillStyle = 'rgba(169,156,240,.25)'; for (let i = 0; i < 10; i++) c.fillRect(16 + i * 24, 50, 18, 12); c.fillStyle = 'rgba(169,156,240,.85)'; for (let i = 0; i < 3; i++) c.fillRect(16 + i * 24, 50, 18, 12);
          c.font = '600 18px sans-serif'; c.fillText('HULL ' + Math.ceil(G.hp) + '   SH ' + Math.ceil(G.shield) + '   EN ' + Math.ceil(G.energy), 16, H - 20); break; }
      }
      tex.needsUpdate = true;
    };
    const t0 = performance.now(); displays.forEach(paint); const paintMs = performance.now() - t0;
    if (!cam.parent) G.scene.add(cam);
    cam.add(g);
    // The concept replaces the 2D canopy and (in the full layout) the DOM dashboard; the head-up symbology stays.
    document.querySelector('.sx-canopy').style.display = 'none';
    if (full) document.querySelector('.sx-dash').style.display = 'none';
    if (full) document.querySelector('.sx-tag').style.display = 'none';
    let tris = 0; g.traverse(o => { if (o.isMesh) tris += (o.geometry.index ? o.geometry.index.count : o.geometry.attributes.position.count) / 3; });
    const lab = document.createElement('div'); lab.textContent = 'CONCEPT PREVIEW · ' + SPEC.name + ' · ' + mode.toUpperCase() + ' · NOT IMPLEMENTED';
    Object.assign(lab.style, { position: 'fixed', left: '50%', top: helmet ? '24%' : '17%', transform: 'translateX(-50%)', zIndex: 99, font: (helmet ? '700 8px' : '700 11px') + ' sans-serif', letterSpacing: '.18em', color: '#f0a94a', background: 'rgba(0,0,0,.55)', padding: '3px 8px', whiteSpace: 'nowrap' });
    document.body.appendChild(lab);
    window.__concept = { g, displays, paint };
    return { cockpitTris: tris, cockpitMeshes: g.children.length, displays: displays.length, paintMs: +paintMs.toFixed(2) };
  }, { ship, mode });
}

// Repaint + upload cost of the displays (average over 60 repaints).
const displayCost = page => page.evaluate(() => {
  const k = window.__concept; if (!k || !k.displays.length) return null;
  const r = window.__CD__.renderer(); const t0 = performance.now();
  for (let i = 0; i < 60; i++) { k.displays.forEach(k.paint); r.render(window.__CD__.G.scene, window.__CD__.G.camera); }
  const withPaint = (performance.now() - t0) / 60;
  const t1 = performance.now(); for (let i = 0; i < 60; i++) r.render(window.__CD__.G.scene, window.__CD__.G.camera);
  return { frameWithRepaintMs: +withPaint.toFixed(2), frameOnlyMs: +((performance.now() - t1) / 60).toFixed(2), texKB: k.displays.reduce((s, d) => s + d.cv.width * d.cv.height * 4 / 1024, 0) };
});

const SHIPS = ['viper', 'titan', 'phantom', 'nova', 'wraith', 'zeus', 'seraph'];
const plan = [];
for (const vp of ['desktop', 'landscape', 'portrait']) plan.push({ vp, ship: 'viper', current: true });
for (const s of SHIPS) plan.push({ vp: 'desktop', ship: s, mode: 'full' });
for (const s of ['viper', 'zeus', 'wraith']) plan.push({ vp: 'landscape', ship: s, mode: 'minimal' });
for (const s of ['viper', 'titan']) plan.push({ vp: 'portrait', ship: s, mode: 'helmet' });

for (const p of plan) {
  const { ctx, page, errs, sample } = await open(p.vp, p.ship);
  const row = { ...p, sample, before: await info(page) };
  if (p.current) {
    await page.screenshot({ path: `${OUT}/current-${p.vp}.png` });
    row.occlusion = await occlusion(page);
  } else {
    row.concept = await injectConcept(page, p.ship, p.mode);
    await sleep(400);
    row.after = await info(page);
    row.cost = await displayCost(page);
    await page.screenshot({ path: `${OUT}/concept-${p.vp}-${p.ship}.png` });
  }
  row.errors = errs;
  report.runs.push(row);
  console.log(JSON.stringify({ vp: p.vp, ship: p.ship, mode: p.mode || 'current', calls: [row.before.calls, row.after && row.after.calls], tris: [row.before.tris, row.after && row.after.tris], concept: row.concept, cost: row.cost, screens: row.before.visibleClassicScreens, errs }));
  await ctx.close();
}
fs.writeFileSync(`${OUT}/measurements.json`, JSON.stringify(report, null, 1));
await browser.close();
