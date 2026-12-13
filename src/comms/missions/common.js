// Shared helpers for the communications triggers (Phase 2.3c-5). Everything here only reads the
// simulation state; nothing writes to it.
import { callsignKey, callsignName } from '../../data/comms/speakers.js';
import { SHIPS } from '../../data/ships.js';

export const shipId = G => (SHIPS[G.sel] && SHIPS[G.sel].id) || 'viper';
export const shipVars = G => ({ cs: callsignKey(shipId(G)), name: callsignName(shipId(G)) });

/** The mission is still being flown: no result yet and the ship is alive. */
export const running = (G, op) => !!op && !op.result && G.hp > 0;

/** Ships of one wave (`w<i>.`) or ambush (`a<i>.`) still alive. */
export const aliveIn = (G, prefix) => G.enemies.filter(e => typeof e.grp === 'string' && e.grp.startsWith(prefix)).length;

/**
 * Grouped damage reports: hits are collected over WINDOW s of mission time, and a report is due only
 * when the protected value has fallen STEP points since the last report (never for single hits).
 */
export const DAMAGE_WINDOW = 3, DAMAGE_STEP = 8;
export function damageGrouper() {
  let hits = [], last = 100;
  return {
    hit(t, key = '') { hits.push({ t, key }); },
    /** The most-hit key in the window if a report is due now, else null. */
    due(t, now) {
      hits = hits.filter(h => t - h.t <= DAMAGE_WINDOW);
      if (!hits.length || now > last - DAMAGE_STEP) return null;
      const n = {}; for (const h of hits) n[h.key] = (n[h.key] || 0) + 1;
      return Object.keys(n).sort((a, b) => n[b] - n[a])[0];
    },
    reported(now) { last = now; hits = []; },
    reset(now = 100) { last = now; hits = []; },
  };
}

/** A one-way threshold: fires once when `cond` first holds (re-armed only by `rearm`, if given). */
export function threshold() {
  let armed = true;
  return { get armed() { return armed; }, fire() { armed = false; }, rearm() { armed = true; }, set(v) { armed = v; } };
}
