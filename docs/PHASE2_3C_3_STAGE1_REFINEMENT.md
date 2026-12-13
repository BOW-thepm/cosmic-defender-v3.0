# Phase 2.3c-3, Stage 1 refinement: Gas Giant Frontier, visual realism

**Status:** built locally on `feature/cosmic-defender-upgrade`, on top of `e30ba08`. Not pushed, not deployed.

**Scope:** Sortie world only. Five source files change. Classic, the simulation, the ships, the cockpit, the controls, the phone controller, snapshots, the service worker and Three.js r128 are unchanged.

**Assets:** none were added. Everything is procedural: shaders, one-time GPU bakes and generated geometry. `docs/ASSET_CREDITS.md` needs no change.

**Captures:** `docs/phase2_3c_3_refinement/`; see §5.

**Number labels:** every number is **measured** in headless Chromium with SwiftShader (software GL), unless it is marked otherwise.

---

## 1. What changed

### A. Vael and its rings (`bakes.js`, `celestial.js`, world data)

**Bands**
- A seeded band table (512 latitudes) gives the colour and the jet strength of each latitude.
- The zones and belts differ in width and tone, and they narrow towards the poles.
- The north and south hemispheres differ.
- The equatorial zone is warmer and darker than its neighbours.

**Turbulence**
- Six advection passes at falling scale carry each point across and along the jets.
- Wherever the jets shear, features are drawn out into filaments.
- Inside each band there is slow swell, fine streaking, and mottling in the turbulent belts.
- Blue-grey festoons trail off the edges of the equatorial zone.
- Polar methane haze lowers contrast at high latitudes.

**Storms**
Six named systems, each with its own shape, are now part of the bands:

| Storm | Description |
|---|---|
| Great oval | Spiral lanes and a pale collar, with a turbulent wake downstream |
| Convective outbreak | Long and bright |
| Two white ovals | — |
| Small white oval | — |
| Dark barge | — |

- The bands part around each storm and churn in its wake.
- Strings of small white ovals and dark barges fill two belts.
- The storms turn slowly with mission time through a flow-map cross-fade (24 s cycle), so they rotate without winding up.

**Light**
- Minnaert-style limb darkening.
- A warm, soft terminator.
- An upper-haze veil at the limb.
- The rings now cast a shadow on the planet, with the optical depth taken from the ring profile.

**Rings**
- The rings are lit with a physical single-scattering slab: reflection on the sunlit face and diffuse transmission through the unlit face. From the arena we see the unlit face, as the geometry requires.
- A multiple-scattering term, a dust forward-scattering lobe, planetshine, and a soft planet shadow are added.
- The radial profile (2048 samples) has these structures:
  - a C ring with plateaus;
  - a dense, grainy B ring;
  - the Cassini division with ringlets;
  - an A ring with density waves, two gaps and a sharp outer edge;
  - an F ringlet.

**Preserved:** Vael's position, scale (30°), spin axis and ring orientation.

### B. Ithra (`bakes.js`, `celestial.js`)

**Surface and cloud data**
- One packed bake holds the surface and the clouds: coast height, sea state or ice, low cloud, and cirrus.
- The part of Ithra the pilot can see has its own high-resolution **gnomonic patch** (1024², about 5 km per texel, ±32°).
- The surface and the clouds each have their own patch centre, because they drift at different rates.
- A small global map (256×128) is the fallback beyond the patch. The pilot's 14° horizon never reaches it.

**Ocean**
- Deep blue, tinted by depth.
- Mesoscale eddies and current filaments add large-scale variation.
- Wind-roughened and calm water alternate.
- Island arcs and sea ice break up the surface.

**Clouds**
- A convergence band and clear subtropics.
- Mid-latitude cyclones with spiral arms and trailing fronts.
- Stratocumulus decks with closed and open cells.
- Fair-weather cumulus and jet-aligned cirrus.
- Cloud shadows fall on the sea, offset towards the sun by the cloud height.

**Light**
- Computed in linear light with a filmic exposure.
- Rayleigh and aerosol extinction along the true airmass.
- The sunglint uses Cox–Munk/Beckmann slope statistics with gusts. It is a streaky, elongated glint, not a blob.
- The limb is a thin scattering shell integrated along the tangent path, so the horizon reads as the edge of a large sphere.
- The terminator is soft.
- Blue glow was reduced, not added.

### C. Refinery and traffic (`regional.js`)

**Silhouette**
- A lattice spine about 4.6 km long (the whole station is 5.2 km) with a pipe bundle.
- A forward receiving hub and a rotating transfer ring with three berths. Two berths hold docked tankers; one is for traffic.
- A command block with masts and a dish.
- Six distillation columns with platforms and pipe racks.
- A pressure-vessel farm and storage spheres.
- Four upright radiator wings.
- A crew drum with windows.
- Two flare stacks and a tug dock.

**Lights and venting**
- Six light kinds: running, beacon, flood, window, engine and chase lights.
- 18-particle vents at the stacks.

**Ships**
- Tankers have a longer tank-train silhouette.
- Tugs are blunter and compact.

**Traffic**
Each ship follows its lane from a berth, in four phases:
1. out;
2. a pause at the far end;
3. back;
4. a pause at the berth with a 180° turn.

- Engines light only under thrust.
- Lanes bend gently, and their periods are 600 s and 700 s.
- Nothing moves at random.

**Preserved:** the refinery's size, distance (15 km) and true parallax (S13c).

### D. Asteroids (`asteroids.js`)

**Shapes**
- Six shapes built from lobes, fracture cuts, nine craters and ridged noise.
- Rank sets the shape: the two largest rocks use the big shape, and the smaller rocks use the smaller shapes.

**Surface**
- Per-pixel bump mapping from a procedural height: craters and grit. Its amplitude scales with each rock's size.
- Dark albedo with variation.
- About 20% of the rocks are icy and lighter (a per-instance attribute).
- The low tier keeps plain shading.

**Rotation**
- Slow and varied, driven by mission time.

**Preserved:** the arrangement and the placement sequence (seed 777). There are no gameplay collisions.

Because the ice flag draws from the same seeded stream, the spin axes and spin rates of later rocks differ from Stage 1. The positions do not.

## 2. Measurements

| Measure | Low | High | Limit | Stage 1 |
|---|---|---|---|---|
| World GPU textures (bakes + sky cube), S13b | 9.4 MB | 29.8 MB | 16 / 32 MB | 12.0 / 30.2 MB |
| Worst world-only view (8 headings) | 24 calls, 13.5k tris | 24 calls, 15.0k tris | 40 calls, 20k tris | 22 calls, 10.2k tris |
| Whole Sortie view, S9 | — | 30 calls, 15.7k tris | 120 calls, 30k tris | — |
| Bake, main-thread time, S13b | 16 ms | 13 ms | 250 ms | 89 / 104 ms |
| Bake, total including GPU fill (SwiftShader, synced) | ≤ 1.39 s | 2.07 s | — | 0.75 / 1.88 s |
| Refinery | 8.4k tris, 66 lights (vertex-shaded points) | | | 5.1k tris |
| Traffic (6 tankers, 3 tugs) | 2.4k tris | | | 1.3k tris |
| Asteroids (30 on high) | 3.7k tris | | | 3.4k tris |
| New real-time lights | 0 | | | |
| Download added | 0 bytes of assets | | | |

**How bake time is measured.** The first suite run failed S13b at 243 / 289 ms main-thread time, with results varying from run to run. A synced per-bake breakdown found two causes:
- each large bake shader compiled separately;
- each compile's link-status check waited until every bake queued before it had finished filling.

**What changed:**
- The two Ithra bakes now share one program.
- Every bake program is compiled before any bake is drawn.
- The costly cloud cells (Worley noise, cumulus), the festoons and the storm terms are evaluated only where they can show.
- Corrin's bake is 256×128. Corrin is about 40 px across, and its relief step was adjusted to match.
- Ithra's patch is 768² on the low tier.

**The S13b figure only measures main-thread blocking.** Stage 1's 89 / 104 ms worked the same way. The GPU fill itself still runs once, during the first frames. The second-to-last row gives the true synced cost for both versions, measured identically.
- **High tier:** total GPU work rose by about 10% over Stage 1.
- **Low tier:** the 1.39 s was measured before the patch was reduced to 768², so it is an upper bound.

**Estimate:** on real GPUs these one-time fills are one to two orders of magnitude faster than in SwiftShader. This has not been checked on a device.

## 3. Checks run (focused)

| Check | Result |
|---|---|
| `npm run build` | Builds |
| `node tests/e2e/sortie.mjs` | **46/46** on the final code. S13b passed at 16 / 13 ms; the earlier failures are explained in §2. |
| `node tests/e2e/classicHash.mjs` | **12/12** Classic missions identical to the pre-2.2 baseline. Run before and after the final bake changes. |
| S13d (ambient motion restores exactly) | Passes. `celestial.now` now reports `swirl` instead of `storm0`. |
| S13e (seeded autopilot fingerprint at tick 1800) | **`e2e86078`**, unchanged |
| S0 (page errors) | None |

**Flaky test.** S2e ("Space fires") failed once in four runs. A single Space tap right after a mouse burst can fall inside the fire cooldown. No input code changed, and the test passed in the other runs.

Following the brief, no other suites were run.

## 4. Remaining work and known limits

- **Asteroids:** the rocks read as dark, cratered stone. On the shadow side they are close to black, which is physically right but low in contrast.
- **Corrin:** `celestialInfo().bodies.corrin.dir` reports `[40, 24]`, but at mission start Corrin is drawn near heading 40°, elevation 5°. The Stage 1 close-up was aimed by the reported value and showed empty sky. The report field should be checked: it may give the direction at another time.
- **Refinery:** not a defect. The refinery's lights are vertex-shaded points, not light sources. Industrial glow on nearby hulls would need a cheap emissive or decal pass later.
- **Bake cost on devices:** measure the first-frame hitch on a low-end phone. If it is noticeable, the bakes could be spread over a few frames behind the briefing screen.
- **Licensed imagery:** unchanged from Stage 1, item 7.

## 5. Captures (`docs/phase2_3c_3_refinement/`)

| File | What it shows |
|---|---|
| `heading-000 … heading-315` | The full circle from the arena centre (desktop, high tier, cockpit off) |
| `closeup-vael-before-after` | Bands, storms, terminator and ring shadow (left: Stage 1; right: now) |
| `closeup-ring-before-after` | The unlit face of the rings: structure, colour, planet shadow |
| `closeup-ithra-before-after`, `closeup-horizon-before-after` | Ocean, clouds, sunglint, limb |
| `closeup-refinery-before` / `-after` | The refinery silhouette (the after view is wider, to show the whole station) |
| `closeup-rocks-before` / `-after` | Asteroid shapes, craters, rock and ice |
| `closeup-corrin` | Corrin at 4° FOV, from the 256×128 bake |
| `refinery-centre`, `time-t0 / t2min / t6min` | Parallax view; the same view at three world times |
| `cockpit-335`, `phone-portrait-340`, `combat-vael` | In context: cockpit, phone portrait, combat |

The captures were made with scratch scripts that are not in the repository: `capture.mjs`, and `zoom.mjs` for the narrow-FOV views.
