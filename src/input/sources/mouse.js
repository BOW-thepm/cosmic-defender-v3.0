// Mouse: cursor position steers (nudge from screen centre), left button fires
// immediately and keeps firing while held, right button fires the secondary
// weapon. Steering is switched off while the on-screen touch controls are in
// use (a tap on a phone also produces a mouse event, which used to leave a
// steering vector behind and drift the ship).
export class MouseSource {
  constructor(target = document) {
    this.name = 'mouse';
    this.target = target;
    this.held = false;
    this.enabled = true;
    this._move = e => this.enabled && this.manager && this.manager.setSteer(this.slot, (e.clientX / innerWidth - .5) * 2, -(e.clientY / innerHeight - .5) * 2);
    this._downH = e => {
      if (!this.enabled || !this.manager) return;
      if (e.button === 2) { this.manager.press(this.slot, 'secondary'); return; }
      if (e.button !== 0) return;
      this.held = true; this.manager.tap(this.slot);
    };
    this._upH = () => { this.held = false; };
  }

  attach() {
    this.target.addEventListener('mousemove', this._move);
    this.target.addEventListener('mousedown', this._downH);
    this.target.addEventListener('mouseup', this._upH);
  }

  detach() {
    this.target.removeEventListener('mousemove', this._move);
    this.target.removeEventListener('mousedown', this._downH);
    this.target.removeEventListener('mouseup', this._upH);
  }

  contribute(p) { if (this.held && this.enabled) p.fireHeld = true; }

  setEnabled(on) {
    this.enabled = on; this.held = false;
    if (!on && this.manager) this.manager.setSteer(this.slot, 0, 0);
  }

  release() { this.held = false; }
}
