// Operation Shield triggers. Waves come from `opWave` (index i, 0-3); the break from `waveClear`;
// refinery damage from grouped `strike` events; thresholds and the deployment from the state.
import { SECTOR_IDS } from '../../data/comms/harrow.js';
import { running, aliveIn, damageGrouper } from './common.js';

export const SUCCESS_HIGH = 60, REFINERY_CRITICAL = 25;
const WAVE_LINE = ['shield.contact', 'shield.wave.2', 'shield.wave.3', 'shield.wave.4'];
const pct = op => (op.maxIntegrity ? op.integrity / op.maxIntegrity * 100 : 0);
/** Waves sent so far (0-4) from the operation state. */
const wavesSent = op => (op.phase === 'deploy' ? 0 : op.phase === 'active' ? op.wave + 1 : op.wave);

export function createShield({ ctrl, offer }) {
  let deployDone = false, critArmed = true;
  const dmg = damageGrouper();
  const waveStart = {};      // wave index → refinery integrity when it was sent (for "not a scratch")

  function onEvent(ev, G, op) {
    switch (ev.type) {
      case 'strike':
        if (ev.target === 'refinery' && ev.sector) dmg.hit(op.t, ev.sector);
        break;
      case 'opWave': {
        const i = ev.i, id = WAVE_LINE[i];
        waveStart[i] = op.integrity;
        if (id) offer(id, { facts: { wave: i + 1, of: ev.of, alive: aliveIn(G, `w${i}.`) } }, () => running(G, op) && aliveIn(G, `w${i}.`) > 0);
        break;
      }
      case 'waveClear': {
        const i = ev.wave - 1;   // the wave just beaten off
        const unhurt = waveStart[i] !== undefined && op.integrity === waveStart[i];
        const inBreak = () => running(G, op) && op.phase === 'break' && G.enemies.length === 0;
        if (unhurt && ctrl.ready('shield.clean')) offer('shield.clean', { facts: { wave: i + 1, integrity: +(pct(op)).toFixed(1), unchanged: true } }, () => inBreak() && op.integrity === waveStart[i]);
        else offer('shield.break', { facts: { wave: i + 1, of: op.waves } }, inBreak);
        break;
      }
      case 'opEnd':
        if (ev.result === 'success') { const hi = pct(op) >= SUCCESS_HIGH; offer(hi ? 'shield.success.high' : 'shield.success.low', { facts: { integrity: +(pct(op)).toFixed(1) } }); }
        else if (op.integrity <= 0) offer('shield.fail', { facts: { integrity: 0 } });
        break;
      default: break;
    }
  }

  function frame(G, op) {
    if (!deployDone) {
      deployDone = true;
      if (op.phase === 'deploy') offer('shield.deploy', {}, () => running(G, op));
    }
    if (!running(G, op)) return;
    const now = pct(op);
    // Refinery damage, grouped: one report per real loss, naming the sector hit most in the window.
    const sector = dmg.due(op.t, now);
    if (sector && SECTOR_IDS.includes(sector) && ctrl.ready('shield.sector.' + sector)) {
      if (offer('shield.sector.' + sector, { facts: { sector, integrity: +(now).toFixed(1) } }, () => running(G, op) && op.integrity > 0)) dmg.reported(now);
    }
    // The refinery close to being lost: once, while raiders are still at it.
    if (critArmed && now <= REFINERY_CRITICAL) {
      critArmed = false;
      offer('shield.critical', { facts: { integrity: +(now).toFixed(1) } }, () => running(G, op) && op.integrity > 0 && G.enemies.some(e => e.role === 'raid'));
    }
  }

  function restored(G, op) {
    const sent = wavesSent(op);
    if (op.phase !== 'deploy') { deployDone = true; ctrl.markSaid('shield.deploy'); }
    for (let i = 0; i < sent; i++) ctrl.markSaid(WAVE_LINE[i]);
    if (sent >= 1) ctrl.markSaid('shield.clean');   // cannot know whether it was said: never risk saying it twice
    const now = pct(op) || 100;
    dmg.reset(now);
    if (now <= REFINERY_CRITICAL) { critArmed = false; ctrl.markSaid('shield.critical'); }
  }

  return { onEvent, frame, restored };
}
