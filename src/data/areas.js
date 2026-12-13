// Operational areas for a Sortie (Phase 2.3c-4a). Plain data read by the simulation and the cockpit.
//
// The default area is the combat arena every Sortie has flown since 2.2b: centred on the origin,
// soft edge 60 u, hard edge 68 u, enemies leashed to the origin. Its numbers are those of
// data/sortie.js, and a Sortie in it stores no area id, so its state (and its fingerprint) is
// exactly what it was.
//
// Harrow Industrial Zone is the first destination: a 400 u (≈ 4 km) circle of controlled space
// round the Harrow Refinery, entered from a staging point south of it. The same flight model flies
// there; the only additions are keep-out shapes round the structures that stand up through the
// combat plane (data/harrow.js). It is a free flight: no hostiles are sent in yet.
import { ARENA, RULES } from './sortie.js';
import { KEEP_OUT, START, toWorld, toModel } from './harrow.js';

export const DEFAULT_AREA = 'harrow-high-orbit';

const ZONE_CENTRE = [-224, -1446];   // world x, z: the refinery's middle, moved 40 u towards the approach side

/** Capsules in world x, z from model-space keep-outs. */
const worldKeepOut = KEEP_OUT.map(k => {
  const a = toWorld(k.a[0], 0, k.a[1]), b = toWorld(k.b[0], 0, k.b[1]);
  return { id: k.id, ax: a[0], az: a[2], bx: b[0], bz: b[2], r: k.r };
});
const start = toWorld(START.model[0], 0, START.model[1]);

export const AREAS = {
  [DEFAULT_AREA]: {
    id: DEFAULT_AREA, name: 'HARROW HIGH ORBIT', kind: 'combat',
    centre: [0, 0], soft: ARENA.SOFT_RADIUS, hard: ARENA.HARD_RADIUS, push: ARENA.PUSH,
    spawnLimit: RULES.SPAWN.LIMIT, leash: RULES.LEASH, hostiles: true,
    start: { pos: [0, 0], heading: 0 }, keepOut: [],
  },
  'harrow-industrial-zone': {
    id: 'harrow-industrial-zone', name: 'HARROW INDUSTRIAL ZONE', kind: 'destination',
    centre: ZONE_CENTRE, soft: 384, hard: 400, push: ARENA.PUSH,
    spawnLimit: 380, leash: 420, hostiles: false,
    start: { pos: [start[0], start[2]], heading: START.heading }, keepOut: worldKeepOut,
    refinery: true,
  },
};

export const areaById = id => AREAS[id] || AREAS[DEFAULT_AREA];
/** The area a Sortie state is flying in (no id = the default arena). */
export const areaOf = S => areaById(S && S.area);
export { toModel };

/**
 * Keep the point (x, z) and its velocity clear of the area's keep-out shapes, as the arena edge does:
 * inside SOFT of a shape's surface the velocity is pushed away, growing as it closes; it never ends
 * inside. Returns true if it touched one. `v` (optional) has vx, vz.
 */
export const KEEP_SOFT = 6;
export function keepClear(area, p, v, dt, push = 30) {
  let hit = false;
  for (const k of area.keepOut) {
    const sx = k.bx - k.ax, sz = k.bz - k.az, L2 = sx * sx + sz * sz;
    const u = L2 > 0 ? Math.max(0, Math.min(1, ((p.x - k.ax) * sx + (p.z - k.az) * sz) / L2)) : 0;
    const cx = k.ax + sx * u, cz = k.az + sz * u;
    let dx = p.x - cx, dz = p.z - cz, d = Math.hypot(dx, dz);
    if (d >= k.r + KEEP_SOFT) continue;
    if (d < 1e-6) { dx = 0; dz = 1; d = 1e-6; }
    const nx = dx / d, nz = dz / d;
    if (v) {
      const over = 1 - (d - k.r) / KEEP_SOFT;               // 0 at the soft edge, 1 at the surface
      const inward = -(v.vx * nx + v.vz * nz);
      if (inward > 0) { const b = Math.min(inward, push * over * dt); v.vx += nx * b; v.vz += nz * b; }
    }
    if (d < k.r) {
      p.x = cx + nx * k.r; p.z = cz + nz * k.r; hit = true;
      if (v) { const out = v.vx * nx + v.vz * nz; if (out < 0) { v.vx -= out * nx; v.vz -= out * nz; } }
    }
  }
  return hit;
}

/** True if (x, z) lies inside a keep-out shape (structures stop bolts). */
export function insideKeepOut(area, x, z) {
  for (const k of area.keepOut) {
    const sx = k.bx - k.ax, sz = k.bz - k.az, L2 = sx * sx + sz * sz;
    const u = L2 > 0 ? Math.max(0, Math.min(1, ((x - k.ax) * sx + (z - k.az) * sz) / L2)) : 0;
    if (Math.hypot(x - k.ax - sx * u, z - k.az - sz * u) < k.r - 1) return true;
  }
  return false;
}
