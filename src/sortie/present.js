// Sortie presentation (Phase 2.2b): meshes, cockpit camera and effects for the
// Sortie SessionState. Reuses Classic's pooled meshes, light pool and particles;
// orientation follows the 2.2a frame conventions (sim/sortie/frame.js).
import * as THREE from 'three';
import { G } from '../core/state.js';
import { ET } from '../data/enemies.js';
import { ENEMY_SCALE } from '../data/sortie.js';
import { playSFX } from '../audio/audio.js';
import { makePlayerBullet, makeEnemyBullet, makeEnemy, release, syncEntityLights, clearEntityLights } from '../render/entities.js';
import { explode, muzzleFlash } from '../render/fx.js';
import { reducedMotion } from '../render/theme.js';
import { cockpitPose, applyPose, cockpitFov } from '../render/sortieCamera.js';
import { shipYaw, modelYaw, wrapAngle } from '../sim/sortie/frame.js';
import { drain } from '../sim/sortie/events.js';
import { currentMuzzles } from '../sim/sortie/mission.js';
import { updateSortieEnvironment } from './environment.js';
import { updateCockpit, cockpitEvent } from './cockpit.js';
import { captureMission, renderMission, clearMission } from './missionView.js';
import { comms } from '../comms/hook.js';

const views = new Map();      // id -> { mesh, kind, heavy, gen, flashUntil, bank }
const prev = new Map();       // id -> { x, z, h } at the previous tick
const ship = { x: 0, z: 0, h: 0, ok: false };
let prevTick = -1, gen = 0, shake = 0, roll = 0;
const live = [];
const _p = new THREE.Vector3();
let onEvent = null;

const lerpAngle = (a, b, t) => a + wrapAngle(b - a) * t;
// Classic's particle sizes suit a camera 14 u behind the action; from the cockpit, kills happen
// a few units away, so Sortie explosions are smaller and shrink further up close.
const fxScale = (x, z, base) => base * Math.min(1, .45 + Math.hypot(x - G.ship.pos.x, z - G.ship.pos.z) / 40);
const headingOf = v => Math.atan2(v.x, -v.z);

/** Extra handler for simulation events (boot.js: debrief on destruction). */
export function setEventHandler(fn) { onEvent = fn; }

/** Before each tick: remember where everything was. */
export function capture() {
  for (const list of [G.enemies, G.bullets]) {
    for (const e of list) {
      let p = prev.get(e.id); if (!p) { p = { x: 0, z: 0, h: 0 }; prev.set(e.id, p); }
      p.x = e.pos.x; p.z = e.pos.z; p.h = e.heading ?? (e.vel ? headingOf(e.vel) : 0);
    }
  }
  if (G.ship && G.sortie) { ship.x = G.ship.pos.x; ship.z = G.ship.pos.z; ship.h = G.sortie.flight.heading; ship.ok = true; }
  captureMission();
  prevTick = G.tick;
}

function createView(e, kind) {
  let mesh;
  if (kind === 'enemy') { mesh = makeEnemy(ET[e.ti] || ET[0], 0, 0, 0); mesh.rotation.order = 'YXZ'; mesh.scale.setScalar(ENEMY_SCALE); }
  else if (e.type === 'enemy') mesh = makeEnemyBullet(e.pos, e.col);
  else { mesh = makePlayerBullet(0, 0, 0); mesh.rotation.order = 'YXZ'; if (e.heavy) mesh.scale.setScalar(2.2); }
  if (e.type === 'enemy' && e.heavy) mesh.scale.setScalar(2.4); // a bomber's strike charge
  const v = { mesh, kind, heavy: !!e.heavy, gen, flashUntil: 0, bank: 0 };
  views.set(e.id, v);
  return v;
}

function releaseView(id, v) {
  // Hand the pooled mesh back exactly as Classic built it.
  if (v.heavy) v.mesh.scale.setScalar(1);
  if (v.kind === 'bullet' && v.mesh.userData.pool === 'pbullet') { v.mesh.rotation.order = 'XYZ'; v.mesh.rotation.set(Math.PI / 2, 0, 0); }
  if (v.kind === 'enemy') {
    v.mesh.rotation.order = 'XYZ'; v.mesh.scale.setScalar(1);
    const m = v.mesh.children[0] && v.mesh.children[0].material; if (m) m.emissiveIntensity = v.mesh.userData.baseEmissive;
  }
  release(v.mesh); views.delete(id); prev.delete(id);
}

function syncList(list, kind, alpha, interp, now) {
  for (const e of list) {
    const v = views.get(e.id) || createView(e, kind);
    v.gen = gen;
    const p = interp ? prev.get(e.id) : null;
    const x = p ? p.x + (e.pos.x - p.x) * alpha : e.pos.x, z = p ? p.z + (e.pos.z - p.z) * alpha : e.pos.z;
    v.mesh.position.set(x, e.pos.y, z);
    if (kind === 'enemy') {
      const h = p ? lerpAngle(p.h, e.heading, alpha) : e.heading;
      v.bank += ((e.turn || 0) * .55 - v.bank) * .15;
      v.mesh.rotation.set(Math.sin(e.age * 1.3 + (e.ph || 0)) * .05, modelYaw(h), v.bank);
      if (v.flashUntil && now >= v.flashUntil) {
        v.flashUntil = 0; const m = v.mesh.children[0].material; m.emissiveIntensity = v.mesh.userData.baseEmissive;
      }
    } else if (e.type === 'player') {
      v.mesh.rotation.set(Math.PI / 2, shipYaw(headingOf(e.vel)), 0);
    }
    live.push(v.mesh);
  }
}

function flashEnemy(id, now) {
  const v = views.get(id); if (!v || v.kind !== 'enemy') return;
  const m = v.mesh.children[0] && v.mesh.children[0].material; if (!m) return;
  m.emissiveIntensity = 1.6; v.flashUntil = now + 120;
}

function handle(ev, now) {
  switch (ev.type) {
    case 'shot':
      for (const m of currentMuzzles()) muzzleFlash(m.x, m.y, m.z);
      playSFX('shoot'); break;
    case 'hit': flashEnemy(ev.id, now); playSFX('hit'); break;
    case 'kill': explode(_p.set(ev.x, 0, ev.z).clone(), ev.col, fxScale(ev.x, ev.z, ev.ti === 2 ? .9 : .7)); playSFX('explode'); break;
    case 'ram': explode(_p.set(ev.x, 0, ev.z).clone(), ev.col, .5); playSFX('explode'); shake = Math.max(shake, .35); break;
    case 'damage': playSFX('hit'); shake = Math.max(shake, ev.shielded ? .12 : .25); break;
    case 'emp': explode(_p.set(ev.x, -1.5, ev.z).clone(), '#00f5ff', 1.2); playSFX('powerup'); break;
    case 'destroyed': explode(_p.set(ev.x, .4, ev.z).clone(), '#ff8800', 1.6); playSFX('explode'); shake = .6; break;
    case 'waveClear': playSFX('powerup'); break;
    // Missions: strike charges landing on the refinery or the tanker; the tanker lost.
    // A light charge is a flash (cheap); a bomber's heavy charge is a full explosion.
    case 'strike': if (ev.heavy) { explode(_p.set(ev.x, -.6, ev.z).clone(), '#ff7a2a', fxScale(ev.x, ev.z, 1.1)); playSFX('explode'); } else muzzleFlash(ev.x, -.6, ev.z); break;
    case 'tankerLost': explode(_p.set(ev.x, -.8, ev.z).clone(), '#ff8800', 2.2); playSFX('explode'); shake = Math.max(shake, .3); break;
    case 'opEnd': if (ev.result === 'success') playSFX('powerup'); break;
    case 'boltStopped': explode(_p.set(ev.x, 0, ev.z).clone(), '#ffd27a', fxScale(ev.x, ev.z, .25)); break; // a bolt spent on a structure (zone)
    default: break;
  }
  cockpitEvent(ev, now);
  comms.call('onEvent', ev); // Captain's communications (read-only; guarded)
  if (onEvent) onEvent(ev);
}

/** The interpolated pilot pose for this frame. */
export function pilotPose(alpha) {
  const S = G.sortie, p = G.ship.pos;
  const interp = ship.ok && prevTick === G.tick - 1 && alpha < 1;
  return interp
    ? { x: ship.x + (p.x - ship.x) * alpha, z: ship.z + (p.z - ship.z) * alpha, h: lerpAngle(ship.h, S.flight.heading, alpha) }
    : { x: p.x, z: p.z, h: S.flight.heading };
}

/** Place the cockpit camera: a gentle bank into turns and a small shake on hits, neither with reduced motion. */
export function placeCamera(pose, dt = 0) {
  const cam = G.camera;
  const fov = cockpitFov(innerWidth / innerHeight);
  if (Math.abs(cam.fov - fov) > .01 || Math.abs(cam.aspect - innerWidth / innerHeight) > 1e-4) {
    cam.fov = fov; cam.aspect = innerWidth / innerHeight; cam.updateProjectionMatrix();
  }
  applyPose(cam, cockpitPose(pose, pose.h));
  // Banking: a gentle roll into the turn (cosmetic). The reticle is projected through the
  // rolled camera, so it stays exactly on the bolt line.
  // Reduced motion (system setting): no roll and no shake; the view stays level and steady.
  const calm = reducedMotion();
  const turn = G.sortie && !calm ? G.sortie.turnIn : 0;
  roll = calm ? 0 : roll + (-turn * .05 - roll) * Math.min(1, dt * 6);
  if (roll) cam.rotateZ(roll);
  if (calm) shake = 0;
  else if (shake > .001) {
    cam.position.x += (Math.random() - .5) * shake * .25; cam.position.y += (Math.random() - .5) * shake * .18;
    shake *= Math.pow(.02, dt);
  }
  cam.updateMatrixWorld(true);
}

/** Bring the scene and the cockpit in line with the state (once per rendered frame). */
export function render(alpha = 1, ran = 1, dt = 0) {
  if (!G.sortie || !G.ship) return;
  const now = performance.now();
  drain(ev => handle(ev, now));
  gen++; live.length = 0;
  const interp = prevTick === G.tick - 1 && alpha < 1;
  syncList(G.enemies, 'enemy', alpha, interp, now);
  syncList(G.bullets, 'bullet', alpha, interp, now);
  for (const [id, v] of views) if (v.gen !== gen) releaseView(id, v);
  if (prev.size > views.size) for (const id of prev.keys()) if (!views.has(id)) prev.delete(id);
  const pose = pilotPose(alpha);
  placeCamera(pose, dt);
  renderMission(interp ? alpha : 1);
  updateSortieEnvironment(G.camera, now / 1000, interp ? alpha : 1);
  syncEntityLights(live);
  updateCockpit(pose, G.camera, now);
  comms.call('frame');
}

/** Render a frame while the simulation is not live (briefing, pause, debrief): drain events, keep the camera and HUD current. */
export function renderIdle() {
  if (!G.sortie || !G.ship) return;
  const now = performance.now();
  drain(ev => handle(ev, now));
  const pose = pilotPose(1);
  placeCamera(pose, 1 / 60);
  renderMission(1);
  updateSortieEnvironment(G.camera, now / 1000);
  updateCockpit(pose, G.camera, now);
  comms.call('frame');
}

/** Drop every view (restart, restore). */
export function clearSortiePresentation() {
  for (const [id, v] of views) releaseView(id, v);
  prev.clear(); ship.ok = false; prevTick = -1; shake = 0; roll = 0; clearMission();
  clearEntityLights();
}

/** Meshes shown, per kind (QA: must equal the entity counts). */
export function sortieViewStats() {
  const out = { enemy: 0, pbullet: 0, ebullet: 0 };
  for (const v of views.values()) {
    if (!v.mesh.visible) continue;
    const k = v.mesh.userData.pool || '';
    if (k.startsWith('enemy:')) out.enemy++; else if (k === 'pbullet') out.pbullet++; else if (k.startsWith('ebullet:')) out.ebullet++;
  }
  return out;
}
