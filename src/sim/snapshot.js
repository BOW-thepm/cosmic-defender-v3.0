// snapshot() / restore() of a mission in progress (Phase 2.0).
//
// A snapshot is the complete SessionState as plain JSON-safe data: every field
// listed in docs/PHASE2_ARCHITECTURE.md §6. It never contains meshes,
// particles, DOM state, audio, pairing credentials or anything from storage.
// restore() rebuilds the mission from it on any page (or device): stale
// entities, timers and meshes from a previous mission are dropped first.
import * as THREE from 'three';
import { G } from '../core/state.js';
import { ACHS } from '../data/achievements.js';
import { SHIPS } from '../data/ships.js';

export const SNAPSHOT_VERSION = 1;
/**
 * Phase 2.2: a Sortie mission (G.sortie set) is written as version 2: the v1 fields plus
 * `mode: 'sortie'`, the `sortie` block and velocity vectors on entities. A Classic mission
 * is still written exactly as version 1, so Classic snapshots and state hashes are unchanged.
 */
export const SORTIE_SNAPSHOT_VERSION = 2;

/** Plain deep copy of JSON-safe data (the Sortie block holds only numbers, strings, booleans, arrays and objects). */
const plainCopy = v => JSON.parse(JSON.stringify(v));

/** Scalar SessionState fields, copied verbatim. */
export const SCALAR_FIELDS = [
  // mission progress
  'wave', 'eLeft', 'lastSpawn', 'wTrans', 'bossSpawning', 'bossWarn',
  // stats and scoring
  'score', 'kills', 'bossKills', 'combo', 'bestCombo', 'comboTimer', 'sMult', 'ds', 'dsT',
  // health
  'hp', 'maxHp', 'shield', 'maxShield', 'energy', 'maxEnergy', 'sRegen',
  // weapon and abilities
  'sel', 'ammo', 'maxAmmo', 'reloading', 'reloadT', 'lastShot', 'fireAcc', 'rf', 'rfT', 'rfMax',
  'fBonus', 'spdBonus', 'pierce', 'special', 'lastBolt',
  // flags and medals
  '_flawless', '_achSec', 'flawlessWaves', 'isDaily',
  // UI phase
  'running', 'over', 'paused', 'guideOpen', 'lvlUp', 'lvlBonus',
  // simulation core
  'tick', 'seed', 'runId', 'nextId', 'timerSeq',
];

const vec = v => (v ? { x: v.x, y: v.y, z: v.z } : null);
const toVec = o => (o ? new THREE.Vector3(o.x, o.y, o.z) : null);

/** Copy an entity record, turning vectors into {x,y,z}. */
function plainEntity(e) {
  const o = {};
  for (const k of Object.keys(e)) {
    const v = e[k];
    o[k] = v && v.isVector3 ? vec(v) : Array.isArray(v) ? v.slice() : v;
  }
  return o;
}

function liveEntity(o, vecKeys) {
  const e = { ...o };
  for (const k of vecKeys) if (k in o) e[k] = toVec(o[k]);
  if (Array.isArray(o.hit)) e.hit = o.hit.slice();
  return e;
}

/** The UI phase, derived from the flags (stored for readability; restore uses the flags). */
export function uiPhase(g = G) {
  if (g.over) return 'gameOver';
  if (!g.running) return 'menu';
  if (g.lvlUp) return 'levelUp';
  if (g.guideOpen) return g.paused ? 'guideFromPause' : 'guide';
  if (g.paused) return 'paused';
  if (g.bossWarn || g.bossSpawning) return 'bossWarning';
  return 'playing';
}

export function snapshot() {
  const s = { v: SNAPSHOT_VERSION, phase: uiPhase() };
  for (const k of SCALAR_FIELDS) s[k] = G[k];
  s.rng = { s: G.rng.s };
  s.cam = { x: G.cam.x, y: G.cam.y, z: G.cam.z };
  s.timers = G.timers.map(t => ({ name: t.name, at: t.at, seq: t.seq, arg: t.arg }));
  s.lvlChoices = G.lvlChoices.slice();
  s.runAchs = G.runAchs.map(a => a.id);
  s.ship = G.ship ? { pos: vec(G.ship.pos), rz: G.ship.rz } : null;
  s.enemies = G.enemies.map(plainEntity);
  s.bullets = G.bullets.map(plainEntity);
  s.powerups = G.powerups.map(plainEntity);
  if (G.sortie) { s.v = SORTIE_SNAPSHOT_VERSION; s.mode = 'sortie'; s.sortie = plainCopy(G.sortie); }
  return s;
}

/** Validate a snapshot's shape; throws with a reason. */
export function validateSnapshot(s) {
  if (!s || typeof s !== 'object') throw new Error('snapshot: not an object');
  if (s.v !== SNAPSHOT_VERSION && s.v !== SORTIE_SNAPSHOT_VERSION) throw new Error('snapshot: unsupported version ' + s.v);
  if (s.v === SORTIE_SNAPSHOT_VERSION && (s.mode !== 'sortie' || !s.sortie || typeof s.sortie !== 'object')) throw new Error('snapshot: version 2 needs a sortie block');
  for (const k of SCALAR_FIELDS) if (!(k in s)) throw new Error('snapshot: missing ' + k);
  if (!SHIPS[s.sel]) throw new Error('snapshot: unknown ship ' + s.sel);
  for (const k of ['enemies', 'bullets', 'powerups', 'timers', 'lvlChoices', 'runAchs']) if (!Array.isArray(s[k])) throw new Error('snapshot: bad ' + k);
  return true;
}

/** Write a snapshot into the live SessionState (data only; see game/restore.js for the full page restore). */
export function applySnapshot(s) {
  validateSnapshot(s);
  for (const k of SCALAR_FIELDS) G[k] = s[k];
  G.rng = { s: s.rng.s >>> 0 };
  G.cam = { ...s.cam };
  G.timers = s.timers.map(t => ({ ...t }));
  G.lvlChoices = s.lvlChoices.slice();
  G.runAchs = s.runAchs.map(id => ACHS.find(a => a.id === id)).filter(Boolean);
  G.ship = s.ship ? { pos: toVec(s.ship.pos), rz: s.ship.rz } : null;
  const sortie = s.v === SORTIE_SNAPSHOT_VERSION;
  G.enemies = s.enemies.map(o => liveEntity(o, sortie ? ['pos', 'vel'] : ['pos']));
  G.bullets = s.bullets.map(o => liveEntity(o, ['pos', 'vel']));
  G.powerups = s.powerups.map(o => liveEntity(o, ['pos']));
  G.sortie = sortie ? plainCopy(s.sortie) : null;
  G.settingsOpen = false;
}

/** Canonical JSON (sorted keys) for hashing and deep comparison. */
export function canonical(v) {
  if (Array.isArray(v)) return '[' + v.map(canonical).join(',') + ']';
  if (v && typeof v === 'object') return '{' + Object.keys(v).sort().map(k => JSON.stringify(k) + ':' + canonical(v[k])).join(',') + '}';
  return JSON.stringify(v === undefined ? null : v);
}

/** 32-bit FNV-1a hash of the canonical snapshot (optionally without some top-level keys). */
export function stateHash(s = snapshot(), omit = []) {
  const o = { ...s }; for (const k of omit) delete o[k];
  const str = canonical(o);
  let h = 0x811C9DC5;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(16).padStart(8, '0');
}
