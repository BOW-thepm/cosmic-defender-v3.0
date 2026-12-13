// The operating area on the cockpit's maps (Phase 2.3c-4a), read only.
//
// The arena radar draws one ring: the arena's hard edge round the origin. In Harrow Industrial
// Zone the same radars draw the zone's edge round its centre, the refinery's controlled-space
// perimeter, the station's spine and the keep-out shapes round every structure that stands up
// through the combat plane, and the named navigation points. The cockpit also names the sector of
// the station the ship is flying past. Nothing here writes to the simulation.
import { G } from '../core/state.js';
import { areaOf } from '../data/areas.js';
import { SECTORS, NAV, PERIMETER, toWorld, toModel } from '../data/harrow.js';

const TAU = Math.PI * 2;

/** The area the current Sortie flies in. */
export const currentArea = () => areaOf(G.sortie);

/** The radar's range (u from the ship to the rim): the arena's 60, or 120 in the zone. */
export const radarRange = A => (A.refinery ? 120 : 60);

// The perimeter's rounded rectangle and the spine, in world x, z (computed once).
const toXZ = (x, z) => { const w = toWorld(x, 0, z); return [w[0], w[2]]; };
const perimeter = (() => {
  const { x: [x0, x1], z: [z0, z1], corner: r } = PERIMETER, pts = [];
  const arc = (cx, cz, a0) => { for (let i = 0; i <= 6; i++) { const a = a0 + i / 6 * Math.PI / 2; pts.push(toXZ(cx + Math.cos(a) * r, cz + Math.sin(a) * r)); } };
  arc(x1 - r, z1 - r, 0); arc(x0 + r, z1 - r, Math.PI / 2); arc(x0 + r, z0 + r, Math.PI); arc(x1 - r, z0 + r, Math.PI * 1.5);
  return pts;
})();
const spine = [toXZ(-236, 0), toXZ(290, 0)];
const navWorld = NAV.map(n => ({ ...n, xz: toXZ(n.pos[0], n.pos[1]) }));

/**
 * Draw the area onto a radar already clipped to its disc. `toR(x, z)` maps a world point to the
 * radar's pixels, `k` is pixels per unit. Arena: the edge ring only, exactly as before.
 */
export function drawArea(c, A, toR, k, { dim = false } = {}) {
  const [ox, oy] = toR(A.centre[0], A.centre[1]);
  c.strokeStyle = 'rgba(255,122,66,.55)'; c.lineWidth = 1.5; c.beginPath(); c.arc(ox, oy, A.hard * k, 0, TAU); c.stroke();
  if (!A.refinery) return;
  // Controlled space.
  c.strokeStyle = dim ? 'rgba(169,156,240,.4)' : 'rgba(240,169,74,.55)'; c.lineWidth = 1; c.setLineDash([3, 3]);
  c.beginPath(); perimeter.forEach(([x, z], i) => { const [px, py] = toR(x, z); i ? c.lineTo(px, py) : c.moveTo(px, py); }); c.closePath(); c.stroke();
  c.setLineDash([]);
  // The spine and the keep-out shapes (structures through the plane).
  c.strokeStyle = 'rgba(230,241,247,.55)'; c.lineWidth = Math.max(1, 3 * k);
  c.beginPath(); { const [a, b] = spine.map(([x, z]) => toR(x, z)); c.moveTo(a[0], a[1]); c.lineTo(b[0], b[1]); } c.stroke();
  c.strokeStyle = dim ? 'rgba(169,156,240,.35)' : 'rgba(255,107,94,.32)'; c.lineCap = 'round';
  for (const s of A.keepOut) {
    const [ax, ay] = toR(s.ax, s.az), [bx, by] = toR(s.bx, s.bz);
    c.lineWidth = Math.max(2, 2 * s.r * k);
    c.beginPath(); c.moveTo(ax, ay); c.lineTo(bx + .01, by); c.stroke();
  }
  c.lineCap = 'butt';
  // Navigation points.
  c.fillStyle = dim ? 'rgba(169,156,240,.8)' : 'rgba(95,200,255,.9)';
  for (const n of navWorld) {
    const [x, y] = toR(n.xz[0], n.xz[1]);
    c.beginPath(); c.moveTo(x, y - 3); c.lineTo(x + 3, y); c.lineTo(x, y + 3); c.lineTo(x - 3, y); c.closePath(); c.fill();
  }
}

/** Distance from the ship to the area's hard edge. */
export const edgeDistance = (A, x, z) => Math.max(0, A.hard - Math.hypot(x - A.centre[0], z - A.centre[1]));

/**
 * Where the ship is relative to the station: inside the controlled-space perimeter or not, and
 * the sector it is abreast of (by the spine's x in the refinery's frame). Null outside the zone.
 */
export function zoneStatus(A, x, z) {
  if (!A.refinery) return null;
  const [mx, , mz] = toModel(x, 0, z);
  const { x: [x0, x1], z: [z0, z1] } = PERIMETER;
  const inside = mx > x0 && mx < x1 && mz > z0 && mz < z1;
  const sector = inside ? SECTORS.find(s => mx >= s.x[0] && mx < s.x[1]) || null : null;
  let near = null, best = Infinity;
  for (const n of navWorld) { const d = Math.hypot(n.xz[0] - x, n.xz[1] - z); if (d < best) { best = d; near = n; } }
  return { inside, sector, model: [mx, mz], nearest: near && { id: near.id, name: near.name, distance: best } };
}
