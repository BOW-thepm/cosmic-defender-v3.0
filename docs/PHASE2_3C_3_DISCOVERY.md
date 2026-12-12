# Phase 2.3c-3 Discovery (revised): World Architecture for a Photorealistic, Multi-World Simulator

**Status:** discovery and architecture only. No source code, assets, gameplay, Classic,
simulation or controller code has been changed. Baseline `3bc648b`, plus the first
version of this report (`ad47d47`). No push, no deployment, `main` untouched.

This revision replaces the first version. It follows the Revised World Development
Directive and its decisions D2–D7.

**Measured vs. estimated.** **Measured** means taken in this repository, or reported
by you from the iPhone XR. **Estimate** means arithmetic or experience not yet
checked on the device. Each number is tagged.

---

## 0. Summary

1. **First benchmark world: the Gas Giant Frontier.** It is a fictional
   but astronomically believable system:
   - a ringed gas giant;
   - an ocean moon whose horizon fills the lower sky;
   - a cratered outer moon;
   - an industrial gas-skimming refinery.

   It builds directly on what 2.3c-1 and 2.3c-2 delivered (one sky, one sun,
   camera-locked bodies). It also puts all of priorities 2–4 into one place:
   celestial bodies, environmental life, and infrastructure.

2. **The world is defined as data, not code.** The architecture is a `WorldDef`
   (what exists), `OperationalArea`s (where in that world you fly) and
   `MissionDef`s (what happens there). All three are plain data that one shared
   renderer and one shared mission director read.

3. **Three spatial layers** produce scale and depth without huge geometry:
   - **local:** combat space, real parallax;
   - **regional:** stations, capital ships and traffic at true-looking distances,
     rendered at reduced scale;
   - **celestial:** sky, planets and moons at infinity, baked or camera-locked.

4. **One rule protects determinism.**
   - Anything that can affect play lives in the simulation, seeded and snapshotted.
   - Everything else is a pure function of mission time and the world's seed, so
     restore and replay show the same sky.
   - The fingerprint `489dca86` is untouched until the mission director phase
     deliberately adds new mission types. Even then, the current endless mode
     stays bit-identical as "Survival".

5. **Offline is kept, but startup is not burdened.**
   - The app shell stays precached exactly as today.
   - Each world ships as a versioned **world pack** in its own cache, installed
     on demand or in the background.
   - A small low-tier **proxy set** for every world sits in the shell, so any
     world can always launch offline.

6. **Budget recommendation: "Balanced".**

   | Budget | Size |
   |---|---|
   | Shell added | ≤ 1.5 MB |
   | Each world pack (medium tier) | 6–9 MB |
   | GPU texture memory for the world layer | ≤ 32 MB |

   Three alternatives are compared in §8.

7. **Licensing is mostly unverified.** Licence verification was mostly blocked by
   the network (§7.3). Two licences were confirmed from primary sources. No asset
   is approved for use yet.

---

## 1. What the experience should feel like

The technologies only matter for what the player experiences. The target, in words:

> You launch from the refinery's hangar. Below you, a blue-grey ocean moon
> curves away, its storm bands slowly turning and its terminator line crossing
> a cloud front. Above, the gas giant fills a third of the sky. Its bands are
> sheared by real differential rotation, and its rings cast a thin shadow
> across its face. The sun is low and hard and warm. Everything, including your
> hull, the refinery's pipework and the enemy fighters, is lit from that one
> direction and goes dark on the far side.
>
> Tankers ride a traffic lane between the refinery and a distant depot. Their
> running lights blink at an honest distance that you could never fly to in
> this mission, but they move, so the world is clearly not a painting. Ice and
> rock drift through the arena edge and tumble; some of it is in your way.
>
> The mission starts: a convoy is inbound and pirates are moving out of the
> ring shadow. The convoy, the threat and the place make one scene, not an
> arena with a wallpaper.

What prevents the "disconnected procedural objects against a background"
look, and the technique for each:

| Property | What makes it believable | Technique (§4–§6) |
|---|---|---|
| **One light** | Same sun direction, colour and intensity on bodies, sky, hulls, stations and reflections | 2.3c-2 already does this; extended to every world through `WorldDef.sun` |
| **Scale cues** | Haze and colour shift on big things, small apparent motion on far things, clear size references (stations next to ships) | Three spatial layers; atmospheric scattering; regional traffic |
| **Coherent motion** | Everything moves at its own physically plausible rate: planets rotate slowly, moons orbit, traffic follows lanes, debris tumbles | World clock driving motion from mission time |
| **Material truth** | Metal looks like metal, ice like ice, clouds scatter light | PBR materials on everything near; image-based maps on bodies |
| **Real-data texture** | Crater fields, cloud structure and ring profiles taken from real measurements | Licensed NASA/ESA/USGS imagery, recomposed into a fictional system |
| **Interplay** | Shadows between objects (ring on planet, planet on ring, station on itself), eclipses, reflections of the planet in hulls | Analytic shadow terms; reflection cube baked from the actual world |

---

## 2. Master world-design architecture

### 2.1 The hierarchy

```
Universe
 └─ World (WorldDef)              e.g. Gas Giant Frontier
     ├─ Star system layout         sun, bodies, orbits, rings, belts
     ├─ Sky                        stars, nebula, galaxies, dust lanes
     ├─ Infrastructure             stations, depots, beacons, traffic lanes
     ├─ Ambient activity           traffic, storms, debris drift, aurora, flares
     ├─ Hazards (catalogue)        debris fields, radiation belts, storm cells, ring plane
     ├─ Asset manifest             world pack contents per tier
     └─ Operational areas (OperationalArea)   e.g. "Refinery High Orbit"
         ├─ Viewpoint in the system (where the camera sits relative to the bodies)
         ├─ Local layout           arena radius, anchors, landmarks, hazard instances
         ├─ Named anchors          spawn regions, nav points, objective sites
         └─ Missions (MissionDef)  e.g. "Convoy Inbound"
             └─ Phases → objectives, waves, triggers, success/fail
```

A **world** is a place with one physical layout and one identity. An
**operational area** is a specific location in that world where missions are
flown. Moving between areas changes your viewpoint, so the same gas giant appears
larger, smaller or at a different phase, consistently. A **mission** is a
structured piece of play inside an area.

This lets one world host many missions in several locations without redesign. It
also makes later exploration natural: travelling between areas is travel inside
one coherent system.

### 2.2 The three spatial layers

The Sortie arena is 60–68 units across (ARENA SOFT 60 / HARD 68, measured), with
the camera far plane at 700. Real orbital scales are millions of times larger. Scale
is therefore built in layers, as flight simulators and space games do:

| Layer | Contents | Distance | How it is drawn | Parallax |
|---|---|---|---|---|
| **Local** | Player, enemies, bolts, objective entities (convoy, pods, station modules within reach), near debris, hazards | 0–170 units | Normal scene, sim coordinates | Full |
| **Regional** | Refinery superstructure, depots, capital ships, traffic lanes, distant debris shells | Appears 1–50 km away | Separate scaled scene rendered first (about 1:100), depth cleared, then the local scene | Small but real: this is what makes the world feel big |
| **Celestial** | Sky (stars, nebula, galaxies), sun, planets, moons, rings | Effectively infinite | Sky baked into a cube (2.3c-1); bodies camera-locked, with rotation, phase and shadows from the world clock | None (correct for real space) |

The **regional layer** is the main new idea. Without it, there are only two choices:
- something is close enough to fly into, so it is small;
- it is painted on the sky, so it is flat.

With it, a refinery can read as kilometres long and shift slightly as you turn and
fly, at the cost of a few draw calls. In Three r128 this is a second scene and camera
sharing the same orientation, with position scaled down. It uses no new dependency.

### 2.3 What belongs in the simulation and what in presentation

This is the boundary that keeps 2.0–2.2's determinism, snapshots and restore
intact.

| Kind | Examples | Where it lives | Rule |
|---|---|---|---|
| **Gameplay-relevant** | Hazard volumes that damage or slow, objective entities with HP, spawn regions, nav points, mission phase state | `src/sim/sortie/` (seeded, in the snapshot) | Same seed + same inputs gives the same mission |
| **Gameplay-visible but non-interactive** | Traffic, planet rotation, moon phase, storm motion, distant flares | Presentation, computed as `f(worldSeed, missionTime)` | Restore at tick N shows the same sky as live play at tick N. No state to snapshot. |
| **Pure decoration** | Dust motes, particle sparkle, cockpit glints | Presentation, free-running | Never read by the sim |

**Consequence:** the snapshot gains only identifiers (`worldId`, `areaId`, `missionId`,
`phase`) plus the state of gameplay objects. It gains no geometry or ambient state.
The existing Sortie stays byte-identical in the "Survival" configuration.

### 2.4 Data-driven worlds

`src/data/worlds/<world>.js` would export a `WorldDef` object. Sketch only, not
implemented:

```js
export default {
  id: 'gas-giant-frontier', version: 1, seed: 0x6a17,
  sun:   { heading: 200, elevation: 16, colour: 0xfff1de, intensity: 1.85, angularSize: 0.53 },
  fill:  { sky: 0x34455e, ground: 0x0b0d12, intensity: 0.78 },
  fog:   { colour: 0x070b13, density: 0.0058 },
  sky:   { stars: { density, magnitudeLimit, seed }, nebula: { palette, layers }, galaxies: [...], band: {...} },
  bodies: [
    { id: 'kharon', kind: 'gasGiant', radiusKm: 61000, orbit: null, rotationHours: 10.6,
      bands: 'pack:kharon-bands', storms: [...], rings: { inner, outer, profile: 'pack:ring-profile', tilt } },
    { id: 'thalassa', kind: 'oceanMoon', radiusKm: 4100, orbit: { parent: 'kharon', aKm: 670000, periodHours: 85 },
      albedo: 'pack:thalassa-albedo', clouds: 'pack:thalassa-clouds', atmosphere: { rayleigh, mie, heightKm } },
    { id: 'ossa', kind: 'rockyMoon', radiusKm: 1200, orbit: {...}, albedo: 'pack:ossa-albedo', normal: 'pack:ossa-normal' },
  ],
  infrastructure: [ { id: 'refinery', kind: 'skimmerRefinery', layer: 'regional', anchor: {...}, model: 'pack:refinery' }, ... ],
  traffic: [ { lane: ['refinery', 'depot-2'], class: 'tanker', perHour: 40, layer: 'regional' } ],
  hazards: [ { id: 'ring-debris', kind: 'debrisField', damage: ..., drag: ... }, ... ],
  areas: [ 'refinery-high-orbit', 'ring-edge', 'thalassa-terminator' ],
  pack:  { id: 'ggf', tiers: { low: 'shell', medium: 'pack-ggf-m', high: 'pack-ggf-h' } },
};
```

The renderer is a set of **world-agnostic builders**, each reusable across all five
worlds:

| Builder | Job |
|---|---|
| `skyBaker` | Generalises `backdrop.js` |
| `bodyRenderer` | Gas giant, rocky body, ocean world, ice moon; each with atmosphere and shadow terms |
| `ringRenderer` | Planetary rings |
| `beltRenderer` | Asteroid belts and debris |
| `infrastructureRenderer` | Stations, depots, capital ships |
| `trafficSystem` | Ambient traffic on lanes |
| `hazardVisuals` | The visible side of hazards |
| `lightingRig` | Generalises `lighting.js` |

A new world is then mostly a new data file plus its pack, not new engine code.

### 2.5 The five world concepts on this architecture

| World | Celestial | Light | Infrastructure | Life and hazards | Mission flavour |
|---|---|---|---|---|---|
| **Gas Giant Frontier** (benchmark) | Ringed giant, ocean moon, cratered moon | Warm G-type sun, strong ring shadows | Skimmer refinery, tanker lanes, depots | Storm bands, aurora on the giant's night side, ring debris, tanker traffic | Convoy escort, refinery defence, pirate interception |
| **Asteroid Frontier** | Dense belt, a small dim sun, distant giant | Low sun, high contrast, long shadows | Mining rigs, mass drivers, prospector camps | Tumbling rocks, mining blasts, drifting ore | Cargo recovery, survival in the belt, search and rescue |
| **Orbital Civilisation** | Habitable planet with city lights on its night side | Bright, with planet-shine | Rings of stations, elevators, defence platforms, dense traffic | Heavy traffic, shuttles, beacons, patrols | Station defence, strategic facility protection, fleet engagement |
| **Nebula Expanse** | Emission nebula nearby, young hot stars | Blue-white key light, nebula glow as fill | Research outposts, a derelict | Ionised gas lanes, sensor-blinding clouds, lightning-like discharges | Reconnaissance, stealth, boss encounter in the cloud |
| **Lunar Frontier** | Large airless moon close by, its planet in the sky | Hard sunlight, black shadows, earthshine | Surface bases, launch rails, orbital tethers | Micrometeor showers, rail launches | Base defence, interception of surface launches |

The architecture's builders cover every column above. The benchmark world uses the
gas giant, ocean world, rocky moon, ring, infrastructure, traffic and debris builders,
which is most of them.

---

## 3. The photorealistic visual standard

A written bar that every world and asset must meet before it is accepted. Items
marked ✓ can be checked automatically. The rest is reviewed in captures and on your
device at milestones.

### 3.1 Light and shadow
- One key light per world; every lit surface agrees on its direction ✓ (the 2.3c-2 S12 tests generalise).
- No unlit surfaces glowing without a light source: emission only where there is a lamp, an engine, hot metal or city lights.
- Terminators are soft on bodies with atmospheres and hard on airless bodies.
- Rings shadow their planet, and the planet shadows its rings. Large stations self-shadow, via baked AO plus an analytic sun term.
- Exposure is consistent: the sun side is never pure white, and the dark side is never pure black where fill or planet-shine exists.

### 3.2 Scale and depth
- Each scene shows at least one **size reference**: a ship next to a station, or a station against a body.
- Distant objects lose contrast and shift towards the scattering colour. Close objects keep full contrast.
- Apparent motion matches distance: regional objects move slowly, local ones quickly ✓ (screen-space speed per layer can be measured).
- No object sits visibly "on" the sky. Anything with parallax must be in the local or regional layer.

### 3.3 Celestial bodies
- Surfaces come from real data, or from statistically real data such as real crater-size distributions. No visible tiling or noise repetition at the largest on-screen size.
- Atmospheres show a limb glow with the correct colour on the sun side, and reddening at the terminator.
- Motion is at plausible rates: gas-giant bands visibly differential over a long mission; clouds drifting on the ocean moon; moon phase consistent with the sun ✓.

### 3.4 Materials
- Metal, painted metal, glass, ice, rock and cloth/foil are each distinguishable at mission distance.
- Reflections show the actual world: the reflection cube is re-baked from the world's sky and bodies, not a generic studio map.
- No PBR value outside the physically plausible range ✓ (an albedo/metalness lint on materials).

### 3.5 Motion and life
- At any moment at least one non-player thing is visibly moving with purpose: traffic, a storm, a docking light or debris.
- Nothing loops visibly within a mission (period ≥ 10 minutes, or aperiodic).
- Activity never covers the combat read. Enemies and bolts stay the highest-contrast things on screen ✓ (luminance contrast check on enemies vs. background, as in 2.3c-2).

### 3.6 Composition
- From the spawn view of every operational area, the hero objects are framed: horizon, giant and landmark.
- The play read wins in every direction: threats are never lost against a bright body, nebula or ring.

---

## 4. Celestial-body and environmental asset strategy

### 4.1 Principle

The rule is real data for structure, procedural for motion and variety, and baked
for the infinitely far.

| Element | Base | Procedural on top | Why |
|---|---|---|---|
| Gas giant | **Latitude band profile** taken from real Jupiter/Saturn imagery (a 1×512 strip) | Domain-warped flow, storms and vortices; differential rotation by latitude; limb darkening | A static photo cannot animate. Real band colours and widths make it believable. |
| Ocean moon (fictional, D2) | **Recomposed real data**: terrain heights/coastlines from a real body (e.g. Mars topography flooded to a sea level), real-derived cloud textures | Cloud drift, terminator scattering, ocean glint toward the sun | Real structure, but not recognisably Earth or Mars |
| Rocky / cratered moon | **Real crater mosaic** (e.g. lunar or Callisto data), recoloured and rotated so it is not our Moon | Detail normal at high tier | Craters are the hardest thing to fake well |
| Rings | **Real radial profile** (Saturn ring brightness/opacity) | Fine grain, sparkle near the ring plane, shadow terms | Gaps and density changes are what make rings real |
| Atmosphere | — | Analytic single scattering (Rayleigh + Mie) in the body shader, plus a limb shell | Physically based look at a fixed cost, no textures |
| Stars | — | Generated from **real statistics**: magnitude counts, colour–temperature distribution, Milky Way density by galactic latitude | A fictional system cannot use our real constellations. Statistics are facts, not licensed content. |
| Nebulae | **Real imagery** (ESA/Hubble, ESA/Webb, ESO, CC BY 4.0, if verified) as layers in the sky bake | Procedural layers to recompose and extend | D3: prefer genuine imagery |
| Distant galaxies | Real galaxy images (CC BY 4.0, if verified) as small sprites in the bake | Procedural for the many tiny ones | Zero runtime cost |
| Asteroids / debris | A few hero shapes (sculpted procedurally, baked to meshes at build time or load) | Instanced variation, tumble, triplanar detail | Silhouette quality over count (D4) |
| Infrastructure | Modelled meshes with baked AO and trim-sheet textures | Running lights, rotation, docking activity | Industrial, not "satellite", as you asked in 2.3c |

### 4.2 Distance and LOD

Celestial bodies are camera-locked, so their distance never changes inside an area.
LOD therefore works on three axes:
- **Quality tier** (low/medium/high): texture size, shader features and atmosphere steps.
- **Area viewpoint:** each operational area states each body's apparent size, and the pack supplies resolution for the largest one in that world.
- **Travel** (later): transitions between areas animate apparent size, and swap resolution behind a transit effect.

Regional objects use two or three mesh LODs. Local objects follow the existing
budgets.

### 4.3 Resolution targets for the benchmark world (estimates)

| Asset | Low (shell) | Medium (pack) | High (pack) |
|---|---|---|---|
| Ocean-moon albedo + height-derived normal | 1024×512 | 2048×1024 | 4096×2048 (only the visible half) |
| Ocean-moon clouds | 1024×512 | 2048×1024 | 2048×1024 + detail |
| Gas-giant band profile + flow map | 1×512 + 256² | 1×1024 + 512² | 1×2048 + 1024² |
| Cratered moon albedo + normal | 512×256 | 1024×512 | 2048×1024 |
| Ring profile | 1×512 | 1×1024 | 1×2048 |
| Sky cube bake (runtime, no download) | 384 | 512 | 768 (measured: current tiers) |
| Refinery + depot + tanker meshes | proxy boxes | full, 1 trim sheet 1024² | full, 2048² |
| Asteroid hero meshes + detail | 2 shapes | 5 shapes, 512² triplanar | 6 shapes, 1024² |

---

## 5. Environmental life and motion

All of it is driven by a **world clock** (`missionTime`, from the sim's tick counter)
and the world seed, so it is deterministic and restore-safe (§2.3).

| Phenomenon | Rate (fictional, plausible) | Implementation | Cost |
|---|---|---|---|
| Gas-giant rotation and band shear | ~10 h day; bands differ by up to ~3% | Flow-map advection in the body shader by time | ~0 extra calls |
| Storms / vortices | Drift along bands, slow growth | Procedural vortices in the flow map | Shader only |
| Ocean-moon clouds | Drift and evolve | Two-layer cloud texture offsets plus noise | Shader only |
| Moon orbits and phases | Hours to days; visible over a long mission only as slow drift | Body positions from Kepler-lite orbits by time | Per-frame matrix |
| Eclipses / ring-shadow sweeps | Rare, scripted per area | Analytic shadow terms | Shader only |
| Aurora on the giant's night side | Pulses over minutes | Additive limb shell, masked by night side | 1 call |
| Orbital traffic | Tankers every few minutes on lanes, shuttles more often | `trafficSystem`: instanced ships moving along splines in the regional layer, with running lights | 1–3 calls |
| Refinery activity | Rotating sections, flare stacks, docking lights | Animated regional meshes | Within infrastructure calls |
| Drifting debris / asteroids | Slow tumble, slow drift through the area | Instanced, time-driven. Gameplay-relevant pieces are mirrored in the sim. | 1 call per shape |
| Distant engagements (later) | Flashes of a far battle in the regional layer | Sprites | 1 call |

**Living, not decorative:** traffic stops when a mission locks down the lane, the
refinery's lights change when it is under attack, and a hazard's visible
storm is the same storm that hurts you. The world reacts to mission state
through simple flags that the mission director sets (§6.4).

---

## 6. World-specific missions and waves: integration proposal

The mission system is **not implemented** in this phase. This section defines what
the world must offer so that missions can be added later without redesigning
anything.

### 6.1 What the Sortie sim does today (measured from the code)

- **Spawning:** `src/sim/sortie/mission.js` spawns enemies on a ring 40–52 units
  around the player (`SPAWN.MIN/MAX`, clamped to `SPAWN.LIMIT` 90).
- **Waves:** wave size is `min(4 + 2·wave, 24)`.
- **Leash:** enemies turn back past `LEASH` 95.
- **Random streams:** spawning uses the separate spawn stream `rngSpawn`; combat
  uses `G.rng`.
- **Result:** the structure is a single endless mode. There are no objectives,
  zones or phases.

### 6.2 What an operational area provides (data)

| Element | Meaning | Used by |
|---|---|---|
| `arena` | Soft/hard radius and shape for this area (keeps the current 60/68 as default) | Flight |
| `spawnRegions[]` | Named volumes such as "ring shadow", "depot approach" or "behind the refinery", each with a direction and range | Mission director replaces the uniform ring |
| `navPoints[]` | Waypoints for patrol, escort routes and rally points | Objectives, HUD |
| `objectiveSites[]` | Where a defended station module, a cargo pod or a rescue beacon can sit | Objectives |
| `hazardInstances[]` | Debris fields, storm cells and radiation bands with gameplay parameters | Sim |
| `landmarks[]` | Visual anchors (the refinery, the giant), used for HUD bearings and composition | Presentation, HUD |
| `ambientFlags` | Traffic lanes active, refinery alert state | World life (§5) |

### 6.3 What a mission provides (data)

```
MissionDef
  id, areaId, briefing
  phases[]:
    objective: survive | destroy(n) | defend(siteId, hp) | escort(routeId) |
               recover(pods) | rescue(beaconIds) | scan(navIds) | boss(bossId)
    waves[]: { spawnRegion, enemyMix, count, concurrent, delay, trigger }
    triggers: on time / on objective progress / on enemy count / on player position
    success / fail conditions
    worldFlags: e.g. { trafficLane:'off', refineryAlert:true }
```

The ten mission types in the directive map onto these objective types as follows:

| Mission type | Objective type |
|---|---|
| Reconnaissance | `scan` |
| Interception | `destroy` with a time limit |
| Station defence | `defend` |
| Escort | `escort` |
| Search and rescue | `rescue` |
| Cargo recovery | `recover` |
| Survival | `survive` (today's mode) |
| Fleet engagement | `destroy` plus allied regional ships |
| Boss | `boss` |
| Facility protection | `defend` with several sites |

The structure changes phase by phase, not only the enemy count.

### 6.4 The mission director

- It replaces `spawnLogic` with a data-driven director inside `src/sim/sortie/`. It
  uses the same spawn stream and the same fixed step, and records its phase in the
  snapshot.
- Today's behaviour becomes the `survival` MissionDef. The **regression gate**
  is that the Survival mission must reproduce `e2e86078` (headless) and
  `489dca86` (iPhone) exactly.
- New objective entities (convoy ships, pods, station modules) are sim entities
  with ids, like enemies. Their visuals come from the world's builders.
- The director sets `worldFlags`, which the presentation reads (§5).

### 6.5 Campaigns (later)

A campaign is an ordered list of MissionDefs per world, with unlock state. It needs
its own storage record alongside `cd_v3`, never inside the Classic records. It is
not designed here beyond reserving the identifiers.

---

## 7. Assets, sources and licensing

### 7.1 Current pipeline facts (measured)

| Fact | Detail |
|---|---|
| Three.js version | Three r128 |
| Compressed-texture support | `KTX2Loader` and `BasisTextureLoader` ship with it. The Basis transcoder (`basis_transcoder.js`/`.wasm`) sits in `examples/js/libs/basis/`; `zstddec` and `ktx-parse` are in `examples/jsm/libs/`. No new npm dependency is needed. |
| Static assets | There is no `public/` folder. Assets imported through Vite get hashed names in `assets/` and the `immutable` cache header from `vercel.json`. |
| Offline cache | `build/swPlugin.js` precaches every bundle file (except `.map` and `sw.js`) in one all-or-nothing `cache.addAll`, and nothing is cached at runtime. |
| Download today | Sortie preview JS is about 228 KB gzip (main 168 KB), measured on the existing `dist-sortie` build. |
| World layer cost today | 6–14 draw calls, 614–3,768 triangles, 9–10 textures per view (measured, `docs/phase2_3c_2/measurements.json`) |

### 7.2 Production pipeline (proposed, all free and offline-capable)

1. **Source:** download the original from the licensed source and record its URL,
   licence, credit and the date checked in `docs/ASSET_CREDITS.md`.
2. **Recompose:** build-time scripts in `scripts/assets/` (Node, no paid tools) do the
   recolour, flood, crop, re-project, and the normal-from-height step.
3. **Encode:** convert to KTX2 with Basis:
   - UASTC for normals and hero albedo;
   - ETC1S for clouds and profiles.

   The encoder is the free, open-source `basisu` or KTX-Software CLI, run only at
   build time. **D8** asks whether a build-time CLI tool is acceptable.
4. **Output:** the result goes into the world pack's folder with a manifest, its
   hashes and its tier.
5. **Runtime:** `KTX2Loader` transcodes to ASTC or ETC2 according to what the device
   offers.

### 7.3 Licensing status

**Network limitation:**
- **Blocked:** nasa.gov, svs.gsfc.nasa.gov, esa.int, esahubble.org, esawebb.org,
  eso.org, solarsystemscope.com and usgs.gov are all blocked in this session. Direct
  requests were refused by the proxy (HTTP 403), and a second fetch of all nine
  licence pages failed to resolve.
- **Reachable:** GitHub is reachable, so two primary sources could be read there.

| Source | Status | What is known |
|---|---|---|
| NASA 3D Resources (official NASA GitHub, `nasa/NASA-3D-Resources`) | **Partly verified.** README read directly. | Its README states: *"These assets are free and without copyright."* It also directs users to NASA's usage guidelines at nasa.gov, which **could not be read**. Not cleared until those guidelines are checked (logo, endorsement, third-party credits). |
| HYG star database (`astronexus/HYG-Database`, archived; now on Codeberg) | **Verified.** README read directly. | *"licensed under a Creative Commons Attribution-ShareAlike 4.0 International License."* Share-alike would apply to a derived star map. **Recommendation: do not use it.** Generate stars from published statistics instead (§4.1). |
| NASA SVS (CGI Moon Kit, Deep Star Maps), NASA image guidelines | **Unverified** | Not used until checked |
| USGS planetary mosaics | **Unverified** | Not used until checked |
| ESA (esa.int) | **Unverified** | Many ESA images are thought to carry share-alike terms; must be checked per image |
| ESA/Hubble, ESA/Webb, ESO | **Unverified** | Thought to be CC BY 4.0; per-image credit lines would need to be recorded |
| Solar System Scope textures | **Unverified** | Not used until checked |

Per the directive, **no asset is approved** until its terms are read from the
source. To unblock, either:
- you allow those hosts for this session (only you can change network settings), or
- you download the licence pages and the chosen files yourself and give them to me.

Each approved asset gets an entry in `docs/ASSET_CREDITS.md` and a line on an in-game
Credits screen.

**If no imagery can be verified,** the benchmark world can still be built: every
element in §4.1 has a procedural fallback (real statistics, analytic scattering,
procedural craters). It would be a lower ceiling for the moons, and the same for
everything else.

---

## 8. Offline asset-loading strategy

### 8.1 Goals
- **Launch without waiting:** first launch is never blocked by world assets.
- **Every world launches offline:** any world can always be launched offline at some quality.
- **Quality improves automatically:** it rises as assets arrive, without a restart or a hitch.
- **No runtime caching:** the "nothing cached at runtime" rule still holds. Only the build's own hashed files are stored; never API data, pairing credentials or session data.

### 8.2 Design: shell plus world packs

| Cache | Contents | When filled | Size (Balanced) |
|---|---|---|---|
| `cd-shell-<version>` (exists) | Code, UI, Classic, Sortie, and the **low-tier proxy set for every world** | Install, as today (`addAll`, all or nothing) | Today's shell + ≤ 1.5 MB |
| `cd-world-<worldId>-<packHash>` (new) | Medium-tier (and optionally high-tier) assets for one world | (a) idle background install of the benchmark world after the first successful launch; (b) when the player selects a world; (c) a "Download for offline" button per world | 6–9 MB per world |

**How it behaves:**
- **Manifest:** generated at build time, like the precache list today. It lists each
  world pack's files and hashes.
- **Install is atomic:** each pack installs into its own versioned cache with the
  same all-or-nothing rule. A failed download leaves the previous pack or the proxies
  in charge.
- **Load order:** the world loader asks for `pack:` assets and gets the best tier
  that is present. If the pack arrives during a mission, textures upgrade
  between waves or at a phase change. The upgrade never happens mid-fight, and its
  upload is spread over frames (KTX2 transcodes in a worker).
- **Clean-up:** old pack versions are deleted when a new shell activates, as the
  shell does today.
- **Storage check:** `navigator.storage.estimate()` and `persist()` are called before
  background installs, and background installs are skipped on low storage or
  data-saver.

### 8.3 Known risks (unverified on device)
- **Safari eviction:** Safari may clear site storage after a period without use
  unless the app is added to the Home Screen. Proxies in the shell mean a cleared pack
  degrades quality, never availability. **To check when convenient**, not as a test
  cycle.
- **Quota:** quota on iOS is believed to be ample for tens of MB, but this is
  unverified. Packs are sized so that 2–3 worlds fit comfortably.

This is a change to the service-worker strategy and needs your approval (**D9**).

---

## 9. Visual-quality and rendering budget

### 9.1 What we know (measured)

| Measure | Value |
|---|---|
| iPhone XR | 59.5–59.9 fps at DPR 1.25 (low tier), fingerprint `489dca86` |
| World layer today | 6–14 calls, ≤ 3.8k triangles |
| Sortie caps (approved) | ≤ 120 calls, ≤ 30k triangles (D4 keeps 30k) |
| Sky cube render target, by tier (RGBA8 × 6 faces, arithmetic from measured sizes) | 384 → 3.5 MB, 512 → 6.3 MB, 768 → 14.2 MB |

### 9.2 Proposed allocation inside the existing caps (estimates)

| Layer | Draw calls | Triangles | Notes |
|---|---|---|---|
| Celestial (sky, 3 bodies, ring, atmosphere shells, aurora) | 8–10 | 6k | Sphere segments only; detail lives in textures and shaders |
| Regional (refinery, depots, traffic, debris shell) | 8–12 | 8k | Silhouette-first modelling; 2–3 LODs |
| Local environment (asteroids, hazards, dust, grid/beacons) | 8–10 | 6k | 5 hero rock shapes instanced |
| Combat (player, cockpit, enemies, bolts, effects) | existing | existing ≈ 10k | Unchanged |
| **Total** | **≈ 50–60 of 120** | **≈ 30k** | Leaves call headroom for mission entities |

Frame-time target: the new world shading must not cost more than about **2 ms** on
the XR at low tier. That is an estimate. It is checked once at the benchmark
milestone, not continuously.

### 9.3 Download and GPU memory: three alternatives (D7)

GPU figures assume ASTC/ETC2 via KTX2. That is an estimate, because the XR's formats
are not yet probed. Uncompressed fallback would roughly quadruple them.

| | **A. Lean** | **B. Balanced (recommended)** | **C. Premium** |
|---|---|---|---|
| Shell added | ≤ 1 MB | ≤ 1.5 MB | ≤ 2 MB |
| Per-world pack | 2–3 MB (medium only) | 6–9 MB (medium), high +6 MB optional | 15–25 MB (4K hero bodies) |
| GPU textures, world layer | ≤ 16 MB | ≤ 32 MB (low ≤ 16) | ≤ 64 MB, high tier only |
| Hero planet | 2K equirect | 2K, 4K half-sphere at high tier | 4K–8K with detail maps |
| Look | Good at a distance; soft up close | Photographic at mission distance on phones and laptops | Holds up on large desktop screens |
| Risk | Falls short of "photorealistic" | Moderate | Memory pressure on 3 GB phones; long first install |

**Recommendation: B.** A caps the ceiling below the standard in §3. C mainly benefits
large desktop screens and risks Safari memory kills on the XR. With B, C stays
reachable later by adding a high-tier pack without changing the architecture.

### 9.4 The first measurement of the next phase

One small probe, not a test cycle:
- Add the compressed texture formats that Safari offers (`WEBGL_compressed_texture_astc` / `_etc` / `_etc1`) to the existing `perf=1` overlay.
- You read it once on the XR.

If neither ASTC nor ETC2 is offered, budget B must drop to A for the low tier.

---

## 10. Roadmap: towards one complete, exceptional first world

Each step ends with a local commit, focused automated checks and one capture
set. Device validation is consolidated at **M2** and **M4** only, per the directive.

| Step | Content | Exit check |
|---|---|---|
| **3a: Foundations** | `WorldDef`/`OperationalArea` data model; current Sortie expressed as world `legacy-sortie` with no visual change; world clock; three-layer renderer skeleton (regional layer empty); format probe; asset pipeline scripts and `ASSET_CREDITS.md`; pack manifest generation (pack install still off) | Pixel-identical captures; S1–S12 pass; fingerprint unchanged |
| **3b: Celestial bodies** | Gas giant with band profile and flow; ring with shadow terms; ocean moon with clouds and analytic atmosphere; cratered moon; sky bake generalised with statistic-based stars and nebula layers; reflection cube from the world | Visual standard §3.1/3.3 checks; light-direction and contrast tests |
| **M1** | Review captures with you | Your approval of the look |
| **3c: Life and motion** | Rotation, clouds, orbits, aurora, debris tumble driven by the world clock; restore shows an identical sky | Determinism test: restore at tick N gives the same frame as live at N |
| **3d: Infrastructure** | Refinery, depots, tanker traffic in the regional layer; industrial design language; station lighting | Budget check; composition review |
| **3e: Offline world packs** | `cd-world-*` caches, background install, tier upgrade between waves | Offline test suite extended (pack present / absent / evicted) |
| **M2** | **Device milestone:** one session on the XR, OFF/ON/ON/OFF as before | fps, fingerprint, memory |
| **3f: Mission-ready world** | Operational areas with anchors, spawn regions, nav points and hazards in data; mission director with `survival` reproducing the fingerprint; one new mission (e.g. Convoy Inbound) as proof | Fingerprint gate; new mission deterministic |
| **3g: Polish to benchmark** | Composition per area, exposure, final materials, audio hooks (later) | Full visual standard sign-off |
| **M3/M4** | Full regression and device milestone | Benchmark world accepted |

The later worlds then reuse every builder. The expected cost of a new world is
mostly content: its data file, its pack and new hero models.

---

## 11. Decisions needed

| # | Decision | Recommendation |
|---|---|---|
| D1 | Allow NASA/ESA/USGS/ESO/Solar System Scope hosts for this session, or supply licence pages and files yourself | Either; needed before any real imagery is used |
| D7 | Budget alternative A / **B** / C (§9.3) | B |
| D8 | Allow a free, open-source build-time texture encoder CLI (`basisu` or KTX-Software), not a runtime dependency | Yes |
| D9 | Approve the shell + world-pack offline strategy (§8) | Yes |
| D10 | Benchmark world: Gas Giant Frontier with ocean moon, cratered moon and refinery | Yes |
| D11 | Three-layer space (local / regional / celestial) as the scale model | Yes |
| D12 | Determinism rule: ambient motion is a function of mission time; only gameplay objects are snapshotted; Survival must reproduce the fingerprint | Yes |
| D13 | Star field from real statistics instead of a share-alike catalogue | Yes |
| D14 | Start 3a | Your call |

Already decided in the directive: D2 fictional but believable; D3 prefer genuine
imagery; D4 30k triangles; D5 Sortie only, Classic unchanged; D6 preserve offline.
