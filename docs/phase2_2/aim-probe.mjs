// Phase 2.2 assessment: reproducible aiming / hit-registration measurements.
// Read-only: drives the running game through window.__CD__ and changes no source.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
let chromium; try { ({ chromium } = require('playwright')); } catch { ({ chromium } = require('/opt/node22/lib/node_modules/playwright')); }
// Run against a dev server: npx vite --port 5199, then node docs/phase2_2/aim-probe.mjs
const URL = process.env.U || 'http://localhost:5199/?quality=low';
const b = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist'] });
const out = {};
for (const [name, w, h, m] of [['desktop', 1920, 1080, false], ['portrait', 390, 844, true], ['landscape', 844, 390, true]]) {
  const p = await b.newPage({ viewport: { width: w, height: h }, isMobile: m, hasTouch: m });
  await p.goto(URL); await p.waitForFunction(() => window.__CD__);
  await p.evaluate(() => { const C = window.__CD__; C.seedNextRun(12345); C.startGame(); });
  await p.waitForTimeout(500);
  out[name] = await p.evaluate(({ full }) => {
    const C = window.__CD__, G = C.G;
    C.hold(true); // freeze the live loop; we step manually
    const V = G.camera.position.constructor;
    const M4 = G.camera.matrixWorld.constructor;
    const W = innerWidth, H = innerHeight;
    const E = () => ({ mx: 0, my: 0, sx: 0, sy: 0, fire: false, taps: 0, spc: 0, sec: 0, dx: 0, dy: 0 });
    const scr = v => { const q = v.clone().project(G.camera); return [(q.x + 1) / 2 * W, (1 - q.y) / 2 * H]; };
    const setCamFromSim = s => { // what present()/syncCamera does
      G.camera.position.set(G.cam.x, G.cam.y, G.cam.z); G.camera.lookAt(s.x * .07, s.y * .04, 0); G.camera.updateMatrixWorld();
    };
    const settle = (x, y) => { // put the ship somewhere and let the camera follow settle
      G.ship.pos.set(x, y, 5); G.enemies = []; G.bullets = []; G.powerups = []; G.eLeft = 0; G.wTrans = true; G.hp = G.maxHp = 1e9;
      for (let i = 0; i < 240; i++) { G.ship.pos.set(x, y, 5); C.step(E()); }
      setCamFromSim(G.ship.pos);
    };
    const res = {};
    // 1. The crosshair: where is it, and where do bolts actually go?
    const xh = document.querySelector('.xh').getBoundingClientRect();
    const xc = [xh.left + xh.width / 2, xh.top + xh.height / 2];
    res.crosshair = { px: xc.map(Math.round), viewport: [W, H] };
    res.reticle = [];
    for (const [x, y] of [[0, 0], [6, 0], [-8, 2], [0, 4], [10, -3]]) {
      settle(x, y); const s = G.ship.pos;
      const at = z => scr(new V(s.x, s.y, z)).map(Math.round);
      const shipPx = scr(s.clone());
      // distance (px) from the crosshair to the bolt's on-screen path between z=3.5 and z=-75
      let best = 1e9; for (let z = 3.5; z >= -75; z -= .25) { const q = scr(new V(s.x, s.y, z)); best = Math.min(best, Math.hypot(q[0] - xc[0], q[1] - xc[1])); }
      res.reticle.push({ ship: [+s.x.toFixed(2), +s.y.toFixed(2)], shipPx: shipPx.map(Math.round), boltAt_z_minus20: at(-20), boltAt_z_minus50: at(-50), crosshairToBoltPathPx: Math.round(best) });
    }
    // 2. Depth ambiguity: points on the bolt's screen path that the bolt never touches.
    settle(0, 0);
    { const s = G.ship.pos, amb = [];
      for (const [ey, ez] of [[3, -40], [-2.5, -30], [5, -50], [1.5, -20]]) {
        // find the x that puts the enemy exactly on the bolt's projected path (screen x of bolt at the same screen y)
        const e = new V(0, ey, ez), ep = scr(e);
        // bolt point with the same screen y
        let bz = 3.5, bestd = 1e9; for (let z = 3.5; z >= -75; z -= .01) { const q = scr(new V(s.x, s.y, z)); const d = Math.abs(q[1] - ep[1]); if (d < bestd) { bestd = d; bz = z; } }
        const bp = scr(new V(s.x, s.y, bz));
        amb.push({ enemy: [0, ey, ez], enemyPx: ep.map(Math.round), boltPointSameScreenPx: bp.map(Math.round), boltDepthThere: +bz.toFixed(1), screenGapPx: Math.round(Math.hypot(bp[0] - ep[0], bp[1] - ep[1])), true3DMissDistance: +Math.abs(ey - s.y).toFixed(2), hitRadius: 1.4 });
      }
      res.depthAmbiguity = amb; }
    // 3. Hitbox vs drawn size, and on-screen size at spawn depth
    { const boxes = {}; const sceneObjs = [];
      G.scene.traverse(o => { if (o.userData && o.userData.pool && /^enemy:|^boss$/.test(o.userData.pool)) sceneObjs.push(o); });
      for (const g of sceneObjs) {
        const k = g.userData.pool; if (boxes[k]) continue;
        const keep = [g.position.clone(), g.rotation.clone(), g.visible];
        g.position.set(0, 0, 0); g.rotation.set(0, Math.PI, 0); g.updateMatrixWorld(true);
        let mn = new V(1e9, 1e9, 1e9), mx = new V(-1e9, -1e9, -1e9);
        g.traverse(o => { if (!o.isMesh || !o.geometry) return; const pa = o.geometry.attributes.position; if (!pa) return;
          for (let i = 0; i < pa.count; i++) { const v = new V(pa.getX(i), pa.getY(i), pa.getZ(i)).applyMatrix4(o.matrixWorld); mn.min(v); mx.max(v); } });
        g.position.copy(keep[0]); g.rotation.copy(keep[1]); g.updateMatrixWorld(true);
        boxes[k] = { halfX: +((mx.x - mn.x) / 2).toFixed(2), halfY: +((mx.y - mn.y) / 2).toFixed(2), halfZ: +((mx.z - mn.z) / 2).toFixed(2) };
      }
      res.enemyDrawnHalfExtents = boxes; res.hitRadius = { enemy: 1.4, boss: 2.3, heavyBoltMultiplier: 1.3, playerShipVsEnemyBolt: 1.2 };
      settle(0, 0);
      const sz = z => { const a = scr(new V(0, 1, z)), c = scr(new V(1.4, 1, z)); return Math.round(Math.abs(c[0] - a[0]) * 2); };
      res.hitDiameterPx = { z_minus50: sz(-50), z_minus30: sz(-30), z_minus10: sz(-10) };
    }
    // 4. Hit-rate decomposition with real enemies (seeded), single shots.
    if (full) {
      const trials = []; const T0 = G.tick + 600;
      const spawnOne = () => { G.enemies = []; C.spawnEnemy(false); return G.enemies[0]; };
      const copyE = e => ({ ...e, pos: e.pos.clone() });
      const fireAt = (e0, sx, sy, depth) => {
        G.tick = T0; G.enemies = [copyE(e0)]; G.enemies[0].pos.z = depth; G.bullets = []; G.powerups = [];
        G.ship.pos.set(sx, sy, 5); const before = G.ship.pos.clone();
        C.step(E()); // one tick: clamp applies to the requested ship position
        const clamped = G.ship.pos.distanceTo(before) > .05;
        G.lastShot = -1e9; G.ammo = 10; G.reloading = false; C.tryShoot();
        const id = G.enemies[0] && G.enemies[0].id, hp0 = G.enemies[0] ? G.enemies[0].hp : 0, k0 = G.kills;
        for (let t = 0; t < 240 && G.bullets.some(b => b.type === 'player'); t++) { G.ship.pos.copy(G.ship.pos); C.step(E()); }
        const e = G.enemies.find(x => x.id === id);
        return { hit: G.kills > k0 || (e && e.hp < hp0), clamped };
      };
      // dry-run enemy trajectory with the ship parked at (sx,sy): where is it when a bolt fired now reaches its depth?
      const lead = (e0, sx, sy, depth) => {
        let ax = sx, ay = sy;
        for (let it = 0; it < 4; it++) {
          G.tick = T0; const e = copyE(e0); e.pos.z = depth; G.enemies = [e]; G.bullets = []; G.ship.pos.set(ax, ay, 5);
          let bz = 5 - 1.5, px = e.pos.x, py = e.pos.y;
          for (let t = 0; t < 240; t++) { C.step(E()); G.ship.pos.set(ax, ay, 5); bz -= 40 / 60; const ee = G.enemies[0]; if (!ee) break; px = ee.pos.x; py = ee.pos.y; if (bz <= ee.pos.z) break; }
          ax = px; ay = py;
        }
        return [ax, ay];
      };
      for (let n = 0; n < 60; n++) {
        const e0 = copyE(spawnOne());
        for (const depth of [-50, -30, -15]) {
          const a = fireAt(e0, e0.pos.x, 0, depth);              // lateral only (ship at resting height y=0)
          const b2 = fireAt(e0, e0.pos.x, e0.pos.y, depth);      // exact x and y, no lead
          const [lx, ly] = lead(e0, e0.pos.x, e0.pos.y, depth);
          const c = fireAt(e0, lx, ly, depth);                   // exact with lead
          trials.push({ depth, ex: +e0.pos.x.toFixed(1), ey: +e0.pos.y.toFixed(1), ti: e0.ti, lateral: a.hit, exact: b2.hit, lead: c.hit, clamped: a.clamped || b2.clamped || c.clamped });
        }
      }
      const agg = {};
      for (const t of trials) { const k = t.depth; agg[k] = agg[k] || { n: 0, lateral: 0, exact: 0, lead: 0, clamped: 0, reachN: 0, reachExact: 0, reachLead: 0 };
        const a = agg[k]; a.n++; a.lateral += t.lateral; a.exact += t.exact; a.lead += t.lead; a.clamped += t.clamped;
        if (!t.clamped) { a.reachN++; a.reachExact += t.exact; a.reachLead += t.lead; } }
      res.hitRates = agg;
      res.spawnOutsideShipRange = trials.filter(t => t.depth === -50 && Math.abs(t.ex) > 12).length + ' of ' + trials.filter(t => t.depth === -50).length;
    }
    // 5. Enemy motion per second at spawn (lateral), to size the lead
    C.hold(false);
    return res;
  }, { full: name === 'desktop' });
  await p.close();
}
console.log(JSON.stringify(out, null, 1));
await b.close();
