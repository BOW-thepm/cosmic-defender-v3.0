// Communications triggers (Phase 2.3c-5): simulation events and state readings → lines offered to
// the controller. Read-only: nothing here writes to the simulation state, so the mission plays out
// identically with communications on, off or broken.
//
// A line is offered only when the simulation confirms what it says, and its `valid` check is
// re-run right before it is spoken (the controller drops it if the moment has passed).
import { callsignKey, callsignName } from '../data/comms/speakers.js';
import { SECTOR_IDS } from '../data/comms/harrow.js';
import { SHIPS } from '../data/ships.js';

const DAMAGE_WINDOW = 3;     // s of mission time over which refinery strikes are grouped
const DAMAGE_STEP = 8;       // integrity points lost since the last report before a new report
const HULL_CRITICAL = .25, HULL_REARM = .5;
const BOMBER_CHECK = 8;      // s after identification: are the bombers still pressing on?
const SUCCESS_HIGH = 60;     // refinery integrity % for "all sectors operational"

/** read() → { G, op } (live objects, never modified here). */
export function createTriggers({ ctrl, read }) {
  let deployDone = false, hullArmed = true, lastReport = 100;
  let strikes = [];          // { t, sector } inside the grouping window
  let watch = [];            // intercept groups identified: { gid, t0, d0: Map(enemy id → distance to its target) }

  const vars = G => ({ cs: callsignKey(shipId(G)), name: callsignName(shipId(G)) });
  const pct = op => op.maxIntegrity ? op.integrity / op.maxIntegrity * 100 : 0;
  const running = (G, op) => !!op && !op.result && G.hp > 0;
  const toTarget = e => Math.hypot(e.pos.x - e.tx, e.pos.z - e.tz);
  const bombersOf = (G, gid) => G.enemies.filter(e => e.grp === gid && e.ti === 2 && e.role === 'raid' && Number.isFinite(e.tx));

  function onEvent(ev) {
    const { G, op } = read(); if (!op) return;
    switch (ev.type) {
      case 'strike':
        if (op.id === 'shield' && ev.target === 'refinery' && ev.sector) strikes.push({ t: op.t, sector: ev.sector });
        break;
      case 'opEnd':
        if (op.id === 'shield') {
          if (ev.result === 'success') ctrl.offer(pct(op) >= SUCCESS_HIGH ? 'shield.success.high' : 'shield.success.low', vars(G));
          else if (op.integrity <= 0) ctrl.offer('shield.fail', vars(G));
        } else if (op.id === 'convoy' && ev.result === 'failed' && op.tanker && op.tanker.hull <= 0) ctrl.offer('convoy.fail', vars(G));
        break;
      case 'destroyed':
        if (G.hp <= 0) ctrl.offer('ship.destroyed', vars(G));
        break;
      case 'identified':
        if (op.id === 'intercept') watch.push({ gid: ev.id, t0: op.t, d0: new Map(bombersOf(G, ev.id).map(e => [e.id, toTarget(e)])) });
        break;
      default: break;
    }
  }

  /** Once per rendered frame while a mission runs: state-based triggers. */
  function frame() {
    const { G, op } = read();
    if (!op || !G.running || G.paused) return;
    const v = vars(G);
    // Deployment: the first frame of the deploy phase (from state, so a missed `start` event does not matter).
    if (!deployDone) {
      deployDone = true;
      if (op.id === 'shield' && op.phase === 'deploy') ctrl.offer('shield.deploy', v, () => running(G, op));
    }
    // Refinery damage, grouped: one report per real loss, naming the sector hit most in the window.
    if (op.id === 'shield') {
      strikes = strikes.filter(s => op.t - s.t <= DAMAGE_WINDOW);
      const now = pct(op);
      if (strikes.length && now <= lastReport - DAMAGE_STEP && running(G, op)) {
        const n = {}; for (const s of strikes) n[s.sector] = (n[s.sector] || 0) + 1;
        const sector = Object.keys(n).sort((a, b) => n[b] - n[a])[0];
        if (SECTOR_IDS.includes(sector) && ctrl.ready('shield.sector.' + sector)) {
          const ok = ctrl.offer('shield.sector.' + sector, v, () => running(G, op) && op.integrity > 0);
          if (ok) { lastReport = now; strikes = []; }
        }
      }
    }
    // Critical hull: below 25 % (and still flying); again only after recovering past 50 %.
    const hull = G.maxHp ? G.hp / G.maxHp : 1;
    if (hullArmed && hull <= HULL_CRITICAL && running(G, op) && ctrl.ready('hull.critical')) {
      if (ctrl.offer('hull.critical', v, () => running(G, op) && G.hp / G.maxHp <= HULL_CRITICAL)) hullArmed = false;
    } else if (!hullArmed && hull > HULL_REARM) hullArmed = true;
    // Intercept: a while after identification, warn only if that group's bombers are alive and closer to their target.
    if (watch.length) {
      const due = watch.filter(w => op.t - w.t0 >= BOMBER_CHECK);
      watch = watch.filter(w => op.t - w.t0 < BOMBER_CHECK);
      for (const w of due) {
        const closing = () => bombersOf(G, w.gid).some(e => w.d0.has(e.id) && toTarget(e) < w.d0.get(e.id) - 1);
        if (running(G, op) && closing() && ctrl.ready('intercept.bombers')) ctrl.offer('intercept.bombers', v, () => running(G, op) && closing());
      }
    }
  }

  /** New mission. */
  function reset() { deployDone = false; hullArmed = true; lastReport = 100; strikes = []; watch = []; }

  /** After a snapshot restore: what has already happened is not announced again. */
  function restored() {
    reset();
    const { G, op } = read(); if (!op) return;
    if (op.result || G.hp <= 0) ctrl.markEnded();
    if (op.phase !== 'deploy') { deployDone = true; ctrl.markSaid('shield.deploy'); }
    lastReport = pct(op) || 100;
    hullArmed = !(G.maxHp && G.hp / G.maxHp <= HULL_CRITICAL);
  }

  return { onEvent, frame, reset, restored };
}

function shipId(G) { return (SHIPS[G.sel] && SHIPS[G.sel].id) || 'viper'; }
