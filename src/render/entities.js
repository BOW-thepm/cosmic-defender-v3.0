// Pooled scene objects: bullets, enemies, boss and power-ups. Since Phase 2.0
// they are presentation only: render/present.js keeps one per entity id.
//
// Every object is built once from shared geometry and reused. Released objects
// stay in the scene graph but are hidden, so steady-state play allocates no
// new geometries, materials or meshes. Glow comes from the shared LightPool:
// each object carries a light description in userData.glow instead of its own
// PointLight (same colours, intensities and ranges as the original build).
import * as THREE from 'three';
import { G } from '../core/state.js';
import { Pool } from '../core/pool.js';
import { sharedGeometry, sharedMaterial, color } from './resources.js';
import { LightPool } from './lights.js';
import { ET } from '../data/enemies.js';
import { tone, PU_TONE } from './theme.js';
import { createEnemyModel, createBossModel } from './meshes/enemies.js';

export const LIGHT_POOL_SIZE = 12;
let lightPool = null;
const pools = new Map();

const ENEMY_TYPES = ET.map(t => t.col);
const glow = (col, intensity, distance, group) => ({ col: color(tone(col)), intensity, distance, group });
const additive = col => new THREE.MeshBasicMaterial({ color: color(col), transparent: true, opacity: .35, blending: THREE.AdditiveBlending, depthWrite: false });

function show(o) { o.visible = true; if (!o.parent) G.scene.add(o); }
function hide(o) { o.visible = false; }

function pool(key, create, onAcquire) {
  let p = pools.get(key);
  if (!p) { p = new Pool(create, { onAcquire, onRelease: hide }); pools.set(key, p); }
  return p;
}

// ── Player bullets: a white-hot core inside an ice-cyan plasma sheath ──
export function makePlayerBullet(x, y, z) {
  const b = pool('pbullet', () => {
    const m = new THREE.Mesh(
      sharedGeometry('pbullet', () => new THREE.CylinderGeometry(.04, .04, .9, 6)),
      sharedMaterial('pbullet', () => new THREE.MeshBasicMaterial({ color: 0xeafcff })));
    m.add(new THREE.Mesh(
      sharedGeometry('pbulletSheath', () => new THREE.CylinderGeometry(.11, .07, 1.25, 8)),
      sharedMaterial('pbulletSheath', () => additive(0x5fd2ff))));
    m.rotation.x = Math.PI / 2;
    m.userData.glow = glow(0x00ffff, 2, 5, 0);
    m.userData.pool = 'pbullet';
    return m;
  }, show).acquire();
  b.position.set(x, y, z);
  return b;
}

// ── Enemy bullets: a hot plasma bead with a red-orange halo ──
export function makeEnemyBullet(pos, col) {
  const key = 'ebullet:' + col;
  const b = pool(key, () => {
    const m = new THREE.Mesh(
      sharedGeometry('ebullet', () => new THREE.SphereGeometry(.1, 8, 6)),
      sharedMaterial('ebulletCore', () => new THREE.MeshBasicMaterial({ color: 0xffe2c8 })));
    m.add(new THREE.Mesh(
      sharedGeometry('ebulletHalo', () => new THREE.SphereGeometry(.24, 10, 8)),
      sharedMaterial(key, () => { const a = additive(tone(col)); a.opacity = .55; return a; })));
    m.userData.glow = glow(col, 1.2, 4, 1);
    m.userData.pool = key;
    return m;
  }, show).acquire();
  b.position.copy(pos);
  return b;
}

// ── Enemies (own hull material each: the hit flash changes its emissive intensity) ──
const ENEMY_BASE_EMISSIVE = .2;
const resetEnemy = g => { g.rotation.set(0, Math.PI, 0); g.children[0].material.emissiveIntensity = g.userData.baseEmissive; show(g); };

export function makeEnemy(t, x, y, z) {
  const key = 'enemy:' + t.col;
  const grp = pool(key, () => {
    const g = createEnemyModel(Math.max(0, ENEMY_TYPES.indexOf(t.col)), t.sz);
    g.userData.glow = glow(t.col, 1.5, 6, 3);
    g.userData.baseEmissive = ENEMY_BASE_EMISSIVE;
    g.userData.pool = key;
    return g;
  }, resetEnemy).acquire();
  grp.position.set(x, y, z);
  return grp;
}

export function makeBoss(x, y, z) {
  const grp = pool('boss', () => {
    const g = createBossModel();
    g.userData.glow = glow(0xff0000, 3.5, 12, 4);
    g.userData.baseEmissive = ENEMY_BASE_EMISSIVE;
    g.userData.pool = 'boss';
    return g;
  }, resetEnemy).acquire();
  grp.position.set(x, y, z);
  return grp;
}

// ── Power-ups: a machined ring with a glowing core in the power-up's colour ──
export function makePowerup(pt, pos) {
  const key = 'pu:' + pt.col;
  const col = PU_TONE[pt.type] || tone(pt.col);
  const m = pool(key, () => {
    const mesh = new THREE.Mesh(
      sharedGeometry('pu', () => new THREE.TorusGeometry(.54, .07, 8, 32)),
      sharedMaterial(key, () => new THREE.MeshBasicMaterial({ color: color(col) })));
    mesh.add(new THREE.Mesh(
      sharedGeometry('puCore', () => new THREE.OctahedronGeometry(.2, 0)),
      sharedMaterial(key + ':core', () => new THREE.MeshBasicMaterial({ color: 0xffffff }))));
    mesh.add(new THREE.Mesh(
      sharedGeometry('puHalo', () => new THREE.SphereGeometry(.42, 12, 8)),
      sharedMaterial(key + ':halo', () => { const a = additive(col); a.opacity = .22; return a; })));
    mesh.userData.glow = { col: color(col), intensity: 2, distance: 7, group: 2 };
    mesh.userData.pool = key;
    return mesh;
  }, o => { o.rotation.set(0, 0, 0); show(o); }).acquire();
  m.position.copy(pos);
  return m;
}

export function release(obj) {
  if (!obj || !obj.visible) return;
  const p = pools.get(obj.userData.pool);
  if (p) p.release(obj); else G.scene.remove(obj);
}

// ── Lights ──
function requestGlow(o) {
  const g = o.userData.glow;
  // Groups first (boss > enemy > power-up > enemy shot > player shot), then nearest the camera.
  lightPool.request(o.position, g.col, g.intensity, g.distance, g.group * 1000 + o.position.z);
}

/** Copy the most relevant glows into the fixed light pool. Called once per rendered game frame with the live meshes. */
export function syncEntityLights(meshes) {
  if (!lightPool) lightPool = new LightPool(G.scene, LIGHT_POOL_SIZE);
  lightPool.begin();
  for (const m of meshes) requestGlow(m);
  lightPool.commit();
}

/** Create the light pool up front so the shader set is fixed from the first frame. */
export function initEntityLights() { if (!lightPool) lightPool = new LightPool(G.scene, LIGHT_POOL_SIZE); }

export function clearEntityLights() { if (lightPool) lightPool.clear(); }

export function poolStats() {
  const out = {};
  pools.forEach((p, k) => { out[k] = { created: p.created, active: p.active, free: p.free }; });
  return out;
}

/**
 * Create (and hide again) one object of every kind, so the renderer can compile
 * all their shaders before play instead of stalling on the first boss or bolt.
 */
export function warmEntities(enemyTypes, powerups, compile) {
  const tmp = [];
  enemyTypes.forEach(t => { tmp.push(makeEnemy(t, 0, -999, 0)); tmp.push(makeEnemyBullet(new THREE.Vector3(0, -999, 0), t.col)); });
  tmp.push(makeBoss(0, -999, 0), makeEnemyBullet(new THREE.Vector3(0, -999, 0), '#ff0000'), makePlayerBullet(0, -999, 0));
  powerups.forEach(pt => tmp.push(makePowerup(pt, new THREE.Vector3(0, -999, 0))));
  if (compile) compile();   // while visible: the renderer compiles visible objects only
  tmp.forEach(release);
}
