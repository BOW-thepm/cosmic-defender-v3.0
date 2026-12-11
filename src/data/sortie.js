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
  TURN_BASE: 1.6,        // rad/s at agility 0
  TURN_PER_AG: 2.4 / 100,
};

/** Camera rigs (presentation). Distances in world units from the ship on the plane. */
export const CAMERA = {
  CHASE: { BACK: 11, UP: 7.5, AHEAD: 9 },   // follows the heading
  FIXED: { BACK: 9, UP: 15, AHEAD: 8 },     // north-up option: always looks along −z
};
