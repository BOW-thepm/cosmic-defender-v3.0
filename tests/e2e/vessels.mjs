// Phase 2.3a vessel tests (V1–V7): the redesigned player ships must keep the gameplay
// envelope, the model contract and the framing of every viewer, read as different
// shapes from several viewing angles, and leave the enemy and boss models untouched.
//
//   node tests/e2e/vessels.mjs              run the checks against the stored baseline
//   node tests/e2e/vessels.mjs --baseline   measure the current models and store them
//                                           (tests/e2e/baselines/vessels-baseline.json)
//   env VESSELS_ONLY=V2,V5                  run some groups only
//
// V1  envelope: posed like Classic (pitch -.32…-.24, bank ±.36) every vertex stays inside
//     the measured pre-2.3a limits (|x| ≤ 1.71, |y| ≤ 1.24, z -1.56…1.44)
// V2  Classic fit: the real model, driven into each clamped corner on the 15 responsive
//     viewports, reaches no further towards the screen edges than today's ships do there
//     (the two outward sides of the projected box within the union of the pre-2.3a boxes
//     + 2 px) and touches no HUD panel or touch control that none of them touched. The clamp uses a fixed 2.1 × .8 box (render/viewport.js), and the
//     pre-2.3a models already reach past it at some corners: the baseline records that.
// V3  shield: every model-space vertex lies inside the shield shell (2.15 × .95 × 1.75)
// V4  contract: 4 draw objects (hull first), the same engine counts, ≤ 1,200 triangles
// V5  silhouettes: black masks from six angles (top, side, front, front 3/4, rear 3/4 and
//     the Classic gameplay camera), centroid-aligned IoU for every pair of ships
// V6  framing: hangar viewer, menu showcase and list thumbnail keep the whole ship in
//     frame through their whole animation, at a size close to today's
// V7  enemies and boss: geometry hash identical to the baseline
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { VIEWPORTS, SHIP_AVOID, HUD_SELECTORS, TOUCH_SELECTORS } from './responsive.mjs';

const require = createRequire(import.meta.url);
let chromium;
try { ({ chromium } = require('playwright')); } catch { ({ chromium } = require('/opt/node22/lib/node_modules/playwright')); }

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const OUT = path.join(ROOT, 'tests/e2e/artifacts/vessels');
const BASE_FILE = path.join(ROOT, 'tests/e2e/baselines/vessels-baseline.json');
mkdirSync(OUT, { recursive: true });
const BASELINE = process.argv.includes('--baseline');
const ONLY = (process.env.VESSELS_ONLY || '').split(',').filter(Boolean);
const want = id => !ONLY.length || ONLY.includes(id);
const PORT = 5191, URL = `http://127.0.0.1:${PORT}/`;

// ── Limits ──
const ENVELOPE = { x: 1.71, y: 1.24, zMin: -1.56, zMax: 1.44, tol: .005 };
const SHIELD = { a: 2.15, b: .95, c: 1.75, max: 1.02 }; // (x/a)²+(y/b)²+(z/c)² ≤ max (today: up to 1.014, Seraph)
const ENGINES = { viper: 2, titan: 4, phantom: 2, nova: 2, wraith: 3, zeus: 3, seraph: 1 };
const MAX_TRIS = 1200;
const IOU_MAX = .75;                                     // no two ships this alike from any angle (today: .799)
const IOU_TARGETS = [                                    // the pairs 2.3a sets out to separate
  { a: 'titan', b: 'zeus', view: 'top', max: .50 },      // today .658
  { a: 'titan', b: 'zeus', view: 'side', max: .70 },     // today .799
  { a: 'titan', b: 'zeus', view: 'game', max: .62 },     // today .733
  { a: 'viper', b: 'wraith', view: 'side', max: .60 },   // today .733
];
const PX_TOL = 2;
const FRAME = { minFillRatio: .85 };                     // framing: no worse framed than the worst ship today; not much smaller

const results = [];
const record = (id, name, ok, detail = '') => {
  results.push({ id, name, status: ok ? 'PASS' : 'FAIL', detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${id} ${name}${detail ? ' — ' + detail : ''}`);
};
const sleep = ms => new Promise(r => setTimeout(r, ms));

// ── Dev server ──
async function up(u) { try { return (await fetch(u)).ok; } catch { return false; } }
let server = null;
if (!(await up(URL))) {
  server = spawn(process.execPath, [path.join(ROOT, 'node_modules/vite/bin/vite.js'), '--port', String(PORT), '--strictPort', '--host', '127.0.0.1'],
    { cwd: ROOT, stdio: 'ignore', env: { ...process.env, VITE_SORTIE: '' } });
  for (let i = 0; i < 200 && !(await up(URL)); i++) await sleep(100);
}
const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist'] });
const errors = [];

// In-page loader for the model modules (resolved by the dev server, like the game itself).
const LOAD = `async () => {
  if (window.__V__) return;
  const src = await (await fetch('/src/render/meshes/ships.js')).text();
  const THREE = await import(src.match(/from\\s+["']([^"']*three[^"']*)["']/)[1]);
  const ships = await import('/src/render/meshes/ships.js');
  const enemies = await import('/src/render/meshes/enemies.js');
  const { SHIPS } = await import('/src/data/ships.js');
  window.__V__ = { THREE, ships, enemies, SHIPS };
}`;

const page = await (await browser.newContext({ viewport: { width: 900, height: 700 } })).newPage();
page.on('pageerror', e => errors.push('models: ' + e.message));
await page.goto(URL); await page.waitForFunction(() => window.__CD__);
await page.evaluate(`(${LOAD})()`);

// ── Model measurements (V1, V3, V4, V5, V6, V7) in one pass ──
const M = await page.evaluate(() => {
  const { THREE, ships, enemies, SHIPS } = window.__V__;
  const v = new THREE.Vector3();
  const meshVerts = (g, fn) => { g.updateMatrixWorld(true); g.traverse(o => { if (!o.isMesh) return; const p = o.geometry.attributes.position; for (let k = 0; k < p.count; k++) fn(v.fromBufferAttribute(p, k).applyMatrix4(o.matrixWorld)); }); };

  // Silhouette masks: orthographic, black-on-white, rasterised on a 2D canvas (no GPU).
  const RES = 128, SPAN = 4.6;                          // pixels across ±2.3 world units
  const VIEWS = {
    top: { dir: [0, 1, 0], up: [0, 0, -1] },
    side: { dir: [1, 0, 0], up: [0, 1, 0] },
    front: { dir: [0, 0, -1], up: [0, 1, 0] },
    front34: { dir: [-.8, .6, -1], up: [0, 1, 0] },
    rear34: { dir: [.8, .5, 1.2], up: [0, 1, 0] },
    game: { dir: [0, 5, 9], up: [0, 1, 0], pitch: -.28 },  // Classic: camera behind and above, ship pitched
  };
  const cv = document.createElement('canvas'); cv.width = cv.height = RES;
  const cx = cv.getContext('2d', { willReadFrequently: true });
  function mask(g, view) {
    const cam = new THREE.OrthographicCamera(-SPAN / 2, SPAN / 2, SPAN / 2, -SPAN / 2, .1, 100);
    cam.position.set(...view.dir).normalize().multiplyScalar(20); cam.up.set(...view.up); cam.lookAt(0, 0, 0); cam.updateMatrixWorld(true);
    g.rotation.set(view.pitch || 0, 0, 0);
    cx.fillStyle = '#fff'; cx.fillRect(0, 0, RES, RES); cx.fillStyle = '#000';
    g.updateMatrixWorld(true);
    g.traverse(o => {
      if (!o.isMesh) return;
      const p = o.geometry.attributes.position, q = [];
      for (let k = 0; k < p.count; k++) { v.fromBufferAttribute(p, k).applyMatrix4(o.matrixWorld).project(cam); q.push([(v.x * .5 + .5) * RES, (-v.y * .5 + .5) * RES]); }
      cx.beginPath();
      for (let t = 0; t + 2 < q.length; t += 3) {
        // Same winding for every triangle, or front and back faces cancel under the non-zero rule.
        const [a, b, c] = [q[t], q[t + 1], q[t + 2]], cw = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]) > 0;
        cx.moveTo(...a); if (cw) { cx.lineTo(...b); cx.lineTo(...c); } else { cx.lineTo(...c); cx.lineTo(...b); } cx.closePath();
      }
      cx.fill('nonzero');
    });
    g.rotation.set(0, 0, 0);
    const d = cx.getImageData(0, 0, RES, RES).data, m = new Uint8Array(RES * RES);
    for (let i = 0; i < m.length; i++) m[i] = d[i * 4] < 128 ? 1 : 0;
    return m;
  }
  function iou(a, b) {                                   // centroid-aligned
    const c = m => { let sx = 0, sy = 0, n = 0; for (let i = 0; i < m.length; i++) if (m[i]) { sx += i % RES; sy += (i / RES) | 0; n++; } return [sx / n, sy / n, n]; };
    const [ax, ay] = c(a), [bx, by] = c(b), dx = Math.round(bx - ax), dy = Math.round(by - ay);
    let inter = 0, uni = 0;
    for (let y = 0; y < RES; y++) for (let x = 0; x < RES; x++) {
      const A = a[y * RES + x], xb = x + dx, yb = y + dy;
      const B = xb >= 0 && yb >= 0 && xb < RES && yb < RES ? b[yb * RES + xb] : 0;
      if (A && B) inter++; if (A || B) uni++;
    }
    return inter / Math.max(1, uni);
  }

  // Viewer framing (cameras and animation as in ui/shipSelect.js and ui/menuShowcase.js).
  const VIEWERS = {
    hangar: { fov: 44, pos: [0, 1.05, 3.25], look: [0, -.1, 0], aspects: [1.5, 2, 2.7], make: i => ships.createPreviewMesh(i),
      poses: t => ({ ry: t * Math.PI * 2, rx: 0, rz: 0, y: Math.sin(t * 6.283) * .1 }) },
    showcase: { fov: 34, pos: [0, 2.5, 6.6], look: [0, -.2, 0], aspects: [.8, 1.33, 2], make: i => ships.createPreviewMesh(i), wide: true,
      poses: t => ({ ry: .7 + .8 * Math.sin(t * 6.283), rx: .12, rz: .07 * Math.sin(t * 12.57), y: .09 * Math.sin(t * 6.283) }) },
    thumb: { fov: 50, pos: [0, 1.1, 3.1], look: [0, 0, 0], aspects: [54 / 44], make: i => ships.createThumbMesh(i),
      poses: t => ({ ry: t * Math.PI * 2, rx: 0, rz: 0, y: Math.sin(t * 6.283) * .06 }) },
  };
  function framing(i) {
    const out = {};
    for (const [name, V] of Object.entries(VIEWERS)) {
      const g = V.make(i); let maxNdc = 0, minHalf = Infinity, maxHalf = 0;
      for (const asp of V.aspects) {
        const fov = V.wide && asp < 1.3 ? 2 * Math.atan(Math.tan(17 * Math.PI / 180) * 1.3 / asp) * 180 / Math.PI : V.fov;
        const cam = new THREE.PerspectiveCamera(fov, asp, .1, 100); cam.position.set(...V.pos); cam.lookAt(...V.look); cam.updateMatrixWorld(true);
        for (let s = 0; s < 48; s++) {
          const P = V.poses(s / 48); g.rotation.set(P.rx, P.ry, P.rz); g.position.y = P.y;
          let x0 = 1e9, x1 = -1e9;
          meshVerts(g, w => { w.project(cam); maxNdc = Math.max(maxNdc, Math.abs(w.x), Math.abs(w.y)); x0 = Math.min(x0, w.x); x1 = Math.max(x1, w.x); });
          const half = (x1 - x0) / 2; minHalf = Math.min(minHalf, half); maxHalf = Math.max(maxHalf, half);
        }
      }
      out[name] = { maxNdc: +maxNdc.toFixed(3), maxHalf: +maxHalf.toFixed(3) };
    }
    return out;
  }

  const res = { ships: {}, masks: {}, enemies: {} };
  SHIPS.forEach((s, i) => {
    const g = ships.buildShip(i);
    // V1 envelope (posed) and V3 shield (model space)
    let mx = 0, my = 0, z0 = 0, z1 = 0, shield = 0;
    for (const rx of [-.32, -.28, -.24]) for (const rz of [-.36, -.18, 0, .18, .36]) {
      g.rotation.set(rx, 0, rz);
      meshVerts(g, w => { mx = Math.max(mx, Math.abs(w.x)); my = Math.max(my, Math.abs(w.y)); z0 = Math.min(z0, w.z); z1 = Math.max(z1, w.z); });
    }
    g.rotation.set(0, 0, 0);
    meshVerts(g, w => { shield = Math.max(shield, (w.x / 2.15) ** 2 + (w.y / .95) ** 2 + (w.z / 1.75) ** 2); });
    // V4 contract
    let tris = 0; g.traverse(o => { if (o.isMesh) tris += o.geometry.attributes.position.count / 3; });
    const kids = g.children.map(c => c.isPoints ? 'points' : c.material.type);
    res.ships[s.id] = { x: +mx.toFixed(3), y: +my.toFixed(3), zMin: +z0.toFixed(3), zMax: +z1.toFixed(3), shield: +shield.toFixed(3),
      tris, kids, engines: g.userData.engines.length, flare: !!g.userData.flare, livery: !!g.userData.livery, framing: framing(i) };
    res.masks[s.id] = Object.fromEntries(Object.entries(VIEWS).map(([k, view]) => [k, mask(g, view)]));
  });
  // V5 IoU matrices per view
  const ids = SHIPS.map(s => s.id);
  res.iou = {};
  for (const k of Object.keys(VIEWS)) {
    res.iou[k] = {};
    for (let a = 0; a < ids.length; a++) for (let b = a + 1; b < ids.length; b++) res.iou[k][`${ids[a]}-${ids[b]}`] = +iou(res.masks[ids[a]][k], res.masks[ids[b]][k]).toFixed(3);
  }
  // Mask images (one row per ship, one column per view) for the report.
  const W = RES, cols = Object.keys(VIEWS).length, sheet = document.createElement('canvas');
  sheet.width = cols * W; sheet.height = ids.length * W;
  const sc = sheet.getContext('2d'), img = sc.createImageData(W, W);
  ids.forEach((id, r) => Object.keys(VIEWS).forEach((k, c) => {
    const m = res.masks[id][k];
    for (let i = 0; i < m.length; i++) { const val = m[i] ? 20 : 238; img.data.set([val, val, val, 255], i * 4); }
    sc.putImageData(img, c * W, r * W);
  }));
  res.sheet = sheet.toDataURL('image/png');
  res.views = Object.keys(VIEWS);
  delete res.masks;
  // V7 enemy and boss geometry hash
  const hash = g => {
    let h = 2166136261 >>> 0; const mix = n => { h ^= n; h = Math.imul(h, 16777619) >>> 0; };
    g.traverse(o => {
      if (!o.geometry) return;
      mix(o.type.length); for (const ch of (o.material.type || '')) mix(ch.charCodeAt(0));
      for (const a of ['position', 'normal', 'color']) {
        const at = o.geometry.attributes[a]; if (!at) continue;
        for (let i = 0; i < at.array.length; i++) mix(Math.round(at.array[i] * 1e4) | 0);
      }
    });
    return h.toString(16);
  };
  for (let t = 0; t < 16; t++) { try { res.enemies['enemy' + t] = hash(enemies.createEnemyModel(t, .65)); } catch { break; } }
  res.enemies.boss = hash(enemies.createBossModel());
  return res;
});
writeFileSync(path.join(OUT, BASELINE ? 'silhouettes-baseline.png' : 'silhouettes.png'), Buffer.from(M.sheet.split(',')[1], 'base64'));
delete M.sheet;

// ── V2: the real model in Classic, in every clamped corner, on every responsive viewport ──
async function classicFit() {
  const out = [];
  for (const [vpName, w, h, phone] of VIEWPORTS) {
    const ctx = await browser.newContext({ viewport: { width: w, height: h }, ...(phone ? { isMobile: true, hasTouch: true } : {}) });
    const p = await ctx.newPage();
    p.on('pageerror', e => errors.push(`${vpName}: ${e.message}`));
    await p.addInitScript(() => { localStorage.setItem('cd_v3', JSON.stringify({ hiScore: 4321, totalKills: 77, bestWave: 3, settings: { controls: 'stick' } })); });
    await p.goto(URL); await p.waitForFunction(() => window.__CD__); await p.waitForTimeout(600);
    const n = await p.evaluate(() => window.__CD__.SHIPS.length);
    for (let i = 0; i < n; i++) {
      await p.evaluate(i => { const Q = window.__CD__; if (Q.G.ship) Q.quitGame(); Q.setSel(i); Q.startGame(); }, i);
      await p.waitForTimeout(700);
      for (const [cn, mx, my] of [['topLeft', -1, 1], ['topRight', 1, 1], ['bottomLeft', -1, -1], ['bottomRight', 1, -1]]) {
        await p.evaluate(([mx, my]) => {
          const Q = window.__CD__; Q.hold(true);
          for (let k = 0; k < 200 && Q.G.ship; k++) { Q.G.ship.hp = Math.max(Q.G.ship.hp || 0, 50); Q.step({ mx, my, sx: 0, sy: 0, fire: false, taps: 0, spc: 0, sec: 0, dx: 0, dy: 0 }); }
        }, [mx, my]);
        await p.waitForTimeout(450);                     // let the presentation camera and the ship pose settle
        const r = await p.evaluate(({ sel, avoid, touch, tol }) => {
          const Q = window.__CD__, G = Q.G;
          let mesh = null; G.scene.traverse(o => { if (!mesh && o.userData && o.userData.livery && o.visible) mesh = o; });
          if (!mesh || !G.ship) return { missing: true };
          const V = G.camera.position.constructor, v = new V();
          let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
          mesh.updateMatrixWorld(true);
          mesh.traverse(o => { if (!o.isMesh) return; const pa = o.geometry.attributes.position;
            for (let k = 0; k < pa.count; k++) { v.fromBufferAttribute(pa, k).applyMatrix4(o.matrixWorld).project(G.camera);
              const sx = (v.x * .5 + .5) * innerWidth, sy = (-v.y * .5 + .5) * innerHeight; x0 = Math.min(x0, sx); x1 = Math.max(x1, sx); y0 = Math.min(y0, sy); y1 = Math.max(y1, sy); } });
          const box = [x0, y0, x1, y1].map(Math.round), hits = [];
          const check = (name, s) => { const e = document.querySelector(s); if (!e) return; const b = e.getBoundingClientRect();
            if (!b.width || !b.height || getComputedStyle(e).display === 'none' || getComputedStyle(e).visibility === 'hidden') return;
            const ix = Math.min(box[2], b.right) - Math.max(box[0], b.left), iy = Math.min(box[3], b.bottom) - Math.max(box[1], b.top);
            if (ix > tol && iy > tol) hits.push(name); };
          avoid.forEach(k => check(k, sel[k])); Object.entries(touch).forEach(([k, s]) => check('touch-' + k, s));
          const onScreen = box[0] >= -tol && box[1] >= -tol && box[2] <= innerWidth + tol && box[3] <= innerHeight + tol;
          return { box, onScreen, hits, margin: Math.min(box[0], box[1], innerWidth - box[2], innerHeight - box[3]) };
        }, { sel: HUD_SELECTORS, avoid: SHIP_AVOID, touch: TOUCH_SELECTORS, tol: PX_TOL });
        out.push({ vp: vpName, ship: i, corner: cn, ...r });
      }
      await p.evaluate(() => window.__CD__.hold(false));
    }
    await ctx.close();
  }
  return out;
}

const fit = want('V2') ? await classicFit() : [];
const data = { ships: M.ships, iou: M.iou, enemies: M.enemies, views: M.views,
  fit: fit.map(f => ({ vp: f.vp, ship: f.ship, corner: f.corner, box: f.box, hits: f.hits || [], onScreen: !!f.onScreen, missing: !!f.missing, margin: f.margin })) };
writeFileSync(path.join(OUT, BASELINE ? 'measurements-baseline.json' : 'measurements.json'), JSON.stringify(data, null, 1));

if (BASELINE) {
  const old = existsSync(BASE_FILE) ? JSON.parse(readFileSync(BASE_FILE, 'utf8')) : {};
  writeFileSync(BASE_FILE, JSON.stringify({ note: 'Pre-2.3a vessel measurements (tests/e2e/vessels.mjs --baseline).', ...data,
    fit: data.fit.length ? data.fit : old.fit }, null, 1));
  console.log('baseline stored:', path.relative(ROOT, BASE_FILE));
  console.log('IoU (max per view):', Object.fromEntries(Object.entries(data.iou).map(([k, m]) => [k, Object.entries(m).sort((a, b) => b[1] - a[1]).slice(0, 3)])));
  console.log('corners off screen or on a HUD panel/touch control today:', data.fit.filter(f => !f.onScreen || f.hits.length).length, '/', data.fit.length);
} else {
  if (!existsSync(BASE_FILE)) { console.error('No baseline: run with --baseline on the pre-2.3a models first.'); process.exit(2); }
  const B = JSON.parse(readFileSync(BASE_FILE, 'utf8'));
  const S = M.ships, ids = Object.keys(S);

  if (want('V1')) {
    const bad = ids.filter(id => { const s = S[id]; return s.x > ENVELOPE.x + ENVELOPE.tol || s.y > ENVELOPE.y + ENVELOPE.tol || s.zMin < ENVELOPE.zMin - ENVELOPE.tol || s.zMax > ENVELOPE.zMax + ENVELOPE.tol; });
    record('V1', 'posed envelope within the pre-2.3a limits', !bad.length, bad.length ? bad.map(id => `${id} ${JSON.stringify([S[id].x, S[id].y, S[id].zMin, S[id].zMax])}`).join('; ')
      : `max |x| ${Math.max(...ids.map(i => S[i].x))}, |y| ${Math.max(...ids.map(i => S[i].y))}, z ${Math.min(...ids.map(i => S[i].zMin))}…${Math.max(...ids.map(i => S[i].zMax))}`);
  }
  if (want('V2')) {
    // Per viewport and corner: the union of the pre-2.3a boxes and HUD hits over all ships.
    const allow = {};
    for (const f of B.fit) {
      const k = `${f.vp}/${f.corner}`, a = allow[k] || (allow[k] = { box: [1e9, 1e9, -1e9, -1e9], hits: new Set() });
      a.box = [Math.min(a.box[0], f.box[0]), Math.min(a.box[1], f.box[1]), Math.max(a.box[2], f.box[2]), Math.max(a.box[3], f.box[3])];
      f.hits.forEach(h => a.hits.add(h));
    }
    const bad = []; let inward = 0;
    for (const f of data.fit) {
      const a = allow[`${f.vp}/${f.corner}`];
      if (f.missing || !a) { bad.push(`${f.vp} ship${f.ship} ${f.corner} not measured`); continue; }
      // Only the two sides facing the corner's screen edges can push the ship off screen; growth
      // towards the middle of the screen is open play area (HUD and touch contact is checked below).
      const out = { topLeft: [0, 1], topRight: [2, 1], bottomLeft: [0, 3], bottomRight: [2, 3] }[f.corner];
      const over = [a.box[0] - f.box[0], a.box[1] - f.box[1], f.box[2] - a.box[2], f.box[3] - a.box[3]].map((v, i) => out.includes(i) ? Math.max(0, v) : 0);
      inward = Math.max(inward, ...[a.box[0] - f.box[0], a.box[1] - f.box[1], f.box[2] - a.box[2], f.box[3] - a.box[3]].filter((v, i) => !out.includes(i)));
      const newHits = f.hits.filter(h => !a.hits.has(h));
      if (Math.max(...over) > PX_TOL || newHits.length) bad.push(`${f.vp} ship${f.ship} ${f.corner} +${Math.max(...over)}px ${newHits.join(',')}`);
    }
    const same = data.fit.filter(f => !f.onScreen || f.hits.length).length, before = B.fit.filter(f => !f.onScreen || f.hits.length).length;
    record('V2', `Classic corners: no ship reaches further towards the edges or onto more HUD than today's ships (${data.fit.length} checks: 15 viewports × 7 ships × 4 corners)`, !bad.length && data.fit.length === B.fit.length,
      bad.length ? bad.slice(0, 8).join('; ') : `corners past the screen edge or on a HUD panel/touch control: ${same} now, ${before} before 2.3a (pre-existing; the clamp box is 2.1 × .8); largest growth towards the screen centre ${inward}px`);
  }
  if (want('V3')) {
    const bad = ids.filter(id => S[id].shield > SHIELD.max);
    record('V3', 'model inside the shield shell', !bad.length, ids.map(id => `${id} ${S[id].shield}`).join(', '));
  }
  if (want('V4')) {
    const bad = ids.filter(id => { const s = S[id]; return s.kids.length !== 4 || s.kids[0] !== 'MeshStandardMaterial' || s.kids[3] !== 'points' || s.engines !== ENGINES[id] || s.tris > MAX_TRIS || !s.flare || !s.livery; });
    record('V4', 'contract: 4 draw objects, hull first, engine counts, ≤ 1,200 triangles', !bad.length, ids.map(id => `${id} ${S[id].tris}t/${S[id].engines}e`).join(', ') + (bad.length ? ' — bad: ' + bad.join(',') : ''));
  }
  if (want('V5')) {
    const over = [];
    for (const [k, m] of Object.entries(data.iou)) for (const [pair, val] of Object.entries(m)) if (val > IOU_MAX) over.push(`${k} ${pair} ${val}`);
    record('V5a', `silhouettes: every pair ≤ ${IOU_MAX} IoU in all ${data.views.length} views`, !over.length, over.length ? over.join('; ')
      : Object.entries(data.iou).map(([k, m]) => `${k} max ${Math.max(...Object.values(m))}`).join(', '));
    for (const t of IOU_TARGETS) {
      const now = data.iou[t.view][`${t.a}-${t.b}`] ?? data.iou[t.view][`${t.b}-${t.a}`];
      const was = B.iou[t.view][`${t.a}-${t.b}`] ?? B.iou[t.view][`${t.b}-${t.a}`];
      record('V5b', `${t.a}–${t.b} ${t.view} silhouette separated (≤ ${t.max}, was ${was})`, now <= t.max && now < was, `now ${now}`);
    }
    const worse = [];
    for (const [k, m] of Object.entries(data.iou)) for (const [pair, val] of Object.entries(m)) { const was = B.iou[k][pair]; if (was < .7 && val > Math.max(was + .1, .7)) worse.push(`${k} ${pair} ${was}→${val}`); }
    record('V5c', 'no pair became markedly more alike (+.10 and over .70)', !worse.length, worse.join('; '));
  }
  if (want('V6')) {
    const bad = [];
    for (const id of ids) for (const [v, f] of Object.entries(S[id].framing)) {
      const b = B.ships[id].framing[v], worst = Math.max(1, ...Object.values(B.ships).map(x => x.framing[v].maxNdc));
      if (f.maxNdc > worst + .01) bad.push(`${id} ${v} past the frame (${f.maxNdc}, worst today ${worst})`);
      if (f.maxHalf < b.maxHalf * FRAME.minFillRatio) bad.push(`${id} ${v} smaller (${f.maxHalf} vs ${b.maxHalf})`);
    }
    record('V6', 'hangar, menu showcase and thumbnail framing (whole turntable, several aspects)', !bad.length, bad.length ? bad.join('; ')
      : ids.map(id => `${id} ${Object.values(S[id].framing).map(f => f.maxNdc).join('/')}`).join(', '));
  }
  if (want('V7')) {
    const diff = Object.keys(B.enemies).filter(k => B.enemies[k] !== M.enemies[k]);
    record('V7', `enemy and boss geometry unchanged (${Object.keys(B.enemies).length} models)`, !diff.length && Object.keys(M.enemies).length === Object.keys(B.enemies).length, diff.join(', '));
  }
  record('VE', 'no page errors', !errors.length, errors.slice(0, 5).join('; '));
  writeFileSync(path.join(OUT, 'results.json'), JSON.stringify(results, null, 1));
  const fails = results.filter(r => r.status === 'FAIL').length;
  console.log(`\n${results.length - fails}/${results.length} passed`);
  process.exitCode = fails ? 1 : 0;
}
await browser.close();
if (server) server.kill();
