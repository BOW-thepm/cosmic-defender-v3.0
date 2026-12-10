// Factories for short-lived scene objects (bullets, enemies, boss, power-ups).
// Gameplay code only calls make*/release, so allocation strategy lives here.
import * as THREE from 'three';
import { G } from '../core/state.js';

export function makePlayerBullet(x, y, z) {
  const b = new THREE.Mesh(new THREE.CylinderGeometry(.056, .056, .8, 6), new THREE.MeshBasicMaterial({ color: 0x00ffff }));
  b.rotation.x = Math.PI / 2;
  b.position.set(x, y, z);
  b.add(new THREE.PointLight(0x00ffff, 2, 5));
  G.scene.add(b);
  return b;
}

export function makeEnemyBullet(pos, col) {
  const b = new THREE.Mesh(new THREE.SphereGeometry(.13, 6, 6), new THREE.MeshBasicMaterial({ color: new THREE.Color(col) }));
  b.position.copy(pos);
  b.add(new THREE.PointLight(new THREE.Color(col), 1.2, 4));
  G.scene.add(b);
  return b;
}

export function makeEnemy(t, x, y, z) {
  const grp = new THREE.Group();
  const b = new THREE.Mesh(new THREE.OctahedronGeometry(t.sz * .72, 0),
    new THREE.MeshPhongMaterial({ color: new THREE.Color(t.col), emissive: new THREE.Color(t.col), emissiveIntensity: .44 }));
  grp.add(b); grp.add(new THREE.PointLight(new THREE.Color(t.col), 1.5, 6));
  grp.position.set(x, y, z);
  G.scene.add(grp);
  return grp;
}

export function makeBoss(x, y, z) {
  const grp = new THREE.Group();
  const b = new THREE.Mesh(new THREE.DodecahedronGeometry(1.9, 0),
    new THREE.MeshPhongMaterial({ color: 0xff0000, emissive: 0xff0000, emissiveIntensity: .52 }));
  grp.add(b);
  grp.add(new THREE.Mesh(new THREE.TorusGeometry(2.5, .12, 8, 26), new THREE.MeshBasicMaterial({ color: 0xff4444 })));
  grp.add(new THREE.PointLight(0xff0000, 3.5, 12));
  grp.position.set(x, y, z);
  G.scene.add(grp);
  return grp;
}

export function makePowerup(pt, pos) {
  const m = new THREE.Mesh(new THREE.TorusGeometry(.54, .13, 8, 22), new THREE.MeshBasicMaterial({ color: new THREE.Color(pt.col) }));
  m.position.copy(pos); m.add(new THREE.PointLight(new THREE.Color(pt.col), 2, 7));
  G.scene.add(m);
  return m;
}

export function release(mesh) { if (mesh) G.scene.remove(mesh); }

/** Called once per frame before rendering. */
export function syncEntityLights() {}
