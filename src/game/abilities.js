// Special ability and secondary weapon (Phase 1, added for the mobile control
// layout and available on every input device).
//
// EMP BURST (special): a charge meter fills from kills (+10, boss +40) and
//   slowly over time. At 100 % it can be released: it clears every enemy
//   bolt and deals EMP_DAMAGE hits to each enemy within EMP_RADIUS.
// HEAVY BOLT (secondary): costs BOLT_ENERGY from the Energy bar, which
//   previously had no use. A slower, larger bolt that deals BOLT_DAMAGE and
//   passes through enemies. It does not use the primary clip.
import { G } from '../core/state.js';
import { clock } from '../core/clock.js';
import { playSFX } from '../audio/audio.js';
import { makePlayerBullet, release } from '../render/entities.js';
import { explode, muzzleFlash } from '../render/fx.js';
import { showToast } from '../ui/overlays.js';
import { damageEnemy } from './enemies.js';

export const SPECIAL_MAX = 100;
export const SPECIAL_PER_KILL = 10, SPECIAL_PER_BOSS = 40, SPECIAL_PER_SECOND = 0.5;
export const EMP_RADIUS = 22, EMP_DAMAGE = 3;
export const BOLT_ENERGY = 30, BOLT_COOLDOWN = 0.6, BOLT_DAMAGE = 3, BOLT_SPEED = 32;

const canAct = () => G.running && !G.paused && !G.guideOpen && !G.over && !G.lvlUp && !!G.ship;

export function chargeSpecial(amount) { G.special = Math.min(SPECIAL_MAX, (G.special || 0) + amount); }

export function specialReady() { return (G.special || 0) >= SPECIAL_MAX; }

export function trySpecial() {
  if (!canAct()) return false;
  if (!specialReady()) { showToast('EMP CHARGING — ' + Math.floor(G.special || 0) + '%', 1100); return false; }
  G.special = 0;
  // Clear enemy fire.
  for (let i = G.bullets.length - 1; i >= 0; i--) {
    const b = G.bullets[i]; if (b.type !== 'enemy') continue;
    release(b.mesh); G.bullets.splice(i, 1);
  }
  // Damage everything in range (copy: kills remove entries).
  const sp = G.ship.position;
  for (const e of G.enemies.slice()) if (e.mesh.position.distanceTo(sp) <= EMP_RADIUS) damageEnemy(e, EMP_DAMAGE);
  explode(sp.clone(), '#00f5ff', 2);
  playSFX('powerup'); showToast('⚡ EMP BURST', 1200);
  return true;
}

export function trySecondary() {
  if (!canAct()) return false;
  if (clock.time - (G.lastBolt ?? -Infinity) < BOLT_COOLDOWN) return false;
  if (G.energy < BOLT_ENERGY) { showToast('LOW ENERGY', 900); return false; }
  G.energy -= BOLT_ENERGY; G.lastBolt = clock.time;
  const p = G.ship.position;
  const mesh = makePlayerBullet(p.x, p.y, p.z - 1.6);
  mesh.scale.setScalar(2.2);
  G.bullets.push({ mesh, spd: BOLT_SPEED, type: 'player', pierce: true, ph: -99, hit: [], dmg: BOLT_DAMAGE, heavy: true });
  muzzleFlash(p.x, p.y, p.z - 2);
  playSFX('shoot');
  return true;
}

/** Apply this frame's special/secondary presses and passive charge. */
export function handleAbilities(dt, special, secondary) {
  chargeSpecial(dt * SPECIAL_PER_SECOND);
  for (let i = 0; i < special; i++) trySpecial();
  for (let i = 0; i < secondary; i++) trySecondary();
}
