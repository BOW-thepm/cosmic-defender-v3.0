// Harrow communications library (Phase 2.3c-5, Stage C): the Captain's lines for Operation Shield,
// Convoy and Intercept, plus the shared pilot lines. Line format and callsign rules: harrow/lines.js.
//
// Every line names the mission state that must be true for it to be said: the triggers
// (src/comms/missions/*.js) offer a line only on a real simulation event or state change, and the
// controller checks `valid` again right before it is spoken.
import { CALLSIGNS } from './speakers.js';
import { SHIELD, SECTOR_IDS } from './harrow/shield.js';
import { CONVOY } from './harrow/convoy.js';
import { INTERCEPT } from './harrow/intercept.js';
import { SHARED } from './harrow/shared.js';
import { MAX_WORDS, partsOf, render } from './harrow/lines.js';

export { SECTOR_IDS, MAX_WORDS, partsOf, render };
export const LIBRARY = 'harrow';
export const MISSION_IDS = ['shield', 'convoy', 'intercept'];

export const LINES = [...SHIELD, ...CONVOY, ...INTERCEPT, ...SHARED];
export const LINE = Object.fromEntries(LINES.map(l => [l.id, l]));

/** Lines a mission can use (its own plus the shared ones). */
export const linesFor = mission => LINES.filter(l => l.mission === '*' || l.mission === mission);

/** Every clip a line can play for a ship (all variants, callsign included). */
export const clipKeysOf = (line, vars) => [...new Set(line.variants.flatMap(v => render(v, vars).parts))];

// Audio clips. Stage C still ships tone placeholders only (no voice): `tone` is what
// scripts/comms/build.mjs synthesises. The pitch contour tells the line's class apart by ear:
// falling = loss / failure, rising = progress / success, high and falling = damage warning.
// A real recording later replaces a placeholder under the same key, with no code change.
const T = (f1, f2, d) => ({ f1, f2, d });
const CONTOUR = {
  1: [620, 400, .40],   // failure / imminent loss
  2: [660, 990, .36],   // completion
  3: [1040, 780, .30],  // damage
  4: [880, 740, .30],   // detection / new wave
  5: [600, 760, .26],   // objective progress
  6: [660, 880, .30],   // deployment
  7: [700, 820, .22],   // acknowledgement
};
const lineClips = {};
for (const l of LINES) {
  l.variants.forEach((v, i) => {
    const [f1, f2, d] = CONTOUR[l.p];
    lineClips[v.k] = { placeholder: true, tone: T(f1 + i * 25, f2 + i * 25, d) };
  });
}
export const CLIPS = {
  ...Object.fromEntries(Object.keys(CALLSIGNS).map((id, i) => ['cs.' + id, { placeholder: true, tone: T(700 + i * 40, 700 + i * 40, .16) }])),
  'cmd.to': { placeholder: true, tone: T(760, 760, .12) },
  ...lineClips,
};
