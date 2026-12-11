// Central mutable game state. Field names are kept identical to the original
// build so gameplay code, saves and QA tooling stay compatible.
//
// Phase 2.0: everything under "session" below is the SessionState — plain,
// serialisable data that fully describes a mission (see sim/snapshot.js).
// Entities are plain records with a stable `id` and a `pos` vector; their
// meshes live in the presentation layer (render/present.js), never here.
// scene/camera/renderer/clock/particles/nebulas/bgStars are presentation only.
export const G = {
  /* three (presentation) */ scene: null, camera: null, renderer: null, clock: null,
  /* objects */ ship: null, bullets: [], enemies: [], particles: [], powerups: [],
  /* stats */ score: 0, wave: 1, kills: 0, bossKills: 0,
  /* health */ hp: 100, shield: 100, energy: 100, maxHp: 100, maxShield: 100, maxEnergy: 100,
  /* combo */ combo: 0, bestCombo: 0, comboTimer: 0, sMult: 1, ds: false, dsT: 0,
  /* state */ paused: false, running: false, over: false, guideOpen: false, lvlUp: false,
  /* ship */ sel: 0,
  /* wave */ eLeft: 0, lastSpawn: 0, wTrans: false,
  /* powerups */ rf: false, rfT: 0, rfMax: 5,
  /* ammo */ ammo: 10, maxAmmo: 10, reloading: false, reloadT: 0,
  /* fire */ lastShot: 0, fBonus: 1, spdBonus: 1, pierce: false, sRegen: 1.8, fireAcc: 0,
  /* abilities */ special: 0, lastBolt: -1e9,
  /* session */ startT: 0, runAchs: [], _flawless: true, _achSec: -1, flawlessWaves: 0,
  /* sim (Phase 2.0) */ tick: 0, rng: { s: 1 }, seed: 1, runId: '', nextId: 1, timers: [], timerSeq: 0,
  /* camera rig (sim) */ cam: { x: 0, y: 5, z: 14 },
  /* level-up */ lvlChoices: [], lvlBonus: 0, bossWarn: false,
  /* bg */ nebulas: [], bgStars: null,
  isDaily: false, bossSpawning: false, settingsOpen: false,
  /* Phase 2.2: the Sortie block (src/sim/sortie/state.js). Always null in Classic; not a SCALAR_FIELD. */
  sortie: null,
};

// Menu-side selection (the original `_si`).
export const ui = { si: 0 };

/** True while the simulation should advance. */
export const isLive = () => G.running && !G.paused && !G.guideOpen && !G.over && !G.lvlUp && !G.settingsOpen;

/** Mission time in seconds (simulation time, not wall-clock). */
export const simTime = () => G.tick / 60;

/** Next stable entity id for this mission. */
export const newId = () => G.nextId++;
