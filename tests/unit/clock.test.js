import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GameClock, MAX_STEP } from '../../src/core/clock.js';

test('first tick after reset/resetFrame yields dt = 0', () => {
  const c = new GameClock();
  assert.equal(c.tick(1000), 0);
  assert.ok(Math.abs(c.tick(1016) - 0.016) < 1e-9);
  c.resetFrame();
  assert.equal(c.tick(9000), 0, 'a long pause must not produce a huge step');
});

test('dt is capped at MAX_STEP like the original loop', () => {
  const c = new GameClock();
  c.tick(0.0001); c.tick(500);
  assert.equal(c.time, MAX_STEP);
});

test('timers fire on game time, in order, exactly once', () => {
  const c = new GameClock(), log = [];
  c.after(1, () => log.push('a'));
  c.after(0.5, () => log.push('b'));
  c.advance(0.4); assert.deepEqual(log, []);
  c.advance(0.7); assert.deepEqual(log, ['b', 'a']);
  c.advance(5); assert.deepEqual(log, ['b', 'a']);
});

test('time does not pass while the clock is not ticked (pause)', () => {
  const c = new GameClock(); let fired = false;
  c.after(1, () => { fired = true; });
  c.tick(0); c.tick(16);
  // paused: no ticks for 10 s, then resume with resetFrame
  c.resetFrame(); c.tick(10016);
  assert.equal(fired, false);
});

test('reset drops pending timers; cancel removes one', () => {
  const c = new GameClock(); let n = 0;
  const id = c.after(0.1, () => n++);
  c.after(0.1, () => n++);
  c.cancel(id); assert.equal(c.pending, 1);
  c.reset(); c.advance(1);
  assert.equal(n, 0);
});
