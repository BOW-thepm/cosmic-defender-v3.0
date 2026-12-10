import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Pool } from '../../src/core/pool.js';

test('pool reuses released items instead of creating new ones', () => {
  let made = 0;
  const p = new Pool(() => ({ id: ++made }), { onAcquire: o => { o.live = true; }, onRelease: o => { o.live = false; } });
  const a = p.acquire(), b = p.acquire();
  assert.equal(p.created, 2); assert.equal(p.active, 2);
  p.release(a);
  const c = p.acquire();
  assert.equal(c, a, 'released item is handed out again');
  assert.equal(c.live, true);
  assert.equal(p.created, 2);
  for (let i = 0; i < 1000; i++) { const x = p.acquire(); p.release(x); }
  assert.equal(p.created, 3, 'steady churn allocates at most one extra item');
  assert.equal(b.live, true);
});

test('prewarm fills the free list', () => {
  const p = new Pool(() => ({}), { prewarm: 4 });
  assert.equal(p.free, 4); assert.equal(p.created, 4);
});
