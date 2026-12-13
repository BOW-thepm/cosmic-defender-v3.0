// Operation Convoy triggers. Undocking from `opPhase`; ambushes from `opWave` (index i, 0-3);
// tanker damage from grouped `strike` events; progress, speed loss and thresholds from the state
// (op.tanker: s / length along the route, hull / maxHull).
import { running, aliveIn, damageGrouper } from './common.js';

export const SUCCESS_HIGH = 60, SLOWED = 50, TANKER_CRITICAL = 20, HALF = .5, HALF_LATE = .62, BUOY = .92;
const pct = T => (T.maxHull ? T.hull / T.maxHull * 100 : 0);
const frac = T => (T.length ? T.s / T.length : 0);
const onTanker = G => G.enemies.some(e => e.role === 'raid' && e.aim === 'tanker');

export function createConvoy({ ctrl, offer }) {
  let deployDone = false, slowArmed = true, critArmed = true, halfDone = false, buoyDone = false, clearedAt = 0;
  const dmg = damageGrouper();

  function onEvent(ev, G, op) {
    const T = op.tanker;
    switch (ev.type) {
      case 'opPhase':
        offer('convoy.undock', { facts: { phase: op.phase } }, () => running(G, op) && T.hull > 0);
        break;
      case 'opWave': {
        const i = ev.i;
        offer('convoy.ambush.' + (i + 1), { facts: { ambush: i + 1, of: ev.of, alive: aliveIn(G, `a${i}.`), route: +frac(T).toFixed(2) } },
          () => running(G, op) && aliveIn(G, `a${i}.`) > 0);
        break;
      }
      case 'strike':
        if (ev.target === 'tanker') dmg.hit(op.t, 'tanker');
        break;
      case 'opEnd':
        if (ev.result === 'success') { const hi = pct(T) >= SUCCESS_HIGH; offer(hi ? 'convoy.success.high' : 'convoy.success.low', { facts: { hull: +(pct(T)).toFixed(1), arrived: T.arrived } }); }
        else if (T.hull <= 0) offer('convoy.fail', { facts: { hull: 0 } });
        break;
      default: break;
    }
  }

  function frame(G, op) {
    const T = op.tanker;
    if (!deployDone) {
      deployDone = true;
      if (op.phase === 'deploy') offer('convoy.deploy', {}, () => running(G, op));
    }
    if (!running(G, op)) return;
    const hull = pct(T), f = frac(T);
    // Tanker damage, grouped.
    if (dmg.due(op.t, hull) && ctrl.ready('convoy.damage')) {
      if (offer('convoy.damage', { facts: { hull: +(hull).toFixed(1) } }, () => running(G, op) && T.hull > 0 && onTanker(G))) dmg.reported(hull);
    }
    // Below half hull the simulation caps her speed (operation.js stepConvoy: D.slow).
    if (slowArmed && hull < SLOWED) {
      slowArmed = false;
      offer('convoy.slowed', { facts: { hull: +(hull).toFixed(1) } }, () => running(G, op) && T.hull > 0 && pct(T) < SLOWED);
    }
    if (critArmed && hull <= TANKER_CRITICAL) {
      critArmed = false;
      offer('convoy.critical', { facts: { hull: +(hull).toFixed(1) } }, () => running(G, op) && T.hull > 0 && onTanker(G));
    }
    // An ambush beaten off with more to come.
    if (op.ambush > clearedAt && G.enemies.length === 0) {
      clearedAt = op.ambush;
      if (op.ambush < op.ambushes) offer('convoy.clear', { facts: { ambush: op.ambush, of: op.ambushes } }, () => running(G, op) && G.enemies.length === 0 && op.ambush === clearedAt);
    }
    // Progress: halfway (only when the corridor is quiet; skipped if she is well past it), then the buoy.
    if (!halfDone && f >= HALF) {
      if (f >= HALF_LATE) halfDone = true;
      else if (G.enemies.length === 0) { halfDone = true; offer('convoy.half', { facts: { route: +f.toFixed(2) } }, () => running(G, op) && frac(T) < HALF_LATE); }
    }
    if (!buoyDone && f >= BUOY) {
      buoyDone = true;
      offer('convoy.buoy', { facts: { route: +f.toFixed(2) } }, () => running(G, op) && !T.arrived);
    }
  }

  function restored(G, op) {
    const T = op.tanker, hull = pct(T), f = frac(T);
    if (op.phase !== 'deploy') { deployDone = true; ctrl.markSaid('convoy.deploy'); ctrl.markSaid('convoy.undock'); }
    for (let i = 0; i < op.ambush; i++) ctrl.markSaid('convoy.ambush.' + (i + 1));
    clearedAt = G.enemies.length === 0 ? op.ambush : op.ambush - 1;
    if (hull < SLOWED) { slowArmed = false; ctrl.markSaid('convoy.slowed'); }
    if (hull <= TANKER_CRITICAL) { critArmed = false; ctrl.markSaid('convoy.critical'); }
    if (f >= HALF) { halfDone = true; ctrl.markSaid('convoy.half'); }
    if (f >= BUOY) { buoyDone = true; ctrl.markSaid('convoy.buoy'); }
    dmg.reset(hull || 100);
  }

  return { onEvent, frame, restored };
}
