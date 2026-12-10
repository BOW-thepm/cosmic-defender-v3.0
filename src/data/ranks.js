// Pilot ranks for the main-menu profile.
//
// A rank is derived from lifetime kills (cd_v3.totalKills), which the game already
// saves. Nothing new is stored: the rank is recomputed whenever the menu is shown,
// so existing saves get the right rank straight away. The thresholds line up with
// the kill-based ship unlocks (WRAITH at 500, SERAPH-9 at 1000).
export const RANKS = [
  { name: 'CADET', kills: 0 },
  { name: 'ENSIGN', kills: 50 },
  { name: 'LIEUTENANT', kills: 150 },
  { name: 'COMMANDER', kills: 300 },
  { name: 'CAPTAIN', kills: 500 },
  { name: 'COMMODORE', kills: 1000 },
  { name: 'ADMIRAL', kills: 2000 },
  { name: 'FLEET ADMIRAL', kills: 5000 },
];

/**
 * Rank for a number of lifetime kills.
 * @returns {{ idx:number, name:string, next:(null|{name:string,kills:number}), toNext:number, pct:number }}
 *   pct is the progress from this rank to the next (1 at the top rank).
 */
export function rankFor(kills = 0) {
  const k = Math.max(0, Math.floor(+kills || 0));
  let idx = 0;
  for (let i = 0; i < RANKS.length; i++) if (k >= RANKS[i].kills) idx = i;
  const cur = RANKS[idx], next = RANKS[idx + 1] || null;
  if (!next) return { idx, name: cur.name, next: null, toNext: 0, pct: 1 };
  return { idx, name: cur.name, next, toNext: next.kills - k, pct: (k - cur.kills) / (next.kills - cur.kills) };
}
