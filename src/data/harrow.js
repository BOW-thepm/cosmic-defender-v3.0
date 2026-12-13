// Harrow Refinery: layout as data (Phase 2.3c-4a). Plain numbers only, so the simulation, the
// renderer and the tests all read the same layout.
//
// Model space: the refinery's own frame, 1 u ≈ 10 m. The spine runs along +x (forward = +x, the
// transfer ring); +y is up; +z is the side that faces the arena and the approach. The world frame
// is reached by turning about +y and moving to the refinery's position (world data:
// regional.refinery). The combat plane (world y 0) cuts model y 40: everything taller than that
// stands up through the plane the pilot flies on.
import WORLD from './worlds/gasGiantFrontier.js';

const R = WORLD.regional.refinery;
export const REFINERY_POS = R.pos;
/** Turn about +y from model to world (radians): the spine points along the data's heading. */
export const REFINERY_YAW = (90 - R.heading) * Math.PI / 180;
const C = Math.cos(REFINERY_YAW), S = Math.sin(REFINERY_YAW);

/** Model → world (x, y, z), the same transform the renderer gives the refinery group. */
export const toWorld = (x, y, z) => [R.pos[0] + x * C + z * S, R.pos[1] + y, R.pos[2] - x * S + z * C];
/** World → model. */
export function toModel(wx, wy, wz) {
  const dx = wx - R.pos[0], dz = wz - R.pos[2];
  return [dx * C - dz * S, wy - R.pos[1], dx * S + dz * C];
}
/** The combat plane in model space. */
export const PLANE_MODEL_Y = -R.pos[1];

/**
 * Sectors, along the spine (model x). Each is a part of the station with one job, its own paint
 * code and a sign; the cockpit names the sector the pilot is flying past.
 */
export const SECTORS = [
  { id: 'A', name: 'RECEIVING & TRANSFER', x: [232, 300], code: 0xd8b13a, about: 'Gas hub, transfer ring and three tanker berths' },
  { id: 'B', name: 'TRAFFIC CONTROL', x: [186, 232], code: 0x6fb7d8, about: 'Command block, masts and the approach radar' },
  { id: 'C', name: 'FRACTIONATION', x: [70, 186], code: 0x6fc28e, about: 'Six distillation columns and their pipe racks' },
  { id: 'D', name: 'PROCESS & HEAT REJECTION', x: [-42, 70], code: 0xd8783a, about: 'Pressure-vessel farm under the radiator wings' },
  { id: 'E', name: 'CREW HABITAT', x: [-128, -42], code: 0xe7e2d6, about: 'The turning crew drum and the vent stack' },
  { id: 'F', name: 'TANK FARM', x: [-240, -128], code: 0xc9653a, about: 'Storage spheres, flare stack and the tug dock' },
];

/**
 * Keep-out shapes on the combat plane (model x, z; radius), from every structure that stands up
 * through it, each widened by the ship's clearance. The flight model treats them as it treats
 * the arena edge: a push away as the ship closes, and never inside. tests/unit/harrow.test.js
 * slices the refinery's geometry at the plane and checks every piece lies inside one of these.
 */
export const KEEP_OUT = [
  { id: 'radiator-wings', a: [-43, 0], b: [75, 0], r: 5 },
  { id: 'column-c1', a: [80, 16], b: [80, 16], r: 10 },
  { id: 'column-c2', a: [104, -16], b: [104, -16], r: 11 },
  { id: 'column-c3', a: [128, 16], b: [128, 16], r: 9 },
  { id: 'column-c4', a: [150, -16], b: [150, -16], r: 10.5 },
  { id: 'traffic-control', a: [192, 2], b: [216, 2], r: 20 },
  { id: 'flare-stack', a: [-132, 0], b: [-132, 0], r: 6 },
  { id: 'traffic-berth', a: [228, -27], b: [262, -27], r: 27 },
  { id: 'transfer-ring', a: [262, -10], b: [262, 10], r: 6 },             // the top of the ring, 1.4 u under the plane
  { id: 'gate-west', a: [-37, 200], b: [-37, 200], r: 4 },
  { id: 'gate-east', a: [7, 200], b: [7, 200], r: 4 },
];

/** Controlled space: the perimeter buoys stand on this rounded rectangle (model x, z), below the plane. */
export const PERIMETER = { x: [-300, 350], z: [-95, 95], corner: 40, y: 33, spacing: 46 };

/**
 * Navigation: named places a pilot (and later a mission) can head for. Model x, z on the plane.
 *   approach-gate  — two lit pylons on the arrival side; the way in from the staging point
 *   inspection-lane — a marked lane along the arena side of the spine, sector by sector
 *   docking-approach — the north side, where tankers come in to the traffic berth
 *   tug-dock — aft, where the tugs rest
 */
export const NAV = [
  { id: 'staging', name: 'STAGING POINT', pos: [-50, 361] },
  { id: 'approach-gate', name: 'APPROACH GATE', pos: [-15, 200] },
  { id: 'inspection-lane', name: 'INSPECTION LANE', pos: [30, 62], to: [-230, 62], from: [300, 62] },
  { id: 'docking-approach', name: 'DOCKING APPROACH', pos: [250, -80] },
  { id: 'tug-dock', name: 'TUG DOCK', pos: [-150, -70] },
];

/** The inspection lane's edge lights (model y just under the plane) and its x extent. */
export const LANE = { z: [55, 69], x: [-230, 300], step: 30, y: 37 };

/**
 * Operational points for future missions (Phase 2.3c-4a: data only). Nothing reads these in play
 * yet: no objective, marker or score uses them. Model x, z on the plane.
 */
export const OPERATIONS = [
  { id: 'refinery-defence', kind: 'defence', name: 'Refinery defence', status: 'planned',
    pos: [120, 90], hold: { centre: [30, 0], radius: 230 },
    note: 'Hold the arena side of the spine: attackers come in over the tank farm and the radiators' },
  { id: 'tanker-escort', kind: 'escort', name: 'Tanker escort', status: 'planned',
    pos: [250, -80], route: 'vael-skim', segment: [0, .08],
    note: 'Meet an outbound skimmer at the traffic berth and fly its departure corridor' },
  { id: 'hostile-interception', kind: 'interception', name: 'Hostile interception', status: 'planned',
    pos: [-150, 160], intercept: { from: [-330, 330], to: [-150, 60] },
    note: 'Cut off raiders crossing the perimeter towards the tank farm' },
  { id: 'industrial-recon', kind: 'reconnaissance', name: 'Industrial reconnaissance', status: 'planned',
    pos: [30, 62], waypoints: [[290, 62], [150, 62], [30, 62], [-110, 62], [-220, 62], [-250, -60], [250, -80]],
    note: 'Fly the inspection lane sector by sector and round the far side' },
  { id: 'equipment-recovery', kind: 'recovery', name: 'Equipment recovery', status: 'planned',
    pos: [-210, 120], radius: 30,
    note: 'A drifting cargo pod near the tank farm, inside the perimeter' },
];

/** Staging point and heading for a Sortie that starts in the zone (world heading, radians; 0 = −z). */
export const START = { model: [-50, 361], heading: 0 };
