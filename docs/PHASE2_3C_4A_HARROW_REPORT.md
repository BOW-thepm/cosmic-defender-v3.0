# Phase 2.3c-4a — Harrow Industrial Zone: first explorable destination

Branch `feature/cosmic-defender-upgrade`, local commit only (not pushed, not deployed; `main` untouched).
Captures are in `docs/phase2_3c_4a/`. Every capture is a frame of the built game, made with
the Sortie flight, camera and cockpit, with the ship placed at the point named.

## 1. Summary

Harrow Refinery is now somewhere you can go. A Sortie can start in **Harrow Industrial Zone**, a
400 u (about 4 km) circle of controlled space round the station. You pick it on the briefing
screen (AREA button) or with `?area=harrow`. The ship starts at a staging point 430 u south of
the station, facing it. From there you can fly:
- in through a lit approach gate;
- down an inspection lane along the spine, sector by sector;
- round the far side to the traffic berth, where tankers dock and tugs work.

The flight model, camera, cockpit and controls (keyboard, mouse, touch and phone) are the same
ones every Sortie uses. Structures that stand up through the combat plane can't be flown through:
the flight model keeps clear of them the same way it keeps clear of the arena edge.

**The zone is a free flight with no hostiles.** No mission is playable here yet. Five operational
points for future missions exist as data only. No objective, marker or score reads them.

The default arena (Harrow High Orbit) is unchanged:
- a Sortie there stores no area id;
- its bounds and spawn rules are the same numbers as before;
- the seeded autopilot fingerprint at tick 1800 is still `e2e86078`;
- Classic is identical: 12 of 12 missions match the baseline.

## 2. The smallest adjustment that makes close approach possible

Before this phase, close approach was impossible for two reasons:
- **The station was out of reach.** It stands 1,480 u from the arena origin, and the flight model
  holds the ship inside 68 u of the origin.
- **It was drawn scaled down.** The regional layer drew it at a reduced scale (about 300 u away
  on screen whatever the true distance). That suits a distant landmark, but not a hull you fly
  alongside.

Two changes, and nothing else, fix this:

1. **Operating areas became data** (`src/data/areas.js`).
   - **What an area holds:** a centre, soft and hard edges, the spawn limit, the leash, whether
     hostiles are sent in, a start point, and keep-out shapes.
   - **The default area:** it carries exactly the old numbers (the arena at the origin, 60/68 u,
     spawn limit 90, leash 95). A Sortie in it stores no area id, and the original code path runs
     unchanged.
   - **The zone:** centred on the refinery, with soft and hard edges at 384 and 400 u.
   - **What did not change:** the station's position and the world layout.
2. **The regional layer's distance function is now exact up close.**
   - Old: `g(d) = 300 + 220·(1 − e^(−d/15000))`.
   - New: `g(d) = min(d, old g(d))`.
   - Below about 305 u the station is drawn at true scale and true position (scale 1). Farther
     away, the view is exactly what it was.
   - Angular size and direction were already exact at any distance, and still are.

The camera's far plane (700 u) is shared with Classic, so it was left alone.

## 3. The installation

`src/data/harrow.js` holds the station's layout as plain data. `src/sortie/world/harrowModel.js`
builds the geometry; it uses three.js only, with no DOM, so the unit tests build it too.
- **Size:** the spine runs about 5.2 km. One model unit is about 10 m, and the ship is about 1 u.
- **Sectors:** six, each with one job, its own paint code, a collar at each end and sign boards
  on both faces.

| Sector | Name | Contents |
|---|---|---|
| A | Receiving & transfer | Gas hub, the transfer ring, three tanker berths (two occupied by parked tankers), floodlights, two transfer booms |
| B | Traffic control | Command block with the station name board and lit windows, masts, the turning approach radar |
| C | Fractionation | Six distillation columns with platforms and pipe racks; the columns vent and their beacons blink |
| D | Process & heat rejection | Pressure-vessel farm in pairs with manifolds, under four upright radiator wings |
| E | Crew habitat | The turning crew drum (windows turn with it), the bearing, the vent stack |
| F | Tank farm | Storage spheres, the flare stack, the tug dock |

**Along the whole spine:**
- a square lattice truss with a pipe bundle;
- crane rails, with a gantry crane that shuttles the length of the spine (10 minutes there and back);
- walkway light strips;
- four collection manifolds round the hub.

**Controlled space:** a rounded-rectangle perimeter of 36 lit buoys, which all blink together.
The buoys sit below the flight plane, so the ship flies over them.

**Navigation (all in the radar and on the zone map):**
- **Approach gate:** two pylons, red to the west and green to the east, each with a strobe.
- **Inspection lane:** marked by edge lights along the arena side of the spine.
- **Docking approach:** on the far side of the station.
- **Tug dock:** aft.
- **Departure corridor:** lights every 40 u, out along the tanker lane.

**Proportions:**
- Columns are 9–11 u in radius and 58–98 u tall. The drum is 22 u in radius. Tankers are about
  32 u long.
- Nothing was scaled up to "read" better. The station's size comes from its true scale next to a
  1 u ship.
- The hull carries a procedural plating shader: panel seams and tone variation from `fwidth`,
  which fade with distance. There are no texture files.

## 4. Operations (all driven by mission time, deterministic)

Everything here is a pure function of the world clock (`epoch + tick/60`). A restored mission
therefore shows exactly the station of the snapshot tick, as S14f checks.

- **Tankers (6, lane "vael-skim", 600 s cycle):**
  - **Departing:** a tanker leaves its berth at a crawl and gathers speed on a smootherstep. It
    flies out along the departure corridor, 420 km to Vael, and back.
  - **Arriving:** an inbound tanker slows the same way.
  - **At the berth:** it then turns round about the vertical axis. A tanker is at the berth for
    about 30 s of every cycle.
  - **No teleporting:** every position comes from one continuous path.
- **Berth tugs (2):** they wait off the ring and meet each tanker over its last approach (phase
  .90–.935). They hold alongside through the turn-round, see it out for the first part of its
  departure, then drift back.
- **Depot tugs (3):** unchanged; they ply their own lane.
- **Moving parts:**
  - the transfer booms reach down to a docked tanker and fold back up when it leaves;
  - the gantry crane runs the spine;
  - the approach radar turns;
  - the crew drum turns.
- **Lights and venting:** column tops, the flare stack and the vent stack puff; aviation beacons,
  gate strobes and buoys blink. All of these lights are shader points, not real-time lights.

## 5. Flying the zone

- **Keep-out shapes:** 11 capsules on the combat plane, one for each structure that crosses it.
  They are listed in `KEEP_OUT`, which covers the radiator wings, the four columns that cross
  the plane, the command block, the flare stack, the traffic berth, the top of the transfer ring
  and the gate pylons.
- **How the flight model treats them** (`keepClear`): it pushes the ship away inside a 6 u soft
  band, and the push grows as the ship closes in. It never lets the ship end a tick inside a
  shape. There is no damage and no bounce, which is the same treatment as the arena edge.
- **Bolts:** a bolt that reaches a structure stops there with a small spark (zone only).
- **Cockpit:**
  - **Radars (DOM radar and the 3D cockpit's radar pages):** in the zone, the range goes from 60 u
    to 120 u. They draw the zone edge, the controlled-space perimeter, the spine, the keep-out
    shapes and the named points.
  - **Mission and navigation pages:** they show a north-up zone map with:
    - the sector abreast of the ship (or "controlled space", or "outside perimeter");
    - the nearest named point and its distance;
    - the distance to the zone edge.
  - **HUD:** the wave readout becomes "HARROW INDUSTRIAL ZONE / FREE FLIGHT".
  - **Messages:** the launch banner says "FREE FLIGHT · NO HOSTILES". Crossing a sector boundary
    flashes "HARROW · SECTOR C · FRACTIONATION", and crossing the perimeter says so.

The two keep-out fixes that the slicing test found (§8) are in this commit:
- **Top of the transfer ring:** it comes to 1.4 u under the plane, so it got its own shape.
- **One column's feed line:** it ran through the plane, so it was lowered.

## 6. Operational points (data only)

`OPERATIONS` in `src/data/harrow.js` has five entries, each with `status: 'planned'`:

| Entry | What it holds |
|---|---|
| Refinery defence | Hold area on the arena side of the spine |
| Tanker escort | Meeting point at the docking approach, plus a segment of the departure lane |
| Hostile interception | Crossing line from the perimeter to the tank farm |
| Industrial reconnaissance | Seven waypoints along the inspection lane and round the far side |
| Equipment recovery | A drift area by the tank farm |

The unit test checks that every point lies inside the zone and outside every structure.
**None of these is a mission:** there are no objectives, markers, scoring or briefing for them.
They are positions for a later phase to build on.

## 7. Captures (`docs/phase2_3c_4a/`)

All 1280×720 at high quality unless noted. The world-only views have the cockpit frame off; the
cockpit and phone views use the normal cockpit.

| File | View |
|---|---|
| `01-distance-from-arena.jpg` | Harrow seen from the original combat arena, 15 km away |
| `01b-distance-zone-edge.jpg` | The whole station from the zone's edge, with Vael and the rings behind |
| `02-approach-staging.jpg` | From the staging point where a zone Sortie starts |
| `02b-approach-gate.jpg` | At the approach gate (red and green pylons) |
| `03-alongside-fractionation.jpg` | On the inspection lane by the distillation columns, command block and transfer ring ahead |
| `03b-alongside-habitat.jpg` | Alongside the crew drum and the tank farm |
| `04-docking-approach.jpg` | A tanker on final approach with a berth tug alongside |
| `04b-docked-transfer.jpg` | A tanker docked at the traffic berth, booms down, tugs alongside |
| `04c-departure.jpg` | A tanker leaving along the departure corridor |
| `05-perimeter-tankfarm.jpg` | Outside the perimeter by the tank farm: buoys and the flare stack |
| `05b-perimeter-north.jpg` | The far (north) side of the station from beyond the perimeter |
| `06-planetary.jpg` | The station against Ithra, Vael and the rings |
| `07-cockpit.jpg` | The full 3D cockpit inside the zone, with the launch banner (this ship's panel carries the radar page, not the zone map) |
| `07b-phone-landscape.jpg` | Phone landscape, 844×390 at 2×, medium quality |
| `07c-phone-portrait.jpg` | Phone portrait, 390×844 at 2×, medium quality |
| `07d-cockpit-zeus-zonemap.jpg` | Zeus cockpit (2×) on the inspection lane: the mission page shows the zone map, "Sector D · Process & heat rejection", the nearest named point and the distance to the zone edge |
| `07e-cockpit-seraph-nav.jpg` | Seraph cockpit (2×) at the approach gate: the navigation page shows the zone map, heading and "Approach gate 36u" |

## 8. Validation

**Unit tests (`npm test`): 135 of 135 pass, including six new ones in `tests/unit/harrow.test.js`:**

- **Geometry against keep-outs.** The test slices every hull, glass and drum triangle at the
  combat plane ±2.5 u. Every point where structure meets that slab must lie inside a keep-out
  shape, 1.5 u deep. It checks the same for the moving parts over their whole travel:
  - the dish at 16 angles;
  - the crane every 10 u along the spine;
  - both booms folded, half out and fully out.

  The perimeter buoys must stay below the slab. This test is what found the ring top and the
  feed line.
- **Layout coherence:** the frame round-trips, the sectors tile the spine, and every named and
  operational point is in the zone and clear of structures.
- **Flight:** the ship flies straight at all 11 shapes, from rest, 40 u off. It reaches each one
  (within 1 u of its surface) and is never inside one. Full thrust outwards for 60 s stays inside
  the 400 u edge. There is no damage and no hostiles.
- **Bolts:** bolts fired at a column stop at the column.
- **Determinism and restore:** two runs of the zone are identical. A snapshot keeps the area, and
  restoring it mid-flight and continuing gives the same hash.
- **Default arena:** no `area` field is stored, and the bounds are the same numbers as before.

**`node tests/e2e/sortie.mjs`: 53 of 53 pass,** including the new S14 group:

| Check | Result |
|---|---|
| S14a | `?area=harrow` selects the zone; the briefing says "free flight, no hostiles"; the AREA button switches to the arena and back |
| S14b | Zone launch at the staging point; HUD shows FREE FLIGHT; no hostiles |
| S14c | Flying at each of the 11 structures: 0 breaches; the refinery is drawn at scale 1 up close |
| S14d | Flying the inspection lane calls out sectors A, B, C, D, E, F in order |
| S14e | Zone edge holds: at most 400.00 u |
| S14f | Restore in the zone: area, simulation hash and station traffic all match |
| S14g | Zone world-only views: worst 29 calls, 17.4k triangles |
| S13e | Seeded autopilot fingerprint at tick 1800: **`e2e86078`** (unchanged) |
| S13a | Updated so the berth tugs are counted separately: still 9 lane ships, plus 2 berth tugs |

**Regression (each suite run on its own, after the final code):**

| Suite | Result |
|---|---|
| `node tests/e2e/classicHash.mjs` | 12/12 Classic missions identical to the pre-2.2 baseline |
| `node tests/e2e/cockpit.mjs` | 36/36 |
| `node tests/e2e/phone.mjs` (phone controller over the local relay) | 46/46 |
| `node tests/e2e/offline.mjs` (service worker) | 6/6 |
| `node tests/e2e/restore.mjs` | 7/7 |
| `node tests/e2e/edges.mjs` | all pass |
| `node tests/e2e/vessels.mjs` | 13/13 |
| `node tests/e2e/visual.mjs` | 5/5 |
| `npm run qa` | 65 pass, 0 fail |

A first combined run of these suites was disturbed when the cockpit suite's browser was closed
(C11–C15 "browser has been closed"). I was running capture jobs on the same machine at the
time. Rerun alone, the cockpit suite passed 36/36.

## 9. Performance (Budget B)

| Measure | Stage 1 refinement | This phase | Budget |
|---|---|---|---|
| Regional layer draw calls | 9 | 15 | — |
| Refinery triangles | — | 12.0k (incl. 36 buoys), plus traffic 2.6k | — |
| Worst world-only view in the arena, S13b (low / high) | 24 calls, 13.5k / 15.0k tris | 29 calls, 17.4k / 18.9k tris | 40 calls, 20k tris |
| Worst world-only view in the zone, S14g | — | 29 calls, 17.4k tris | 40 calls, 20k tris |
| Whole Sortie view with cockpit, S9 | 30 calls, 15.7k tris | 35 calls, 19.6k tris | 120 calls, 30k tris |
| World GPU textures, S13b (low / high) | 9.4 / 29.8 MB | 9.4 / 29.8 MB | 16 / 32 MB |
| Main-thread bake | — | 9.7 / 11.3 ms | 250 ms |

**Where the extra cost comes from:**
- the new sign-atlas texture (1024×512, single channel, about 0.7 MB with mipmaps; it is not a
  celestial bake, so the S13b texture budget does not count it);
- the moving parts: crane, dish, instanced booms and instanced buoys;
- the berth tugs.

**What did not change:**
- Every light is a point in the existing light shader; no real-time light was added.
- The quality tiers work as before: phone captures run at medium.

**Headroom:**
- The arena's worst world-only view is the tightest margin: 18.9k of 20k triangles on high.
- Anything more on the station should go through a LOD tier rather than more always-on geometry.

## 10. Limits and honest notes

- **No missions:** this is a free flight. Operational points are data; nothing is scored or
  tracked.
- **Flat flight:** the ship flies in the combat plane (y = 0), as every Sortie does. The station
  is three-dimensional around that plane, with structures above and below; you can't climb or
  dive to them. A vertical axis would be a change to the flight model, so it is not done here.
- **Keep-outs are hand-made capsules.** The slicing test proves they cover the structure, but
  they are conservative in places (the command block and berth shapes are generous).
- **Callouts:** sector callouts come from the ship's position along the spine, inside the
  perimeter.
- **Distance views:** beyond about 305 u from the station, the regional layer still draws it
  closer and smaller, with exact direction and angular size. At the staging point it is drawn at
  scale 0.83. Its parallax against nearby objects is therefore slightly less than true until you
  are within about 305 u.
- **Tankers and the plane:** tankers are not keep-out shapes. A probe of the docking cycle
  (240 samples over a full 600 s cycle) found that tankers come within 4 u of the plane only at
  the berth: model y 42.4, z −24.5, inside the traffic-berth shape. Elsewhere they are above the
  plane: on departure they climb, and an arriving tanker is still about 31 u above it 165 u out.
  Berth tugs never came within 4 u of the plane. Moving ships are not collision objects; that
  would belong with escort missions.
- **Briefing ship choice:** it still comes from the Hangar or `?ship=`, as before.
- **Plating:** the plating shader reads as tiled panels on the white columns up close. It is
  subtle at a distance; a later art pass could tune it per part.

## 11. Files

**New:**
- `src/data/areas.js`
- `src/data/harrow.js`
- `src/sortie/areaMap.js`
- `src/sortie/world/harrowModel.js`
- `tests/unit/harrow.test.js`

**Changed:**

| File | Change |
|---|---|
| `src/sim/sortie/flight.js` | Area-aware edges and keep-outs; the default path is verbatim |
| `src/sim/sortie/mission.js` | Area start; hostiles per area; bolts stopped by structures |
| `src/sortie/world/regional.js` | Exact near-field scale; the station, its moving parts, berth tugs and plating |
| `src/sortie/environment.js` | Grid and boundary beacons follow the area |
| `src/sortie/world/index.js` | Area QA |
| `src/sortie/boot.js` | Area choice, `?area=`, QA hook |
| `src/sortie/cockpit.js` | Radar, HUD and callouts |
| `src/sortie/cockpit3d/displays.js` | Radar pages and zone map |
| `src/sortie/present.js` | Bolt spark |
| `tests/e2e/sortie.mjs` | S14; S13a count |

**No new dependencies, assets, services or infrastructure.** All geometry, shaders and textures
are procedural.
