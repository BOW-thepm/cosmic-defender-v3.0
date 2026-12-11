// Sortie camera rigs (presentation; the simulation never reads them).
//
// chasePose: behind and above the ship along its heading, looking ahead of it,
//   so the ship's nose (and the bolt path and reticle) always point straight up
//   the screen from the ship.
// fixedPose: the "fixed orientation" option, always looking along −z.
// Because every combatant is on one plane, either pose maps the plane to the
// screen one-to-one: what lines up on screen lines up in the simulation.
import { CAMERA, PLANE_Y } from '../data/sortie.js';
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
