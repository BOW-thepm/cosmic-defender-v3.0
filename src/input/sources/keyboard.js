// Keyboard: WASD/arrows move, Space fires (one shot per keydown, including OS
// key repeat — same as the original), E/Shift special (EMP), Q secondary
// (heavy bolt), P/Esc pause, ? guide, M music.
const LEFT = ['ArrowLeft', 'a', 'A'], RIGHT = ['ArrowRight', 'd', 'D'];
const UP = ['ArrowUp', 'w', 'W'], DOWN = ['ArrowDown', 's', 'S'];

export class KeyboardSource {
  constructor(target = document) {
    this.name = 'keyboard';
    this.target = target;
    this.keys = Object.create(null);
    this._down = e => this.onDown(e);
    this._up = e => { this.keys[e.key] = false; };
  }

  attach() {
    this.target.addEventListener('keydown', this._down);
    this.target.addEventListener('keyup', this._up);
  }

  detach() {
    this.target.removeEventListener('keydown', this._down);
    this.target.removeEventListener('keyup', this._up);
  }

  onDown(e) {
    this.keys[e.key] = true;
    const m = this.manager; if (!m) return;
    if (e.key === ' ') { e.preventDefault(); m.tap(this.slot); }
    if (!e.repeat && (e.key === 'e' || e.key === 'E' || e.key === 'Shift')) m.press(this.slot, 'special');
    if (!e.repeat && (e.key === 'q' || e.key === 'Q')) m.press(this.slot, 'secondary');
    if (e.key === 'Escape' || e.key === 'p' || e.key === 'P') m.emit('pause', this.slot);
    if (e.key === '?' || e.key === '/') m.emit('guide', this.slot);
    if (e.key === 'm' || e.key === 'M') m.emit('music', this.slot);
  }

  any(list) { return list.some(k => this.keys[k]); }

  contribute(p) {
    p.moveX += (this.any(RIGHT) ? 1 : 0) - (this.any(LEFT) ? 1 : 0);
    p.moveY += (this.any(UP) ? 1 : 0) - (this.any(DOWN) ? 1 : 0);
  }

  release() { this.keys = Object.create(null); }
}
