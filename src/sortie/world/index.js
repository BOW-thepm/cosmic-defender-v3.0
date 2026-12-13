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
import { buildRegional, updateRegional, regionalInfo, refineryDrawn, refineryFrame } from './regional.js';
import { buildAsteroids, updateAsteroids, asteroidInfo } from './asteroids.js';
import { G } from '../../core/state.js';
import { areaOf } from '../../data/areas.js';
import { SECTORS, NAV, OPERATIONS, KEEP_OUT } from '../../data/harrow.js';
import * as THREE from 'three';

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
  const A = areaOf(G.sortie);
  return { id: ACTIVE_WORLD.id, name: ACTIVE_WORLD.name, time: lastT, area: A.id, celestial: celestialInfo(), regional: regionalInfo(), asteroids: asteroidInfo() };
}

/** QA: the active operating area, and for the zone its station data and where the ship is in it. */
export function areaInfo() {
  const A = areaOf(G.sortie), s = G.sortie;
  const out = { id: A.id, name: A.name, kind: A.kind, centre: A.centre, soft: A.soft, hard: A.hard, hostiles: A.hostiles, keepOut: A.keepOut };
  if (A.refinery) {
    out.sectors = SECTORS; out.nav = NAV; out.operations = OPERATIONS; out.keepOutModel = KEEP_OUT;
    if (G.ship) {
      const p = G.ship.pos, m = refineryFrame(p);
      out.shipModel = m ? m.toArray().map(v => +v.toFixed(2)) : null;
      out.drawn = refineryDrawn(p);
    }
  }
  return out;
}
