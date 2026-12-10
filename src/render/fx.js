// Particle effects: explosions, engine trails, muzzle flashes, shockwave rings.
import * as THREE from 'three';
import { G } from '../core/state.js';

export function explode(pos, col, sc = 1) {
  const c = new THREE.Color(col); const n = sc >= 2 ? 40 : 26;
  for (let i = 0; i < n; i++) {
    const m = new THREE.Mesh(new THREE.SphereGeometry((Math.random() * .14 + .04) * sc, 4, 4),
      new THREE.MeshBasicMaterial({ color: c, transparent: true, opacity: 1 }));
    m.position.copy(pos);
    const v = new THREE.Vector3(THREE.MathUtils.randFloatSpread(1), THREE.MathUtils.randFloatSpread(1), THREE.MathUtils.randFloatSpread(1)).normalize().multiplyScalar((Math.random() * 9 + 3) * sc);
    G.scene.add(m); G.particles.push({ mesh: m, vel: v, life: .8, max: .8, type: 'explode' });
  }
  if (sc >= 2) {
    const ring = new THREE.Mesh(new THREE.RingGeometry(.1, 3.2, 24), new THREE.MeshBasicMaterial({ color: c, transparent: true, opacity: .6, side: THREE.DoubleSide }));
    ring.position.copy(pos); ring.rotation.x = -Math.PI / 2;
    G.scene.add(ring); G.particles.push({ mesh: ring, vel: null, life: .5, max: .5, type: 'ring' });
  }
}

export function trailPuff(x, y, z, col) {
  const m = new THREE.Mesh(new THREE.SphereGeometry(.09, 4, 4),
    new THREE.MeshBasicMaterial({ color: new THREE.Color(col), transparent: true, opacity: .58 }));
  m.position.set(x, y, z);
  G.scene.add(m);
  G.particles.push({ mesh: m, vel: null, life: .25, max: .25, type: 'trail' });
}

export function muzzleFlash(x, y, z) {
  const fl = new THREE.Mesh(new THREE.SphereGeometry(.19, 5, 5),
    new THREE.MeshBasicMaterial({ color: 0x00ffff, transparent: true, opacity: .88 }));
  fl.position.set(x, y, z);
  G.scene.add(fl); G.particles.push({ mesh: fl, vel: null, life: .07, max: .07, type: 'flash' });
}

export function updateParticles(dt) {
  for (let i = G.particles.length - 1; i >= 0; i--) {
    const p = G.particles[i]; p.life -= dt;
    const r = Math.max(0, p.life / p.max);
    if (p.mesh.material) p.mesh.material.opacity = r * (p.type === 'trail' ? .58 : p.type === 'flash' ? .85 : 1);
    if (p.vel) p.mesh.position.addScaledVector(p.vel, dt);
    if (p.type === 'explode') p.mesh.scale.setScalar(.8 + (1 - r) * .7);
    if (p.type === 'ring') p.mesh.scale.setScalar(1 + (1 - r) * 6.5);
    if (p.life <= 0) { G.scene.remove(p.mesh); G.particles.splice(i, 1); }
  }
}

export function clearParticles() {
  G.particles.forEach(p => { if (p.mesh) G.scene.remove(p.mesh); });
  G.particles = [];
}
