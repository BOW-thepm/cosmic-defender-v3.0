// Swept collision on the combat plane (2D, x–z). A bolt is tested along the
// whole segment it travelled this tick, relative to the target's own motion,
// so neither fast bolts nor fast targets can pass through each other between
// ticks.

/**
 * First contact of the segment A→B with the circle (cx, cz, r), as a fraction 0..1
 * of the segment, or −1 for no contact. A start inside the circle counts as contact at 0.
 */
export function segmentCircle(ax, az, bx, bz, cx, cz, r) {
  const dx = bx - ax, dz = bz - az, fx = ax - cx, fz = az - cz;
  const c = fx * fx + fz * fz - r * r;
  if (c <= 0) return 0;
  const a = dx * dx + dz * dz;
  if (a === 0) return -1;
  const b = 2 * (fx * dx + fz * dz);
  const disc = b * b - 4 * a * c;
  if (disc < 0) return -1;
  const t = (-b - Math.sqrt(disc)) / (2 * a);
  return t >= 0 && t <= 1 ? t : -1;
}

/**
 * Swept hit of a bolt against a target with one or several circles.
 *   bolt:   { px, pz } where it started this tick, { x, z } where it is now
 *   target: { px, pz } where it was at the start of the tick, { x, z } now,
 *           yaw (three.js rotation.y of the model) for multi-circle shapes
 *   circles: [{ x, z, r }] in the target's own frame, or a number (one centred circle)
 * The test runs in the target's moving frame: the bolt's motion minus the target's.
 * Returns the earliest contact fraction (0..1) or −1.
 */
export function sweptTargetHit(bolt, target, circles) {
  const tpx = target.px ?? target.x, tpz = target.pz ?? target.z;
  // Relative segment: start = bolt start − target start, end = bolt end − target end.
  const ax = bolt.px - tpx, az = bolt.pz - tpz, bx = bolt.x - target.x, bz = bolt.z - target.z;
  if (typeof circles === 'number') return segmentCircle(ax, az, bx, bz, 0, 0, circles);
  const yaw = target.yaw || 0, c = Math.cos(yaw), s = Math.sin(yaw);
  let best = -1;
  for (const k of circles) {
    // Same rotation as frame.js localToWorld (three.js rotation.y).
    const cx = k.x * c + k.z * s, cz = -k.x * s + k.z * c;
    const t = segmentCircle(ax, az, bx, bz, cx, cz, k.r);
    if (t >= 0 && (best < 0 || t < best)) best = t;
  }
  return best;
}
