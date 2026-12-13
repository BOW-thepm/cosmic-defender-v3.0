// Operation Intercept triggers. Contacts from `contact`, identification from `identified`, a group
// destroyed from `opClear`; the sensor estimate closing in, the bombers' course and the perimeter
// distance from the state (checked 4 times per second of mission time, not every frame).
import { toModel, PERIMETER } from '../../data/harrow.js';
import { running } from './common.js';

export const CLOSING_R = 28;       // u: sensor estimate error at which the signal is "firming up" (identification is at 70 u, error ≈ 15)
export const IMMINENT = 25;        // u outside the perimeter box
const BOMBER_CHECK = 8;            // s after identification: are the bombers still pressing on?
const CHECK_EVERY = .25;
const IDS = { 'UNKNOWN-1': 1, 'UNKNOWN-2': 2 };

/** Distance (model units) from a world point to the perimeter box: 0 inside. */
export function toPerimeter(x, z) {
  const m = toModel(x, 0, z), P = PERIMETER;
  const dx = Math.max(P.x[0] - m[0], 0, m[0] - P.x[1]), dz = Math.max(P.z[0] - m[2], 0, m[2] - P.z[1]);
  return Math.hypot(dx, dz);
}
/** Nearest raider or unidentified formation ship to the perimeter (outside it). */
const nearest = G => {
  let d = Infinity;
  for (const e of G.enemies) if (e.role === 'raid' || e.role === 'form') { const k = toPerimeter(e.pos.x, e.pos.z); if (k > 0 && k < d) d = k; }
  return d;
};
/** Which "one group down" variant fits the other group's state: 0 not yet on the scope, 1 on the scope, 2 identified. */
const downVariant = g => (!g.spawned ? 0 : !g.ident ? 1 : 2);

export function createIntercept({ ctrl, offer }) {
  let deployDone = false, nextCheck = 0, watch = [];
  const closingSaid = new Set();
  const group = (op, id) => op.groups.find(g => g.id === id);
  const members = (G, id) => G.enemies.filter(e => e.grp === id);
  const toTarget = e => Math.hypot(e.pos.x - e.tx, e.pos.z - e.tz);
  const bombersOf = (G, gid) => G.enemies.filter(e => e.grp === gid && e.ti === 2 && e.role === 'raid' && Number.isFinite(e.tx));

  function onEvent(ev, G, op) {
    switch (ev.type) {
      case 'contact': {
        const n = IDS[ev.id]; if (!n) break;
        offer('intercept.contact.' + n, { facts: { group: ev.id } }, () => { const g = group(op, ev.id); return running(G, op) && g && g.spawned && !g.ident; });
        break;
      }
      case 'identified': {
        const n = IDS[ev.id]; if (!n) break;
        const bombers = members(G, ev.id).filter(e => e.ti === 2).length;
        offer('intercept.ident.' + n, { facts: { group: ev.id, ships: ev.n, bombers } }, () => running(G, op) && members(G, ev.id).length > 0);
        watch.push({ gid: ev.id, t0: op.t, d0: new Map(bombersOf(G, ev.id).map(e => [e.id, toTarget(e)])) });
        break;
      }
      case 'opClear': {
        const other = op.groups.find(g => g.id !== ev.id);
        if (!other || other.done) break;
        const v = downVariant(other);
        offer('intercept.down', { variant: v, facts: { group: ev.id, other: other.id, otherSpawned: other.spawned, otherIdent: other.ident } },
          () => running(G, op) && !other.done && downVariant(other) === v);
        break;
      }
      case 'opEnd':
        if (ev.result === 'success') offer('intercept.success', { facts: { groups: op.groups.filter(g => g.done).length } });
        else if (/perimeter/i.test(op.reason || '')) offer('intercept.fail', { facts: { reason: op.reason } });
        break;
      default: break;
    }
  }

  function frame(G, op) {
    if (!deployDone) {
      deployDone = true;
      if (op.phase === 'deploy') offer('intercept.deploy', {}, () => running(G, op));
    }
    if (!running(G, op)) return;
    // Bombers still pressing on, a while after identification (as in Stage B).
    if (watch.length) {
      const due = watch.filter(w => op.t - w.t0 >= BOMBER_CHECK);
      watch = watch.filter(w => op.t - w.t0 < BOMBER_CHECK);
      for (const w of due) {
        const closing = () => bombersOf(G, w.gid).some(e => w.d0.has(e.id) && toTarget(e) < w.d0.get(e.id) - 1);
        if (closing() && ctrl.ready('intercept.bombers')) offer('intercept.bombers', { facts: { group: w.gid } }, () => running(G, op) && closing());
      }
    }
    if (op.t < nextCheck) return;
    nextCheck = op.t + CHECK_EVERY;
    // The sensor estimate tightening on a group not yet identified: once per group.
    for (const g of op.groups) {
      if (!g.spawned || g.ident || closingSaid.has(g.id) || !g.est || g.est.r > CLOSING_R) continue;
      closingSaid.add(g.id);
      offer('intercept.closing', { facts: { group: g.id, error: g.est.r } }, () => running(G, op) && !g.ident);
    }
    // A raider or formation about to cross the perimeter.
    const d = nearest(G);
    if (d <= IMMINENT && ctrl.ready('intercept.imminent')) offer('intercept.imminent', { facts: { distance: +d.toFixed(1) } }, () => running(G, op) && nearest(G) <= IMMINENT);
  }

  function restored(G, op) {
    if (op.phase !== 'deploy') { deployDone = true; ctrl.markSaid('intercept.deploy'); }
    for (const g of op.groups) {
      const n = IDS[g.id];
      if (g.spawned) ctrl.markSaid('intercept.contact.' + n);
      if (g.ident) ctrl.markSaid('intercept.ident.' + n);
      if (g.ident || (g.est && g.est.r <= CLOSING_R)) closingSaid.add(g.id);
    }
    if (op.groups.some(g => g.done)) ctrl.markSaid('intercept.down');
    if (op.groups.some(g => g.ident && !g.done)) ctrl.markCooldown('intercept.bombers');
    if (nearest(G) <= IMMINENT) ctrl.markCooldown('intercept.imminent');
    watch = []; nextCheck = 0;
  }

  return { onEvent, frame, restored };
}
