// One tick's worth of player input: the only thing step() reads from devices.
//
// The render loop samples the InputManager once per frame. Continuous controls
// (movement, steering, fire held) apply to every tick run that frame; discrete
// presses (fire taps, EMP, bolt) and drag displacement are applied on the first
// tick only, so a press is never doubled or lost when a frame runs 0–5 ticks.
// Scripted tests feed TickInputs directly, which makes runs reproducible.
export function emptyInput() {
  return { mx: 0, my: 0, sx: 0, sy: 0, fire: false, taps: 0, spc: 0, sec: 0, dx: 0, dy: 0 };
}

/** Build the input for one tick from the player's ControlState. `first` = first tick of this frame. */
export function sampleInput(input, slot, first, out = emptyInput()) {
  const c = input.player(slot);
  out.mx = c.moveX; out.my = c.moveY; out.sx = c.steerX; out.sy = c.steerY; out.fire = !!c.fireHeld;
  if (first) {
    out.taps = input.consumeTaps(slot); out.spc = input.consume(slot, 'special'); out.sec = input.consume(slot, 'secondary');
    out.dx = c.dragX || 0; out.dy = c.dragY || 0; c.dragX = 0; c.dragY = 0;
  } else { out.taps = 0; out.spc = 0; out.sec = 0; out.dx = 0; out.dy = 0; }
  return out;
}
