// Central mutable game state. Field names are kept identical to the original
// build so gameplay code, saves and QA tooling stay compatible.
export const G = {
  /* three */ scene: null, camera: null, renderer: null, clock: null,
  /* objects */ ship: null, bullets: [], enemies: [], particles: [], powerups: [],
  /* stats */ score: 0, wave: 1, kills: 0, bossKills: 0,
  /* health */ hp: 100, shield: 100, energy: 100, maxHp: 100, maxShield: 100, maxEnergy: 100,
  /* combo */ combo: 0, bestCombo: 0, comboTimer: 0, sMult: 1, ds: false, dsT: 0,
  /* state */ paused: false, running: false, over: false, guideOpen: false, lvlUp: false,
  /* ship */ sel: 0,
  /* wave */ eLeft: 0, lastSpawn: 0, wTrans: false,
  /* powerups */ rf: false, rfT: 0, rfMax: 5,
  /* ammo */ ammo: 10, maxAmmo: 10, reloading: false, reloadT: 0,
  /* fire */ lastShot: 0, fBonus: 1, spdBonus: 1, pierce: false, sRegen: 1.8,
  /* abilities */ special: 0, lastBolt: -Infinity,
  /* session */ startT: 0, runAchs: [], _flawless: true, _achSec: -1, flawlessWaves: 0,
  /* bg */ nebulas: [], bgStars: null,
  isDaily: false, bossSpawning: false, settingsOpen: false,
};

// Menu-side selection (the original `_si`).
export const ui = { si: 0 };

/** True while the simulation should advance. */
export const isLive = () => G.running && !G.paused && !G.guideOpen && !G.over && !G.lvlUp && !G.settingsOpen;
