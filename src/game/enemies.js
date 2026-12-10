// Enemies and the boss: spawning, homing movement, firing and taking hits.
import * as THREE from 'three';
import { G } from '../core/state.js';
import { clock } from '../core/clock.js';
import { LS } from '../core/storage.js';
import { ET } from '../data/enemies.js';
import { playSFX } from '../audio/audio.js';
import { makeEnemy, makeBoss, makeEnemyBullet, release } from '../render/entities.js';
import { explode } from '../render/fx.js';
import { floatScore, killFeed } from '../ui/overlays.js';
import { spawnPU } from './powerups.js';
import { takeDmg } from './player.js';

const _dir = new THREE.Vector3();

export function spawnEnemy(boss) {
  if (boss) {
    G.enemies.push({ mesh: makeBoss(0, 1, -56), hp: 20 + G.wave * 2, col: '#ff0000', spd: 1.25 + G.wave * .05, sT: 0, sR: .65, ph: 0, boss: true });
  } else {
    const ti = Math.min(Math.floor(Math.random() * (1 + Math.floor(G.wave / 3))), ET.length - 1);
    const t = ET[ti];
    const mesh = makeEnemy(t, THREE.MathUtils.randFloatSpread(23), THREE.MathUtils.randFloat(-3, 6.5), -50);
    G.enemies.push({ mesh, hp: t.hp + Math.max(0, G.wave - 1), col: t.col, spd: t.spd * (1 + G.wave * .04), sT: 0, sR: 1.3 + Math.random() * 3, ph: Math.random() * Math.PI * 2, boss: false, ti });
  }
}

export function updateEnemies(dt) {
  const t = clock.time;
  for (let i = G.enemies.length - 1; i >= 0; i--) {
    const e = G.enemies[i]; if (!e || !e.mesh) continue;
    if (G.ship) {
      _dir.subVectors(G.ship.position, e.mesh.position).normalize();
      e.mesh.position.addScaledVector(_dir, e.spd * dt * .58);
    }
    e.mesh.position.x += Math.sin(t * 1.7 + e.ph) * dt * (e.boss ? 2.6 : 2.1);
    e.mesh.position.z += e.spd * dt * (e.boss ? .24 : .42);
    e.mesh.rotation.x += dt * (e.boss ? 1 : 2); e.mesh.rotation.y += dt * (e.boss ? 1.5 : 2.6);
    e.sT += dt;
    if (e.sT > e.sR && G.ship && e.mesh.position.distanceTo(G.ship.position) < 32) {
      e.sT = 0; enemyShoot(e); if (e.boss && G.wave > 5) enemyShoot(e);
    }
    if (e.mesh.position.z > 10) {
      takeDmg(20 + G.wave * 3); explode(e.mesh.position.clone(), e.col);
      release(e.mesh); G.enemies.splice(i, 1);
    }
  }
}

function enemyShoot(e) {
  const mesh = makeEnemyBullet(e.mesh.position, e.col);
  const spd = 9 + G.wave * .45;
  if (G.ship) {
    const dir = new THREE.Vector3().subVectors(G.ship.position, e.mesh.position).normalize();
    dir.x += THREE.MathUtils.randFloatSpread(.14); dir.y += THREE.MathUtils.randFloatSpread(.1); dir.normalize();
    G.bullets.push({ mesh, spd, type: 'enemy', vel: dir.multiplyScalar(spd) });
  } else G.bullets.push({ mesh, spd, type: 'enemy', vel: null });
}

export function hitEnemy(ei, pos) {
  const e = G.enemies[ei]; if (!e) return;
  e.hp--;
  if (e.hp <= 0) {
    explode(pos, e.col, e.boss ? 2 : 1);
    release(e.mesh); G.enemies.splice(ei, 1);
    G.kills++;
    if (e.boss) { G.bossKills++; LS.set('totalBossKills', LS.get('totalBossKills', 0) + 1); G.eLeft = 0; }
    G.combo = Math.min(G.combo + 1, 8); G.comboTimer = 3; G.bestCombo = Math.max(G.bestCombo, G.combo);
    const base = e.boss ? 200 : 10 + G.wave * 5;
    const mult = G.combo * (G.ds ? 2 : 1) * G.sMult;
    const pts = Math.round(base * mult);
    G.score += pts; floatScore(pts, pos);
    killFeed(e.boss ? '⚡ BOSS DESTROYED' : 'ELIMINATED', e.col);
    if (Math.random() < .22 || e.boss) spawnPU(pos.clone());
    playSFX('explode');
  } else { flashEnemy(e); playSFX('hit'); }
}

function flashEnemy(e) {
  const body = e.mesh && e.mesh.children[0];
  const m = body && body.material; if (!m) return;
  const oi = e.boss ? .52 : .44;
  m.emissiveIntensity = 1.6;
  const mesh = e.mesh;
  setTimeout(() => { if (e.mesh === mesh) m.emissiveIntensity = oi; }, 120);
}

/** Remove every enemy (used by Nova bomb and by run teardown). */
export function clearEnemies(withFx) {
  G.enemies.forEach(e => { if (withFx) explode(e.mesh.position.clone(), e.col, e.boss ? 2 : 1); release(e.mesh); });
  G.enemies = [];
}
