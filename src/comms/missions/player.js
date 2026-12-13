// The pilot's own ship, in every Harrow mission: shields down, critical hull, ship lost.
//
// Shields down and critical hull are separate warnings:
//  * shields.down: only on the transition from shields up to zero, while the hull is still above the
//    critical level (below it, hull.critical is the warning that matters). Re-armed only once the
//    shields have recharged past half, and a 45 s cooldown on top, so a shield flickering at zero
//    in a long fight is reported once.
//  * hull.critical: hull at or below 25 %, re-armed above 50 % (as in Stage B).
import { running } from './common.js';

export const HULL_CRITICAL = .25, HULL_REARM = .5, SHIELD_REARM = .5;

export function createPlayer({ ctrl, offer }) {
  let hullArmed = true, shieldArmed = true, shieldWas = null;

  function onEvent(ev, G) {
    if (ev.type === 'destroyed' && G.hp <= 0) offer('ship.destroyed', { facts: { hp: G.hp } });
  }

  function frame(G, op) {
    const hull = G.maxHp ? G.hp / G.maxHp : 1;
    const live = running(G, op);
    // Critical hull.
    if (hullArmed && hull <= HULL_CRITICAL && live && ctrl.ready('hull.critical')) {
      if (offer('hull.critical', { facts: { hull: +(hull * 100).toFixed(1) } }, () => running(G, op) && G.hp / G.maxHp <= HULL_CRITICAL)) hullArmed = false;
    } else if (!hullArmed && hull > HULL_REARM) hullArmed = true;
    // Shields down: the transition to zero only.
    const sh = G.maxShield > 0 ? G.shield / G.maxShield : null;
    if (sh !== null) {
      if (shieldWas !== null && shieldWas > 0 && sh <= 0 && shieldArmed && live && hull > HULL_CRITICAL && ctrl.ready('shields.down')) {
        if (offer('shields.down', { facts: { shield: 0, hull: +(hull * 100).toFixed(1) } },
          () => running(G, op) && G.shield <= 0 && G.hp / G.maxHp > HULL_CRITICAL)) shieldArmed = false;
      } else if (!shieldArmed && sh >= SHIELD_REARM) shieldArmed = true;
      shieldWas = sh;
    }
  }

  /** After a restore: a state that already holds is not announced again. */
  function restored(G) {
    const hull = G.maxHp ? G.hp / G.maxHp : 1;
    hullArmed = hull > HULL_CRITICAL;
    if (!hullArmed) ctrl.markCooldown('hull.critical');
    const sh = G.maxShield > 0 ? G.shield / G.maxShield : null;
    shieldWas = sh;
    shieldArmed = sh === null || sh >= SHIELD_REARM;
    if (sh !== null && sh <= 0) ctrl.markCooldown('shields.down');
  }

  return { onEvent, frame, restored };
}
