// Harrow communications library (Phase 2.3c-5, Stage B prototype).
//
// A line is what the Captain says; a clip is one audio file. A line plays one or more clips in order
// (the callsign is its own clip). Every line names the mission state that must be true for it to be
// said: the triggers (src/comms/triggers.js) offer a line only on a real simulation event or state
// change, and the controller checks `valid` again right before it is spoken.
//
// Priorities (1 = most urgent): 1 failure / ship lost, 2 completion, 3 critical damage,
// 4 detection and escalation, 5 objective progress, 6 deployment, 7 acknowledgement.
// ttl: seconds of mission time a line may wait for the channel before it is out of date.
// cooldown: seconds of mission time before the same line (or `group`) may be said again.
//
// Stage B holds the prototype set: the Shield deployment, Shield sector damage (one variant per
// sector the raids attack), both Shield outcomes, the Convoy failure, the Intercept bomber warning,
// critical hull and ship lost. The rest of the Harrow script is Stage C.
import { SPEAKERS, CALLSIGNS } from './speakers.js';

export const LIBRARY = 'harrow';
const cap = SPEAKERS.captain.id;

// Sector damage: one recording per sector the Shield raids aim at (A, C, D, E, F; see missions.js).
const SECTOR_LINES = {
  A: 'Refinery control reports damage to Sector A. Break off those attackers.',
  C: 'Refinery control reports damage to Sector C. Break off those attackers.',
  D: 'Refinery control reports damage to Sector D. Break off those attackers.',
  E: 'Refinery control reports damage to Sector E. Break off those attackers.',
  F: 'Refinery control reports damage to Sector F, the tank farm. Break off those attackers.',
};
export const SECTOR_IDS = Object.keys(SECTOR_LINES);

export const LINES = [
  { id: 'shield.deploy', mission: 'shield', speaker: cap, p: 6, ttl: 8, once: true, essential: true,
    parts: v => [v.cs, 'shield.deploy'],
    text: v => `${v.name}, this is Command. Welcome to Harrow Industrial Zone. The refinery is operating at full capacity. We have unidentified contacts approaching the perimeter. Keep that installation operational.` },
  ...SECTOR_IDS.map(s => ({ id: 'shield.sector.' + s, mission: 'shield', speaker: cap, p: 3, ttl: 4, group: 'shield.sector', cooldown: 30, essential: true,
    parts: () => ['shield.sector.' + s], text: () => SECTOR_LINES[s] })),
  { id: 'shield.success.high', mission: 'shield', speaker: cap, p: 2, ttl: 6, once: true, end: true, group: 'end', essential: true,
    parts: () => ['shield.success.high'],
    text: () => 'Excellent work, pilot. The refinery is secure. Harrow control reports all sectors operational.' },
  { id: 'shield.success.low', mission: 'shield', speaker: cap, p: 2, ttl: 6, once: true, end: true, group: 'end', essential: true,
    parts: () => ['shield.success.low'],
    text: () => "Excellent work, pilot. The refinery is secure. Harrow control reports heavy damage, but she's still running." },
  { id: 'shield.fail', mission: 'shield', speaker: cap, p: 1, ttl: 6, once: true, end: true, group: 'end', essential: true,
    parts: v => [v.cs, 'shield.fail'],
    text: v => `${v.name}, we've lost the installation. Disengage. We'll regroup and reassess.` },
  { id: 'convoy.fail', mission: 'convoy', speaker: cap, p: 1, ttl: 6, once: true, end: true, group: 'end', essential: true,
    parts: () => ['convoy.fail'], text: () => "We've lost the convoy. Return to Harrow." },
  { id: 'intercept.bombers', mission: 'intercept', speaker: cap, p: 4, ttl: 4, group: 'intercept.bombers', cooldown: 40,
    parts: () => ['intercept.bombers'],
    text: () => 'Those bombers are maintaining their course. Do not let them cross the refinery perimeter.' },
  { id: 'hull.critical', mission: '*', speaker: cap, p: 3, ttl: 4, cooldown: 45, essential: true,
    parts: v => [v.cs, 'hull.critical'], text: v => `${v.name}, Command. Your hull is critical. Watch yourself out there.` },
  { id: 'ship.destroyed', mission: '*', speaker: cap, p: 1, ttl: 6, once: true, end: true, group: 'end', essential: true,
    parts: v => ['ship.destroyed', v.cs], text: v => `Command to all stations. We've lost contact with ${v.name}.` },
];
export const LINE = Object.fromEntries(LINES.map(l => [l.id, l]));

/** Lines a mission can use (its own plus the shared ones). */
export const linesFor = mission => LINES.filter(l => l.mission === '*' || l.mission === mission);

// Audio clips. Stage B ships tone placeholders only (no voice): `tone` is what scripts/comms/build.mjs
// synthesises. A real recording later replaces a placeholder under the same key.
const T = (f1, f2, d) => ({ f1, f2, d });
export const CLIPS = {
  ...Object.fromEntries(Object.keys(CALLSIGNS).map((id, i) => ['cs.' + id, { placeholder: true, tone: T(700 + i * 40, 700 + i * 40, .16) }])),
  'shield.deploy': { placeholder: true, tone: T(660, 880, .3) },
  ...Object.fromEntries(SECTOR_IDS.map((s, i) => ['shield.sector.' + s, { placeholder: true, tone: T(990 - i * 30, 740, .3) }])),
  'shield.success.high': { placeholder: true, tone: T(660, 990, .36) },
  'shield.success.low': { placeholder: true, tone: T(660, 880, .36) },
  'shield.fail': { placeholder: true, tone: T(520, 390, .4) },
  'convoy.fail': { placeholder: true, tone: T(520, 390, .4) },
  'intercept.bombers': { placeholder: true, tone: T(880, 740, .3) },
  'hull.critical': { placeholder: true, tone: T(1040, 780, .3) },
  'ship.destroyed': { placeholder: true, tone: T(440, 330, .45) },
};
