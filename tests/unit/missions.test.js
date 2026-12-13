// Phase 2.3c-4b: the three Harrow operations (Shield, Convoy, Intercept).
// Each must start at its deployment point, fail when the player does nothing, be winnable by a
// scripted pilot, run identically from the same seed, and continue identically after a snapshot is
// restored mid-mission. The default arena and the Harrow free flight must not change.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { G } from '../../src/core/state.js';
import { emptyInput } from '../../src/sim/tickInput.js';
import { snapshot, applySnapshot, stateHash } from '../../src/sim/snapshot.js';
import { wrapAngle, muzzles } from '../../src/sim/sortie/frame.js';
import { intercept } from '../../src/sim/sortie/intercept.js';
import { startSortie, sortieStep, bearingTo } from '../../src/sim/sortie/mission.js';
import { clearEvents, drain } from '../../src/sim/sortie/events.js';
import { MISSIONS, missionById, STRIKE } from '../../src/data/missions.js';
import { MISSION_IDS, strikePoint } from '../../src/sim/sortie/operation.js';
import { toWorld, toModel, PERIMETER } from '../../src/data/harrow.js';
import { DEFAULT_AREA } from '../../src/data/areas.js';

const ZONE = 'harrow-industrial-zone';

// A scripted pilot: hunts raiders (bombers first) with lead, otherwise flies to the objective; turns
// away for a moment when pinned against a structure. Its small memory is part of the run's state.
function makePilot() {
  const m = { stuck: 0, det: 0 };
  const fly = () => {
    const i = emptyInput(), S = G.sortie, p = G.ship.pos, op = S.op;
    let best = null, bd = Infinity;
    for (const e of G.enemies) {
      if (e.hid) continue;
      const d = Math.hypot(e.pos.x - p.x, e.pos.z - p.z) - (e.role === 'raid' ? 40 : 0) - (e.ti === 2 ? 30 : 0);
      if (d < bd) { bd = d; best = e; }
    }
    let tx = p.x, tz = p.z - 1;
    if (best) { const L = intercept(muzzles(p, S.flight.heading)[0], 40, best.pos, best.vel || { x: 0, z: 0 }); tx = L ? L.x : best.pos.x; tz = L ? L.z : best.pos.z; }
    else if (op.tanker) { tx = op.tanker.x + 20; tz = op.tanker.z + 20; }
    else if (op.groups) { const g = op.groups.find(x => x.spawned && !x.done); if (g && g.est) { tx = g.est.x; tz = g.est.z; } }
    const spd = Math.hypot(S.flight.vx, S.flight.vz), d = Math.hypot(tx - p.x, tz - p.z);
    if (m.det > 0) m.det -= 1 / 60; else if (spd < 4 && d > 25) { if ((m.stuck += 1 / 60) > .4) { m.det = 2.5; m.stuck = 0; } } else m.stuck = 0;
    const err = wrapAngle(bearingTo(p.x, p.z, tx, tz) + (m.det > 0 ? 1.6 : 0) - S.flight.heading);
    i.mx = Math.max(-1, Math.min(1, err * 3)); i.my = d > 25 ? 1 : .3;
    i.fire = !!best && Math.abs(err) < .12 && d < 45;
    if (best && d < 30 && G.energy > 60 && Math.abs(err) < .1) i.sec = 1;
    if (G.special >= 100 && G.enemies.filter(e => Math.hypot(e.pos.x - p.x, e.pos.z - p.z) < 20).length >= 3) i.spc = 1;
    return i;
  };
  fly.mem = m;
  return fly;
}
const idle = () => emptyInput();

/** Run until the operation ends (or max ticks); returns the events seen, by type. */
function run(pilot, max = 60 * 60 * 6, stopAt = null) {
  const ev = {};
  for (let t = 0; t < max && G.running && !(stopAt && stopAt()); t++) {
    sortieStep(pilot());
    drain(e => { (ev[e.type] ||= []).push(e); });
  }
  return ev;
}
const hash = () => stateHash(snapshot(), ['runId']);

test('missions: three Harrow operations, each with briefing text, objectives and a deployment point inside the zone', () => {
  assert.deepEqual(MISSION_IDS, ['shield', 'convoy', 'intercept']);
  for (const M of MISSIONS) {
    assert.equal(M.area, ZONE);
    assert.ok(M.code.startsWith('OPERATION ') && M.story.length > 80 && M.threats.length > 20, M.id);
    assert.equal(M.objectives.length, 4);
    startSortie(11, 0, ZONE, M.id);
    const S = G.sortie, w = toWorld(M.deploy.pos[0], 0, M.deploy.pos[1]);
    assert.equal(S.area, ZONE);
    assert.ok(S.op && S.op.id === M.id && S.op.phase === 'deploy' && !S.op.result);
    assert.ok(Math.hypot(G.ship.pos.x - w[0], G.ship.pos.z - w[2]) < 1e-6, 'starts at ' + M.deploy.name);
    const f = toWorld(M.deploy.face[0], 0, M.deploy.face[1]);
    assert.ok(Math.abs(wrapAngle(bearingTo(w[0], w[2], f[0], f[2]) - S.flight.heading)) < 1e-9, 'faces the objective');
    assert.equal(G.enemies.length, 0, 'nothing spawns before the mission starts');
    const ev = []; drain(e => ev.push(e));
    assert.equal(ev.find(e => e.type === 'start').mission, M.id);
  }
  clearEvents(); G.sortie = null;
});

test('missions: the strike points sit in open space beside their sectors', () => {
  for (const id of Object.keys(STRIKE)) {
    const [x, z] = strikePoint(id), m = toModel(x, 0, z);
    assert.ok(m[0] > PERIMETER.x[0] && m[0] < PERIMETER.x[1] && Math.abs(m[2]) < PERIMETER.z[1], id + ' inside the perimeter');
  }
});

test('shield: four escalating waves; the refinery falls if nobody defends it; a pilot can hold it', () => {
  startSortie(1, 0, ZONE, 'shield');
  const ev = run(idle);
  const op = G.sortie.op, M = missionById('shield');
  assert.equal(op.result, 'failed'); assert.match(op.reason, /crippled/);
  assert.equal(op.integrity, 0); assert.ok(ev.strike.length > 50);
  assert.ok(G.over && !G.running && ev.opEnd.length === 1);

  startSortie(1, 0, ZONE, 'shield');
  const ev2 = run(makePilot());
  const op2 = G.sortie.op;
  assert.equal(op2.result, 'success', op2.reason);
  assert.equal(ev2.opWave.length, M.waves.length);
  assert.deepEqual(ev2.opWave.map(e => e.name), M.waves.map(w => w.name));
  const sizes = M.waves.map(w => w.groups.reduce((n, g) => n + g.n, 0));
  assert.ok(sizes[3] > sizes[0], 'the last wave is bigger than the first: ' + sizes);
  assert.ok(M.waves.slice(2).every(w => w.groups.some(g => g.ti === 2)), 'heavies in the later waves');
  assert.ok(op2.integrity > 0 && op2.integrity < op2.maxIntegrity, 'some damage gets through');
  assert.ok(op2.bonus > 0 && op2.rating >= 1 && G.kills >= 15);
  clearEvents(); G.sortie = null;
});

test('convoy: the tanker sails its route under its own simulation and can be lost or delivered', () => {
  const M = missionById('convoy');
  startSortie(2, 0, ZONE, 'convoy');
  const T = G.sortie.op.tanker;
  assert.equal(T.hull, M.tanker.hull); assert.equal(T.s, 0);
  run(idle, 300);
  assert.equal(T.s, 0, 'docked during deployment');
  run(idle, 600);
  assert.ok(T.s > 10 && T.s < 60, 'under way: ' + T.s);
  const w0 = toWorld(...[M.tanker.route[0][0], 0, M.tanker.route[0][1]]);
  assert.ok(Math.hypot(T.x - w0[0], T.z - w0[2]) > 5, 'it has moved');
  const ev = run(idle);
  assert.equal(G.sortie.op.result, 'failed'); assert.match(G.sortie.op.reason, /KESSEL was destroyed/);
  assert.ok(ev.tankerLost && ev.strike.every(e => e.target === 'tanker'));

  startSortie(2, 0, ZONE, 'convoy');
  const ev2 = run(makePilot());
  const op = G.sortie.op;
  assert.equal(op.result, 'success', op.reason);
  assert.ok(op.tanker.arrived && op.tanker.s >= op.tanker.length - 1e-6);
  assert.equal(ev2.opWave.length, M.ambushes.length, 'every ambush was sprung');
  assert.ok(op.tanker.hull > 0 && op.tanker.hull < op.tanker.maxHull, 'hull ' + op.tanker.hull);
  clearEvents(); G.sortie = null;
});

test('intercept: groups run dark until identified, cross the perimeter if ignored, and can be stopped', () => {
  startSortie(3, 0, ZONE, 'intercept');
  run(idle, 400);
  const g = G.sortie.op.groups[0];
  assert.ok(g.spawned && g.est && !g.ident, 'first contact on sensors, not identified');
  assert.ok(G.enemies.length > 0 && G.enemies.every(e => e.hid && e.role === 'form'), 'running dark in formation');
  const real = G.enemies.reduce((a, e) => [a[0] + e.pos.x / G.enemies.length, a[1] + e.pos.z / G.enemies.length], [0, 0]);
  const err = Math.hypot(g.est.x - real[0], g.est.z - real[1]);
  assert.ok(err > 0 && err < g.est.r + 30, 'the estimate is near the group but not on it: ' + err.toFixed(1));
  run(idle);
  assert.equal(G.sortie.op.result, 'failed'); assert.match(G.sortie.op.reason, /perimeter/);

  startSortie(3, 0, ZONE, 'intercept');
  const ev = run(makePilot());
  const op = G.sortie.op;
  assert.equal(op.result, 'success', op.reason);
  assert.equal(ev.identified.length, 2); assert.equal(ev.opClear.length, 2); assert.equal(ev.contact.length, 2);
  assert.ok(op.groups.every(x => x.ident && x.done));
  clearEvents(); G.sortie = null;
});

test('missions: deterministic, and a snapshot restored mid-mission continues exactly like the straight run', () => {
  for (const id of MISSION_IDS) {
    const straight = () => { startSortie(21, 1, ZONE, id); run(makePilot(), 3600); clearEvents(); return hash(); };
    const a = straight();
    assert.equal(a, straight(), id + ' same seed, same run');
    // Snapshot at 1500 ticks, fly something else, restore, finish.
    startSortie(21, 1, ZONE, id);
    const pilot = makePilot();
    run(pilot, 1500); clearEvents();
    const snap = JSON.parse(JSON.stringify(snapshot())), mem = { ...pilot.mem };
    startSortie(99, 4, ZONE, 'shield'); run(makePilot(), 700); clearEvents();
    applySnapshot(snap); Object.assign(pilot.mem, mem);
    assert.equal(G.sortie.op.id, id);
    run(pilot, 2100); clearEvents();
    assert.equal(hash(), a, id + ' restored run matches');
  }
  G.sortie = null;
});

test('missions: a finished mission restores as finished', () => {
  startSortie(1, 0, ZONE, 'shield'); run(idle); clearEvents();
  const snap = JSON.parse(JSON.stringify(snapshot()));
  startSortie(2, 0);
  applySnapshot(snap);
  assert.equal(G.sortie.op.result, 'failed'); assert.ok(G.over && !G.running);
  G.sortie = null;
});

test('missions: the default arena and the Harrow free flight carry no operation', () => {
  startSortie(5, 0); assert.equal(G.sortie.op, undefined); assert.equal(G.sortie.area, undefined);
  const ev = []; drain(e => ev.push(e)); assert.ok(!ev[0].mission);
  startSortie(5, 0, ZONE); assert.equal(G.sortie.op, undefined);
  for (let t = 0; t < 600; t++) sortieStep(emptyInput());
  assert.equal(G.enemies.length, 0, 'free flight stays free');
  startSortie(5, 0, DEFAULT_AREA, 'nonsense'); assert.equal(G.sortie.op, undefined);
  clearEvents(); G.sortie = null;
});
