// Sortie mode (Phase 2.2) constants: the 2.5D flight model on the combat plane.
// Not used by Classic. See docs/PHASE2_2A_REPORT.md §1.2 for the conventions.

/** Height of the combat plane. Ships, enemies, bolts and pick-ups all live at this y. The grid floor is at y −5.5. */
export const PLANE_Y = 0;

/** Arena: past SOFT_RADIUS the ship is pushed back towards the centre; it can never pass HARD_RADIUS. */
export const ARENA = { SOFT_RADIUS: 60, HARD_RADIUS: 68, PUSH: 30 };

/** Player bolts: same speed as Classic; they fly straight along the heading and expire after RANGE units. */
export const BOLT = { SPEED: 40, RANGE: 60, RADIUS: .11, MUZZLE_AHEAD: 1.5, DUAL_OFFSET: .42 };

/** Distance ahead of the muzzles at which the reticle is drawn (on the bolt path by construction). */
export const RETICLE_RANGE = 24;

/**
 * Hit radii on the plane, per enemy type (index into data/enemies.js ET), from the measured
 * drawn footprints (docs/PHASE2_2_GAMEPLAY_ASSESSMENT.md F4): largest half extent × 1.15 + bolt radius.
 *   drone 0.46 → 0.64, fighter 0.93 → 1.18, bomber 1.31 → 1.62
 */
export const HIT_RADIUS = [.64, 1.18, 1.62];

/**
 * Phase 2.2b: in the cockpit, enemy craft are drawn ENEMY_SCALE × their Classic size so they read
 * at combat range. Their hit circles grow with the drawn footprint (the bolt radius does not), so
 * what lines up on screen still lines up in the simulation.
 */
export const ENEMY_SCALE = 1.6;
export const enemyRadius = ti => ((HIT_RADIUS[ti] ?? HIT_RADIUS[0]) - BOLT.RADIUS) * ENEMY_SCALE + BOLT.RADIUS;

/**
 * Boss hit shape: circles in the boss model's own frame (x right, z along the model's +z),
 * covering its hull outline (render/meshes/enemies.js buildBossKit) including the outer wings.
 * Radii include the bolt radius.
 */
export const BOSS_CIRCLES = [
  { x: 0, z: -.2, r: 1.95 },
  { x: 1.6, z: .55, r: .95 },
  { x: -1.6, z: .55, r: .95 },
];
/** The boss hull outline (right half, mirrored), used by tests to check BOSS_CIRCLES covers it. */
export const BOSS_OUTLINE = [[0, -2.1], [.55, -1.9], [1.25, -.6], [2.3, .45], [2.2, .95], [1.2, 1.0], [.7, 1.5], [0, 1.5]];

/** The player's hull circle for enemy fire: forgiving, as in Classic (1.2 against a 2.1-wide hull). */
export const SHIP_HIT_RADIUS = 1.0;

/**
 * Flight tuning. Top speed uses the same formula as Classic's movement speed (ship mv × 9 u/s).
 * Turn rate comes from the dossier's agility (ag 0–100), which Classic only displays.
 */
export const FLIGHT = {
  SPEED_PER_MV: 9,
  REVERSE: .25,          // reverse thrust as a share of top speed
  RESPONSE: 4,           // velocity eases towards its target at this rate (1/s)
  TURN_BASE: 1.2,        // rad/s at agility 0 (2.2b: 1.6 → 1.2 after cockpit play: 200°/s was too twitchy to aim)
  TURN_PER_AG: 1.6 / 100, // (2.2b: 2.4 → 1.6) Viper ≈ 147°/s, Titan ≈ 96°/s, Phantom ≈ 159°/s
  // Phase 2.2b (prototype controls)
  CRUISE: .45,           // throttle with the stick centred: the ship keeps flying, as a spacecraft should
  TURN_RESPONSE: 10,     // the turn input eases in at this rate (1/s): firm, but no instant snap
  MOUSE_DEADZONE: .12,   // cursor offset from screen centre (share of half the screen) that does not turn
  MOUSE_FULL: .6,        // cursor offset that gives a full-rate turn
};

/** Camera rigs (presentation). Distances in world units from the ship on the plane. */
export const CAMERA = {
  CHASE: { BACK: 11, UP: 7.5, AHEAD: 9 },   // follows the heading
  FIXED: { BACK: 9, UP: 15, AHEAD: 8 },     // north-up option: always looks along −z
  // Phase 2.2b first-person cockpit: the eye sits on the vertical plane through the centre bolt line,
  // EYE above the combat plane, looking along the heading and DROP units down at LOOK units ahead.
  COCKPIT: { FORWARD: .4, EYE: .7, LOOK: 30, DROP: 1.4 },
};

/**
 * Sortie prototype rules (Phase 2.2b). Weapons, clip, reload, EMP, heavy bolt, scoring and
 * shield/hull damage follow Classic's numbers; flight and enemy behaviour are new.
 */
export const RULES = {
  CLIP: 10, RELOAD: 1.8, FIRE_REPEAT: .055, SHOT_ENERGY: 4.5,
  DUAL: ['nova', 'zeus'],
  // Enemy flight per type (data/enemies.js ET: drone, fighter, bomber): plane speed (u/s) and turn rate (rad/s).
  ENEMY: [{ speed: 10.5, turn: 2.3 }, { speed: 8.5, turn: 1.8 }, { speed: 6.2, turn: 1.25 }],
  ENEMY_SPEED_PER_WAVE: .03,
  ENEMY_BOLT: { SPEED: 20, RANGE: 46, RADIUS: .2, SPREAD: .2 },
  FIRE_INTERVAL: [2.2, 1.6], // seconds between an enemy's shots: 2.2 + up to 1.6
  ENGAGE: 38,            // enemies fire only within this distance…
  FIRE_CONE: .35,        // …and while the player is within this angle (rad) of their nose
  BREAK_DIST: 7,         // an attack run breaks off this close to the player
  LEASH: 95,             // enemies past this distance from the arena centre turn back
  SPAWN: { MIN: 40, MAX: 52, INTERVAL: 1.5, FIRST: 1.0, LIMIT: 90 },
  WAVE_BREAK: 3,
  BOLT_DAMAGE: wave => 8 + wave * 1.5,
  CONTACT_DAMAGE: wave => 15 + wave * 2,
  SHIELD_ABSORB: .72,
  SHIELD_REGEN_DELAY: 2.5, // s without hits before the shield recharges
  EMP: { RADIUS: 22, DAMAGE: 3, MAX: 100, PER_KILL: 10, PER_SECOND: .5 },
  HEAVY: { ENERGY: 30, COOLDOWN: .6, DAMAGE: 3, SPEED: 32 },
};
export const waveSize = wave => Math.min(4 + 2 * wave, 24);
export const waveConcurrent = wave => Math.min(2 + wave, 7);
