// Sortie flight model: heading, thrust and momentum on the combat plane, with
// world-space arena bounds (no screen-shape dependency, unlike Classic's clamp).
//
// Pure and deterministic: stepFlight(pos, flight, controls, params, dt) changes
// only `pos` and `flight` (plain numbers), with the fixed simulation step.
import { ARENA, FLIGHT, PLANE_Y } from '../../data/sortie.js';
import { forward, wrapAngle } from './frame.js';

/** Fresh flight state for a new Sortie: at rest, facing −z. */
export const createFlight = () => ({ heading: 0, vx: 0, vz: 0 });

/**
 * Tuning for one ship: top speed as in Classic (mv × 9 u/s, × the run's speed bonus),
 * turn rate from the dossier's agility.
 */
export function flightParams(ship, spdBonus = 1) {
  return {
    maxSpeed: ship.mv * FLIGHT.SPEED_PER_MV * spdBonus,
    turnRate: FLIGHT.TURN_BASE + FLIGHT.TURN_PER_AG * (ship.ag ?? 50),
  };
}

const clamp1 = v => (v > 1 ? 1 : v < -1 ? -1 : v || 0);

/**
 * Flight controls from one tick of input (sim/tickInput.js). Every device already reports
 * moveX/moveY in −1..1 (keys, gamepad stick, touch stick, the paired phone's protocol-2
 * stick), so no input source changes: x turns (right = clockwise), y is thrust (down = brake/reverse).
 */
export function controlsFromInput(inp) {
  return { turn: clamp1(inp.mx), thrust: clamp1(inp.my) };
}

/** Advance the ship one tick. */
export function stepFlight(pos, flight, ctl, params, dt) {
  flight.heading = wrapAngle(flight.heading + ctl.turn * params.turnRate * dt);
  const f = forward(flight.heading);
  const thrust = ctl.thrust >= 0 ? ctl.thrust : ctl.thrust * FLIGHT.REVERSE;
  const tx = f.x * params.maxSpeed * thrust, tz = f.z * params.maxSpeed * thrust;
  const k = Math.min(1, dt * FLIGHT.RESPONSE);
  flight.vx += (tx - flight.vx) * k;
  flight.vz += (tz - flight.vz) * k;

  // Soft arena edge: past SOFT_RADIUS an inward push grows with the overshoot.
  const d = Math.hypot(pos.x, pos.z);
  if (d > ARENA.SOFT_RADIUS) {
    const over = (d - ARENA.SOFT_RADIUS) / (ARENA.HARD_RADIUS - ARENA.SOFT_RADIUS);
    flight.vx -= pos.x / d * ARENA.PUSH * over * dt;
    flight.vz -= pos.z / d * ARENA.PUSH * over * dt;
  }
  pos.x += flight.vx * dt;
  pos.z += flight.vz * dt;
  pos.y = PLANE_Y;

  // Hard edge: never beyond HARD_RADIUS; the outward part of the velocity is removed.
  const d2 = Math.hypot(pos.x, pos.z);
  if (d2 > ARENA.HARD_RADIUS) {
    const nx = pos.x / d2, nz = pos.z / d2;
    pos.x = nx * ARENA.HARD_RADIUS; pos.z = nz * ARENA.HARD_RADIUS;
    const out = flight.vx * nx + flight.vz * nz;
    if (out > 0) { flight.vx -= out * nx; flight.vz -= out * nz; }
  }
  return pos;
}

/**
 * Phase 2.2b prototype controls from one tick of input. Same devices, same TickInput:
 *   turn   — moveX (keys A/D or ←/→, gamepad/touch/phone stick x); when that is idle, the mouse cursor's
 *            offset from screen centre (steerX) with a dead zone, reaching a full-rate turn at MOUSE_FULL.
 *   thrust — moveY around a cruise throttle: centred = CRUISE, full forward = 1, full back = reverse
 *            (stepFlight scales negative thrust by FLIGHT.REVERSE).
 */
export function sortieControls(inp) {
  let turn = clamp1(inp.mx);
  if (Math.abs(turn) < .05) {
    const s = clamp1(inp.sx), a = Math.abs(s);
    turn = a <= FLIGHT.MOUSE_DEADZONE ? 0 : Math.sign(s) * Math.min(1, (a - FLIGHT.MOUSE_DEADZONE) / (FLIGHT.MOUSE_FULL - FLIGHT.MOUSE_DEADZONE));
  }
  const y = clamp1(inp.my);
  const thrust = y >= 0 ? FLIGHT.CRUISE + y * (1 - FLIGHT.CRUISE) : FLIGHT.CRUISE + y * (FLIGHT.CRUISE + 1);
  return { turn, thrust };
}
