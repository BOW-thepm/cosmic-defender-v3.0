// Gamepad API (standard mapping). Left stick or D-pad moves; A / RB / RT fire
// (held = auto-repeat); Y special (EMP); X / LB secondary (heavy bolt);
// Start pauses; Back/Select opens the guide.
// Pads are mapped to player slots by pad index via `slotForPad` (default:
// every pad drives this source's slot), so a second pad can be bound to
// player 2 for co-op later.
export const DEADZONE = 0.2;
const FIRE = [0, 5, 7], SPECIAL = [3], SECONDARY = [2, 4], START = 9, BACK = 8, DUP = 12, DDOWN = 13, DLEFT = 14, DRIGHT = 15;

export function applyDeadzone(x, y, dz = DEADZONE) {
  const mag = Math.hypot(x, y);
  if (mag < dz) return [0, 0];
  const scaled = Math.min(1, (mag - dz) / (1 - dz)) / mag;
  return [x * scaled, y * scaled];
}

const pressed = b => !!b && (typeof b === 'object' ? b.pressed || b.value > 0.5 : b === 1);

export class GamepadSource {
  constructor({ getPads = () => (navigator.getGamepads ? navigator.getGamepads() : []), padIndex = null } = {}) {
    this.name = 'gamepad';
    this.getPads = getPads;
    this.padIndex = padIndex;     // null = first connected pad
    this.prev = { fire: false, start: false, back: false, special: false, secondary: false };
    this.connected = false;
  }

  pad() {
    const pads = this.getPads() || [];
    if (this.padIndex != null) return pads[this.padIndex] || null;
    for (const p of pads) if (p && p.connected !== false) return p;
    return null;
  }

  contribute(p) {
    const pad = this.pad();
    this.connected = !!pad;
    if (!pad) { this.release(); return; }
    const b = pad.buttons || [], a = pad.axes || [];
    let [x, y] = applyDeadzone(a[0] || 0, a[1] || 0);
    x += (pressed(b[DRIGHT]) ? 1 : 0) - (pressed(b[DLEFT]) ? 1 : 0);
    y += (pressed(b[DDOWN]) ? 1 : 0) - (pressed(b[DUP]) ? 1 : 0);
    p.moveX += x;
    p.moveY -= y;                       // stick down is +y; game up is +y
    const fire = FIRE.some(i => pressed(b[i]));
    if (fire) p.fireHeld = true;
    if (fire && !this.prev.fire) this.manager.tap(this.slot);
    const start = pressed(b[START]), back = pressed(b[BACK]);
    if (start && !this.prev.start) this.manager.emit('pause', this.slot);
    if (back && !this.prev.back) this.manager.emit('guide', this.slot);
    const special = SPECIAL.some(i => pressed(b[i])), secondary = SECONDARY.some(i => pressed(b[i]));
    if (special && !this.prev.special) this.manager.press(this.slot, 'special');
    if (secondary && !this.prev.secondary) this.manager.press(this.slot, 'secondary');
    Object.assign(this.prev, { fire, start, back, special, secondary });
  }

  release() { for (const k in this.prev) this.prev[k] = false; }
}
