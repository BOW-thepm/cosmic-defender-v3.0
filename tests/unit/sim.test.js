import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nextFloat, seedFromString } from '../../src/sim/rng.js';
import { FixedStepper, STEP, MAX_STEPS_PER_FRAME } from '../../src/sim/time.js';
import { G } from '../../src/core/state.js';
import { schedule, onTimer, runTimers, cancelTimers } from '../../src/sim/timers.js';
import { shuffled } from '../../src/sim/random.js';

test('rng: same seed gives the same sequence; state is one serialisable integer', () => {
  const a = { s: 42 }, b = { s: 42 };
  const xs = Array.from({ length: 50 }, () => nextFloat(a));
  assert.deepEqual(Array.from({ length: 50 }, () => nextFloat(b)), xs);
  assert.ok(xs.every(x => x >= 0 && x < 1));
  const mid = JSON.parse(JSON.stringify(a));
  assert.equal(nextFloat(mid), nextFloat(a), 'a copied state continues identically');
  assert.notEqual(seedFromString('daily:Mon Dec 07 2026'), seedFromString('daily:Tue Dec 08 2026'));
});

test('rng: shuffle draws from the session generator only', () => {
  G.rng = { s: 7 }; const a = shuffled([0, 1, 2, 3, 4, 5, 6]);
  G.rng = { s: 7 }; const b = shuffled([0, 1, 2, 3, 4, 5, 6]);
  assert.deepEqual(a, b); assert.deepEqual([...a].sort(), [0, 1, 2, 3, 4, 5, 6]);
});

test('fixed step: 60 Hz display runs one tick per frame', () => {
  const s = new FixedStepper(); let t = 1000, ticks = 0;
  s.advance(t);
  for (let i = 0; i < 600; i++) { t += 1000 / 60; ticks += s.advance(t); }
  assert.ok(Math.abs(ticks - 600) <= 1, 'ticks ' + ticks);
});

test('fixed step: 120 Hz display runs a tick every other frame and interpolates', () => {
  const s = new FixedStepper(); let t = 1000, ticks = 0, alphas = new Set();
  s.advance(t);
  for (let i = 0; i < 1200; i++) { t += 1000 / 120; ticks += s.advance(t); alphas.add(Math.round(s.alpha() * 2) / 2); }
  assert.ok(Math.abs(ticks - 600) <= 1, 'ticks ' + ticks);
  assert.ok(alphas.has(0.5), 'frames between ticks get alpha ≈ 0.5');
});

test('fixed step: catch-up is capped, excess time dropped (no spiral)', () => {
  const s = new FixedStepper(); s.advance(1);
  assert.equal(s.advance(201), MAX_STEPS_PER_FRAME);
  assert.ok(s.dropped > 0);
  assert.equal(s.advance(201 + STEP * 1000), 1, 'next frame is back to normal');
  s.resetFrame(); assert.equal(s.advance(99999), 0, 'after a pause the first frame adds no time');
});

test('timers: named, fire on their tick in scheduling order, serialisable', () => {
  const log = [];
  onTimer('tA', a => log.push('A' + a)); onTimer('tB', () => log.push('B'));
  G.tick = 0; G.timers = []; G.timerSeq = 0;
  schedule('tA', 1, 1); schedule('tB', 0.5); schedule('tA', 1, 2);
  const copy = JSON.parse(JSON.stringify(G.timers));
  for (let i = 0; i < 29; i++) { G.tick++; runTimers(); } assert.deepEqual(log, []);
  G.tick++; runTimers(); assert.deepEqual(log, ['B']);
  G.tick = 60; runTimers(); assert.deepEqual(log, ['B', 'A1', 'A2']);
  G.timers = copy; G.tick = 60; runTimers(); assert.deepEqual(log, ['B', 'A1', 'A2', 'B', 'A1', 'A2'], 'restored timers fire the same way');
  schedule('tA', 1); cancelTimers('tA'); assert.equal(G.timers.length, 0);
});
