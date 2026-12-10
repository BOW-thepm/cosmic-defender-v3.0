// Generic object pool. create() builds a new item when none are free;
// onAcquire/onRelease prepare items for reuse. No allocation once warm.
export class Pool {
  constructor(create, { onAcquire = null, onRelease = null, prewarm = 0 } = {}) {
    this._create = create;
    this._onAcquire = onAcquire;
    this._onRelease = onRelease;
    this._free = [];
    this.created = 0;
    this.active = 0;
    for (let i = 0; i < prewarm; i++) this._free.push(this._make());
  }

  _make() { this.created++; return this._create(); }

  acquire() {
    const item = this._free.length ? this._free.pop() : this._make();
    this.active++;
    if (this._onAcquire) this._onAcquire(item);
    return item;
  }

  release(item) {
    if (this._onRelease) this._onRelease(item);
    this.active--;
    this._free.push(item);
  }

  get free() { return this._free.length; }
}
