// Harrow missions (Phase 2.3c-4b): three operations flown in Harrow Industrial Zone.
//
// Plain data, read by the mission simulation (sim/sortie/operation.js) and the briefing and
// cockpit. Places are in the refinery's model frame on the combat plane (x along the spine,
// +z towards the arena and the approach; data/harrow.js), converted to world positions when a
// mission starts. Enemy types are the existing three (data/enemies.js ET): 0 drone (interceptor),
// 1 fighter, 2 bomber (heavy). Nothing here is random: where and when each group appears is
// fixed; the spawn stream only varies firing rhythm and break-off sides, so a seed replays exactly.
//
// Roles an enemy can be given:
//   raid   — flies to its objective (a refinery sector, or the tanker) and strafes it; it turns
//            on the player only when the player comes within `aggro` units (bombers never do)
//   escort — hunts the player (the classic Sortie attack run)
//   form   — flies in formation along a route, unidentified, until the group is found; then
//            each member takes its `then` role
//
// Each group: { at: trigger, from: [x, z] spawn point, n, ti, role, aim (sector id or 'tanker'),
// shape: 'v' | 'line' | 'box' | 'pair', gap }. Triggers: Shield by wave, Convoy by the tanker's
// distance along its route, Intercept by contact.

/**
 * Strike points a raid aims at: on the plane, on the arena side of each sector, far enough out
 * (z 46–48) that a raider circling one at ATTACK.ORBIT stays clear of every keep-out shape.
 */
export const STRIKE = {
  A: { pos: [248, 48], name: 'RECEIVING & TRANSFER' },
  B: { pos: [204, 48], name: 'TRAFFIC CONTROL' },
  C: { pos: [118, 48], name: 'FRACTIONATION' },
  D: { pos: [15, 46], name: 'PROCESS & HEAT REJECTION' },
  E: { pos: [-85, 46], name: 'CREW HABITAT' },
  F: { pos: [-190, 46], name: 'TANK FARM' },
};

/** Attack tuning for mission enemies (per enemy type: drone, fighter, bomber). */
export const ATTACK = {
  RANGE: 24,                    // a raider starts its strafing run inside this distance of its strike point
  ORBIT: 20,                    // …and circles it at about this radius
  AGGRO: [16, 12, 0],           // turns on the player within this distance (bombers: never)
  RELEASE: 34,                  // …and goes back to its objective once the player is this far away
  DAMAGE: [1, 1.5, 3.5],        // integrity per strike-charge hit
  BOLT_SPEED: [22, 22, 13],     // bombers launch slow, heavy strike charges
  INTERVAL: [2.2, 2.4, 4],      // s between strike shots (plus up to 0.8 s, combat stream)
};

export const MISSIONS = [
  {
    id: 'shield', code: 'OPERATION SHIELD', kind: 'Industrial defence', area: 'harrow-industrial-zone',
    story: 'Harrow traffic control has raiders on the long-range plot, closing on the refinery perimeter from several bearings. '
      + 'The station has no guns of its own. You are the only armed ship in the zone.',
    objectives: [
      'Deploy from the defence station in front of the spine',
      'Intercept each raid before it reaches the station',
      'Survive four escalating waves',
      'Keep refinery integrity above zero',
    ],
    threats: 'Interceptor drones, fighters, and in later waves heavy bombers that ignore you and go for the station.',
    deploy: { name: 'DEFENCE STATION', pos: [60, 120], face: [60, 0] },
    integrity: 130,           // refinery integrity points (shown as a percentage)
    waveBreak: 7,
    waves: [
      { name: 'RAIDERS OVER THE TANK FARM', groups: [
        { from: [-340, 150], n: 4, ti: 0, role: 'raid', aim: 'F', shape: 'v', gap: 6 },
      ] },
      { name: 'FIGHTERS FROM THE NORTH', groups: [
        { from: [40, -300], n: 3, ti: 1, role: 'raid', aim: 'D', shape: 'line', gap: 7 },
        { from: [150, -290], n: 3, ti: 0, role: 'escort', shape: 'v', gap: 6 },
      ] },
      { name: 'PINCER: BERTH AND HABITAT', groups: [
        { from: [370, -40], n: 1, ti: 2, role: 'raid', aim: 'A', shape: 'line', gap: 0 },
        { from: [380, 20], n: 2, ti: 1, role: 'escort', shape: 'pair', gap: 8 },
        { from: [-300, 290], n: 1, ti: 2, role: 'raid', aim: 'E', shape: 'line', gap: 0 },
        { from: [-280, 300], n: 2, ti: 0, role: 'raid', aim: 'E', shape: 'pair', gap: 6 },
      ] },
      { name: 'MAIN ASSAULT', groups: [
        { from: [-200, -300], n: 2, ti: 2, role: 'raid', aim: 'C', shape: 'pair', gap: 10 },
        { from: [-240, -280], n: 3, ti: 1, role: 'escort', shape: 'v', gap: 8 },
        { from: [-360, 60], n: 3, ti: 0, role: 'raid', aim: 'F', shape: 'v', gap: 6 },
      ] },
    ],
  },
  {
    id: 'convoy', code: 'OPERATION CONVOY', kind: 'Tanker escort', area: 'harrow-industrial-zone',
    story: 'The skimmer tanker HTV Kessel is leaving the traffic berth fully loaded for the outer transfer point. '
      + 'Raiders have been shadowing the departure lanes. Fly escort until she reaches the transfer buoy.',
    objectives: [
      'Form up on HTV Kessel at the traffic berth',
      'Intercept ambushes along the transfer route',
      'Keep the tanker\'s hull integrity above zero',
      'See the tanker to the transfer buoy',
    ],
    threats: 'Ambushes ahead of, beside and behind the route. Bombers make slow, heavy runs on the tanker.',
    deploy: { name: 'TRAFFIC BERTH', pos: [210, -70], face: [170, -190] },
    tanker: {
      name: 'HTV KESSEL', hull: 100, speed: 4.6, slow: 3.2, length: 30, radius: 4.5,
      route: [[250, -82], [172, -190], [32, -262], [-118, -252], [-252, -170]],
      destination: 'OUTER TRANSFER BUOY',
    },
    ambushes: [
      { at: 70, name: 'INTERCEPTORS AHEAD', groups: [
        { from: [110, -350], n: 4, ti: 0, role: 'raid', aim: 'tanker', shape: 'v', gap: 6 },
      ] },
      { at: 230, name: 'FLANKING ATTACK', groups: [
        { from: [-40, -360], n: 3, ti: 1, role: 'raid', aim: 'tanker', shape: 'line', gap: 7 },
        { from: [120, -110], n: 3, ti: 0, role: 'escort', shape: 'v', gap: 6 },
      ] },
      { at: 380, name: 'BOMBERS ASTERN', groups: [
        { from: [180, -300], n: 2, ti: 2, role: 'raid', aim: 'tanker', shape: 'pair', gap: 9 },
        { from: [200, -320], n: 4, ti: 0, role: 'raid', aim: 'tanker', shape: 'box', gap: 6 },
      ] },
      { at: 500, name: 'LAST AMBUSH AT THE BUOY', groups: [
        { from: [-290, -220], n: 2, ti: 2, role: 'raid', aim: 'tanker', shape: 'pair', gap: 9 },
        { from: [-330, -180], n: 3, ti: 1, role: 'escort', shape: 'line', gap: 7 },
      ] },
    ],
  },
  {
    id: 'intercept', code: 'OPERATION INTERCEPT', kind: 'Hostile interception', area: 'harrow-industrial-zone',
    story: 'Two unidentified groups are running dark through the outer traffic corridor towards Harrow. They answer no hails. '
      + 'Sensors give only a rough position. Find them, identify them, and stop them before they cross the refinery perimeter.',
    objectives: [
      'Head for the sensor contact',
      'Close within 70 u to identify the group',
      'Destroy the group before any ship crosses the perimeter',
      'Find and stop the second contact',
    ],
    threats: 'Mixed groups with bombers at their core. Once identified, escorts break to engage you while the bombers keep going.',
    deploy: { name: 'STAGING POINT', pos: [-50, 361], face: [-50, 0] },
    identify: 70,              // u: a group is identified (and breaks formation) when the player is this close
    sweep: 4,                  // s between sensor sweeps (the contact estimate updates)
    error: [.22, 8, 60],       // estimate error: share of the range, clamped to [8, 60] u
    contacts: [
      { id: 'UNKNOWN-1', at: 0, speed: 4.2, route: [[-270, -250], [90, -300], [160, -150], [118, -60]], aim: 'C',
        members: [{ ti: 2, then: 'raid' }, { ti: 2, then: 'raid' }, { ti: 1, then: 'escort' }, { ti: 1, then: 'escort' }, { ti: 0, then: 'escort' }] },
      { id: 'UNKNOWN-2', after: 18, speed: 4.6, route: [[340, 250], [40, 280], [-170, 190], [-190, 80]], aim: 'F',
        members: [{ ti: 2, then: 'raid' }, { ti: 1, then: 'raid' }, { ti: 0, then: 'escort' }, { ti: 0, then: 'escort' }, { ti: 0, then: 'escort' }, { ti: 1, then: 'escort' }] },
    ],
  },
];

export const missionById = id => MISSIONS.find(m => m.id === id) || null;
