// On-screen touch controls for phones and tablets.
//
//   Left half      virtual joystick (floating: it centres where the thumb lands)
//                  or, in drag mode, drag-to-steer (the ship follows the finger)
//   FIRE           hold to fire (first touch fires at once, then auto-repeat)
//   EMP            special ability
//   BOLT           secondary weapon
//
// Pointer events with per-pointer tracking, so the joystick, FIRE and the
// ability buttons can all be held at the same time. touchstart is cancelled on
// the overlay so the browser neither scrolls/zooms nor synthesises the mouse
// events that used to fire stray shots and leave a steering vector behind.
export const STICK_RADIUS = 56;     // px of thumb travel for full deflection
export const STICK_DEADZONE = 0.12;
export const DRAG_SCALE = 1.2;      // drag mode: screen heights of travel per screen height of finger

/**
 * Joystick deflection (px from the centre, screen y down) → movement (-1..1, y up).
 * Sensitivity is a gain: at 2 the ship reaches full speed at half deflection.
 * A mild curve keeps small corrections precise.
 */
export function stickVector(dx, dy, radius = STICK_RADIUS, sens = 1, deadzone = STICK_DEADZONE) {
  const x = dx / radius, y = -dy / radius, mag = Math.hypot(x, y);
  if (mag < deadzone) return [0, 0];
  const n = Math.min(1, (Math.min(mag, 1) - deadzone) / (1 - deadzone));
  const out = Math.pow(Math.min(1, n * sens), 0.85);
  return [x / mag * out, y / mag * out];
}

/** Limit the knob to the base radius. */
export function clampKnob(dx, dy, radius = STICK_RADIUS) {
  const m = Math.hypot(dx, dy);
  return m <= radius ? [dx, dy] : [dx / m * radius, dy / m * radius];
}

export class TouchControlsSource {
  /**
   * @param {object} o
   * @param {HTMLElement} o.root  full-screen overlay (#touch-ui)
   * @param {() => {controls:string, sens:number}} o.getSettings
   */
  constructor({ root, getSettings }) {
    this.name = 'touchControls';
    this.root = root;
    this.getSettings = getSettings;
    this.stick = root.querySelector('#tc-stick');
    this.knob = root.querySelector('#tc-knob');
    this.reset();
    this._down = e => this.onDown(e);
    this._move = e => this.onMove(e);
    this._up = e => this.onUp(e);
    this._touch = e => { if (e.cancelable) e.preventDefault(); };
  }

  reset() {
    this.stickId = null; this.dragId = null; this.fireId = null;
    this.origin = [0, 0]; this.vec = [0, 0]; this.last = [0, 0];
    this.held = new Map(); // pointerId → button element
  }

  attach() {
    const r = this.root;
    r.addEventListener('pointerdown', this._down);
    r.addEventListener('pointermove', this._move);
    r.addEventListener('pointerup', this._up);
    r.addEventListener('pointercancel', this._up);
    r.addEventListener('lostpointercapture', this._up);
    r.addEventListener('touchstart', this._touch, { passive: false });
    r.addEventListener('touchmove', this._touch, { passive: false });
    r.addEventListener('contextmenu', this._touch);
  }

  detach() {
    const r = this.root;
    r.removeEventListener('pointerdown', this._down);
    r.removeEventListener('pointermove', this._move);
    r.removeEventListener('pointerup', this._up);
    r.removeEventListener('pointercancel', this._up);
    r.removeEventListener('lostpointercapture', this._up);
    r.removeEventListener('touchstart', this._touch);
    r.removeEventListener('touchmove', this._touch);
    r.removeEventListener('contextmenu', this._touch);
    this.release();
  }

  onDown(e) {
    const m = this.manager; if (!m) return;
    const btn = e.target.closest && e.target.closest('[data-tc]');
    if (e.cancelable) e.preventDefault();
    try { this.root.setPointerCapture(e.pointerId); } catch { /* synthetic events have no capture */ }
    if (btn) {
      const kind = btn.dataset.tc;
      this.held.set(e.pointerId, btn); btn.classList.add('on');
      if (kind === 'fire') { this.fireId = e.pointerId; m.tap(this.slot); }
      else m.press(this.slot, kind);
      return;
    }
    const s = this.getSettings();
    if (s.controls === 'drag') {
      if (this.dragId === null) { this.dragId = e.pointerId; this.last = [e.clientX, e.clientY]; }
      return;
    }
    if (this.stickId === null && e.clientX < innerWidth * 0.5) {
      this.stickId = e.pointerId;
      // Floating joystick: centre it under the thumb, kept fully on screen.
      const pad = STICK_RADIUS + 8;
      this.origin = [Math.max(pad, Math.min(innerWidth * .5 - pad, e.clientX)), Math.max(pad, Math.min(innerHeight - pad, e.clientY))];
      if (this.stick) { this.stick.style.left = this.origin[0] + 'px'; this.stick.style.top = this.origin[1] + 'px'; this.stick.classList.add('active'); }
      this.moveStick(e.clientX, e.clientY);
    }
  }

  onMove(e) {
    if (e.pointerId === this.stickId) this.moveStick(e.clientX, e.clientY);
    else if (e.pointerId === this.dragId && this.manager) {
      const k = DRAG_SCALE * this.getSettings().sens / innerHeight;
      this.manager.drag(this.slot, (e.clientX - this.last[0]) * k, -(e.clientY - this.last[1]) * k);
      this.last = [e.clientX, e.clientY];
    }
  }

  moveStick(x, y) {
    const [dx, dy] = clampKnob(x - this.origin[0], y - this.origin[1]);
    if (this.knob) this.knob.style.transform = `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px))`;
    this.vec = stickVector(dx, dy, STICK_RADIUS, this.getSettings().sens);
  }

  onUp(e) {
    const id = e.pointerId;
    if (id === this.stickId) this.releaseStick();
    if (id === this.dragId) this.dragId = null;
    if (id === this.fireId) this.fireId = null;
    const btn = this.held.get(id); if (btn) { btn.classList.remove('on'); this.held.delete(id); }
  }

  releaseStick() {
    this.stickId = null; this.vec = [0, 0];
    if (this.knob) this.knob.style.transform = '';
    if (this.stick) { this.stick.style.left = ''; this.stick.style.top = ''; this.stick.classList.remove('active'); }
  }

  contribute(p) {
    p.moveX += this.vec[0]; p.moveY += this.vec[1];
    if (this.fireId !== null) p.fireHeld = true;
  }

  release() {
    this.releaseStick();
    for (const btn of this.held.values()) btn.classList.remove('on');
    this.reset();
  }
}
