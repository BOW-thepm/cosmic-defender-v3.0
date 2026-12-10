// Particle effects: explosions, engine trails, muzzle flashes, shockwave rings.
//
// Each particle is a pooled mesh with its own material (opacity fades per
// particle) built on shared geometry. Explosion fragments share a unit sphere
// and are scaled to the original random radius, so shapes and timings match
// the original build exactly while nothing is allocated per frame once warm.
import * as THREE from 'three';
import { G } from '../core/state.js';
import { Pool } from '../core/pool.js';
import { sharedGeometry, color } from './resources.js';

const KINDS = {
  explode: { geo: () => new THREE.SphereGeometry(1, 4, 4), opacity: 1 },
  trail: { geo: () => new THREE.SphereGeometry(.09, 4, 4), opacity: .58 },
  flash: { geo: () => new THREE.SphereGeometry(.19, 5, 5), opacity: .85 },
  ring: { geo: () => new THREE.RingGeometry(.1, 3.2, 24), opacity: 1, side: THREE.DoubleSide },
};

const pools = {};
for (const [type, k] of Object.entries(KINDS)) {
  pools[type] = new Pool(() => {
    const m = new THREE.Mesh(sharedGeometry('fx:' + type, k.geo),
      new THREE.MeshBasicMaterial({ transparent: true, opacity: 1, side: k.side || THREE.FrontSide }));
    m.userData.rec = { mesh: m, vel: new THREE.Vector3(), hasVel: false, life: 0, max: 0, type, base: 1 };
    return m;
  }, {
    onAcquire: m => { m.visible = true; if (!m.parent) G.scene.add(m); },
    onRelease: m => { m.visible = false; },
  });
}

function spawn(type, x, y, z, col, opacity, life, base = 1) {
  const m = pools[type].acquire();
  const r = m.userData.rec;
  m.material.color.copy(color(col));
  m.material.opacity = opacity;
  m.position.set(x, y, z);
  m.scale.setScalar(base);
  r.base = base; r.life = life; r.max = life; r.hasVel = false;
  G.particles.push(r);
  return r;
}

export function explode(pos, col, sc = 1) {
  const n = sc >= 2 ? 40 : 26;
  for (let i = 0; i < n; i++) {
    const r = spawn('explode', pos.x, pos.y, pos.z, col, 1, .8, (Math.random() * .14 + .04) * sc);
    r.vel.set(THREE.MathUtils.randFloatSpread(1), THREE.MathUtils.randFloatSpread(1), THREE.MathUtils.randFloatSpread(1)).normalize().multiplyScalar((Math.random() * 9 + 3) * sc);
    r.hasVel = true;
    r.mesh.scale.setScalar(r.base * .8);
  }
  if (sc >= 2) {
    const r = spawn('ring', pos.x, pos.y, pos.z, col, .6, .5);
    r.mesh.rotation.x = -Math.PI / 2;
  }
}

export function trailPuff(x, y, z, col) { spawn('trail', x, y, z, col, .58, .25); }

export function muzzleFlash(x, y, z) { spawn('flash', x, y, z, 0x00ffff, .88, .07); }

export function updateParticles(dt) {
  for (let i = G.particles.length - 1; i >= 0; i--) {
    const p = G.particles[i]; p.life -= dt;
    const r = Math.max(0, p.life / p.max);
    p.mesh.material.opacity = r * KINDS[p.type].opacity;
    if (p.hasVel) p.mesh.position.addScaledVector(p.vel, dt);
    if (p.type === 'explode') p.mesh.scale.setScalar(p.base * (.8 + (1 - r) * .7));
    if (p.type === 'ring') p.mesh.scale.setScalar(1 + (1 - r) * 6.5);
    if (p.life <= 0) { pools[p.type].release(p.mesh); G.particles.splice(i, 1); }
  }
}

export function clearParticles() {
  G.particles.forEach(p => pools[p.type].release(p.mesh));
  G.particles = [];
}

export function particleStats() {
  const out = {};
  for (const [k, p] of Object.entries(pools)) out[k] = { created: p.created, active: p.active, free: p.free };
  return out;
}
