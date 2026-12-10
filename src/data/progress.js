// Pilot progression summary for the main menu, computed from saved stats only.
import { SHIPS } from './ships.js';
import { ACHS } from './achievements.js';
import { rankFor } from './ranks.js';

// Same rule as the ship-select screen: unlock >= 100 means lifetime kills, otherwise best wave.
export const unlockedBy = (ship, kills, wave) =>
  ship.unlock === 0 || (ship.unlock >= 100 ? kills >= ship.unlock : wave >= ship.unlock);

/**
 * @param {{totalKills?:number,bestWave?:number,hiScore?:number,achs?:string[],totalBossKills?:number,gamesPlayed?:number}} s
 */
export function pilotSummary(s = {}) {
  const kills = +s.totalKills || 0, wave = +s.bestWave || 0;
  const achs = Array.isArray(s.achs) ? s.achs.filter(id => ACHS.some(a => a.id === id)) : [];
  const unlocked = SHIPS.filter(sh => unlockedBy(sh, kills, wave));
  // The locked ship closest to unlocking, by share of the requirement already reached.
  let next = null;
  for (const sh of SHIPS) {
    if (unlockedBy(sh, kills, wave)) continue;
    const byKills = sh.unlock >= 100, have = byKills ? kills : wave;
    const pct = Math.min(1, have / sh.unlock);
    if (!next || pct > next.pct) next = { name: sh.name, byKills, have, need: sh.unlock, pct };
  }
  return {
    rank: rankFor(kills),
    hiScore: +s.hiScore || 0, bestWave: wave, kills, bossKills: +s.totalBossKills || 0, games: +s.gamesPlayed || 0,
    medals: achs.length, medalsTotal: ACHS.length,
    ships: unlocked.length, shipsTotal: SHIPS.length,
    nextUnlock: next,
  };
}

/** Milliseconds until the daily challenge resets (local midnight, as the game compares toDateString()). */
export function msToLocalMidnight(now = new Date()) {
  const m = new Date(now); m.setHours(24, 0, 0, 0);
  return m - now;
}
