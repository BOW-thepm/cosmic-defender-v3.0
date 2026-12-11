// Sortie camera rigs (presentation; the simulation never reads them).
//
// chasePose: behind and above the ship along its heading, looking ahead of it,
//   so the ship's nose (and the bolt path and reticle) always point straight up
//   the screen from the ship.
// fixedPose: the "fixed orientation" option, always looking along −z.
// Because every combatant is on one plane, either pose maps the plane to the
// screen one-to-one: what lines up on screen lines up in the simulation.
import { CAMERA, PLANE_Y } from '../data/sortie.js';

const DEG = Math.PI / 180;
/** Cockpit field of view (vertical, degrees): about 92° across on wide screens, kept within 55–100° vertically. */
export function cockpitFov(aspect) {
  const v = 2 * Math.atan(Math.tan(46 * DEG) / aspect) / DEG;
  return Math.min(100, Math.max(55, v));
}
import { forward } from '../sim/sortie/frame.js';

export function chasePose(pos, heading, rig = CAMERA.CHASE) {
  const f = forward(heading);
  return {
    pos: { x: pos.x - f.x * rig.BACK, y: PLANE_Y + rig.UP, z: pos.z - f.z * rig.BACK },
    target: { x: pos.x + f.x * rig.AHEAD, y: PLANE_Y, z: pos.z + f.z * rig.AHEAD },
  };
}

export function fixedPose(pos, rig = CAMERA.FIXED) {
  return {
    pos: { x: pos.x, y: PLANE_Y + rig.UP, z: pos.z + rig.BACK },
    target: { x: pos.x, y: PLANE_Y, z: pos.z - rig.AHEAD },
  };
}

/** Put a three.js camera at a pose (up stays +y). */
export function applyPose(camera, pose) {
  camera.position.set(pose.pos.x, pose.pos.y, pose.pos.z);
  camera.up.set(0, 1, 0);
  camera.lookAt(pose.target.x, pose.target.y, pose.target.z);
  camera.updateMatrixWorld(true);
  return camera;
}

/**
 * First-person cockpit (Phase 2.2b). The eye is on the vertical plane that contains the centre
 * bolt line (the ship's position along its heading), so with no roll that line projects onto the
 * screen's vertical centre line and an enemy lines up with the reticle exactly when the bolt path
 * crosses its hit circle (all combat is on one plane: only the bearing decides a hit).
 */
export function cockpitPose(pos, heading, rig = CAMERA.COCKPIT) {
  const f = forward(heading);
  return {
    pos: { x: pos.x + f.x * rig.FORWARD, y: PLANE_Y + rig.EYE, z: pos.z + f.z * rig.FORWARD },
    target: { x: pos.x + f.x * (rig.FORWARD + rig.LOOK), y: PLANE_Y + rig.EYE - rig.DROP, z: pos.z + f.z * (rig.FORWARD + rig.LOOK) },
  };
}
