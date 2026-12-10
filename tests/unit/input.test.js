import { test } from 'node:test';
import assert from 'node:assert/strict';
import { InputManager } from '../../src/input/InputManager.js';
import { KeyboardSource } from '../../src/input/sources/keyboard.js';
import { GamepadSource, applyDeadzone } from '../../src/input/sources/gamepad.js';
import { RemoteSource } from '../../src/input/sources/remote.js';
import { encodeInput, decodeInput, isNewer, BTN } from '../../src/input/remoteProtocol.js';

const fakeTarget = () => ({ addEventListener() {}, removeEventListener() {} });
const key = (k) => ({ key: k, preventDefault() {} });

test('keyboard produces digital ±1 movement and fire taps', () => {
  const im = new InputManager(), kb = im.add(new KeyboardSource(fakeTarget()));
  kb.onDown(key('d')); kb.onDown(key('ArrowUp')); kb.onDown(key(' ')); kb.onDown(key(' '));
  im.update(0);
  assert.equal(im.player(0).moveX, 1);
  assert.equal(im.player(0).moveY, 1);
  assert.equal(im.consumeTaps(0), 2);
  assert.equal(im.consumeTaps(0), 0);
  kb._up(key('d')); im.update(0);
  assert.equal(im.player(0).moveX, 0);
});

test('keyboard actions are emitted with the player slot', () => {
  const im = new InputManager(), kb = im.add(new KeyboardSource(fakeTarget()));
  const got = [];
  im.on('pause', s => got.push(['pause', s])); im.on('music', s => got.push(['music', s])); im.on('guide', s => got.push(['guide', s]));
  kb.onDown(key('Escape')); kb.onDown(key('M')); kb.onDown(key('?'));
  assert.deepEqual(got, [['pause', 0], ['music', 0], ['guide', 0]]);
});

test('sources on different slots drive different players (co-op ready)', () => {
  const im = new InputManager();
  const p1 = im.add(new KeyboardSource(fakeTarget()), 0);
  const r = im.add(new RemoteSource(), 1);
  p1.onDown(key('a'));
  r.receive({ seq: 1, x: 0.5, y: -1, buttons: BTN.FIRE }, 0);
  im.update(10);
  assert.deepEqual([im.player(0).moveX, im.player(0).fireHeld], [-1, false]);
  assert.deepEqual([im.player(1).moveX, im.player(1).moveY, im.player(1).fireHeld], [0.5, -1, true]);
  assert.equal(im.consumeTaps(1), 1);
  assert.throws(() => im.assign(r, 5), RangeError);
});

test('merged movement is clamped to -1..1', () => {
  const im = new InputManager();
  const kb = im.add(new KeyboardSource(fakeTarget()));
  const r = im.add(new RemoteSource());
  kb.onDown(key('d')); r.receive({ seq: 1, x: 1, y: 0, buttons: 0 }, 0);
  im.update(0);
  assert.equal(im.player(0).moveX, 1);
});

test('gamepad: deadzone, stick + d-pad, fire edge and start', () => {
  assert.deepEqual(applyDeadzone(0.1, 0.1), [0, 0]);
  const pad = { connected: true, axes: [1, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0 })) };
  const im = new InputManager(); im.add(new GamepadSource({ getPads: () => [pad] }));
  let pauses = 0; im.on('pause', () => pauses++);
  pad.buttons[0] = { pressed: true, value: 1 }; pad.buttons[9] = { pressed: true, value: 1 };
  im.update(0); im.update(16);
  const p = im.player(0);
  assert.equal(p.moveX, 1);
  assert.equal(p.fireHeld, true);
  assert.equal(im.consumeTaps(0), 1, 'held button taps once');
  assert.equal(pauses, 1);
  pad.axes = [0, 1]; im.update(32);
  assert.equal(p.moveY, -1, 'stick down moves the ship down');
});

test('remote protocol round-trips and rejects junk', () => {
  const pkt = decodeInput(encodeInput({ seq: 65535, x: -1, y: 0.5, buttons: BTN.FIRE | BTN.PAUSE }));
  assert.equal(pkt.seq, 65535);
  assert.equal(pkt.x, -1);
  assert.ok(Math.abs(pkt.y - 0.5) < 0.01);
  assert.equal(pkt.buttons, 5);
  assert.equal(decodeInput(new ArrayBuffer(3)), null);
  assert.equal(decodeInput('hello'), null);
  assert.ok(isNewer(0, 65535), 'wraparound');
  assert.ok(!isNewer(5, 5));
  assert.ok(!isNewer(4, 5));
});

test('remote source drops stale/out-of-order packets and goes neutral when quiet', () => {
  const im = new InputManager(), r = im.add(new RemoteSource({ staleMs: 500 }));
  assert.ok(r.receive(encodeInput({ seq: 10, x: 1, buttons: BTN.FIRE }), 0));
  assert.ok(!r.receive(encodeInput({ seq: 9, x: -1 }), 1));
  im.update(100);
  assert.equal(im.player(0).moveX, 1);
  assert.equal(im.player(0).fireHeld, true);
  im.update(1000);
  assert.equal(im.player(0).moveX, 0);
  assert.equal(im.player(0).fireHeld, false);
});

test('discardTaps and releaseAll clear transient input', () => {
  const im = new InputManager(), kb = im.add(new KeyboardSource(fakeTarget()));
  kb.onDown(key(' ')); kb.onDown(key('d'));
  im.discardTaps(); im.releaseAll(); im.update(0);
  assert.equal(im.consumeTaps(0), 0);
  assert.equal(im.player(0).moveX, 0);
});
