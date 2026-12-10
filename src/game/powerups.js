// Power-ups: drop, float, collect and apply.
import { G, newId, simTime } from '../core/state.js';
import { PUS } from '../data/powerups.js';
import { playSFX } from '../audio/audio.js';
import { randInt } from '../sim/random.js';
import { showToast } from '../ui/overlays.js';
import { puTimers } from '../ui/hud.js';
import { clearEnemies, damageEnemy } from './enemies.js';

export const NOVA_BOSS_DAMAGE = 8; // a Nova bomb wounds the boss instead of deleting it

export function spawnPU(pos) {
  const pi = randInt(PUS.length), pt = PUS[pi];
  G.powerups.push({ id: newId(), pi, pos: pos.clone(), type: pt.type, col: pt.col, label: pt.label, life: 8 });
}

export function updatePowerups(dt) {
  const t = simTime();
  for (let i = G.powerups.length - 1; i >= 0; i--) {
    const p = G.powerups[i]; p.life -= dt;
    p.pos.y += Math.sin(t * 2.5 + i) * .008;
    if (G.ship && p.pos.distanceTo(G.ship.pos) < 1.75) { collectPU(p); G.powerups.splice(i, 1); continue; }
    if (p.life <= 0) G.powerups.splice(i, 1);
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

export function clearPowerups() { G.powerups = []; }
