// Player weapon: cooldown, 10-round clip with reload, bullet flight and hits.
import { G } from '../core/state.js';
import { clock } from '../core/clock.js';
import { SHIPS } from '../data/ships.js';
import { playSFX } from '../audio/audio.js';
import { makePlayerBullet, release } from '../render/entities.js';
import { muzzleFlash } from '../render/fx.js';
import { buildAmmo } from '../ui/hud.js';
import { showToast, fireRingPulse } from '../ui/overlays.js';
import { hitEnemy, damageEnemy } from './enemies.js';
import { takeDmg } from './player.js';

export const RELOAD_TIME = 1.8;
export const FIRE_REPEAT = 0.055; // held fire retries every 55 ms, as the original mouse-hold interval did
const DUAL = ['nova', 'zeus'];

export function tryShoot() {
  if (!G.running || G.paused || G.guideOpen || G.over || !G.ship || G.lvlUp) return;
  if (G.reloading) return;
  const cd = SHIPS[G.sel].fMs * G.fBonus * (G.rf ? .32 : 1);
  if (clock.ms - G.lastShot < cd) return;
  if (G.ammo <= 0) { if (!G.reloading) { G.reloading = true; G.reloadT = RELOAD_TIME; buildAmmo(); showToast('CLIP EMPTY — RELOADING'); } return; }
  G.lastShot = clock.ms; G.energy = Math.max(0, G.energy - 4.5); G.ammo--; buildAmmo();

  const p = G.ship.position;
  (DUAL.includes(SHIPS[G.sel].id) ? [-.42, .42] : [0]).forEach(ox => {
    // Bullet travels purely forward — z decreases each frame
    G.bullets.push({ mesh: makePlayerBullet(p.x + ox, p.y, p.z - 1.5), spd: 40, type: 'player', pierce: G.pierce, ph: 0, hit: [] });
  });
  muzzleFlash(p.x, p.y, p.z - 2);
  fireRingPulse();
  playSFX('shoot');
}

let repeatAcc = 0;

/**
 * Turn a ControlState's fire input into shots. Each press fires immediately;
 * while held, a shot is attempted every FIRE_REPEAT seconds of game time
 * (the ship's cooldown still decides whether it actually fires).
 */
export function handleFire(dt, ctl, taps) {
  if (taps > 0) { repeatAcc = 0; for (let i = 0; i < taps; i++) tryShoot(); }
  if (ctl.fireHeld) {
    repeatAcc += dt;
    while (repeatAcc >= FIRE_REPEAT) { repeatAcc -= FIRE_REPEAT; tryShoot(); }
  } else repeatAcc = 0;
}

export function tickReload(dt) {
  if (G.reloading) { G.reloadT -= dt; if (G.reloadT <= 0) { G.ammo = G.maxAmmo; G.reloading = false; buildAmmo(); showToast('RELOADED ✓'); } }
}

export function updateBullets(dt) {
  for (let i = G.bullets.length - 1; i >= 0; i--) {
    const b = G.bullets[i]; if (!b || !b.mesh) { G.bullets.splice(i, 1); continue; }
    if (b.type === 'player') {
      b.mesh.position.z -= b.spd * dt;
      if (b.mesh.position.z < -75 || Math.abs(b.mesh.position.x) > 35) { removeBullet(i); continue; }
      for (let j = G.enemies.length - 1; j >= 0; j--) {
        const e = G.enemies[j]; if (!e || !e.mesh) continue;
        if (b.hit && b.hit.includes(e)) continue; // a piercing bolt hits each enemy once
        if (b.mesh.position.distanceTo(e.mesh.position) < (e.boss ? 2.3 : 1.4) * (b.heavy ? 1.3 : 1)) {
          if (b.hit) b.hit.push(e);
          if (b.dmg > 1) damageEnemy(e, b.dmg); else hitEnemy(j, e.mesh.position.clone());
          if (!b.pierce) { removeBullet(i); break; }
          else { b.ph++; if (b.ph >= 2) { removeBullet(i); break; } }
        }
      }
    } else {
      if (b.vel) b.mesh.position.addScaledVector(b.vel, dt);
      else b.mesh.position.z += b.spd * dt;
      if (b.mesh.position.z > 20 || Math.abs(b.mesh.position.x) > 32 || Math.abs(b.mesh.position.y) > 22) { removeBullet(i); continue; }
      if (G.ship && b.mesh.position.distanceTo(G.ship.position) < 1.2) { removeBullet(i); takeDmg(10 + G.wave * 2); continue; }
    }
  }
}

function releaseBullet(b) { if (b.heavy) b.mesh.scale.setScalar(1); release(b.mesh); }

function removeBullet(i) { const b = G.bullets[i]; if (b) releaseBullet(b); G.bullets.splice(i, 1); }

export function clearBullets() { G.bullets.forEach(releaseBullet); G.bullets = []; }
