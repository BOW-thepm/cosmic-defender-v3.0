// Communications rules engine and triggers (Phase 2.3c-5), with a fake clock and a fake speaker.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createController } from '../../src/comms/controller.js';
import { createTriggers } from '../../src/comms/triggers.js';
import { LINES, LINE, CLIPS, linesFor, clipKeysOf, render, SECTOR_IDS, MAX_WORDS } from '../../src/data/comms/harrow.js';
import { CALLSIGNS, callsignKey, callsignName } from '../../src/data/comms/speakers.js';
import { SHIPS } from '../../src/data/ships.js';

function rig() {
  const clk = { t: 0, wall: 0 };
  const spoken = [], stopped = [];
  const ctrl = createController({
    clock: () => ({ ...clk }), lines: LINES, seed: 12345,
    speak: tx => { spoken.push(tx); const h = { busyUntil: clk.wall + 3000, stop: () => stopped.push(tx.line.id) }; return h; },
  });
  const advance = (s) => { clk.t += s; clk.wall += s * 1000; ctrl.tick(); };
  return { clk, ctrl, spoken, stopped, advance, ids: () => spoken.map(x => x.line.id) };
}
const V = { cs: 'cs.viper', name: 'Viper' };

test('comms: every line has a clip for each part, and every clip is used', () => {
  const used = new Set();
  for (const l of LINES) for (const k of clipKeysOf(l, V)) { assert.ok(CLIPS[k], `${l.id} needs clip ${k}`); used.add(k); }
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
    const r = render(LINE['shield.deploy'].variants[0], v);
    assert.deepEqual(r.parts, ['cs.' + id, 'shield.deploy']);
    assert.ok(r.text.startsWith(callsignName(id) + ', this is Command.'));
  }
  assert.equal(new Set(Object.values(CALLSIGNS)).size, 7);
});

test('comms: corrected script - sector damage names each attacked sector, only F says tank farm', () => {
  assert.deepEqual(SECTOR_IDS, ['A', 'C', 'D', 'E', 'F']);
  for (const s of SECTOR_IDS) {
    const vs = LINE['shield.sector.' + s].variants.map(v => v.t);
    assert.equal(vs.length, 2);
    for (const t of vs) { assert.ok(s === 'F' ? /Sector F|tank farm/.test(t) : t.includes('Sector ' + s)); assert.equal(t.includes('tank farm'), s === 'F'); }
  }
  assert.match(LINE['convoy.fail'].variants[0].t, /Return to Harrow\./);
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
  const G = { running: true, paused: false, hp: 100, maxHp: 100, shield: 50, maxShield: 50, sel: 0, enemies: [] };
  const op = { id, t: 0, phase: 'deploy', integrity: 130, maxIntegrity: 130, wave: 0, waves: 4, result: null, reason: '',
    tanker: { hull: 100, maxHull: 100, s: 0, length: 600, arrived: false }, ambush: 0, ambushes: 4,
    groups: [{ id: 'UNKNOWN-1', spawned: false, ident: false, done: false, est: null }, { id: 'UNKNOWN-2', spawned: false, ident: false, done: false, est: null }] };
  const r = rig();
  const trig = createTriggers({ ctrl: r.ctrl, read: () => ({ G, op }) });
  const step = (s = 1 / 60) => { op.t += s; r.clk.t = op.t; r.clk.wall += s * 1000; trig.frame(); r.ctrl.tick(); };
  return { G, op, r, trig, step };
}

test('comms triggers: Shield deployment once, on the deploy phase, with the ship callsign', () => {
  const m = mission(); m.G.sel = SHIPS.findIndex(s => s.id === 'titan');
  m.step(); m.step();
  assert.deepEqual(m.r.ids(), ['shield.deploy']);
  assert.equal(m.r.spoken[0].parts[0], 'cs.titan');
  assert.ok(m.r.spoken[0].text.startsWith('Titan, '));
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

// ── Stage C: the complete Harrow library ──
import { MISSIONS } from '../../src/data/missions.js';
import { toWorld } from '../../src/data/harrow.js';
import { CHATTER_MAX } from '../../src/comms/controller.js';

const ALL = SHIPS.map(s => ({ id: s.id, cs: callsignKey(s.id), name: callsignName(s.id) }));

test('comms C: every variant is short (subtitles stay concise) and has its own clip', () => {
  for (const l of LINES) for (const v of l.variants) {
    for (const s of ALL) {
      const words = render(v, s).text.split(/\s+/).length;
      assert.ok(words <= MAX_WORDS, `${v.k} has ${words} words`);
    }
    assert.ok(CLIPS[v.k], v.k);
  }
  const keys = LINES.flatMap(l => l.variants.map(v => v.k));
  assert.equal(new Set(keys).size, keys.length, 'clip keys unique');
});

test('comms C: callsign used consistently - subtitle names the ship exactly when its callsign clip plays, in the same place', () => {
  for (const l of LINES) for (const v of l.variants) for (const s of ALL) {
    const r = render(v, s), has = r.text.includes(s.name), at = r.parts.indexOf(s.cs);
    assert.equal(has, at >= 0, `${v.k} for ${s.id}`);
    if (!has) continue;
    if (r.text.startsWith(s.name + ',')) assert.equal(at, 0);
    else if (r.text.startsWith(`Command to ${s.name}.`)) assert.deepEqual(r.parts.slice(0, 2), ['cmd.to', s.cs]);
    else { assert.ok(r.text.endsWith(s.name + '.')); assert.equal(at, r.parts.length - 1); }
    for (const o of ALL) if (o.id !== s.id) assert.ok(!r.parts.includes(o.cs));
  }
  // Lines that address the pilot carry the callsign in at least one variant.
  for (const id of ['shield.deploy', 'convoy.deploy', 'intercept.deploy', 'shield.contact', 'shield.critical', 'convoy.critical', 'intercept.imminent', 'shield.fail', 'hull.critical', 'shields.down', 'ship.destroyed'])
    assert.ok(LINE[id].variants.every(v => v.t.includes('{cs}')), id);
});

test('comms C: wording that names waves, ambushes and contacts matches the mission data', () => {
  const S = MISSIONS.find(m => m.id === 'shield'), C = MISSIONS.find(m => m.id === 'convoy'), I = MISSIONS.find(m => m.id === 'intercept');
  // Shield wave 2: fighters raiding Sector D (process), with an escort, from the north.
  const w2 = S.waves[1].groups;
  assert.ok(w2.some(g => g.ti === 1 && g.role === 'raid' && g.aim === 'D') && w2.some(g => g.role === 'escort') && /NORTH/.test(S.waves[1].name));
  // Wave 3: bombers on A (receiving / berth) and E (crew habitat), from opposite sides.
  const b3 = S.waves[2].groups.filter(g => g.ti === 2);
  assert.deepEqual(b3.map(g => g.aim).sort(), ['A', 'E']);
  assert.ok(Math.sign(b3[0].from[0]) !== Math.sign(b3[1].from[0]));
  // Wave 4: the last and the largest, bombers on C (fractionation).
  const size = w => w.groups.reduce((a, g) => a + g.n, 0);
  assert.equal(S.waves.length, 4);
  assert.ok(S.waves.slice(0, 3).every(w => size(w) < size(S.waves[3])));
  assert.ok(S.waves[3].groups.some(g => g.ti === 2 && g.aim === 'C'));
  // Convoy: ahead / flank (fighters on the tanker) / bombers astern / last one at the buoy.
  assert.deepEqual(C.ambushes.map(a => a.name), ['INTERCEPTORS AHEAD', 'FLANKING ATTACK', 'BOMBERS ASTERN', 'LAST AMBUSH AT THE BUOY']);
  assert.ok(C.ambushes[1].groups.some(g => g.ti === 1 && g.aim === 'tanker'));
  assert.ok(C.ambushes[2].groups.some(g => g.ti === 2 && g.aim === 'tanker'));
  assert.equal(C.tanker.name, 'HTV KESSEL'); assert.ok(C.tanker.slow < C.tanker.speed);
  // Intercept: two groups, both with bombers at the core.
  assert.equal(I.contacts.length, 2);
  for (const c of I.contacts) assert.ok(c.members.some(m => m.ti === 2 && m.then === 'raid'));
});

test('comms C: variants never repeat back to back, and do not use Math.random', () => {
  const r = rig(), rnd = Math.random;
  Math.random = () => { throw new Error('Math.random used'); };
  try {
    for (let i = 0; i < 100; i++) { r.ctrl.offer('shield.break', V); r.advance(30); }
  } finally { Math.random = rnd; }
  const ks = r.ctrl.history().map(e => e.k);
  assert.ok(ks.length >= 60);
  for (let i = 1; i < ks.length; i++) assert.notEqual(ks[i], ks[i - 1]);
  assert.equal(new Set(ks).size, 3);
  // A variant the trigger chose from the state is used as given.
  const q = rig(); q.ctrl.offer('intercept.down', { ...V, variant: 2 });
  assert.equal(q.spoken[0].text, 'One group down. Finish off the other.');
});

test('comms C: priority - same priority never cuts in; a nearly finished line is not clipped', () => {
  const r = rig();
  r.ctrl.offer('shield.critical', V);              // p1
  r.ctrl.offer('convoy.critical', V);              // p1: waits
  assert.deepEqual(r.ids(), ['shield.critical']); assert.equal(r.ctrl.state().pending, 'convoy.critical');
  const n = rig();
  n.ctrl.offer('shield.deploy', V);                // p6, busy 3000 ms
  n.clk.wall += 2600;                              // 400 ms left
  n.ctrl.offer('shield.sector.D', V);              // p3 does not clip it…
  assert.deepEqual(n.ids(), ['shield.deploy']); assert.equal(n.ctrl.state().pending, 'shield.sector.D');
  n.clk.wall += 450; n.ctrl.tick();                // …and goes straight after
  assert.deepEqual(n.ids(), ['shield.deploy', 'shield.sector.D']);
  assert.deepEqual(n.stopped, []);
  // Imminent loss (p1, not an end line) cuts off a wave call.
  const i = rig(); i.ctrl.offer('convoy.ambush.2', V); i.ctrl.offer('convoy.critical', V);
  assert.deepEqual(i.stopped, ['convoy.ambush.2']); assert.equal(i.ctrl.state().ended, false);
});

test('comms C: at most three non-urgent transmissions per 20 s; extras dropped, a wave call waits, warnings exempt', () => {
  assert.equal(CHATTER_MAX, 3);
  const r = rig();
  for (const id of ['convoy.undock', 'convoy.clear', 'convoy.half']) { r.ctrl.offer(id, V); r.advance(3.1); }
  r.ctrl.offer('convoy.buoy', V);                 // 4th p5 inside 20 s: dropped, not queued
  assert.ok(r.ctrl.log().some(e => e.id === 'convoy.buoy' && e.why === 'chatter'));
  assert.equal(r.ctrl.state().pending, null);
  r.ctrl.offer('convoy.damage', V);               // p3: exempt
  assert.equal(r.ids().at(-1), 'convoy.damage');
  r.advance(3.1);
  r.ctrl.offer('convoy.ambush.3', V);             // p4: waits for room
  assert.equal(r.ctrl.state().pending, 'convoy.ambush.3');
  r.advance(3); r.advance(3);                     // 9.3 → 15.3 s: still full
  assert.ok(!r.ids().includes('convoy.ambush.3'));
  // ttl 6 s: by the time the window frees (20 s after the first line) it has expired, so it is dropped
  r.advance(3);
  assert.ok(!r.ids().includes('convoy.ambush.3'));
  assert.ok(r.ctrl.log().some(e => e.id === 'convoy.ambush.3' && e.why === 'expired'));
  // A wave call that arrives just before the window frees does play, once it frees.
  const w = rig();
  for (const id of ['convoy.undock', 'convoy.clear', 'convoy.half']) { w.ctrl.offer(id, V); w.advance(3.1); }
  w.advance(9.5);                                   // 18.8 s after the first line
  w.ctrl.offer('convoy.ambush.4', V); w.advance(1.5);
  assert.equal(w.ids().at(-1), 'convoy.ambush.4');
});

// Fuller fake state for the mission triggers.
const enemy = (grp, extra = {}) => ({ id: Math.random(), grp, ti: 0, role: 'raid', pos: { x: 0, z: 0 }, ...extra });
const fly = (m, s, dt = 1 / 30) => { for (let k = 0; k < s / dt; k++) m.step(dt); };
const played = m => m.r.ids();

test('comms C Shield: wave calls only while that wave is alive; break or "not a scratch" after a wave; critical once', () => {
  const m = mission(); m.step(); fly(m, 4); m.op.phase = 'active';
  m.G.enemies.push(enemy('w0.0'), enemy('w0.1'));
  m.trig.onEvent({ type: 'opWave', i: 0, of: 4 }); fly(m, 4);
  assert.ok(played(m).includes('shield.contact'));
  assert.deepEqual(m.r.spoken.find(x => x.line.id === 'shield.contact').parts, ['cmd.to', 'cs.viper', 'shield.contact']);
  // Unhurt wave → "not a scratch"; a hurt wave → a break line.
  m.G.enemies.length = 0; m.op.phase = 'break'; m.op.wave = 1;
  m.trig.onEvent({ type: 'waveClear', wave: 1 }); fly(m, 4);
  assert.equal(played(m).at(-1), 'shield.clean');
  m.op.phase = 'active'; m.G.enemies.push(enemy('w1.0'));
  m.trig.onEvent({ type: 'opWave', i: 1, of: 4 }); fly(m, 4);
  m.op.integrity -= 5; m.G.enemies.length = 0; m.op.phase = 'break'; m.op.wave = 2; fly(m, 25);
  m.trig.onEvent({ type: 'waveClear', wave: 2 }); fly(m, 4);
  assert.equal(played(m).at(-1), 'shield.break');
  assert.equal(played(m).filter(x => x === 'shield.clean').length, 1);
  // A wave already beaten when its call would play is not announced.
  const s = mission(); s.step(); fly(s, 4); s.op.phase = 'active';
  s.trig.onEvent({ type: 'opWave', i: 2, of: 4 }); fly(s, 1);
  assert.ok(!played(s).includes('shield.wave.3'));
  assert.ok(s.r.ctrl.log().some(e => e.id === 'shield.wave.3' && e.why === 'stale'));
  // Refinery critical: once, at 25 %, while raiders are at it.
  const c = mission(); c.step(); fly(c, 4); c.op.phase = 'active'; c.G.enemies.push(enemy('w3.0'));
  c.op.integrity = 30; fly(c, 1); c.op.integrity = 20; fly(c, 1); c.op.integrity = 10; fly(c, 1);
  assert.equal(played(c).filter(x => x === 'shield.critical').length, 1);
});

test('comms C Convoy: undocking, ambushes, damage, slowing, critical, clear, progress and success match the tanker state', () => {
  const m = mission('convoy'); m.step(); fly(m, 6);
  assert.ok(played(m).includes('convoy.deploy'));
  m.op.phase = 'escort'; m.trig.onEvent({ type: 'opPhase' }); fly(m, 5);
  assert.equal(played(m).at(-1), 'convoy.undock');
  const T = m.op.tanker;
  m.op.ambush = 1; m.G.enemies.push(enemy('a0.0', { aim: 'tanker' }), enemy('a0.1', { aim: 'tanker' }));
  m.trig.onEvent({ type: 'opWave', i: 0, of: 4 }); fly(m, 6);
  assert.equal(played(m).at(-1), 'convoy.ambush.1');
  // Damage: grouped; then "slowing down" only below half hull; critical at 20 %.
  for (let k = 0; k < 10; k++) { m.trig.onEvent({ type: 'strike', target: 'tanker' }); T.hull -= 1; m.step(.1); }
  fly(m, 5);
  assert.equal(played(m).filter(x => x === 'convoy.damage').length, 1);
  assert.ok(!played(m).includes('convoy.slowed'));
  T.hull = 45; fly(m, 5);
  assert.equal(played(m).at(-1), 'convoy.slowed');
  T.hull = 18; fly(m, 5);
  assert.equal(played(m).at(-1), 'convoy.critical');
  // Ambush beaten off with more to come → clear; halfway said only when quiet.
  fly(m, 21); m.G.enemies.length = 0; fly(m, 3);
  assert.equal(played(m).at(-1), 'convoy.clear');
  fly(m, 21); T.s = 310; fly(m, 3);
  assert.equal(played(m).at(-1), 'convoy.half');
  fly(m, 21); T.s = 560; fly(m, 3);
  assert.equal(played(m).at(-1), 'convoy.buoy');
  // Success: the variant follows the hull at the end.
  m.op.result = 'success'; T.arrived = true; m.trig.onEvent({ type: 'opEnd', result: 'success' });
  assert.equal(played(m).at(-1), 'convoy.success.low');
  const h = mission('convoy'); h.op.result = 'success'; h.op.tanker.hull = 80; h.trig.onEvent({ type: 'opEnd', result: 'success' });
  assert.deepEqual(played(h), ['convoy.success.high']);
  // Halfway passed during a fight and well behind her: never said late.
  const q = mission('convoy'); q.step(); q.op.phase = 'escort'; q.G.enemies.push(enemy('a1.0', { aim: 'tanker' }));
  q.op.tanker.s = 320; fly(q, 2); q.op.tanker.s = 380; q.G.enemies.length = 0; fly(q, 2);
  assert.ok(!played(q).includes('convoy.half'));
});

test('comms C Intercept: contacts, closing, identification, one group down (by the other group\'s state), imminent and failure', () => {
  const m = mission('intercept'); m.step(); fly(m, 6);
  assert.ok(played(m).includes('intercept.deploy'));
  m.op.phase = 'hunt';
  const [g1, g2] = m.op.groups;
  g1.spawned = true; g1.est = { x: 0, z: 0, r: 60 };
  m.trig.onEvent({ type: 'contact', id: 'UNKNOWN-1' }); fly(m, 6);
  assert.equal(played(m).at(-1), 'intercept.contact.1');
  g1.est.r = 40; fly(m, 2); assert.ok(!played(m).includes('intercept.closing'));
  g1.est.r = 25; fly(m, 2); g1.est.r = 20; fly(m, 2);
  assert.equal(played(m).filter(x => x === 'intercept.closing').length, 1);
  const far = toWorld(0, 0, -200);
  m.G.enemies.push(enemy('UNKNOWN-1', { ti: 2, pos: { x: far[0], z: far[2] }, tx: 0, tz: 0 }));
  g1.ident = true; m.trig.onEvent({ type: 'identified', id: 'UNKNOWN-1', n: 1 }); fly(m, 6);
  assert.equal(played(m).at(-1), 'intercept.ident.1');
  // First group destroyed while the second is not yet up: "stand by, still listening".
  m.G.enemies.length = 0; g1.done = true; fly(m, 21);
  m.trig.onEvent({ type: 'opClear', id: 'UNKNOWN-1' }); fly(m, 4);
  assert.equal(m.r.spoken.at(-1).variant, 'intercept.down.wait');
  // Second contact, then a formation ship 15 u from the perimeter: imminent, with the callsign; failure on crossing.
  g2.spawned = true; m.trig.onEvent({ type: 'contact', id: 'UNKNOWN-2' }); fly(m, 6);
  assert.equal(played(m).at(-1), 'intercept.contact.2');
  const near = toWorld(0, 0, -110);
  m.G.enemies.push(enemy('UNKNOWN-2', { role: 'form', pos: { x: near[0], z: near[2] } })); fly(m, 2);
  assert.equal(played(m).at(-1), 'intercept.imminent');
  assert.equal(m.r.spoken.at(-1).parts[0], 'cs.viper');
  m.op.result = 'failed'; m.op.reason = 'Hostiles crossed the refinery perimeter'; m.trig.onEvent({ type: 'opEnd', result: 'failed' });
  assert.equal(played(m).at(-1), 'intercept.fail');
  // Down variants follow the other group's state.
  for (const [other, k] of [[{ spawned: true, ident: false }, 'intercept.down.scope'], [{ spawned: true, ident: true }, 'intercept.down.finish']]) {
    const q = mission('intercept'); q.op.phase = 'hunt'; q.step(); fly(q, 13);
    Object.assign(q.op.groups[1], other); q.op.groups[0].done = true;
    q.trig.onEvent({ type: 'opClear', id: 'UNKNOWN-1' }); fly(q, 1);
    assert.equal(q.r.spoken.at(-1).variant, k);
  }
  // Ship destroyed is not a perimeter failure: no intercept.fail.
  const d = mission('intercept'); d.op.result = 'failed'; d.op.reason = 'Your ship was destroyed'; d.trig.onEvent({ type: 'opEnd', result: 'failed' });
  assert.deepEqual(played(d), []);
});

test('comms C shields down: only on the transition to zero, not while the hull is critical, not again until recharged', () => {
  const m = mission(); m.step(); fly(m, 10); m.op.phase = 'active';
  m.G.shield = 0; fly(m, 3);
  assert.equal(played(m).filter(x => x === 'shields.down').length, 1);
  m.G.shield = 10; fly(m, 1); m.G.shield = 0; fly(m, 60);          // flickers at zero: no repeat (not recharged past half)
  assert.equal(played(m).filter(x => x === 'shields.down').length, 1);
  m.G.shield = 40; fly(m, 1); m.G.shield = 0; fly(m, 3);          // recharged, then down again, cooldown long passed
  assert.equal(played(m).filter(x => x === 'shields.down').length, 2);
  // Hull already critical: hull.critical is the warning, not shields.down.
  const h = mission(); h.step(); fly(h, 10); h.G.hp = 20; h.G.shield = 0; fly(h, 3);
  assert.ok(played(h).includes('hull.critical')); assert.ok(!played(h).includes('shields.down'));
  // Starting a mission with shields at zero is not a transition.
  const z = mission(); z.G.shield = 0; z.step(); fly(z, 10);
  assert.ok(!played(z).includes('shields.down'));
});

test('comms C restore: nothing already announced is said again, in any mission', () => {
  // Shield: restored in wave 3 (two waves sent and beaten), refinery at 20 %, shields down.
  const s = mission(); Object.assign(s.op, { phase: 'active', wave: 2, integrity: 26, t: 120 }); s.r.clk.t = 120;
  s.G.shield = 0; s.G.enemies.push(enemy('w2.0'));
  s.trig.restored(); fly(s, 30);
  assert.deepEqual(played(s), []);
  // Convoy: past halfway, two ambushes sent, hull 40 %.
  const c = mission('convoy'); Object.assign(c.op, { phase: 'escort', ambush: 2, t: 90 }); c.r.clk.t = 90;
  Object.assign(c.op.tanker, { s: 330, hull: 40 }); c.G.enemies.push(enemy('a1.0', { aim: 'tanker' }));
  c.trig.restored(); fly(c, 30);
  assert.deepEqual(played(c), []);
  // Intercept: group 1 identified, group 2 on the scope close in.
  const i = mission('intercept'); Object.assign(i.op, { phase: 'hunt', t: 80 }); i.r.clk.t = 80;
  Object.assign(i.op.groups[0], { spawned: true, ident: true }); Object.assign(i.op.groups[1], { spawned: true, est: { x: 0, z: 0, r: 20 } });
  i.G.enemies.push(enemy('UNKNOWN-1', { ti: 1, role: 'escort', pos: { x: 9999, z: 9999 } }));
  i.trig.restored(); fly(i, 30);
  assert.deepEqual(played(i), []);
});
