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

export const LIGHT_POOL_SIZE = 12;
let lightPool = null;
const pools = new Map();

const glow = (col, intensity, distance, group) => ({ col: color(col), intensity, distance, group });

function show(o) { o.visible = true; if (!o.parent) G.scene.add(o); }
function hide(o) { o.visible = false; }

function pool(key, create, onAcquire) {
  let p = pools.get(key);
  if (!p) { p = new Pool(create, { onAcquire, onRelease: hide }); pools.set(key, p); }
  return p;
}

// ── Player bullets ──
export function makePlayerBullet(x, y, z) {
  const b = pool('pbullet', () => {
    const m = new THREE.Mesh(
      sharedGeometry('pbullet', () => new THREE.CylinderGeometry(.056, .056, .8, 6)),
      sharedMaterial('pbullet', () => new THREE.MeshBasicMaterial({ color: 0x00ffff })));
    m.rotation.x = Math.PI / 2;
    m.userData.glow = glow(0x00ffff, 2, 5, 0);
    m.userData.pool = 'pbullet';
    return m;
  }, show).acquire();
  b.position.set(x, y, z);
  return b;
}

// ── Enemy bullets ──
export function makeEnemyBullet(pos, col) {
  const key = 'ebullet:' + col;
  const b = pool(key, () => {
    const m = new THREE.Mesh(
      sharedGeometry('ebullet', () => new THREE.SphereGeometry(.13, 6, 6)),
      sharedMaterial(key, () => new THREE.MeshBasicMaterial({ color: color(col) })));
    m.userData.glow = glow(col, 1.2, 4, 1);
    m.userData.pool = key;
    return m;
  }, show).acquire();
  b.position.copy(pos);
  return b;
}

// ── Enemies (own material each: hit flash changes emissive intensity) ──
export function makeEnemy(t, x, y, z) {
  const key = 'enemy:' + t.col;
  const grp = pool(key, () => {
    const g = new THREE.Group();
    g.add(new THREE.Mesh(
      sharedGeometry(key, () => new THREE.OctahedronGeometry(t.sz * .72, 0)),
      new THREE.MeshPhongMaterial({ color: color(t.col), emissive: color(t.col), emissiveIntensity: .44 })));
    g.userData.glow = glow(t.col, 1.5, 6, 3);
    g.userData.baseEmissive = .44;
    g.userData.pool = key;
    return g;
  }, g => { g.rotation.set(0, 0, 0); g.children[0].material.emissiveIntensity = g.userData.baseEmissive; show(g); }).acquire();
  grp.position.set(x, y, z);
  return grp;
}

export function makeBoss(x, y, z) {
  const grp = pool('boss', () => {
    const g = new THREE.Group();
    g.add(new THREE.Mesh(
      sharedGeometry('boss', () => new THREE.DodecahedronGeometry(1.9, 0)),
      new THREE.MeshPhongMaterial({ color: 0xff0000, emissive: 0xff0000, emissiveIntensity: .52 })));
    g.add(new THREE.Mesh(
      sharedGeometry('bossRing', () => new THREE.TorusGeometry(2.5, .12, 8, 26)),
      sharedMaterial('bossRing', () => new THREE.MeshBasicMaterial({ color: 0xff4444 }))));
    g.userData.glow = glow(0xff0000, 3.5, 12, 4);
    g.userData.baseEmissive = .52;
    g.userData.pool = 'boss';
    return g;
  }, g => { g.rotation.set(0, 0, 0); g.children[0].material.emissiveIntensity = g.userData.baseEmissive; show(g); }).acquire();
  grp.position.set(x, y, z);
  return grp;
}

// ── Power-ups ──
export function makePowerup(pt, pos) {
  const key = 'pu:' + pt.col;
  const m = pool(key, () => {
    const mesh = new THREE.Mesh(
      sharedGeometry('pu', () => new THREE.TorusGeometry(.54, .13, 8, 22)),
      sharedMaterial(key, () => new THREE.MeshBasicMaterial({ color: color(pt.col) })));
    mesh.userData.glow = glow(pt.col, 2, 7, 2);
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
