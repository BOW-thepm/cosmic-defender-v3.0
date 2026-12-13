// Scripted pilot for comms tests (from the 2.3c-4b captures): leads targets, fires when lined up.
export const PILOT = `(() => { let stuck = 0, det = 0; return () => {
  const C = window.__CD__, G = C.G, S = G.sortie, p = G.ship.pos, op = S.op, i = { mx: 0, my: 0, sx: 0, sy: 0, fire: false, taps: 0, spc: 0, sec: 0, dx: 0, dy: 0 };
  const brg = (x, z, tx, tz) => Math.atan2(tx - x, -(tz - z)), wrap = a => Math.atan2(Math.sin(a), Math.cos(a));
  let best = null, bd = 1e9;
  for (const e of G.enemies) { if (e.hid) continue; const d = Math.hypot(e.pos.x - p.x, e.pos.z - p.z) - (e.role === 'raid' ? 40 : 0) - (e.ti === 2 ? 30 : 0); if (d < bd) { bd = d; best = e; } }
  let tx, tz;
  if (best) { const d = Math.hypot(best.pos.x - p.x, best.pos.z - p.z), t = d / 40, v = best.vel || { x: 0, z: 0 }; tx = best.pos.x + v.x * t; tz = best.pos.z + v.z * t; }
  else if (op.tanker) { tx = op.tanker.x + 20; tz = op.tanker.z + 20; }
  else if (op.groups) { const g = op.groups.find(g => g.spawned && !g.done); if (g && g.est) { tx = g.est.x; tz = g.est.z; } else { tx = p.x; tz = p.z - 1; } }
  else { tx = p.x; tz = p.z - 1; }
  const spd = Math.hypot(S.flight.vx, S.flight.vz);
  if (det > 0) det -= 1 / 60; else if (spd < 4 && Math.hypot(tx - p.x, tz - p.z) > 25) { if ((stuck += 1 / 60) > .4) { det = 2.5; stuck = 0; } } else stuck = 0;
  const err = wrap(brg(p.x, p.z, tx, tz) + (det > 0 ? 1.6 : 0) - S.flight.heading), d = Math.hypot(tx - p.x, tz - p.z);
  i.mx = Math.max(-1, Math.min(1, err * 3)); i.my = d > 25 ? 1 : .3;
  i.fire = !!best && Math.abs(err) < .12 && d < 45;
  if (best && d < 30 && G.energy > 60 && Math.abs(err) < .1) i.sec = 1;
  if (G.special >= 100 && G.enemies.filter(e => Math.hypot(e.pos.x - p.x, e.pos.z - p.z) < 20).length >= 3) i.spc = 1;
  return i;
}; })()`;