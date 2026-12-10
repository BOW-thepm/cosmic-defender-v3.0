// LightPool — a fixed set of PointLights shared by every glowing object.
//
// The original build attached a new PointLight to every bullet, enemy and
// power-up. In Three.js the number of lights is baked into each shader, so
// every change in that count compiled new shader programs (visible stutter)
// and every lit surface paid for every light. Here the scene always holds the
// same `size` lights; each frame the most relevant requests are copied into
// them and the rest are switched off (intensity 0), so the light count — and
// therefore the shader set — never changes.
import * as THREE from 'three';

const byPriority = (a, b) => b.priority - a.priority;

export class LightPool {
  constructor(scene, size = 12) {
    this.size = size;
    this.lights = [];
    for (let i = 0; i < size; i++) {
      const l = new THREE.PointLight(0xffffff, 0, 1);
      scene.add(l);
      this.lights.push(l);
    }
    this._req = [];
    this._sorted = [];
    this._n = 0;
  }

  begin() { this._n = 0; }

  /** priority: higher wins when there are more requests than lights. */
  request(position, col, intensity, distance, priority) {
    let r = this._req[this._n];
    if (!r) { r = { x: 0, y: 0, z: 0, col: null, intensity: 0, distance: 0, priority: 0 }; this._req[this._n] = r; }
    r.x = position.x; r.y = position.y; r.z = position.z;
    r.col = col; r.intensity = intensity; r.distance = distance; r.priority = priority;
    this._n++;
  }

  commit() {
    const n = this._n, reqs = this._req;
    if (n > this.size) {
      // Partial selection: only the top `size` requests matter.
      const s = this._sorted; s.length = 0;
      for (let i = 0; i < n; i++) s.push(reqs[i]);
      s.sort(byPriority);
      for (let i = 0; i < n; i++) reqs[i] = s[i];
    }
    for (let i = 0; i < this.size; i++) {
      const l = this.lights[i];
      if (i < n) {
        const r = reqs[i];
        l.position.set(r.x, r.y, r.z);
        l.color.copy(r.col);
        l.intensity = r.intensity;
        l.distance = r.distance;
      } else if (l.intensity !== 0) {
        l.intensity = 0;
      }
    }
    return Math.min(n, this.size);
  }

  clear() { this.begin(); this.commit(); }
}
