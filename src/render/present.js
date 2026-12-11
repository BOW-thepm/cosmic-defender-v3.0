// Presentation sync (Phase 2.0): the three.js view of the SessionState.
//
// The simulation owns plain entity records ({ id, pos, ... }). Each rendered
// frame this module keeps exactly one pooled mesh per live entity id, places
// it between its previous and current tick position (interpolation for 90 and
// 120 Hz screens, where several frames fall between two 60 Hz ticks), and
// releases meshes whose entity is gone. Hit flashes, the ship's engine trail
// and glow pulse, and particles are cosmetic and live only here.
import * as THREE from 'three';
import { G } from '../core/state.js';
import { ET } from '../data/enemies.js';
import { PUS } from '../data/powerups.js';
import { SHIPS } from '../data/ships.js';
import { warmEntities, makePlayerBullet, makeEnemyBullet, makeEnemy, makeBoss, makePowerup, release, syncEntityLights, clearEntityLights } from './entities.js';
import { createShipMesh } from './meshes/ships.js';
import { trailPuff, shieldFx, resetShieldFx, warmFx } from './fx.js';

const views = new Map();   // id -> { mesh, kind, gen, flashUntil }
const prev = new Map();    // id -> Vector3 position at the previous tick
const shipPrev = new THREE.Vector3(), camPrev = new THREE.Vector3(), camNow = new THREE.Vector3();
let hasShipPrev = false, hasCamPrev = false;
let gen = 0;
const live = [];
const _v = new THREE.Vector3();
const shipCache = new Map(); // one mesh per ship type, built once and reused across runs
let shipMesh = null, shipIdx = -1, warmed = false;

/** Remember every entity's position before a tick, so frames can interpolate towards the next one. */
export function capturePrev() {
  for (const list of [G.enemies, G.bullets, G.powerups]) {
    for (const e of list) { let v = prev.get(e.id); if (!v) { v = new THREE.Vector3(); prev.set(e.id, v); } v.copy(e.pos); }
  }
  if (G.ship) { shipPrev.copy(G.ship.pos); hasShipPrev = true; }
  camPrev.set(G.cam.x, G.cam.y, G.cam.z); hasCamPrev = true;
}

function place(mesh, e, alpha) {
  const p = prev.get(e.id);
  if (p && alpha < 1) mesh.position.lerpVectors(p, e.pos, alpha); else mesh.position.copy(e.pos);
}

function createView(e, kind) {
  let mesh;
  if (kind === 'enemy') mesh = e.boss ? makeBoss(0, 0, 0) : makeEnemy(ET[e.ti], 0, 0, 0);
  else if (kind === 'pu') mesh = makePowerup(PUS[e.pi] || PUS.find(p => p.type === e.type), e.pos);
  else if (e.type === 'enemy') mesh = makeEnemyBullet(e.pos, e.col);
  else { mesh = makePlayerBullet(0, 0, 0); if (e.heavy) mesh.scale.setScalar(2.2); }
  const v = { mesh, kind, heavy: !!e.heavy, gen, flashUntil: 0 };
  views.set(e.id, v);
  return v;
}

function releaseView(id, v) {
  if (v.heavy) v.mesh.scale.setScalar(1);
  release(v.mesh); views.delete(id); prev.delete(id);
}

function syncList(list, kind, alpha, now) {
  for (const e of list) {
    const v = views.get(e.id) || createView(e, kind);
    v.gen = gen;
    place(v.mesh, e, alpha);
    if (kind === 'enemy') {
      // Craft face the player and bank into their sideways motion; pure functions of age and position.
      const p = prev.get(e.id), vx = p ? e.pos.x - p.x : 0;
      v.bank = (v.bank || 0) * .9 + THREE.MathUtils.clamp(-vx * 6, -.6, .6) * .1;
      if (e.boss) {
        v.mesh.rotation.set(.12 + Math.sin(e.age * .6) * .04, Math.PI + Math.sin(e.age * .35) * .18, v.bank * .5);
        const ring = v.mesh.userData.ring; if (ring) ring.rotation.z = e.age * .8;
      } else {
        v.mesh.rotation.set(.18 + Math.sin(e.age * 1.3 + (e.ph || 0)) * .06, Math.PI, v.bank + Math.sin(e.age * 1.7 + (e.ph || 0)) * .12);
      }
      if (v.flashUntil && now >= v.flashUntil) { v.flashUntil = 0; const m = v.mesh.children[0].material; m.emissiveIntensity = v.mesh.userData.baseEmissive; }
    } else if (kind === 'pu') {
      const age = 8 - e.life; v.mesh.rotation.y = age * 3.5; v.mesh.rotation.x = age * 1.9;
    }
    live.push(v.mesh);
  }
}

/** Brief emissive flash on a damaged enemy (cosmetic). */
export function flashEntity(id) {
  const v = views.get(id); if (!v || v.kind !== 'enemy') return;
  const m = v.mesh.children[0] && v.mesh.children[0].material; if (!m) return;
  m.emissiveIntensity = 1.6; v.flashUntil = performance.now() + 120;
}

// Engine glow: one light that stays in the scene for good (dark when there is no
// ship), so the scene's light count, and therefore every shader, never changes.
const shipLight = new THREE.PointLight(0x9fe6ff, 0, 8);
function ensureShipLight() { if (!shipLight.parent && G.scene) G.scene.add(shipLight); }

/**
 * Compile every shader a mission can need: entities, particles, the shield shell
 * and the ship light. Runs once, at idle time on the main menu (see main.js), or
 * at the latest when the first ship appears, so nothing compiles mid-fight.
 */
export function prewarm() {
  if (warmed || !G.scene || !G.renderer) return;
  warmed = true;
  ensureShipLight();
  // The selected ship too (cached for the mission), parked out of sight while compiling.
  let ship = shipCache.get(G.sel);
  if (!ship) { ship = createShipMesh(G.sel); shipCache.set(G.sel, ship); }
  const parked = !ship.parent;
  if (parked) { ship.position.set(0, -999, 0); G.scene.add(ship); }
  const compile = () => { if (G.renderer.compile) G.renderer.compile(G.scene, G.camera); };
  warmEntities(ET, PUS, () => warmFx(compile));
  if (parked) G.scene.remove(ship);
}

function syncShip(alpha, trail) {
  ensureShipLight();
  if (!G.ship) { shipLight.intensity = 0; if (shipMesh) { G.scene.remove(shipMesh); shipMesh = null; shipIdx = -1; } return; }
  if (!shipMesh || shipIdx !== G.sel) {
    if (shipMesh) G.scene.remove(shipMesh);
    shipMesh = shipCache.get(G.sel);
    if (!shipMesh) { shipMesh = createShipMesh(G.sel); shipCache.set(G.sel, shipMesh); }
    shipIdx = G.sel; G.scene.add(shipMesh);
    prewarm();
    if (shipMesh.userData.livery) shipLight.color.set(shipMesh.userData.livery.engine);
  }
  if (hasShipPrev && alpha < 1) shipMesh.position.lerpVectors(shipPrev, G.ship.pos, alpha); else shipMesh.position.copy(G.ship.pos);
  const ms = G.tick * 1000 / 60;
  shipMesh.rotation.set(-.28 + Math.sin(ms * .0009) * .04, 0, G.ship.rz);
  const pulse = Math.sin(ms * .0045);
  shipLight.position.set(shipMesh.position.x, shipMesh.position.y + .3, shipMesh.position.z + 1.3);
  shipLight.intensity = 2.2 + pulse * .5;
  const flare = shipMesh.userData.flare; if (flare) flare.material.size = flare.userData.baseSize * (1 + pulse * .08);
  if (trail && Math.random() < .5) {
    const col = shipMesh.userData.livery ? shipMesh.userData.livery.engine : SHIPS[G.sel].col, p = shipMesh.position;
    for (const e of shipMesh.userData.engines || []) trailPuff(p.x + e.x, p.y + e.y, p.z + e.z + .1, col);
  }
  shieldFx(shipMesh);
}

function syncCamera(alpha) {
  const cam = G.camera; if (!cam || !G.ship) return;
  camNow.set(G.cam.x, G.cam.y, G.cam.z);
  if (hasCamPrev && alpha < 1) cam.position.lerpVectors(camPrev, camNow, alpha); else cam.position.copy(camNow);
  const s = shipMesh ? shipMesh.position : G.ship.pos;
  cam.lookAt(s.x * .07, s.y * .04, 0);
}

/**
 * Bring the scene in line with the state. alpha (0..1) is how far the frame
 * is between the previous tick and the latest one; ticked = ticks run this frame.
 */
export function present(alpha = 1, ticked = 1) {
  gen++; live.length = 0;
  const now = performance.now();
  syncList(G.enemies, 'enemy', alpha, now);
  syncList(G.powerups, 'pu', alpha, now);
  syncList(G.bullets, 'bullet', alpha, now);
  for (const [id, v] of views) if (v.gen !== gen) releaseView(id, v);
  if (prev.size > views.size) for (const id of prev.keys()) if (!views.has(id)) prev.delete(id);
  syncShip(alpha, ticked > 0);
  syncCamera(alpha);
  syncEntityLights(live);
}

/** Drop every view (run teardown and restore). */
export function clearPresentation() {
  for (const [id, v] of views) releaseView(id, v);
  prev.clear(); hasShipPrev = false; hasCamPrev = false;
  if (shipMesh) { G.scene.remove(shipMesh); shipMesh = null; shipIdx = -1; }
  shipLight.intensity = 0;
  resetShieldFx();
  clearEntityLights();
}

/** Forget previous-tick positions so the next frame draws the current state exactly (after a restore or a jump). */
export function resetInterpolation() { prev.clear(); hasShipPrev = false; hasCamPrev = false; }

/** Meshes currently shown, per kind (QA: must equal the entity counts). */
export function viewStats() {
  const out = { enemy: 0, boss: 0, pu: 0, pbullet: 0, ebullet: 0, ship: shipMesh && shipMesh.parent ? 1 : 0 };
  for (const v of views.values()) {
    if (!v.mesh.visible) continue;
    const k = v.mesh.userData.pool || '';
    if (k === 'boss') out.boss++; else if (k.startsWith('enemy:')) out.enemy++; else if (k.startsWith('pu:')) out.pu++;
    else if (k === 'pbullet') out.pbullet++; else if (k.startsWith('ebullet:')) out.ebullet++;
  }
  return out;
}
