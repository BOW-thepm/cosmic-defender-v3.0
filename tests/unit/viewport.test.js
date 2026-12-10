import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fovFor, verticalBounds, BASE_FOV, MAX_FOV } from '../../src/render/viewport.js';

test('landscape and desktop keep the original 70° field of view', () => {
  assert.equal(fovFor(16 / 9), BASE_FOV);
  assert.equal(fovFor(844 / 390), BASE_FOV);
});

test('portrait widens the field of view, up to the cap', () => {
  const f = fovFor(390 / 844);
  assert.ok(f > BASE_FOV && f <= MAX_FOV, `fov ${f}`);
  assert.equal(fovFor(0.1), MAX_FOV);
});

const box = (left, top, right, bottom) => ({ left, top, right, bottom });
const Z = { w: 800, h: 400, top: [box(10, 10, 120, 70), box(360, 10, 440, 90), box(650, 10, 790, 140)], bottom: [box(20, 260, 150, 390), box(330, 350, 470, 390), box(640, 270, 790, 390)] };

test('zones only limit the ship while it is in line with them', () => {
  assert.deepEqual(verticalBounds(200, 300, 800, 400, Z), { top: 6, bottom: 394 });     // clear gap
  assert.deepEqual(verticalBounds(380, 420, 800, 400, Z), { top: 96, bottom: 344 });    // under score, above ammo
  assert.deepEqual(verticalBounds(700, 760, 800, 400, Z), { top: 146, bottom: 264 });   // radar corner, fire button
  assert.deepEqual(verticalBounds(100, 400, 800, 400, Z), { top: 96, bottom: 254 });    // spans several zones
});

test('stale or missing zones fall back to the fixed safe rectangle', () => {
  assert.equal(verticalBounds(0, 10, 800, 400, null), null);
  assert.equal(verticalBounds(0, 10, 801, 400, Z), null);
});
