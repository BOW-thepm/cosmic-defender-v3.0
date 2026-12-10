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

// ── Edge clamp: a side edge changes only x, the top/bottom edges only y ──
import * as THREE from 'three';
import { clampToView, SHIP_HALF_W, SHIP_HALF_H } from '../../src/render/viewport.js';

globalThis.innerWidth = 1280; globalThis.innerHeight = 800;
const RECT = { xMin: -.96, xMax: .96, yMin: -.76, yMax: .6 };
// Positions are within the world limits (x ±12, y −5..6.5) that moveShip applies first.
// The game camera rig: above and behind the ship, looking slightly toward it.
function rig(ship) {
  const c = new THREE.PerspectiveCamera(70, 1280 / 800, .1, 700);
  c.position.set(ship.x * .17, ship.y * .07 + 5.5, 14);
  c.lookAt(ship.x * .07, ship.y * .04, 0);
  c.updateMatrixWorld();
  return c;
}
const ndc = (p, c, dx = 0, dy = 0) => new THREE.Vector3(p.x + dx, p.y + dy, p.z).project(c);
const near = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;

test('side edge: x is clamped, y and z are unchanged', () => {
  for (const [x, y] of [[12, 0], [-12, 0], [12, 2.5], [-12, -3]]) {
    const p = new THREE.Vector3(x, y, 5), c = rig(p);
    assert.equal(clampToView(p, c, RECT), true);
    assert.equal(p.y, y); assert.equal(p.z, 5);
    const v = ndc(p, c), ex = Math.abs(ndc(p, c, SHIP_HALF_W).x - v.x);
    assert.ok(near(Math.abs(v.x) + ex, .96, 1e-6), `x edge ${v.x} + ${ex}`);
  }
});

test('top and bottom edges: y is clamped, x and z are unchanged', () => {
  for (const [x, y] of [[0, 6.5], [0, -5], [2, 6.5], [-2, -5]]) {
    const p = new THREE.Vector3(x, y, 5), c = rig(p);
    assert.equal(clampToView(p, c, RECT), true);
    assert.equal(p.x, x); assert.equal(p.z, 5);
    const v = ndc(p, c), ey = Math.abs(ndc(p, c, 0, SHIP_HALF_H).y - v.y);
    assert.ok(near(y > 0 ? v.y + ey : v.y - ey, y > 0 ? .6 : -.76, 1e-4), `y edge ${v.y}`);
  }
});

test('corners: both axes clamped, ship inside the rectangle', () => {
  for (const [x, y] of [[12, 6.5], [-12, 6.5], [12, -5], [-12, -5]]) {
    const p = new THREE.Vector3(x, y, 5), c = rig(p);
    clampToView(p, c, RECT);
    const v = ndc(p, c), ex = Math.abs(ndc(p, c, SHIP_HALF_W).x - v.x), ey = Math.abs(ndc(p, c, 0, SHIP_HALF_H).y - v.y);
    assert.ok(v.x - ex >= -.96 - 1e-4 && v.x + ex <= .96 + 1e-4 && v.y - ey >= -.76 - 1e-4 && v.y + ey <= .6 + 1e-4, JSON.stringify([v.x, v.y, ex, ey]));
  }
});

test('a ship inside the safe area is not moved', () => {
  const p = new THREE.Vector3(1, 1, 5), c = rig(p);
  assert.equal(clampToView(p, c, RECT), false);
  assert.deepEqual([p.x, p.y, p.z], [1, 1, 5]);
});

test('holding against a side edge for 8 s does not sink the ship', () => {
  // Push right at full speed for 480 ticks with the camera following, as in the game.
  const p = new THREE.Vector3(0, 0, 5), cam = { x: 0, y: 5.5, z: 14 };
  for (let i = 0; i < 480; i++) {
    p.x = Math.min(12, p.x + .3);
    const c = new THREE.PerspectiveCamera(70, 1280 / 800, .1, 700);
    c.position.set(cam.x, cam.y, cam.z); c.lookAt(p.x * .07, p.y * .04, 0); c.updateMatrixWorld();
    clampToView(p, c, RECT);
    const k = Math.min(1, 3.5 / 60); cam.x += (p.x * .17 - cam.x) * k; cam.y += (p.y * .07 + 5.5 - cam.y) * k;
  }
  assert.equal(p.y, 0);
  assert.ok(p.x > 5 && p.x < 12, `x ${p.x}`);
});
