// Lead solution: where a bolt fired now at `speed` meets a target moving at
// constant velocity. Used by the optional lead indicator (2.2c); information
// only, it never aims for the player.

/**
 * @param {{x:number,z:number}} from    muzzle position
 * @param {number} speed                bolt speed
 * @param {{x:number,z:number}} target  target position now
 * @param {{x:number,z:number}} vel     target velocity
 * @returns {{t:number,x:number,z:number}|null}  earliest meeting time and point, or null if the bolt can never reach it
 */
export function intercept(from, speed, target, vel) {
  const rx = target.x - from.x, rz = target.z - from.z;
  const a = vel.x * vel.x + vel.z * vel.z - speed * speed;
  const b = 2 * (rx * vel.x + rz * vel.z);
  const c = rx * rx + rz * rz;
  let t;
  if (Math.abs(a) < 1e-9) {
    if (Math.abs(b) < 1e-12) return c === 0 ? { t: 0, x: target.x, z: target.z } : null;
    t = -c / b;
  } else {
    const disc = b * b - 4 * a * c;
    if (disc < 0) return null;
    const q = Math.sqrt(disc);
    const t1 = (-b - q) / (2 * a), t2 = (-b + q) / (2 * a);
    t = Math.min(t1, t2) >= 0 ? Math.min(t1, t2) : Math.max(t1, t2);
  }
  if (!(t >= 0)) return null;
  return { t, x: target.x + vel.x * t, z: target.z + vel.z * t };
}
