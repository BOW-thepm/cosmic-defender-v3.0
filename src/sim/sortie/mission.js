// Sortie mission tick (Phase 2.2b prototype).
//
// One fixed 1/60 s step of a Sortie: flight, weapons, abilities, enemy flight and
// fire, swept collisions, damage, waves and scoring. Reads only the SessionState
// (G, G.sortie) and one TickInput, like Classic's step(), so the same seed and the
// same inputs give the same mission. It never touches the DOM, storage or Classic
// records: presentation learns what happened from the event queue (events.js).
//
// Random draws: which enemies appear, where and when come from the Sortie spawn
// stream (G.sortie.rngSpawn); combat choices (break-off turns, shot spread) come
// from the combat stream (G.rng).
import * as THREE from 'three';
import { G, newId, simTime } from '../../core/state.js';
import { SHIPS } from '../../data/ships.js';
import { ET } from '../../data/enemies.js';
import { PLANE_Y, enemyRadius, SHIP_HIT_RADIUS, FLIGHT, RULES, waveSize, waveConcurrent } from '../../data/sortie.js';
import { STEP } from '../time.js';
import { newRunId } from '../rng.js';
import { rand, randSpread } from '../random.js';
import { forward, wrapAngle, muzzles } from './frame.js';
import { flightParams, sortieControls, stepFlight } from './flight.js';
import { fireBolts, advanceBolts } from './bolts.js';
import { sweptTargetHit } from './collide.js';
import { intercept } from './intercept.js';
import { createSortieState, spawnRand } from './state.js';
import { emit } from './events.js';
import { DEFAULT_AREA, areaById, areaOf, insideKeepOut, keepClear } from '../../data/areas.js';
import { missionById } from '../../data/missions.js';
import { toWorld } from '../../data/harrow.js';
import { createOperation, stepOperation, opWant, firesAtPlayer, formStep, opShipClear, opStopBolts, opShipLost } from './operation.js';

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
/** Heading (frame.js convention) that points from (x, z) towards (tx, tz). */
export const bearingTo = (x, z, tx, tz) => Math.atan2(tx - x, -(tz - z));

/**
 * Set up a new Sortie in the SessionState. No storage is read or written. `areaId` names the
 * operational area (data/areas.js); the default arena stores no id, so its state is as it always was.
 */
export function startSortie(seed, sel, areaId = DEFAULT_AREA, missionId = null) {
  const s = SHIPS[sel] || SHIPS[0];
  G.sel = SHIPS.indexOf(s);
  G.hp = G.maxHp = s.hp; G.shield = G.maxShield = s.ms; G.energy = G.maxEnergy = 100;
  G.score = 0; G.wave = 1; G.kills = 0; G.bossKills = 0;
  G.combo = 0; G.bestCombo = 0; G.comboTimer = 0; G.sMult = 1; G.ds = false; G.dsT = 0;
  G.paused = false; G.running = true; G.over = false; G.guideOpen = false; G.lvlUp = false; G.isDaily = false;
  G.ammo = G.maxAmmo = RULES.CLIP; G.reloading = false; G.reloadT = 0;
  G.eLeft = waveSize(1); G.lastSpawn = 0; G.wTrans = false; G.bossSpawning = false; G.bossWarn = false;
  G.rf = false; G.rfT = 0; G.lastShot = -1e9; G.fireAcc = 0;
  G.fBonus = 1; G.spdBonus = 1; G.pierce = false; G.sRegen = 1.8;
  G.special = 0; G.lastBolt = -1e9;
  G.startT = 0; G.runAchs = []; G._flawless = true; G._achSec = -1; G.flawlessWaves = 0;
  G.tick = 0; G.timers = []; G.timerSeq = 0; G.nextId = 1;
  G.seed = seed >>> 0; G.rng = { s: G.seed || 1 }; G.runId = newRunId();
  G.cam = { x: 0, y: 0, z: 0 }; G.lvlChoices = []; G.lvlBonus = 0;
  G.enemies = []; G.bullets = []; G.powerups = [];
  G.ship = { pos: new THREE.Vector3(0, PLANE_Y, 0), rz: 0 };
  G.sortie = Object.assign(createSortieState(G.seed), {
    turnIn: 0, thrust: FLIGHT.CRUISE, px: 0, pz: 0,
    spawnT: RULES.SPAWN.FIRST, waveT: 0, spawned: 0,
    shots: 0, hits: 0, dmgTaken: 0, regenT: 0,
  });
  // Phase 2.3c-4b: a mission flies in its own area, from its deployment point, with an operation block.
  const M = missionId ? missionById(missionId) : null;
  const area = areaById(M ? M.area : areaId);
  if (area.id !== DEFAULT_AREA) {
    G.sortie.area = area.id;
    G.ship.pos.set(area.start.pos[0], PLANE_Y, area.start.pos[1]);
    G.sortie.flight.heading = area.start.heading;
  }
  if (M) {
    const p = toWorld(M.deploy.pos[0], 0, M.deploy.pos[1]), q = toWorld(M.deploy.face[0], 0, M.deploy.face[1]);
    G.ship.pos.set(p[0], PLANE_Y, p[2]);
    G.sortie.flight.heading = bearingTo(p[0], p[2], q[0], q[2]);
    G.sortie.op = createOperation(M.id);
    G.eLeft = 0;
  }
  emit('start', { wave: 1, mission: M ? M.id : null });
}

/** One Sortie tick. The order is fixed: clock, flight, fire, abilities, enemies, bolts, enemy fire, waves, combo, regen, reload. */
export function sortieStep(inp) {
  const dt = STEP, S = G.sortie;
  G.tick++;
  if (!G.ship || !S) return;

  // Flight
  const ctl = sortieControls(inp);
  S.turnIn += (ctl.turn - S.turnIn) * Math.min(1, dt * FLIGHT.TURN_RESPONSE);
  S.thrust = ctl.thrust;
  S.px = G.ship.pos.x; S.pz = G.ship.pos.z;
  stepFlight(G.ship.pos, S.flight, { turn: S.turnIn, thrust: ctl.thrust }, flightParams(SHIPS[G.sel], G.spdBonus), dt, S.area ? areaOf(S) : undefined);
  G.ship.rz = -S.turnIn;
  if (S.op) opShipClear(G.ship.pos, S.flight, dt);

  // Weapons and abilities
  handleFire(dt, inp);
  G.special = Math.min(RULES.EMP.MAX, (G.special || 0) + dt * RULES.EMP.PER_SECOND);
  for (let i = 0; i < inp.spc; i++) trySpecial();
  for (let i = 0; i < inp.sec; i++) tryHeavy();

  // Enemies fly, then every bolt is swept against where everything went this tick.
  updateEnemies(dt);
  playerBolts(dt);
  enemyBolts(dt);
  if (!G.running) return; // destroyed this tick

  if (S.op) { stepOperation(dt); if (!G.running) return; }
  else if (areaOf(S).hostiles) spawnLogic(dt);
  if (G.combo > 0) { G.comboTimer -= dt; if (G.comboTimer <= 0) { G.combo = 0; G.comboTimer = 0; } }
  G.energy = Math.min(G.maxEnergy, G.energy + dt * 10);
  if (S.regenT > 0) S.regenT = Math.max(0, S.regenT - dt);
  else G.shield = Math.min(G.maxShield, G.shield + dt * G.sRegen);
  if (G.reloading) { G.reloadT -= dt; if (G.reloadT <= 0) { G.ammo = G.maxAmmo; G.reloading = false; emit('reloaded'); } }
}

// ── Weapons ──

function handleFire(dt, inp) {
  if (inp.taps > 0) { G.fireAcc = 0; for (let i = 0; i < inp.taps; i++) tryShoot(); }
  if (inp.fire) {
    G.fireAcc += dt;
    while (G.fireAcc >= RULES.FIRE_REPEAT) { G.fireAcc -= RULES.FIRE_REPEAT; tryShoot(); }
  } else G.fireAcc = 0;
}

export function tryShoot() {
  if (!G.running || G.over || !G.ship || G.reloading) return false;
  const now = simTime() * 1000;
  const cd = SHIPS[G.sel].fMs * G.fBonus * (G.rf ? .32 : 1);
  if (now - G.lastShot < cd) return false;
  if (G.ammo <= 0) { G.reloading = true; G.reloadT = RULES.RELOAD; emit('reload'); return false; }
  G.lastShot = now; G.energy = Math.max(0, G.energy - RULES.SHOT_ENERGY); G.ammo--;
  const h = G.sortie.flight.heading, dual = RULES.DUAL.includes(SHIPS[G.sel].id);
  const bolts = fireBolts(G.ship.pos, h, dual, newId);
  for (const b of bolts) G.bullets.push(b);
  G.sortie.shots++;
  emit('shot', { dual });
  return true;
}

function trySpecial() {
  if ((G.special || 0) < RULES.EMP.MAX) { emit('empCharging', { pct: Math.floor(G.special || 0) }); return false; }
  G.special = 0;
  G.bullets = G.bullets.filter(b => b.type !== 'enemy');
  const sp = G.ship.pos;
  for (const e of G.enemies.slice()) {
    if (Math.hypot(e.pos.x - sp.x, e.pos.z - sp.z) <= RULES.EMP.RADIUS) damageEnemy(e, RULES.EMP.DAMAGE);
  }
  emit('emp', { x: sp.x, z: sp.z });
  return true;
}

function tryHeavy() {
  if (simTime() - (G.lastBolt ?? -1e9) < RULES.HEAVY.COOLDOWN) return false;
  if (G.energy < RULES.HEAVY.ENERGY) { emit('lowEnergy'); return false; }
  G.energy -= RULES.HEAVY.ENERGY; G.lastBolt = simTime();
  const [b] = fireBolts(G.ship.pos, G.sortie.flight.heading, false, newId);
  b.vel.multiplyScalar(RULES.HEAVY.SPEED / b.vel.length());
  b.dmg = RULES.HEAVY.DAMAGE; b.heavy = true;
  G.bullets.push(b);
  emit('shot', { heavy: true });
  return true;
}

// ── Enemies ──

/** Spawn one enemy on a ring around the player, from any direction (spawn stream only). */
export function spawnEnemy() {
  const S = G.sortie, sp = G.ship.pos, r = () => spawnRand(S);
  const ti = Math.min(Math.floor(r() * (1 + Math.floor(G.wave / 2))), ET.length - 1);
  const t = ET[ti], R = RULES.ENEMY[ti];
  // The very first contact of a Sortie comes from ahead, so a new pilot sees it; after that, anywhere.
  const first = S.spawned === 0;
  const a = first ? S.flight.heading + (r() - .5) * .8 : r() * Math.PI * 2;
  const d = RULES.SPAWN.MIN + r() * (RULES.SPAWN.MAX - RULES.SPAWN.MIN);
  let x = sp.x + Math.sin(a) * d, z = sp.z - Math.cos(a) * d;
  // Keep spawns inside the play space: mirror through the player, then pull in if still too far out.
  if (S.area) {
    // In a named area the same rule, about the area's centre.
    const A = areaOf(S), [cx, cz] = A.centre;
    if (Math.hypot(x - cx, z - cz) > A.spawnLimit) { x = sp.x - Math.sin(a) * d; z = sp.z + Math.cos(a) * d; }
    const o = Math.hypot(x - cx, z - cz);
    if (o > A.spawnLimit) { x = cx + (x - cx) * A.spawnLimit / o; z = cz + (z - cz) * A.spawnLimit / o; }
  } else {
    if (Math.hypot(x, z) > RULES.SPAWN.LIMIT) { x = sp.x - Math.sin(a) * d; z = sp.z + Math.cos(a) * d; }
    const out = Math.hypot(x, z);
    if (out > RULES.SPAWN.LIMIT) { x *= RULES.SPAWN.LIMIT / out; z *= RULES.SPAWN.LIMIT / out; }
  }
  const side = r() < .5 ? -1 : 1, sR = RULES.FIRE_INTERVAL[0] + r() * RULES.FIRE_INTERVAL[1], ph = r() * Math.PI * 2;
  const heading = bearingTo(x, z, sp.x, sp.z);
  G.enemies.push({
    id: newId(), ti, boss: false,
    pos: new THREE.Vector3(x, PLANE_Y, z), vel: new THREE.Vector3(), px: x, pz: z, heading, turn: 0,
    hp: t.hp + Math.floor((G.wave - 1) / 3), col: t.col,
    spd: R.speed * (1 + (G.wave - 1) * RULES.ENEMY_SPEED_PER_WAVE),
    sT: 0, sR, ph, age: 0, mode: 0, side, mT: 0, want: 0,
  });
  S.spawned++;
  emit('spawn', { ti });
}

function updateEnemies(dt) {
  const sp = G.ship.pos, fl = G.sortie.flight;
  for (let i = G.enemies.length - 1; i >= 0; i--) {
    const e = G.enemies[i];
    if (e.role && formStep(e, dt)) continue;       // a mission group still in formation (Intercept)
    const R = RULES.ENEMY[e.ti] || RULES.ENEMY[0];
    e.age += dt;
    const dist = Math.hypot(sp.x - e.pos.x, sp.z - e.pos.z);
    const toShip = bearingTo(e.pos.x, e.pos.z, sp.x, sp.z);
    let want;
    if (e.mode === 0) {
      // Attack run: close on the player from a slight flank angle that tightens as the range drops.
      want = toShip + e.side * Math.min(.5, dist / 80);
      if (dist < RULES.BREAK_DIST) { e.mode = 1; e.mT = 1.4 + rand() * 1.4; e.want = wrapAngle(e.heading + e.side * (1.1 + rand() * .9)); }
    } else {
      // Break away, then come round for another pass.
      want = e.want; e.mT -= dt;
      if (e.mT <= 0) { e.mode = 0; e.side = rand() < .5 ? -1 : 1; }
    }
    if (e.role) want = opWant(e, want, dist, dt);
    if (G.sortie.area) { const A = areaOf(G.sortie), [cx, cz] = A.centre; if (Math.hypot(e.pos.x - cx, e.pos.z - cz) > A.leash) want = bearingTo(e.pos.x, e.pos.z, cx, cz); }
    else if (Math.hypot(e.pos.x, e.pos.z) > RULES.LEASH) want = bearingTo(e.pos.x, e.pos.z, 0, 0);
    const maxT = R.turn * dt, d = clamp(wrapAngle(want - e.heading), -maxT, maxT);
    e.turn = d / maxT;
    e.heading = wrapAngle(e.heading + d);
    const spd = e.spd * (e.mode ? 1.15 : 1), f = forward(e.heading);
    e.px = e.pos.x; e.pz = e.pos.z;
    e.vel.set(f.x * spd, 0, f.z * spd);
    e.pos.x += e.vel.x * dt; e.pos.z += e.vel.z * dt;
    if (e.role) keepClear(areaOf(G.sortie), e.pos, null, dt);   // mission ships fly round the station's structures

    e.sT += dt;
    if (e.mode === 0 && e.sT > e.sR && dist < RULES.ENGAGE && (!e.role || firesAtPlayer(e)) && Math.abs(wrapAngle(toShip - e.heading)) < RULES.FIRE_CONE) {
      e.sT = 0; enemyShoot(e, fl);
    }
    // Ramming: the enemy is destroyed and the player takes contact damage (no kill credit).
    if (Math.hypot(sp.x - e.pos.x, sp.z - e.pos.z) < SHIP_HIT_RADIUS + enemyRadius(e.ti) * .8) {
      G.enemies.splice(i, 1);
      emit('ram', { x: e.pos.x, z: e.pos.z, col: e.col });
      damagePlayer(RULES.CONTACT_DAMAGE(G.wave), e.pos.x, e.pos.z);
      if (!G.running) return;
    }
  }
}

function enemyShoot(e, fl) {
  const B = RULES.ENEMY_BOLT, sp = G.ship.pos;
  const lead = intercept(e.pos, B.SPEED, sp, { x: fl.vx, z: fl.vz });
  const tx = lead ? lead.x : sp.x, tz = lead ? lead.z : sp.z;
  const a = bearingTo(e.pos.x, e.pos.z, tx, tz) + randSpread(RULES.ENEMY_BOLT.SPREAD), f = forward(a);
  G.bullets.push({
    id: newId(), type: 'enemy', col: e.col,
    pos: new THREE.Vector3(e.pos.x, PLANE_Y, e.pos.z), vel: new THREE.Vector3(f.x * B.SPEED, 0, f.z * B.SPEED), range: B.RANGE,
  });
  emit('enemyShot', { x: e.pos.x, z: e.pos.z });
}

// ── Bolts ──

function playerBolts(dt) {
  const mine = G.bullets.filter(b => b.type === 'player');
  if (!mine.length) return;
  const byId = new Map(mine.map(b => [b.id, b]));
  const hits = advanceBolts(mine, G.enemies, dt);
  const stopped = (G.sortie.area ? stopAtStructures(mine) : 0) + (G.sortie.op ? opStopBolts(mine) : 0);
  for (const h of hits) {
    const e = G.enemies.find(x => x.id === h.targetId), b = byId.get(h.boltId);
    if (e) { G.sortie.hits++; damageEnemy(e, b.dmg || 1); }
  }
  if (mine.length !== byId.size || stopped) G.bullets = G.bullets.filter(b => !b.spent);
}

/** In a named area, bolts that reach a structure standing through the plane end there. */
function stopAtStructures(bolts) {
  const A = areaOf(G.sortie);
  let n = 0;
  for (const b of bolts) if (!b.spent && insideKeepOut(A, b.pos.x, b.pos.z)) { b.spent = true; n++; emit('boltStopped', { x: b.pos.x, z: b.pos.z }); }
  return n;
}

function enemyBolts(dt) {
  const sp = G.ship.pos, S = G.sortie, R = SHIP_HIT_RADIUS + RULES.ENEMY_BOLT.RADIUS;
  const ship = { px: S.px, pz: S.pz, x: sp.x, z: sp.z };
  const seg = { px: 0, pz: 0, x: 0, z: 0 };
  for (let i = G.bullets.length - 1; i >= 0; i--) {
    const b = G.bullets[i]; if (b.type !== 'enemy' || b.at) continue;   // strike charges (missions) fly at their objective
    seg.px = b.pos.x; seg.pz = b.pos.z;
    b.pos.x += b.vel.x * dt; b.pos.z += b.vel.z * dt;
    b.range -= RULES.ENEMY_BOLT.SPEED * dt;
    seg.x = b.pos.x; seg.z = b.pos.z;
    if (sweptTargetHit(seg, ship, R) >= 0) {
      G.bullets.splice(i, 1);
      damagePlayer(RULES.BOLT_DAMAGE(G.wave), seg.px - b.vel.x, seg.pz - b.vel.z);
      if (!G.running) return;
      continue;
    }
    if (b.range <= 0) G.bullets.splice(i, 1);
  }
}

// ── Damage and scoring ──

function damageEnemy(e, amount) {
  e.hp -= amount;
  if (e.hp > 0) { emit('hit', { id: e.id, x: e.pos.x, z: e.pos.z }); return; }
  const i = G.enemies.indexOf(e); if (i < 0) return;
  G.enemies.splice(i, 1);
  G.kills++;
  G.special = Math.min(RULES.EMP.MAX, (G.special || 0) + RULES.EMP.PER_KILL);
  G.combo = Math.min(G.combo + 1, 8); G.comboTimer = 3; G.bestCombo = Math.max(G.bestCombo, G.combo);
  const pts = Math.round((10 + G.wave * 5) * G.combo * G.sMult);
  G.score += pts;
  emit('kill', { id: e.id, ti: e.ti, x: e.pos.x, z: e.pos.z, col: e.col, pts, combo: G.combo });
}

/** Damage from a source at (fx, fz) on the plane: shield first (absorbing 28 %), then hull. */
function damagePlayer(amount, fx, fz) {
  G._flawless = false; G.sortie.dmgTaken += amount;
  // The shield takes 72 % of a hit; whatever it cannot absorb reaches the hull, and the
  // shield stops recharging for a moment after every hit (unlike Classic, see the 2.2b report §4).
  const shielded = G.shield > 0;
  const toShield = amount * RULES.SHIELD_ABSORB, absorbed = Math.min(G.shield, toShield);
  G.shield -= absorbed;
  const through = amount * (1 - absorbed / toShield);
  if (through > 1e-9) G.hp = Math.max(0, G.hp - through);
  G.sortie.regenT = RULES.SHIELD_REGEN_DELAY;
  emit('damage', { x: fx, z: fz, shielded });
  if (G.hp <= 0) {
    G.over = true; G.running = false;
    emit('destroyed', { x: G.ship.pos.x, z: G.ship.pos.z });
    if (G.sortie.op) opShipLost();
  }
}

// ── Waves ──

function spawnLogic(dt) {
  const S = G.sortie;
  if (S.waveT > 0) {
    S.waveT -= dt;
    if (S.waveT <= 0) { S.waveT = 0; G.wave++; G.eLeft = waveSize(G.wave); S.spawnT = .6; G.wTrans = false; emit('wave', { wave: G.wave }); }
    return;
  }
  if (G.eLeft > 0) {
    S.spawnT -= dt;
    if (S.spawnT <= 0 && G.enemies.length < waveConcurrent(G.wave)) { spawnEnemy(); G.eLeft--; S.spawnT = RULES.SPAWN.INTERVAL; }
  } else if (G.enemies.length === 0) {
    const bonus = G.wave * 60; G.score += bonus;
    G.wTrans = true; S.waveT = RULES.WAVE_BREAK;
    emit('waveClear', { wave: G.wave, bonus });
  }
}

/** Muzzle positions now (presentation: muzzle flashes). */
export const currentMuzzles = () => muzzles(G.ship.pos, G.sortie.flight.heading, RULES.DUAL.includes(SHIPS[G.sel].id));
