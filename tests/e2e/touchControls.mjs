// T23: touch controls, driven with real multi-touch events (Chrome DevTools Protocol),
// in phone landscape and phone portrait. Build only: the original game has no touch controls.
//
// T23a  a tap on LAUNCH does not steer the ship
// T23b  the joystick moves the ship, and the ship stays fully on screen when pushed to the edge
// T23c  holding FIRE with a second finger while steering fires continuously
// T23d  EMP button damages nearby enemies and spends the charge; BOLT button fires a heavy bolt for 30 energy
// T23e  drag-to-steer (optional mode) moves the ship; settings persist in cd_v3 without touching progress
const THREE_ROUTE = /cdnjs\.cloudflare\.com/;

export async function runTouchControls({ browser, url, threeJs, log = () => {} }) {
  const rows = [];
  const results = { a: [], b: [], c: [], d: [], e: [] };
  for (const [w, h] of [[844, 390], [390, 844]]) {
    const ctx = await browser.newContext({ viewport: { width: w, height: h }, isMobile: true, hasTouch: true });
    const p = await ctx.newPage();
    const errors = []; p.on('pageerror', e => errors.push(e.message));
    if (threeJs) await p.route(THREE_ROUTE, r => r.fulfill({ path: threeJs, contentType: 'application/javascript' }));
    await p.route(/fonts\.(googleapis|gstatic)\.com/, r => r.fulfill({ body: '', contentType: 'text/css' }));
    await p.addInitScript(() => { if (!localStorage.getItem('cd_v3')) localStorage.setItem('cd_v3', JSON.stringify({ hiScore: 4321, totalKills: 77, bestWave: 3 })); });
    await p.goto(url); await p.waitForTimeout(1000);
    const cdp = await ctx.newCDPSession(p);
    const touch = (type, touchPoints) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints });
    const st = () => p.evaluate(() => {
      const Q = window.__CD__, G = Q.G, s = window.__CD__.posOf(G.ship), c = Q.input.player(0);
      const V = s.constructor, pts = [[-2.1, 0], [2.1, 0], [0, -.8], [0, .8]].map(([dx, dy]) => new V(s.x + dx, s.y + dy, s.z).project(G.camera));
      const on = pts.every(v => Math.abs(v.x) <= 1 && Math.abs(v.y) <= 1);
      return { x: +s.x.toFixed(2), y: +s.y.toFixed(2), steer: [c.steerX, c.steerY], energy: Math.round(G.energy), special: Math.round(G.special), shots: G.bullets.filter(b => !b.enemy).length, onScreen: on };
    });
    const vp = `${w}x${h}`;

    await p.evaluate(() => window.__CD__.goTo('ship-select')); await p.waitForTimeout(700);
    await p.tap('#launch-btn'); await p.waitForTimeout(500);
    const s0 = await st(); await p.waitForTimeout(1500); const s1 = await st();
    results.a.push({ vp, ok: Math.hypot(s1.x - s0.x, s1.y - s0.y) < .3 && s1.steer[0] === 0 && s1.steer[1] === 0, s0, s1 });

    // Joystick: thumb down in the lower left, push right and up, hold.
    const sx = 110, sy = h - 110;
    await touch('touchStart', [{ x: sx, y: sy, id: 1 }]);
    for (let i = 1; i <= 6; i++) { await touch('touchMove', [{ x: sx + i * 12, y: sy - i * 6, id: 1 }]); await p.waitForTimeout(30); }
    await p.waitForTimeout(700);
    const s2 = await st();
    // Keep pushing right for a while: the ship must stop at the screen edge.
    await p.waitForTimeout(2500);
    const s2b = await st();
    results.b.push({ vp, ok: s2.x > s1.x + 1 && s2.y > s1.y && s2b.onScreen, s1, s2, edge: s2b });

    // Second finger holds FIRE while the stick stays held.
    const fire = await p.evaluate(() => { const r = document.getElementById('tc-fire').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; });
    const shots0 = (await st()).shots;
    await p.evaluate(() => { window.__fired = 0; const G = window.__CD__.G; window.__a0 = G.ammo; });
    await touch('touchStart', [{ x: sx + 72, y: sy - 36, id: 1 }, { x: fire[0], y: fire[1], id: 2 }]);
    let fired = 0, last = await p.evaluate(() => window.__CD__.G.ammo);
    for (let i = 0; i < 12; i++) { await p.waitForTimeout(100); const a = await p.evaluate(() => window.__CD__.G.ammo); if (a < last) fired += last - a; last = a; }
    const held = await p.evaluate(() => window.__CD__.input.player(0).fireHeld);
    await touch('touchEnd', []);
    await p.waitForTimeout(300);
    results.c.push({ vp, ok: fired >= 3 && held, shotsFired: fired, fireHeldWhileSteering: held, shots0 });

    // EMP and BOLT buttons.
    await p.evaluate(() => {
      const Q = window.__CD__, G = Q.G; G.special = 100; G.energy = 100; G.lastBolt = -Infinity;
      for (let i = 0; i < 3; i++) Q.spawnEnemy(false);
      G.enemies.forEach((e, i) => { e.hp = 10; window.__CD__.posOf(e).set(window.__CD__.posOf(G.ship).x + i - 1, window.__CD__.posOf(G.ship).y, window.__CD__.posOf(G.ship).z - 8); });
    });
    const hp0 = await p.evaluate(() => window.__CD__.G.enemies.reduce((s, e) => s + e.hp, 0));
    await p.tap('#tc-spc'); await p.waitForTimeout(200);
    const emp = await p.evaluate(() => ({ hp: window.__CD__.G.enemies.reduce((s, e) => s + e.hp, 0), special: Math.round(window.__CD__.G.special) }));
    const e0 = await p.evaluate(() => window.__CD__.G.energy);
    const pre = await p.evaluate(() => { const G = window.__CD__.G; return { paused: G.paused, energy: G.energy, lastBolt: G.lastBolt, t: window.__CD__.clock.time, live: G.running && !G.over }; });
    await p.tap('#tc-sec'); await p.waitForTimeout(120);
    // Energy regenerates at 10/s of game time; take back what came in since the bolt fired, so a
    // slow frame between the tap and this reading cannot make the cost look smaller.
    const bolt = await p.evaluate(e0 => {
      const Q = window.__CD__, G = Q.G, since = G.lastBolt > 0 ? Q.clock.time - G.lastBolt : 0;
      return { spent: Math.round(e0 - (G.energy - since * 10)), heavy: G.bullets.filter(b => b.heavy).length, regenSeconds: +since.toFixed(3) };
    }, e0);
    results.d.push({ vp, ok: emp.hp < hp0 && emp.special < 10 && bolt.heavy >= 1 && bolt.spent >= 28 && bolt.spent <= 32, hp0, emp, bolt, pre });

    // Drag-to-steer through the settings panel (opened from the pause menu), then check storage.
    await p.tap('.hb-pause'); await p.waitForTimeout(300);
    await p.tap('#pause-panel [data-action="openSettings"]'); await p.waitForTimeout(300);
    await p.tap('[data-set="controls"][data-val="drag"]'); await p.waitForTimeout(100);
    await p.tap('[data-action="closeSettings"]'); await p.waitForTimeout(300);
    await p.tap('#pause-panel [data-action="resumeGame"]'); await p.waitForTimeout(500);
    const d0 = await st();
    const stickHidden = await p.evaluate(() => getComputedStyle(document.getElementById('tc-stick')).display === 'none');
    // Drag toward the centre (the ship may already be at an edge).
    const dir = d0.x > 0 ? -1 : 1, dx = w / 4, dy = h / 2;
    await touch('touchStart', [{ x: dx, y: dy, id: 3 }]);
    for (let i = 1; i <= 8; i++) { await touch('touchMove', [{ x: dx + dir * i * 8, y: dy, id: 3 }]); await p.waitForTimeout(30); }
    await touch('touchEnd', []); await p.waitForTimeout(400);
    const d1 = await st();
    const saved = await p.evaluate(() => JSON.parse(localStorage.getItem('cd_v3')));
    results.e.push({ vp, ok: stickHidden && Math.abs(d1.x - d0.x) > .5 && Math.sign(d1.x - d0.x) === dir && saved.settings && saved.settings.controls === 'drag' && saved.totalKills >= 77 && saved.hiScore === 4321, stickHidden, d0: d0.x, d1: d1.x, saved: { settings: saved.settings, totalKills: saved.totalKills, hiScore: saved.hiScore } });
    if (errors.length) log(`  T23 ${vp} page errors: ${errors.join(' | ')}`);
    results.errors = (results.errors || []).concat(errors.map(e => `${vp}: ${e}`));
    await ctx.close();
  }
  const row = (id, name, list) => rows.push({ id, name, status: list.every(r => r.ok) && !(results.errors || []).length ? 'PASS' : 'FAIL', detail: JSON.stringify(list) });
  row('T23a', 'Touch: tapping LAUNCH does not steer the ship', results.a);
  row('T23b', 'Touch: joystick moves the ship; ship stays fully on screen at the edge', results.b);
  row('T23c', 'Touch: FIRE held with a second finger fires while steering', results.c);
  row('T23d', 'Touch: EMP damages nearby enemies; BOLT fires a heavy bolt for 30 energy', results.d);
  row('T23e', 'Touch: drag-to-steer mode works; settings saved in cd_v3 with progress intact', results.e);
  return rows;
}
