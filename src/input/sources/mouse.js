// Mouse: cursor position steers (nudge from screen centre), left button fires
// immediately and keeps firing while held.
export class MouseSource {
  constructor(target = document) {
    this.name = 'mouse';
    this.target = target;
    this.held = false;
    this._move = e => this.manager && this.manager.setSteer(this.slot, (e.clientX / innerWidth - .5) * 2, -(e.clientY / innerHeight - .5) * 2);
    this._downH = e => { if (e.button !== 0) return; this.held = true; this.manager && this.manager.tap(this.slot); };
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

  contribute(p) { if (this.held) p.fireHeld = true; }

  release() { this.held = false; }
}
