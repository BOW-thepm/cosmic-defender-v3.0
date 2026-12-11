// Particle effects: explosions, engine exhaust, muzzle flashes, shockwaves and
// the shield shimmer.
//
// Each particle is a pooled mesh with its own material (opacity fades per
// particle) built on shared geometry, so nothing is allocated per frame once
// warm. An explosion is a short fireball, hot sparks, dark hull debris and (for
// large blasts) a shockwave ring, and uses no more particles than the original
// effect (24 instead of 26 for a craft, 40 for the boss). Weaker devices use
// fewer sparks (render/quality.js); reduced motion shortens the sparks' travel.
import * as THREE from 'three';
import { G } from '../core/state.js';
import { Pool } from '../core/pool.js';
import { sharedGeometry, color } from './resources.js';
import { tone, reducedMotion } from './theme.js';
import { quality } from './quality.js';

const ADD = THREE.AdditiveBlending;
const KINDS = {
  fireball: { geo: () => new THREE.SphereGeometry(1, 12, 8), opacity: .9, blend: ADD },
  spark: { geo: () => new THREE.OctahedronGeometry(1, 0), opacity: 1, blend: ADD },
  debris: { geo: () => new THREE.TetrahedronGeometry(1, 0), opacity: 1 },
  trail: { geo: () => new THREE.SphereGeometry(.08, 6, 4), opacity: .5, blend: ADD },
  flash: { geo: () => new THREE.OctahedronGeometry(.22, 0), opacity: .9, blend: ADD },
  ring: { geo: () => new THREE.RingGeometry(.82, 1, 40), opacity: .7, side: THREE.DoubleSide, blend: ADD },
};

const pools = {};
for (const [type, k] of Object.entries(KINDS)) {
  pools[type] = new Pool(() => {
    const m = new THREE.Mesh(sharedGeometry('fx:' + type, k.geo),
      new THREE.MeshBasicMaterial({ transparent: true, opacity: 1, side: k.side || THREE.FrontSide, blending: k.blend || THREE.NormalBlending, depthWrite: !k.blend }));
    m.userData.rec = { mesh: m, vel: new THREE.Vector3(), spin: new THREE.Vector3(), hasVel: false, life: 0, max: 0, type, base: 1, grow: 0 };
    return m;
  }, {
    onAcquire: m => { m.visible = true; if (!m.parent) G.scene.add(m); },
    onRelease: m => { m.visible = false; },
  });
}

const _col = new THREE.Color(), _white = new THREE.Color(0xffffff);

function spawn(type, x, y, z, col, opacity, life, base = 1) {
  const m = pools[type].acquire();
  const r = m.userData.rec;
  m.material.color.copy(typeof col === 'object' ? col : color(col));
  m.material.opacity = opacity;
  m.position.set(x, y, z);
  m.rotation.set(0, 0, 0);
  m.scale.setScalar(base);
  r.base = base; r.life = life; r.max = life; r.hasVel = false; r.grow = 0; r.spin.set(0, 0, 0);
  G.particles.push(r);
  return r;
}

const rnd = THREE.MathUtils.randFloatSpread;

export function explode(pos, col, sc = 1) {
  const big = sc >= 2, c = tone(col), calm = reducedMotion();
  const q = quality().fx;
  // Fireball: a white-hot core that swells and fades in a fraction of a second.
  const fb = spawn('fireball', pos.x, pos.y, pos.z, _col.set(c).lerp(_white, .55), .9, big ? .5 : .32, .35 * sc);
  fb.grow = big ? 4.5 : 3.2;
  // Sparks: small, hot, fast.
  const ns = Math.round((big ? 24 : 14) * q);
  for (let i = 0; i < ns; i++) {
    const r = spawn('spark', pos.x, pos.y, pos.z, _col.set(c).lerp(_white, Math.random() * .6), 1, .35 + Math.random() * .35, (Math.random() * .05 + .03) * sc);
    r.vel.set(rnd(1), rnd(1), rnd(1)).normalize().multiplyScalar((Math.random() * 10 + 5) * sc * (calm ? .4 : 1));
    r.hasVel = true;
  }
  // Debris: dark hull fragments with a hot edge, tumbling outwards.
  const nd = big ? 13 : 9;
  for (let i = 0; i < nd; i++) {
    const r = spawn('debris', pos.x, pos.y, pos.z, _col.set(c).multiplyScalar(.35), 1, .7 + Math.random() * .3, (Math.random() * .1 + .06) * sc);
    r.vel.set(rnd(1), rnd(1), rnd(1)).normalize().multiplyScalar((Math.random() * 5 + 2) * sc * (calm ? .5 : 1));
    r.spin.set(rnd(12), rnd(12), rnd(12));
    r.hasVel = true;
  }
  if (big) {
    const r = spawn('ring', pos.x, pos.y, pos.z, c, .7, .55, 1);
    r.mesh.rotation.x = -Math.PI / 2;
    const f2 = spawn('fireball', pos.x, pos.y + .2, pos.z, _col.set(c), .6, .7, .5 * sc);
    f2.grow = 3;
  }
}

export function trailPuff(x, y, z, col) { spawn('trail', x, y, z, tone(col), .5, .22); }

export function muzzleFlash(x, y, z) { spawn('flash', x, y, z, 0xd8f6ff, .9, .07); }

export function updateParticles(dt) {
  for (let i = G.particles.length - 1; i >= 0; i--) {
    const p = G.particles[i]; p.life -= dt;
    const r = Math.max(0, p.life / p.max), m = p.mesh;
    m.material.opacity = r * KINDS[p.type].opacity;
    if (p.hasVel) { m.position.addScaledVector(p.vel, dt); p.vel.multiplyScalar(1 - dt * 1.8); }
    if (p.type === 'debris') { m.rotation.x += p.spin.x * dt; m.rotation.y += p.spin.y * dt; m.scale.setScalar(p.base * (.6 + r * .4)); }
    else if (p.type === 'spark') m.scale.setScalar(p.base * (.4 + r * .8));
    else if (p.type === 'fireball') m.scale.setScalar(p.base * (1 + (1 - r) * p.grow));
    else if (p.type === 'ring') m.scale.setScalar(.2 + (1 - r) * 6.5);
    else if (p.type === 'trail') m.scale.setScalar(.6 + r * .6);
    if (p.life <= 0) { pools[p.type].release(m); G.particles.splice(i, 1); }
  }
  updateShield(dt);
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

/** Create one of each particle kind (then hide it) so their shaders can be compiled up front. */
export function warmFx(compile) {
  const held = Object.values(pools).map(p => [p, p.acquire()]);
  const sh = shieldMesh(); sh.visible = true;
  if (compile) compile();   // while visible: the renderer compiles visible objects only
  sh.visible = false;
  held.forEach(([p, m]) => p.release(m));
}

// ── Shield shimmer ──
// A soft fresnel shell around the ship that flares when the shield absorbs a hit
// or is recharged by a power-up. Derived from the shield value only (cosmetic).
let shield = null, shieldT = 0, lastShield = null, lastHp = null;

function shieldMesh() {
  if (shield) return shield;
  shield = new THREE.Mesh(new THREE.SphereGeometry(1, 24, 16), new THREE.ShaderMaterial({
    uniforms: { uCol: { value: new THREE.Color(0x8fdcff) }, uA: { value: 0 } },
    vertexShader: `varying vec3 vN; varying vec3 vV;
      void main(){ vec4 mv = modelViewMatrix * vec4(position,1.); vN = normalize(normalMatrix * normal); vV = normalize(-mv.xyz); gl_Position = projectionMatrix * mv; }`,
    fragmentShader: `uniform vec3 uCol; uniform float uA; varying vec3 vN; varying vec3 vV;
      void main(){ float f = pow(1. - abs(dot(vN, vV)), 2.2); float bands = .82 + .18 * sin((vN.y + vN.x * .6) * 40.);
        gl_FragColor = vec4(uCol * bands, (f * .9 + .06) * uA); }`,
    transparent: true, blending: THREE.AdditiveBlending, depthWrite: false,
  }));
  shield.scale.set(2.15, .95, 1.75);
  shield.visible = false;
  G.scene.add(shield);
  return shield;
}

/** Called each frame with the ship mesh: flare the shell when the shield value changes. */
export function shieldFx(ship) {
  const m = shieldMesh();
  if (lastShield !== null) {
    if (G.shield < lastShield - .01) { shieldT = .45; m.material.uniforms.uCol.value.set(0x8fdcff); }
    else if (G.shield > lastShield + 15) { shieldT = .7; m.material.uniforms.uCol.value.set(0x6fbcff); }
    else if (lastHp !== null && G.hp < lastHp - .01) { shieldT = .3; m.material.uniforms.uCol.value.set(0xff6a3d); }
  }
  lastShield = G.shield; lastHp = G.hp;
  m.position.copy(ship.position);
  m.rotation.copy(ship.rotation);
}

function updateShield(dt) {
  if (!shield) return;
  shieldT = Math.max(0, shieldT - dt);
  const a = Math.min(1, shieldT / .3);
  shield.material.uniforms.uA.value = a;
  shield.visible = a > 0;
}

export function resetShieldFx() { shieldT = 0; lastShield = null; lastHp = null; if (shield) shield.visible = false; }
