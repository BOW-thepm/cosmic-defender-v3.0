// Phase 2.2: reachable ship area per viewport, enemy spawn area on screen, and a scan for
// any large/near scene object (verifies the old foreground planet is gone). Read-only.
// Run against a dev server: npx vite --port 5199, then node docs/phase2_2/reach-probe.mjs
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
let chromium; try { ({ chromium } = require('playwright')); } catch { ({ chromium } = require('/opt/node22/lib/node_modules/playwright')); }
const Q = process.env.Q || 'high';
const b = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist'] });
const out = {};
for (const [name, w, h, m] of [['desktop', 1920, 1080, false], ['portrait', 390, 844, true], ['landscape', 844, 390, true]]) {
  const p = await b.newPage({ viewport: { width: w, height: h }, isMobile: m, hasTouch: m });
  await p.goto(`http://localhost:5199/?quality=${Q}`); await p.waitForFunction(() => window.__CD__);
  await p.waitForTimeout(800);
  const scan = () => {
    const G = window.__CD__.G, cam = G.camera, V = cam.position.constructor, list = [];
    G.scene.updateMatrixWorld(true);
    G.scene.traverse(o => {
      if (!o.geometry || !o.visible || o.isPoints) return;
      let vis = true; for (let a = o; a; a = a.parent) if (!a.visible) vis = false; if (!vis) return;
      if (!o.geometry.boundingSphere) o.geometry.computeBoundingSphere();
      const bs = o.geometry.boundingSphere; const c = bs.center.clone().applyMatrix4(o.matrixWorld);
      const s = new V(); o.matrixWorld.decompose(new V(), cam.quaternion.clone(), s);
      const r = bs.radius * Math.max(s.x, s.y, s.z), d = c.distanceTo(cam.position);
      const ang = d > r ? Math.asin(r / d) * 180 / Math.PI : 180;
      if (ang > 3) list.push({ name: o.name || o.type, geo: o.geometry.type, radius: +r.toFixed(1), dist: +d.toFixed(1), angularRadiusDeg: +ang.toFixed(1), side: o.material && o.material.side, pool: o.userData.pool || (o.parent && o.parent.userData.pool) || '' });
    });
    return list;
  };
  const menu = await p.evaluate(scan);
  const r = await p.evaluate(() => {
    const C = window.__CD__, G = C.G; C.seedNextRun(7); C.startGame(); C.hold(true);
    const E = (mx = 0, my = 0) => ({ mx, my, sx: 0, sy: 0, fire: false, taps: 0, spc: 0, sec: 0, dx: 0, dy: 0 });
    const calm = () => { G.enemies = []; G.bullets = []; G.eLeft = 0; G.wTrans = true; G.hp = G.maxHp = 1e9; };
    const push = (mx, my) => { calm(); G.ship.pos.set(0, 0, 5); for (let i = 0; i < 400; i++) { calm(); C.step(E(mx, my)); } return [+G.ship.pos.x.toFixed(2), +G.ship.pos.y.toFixed(2)]; };
    const res = { up: push(0, 1), down: push(0, -1), left: push(-1, 0), right: push(1, 0), upRight: push(1, 1), downLeft: push(-1, -1) };
    res.spawnY = [-3, 6.5]; res.spawnX = [-11.5, 11.5]; res.hardBounds = { x: [-12, 12], y: [-5, 6.5] };
    C.hold(false); return res;
  });
  await p.waitForTimeout(300);
  const game = await p.evaluate(scan);
  out[name] = { reach: r, largeObjectsMenu: menu, largeObjectsGame: game };
  await p.close();
}
console.log(JSON.stringify(out, null, 1));
await b.close();
