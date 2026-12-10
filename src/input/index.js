// Game-wide input wiring: one InputManager with every local device bound to
// player 1. The remote source is registered but stays idle until the phone
// controller (Phase 2) starts feeding it packets.
//
// Touch: phones and tablets get the on-screen controls (joystick or
// drag-to-steer, FIRE, EMP, BOLT). Devices with a mouse keep the original
// touch behaviour (tap to fire, touch position steers) for touchscreen laptops.
// Settings → Touch controls (auto / on / off) overrides the detection.
import { InputManager } from './InputManager.js';
import { KeyboardSource } from './sources/keyboard.js';
import { MouseSource } from './sources/mouse.js';
import { TouchSource } from './sources/touch.js';
import { TouchControlsSource } from './sources/touchControls.js';
import { GamepadSource } from './sources/gamepad.js';
import { RemoteSource } from './sources/remote.js';
import { measureSafeZones } from '../render/viewport.js';
import { settings, onSettings } from '../core/settings.js';

export const input = new InputManager();
let mouse = null, legacyTouch = null, touchControls = null;

/** True when the device is primarily touch (no fine pointer such as a mouse). */
export function isTouchDevice() {
  const mm = q => typeof matchMedia === 'function' && matchMedia(q).matches;
  return mm('(pointer: coarse)') && !mm('(any-pointer: fine)') || (navigator.maxTouchPoints > 0 && !mm('(any-pointer: fine)'));
}

export function touchUIEnabled(s = settings) {
  return s.touchUI === 'on' || (s.touchUI === 'auto' && isTouchDevice());
}

function applyTouchMode() {
  const on = touchUIEnabled();
  document.body.classList.toggle('touch-ui', on);
  document.body.classList.toggle('tc-drag', settings.controls === 'drag');
  if (on) {
    if (legacyTouch && input.sources.includes(legacyTouch)) input.remove(legacyTouch);
    if (touchControls && !input.sources.includes(touchControls)) input.add(touchControls, 0);
  } else {
    if (touchControls && input.sources.includes(touchControls)) input.remove(touchControls);
    if (legacyTouch && !input.sources.includes(legacyTouch)) input.add(legacyTouch, 0);
  }
  if (mouse) mouse.setEnabled(!on || !isTouchDevice());
  requestAnimationFrame(() => measureSafeZones());
}

export function initInput({ onPause, onGuide, onMusic } = {}) {
  input.add(new KeyboardSource(document), 0);
  mouse = input.add(new MouseSource(document), 0);
  legacyTouch = new TouchSource(document);
  const root = document.getElementById('touch-ui');
  if (root) touchControls = new TouchControlsSource({ root, getSettings: () => settings });
  input.add(new GamepadSource(), 0);
  input.add(new RemoteSource(), 0);
  applyTouchMode();
  onSettings(applyTouchMode);
  const mq = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)');
  if (mq && mq.addEventListener) mq.addEventListener('change', applyTouchMode);
  if (onPause) input.on('pause', onPause);
  if (onGuide) input.on('guide', onGuide);
  if (onMusic) input.on('music', onMusic);
  // Held keys/buttons would otherwise stay "down" after alt-tabbing away.
  window.addEventListener('blur', () => input.releaseAll());
  // The right mouse button is the secondary weapon during play.
  document.addEventListener('contextmenu', e => { if (document.body.classList.contains('in-game')) e.preventDefault(); });
  return input;
}
