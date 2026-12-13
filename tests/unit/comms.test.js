// Communications rules engine and triggers (Phase 2.3c-5), with a fake clock and a fake speaker.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createController } from '../../src/comms/controller.js';
import { createTriggers } from '../../src/comms/triggers.js';
import { LINES, CLIPS, linesFor, SECTOR_IDS } from '../../src/data/comms/harrow.js';
import { CALLSIGNS, callsignKey, callsignName } from '../../src/data/comms/speakers.js';
import { SHIPS } from '../../src/data/ships.js';

function rig() {
  const clk = { t: 0, wall: 0 };
  const spoken = [], stopped = [];
  const ctrl = createController({
    clock: () => ({ ...clk }), lines: LINES,
    speak: tx => { spoken.push(tx); const h = { busyUntil: clk.wall + 3000, stop: () => stopped.push(tx.line.id) }; return h; },
  });
  const advance = (s) => { clk.t += s; clk.wall += s * 1000; ctrl.tick(); };
  return { clk, ctrl, spoken, stopped, advance, ids: () => spoken.map(x => x.line.id) };
}
const V = { cs: 'cs.viper', name: 'Viper' };

test('comms: every line has a clip for each part, and every clip is used', () => {
  const used = new Set();
  for (const l of LINES) for (const k of l.parts(V)) { assert.ok(CLIPS[k], `${l.id} needs clip ${k}`); used.add(k); }
  for (const id of Object.keys(CALLSIGNS)) used.add('cs.' + id);
  for (const k of Object.keys(CLIPS)) assert.ok(used.has(k), `clip ${k} unused`);
});

test('comms: seven ship callsigns, each its own clip, matched to the ship roster', () => {
  const ids = SHIPS.map(s => s.id).sort();
  assert.deepEqual(Object.keys(CALLSIGNS).sort(), ids);
  assert.equal(ids.length, 7);
  for (const id of ids) {
    assert.equal(callsignKey(id), 'cs.' + id); assert.ok(CLIPS['cs.' + id], 'clip for ' + id);
    const v = { cs: callsignKey(id), name: callsignName(id) };
    const deploy = LINES.find(l => l.id === 'shield.deploy');
    assert.deepEqual(deploy.parts(v), ['cs.' + id, 'shield.deploy']);
    assert.ok(deploy.text(v).startsWith(callsignName(id) + ', this is Command.'));
  }
  assert.equal(new Set(Object.values(CALLSIGNS)).size, 7);
});

test('comms: corrected script - sector damage names each attacked sector, only F says tank farm', () => {
  assert.deepEqual(SECTOR_IDS, ['A', 'C', 'D', 'E', 'F']);
  for (const s of SECTOR_IDS) {
    const t = LINES.find(l => l.id === 'shield.sector.' + s).text(V);
    assert.ok(t.includes('Sector ' + s));
    assert.equal(t.includes('tank farm'), s === 'F');
  }
  assert.match(LINES.find(l => l.id === 'convoy.fail').text(V), /Return to Harrow\./);
});

test('comms: a line starts at once when the channel is free; one transmission at a time', () => {
  const r = rig();
  r.ctrl.offer('shield.deploy', V);
  r.ctrl.offer('intercept.bombers', V); // priority 4 waits
  assert.deepEqual(r.ids(), ['shield.deploy']);
  assert.equal(r.ctrl.state().pending, 'intercept.bombers');
  r.advance(3.1);
  assert.deepEqual(r.ids(), ['shield.deploy', 'intercept.bombers']);
});

test('comms: an urgent warning interrupts deployment; deployment cannot interrupt a warning', () => {
  const r = rig();
  r.ctrl.offer('shield.deploy', V);
  r.ctrl.offer('shield.sector.D', V);
  assert.deepEqual(r.ids(), ['shield.deploy', 'shield.sector.D']);
  assert.deepEqual(r.stopped, ['shield.deploy']);
  const r2 = rig();
  r2.ctrl.offer('shield.sector.D', V);
  r2.ctrl.offer('hull.critical', V); // same priority: waits, does not interrupt
  assert.deepEqual(r2.ids(), ['shield.sector.D']);
  assert.equal(r2.ctrl.state().pending, 'hull.critical');
});

test('comms: one waiting slot - a newer equal-or-higher line replaces it, a lower one is dropped', () => {
  const r = rig();
  r.ctrl.offer('shield.sector.D', V);          // playing
  r.ctrl.offer('intercept.bombers', V);        // p4 waits
  r.ctrl.offer('hull.critical', V);            // p3 replaces it
  assert.equal(r.ctrl.state().pending, 'hull.critical');
  r.ctrl.offer('intercept.bombers', V);        // p4 now dropped
  assert.equal(r.ctrl.state().pending, 'hull.critical');
  assert.ok(r.ctrl.log().some(e => e.id === 'intercept.bombers' && e.what === 'replaced'));
  assert.ok(r.ctrl.log().some(e => e.id === 'intercept.bombers' && e.what === 'dropped'));
});

test('comms: a waiting line past its ttl is dropped, and a stale one is not spoken', () => {
  const r = rig();
  r.ctrl.offer('shield.deploy', V);
  r.ctrl.offer('intercept.bombers', V);  // ttl 4 s, deploy keeps the channel 3 s of wall time
  r.clk.t += 5; r.clk.wall += 3100; r.ctrl.tick(); // mission time ran on (5 s) while waiting
  assert.deepEqual(r.ids(), ['shield.deploy']);
  assert.ok(r.ctrl.log().some(e => e.id === 'intercept.bombers' && e.why === 'expired'));
  const r2 = rig(); let alive = true;
  r2.ctrl.offer('shield.deploy', V);
  r2.ctrl.offer('intercept.bombers', V, () => alive);
  alive = false; r2.advance(3.1);
  assert.deepEqual(r2.ids(), ['shield.deploy']);
  assert.ok(r2.ctrl.log().some(e => e.id === 'intercept.bombers' && e.why === 'stale'));
});

test('comms: cooldowns and once-only lines stop repeats', () => {
  const r = rig();
  r.ctrl.offer('shield.sector.D', V); r.advance(3.1);
  r.ctrl.offer('shield.sector.C', V); // same group, 3 s later: on cooldown (30 s)
  assert.deepEqual(r.ids(), ['shield.sector.D']);
  r.advance(30);
  r.ctrl.offer('shield.sector.C', V);
  assert.deepEqual(r.ids(), ['shield.sector.D', 'shield.sector.C']);
  r.ctrl.offer('shield.deploy', V); r.advance(3.1); r.ctrl.offer('shield.deploy', V);
  assert.equal(r.ids().filter(x => x === 'shield.deploy').length, 1);
});

test('comms: a mission-end line clears the channel and nothing follows it', () => {
  const r = rig();
  r.ctrl.offer('shield.sector.D', V);
  r.ctrl.offer('intercept.bombers', V);
  r.ctrl.offer('shield.success.low', V);
  assert.deepEqual(r.ids(), ['shield.sector.D', 'shield.success.low']);
  assert.deepEqual(r.stopped, ['shield.sector.D']);
  assert.equal(r.ctrl.state().pending, null);
  r.ctrl.offer('ship.destroyed', V); r.ctrl.offer('hull.critical', V); r.advance(5);
  assert.deepEqual(r.ids(), ['shield.sector.D', 'shield.success.low']);
});

test('comms: pause clears what is playing and waiting; reset forgets cooldowns', () => {
  const r = rig();
  r.ctrl.offer('shield.deploy', V); r.ctrl.offer('intercept.bombers', V);
  r.ctrl.clear('pause');
  assert.deepEqual(r.ctrl.state(), { current: null, pending: null, ended: false });
  r.advance(10); assert.deepEqual(r.ids(), ['shield.deploy']);
  r.ctrl.reset(); r.ctrl.offer('shield.deploy', V);
  assert.equal(r.ids().length, 2);
});

// Triggers against a fake mission state.
function mission(id = 'shield') {
  const G = { running: true, paused: false, hp: 100, maxHp: 100, sel: 0, enemies: [] };
  const op = { id, t: 0, phase: 'deploy', integrity: 130, maxIntegrity: 130, result: null, tanker: { hull: 100 } };
  const r = rig();
  const trig = createTriggers({ ctrl: r.ctrl, read: () => ({ G, op }) });
  const step = (s = 1 / 60) => { op.t += s; r.clk.t = op.t; r.clk.wall += s * 1000; trig.frame(); r.ctrl.tick(); };
  return { G, op, r, trig, step };
}

test('comms triggers: Shield deployment once, on the deploy phase, with the ship callsign', () => {
  const m = mission(); m.G.sel = SHIPS.findIndex(s => s.id === 'titan');
  m.step(); m.step();
  assert.deepEqual(m.r.ids(), ['shield.deploy']);
  assert.deepEqual(m.r.spoken[0].parts, ['cs.titan', 'shield.deploy']);
  assert.ok(m.r.spoken[0].text.startsWith('Titan, this is Command.'));
  const late = mission(); late.op.phase = 'fight'; late.step();
  assert.deepEqual(late.r.ids(), []);
});

test('comms triggers: refinery strikes are grouped - many hits, one report naming the sector hit most', () => {
  const m = mission(); m.step(); m.r.advance(10); m.op.phase = 'fight';
  for (let i = 0; i < 30; i++) { // 30 strikes in 1.5 s, most on D
    m.trig.onEvent({ type: 'strike', target: 'refinery', sector: i % 5 ? 'D' : 'F', value: 0 });
    m.op.integrity -= .5; m.step(.05);
  }
  const reports = m.r.ids().filter(x => x.startsWith('shield.sector'));
  assert.deepEqual(reports, ['shield.sector.D']);
  // Small damage under the threshold says nothing.
  const q = mission(); q.step(); q.r.advance(10);
  for (let i = 0; i < 4; i++) { q.trig.onEvent({ type: 'strike', target: 'refinery', sector: 'C' }); q.op.integrity -= 1; q.step(.2); }
  assert.equal(q.r.ids().filter(x => x.startsWith('shield.sector')).length, 0);
});

test('comms triggers: Shield success picks the line that matches refinery integrity', () => {
  const hi = mission(); hi.op.result = 'success'; hi.op.integrity = 100;
  hi.trig.onEvent({ type: 'opEnd', result: 'success' });
  const lo = mission(); lo.op.result = 'success'; lo.op.integrity = 27; // 21 %
  lo.trig.onEvent({ type: 'opEnd', result: 'success' });
  assert.deepEqual([hi.r.ids(), lo.r.ids()], [['shield.success.high'], ['shield.success.low']]);
  const f = mission(); f.op.result = 'failed'; f.op.integrity = 0; f.trig.onEvent({ type: 'opEnd', result: 'failed' });
  assert.deepEqual(f.r.ids(), ['shield.fail']);
});

test('comms triggers: Convoy failure only when the tanker is really lost', () => {
  const c = mission('convoy'); c.op.result = 'failed'; c.op.tanker.hull = 0; c.trig.onEvent({ type: 'opEnd', result: 'failed' });
  assert.deepEqual(c.r.ids(), ['convoy.fail']);
  const d = mission('convoy'); d.op.result = 'failed'; d.op.tanker.hull = 40; d.trig.onEvent({ type: 'opEnd', result: 'failed' });
  assert.deepEqual(d.r.ids(), []);
});

test('comms triggers: critical hull once below 25 %, again only after recovering past 50 %', () => {
  const m = mission(); m.step(); m.r.advance(10);
  m.G.hp = 20; m.step(); m.r.advance(4); m.step(); m.step();
  assert.equal(m.r.ids().filter(x => x === 'hull.critical').length, 1);
  m.op.t += 60; m.r.clk.t = m.op.t; m.G.hp = 60; m.step(); m.G.hp = 22; m.step();
  assert.equal(m.r.ids().filter(x => x === 'hull.critical').length, 2);
  const ok = mission(); ok.step(); ok.r.advance(10); ok.G.hp = 30; ok.step();
  assert.equal(ok.r.ids().includes('hull.critical'), false);
});

test('comms triggers: ship lost only when the hull is gone', () => {
  const m = mission(); m.G.hp = 0; m.trig.onEvent({ type: 'destroyed' });
  assert.deepEqual(m.r.ids(), ['ship.destroyed']);
  assert.deepEqual(m.r.spoken[0].parts, ['ship.destroyed', 'cs.viper']);
  const n = mission(); n.G.hp = 10; n.trig.onEvent({ type: 'destroyed' });
  assert.deepEqual(n.r.ids(), []);
});

test('comms triggers: Intercept bomber warning only when that group\'s bombers are alive and closing', () => {
  const run = (moveIn, kill) => {
    const m = mission('intercept'); m.op.phase = 'hunt'; m.step();
    const b = { id: 7, grp: 'UNKNOWN-1', ti: 2, role: 'raid', tx: 0, tz: 0, pos: { x: 100, z: 0 } };
    m.G.enemies.push(b, { id: 8, grp: 'UNKNOWN-1', ti: 1, role: 'escort', pos: { x: 0, z: 0 } });
    m.trig.onEvent({ type: 'identified', id: 'UNKNOWN-1', n: 2 });
    for (let i = 0; i < 9 * 4; i++) { if (moveIn) b.pos.x -= .5; m.step(.25); }
    if (kill) m.G.enemies.length = 0;
    m.step(.25);
    return m.r.ids().includes('intercept.bombers');
  };
  assert.equal(run(true, false), true);
  assert.equal(run(false, false), false);
});

test('comms triggers: after a restore, past moments are not announced again', () => {
  const m = mission(); m.op.phase = 'fight'; m.op.t = 50; m.r.clk.t = 50;
  m.trig.restored(); m.step();
  assert.deepEqual(m.r.ids(), []);
  const e = mission(); e.op.result = 'success'; e.trig.restored(); e.trig.onEvent({ type: 'opEnd', result: 'success' });
  assert.deepEqual(e.r.ids(), []);
});

test('comms: lines are available to the right missions only', () => {
  assert.ok(linesFor('shield').some(l => l.id === 'shield.deploy'));
  assert.ok(!linesFor('convoy').some(l => l.id === 'shield.deploy'));
  assert.ok(linesFor('intercept').some(l => l.id === 'ship.destroyed'));
});
