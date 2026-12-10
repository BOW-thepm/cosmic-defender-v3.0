import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stickVector, clampKnob, STICK_RADIUS, STICK_DEADZONE } from '../../src/input/sources/touchControls.js';
import { InputManager } from '../../src/input/InputManager.js';
import { KeyboardSource } from '../../src/input/sources/keyboard.js';
import { GamepadSource } from '../../src/input/sources/gamepad.js';
import { RemoteSource } from '../../src/input/sources/remote.js';
import { BTN, encodeInput, decodeInput } from '../../src/input/remoteProtocol.js';

const near = (a, b, eps = 1e-6) => Math.abs(a - b) < eps;

test('joystick: dead zone, full deflection, direction and screen-y inversion', () => {
  assert.deepEqual(stickVector(STICK_RADIUS * STICK_DEADZONE * .9, 0), [0, 0]);
  const [x, y] = stickVector(STICK_RADIUS, 0); assert.ok(near(x, 1) && near(y, 0));
  const [ux, uy] = stickVector(0, -STICK_RADIUS); assert.ok(near(ux, 0) && near(uy, 1)); // screen up = game up
  const [dx, dy] = stickVector(STICK_RADIUS * 3, STICK_RADIUS * 3); // beyond the rim clamps to magnitude 1
  assert.ok(near(Math.hypot(dx, dy), 1));
});

test('joystick: sensitivity is a gain (2× reaches full speed at about half deflection)', () => {
  const half = STICK_RADIUS * (STICK_DEADZONE + (1 - STICK_DEADZONE) / 2);
  const [a] = stickVector(half, 0, STICK_RADIUS, 1);
  const [b] = stickVector(half, 0, STICK_RADIUS, 2);
  assert.ok(a > 0.5 && a < 0.6, 'sens 1 at half travel ≈ 0.55 (curve)');
  assert.ok(near(b, 1), 'sens 2 at half travel = full');
  const [c] = stickVector(half, 0, STICK_RADIUS, 0.5);
  assert.ok(c < a, 'sens 0.5 is slower');
});

test('knob is limited to the base radius', () => {
  const [x, y] = clampKnob(300, 400);
  assert.ok(near(Math.hypot(x, y), STICK_RADIUS));
  assert.deepEqual(clampKnob(10, 5), [10, 5]);
});

const fakeTarget = () => ({ addEventListener() {}, removeEventListener() {} });

test('special / secondary presses are counted per player and consumed once', () => {
  const im = new InputManager(); const kb = im.add(new KeyboardSource(fakeTarget()));
  kb.onDown({ key: 'e', preventDefault() {} }); kb.onDown({ key: 'q', preventDefault() {} });
  kb.onDown({ key: 'e', repeat: true, preventDefault() {} }); // OS key repeat ignored
  assert.equal(im.consume(0, 'special'), 1);
  assert.equal(im.consume(0, 'secondary'), 1);
  assert.equal(im.consume(0, 'special'), 0);
  im.press(0, 'special'); im.drag(0, .1, -.2); im.discardTaps();
  assert.equal(im.consume(0, 'special'), 0);
  assert.deepEqual(im.consumeDrag(0), [0, 0]);
});

test('gamepad Y = special, X / LB = secondary (edge-triggered)', () => {
  const btn = p => ({ pressed: p, value: p ? 1 : 0 });
  let pressed = [3, 2];
  const pad = () => [{ connected: true, axes: [0, 0], buttons: Array.from({ length: 17 }, (_, i) => btn(pressed.includes(i))) }];
  const im = new InputManager(); im.add(new GamepadSource({ getPads: pad }));
  im.update(0); im.update(16);
  assert.equal(im.consume(0, 'special'), 1);
  assert.equal(im.consume(0, 'secondary'), 1);
  pressed = []; im.update(32);
  pressed = [4]; im.update(48);
  assert.equal(im.consume(0, 'secondary'), 1);
});

test('remote packets carry special and secondary buttons', () => {
  const pkt = decodeInput(encodeInput({ seq: 3, buttons: BTN.ABILITY | BTN.SECONDARY }));
  assert.equal(pkt.buttons, BTN.ABILITY | BTN.SECONDARY);
  const im = new InputManager(); const r = im.add(new RemoteSource());
  r.beginLink(); r.receive(encodeInput({ seq: 1 }), 0);
  r.receive(encodeInput({ seq: 2, buttons: pkt.buttons }), 0); im.update(1);
  assert.equal(im.consume(0, 'special'), 1);
  assert.equal(im.consume(0, 'secondary'), 1);
});
