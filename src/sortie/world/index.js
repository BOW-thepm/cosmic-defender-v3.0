// World layer (Phase 2.3c-3, presentation only): one entry point for building and animating
// the active world in a Sortie.
//
// Three spatial layers (discovery report §2.2):
//   • celestial: sky (backdrop.js) and bodies (celestial.js), at infinity, no parallax;
//   • regional: infrastructure and traffic kilometres away, drawn scaled down along their true
//     direction so they keep honest parallax (regional.js);
//   • local: the arena itself (environment.js), unchanged.
// Every ambient motion is a function of world time (clock.js), so restoring a mission at tick N
// shows exactly the world the live mission showed at tick N. Nothing here writes to the simulation.
import { ACTIVE_WORLD } from '../lighting.js';
import { worldTime } from './clock.js';
import { buildCelestial, updateCelestial, celestialInfo } from './celestial.js';
import { buildRegional, updateRegional, regionalInfo } from './regional.js';
import { buildAsteroids, updateAsteroids, asteroidInfo } from './asteroids.js';

let built = false, lastT = 0;

export function buildWorld(renderer, scene, q) {
  if (built) return;
  built = true;
  buildCelestial(renderer, scene, ACTIVE_WORLD, q.name);
  buildRegional(scene, ACTIVE_WORLD, q.name);
  for (const m of buildAsteroids(q)) scene.add(m);
}

/** Per frame, after the camera is placed. `alpha` is the render interpolation fraction. */
export function updateWorld(camera, alpha = 1) {
  if (!built) return;
  const t = worldTime(ACTIVE_WORLD, alpha);
  lastT = t;
  updateCelestial(camera, t);
  updateRegional(camera, t);
  updateAsteroids(t);
}

/** QA: world identity, layer costs and the ambient state at the last frame. */
export function worldInfo() {
  if (!built) return null;
  return { id: ACTIVE_WORLD.id, name: ACTIVE_WORLD.name, time: lastT, area: ACTIVE_WORLD.areas[0].id, celestial: celestialInfo(), regional: regionalInfo(), asteroids: asteroidInfo() };
}
