// Harrow missions (Phase 2.3c-4b): the mission layer of a Sortie.
//
// A mission is a Sortie in Harrow Industrial Zone with an operation block, G.sortie.op. That block
// holds everything a mission adds: its phase and clock, the waves or ambushes already sent, the
// refinery's integrity (Shield), the escorted tanker (Convoy) and the unidentified groups and the
// sensor estimate of where they are (Intercept), and the result. It is plain data, so it is
// snapshotted and restored with the rest of the Sortie, and every step is a pure function of the
// state and the tick: the same seed and inputs give the same mission.
//
// Randomness: where and when every group appears is fixed by the mission data; per-ship firing
// rhythm and break-off sides come from the Sortie spawn stream, as for any Sortie spawn; strike
// timing reuses the combat stream like the rest of enemy behaviour. A Sortie without a mission
// never calls into this file (mission.js checks G.sortie.op first), so the arena and the free
// flight are exactly what they were.
import * as THREE from 'three';
import { G, newId } from '../../core/state.js';
import { ET } from '../../data/enemies.js';
import { PLANE_Y, RULES } from '../../data/sortie.js';
import { MISSIONS, missionById, STRIKE, ATTACK } from '../../data/missions.js';
import { toWorld, toModel, PERIMETER } from '../../data/harrow.js';
import { keepClear } from '../../data/areas.js';
import { forward, wrapAngle } from './frame.js';
import { spawnRand } from './state.js';
import { rand } from '../random.js';
import { emit } from './events.js';

const TAU = Math.PI * 2;
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const bearing = (x, z, tx, tz) => Math.atan2(tx - x, -(tz - z));
const W = p => { const w = toWorld(p[0], 0, p[1]); return [w[0], w[2]]; };
export const strikePoint = id => W(STRIKE[id].pos);
/** Compass bearing (degrees, 0 = north/−z) from the refinery's middle to a world point. */
const fromStation = (x, z) => { const c = W([30, 0]); return Math.round(((bearing(c[0], c[1], x, z) * 180 / Math.PI) % 360 + 360) % 360); };

// ── Routes (world x, z polylines) ──

function routeLength(r) { let L = 0; for (let i = 1; i < r.length; i++) L += Math.hypot(r[i][0] - r[i - 1][0], r[i][1] - r[i - 1][1]); return L; }
function routeAt(r, s) {
  s = Math.max(0, s);
  for (let i = 1; i < r.length; i++) {
    const a = r[i - 1], b = r[i], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (s <= L || i === r.length - 1) { const u = L > 0 ? Math.min(1, s / L) : 0; return [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u]; }
    s -= L;
  }
  return r[r.length - 1].slice();
}
/** Heading along a route at s, smoothed over ±10 u so corners turn rather than snap. */
function routeHeading(r, s) {
  const L = routeLength(r), a = routeAt(r, clamp(s - 10, 0, L - 20)), b = routeAt(r, clamp(s + 10, 20, L));
  return bearing(a[0], a[1], b[0], b[1]);
}

// ── Set-up ──

export const MISSION_IDS = MISSIONS.map(m => m.id);

/** The operation block for a new mission (G.sortie.op). */
export function createOperation(id) {
  const M = missionById(id);
  const op = { id: M.id, t: 0, phase: 'deploy', phaseT: M.id === 'intercept' ? 3 : 5, result: null, reason: '', endT: 0,
    stats: { raiders: 0, strikes: 0, damage: 0 } };
  if (M.id === 'shield') Object.assign(op, { wave: 0, waves: M.waves.length, integrity: M.integrity, maxIntegrity: M.integrity, lastStrike: '' });
  if (M.id === 'convoy') {
    const T = M.tanker, route = T.route.map(W), p = route[0];
    op.tanker = { route, length: +routeLength(route).toFixed(6), s: 0, x: p[0], z: p[1], h: routeHeading(route, 0), hull: T.hull, maxHull: T.hull, speed: 0, under: 0, arrived: false };
    op.ambush = 0; op.ambushes = M.ambushes.length;
  }
  if (M.id === 'intercept') {
    op.groups = M.contacts.map(c => ({ id: c.id, route: c.route.map(W), s: 0, spawned: false, ident: false, done: false, est: null, sweepT: 0, waitT: c.after ?? 0 }));
  }
  return op;
}

export const missionOf = op => (op ? missionById(op.id) : null);

// ── Enemies ──

/** Formation offsets (lateral, back) for slot i of n. */
function slot(shape, i, n, gap) {
  if (shape === 'line') return [(i - (n - 1) / 2) * gap, 0];
  if (shape === 'pair') return [(i % 2 ? 1 : -1) * gap / 2, Math.floor(i / 2) * gap];
  if (shape === 'box') return [((i % 2) - .5) * gap, Math.floor(i / 2) * gap];
  const k = Math.ceil(i / 2);                                    // 'v': a leader and pairs behind it
  return [(i % 2 ? -1 : 1) * k * gap, k * gap];
}

function spawnShip(ti, x, z, heading, extra) {
  const S = G.sortie, r = () => spawnRand(S), t = ET[ti], R = RULES.ENEMY[ti];
  const side = r() < .5 ? -1 : 1, sR = RULES.FIRE_INTERVAL[0] + r() * RULES.FIRE_INTERVAL[1], ph = r() * TAU, tT = ATTACK.INTERVAL[ti] + r() * .8;
  const e = {
    id: newId(), ti, boss: false,
    pos: new THREE.Vector3(x, PLANE_Y, z), vel: new THREE.Vector3(), px: x, pz: z, heading, turn: 0,
    hp: t.hp + Math.floor((G.wave - 1) / 3), col: t.col,
    spd: R.speed * (1 + (G.wave - 1) * RULES.ENEMY_SPEED_PER_WAVE),
    sT: 0, sR, ph, age: 0, mode: 0, side, mT: 0, want: 0,
    hunt: 0, tT, ...extra,
  };
  e.hp0 = e.hp;
  G.enemies.push(e);
  S.spawned++;
  emit('spawn', { ti });
  return e;
}

/** Send one wave or ambush: its groups appear at their fixed points, in formation, heading for their objective. */
function sendGroups(groups, tag) {
  for (let gi = 0; gi < groups.length; gi++) {
    const g = groups[gi], [sx, sz] = W(g.from);
    const aimXZ = g.aim === 'tanker' ? [G.sortie.op.tanker.x, G.sortie.op.tanker.z] : g.aim ? strikePoint(g.aim) : [G.ship.pos.x, G.ship.pos.z];
    const h = bearing(sx, sz, aimXZ[0], aimXZ[1]), f = forward(h), rx = -f.z, rz = f.x;
    for (let i = 0; i < g.n; i++) {
      const [lat, back] = slot(g.shape, i, g.n, g.gap);
      const x = sx + rx * lat - f.x * back, z = sz + rz * lat - f.z * back;
      const extra = { role: g.role, grp: tag + '.' + gi };
      if (g.role === 'raid') { extra.aim = g.aim; if (g.aim !== 'tanker') { const p = strikePoint(g.aim); extra.tx = p[0]; extra.tz = p[1]; } }
      spawnShip(g.ti, x, z, h, extra);
    }
  }
}

/** Where a raider is going: its sector's strike point, or the tanker. */
function aimOf(e) {
  if (e.aim === 'tanker') { const T = G.sortie.op.tanker; return [T.x, T.z]; }
  return [e.tx, e.tz];
}

/**
 * Steering for a mission enemy (called from mission.js updateEnemies, after the Sortie attack
 * logic picked `want`). Escorts and raiders that are hunting the player keep `want`; a raider
 * otherwise flies to its objective, circles it and fires strike charges at it.
 */
export function opWant(e, want, distToPlayer, dt) {
  if (e.role === 'escort') return want;
  const ag = ATTACK.AGGRO[e.ti] || 0;
  if (!e.hunt && ag && distToPlayer < ag) e.hunt = 1;
  else if (e.hunt && distToPlayer > ATTACK.RELEASE) e.hunt = 0;
  if (e.hunt) return want;
  const [tx, tz] = aimOf(e), d = Math.hypot(tx - e.pos.x, tz - e.pos.z);
  const R = e.aim === 'tanker' ? ATTACK.ORBIT + 8 : ATTACK.ORBIT;
  let w = bearing(e.pos.x, e.pos.z, tx, tz);
  if (d < ATTACK.RANGE + 10) w += e.side * (Math.PI / 2 - clamp((d - R) * .09, -.9, .9));
  e.tT -= dt;
  if (d < ATTACK.RANGE + 6 && e.tT <= 0) { e.tT = ATTACK.INTERVAL[e.ti] + rand() * .8; strikeShot(e, tx, tz, d); }
  return w;
}

/** True if the enemy may fire at the player (raiders only while hunting). */
export const firesAtPlayer = e => !e.role || e.role === 'escort' || !!e.hunt;

function strikeShot(e, tx, tz, d) {
  const sp = ATTACK.BOLT_SPEED[e.ti], a = bearing(e.pos.x, e.pos.z, tx, tz), f = forward(a);
  G.bullets.push({
    id: newId(), type: 'enemy', at: e.aim === 'tanker' ? 'tanker' : e.aim, dmg: ATTACK.DAMAGE[e.ti], heavy: e.ti === 2 ? 1 : 0, col: e.col,
    pos: new THREE.Vector3(e.pos.x, PLANE_Y, e.pos.z), vel: new THREE.Vector3(f.x * sp, 0, f.z * sp), range: d + 3,
  });
  emit('enemyShot', { x: e.pos.x, z: e.pos.z });
}

/** A formation member (Intercept) is placed on its slot behind the group's route point: true if handled. */
export function formStep(e, dt) {
  if (e.role !== 'form') return false;
  const g = G.sortie.op.groups.find(x => x.id === e.grp), c = routeAt(g.route, g.s), h = routeHeading(g.route, g.s), f = forward(h);
  e.age += dt; e.px = e.pos.x; e.pz = e.pos.z;
  e.pos.x = c[0] + -f.z * e.lat - f.x * e.back; e.pos.z = c[1] + f.x * e.lat - f.z * e.back;
  e.vel.set((e.pos.x - e.px) / dt, 0, (e.pos.z - e.pz) / dt);
  e.turn = clamp(wrapAngle(h - e.heading) / (dt * 2), -1, 1); e.heading = h;
  return true;
}

// ── The tanker as an obstacle and a target ──

function tankerCapsule(T, M) {
  const f = forward(T.h), L = M.tanker.length / 2;
  return { ax: T.x - f.x * L, az: T.z - f.z * L, bx: T.x + f.x * L, bz: T.z + f.z * L, r: M.tanker.radius };
}
const capDist = (k, x, z) => {
  const sx = k.bx - k.ax, sz = k.bz - k.az, L2 = sx * sx + sz * sz, u = L2 > 0 ? clamp(((x - k.ax) * sx + (z - k.az) * sz) / L2, 0, 1) : 0;
  return Math.hypot(x - k.ax - sx * u, z - k.az - sz * u);
};

/** After the ship's flight step: the escorted tanker is solid. */
export function opShipClear(pos, flight, dt) {
  const op = G.sortie.op;
  if (!op.tanker) return;
  keepClear({ keepOut: [tankerCapsule(op.tanker, missionOf(op))] }, pos, flight, dt, 60);
}

/** Player bolts that reach the tanker stop on its hull (no friendly fire). Returns the count. */
export function opStopBolts(bolts) {
  const op = G.sortie.op;
  if (!op.tanker || op.tanker.hull <= 0) return 0;
  const k = tankerCapsule(op.tanker, missionOf(op));
  let n = 0;
  for (const b of bolts) if (!b.spent && capDist(k, b.pos.x, b.pos.z) < k.r) { b.spent = true; n++; emit('boltStopped', { x: b.pos.x, z: b.pos.z }); }
  return n;
}

// ── The mission tick ──

/** Called once per tick from sortieStep in place of the arena's wave logic. */
export function stepOperation(dt) {
  const op = G.sortie.op, M = missionOf(op);
  if (op.result) return;
  op.t += dt;
  strikeBolts(dt, op, M);
  if (op.result) return;
  if (M.id === 'shield') stepShield(dt, op, M);
  else if (M.id === 'convoy') stepConvoy(dt, op, M);
  else stepIntercept(dt, op, M);
}

function finish(op, result, reason) {
  if (op.result) return;
  op.result = result; op.reason = reason; op.endT = +op.t.toFixed(4);
  const M = missionOf(op);
  let bonus = 0;
  if (result === 'success') {
    bonus = M.id === 'shield' ? Math.round(op.integrity) * 25 : M.id === 'convoy' ? Math.round(op.tanker.hull) * 25 : 1500 + Math.max(0, Math.round(300 - op.t)) * 5;
    bonus += Math.round(Math.max(0, G.hp) / G.maxHp * 500);
  }
  op.bonus = bonus; G.score += bonus; G.over = true;
  op.rating = result !== 'success' ? 0 : ratingOf(op, M);
  G.running = false;
  emit('opEnd', { result, reason, bonus, rating: op.rating });
}

/** 1–3 stars: what was protected, and how much the pilot was hit. */
function ratingOf(op, M) {
  const kept = M.id === 'shield' ? op.integrity / op.maxIntegrity : M.id === 'convoy' ? op.tanker.hull / op.tanker.maxHull : 1 - Math.min(1, op.t / 420);
  const hull = G.hp / G.maxHp;
  return kept >= .75 && hull >= .5 ? 3 : kept >= .4 ? 2 : 1;
}

/** The ship was destroyed during a mission. */
export function opShipLost() { finish(G.sortie.op, 'failed', 'Your ship was destroyed'); }

/** Strike charges fly to their objective; a hit on a sector or on the tanker costs integrity. */
function strikeBolts(dt, op, M) {
  const k = op.tanker ? tankerCapsule(op.tanker, M) : null;
  for (let i = G.bullets.length - 1; i >= 0; i--) {
    const b = G.bullets[i];
    if (!b.at) continue;
    b.pos.x += b.vel.x * dt; b.pos.z += b.vel.z * dt;
    b.range -= b.vel.length() * dt;
    let hit = false;
    if (b.at === 'tanker') hit = !!k && op.tanker.hull > 0 && capDist(k, b.pos.x, b.pos.z) < k.r + .4;
    else hit = b.range <= 0;
    if (hit) {
      G.bullets.splice(i, 1);
      op.stats.strikes++; op.stats.damage += b.dmg;
      if (b.at === 'tanker') {
        op.tanker.hull = Math.max(0, +(op.tanker.hull - b.dmg).toFixed(4)); op.tanker.under = 2;
        emit('strike', { x: b.pos.x, z: b.pos.z, target: 'tanker', value: op.tanker.hull / op.tanker.maxHull * 100, heavy: b.heavy });
        if (op.tanker.hull <= 0) { emit('tankerLost', { x: op.tanker.x, z: op.tanker.z }); finish(op, 'failed', `${M.tanker.name} was destroyed`); return; }
      } else {
        op.integrity = Math.max(0, +(op.integrity - b.dmg).toFixed(4)); op.lastStrike = b.at;
        emit('strike', { x: b.pos.x, z: b.pos.z, target: 'refinery', sector: b.at, value: op.integrity / op.maxIntegrity * 100, heavy: b.heavy });
        if (op.integrity <= 0) { finish(op, 'failed', 'Harrow Refinery was crippled'); return; }
      }
    } else if (b.range <= 0) G.bullets.splice(i, 1);
  }
}

// Shield: deploy, then four waves with a break between them; the refinery must survive.
function stepShield(dt, op, M) {
  if (op.phase === 'deploy' || op.phase === 'break') {
    op.phaseT -= dt;
    if (op.phaseT > 0) return;
    const w = M.waves[op.wave];
    G.wave = op.wave + 1;
    sendGroups(w.groups, 'w' + op.wave);
    const g0 = W(w.groups[0].from);
    op.phase = 'active';
    emit('opWave', { i: op.wave, of: M.waves.length, name: w.name, bearing: fromStation(g0[0], g0[1]) });
    return;
  }
  if (op.phase === 'active' && G.enemies.length === 0) {
    op.wave++;
    if (op.wave >= M.waves.length) { finish(op, 'success', 'All four raids beaten off'); return; }
    op.phase = 'break'; op.phaseT = M.waveBreak;
    const bonus = op.wave * 60; G.score += bonus;
    emit('waveClear', { wave: op.wave, bonus });
  }
}

// Convoy: the tanker undocks, then follows its route; ambushes are sprung by its progress.
function stepConvoy(dt, op, M) {
  const T = op.tanker, D = M.tanker;
  if (op.phase === 'deploy') {
    op.phaseT -= dt;
    if (op.phaseT <= 0) { op.phase = 'escort'; emit('opPhase', { text: `${D.name} UNDOCKING · FORM UP` }); }
    return;
  }
  // Speed eases to cruise, or to its damaged limit below half hull; slows while under fire.
  if (T.under > 0) T.under = Math.max(0, T.under - dt);
  const cruise = T.hull < T.maxHull / 2 ? D.slow : D.speed, want = T.under > 0 ? cruise * .8 : cruise;
  T.speed += (want - T.speed) * Math.min(1, dt * .5);
  T.s = Math.min(T.length, T.s + T.speed * dt);
  const p = routeAt(T.route, T.s); T.x = p[0]; T.z = p[1]; T.h = routeHeading(T.route, T.s);
  if (op.ambush < M.ambushes.length && T.s >= M.ambushes[op.ambush].at) {
    const a = M.ambushes[op.ambush];
    G.wave = op.ambush + 1;
    sendGroups(a.groups, 'a' + op.ambush);
    const g0 = W(a.groups[0].from);
    emit('opWave', { i: op.ambush, of: M.ambushes.length, name: a.name, bearing: fromStation(g0[0], g0[1]) });
    op.ambush++;
  }
  if (T.s >= T.length) { T.arrived = true; finish(op, 'success', `${D.name} reached the ${D.destination.toLowerCase()}`); }
}

// Intercept: groups run dark along their routes; the sensor estimate is refreshed each sweep;
// close in to identify a group, which then breaks; any raider inside the perimeter fails the mission.
function stepIntercept(dt, op, M) {
  if (op.phase === 'deploy') { op.phaseT -= dt; if (op.phaseT <= 0) op.phase = 'hunt'; }
  const sp = G.ship.pos;
  for (let gi = 0; gi < op.groups.length; gi++) {
    const g = op.groups[gi], C = M.contacts[gi];
    if (!g.spawned) {
      const prevIdent = gi === 0 || op.groups[gi - 1].ident;
      if (op.phase === 'deploy' || !prevIdent) continue;
      if ((g.waitT -= dt) > 0) continue;
      spawnContact(g, C, gi);
      continue;
    }
    if (g.done) continue;
    const members = G.enemies.filter(e => e.grp === g.id);
    if (!g.ident) {
      g.s = Math.min(routeLength(g.route), g.s + C.speed * dt);
      const c = routeAt(g.route, g.s);
      g.sweepT -= dt;
      if (g.sweepT <= 0) { g.sweepT = M.sweep; sweep(g, c, M); }
      const close = Math.hypot(c[0] - sp.x, c[1] - sp.z) < M.identify || members.some(e => e.hp < e.hp0);
      if (close) identify(g, members, C, M);
    }
    if (g.ident && members.length === 0) { g.done = true; emit('opClear', { id: g.id }); }
  }
  // A raider (or a group still in formation) inside the perimeter reaches the refinery.
  for (const e of G.enemies) {
    if (e.role !== 'raid' && e.role !== 'form') continue;
    const m = toModel(e.pos.x, 0, e.pos.z), P = PERIMETER;
    if (m[0] > P.x[0] && m[0] < P.x[1] && m[2] > P.z[0] && m[2] < P.z[1]) { finish(op, 'failed', 'Hostiles crossed the refinery perimeter'); return; }
  }
  if (op.groups.every(g => g.done)) finish(op, 'success', 'Both groups intercepted');
}

function spawnContact(g, C, gi) {
  g.spawned = true; g.sweepT = 0;
  G.wave = gi + 1;
  const c = routeAt(g.route, 0), h = routeHeading(g.route, 0), f = forward(h);
  C.members.forEach((m, i) => {
    const [lat, back] = slot('box', i, C.members.length, 7);
    spawnShip(m.ti, c[0] - f.z * lat - f.x * back, c[1] + f.x * lat - f.z * back, h, { role: 'form', grp: g.id, then: m.then, lat, back, hid: 1, spd: C.speed });
  });
  emit('contact', { id: g.id, bearing: fromStation(c[0], c[1]) });
}

/** A sensor sweep: the group's position, give or take an error that shrinks as the pilot closes in. */
function sweep(g, c, M) {
  const d = Math.hypot(c[0] - G.ship.pos.x, c[1] - G.ship.pos.z), err = clamp(d * M.error[0], M.error[1], M.error[2]);
  const a = spawnRand(G.sortie) * TAU, r = spawnRand(G.sortie) * err * .7;
  g.est = { x: +(c[0] + Math.sin(a) * r).toFixed(3), z: +(c[1] - Math.cos(a) * r).toFixed(3), r: +err.toFixed(3) };
}

function identify(g, members, C, M) {
  g.ident = true; g.est = null;
  const aim = strikePoint(C.aim);
  for (const e of members) {
    e.role = e.then; e.hid = 0; delete e.lat; delete e.back;
    e.spd = RULES.ENEMY[e.ti].speed * (1 + (G.wave - 1) * RULES.ENEMY_SPEED_PER_WAVE);
    if (e.role === 'raid') { e.aim = C.aim; e.tx = aim[0]; e.tz = aim[1]; }
  }
  emit('identified', { id: g.id, n: members.length });
}
