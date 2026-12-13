// World: the Gas Giant Frontier (Phase 2.3c-3, benchmark world). Data only.
//
// A fictional but physically plausible system. The pilot flies in a high orbit over Ithra, a
// tidally locked ocean moon, close in to Vael, a ringed gas giant. The Harrow Refinery shares that
// orbit and processes gas that skimmer tankers bring down from Vael's upper atmosphere.
//
// Conventions:
//   • directions are [heading°, elevation°] on the Sortie sky (heading 0 = −z, clockwise);
//   • celestial sizes are in km and only their ratios matter: the celestial layer draws
//     everything at its true angular size;
//   • regional positions are in scene units (1 u ≈ 10 m) relative to the arena centre: the
//     regional layer draws them scaled down but in their true direction, so that they keep
//     honest parallax;
//   • rates are per second of mission time (sim ticks × 1/60 s). Ambient motion depends only on
//     mission time and the world seed, so a restored mission shows the same world as the live one.
//     Where a real rate would be invisible inside a mission, the rate is the slowest one that still
//     reads as motion, and it says so.
export default {
  id: 'gas-giant-frontier',
  name: 'Gas Giant Frontier',
  version: 1,
  seed: 0x6a17,
  // The world clock starts here (seconds), so that mission second 0 is a composed moment.
  epoch: 5400,

  sun: { heading: 255, elevation: 16, colour: 0xfff1de, intensity: 1.85, angularDeg: .5 },
  // Fill: the sky above is black; below is a sunlit ocean world, so the fill light comes up from below and is blue.
  fill: { sky: 0x2a3446, ground: 0x1d3148, intensity: .78 },
  fog: { colour: 0x070b13, density: .0058 },

  sky: {
    // A tilted galactic band with its warm core, faint dust lanes and one restrained nebula.
    bandPole: [.35, .88, -.32],
    core: [120, -6],
    nebula: [150, 8],
    // Stars, drawn from the distributions of a real night sky (not a catalogue): counts grow
    // about ×2.9 per magnitude, faint stars crowd towards the galactic plane, colours follow the
    // observed share of spectral classes among naked-eye stars.
    stars: { count: { low: 5000, medium: 8000, high: 12000 }, live: { low: 160, medium: 240, high: 320 }, magLimit: 7.2, seed: 1234 },
    galaxies: 14,
  },

  bodies: {
    // Vael: a cold gas giant, about Saturn's size, seen from 3.9 radii; ammonia-cloud cream and
    // ochre belts, blue-grey methane poles.
    vael: {
      kind: 'gasGiant', radiusKm: 60000, distanceKm: 232000, dir: [335, 11],
      pole: [-.28, .94, .2],         // spin axis (world space): it fixes the ring plane and the band tilt
      rotationHours: 10.4,           // real rate: about 1° a minute at the limb
      bandShear: .035,               // differential rotation: equatorial jet vs the poles
      flowRate: .0045,               // turbulence drift along the bands (dramatised: real eddies take days)
      // Storms, placed in the crescent the pilot sees at mission start, clear of the rings' shadow on the south (the lit face spans roughly
      // longitudes 28°–107° then; rotation carries features from the terminator towards the limb).
      // kind: greatOval (a long-lived red anticyclone), whiteOval, barge (dark cyclone), outbreak
      // (a fresh convective storm: bright, ragged, trailing). size in radians of latitude; aspect is
      // east–west over north–south; wake is the length of the turbulent trail in storm radii.
      storms: [
        { kind: 'greatOval', lat: 25, lon: 63, size: .066, aspect: 1.75, spin: .045, wake: 6.5 },
        { kind: 'outbreak', lat: 11, lon: 88, size: .045, aspect: 2.8, spin: -.02, wake: 8, intensity: .9 },
        { kind: 'whiteOval', lat: 41, lon: 96, size: .022, aspect: 1.5, spin: -.07 },
        { kind: 'whiteOval', lat: -40, lon: 97, size: .02, aspect: 1.4, spin: .06 },
        { kind: 'barge', lat: 16, lon: 36, size: .013, aspect: 3.2, spin: .03, intensity: .85 },
        { kind: 'whiteOval', lat: -31, lon: 52, size: .017, aspect: 1.5, spin: .05 },
      ],
      rings: { innerR: 1.24, outerR: 2.25, seed: 4242, gain: 3 },  // gain: exposure of the rings against the planet
    },
    // Ithra: the ocean moon below. Tidally locked to Vael, so Vael stands still in its sky.
    ithra: {
      kind: 'oceanMoon', radiusKm: 4100, altitudeKm: 126, // horizon about 14° below level
      // The ocean world turns slowly beneath the orbit (dramatised: a real orbit at this height would
      // race the surface past at several degrees a second, which would fight the pilot's own motion).
      surfaceDegPerSecond: .006,
      cloudDegPerSecond: .009,
      atmosphereKm: 60,               // drawn extent of the limb (scale height ≈ 8.4 km)
      cloudKm: 7,                     // cloud-deck height: sets how far cloud shadows fall from their clouds
      exposure: 2,                    // display exposure for the moon (its light is computed physically)
      seaLevel: .63,                  // height threshold: about nine-tenths of the surface is ocean
    },
    // Corrin: a small, old, airless moon: grey highlands, darker maria, bright rays.
    corrin: {
      kind: 'rockyMoon', radiusKm: 1500, distanceKm: 70000, dir: [40, 24],
      orbitDegPerSecond: .0035,       // it climbs slowly across the sky over a long mission
      rotationDegPerSecond: .004,
    },
  },

  // Regional layer: infrastructure and traffic, kilometres away.
  regional: {
    refinery: { pos: [-250, -40, -1480], heading: 78, scale: 1 },  // ~15 km out, spine broadside-on to the arena, radiators facing it
    lanes: [
      // Skimmer tankers: up from the refinery towards Vael and back down.
      { id: 'vael-skim', from: 'refinery', toDir: [335, 11], length: 42000, count: 6, periodS: 600, kind: 'tanker' },  // ~1.5 km/s average out to 420 km
      // Short-haul tugs between the refinery and a depot behind the pilot.
      { id: 'depot', from: 'refinery', to: [2600, 120, 3900], count: 3, periodS: 700, kind: 'tug' },          // ~150 m/s; passes ~5 km from the arena
    ],
  },

  // Where missions take place. Data only in this stage: the simulation does not read it yet.
  // Positions are arena units; directions are bearings from the arena centre.
  areas: [
    {
      id: 'harrow-high-orbit', name: 'Harrow High Orbit',
      arena: { soft: 60, hard: 68 },
      landmarks: { refinery: [350, -1.5], vael: [335, 11], corrin: [40, 24] },
      spawnRegions: [
        { id: 'ring-shadow', bearing: 335, spread: 40, range: [40, 52] },
        { id: 'sunward', bearing: 255, spread: 50, range: [40, 52] },
        { id: 'depot-approach', bearing: 145, spread: 35, range: [44, 52] },
      ],
      navPoints: [
        { id: 'refinery-approach', pos: [-20, 0, -52] },
        { id: 'depot-lane', pos: [40, 0, 30] },
      ],
      objectiveSites: [{ id: 'tanker-holding', pos: [-28, 0, -40] }],
      hazards: [],
    },
  ],
};
