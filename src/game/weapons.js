// Player weapon: cooldown, 10-round clip with reload, bullet flight and hits.
// Bullets are plain records ({ id, type, pos, ... }); meshes are presentation.
import * as THREE from 'three';
import { G, newId, simTime } from '../core/state.js';
import { SHIPS } from '../data/ships.js';
import { playSFX } from '../audio/audio.js';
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
  const now = simTime() * 1000;
  const cd = SHIPS[G.sel].fMs * G.fBonus * (G.rf ? .32 : 1);
  if (now - G.lastShot < cd) return;
  if (G.ammo <= 0) { if (!G.reloading) { G.reloading = true; G.reloadT = RELOAD_TIME; buildAmmo(); showToast('CLIP EMPTY — RELOADING'); } return; }
  G.lastShot = now; G.energy = Math.max(0, G.energy - 4.5); G.ammo--; buildAmmo();

  const p = G.ship.pos;
  (DUAL.includes(SHIPS[G.sel].id) ? [-.42, .42] : [0]).forEach(ox => {
    // Bullet travels purely forward — z decreases each tick
    G.bullets.push({ id: newId(), type: 'player', pos: new THREE.Vector3(p.x + ox, p.y, p.z - 1.5), spd: 40, pierce: G.pierce, ph: 0, hit: [] });
  });
  muzzleFlash(p.x, p.y, p.z - 2);
  fireRingPulse();
  playSFX('shoot');
}

/**
 * Turn one tick's fire input into shots. Each press fires immediately;
 * while held, a shot is attempted every FIRE_REPEAT seconds of game time
 * (the ship's cooldown still decides whether it actually fires).
 */
export function handleFire(dt, inp) {
  if (inp.taps > 0) { G.fireAcc = 0; for (let i = 0; i < inp.taps; i++) tryShoot(); }
  if (inp.fire) {
    G.fireAcc += dt;
    while (G.fireAcc >= FIRE_REPEAT) { G.fireAcc -= FIRE_REPEAT; tryShoot(); }
  } else G.fireAcc = 0;
}

export function tickReload(dt) {
  if (G.reloading) { G.reloadT -= dt; if (G.reloadT <= 0) { G.ammo = G.maxAmmo; G.reloading = false; buildAmmo(); showToast('RELOADED ✓'); } }
}

export function updateBullets(dt) {
  for (let i = G.bullets.length - 1; i >= 0; i--) {
    const b = G.bullets[i]; if (!b) { G.bullets.splice(i, 1); continue; }
    const bp = b.pos;
    if (b.type === 'player') {
      bp.z -= b.spd * dt;
      if (bp.z < -75 || Math.abs(bp.x) > 35) { G.bullets.splice(i, 1); continue; }
      for (let j = G.enemies.length - 1; j >= 0; j--) {
        const e = G.enemies[j]; if (!e) continue;
        if (b.hit && b.hit.includes(e.id)) continue; // a piercing bolt hits each enemy once
        if (bp.distanceTo(e.pos) < (e.boss ? 2.3 : 1.4) * (b.heavy ? 1.3 : 1)) {
          if (b.hit) b.hit.push(e.id);
          if (b.dmg > 1) damageEnemy(e, b.dmg); else hitEnemy(j, e.pos.clone());
          if (!b.pierce) { G.bullets.splice(i, 1); break; }
          else { b.ph++; if (b.ph >= 2) { G.bullets.splice(i, 1); break; } }
        }
      }
    } else {
      if (b.vel) bp.addScaledVector(b.vel, dt);
      else bp.z += b.spd * dt;
      if (bp.z > 20 || Math.abs(bp.x) > 32 || Math.abs(bp.y) > 22) { G.bullets.splice(i, 1); continue; }
      if (G.ship && bp.distanceTo(G.ship.pos) < 1.2) { G.bullets.splice(i, 1); takeDmg(10 + G.wave * 2); continue; }
    }
  }
}

export function clearBullets() { G.bullets = []; }
