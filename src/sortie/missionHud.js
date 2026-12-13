// What the pilot is told about a mission (Phase 2.3c-4b), read only.
//
// One place turns the operation block (G.sortie.op) into the words and marks the cockpit shows:
// the current objective line, the one gauge that matters (refinery integrity, tanker hull, or the
// raiders' distance to the perimeter), the objective marker in the canopy, and the objective
// checklist for the debrief. The cockpit, the onboard displays and the briefing all read it, so
// they always agree. Nothing here writes to the simulation.
import { G } from '../core/state.js';
import { missionById, STRIKE } from '../data/missions.js';
import { toWorld, toModel, PERIMETER } from '../data/harrow.js';

const W = p => { const w = toWorld(p[0], 0, p[1]); return [w[0], w[2]]; };
const pct = (v, m) => Math.max(0, Math.round(v / m * 100));
const deg = (x, z) => { const p = G.ship.pos, b = Math.atan2(x - p.x, -(z - p.z)) * 180 / Math.PI; return String(Math.round((b % 360 + 360) % 360)).padStart(3, '0'); };

/** The mission being flown, or null. */
export const currentOp = () => (G.sortie && G.sortie.op) || null;

/** Distance from (x, z) to the refinery's controlled-space perimeter (0 inside). */
function toPerimeter(x, z) {
  const m = toModel(x, 0, z), P = PERIMETER;
  const dx = Math.max(P.x[0] - m[0], 0, m[0] - P.x[1]), dz = Math.max(P.z[0] - m[2], 0, m[2] - P.z[1]);
  return Math.hypot(dx, dz);
}

/**
 * The live picture: { title, line, gauge: { label, value 0–1, text, warn }, marker: { x, z, label, kind } | null, hostile }.
 */
export function opStatus(op = currentOp()) {
  if (!op) return null;
  const M = missionById(op.id), hostile = G.enemies.filter(e => !e.hid).length;
  const out = { title: M.code, line: '', gauge: null, marker: null, hostile };
  if (op.id === 'shield') {
    const v = op.integrity / op.maxIntegrity;
    out.gauge = { label: 'REFINERY', value: v, text: pct(op.integrity, op.maxIntegrity) + '%', warn: v < .35 };
    if (op.result) out.line = op.result === 'success' ? 'ALL RAIDS BEATEN OFF' : 'REFINERY CRIPPLED';
    else if (op.phase === 'deploy') out.line = `HOLD AT ${M.deploy.name} · FIRST RAID IN ${Math.ceil(op.phaseT)}s`;
    else if (op.phase === 'break') out.line = `WAVE ${op.wave}/${op.waves} BEATEN OFF · NEXT RAID IN ${Math.ceil(op.phaseT)}s`;
    else out.line = `WAVE ${op.wave + 1}/${op.waves} · ${M.waves[op.wave].name} · ${hostile} HOSTILE`;
    // Mark the sector under the heaviest threat: the raider nearest its strike point.
    let best = null, bd = Infinity;
    for (const e of G.enemies) if (e.role === 'raid' && e.tx !== undefined) { const d = Math.hypot(e.tx - e.pos.x, e.tz - e.pos.z); if (d < bd) { bd = d; best = e; } }
    if (best) out.marker = { x: best.tx, z: best.tz, label: `SECTOR ${best.aim} · ${STRIKE[best.aim].name}`, short: `SECTOR ${best.aim}`, kind: bd < 40 ? 'alert' : 'objective' };
  } else if (op.id === 'convoy') {
    const T = op.tanker, v = T.hull / T.maxHull;
    out.gauge = { label: 'TANKER HULL', value: v, text: pct(T.hull, T.maxHull) + '%', warn: v < .35 };
    const route = pct(T.s, T.length);
    out.line = op.result ? (T.arrived ? `${M.tanker.name} AT ${M.tanker.destination}` : op.reason.toUpperCase()) : op.phase === 'deploy' ? `FORM UP ON ${M.tanker.name} · UNDOCKING IN ${Math.ceil(op.phaseT)}s`
      : `ESCORT ${M.tanker.name} · ROUTE ${route}% · ${hostile ? hostile + ' HOSTILE' : 'CLEAR'}`;
    out.marker = { x: T.x, z: T.z, label: M.tanker.name, short: M.tanker.name.replace(/^HTV /, ''), kind: T.under > 0 ? 'alert' : 'friend' };
  } else {
    const g = op.groups.find(x => x.spawned && !x.done) || null;
    const raiders = G.enemies.filter(e => e.role === 'raid' || e.role === 'form');
    let near = Infinity; for (const e of raiders) near = Math.min(near, toPerimeter(e.pos.x, e.pos.z));
    out.gauge = raiders.length ? { label: 'PERIMETER', value: Math.min(1, near / 300), text: Math.round(near) + 'u', warn: near < 80 } : null;
    if (op.result) out.line = op.reason.toUpperCase();
    else if (op.phase === 'deploy') out.line = 'SENSORS SWEEPING THE OUTER CORRIDOR';
    else if (!g) out.line = op.groups.some(x => !x.spawned) ? 'SECOND CONTACT EXPECTED · STAND BY' : 'SECTOR CLEAR';
    else if (!g.ident && g.est) {
      const d = Math.hypot(g.est.x - G.ship.pos.x, g.est.z - G.ship.pos.z);
      out.line = `CONTACT ${g.id} · BEARING ${deg(g.est.x, g.est.z)} · ~${Math.round(d)}u`;
      out.marker = { x: g.est.x, z: g.est.z, label: `${g.id} ±${Math.round(g.est.r)}u`, short: g.id, kind: 'contact', r: g.est.r };
    } else {
      const left = G.enemies.filter(e => e.grp === g.id).length;
      out.line = `DESTROY ${g.id} · ${left} LEFT · BOMBERS FIRST`;
    }
  }
  return out;
}

/** The objective checklist: [{ text, state: 'done' | 'active' | 'failed' | 'open', note }]. */
export function objectives(op = currentOp()) {
  if (!op) return [];
  const M = missionById(op.id), ok = op.result === 'success', failed = op.result === 'failed';
  const st = (done, bad, active) => (done ? 'done' : bad ? 'failed' : active ? 'active' : 'open');
  if (op.id === 'shield') {
    const cleared = op.phase === 'break' || op.result ? op.wave : op.wave;
    return [
      { text: M.objectives[0], state: st(op.phase !== 'deploy', false, op.phase === 'deploy') },
      { text: M.objectives[1], state: st(ok, failed, op.phase !== 'deploy'), note: `${op.stats.strikes} strikes landed` },
      { text: M.objectives[2], state: st(ok, failed, op.phase !== 'deploy'), note: `${Math.min(cleared, op.waves)}/${op.waves} waves` },
      { text: M.objectives[3], state: st(ok, op.integrity <= 0, !op.result), note: `integrity ${pct(op.integrity, op.maxIntegrity)}%` },
    ];
  }
  if (op.id === 'convoy') {
    const T = op.tanker;
    return [
      { text: M.objectives[0], state: st(op.phase !== 'deploy', false, op.phase === 'deploy') },
      { text: M.objectives[1], state: st(ok, failed, op.phase !== 'deploy'), note: `${op.ambush}/${op.ambushes} ambushes sprung` },
      { text: M.objectives[2], state: st(ok, T.hull <= 0, !op.result), note: `hull ${pct(T.hull, T.maxHull)}%` },
      { text: M.objectives[3], state: st(T.arrived, failed, !op.result), note: `route ${pct(T.s, T.length)}%` },
    ];
  }
  const [g1, g2] = op.groups;
  return [
    { text: M.objectives[0], state: st(g1.ident, failed && !g1.ident, !g1.ident) },
    { text: M.objectives[1], state: st(g1.ident, failed && !g1.ident, !g1.ident) },
    { text: M.objectives[2], state: st(g1.done, failed && !g1.done, g1.ident && !g1.done) },
    { text: M.objectives[3], state: st(g2.done, failed && !g2.done, g1.done && !g2.done) },
  ];
}

/** Deployment and threat summary for the briefing. */
export function deployInfo(id) {
  const M = missionById(id), p = W(M.deploy.pos);
  return { name: M.deploy.name, x: p[0], z: p[1] };
}
