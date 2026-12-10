// Power-ups: drop, float, collect and apply.
import { G } from '../core/state.js';
import { clock } from '../core/clock.js';
import { PUS } from '../data/powerups.js';
import { playSFX } from '../audio/audio.js';
import { makePowerup, release } from '../render/entities.js';
import { showToast } from '../ui/overlays.js';
import { puTimers } from '../ui/hud.js';
import { clearEnemies, damageEnemy } from './enemies.js';

export const NOVA_BOSS_DAMAGE = 8; // a Nova bomb wounds the boss instead of deleting it

export function spawnPU(pos) {
  const pt = PUS[Math.floor(Math.random() * PUS.length)];
  G.powerups.push({ mesh: makePowerup(pt, pos), type: pt.type, col: pt.col, label: pt.label, life: 8 });
}

export function updatePowerups(dt) {
  const t = clock.time;
  for (let i = G.powerups.length - 1; i >= 0; i--) {
    const p = G.powerups[i]; p.life -= dt;
    p.mesh.rotation.y += dt * 3.5; p.mesh.rotation.x += dt * 1.9;
    p.mesh.position.y += Math.sin(t * 2.5 + i) * .008;
    if (G.ship && p.mesh.position.distanceTo(G.ship.position) < 1.75) { collectPU(p); release(p.mesh); G.powerups.splice(i, 1); continue; }
    if (p.life <= 0) { release(p.mesh); G.powerups.splice(i, 1); }
  }
}

export function collectPU(p) {
  playSFX('powerup'); showToast(p.label, 2000);
  if (p.type === 'SHIELD') G.shield = Math.min(G.maxShield, G.shield + 50);
  else if (p.type === 'RAPID') { G.rf = true; G.rfT = G.rfMax; }
  else if (p.type === 'NOVA') {
    const n = clearEnemies(true, e => e.boss);
    G.kills += n; G.score += 50 * n;
    G.enemies.filter(e => e.boss).forEach(b => damageEnemy(b, NOVA_BOSS_DAMAGE));
    if (G.wave % 5 !== 0) G.eLeft = 0;
  }
  else if (p.type === 'REPAIR') G.hp = Math.min(G.maxHp, G.hp + 30);
  else if (p.type === 'SCORE') { G.ds = true; G.dsT = 10; }
  puTimers();
}

export function clearPowerups() { G.powerups.forEach(p => release(p.mesh)); G.powerups = []; }
