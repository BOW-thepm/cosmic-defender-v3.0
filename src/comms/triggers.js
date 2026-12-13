// Communications triggers (Phase 2.3c-5): simulation events and state readings → lines offered to
// the controller. Read-only: nothing here writes to the simulation state, so the mission plays out
// identically with communications on, off or broken.
//
// One module per mission (src/comms/missions/*.js) plus the pilot's own ship (player.js). A line is
// offered only when the simulation confirms what it says, and its `valid` check is re-run right
// before it is spoken (the controller drops it if the moment has passed).
import { shipVars } from './missions/common.js';
import { createPlayer } from './missions/player.js';
import { createShield } from './missions/shield.js';
import { createConvoy } from './missions/convoy.js';
import { createIntercept } from './missions/intercept.js';

const MISSIONS = { shield: createShield, convoy: createConvoy, intercept: createIntercept };

/** read() → { G, op } (live objects, never modified here). */
export function createTriggers({ ctrl, read }) {
  let mission = null, missionId = null, player = null;

  // Every offer carries the ship's callsign; `extra` may add a chosen variant and the facts behind the line.
  const offer = (id, extra = {}, valid = null) => {
    const { G } = read();
    return ctrl.offer(id, { ...shipVars(G), ...extra }, valid);
  };

  function modules(op) {
    if (!op || !MISSIONS[op.id]) return null;
    if (missionId !== op.id || !mission) { missionId = op.id; mission = MISSIONS[op.id]({ ctrl, offer }); player = createPlayer({ ctrl, offer }); }
    return mission;
  }

  function onEvent(ev) {
    const { G, op } = read();
    const m = modules(op); if (!m) return;
    m.onEvent(ev, G, op);
    player.onEvent(ev, G, op);
  }

  /** Once per rendered frame while a mission runs: state-based triggers. */
  function frame() {
    const { G, op } = read();
    if (!op || !G.running || G.paused) return;
    const m = modules(op); if (!m) return;
    m.frame(G, op);
    player.frame(G, op);
  }

  /** New mission. */
  function reset() { mission = null; missionId = null; player = null; }

  /** After a snapshot restore: what has already happened is not announced again. */
  function restored() {
    reset();
    const { G, op } = read();
    const m = modules(op); if (!m) return;
    if (op.result || G.hp <= 0) ctrl.markEnded();
    m.restored(G, op);
    player.restored(G, op);
  }

  return { onEvent, frame, reset, restored };
}
