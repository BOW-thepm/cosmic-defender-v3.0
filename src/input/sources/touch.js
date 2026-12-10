// Touchscreen: each touch fires one shot; the touch position steers, exactly
// like the original build (tap to fire, drag to steer).
export class TouchSource {
  constructor(target = document) {
    this.name = 'touch';
    this.target = target;
    this._steer = e => {
      const t = e.touches[0];
      if (t && this.manager) this.manager.setSteer(this.slot, (t.clientX / innerWidth - .5) * 2, -(t.clientY / innerHeight - .5) * 2);
    };
    this._start = e => { if (this.manager) this.manager.tap(this.slot); this._steer(e); };
  }

  attach() {
    this.target.addEventListener('touchstart', this._start, { passive: true });
    this.target.addEventListener('touchmove', this._steer, { passive: true });
  }

  detach() {
    this.target.removeEventListener('touchstart', this._start);
    this.target.removeEventListener('touchmove', this._steer);
  }
}
