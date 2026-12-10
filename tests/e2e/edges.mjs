// T28: the ship at the screen edges and corners, with every movement input.
//
// Phase 1 kept the ship on screen by moving it along a camera ray to the clamped screen
// point. With the angled camera that ray is not level, so holding against a side edge made
// the ship sink (about 4 world units in 8 s) and holding against the top or bottom pushed
// it sideways. The clamp now changes only the axis that is out of bounds.
//
// For each viewport, input and direction (4 edges, 4 corners) the ship starts at the
// centre, is driven into the edge and held there, then:
//   T28a  edges: the axis along the edge does not drift while the ship is held there
//   T28b  corners: the ship comes to rest in the corner (no creep)
//   T28c  the whole ship stays on screen and clear of the HUD panels and touch controls
//   T28d  collisions still work at the edge (an enemy on the ship damages it and is removed)
// Inputs: keyboard (all viewports), virtual joystick and drag-to-steer (phone viewports).
import { SHIP_HALF, SHIP_AVOID, TOUCH_SELECTORS, HUD_SELECTORS } from './responsive.mjs';

const DIRS = {
  left: [-1, 0], right: [1, 0], up: [0, 1], down: [0, -1],
  upLeft: [-1, 1], upRight: [1, 1], downLeft: [-1, -1], downRight: [1, -1],
};
const KEYS = { '-1,0': ['ArrowLeft'], '1,0': ['ArrowRight'], '0,1': ['ArrowUp'], '0,-1': ['ArrowDown'] };
const keysFor = ([x, y]) => [...(x ? KEYS[`${x},0`] : []), ...(y ? KEYS[`0,${y}`] : [])];

const VIEWPORTS = [
  { name: 'desktop-1280x800', w: 1280, h: 800, touch: false, inputs: ['keyboard'] },
  { name: 'phone-landscape-844x390', w: 844, h: 390, touch: true, inputs: ['keyboard', 'joystick', 'drag'] },
  { name: 'phone-portrait-390x844', w: 390, h: 844, touch: true, inputs: ['keyboard', 'joystick', 'drag'] },
];

// Phases are measured in game ticks (1/60 s of play), not wall-clock time: on a loaded
// machine the game deliberately runs slower (at most 5 ticks per frame), and the test
// must still give the ship the same amount of play to reach the edge and stay there.
const DRIVE_TICKS = 132;    // 2.2 s of play: drive from the centre into the edge
const HOLD_TICKS = 144;     // 2.4 s of play: keep pushing; the ship must not move along the edge
const POLL_MS = 100;
const WALL_LIMIT_MS = 60000; // safety net for one direction
const DRIFT_LIMIT = 0.05;   // world units allowed along the edge while held (Phase 1: ~1.2 in 2.4 s)

export async function runEdges({ browser, url, prep, log = () => {}, only = null }) {
  const runs = [], errors = [];
  for (const vp of VIEWPORTS) {
    for (const input of vp.inputs) {
      if (only && !only.some(o => `${vp.name}/${input}`.includes(o))) continue;
      const ctx = await browser.newContext({ viewport: { width: vp.w, height: vp.h }, ...(vp.touch ? { isMobile: true, hasTouch: true } : {}) });
      const p = await ctx.newPage();
      p.on('pageerror', e => errors.push(`${vp.name}/${input}: ${e.message}`));
      if (prep) await prep(p);
      const controls = input === 'drag' ? 'drag' : 'stick';
      await p.addInitScript(c => { localStorage.setItem('cd_v3', JSON.stringify({ hiScore: 4321, totalKills: 77, bestWave: 3, settings: { controls: c } })); }, controls);
      await p.goto(url); await p.waitForTimeout(1000);
      await p.evaluate(() => { const Q = window.__CD__; Q.setSel(0); Q.startGame(); });
      await p.waitForTimeout(800);
      const cdp = vp.touch ? await ctx.newCDPSession(p) : null;
      const touch = (type, touchPoints) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints });
      const stick = vp.touch ? await p.evaluate(() => { const r = document.getElementById('tc-stick').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2, r.width / 2]; }) : null;

      for (const [dir, d] of Object.entries(DIRS)) {
        // Fresh, safe start at the centre: full health, no enemies or shots near the ship.
        await p.evaluate(() => {
          const Q = window.__CD__, G = Q.G;
          if (G.lvlUp) { const b = document.querySelector('[data-upgrade]'); if (b) b.click(); }
          G.hp = G.maxHp; G.shield = 0; G.enemies.slice().forEach(e => { Q.posOf(e).set(0, 0, -200); });
          G.bullets.forEach(b => { if (b.enemy) Q.posOf(b).set(0, 0, -400); });
          Q.posOf(G.ship).set(0, 0, 5);
        });
        // Desktop: rest the mouse at the centre of the screen. The game nudges the ship toward the
        // pointer by design; a pointer left at (0, 0) would steer the ship to the top-left corner.
        if (!vp.touch) await p.mouse.move(vp.w / 2, vp.h / 2);
        await p.waitForTimeout(400);
        const moved0 = await p.evaluate(() => window.__CD__.clampStats.moved);
        const samples = [];
        const read = () => p.evaluate(() => { const Q = window.__CD__, s = Q.posOf(Q.G.ship); return [s.x, s.y, Q.G.tick]; });
        const t0 = (await read())[2], driveEnd = t0 + DRIVE_TICKS, end = driveEnd + HOLD_TICKS, wall = Date.now() + WALL_LIMIT_MS;
        // Poll; keep one sample per 12 ticks of the hold phase. Returns false once the hold is over.
        let lastTick = -1e9;
        const poll = async () => {
          const [x, y, t] = await read();
          if (t >= driveEnd && t - lastTick >= 12) { samples.push([x, y, t]); lastTick = t; }
          return t < end && Date.now() < wall;
        };

        if (input === 'keyboard') {
          for (const k of keysFor(d)) await p.keyboard.down(k);
          while (await poll()) await p.waitForTimeout(POLL_MS);
          for (const k of keysFor(d)) await p.keyboard.up(k);
        } else if (input === 'joystick') {
          const [cx, cy, r] = stick, len = Math.hypot(d[0], d[1]);
          const tx = cx + d[0] / len * r * .9, ty = cy - d[1] / len * r * .9;
          await touch('touchStart', [{ x: cx, y: cy, id: 1 }]);
          for (let i = 1; i <= 5; i++) { await touch('touchMove', [{ x: cx + (tx - cx) * i / 5, y: cy + (ty - cy) * i / 5, id: 1 }]); await p.waitForTimeout(20); }
          while (await poll()) await p.waitForTimeout(POLL_MS);
          await touch('touchEnd', []);
        } else {
          // Drag-to-steer moves the ship only while the finger moves: swipe repeatedly toward
          // the edge (pure horizontal / vertical strokes for the edges), about 3 world units a
          // swipe (one screen height maps to 16 world units).
          const len = vp.h * 3 / 16;
          const sx = vp.w * (d[0] > 0 ? .25 : d[0] < 0 ? .65 : .45), sy = vp.h * (d[1] > 0 ? .55 : d[1] < 0 ? .3 : .45);
          const lx = d[0] * len, ly = -d[1] * len;
          const stroke = async () => {
            await touch('touchStart', [{ x: sx, y: sy, id: 3 }]);
            for (let i = 1; i <= 6; i++) { await touch('touchMove', [{ x: sx + lx * i / 6, y: sy + ly * i / 6, id: 3 }]); await p.waitForTimeout(25); }
            await touch('touchEnd', []);
          };
          // Drag moves the ship by finger distance, not by time: swipe until the ship is at the
          // edge (or 12 swipes), then 4 more swipes into it, sampling after each.
          const atEdge = () => p.evaluate(({ m0, d }) => {
            const Q = window.__CD__, s = Q.posOf(Q.G.ship);
            return Q.clampStats.moved > m0 || (d[0] && Math.abs(s.x) >= 12 - 1e-6) || (d[1] && (s.y <= -5 + 1e-6 || s.y >= 6.5 - 1e-6));
          }, { m0: moved0, d });
          for (let i = 0; i < 12 && !(await atEdge()); i++) await stroke();
          for (let i = 0; i < 4; i++) { await stroke(); const [x, y, t] = await read(); samples.push([x, y, t]); }
        }

        const after = await p.evaluate(({ half, sel, avoid, touchSel, tol }) => {
          const Q = window.__CD__, G = Q.G, s = Q.posOf(G.ship), V = s.constructor;
          const pts = [[-half.w, 0], [half.w, 0], [0, -half.h], [0, half.h]].map(([dx, dy]) => {
            const v = new V(s.x + dx, s.y + dy, s.z).project(G.camera);
            return [(v.x * .5 + .5) * innerWidth, (-v.y * .5 + .5) * innerHeight];
          });
          const box = [Math.min(...pts.map(q => q[0])), Math.min(...pts.map(q => q[1])), Math.max(...pts.map(q => q[0])), Math.max(...pts.map(q => q[1]))].map(Math.round);
          const hits = [];
          const check = (name, q) => {
            const e = document.querySelector(q); if (!e) return;
            const b = e.getBoundingClientRect(); if (!b.width || !b.height || getComputedStyle(e).display === 'none') return;
            const ix = Math.min(box[2], b.right) - Math.max(box[0], b.left), iy = Math.min(box[3], b.bottom) - Math.max(box[1], b.top);
            if (ix > tol && iy > tol) hits.push(name);
          };
          avoid.forEach(k => check(k, sel[k]));
          Object.entries(touchSel).forEach(([k, q]) => check('touch-' + k, q));
          // Is the ship resting on a measured HUD/control zone (the clamp keeps it 6 px clear)?
          const z = Q.measureSafeZones(); let zone = null;
          if (z) {
            let top = 6, bottom = innerHeight - 6;
            for (const b of z.top) if (b.right > box[0] && b.left < box[2]) top = Math.max(top, b.bottom + 6);
            for (const b of z.bottom) if (b.right > box[0] && b.left < box[2]) bottom = Math.min(bottom, b.top - 6);
            zone = { top: Math.round(top), bottom: Math.round(bottom), onTop: Math.abs(box[1] - top) <= 2 && top > 6, onBottom: Math.abs(box[3] - bottom) <= 2 && bottom < innerHeight - 6 };
          }
          const atLimit = { x: Math.abs(s.x) >= 12 - 1e-6, y: s.y <= -5 + 1e-6 || s.y >= 6.5 - 1e-6 };
          // Collision at the edge: an enemy placed on the ship damages it and is removed.
          G.shield = 0; G.hp = G.maxHp;
          const n0 = G.enemies.length; Q.spawnEnemy(false); const e = G.enemies[G.enemies.length - 1];
          let collision = null;
          if (G.enemies.length > n0) {
            Q.posOf(e).copy(s); const hp0 = G.hp; Q.runTicks(1);
            collision = { removed: !G.enemies.includes(e), damage: +(hp0 - G.hp).toFixed(2) };
          }
          return { box, onScreen: box[0] >= 0 && box[1] >= 0 && box[2] <= innerWidth && box[3] <= innerHeight, hits, collision, zone, atLimit, moved: Q.clampStats.moved, pos: [+s.x.toFixed(3), +s.y.toFixed(3)] };
        }, { half: SHIP_HALF, sel: HUD_SELECTORS, avoid: SHIP_AVOID, touchSel: TOUCH_SELECTORS, tol: 2 });

        const corner = d[0] !== 0 && d[1] !== 0;
        // Judge rest over the second half of the hold (the first samples may still be arriving).
        const rest = samples.slice(Math.floor(samples.length / 2));
        const xs = rest.map(q => q[0]), ys = rest.map(q => q[1]);
        const range = a => a.length ? Math.max(...a) - Math.min(...a) : Infinity;
        // Edge: the axis along the edge must stay put. Corner: both axes at rest.
        const drift = corner ? Math.max(range(xs), range(ys)) : (d[0] ? range(ys) : range(xs));
        // Reached the edge: the on-screen clamp pushed back, or the world limit (x ±12, y −5..6.5) stopped it first.
        const pushed = after.moved > moved0 || (d[0] && after.atLimit.x) || (d[1] && after.atLimit.y);
        // Edges: the ship starts at (0, 0) and is pushed along one axis, so the other axis must
        // still be 0, unless the ship rests against a HUD panel or touch control in that column.
        const along = corner ? 0 : Math.abs(d[0] ? after.pos[1] : after.pos[0]);
        const zoneHeld = !!after.zone && (after.zone.onTop || after.zone.onBottom);
        const run = {
          vp: vp.name, input, dir, corner, pushed, samples: samples.length,
          drift: +drift.toFixed(4), along: +along.toFixed(3), zoneHeld, trace: samples.map(q => [+q[0].toFixed(3), +q[1].toFixed(3), q[2]]),
          pos: after.pos, onScreen: after.onScreen, hits: after.hits, zone: after.zone, collision: after.collision,
        };
        run.okDrift = pushed && drift <= DRIFT_LIMIT && (corner || along <= 0.01 || zoneHeld);
        run.okView = after.onScreen && after.hits.length === 0;
        run.okHit = !!after.collision && after.collision.removed && after.collision.damage > 0;
        runs.push(run);
        log(`  ${vp.name} ${input.padEnd(8)} ${dir.padEnd(9)} drift ${run.drift.toFixed(3)} along ${run.along}${zoneHeld ? ' (zone)' : ''} pos ${after.pos.join(',')} pushed ${pushed} view ${run.okView} hit ${run.okHit}`);
      }
      await ctx.close();
    }
  }
  const rows = [];
  const row = (id, name, list, ok) => {
    const bad = list.filter(r => !ok(r));
    rows.push({ id, name, status: bad.length || errors.length ? 'FAIL' : 'PASS', detail: `${list.length - bad.length}/${list.length} ok` + (bad.length ? '; failing: ' + JSON.stringify(bad.slice(0, 6)) : '') + (errors.length ? '; page errors: ' + errors.slice(0, 3).join(' | ') : '') });
  };
  const edges = runs.filter(r => !r.corner), corners = runs.filter(r => r.corner);
  row('T28a', `Edges: ship keeps its position along the edge while held (keyboard, joystick, drag; ${new Set(runs.map(r => r.vp)).size} viewports)`, edges, r => r.okDrift);
  row('T28b', 'Corners: ship comes to rest in each corner', corners, r => r.okDrift);
  row('T28c', 'Edges and corners: whole ship on screen, clear of HUD and touch controls', runs, r => r.okView);
  row('T28d', 'Edges and corners: enemy contact still damages the ship', runs, r => r.okHit);
  return { rows, runs, errors };
}

// ── Standalone: node tests/e2e/edges.mjs [distDir]  (serves dist/ on port 4181) ──
if (process.argv[1] && process.argv[1].endsWith('edges.mjs')) {
  const { createRequire } = await import('node:module');
  const { spawn } = await import('node:child_process');
  const { fileURLToPath } = await import('node:url');
  const { writeFileSync, mkdirSync } = await import('node:fs');
  const path = (await import('node:path')).default;
  const require = createRequire(import.meta.url);
  let chromium; try { ({ chromium } = require('playwright')); } catch { ({ chromium } = require('/opt/node22/lib/node_modules/playwright')); }
  const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
  const dist = process.argv[2] ? path.resolve(process.argv[2]) : path.join(ROOT, 'dist');
  const srv = spawn('python3', ['-m', 'http.server', '4181', '--bind', '127.0.0.1'], { cwd: dist, stdio: 'ignore' });
  await new Promise(r => setTimeout(r, 800));
  const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist'] });
  const prep = async p => { await p.route(/fonts\.(googleapis|gstatic)\.com/, r => r.fulfill({ body: '', contentType: 'text/css' })); };
  try {
    const res = await runEdges({ browser, url: 'http://127.0.0.1:4181/', prep, log: console.log, only: process.env.EDGE_ONLY ? process.env.EDGE_ONLY.split(',') : null });
    for (const r of res.rows) console.log(`${r.status.padEnd(5)} ${r.id} ${r.name} — ${r.detail}`);
    const out = path.join(ROOT, 'tests/e2e/artifacts/edges'); mkdirSync(out, { recursive: true });
    writeFileSync(path.join(out, process.env.EDGES_OUT || 'edges.json'), JSON.stringify(res, null, 2));
  } finally { await browser.close(); srv.kill(); }
}
