// Game-wide input wiring: one InputManager with every local device bound to
// player 1. The remote source is registered but stays idle until the phone
// controller (Phase 2) starts feeding it packets.
import { InputManager } from './InputManager.js';
import { KeyboardSource } from './sources/keyboard.js';
import { MouseSource } from './sources/mouse.js';
import { TouchSource } from './sources/touch.js';
import { GamepadSource } from './sources/gamepad.js';
import { RemoteSource } from './sources/remote.js';

export const input = new InputManager();

export function initInput({ onPause, onGuide, onMusic } = {}) {
  input.add(new KeyboardSource(document), 0);
  input.add(new MouseSource(document), 0);
  input.add(new TouchSource(document), 0);
  input.add(new GamepadSource(), 0);
  input.add(new RemoteSource(), 0);
  if (onPause) input.on('pause', onPause);
  if (onGuide) input.on('guide', onGuide);
  if (onMusic) input.on('music', onMusic);
  // Held keys/buttons would otherwise stay "down" after alt-tabbing away.
  window.addEventListener('blur', () => input.releaseAll());
  return input;
}
