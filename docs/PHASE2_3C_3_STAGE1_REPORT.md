# Phase 2.3c-3, Stage 1: the Gas Giant Frontier takes shape

**Status:** first implementation stage, built locally on `feature/cosmic-defender-upgrade`. Not pushed, not deployed.

**Scope:** Sortie only. Classic, the ships, the cockpit, the controls, the simulation, the phone controller and `main` are unchanged.

**Captures:** `docs/phase2_3c_3/`, made with the scratch script described in §6.

**Number labels:** **Measured** means taken from the built game in headless Chromium (SwiftShader, software GL). **Estimate** means not yet checked on a device.

---

## 1. What the pilot now sees

The Sortie no longer takes place in front of a backdrop. The pilot flies a high orbit in a single
coherent planetary system:

- **Vael**, a ringed gas giant, fills about 30° of the sky.
  - Its belts and zones are cream, ochre and rust, with blue-grey methane poles.
  - Festoons and eddies form where the bands shear past each other.
  - Four storms turn on themselves; one is a great rust oval with a turbulent wake.
  - Its rings, about 60° across, pass in front of the planet and behind it, and cast their shadow across its face.
  - The planet's own shadow falls across the rings.
  - It is lit from the side, so its terminator cuts across the bands.
- **Ithra**, the ocean moon, lies below. Its horizon curves away 14° below level.
  - Deep ocean, shallow shelves, island arcs and sea ice.
  - Cloud fields: an equatorial band, clear subtropics, mid-latitude storm tracks and cyclone spirals.
  - A sun glint on the water, and haze that thickens towards the limb.
  - A thin blue atmosphere glows edge-on above the horizon.
  - The surface and the clouds drift slowly beneath the orbit, each at its own rate.
- **Corrin**, a small airless moon, shows grey highlands, darker basins and craters at three scales. Its phase matches the sun. It climbs slowly across the sky during a long mission.
- **The Harrow Refinery**, about 4 km long and about 15 km away, sits broadside below Vael.
  - It has twin girder spines, paired pressure vessels (some in hazard paint), clustered storage spheres, dark radiator wings and a command block with lit windows.
  - Docking arms, a slowly turning crew drum, blinking running lights and two flickering flare stacks complete it.
- **Traffic:** six skimmer tankers climb from the refinery towards Vael and come back down. Three tugs ply a lane to a depot behind the pilot. Their engine glows stay visible when the hulls are too far to resolve.
- **Asteroids:** the ring of rocks around the arena keeps its familiar positions. The rocks are now dark, lumpy, cratered bodies (carbon, stony and dirty ice) in six shapes, each tumbling slowly.
- **The sky:**
  - **Stars:** 5,000 (low tier) to 12,000 (high tier), with magnitudes, colours and galactic crowding drawn from real night-sky statistics. The brightest few hundred stay pin-sharp live points.
  - **Background:** a grainy galactic band with dust lanes, one faint nebula, 14 distant galaxies and the sun.
- **One sun lights everything:** sun direction heading 255°, elevation 16°.
  - It drives the planet, the rings, the moons and the ocean glint.
  - It drives the hulls of every ship, the cockpit, the refinery and the rocks.
  - It drives the reflections in the metal, which now show black space above, Ithra's bright horizon below and Vael's half-lit disc.
  - Fill light comes up from the sunlit ocean, so it is blue and from below.

See the captures for each of these, listed in §6.

## 2. Architecture (as approved: D10–D13)

### 2.1 World as data

The world is plain data in `src/data/worlds/gasGiantFrontier.js`, and the renderer is generic:

| Data | What it describes |
|---|---|
| `sun`, `fill`, `fog` | The world's light |
| `sky` | Galactic band, nebula, star statistics, number of galaxies |
| `bodies` | Vael (size, distance, spin axis, rotation, band shear, storms, rings), Ithra (size, altitude, drift rates, atmosphere, sea level), Corrin (size, distance, orbit and spin rates) |
| `regional` | Refinery position and heading; traffic lanes, ship counts and periods |
| `areas` | Operational area `harrow-high-orbit`: arena size, landmarks, spawn regions, navigation points, objective sites, hazards. These are **data only** in this stage: the simulation does not read them yet. |

A second world will be a second data file. The renderer modules do not name this world.

### 2.2 Three spatial layers (D11)

| Layer | Contents | How it is drawn | Parallax |
|---|---|---|---|
| **Celestial** | Sky, Vael, rings, Corrin, Ithra | Each body is **one camera-facing quad** (2 triangles). Its fragment shader intersects the view ray with the true sphere: exact outline at any size, and per-pixel lighting, limb, terminator, atmosphere and shadows from real geometry. The rings are real geometry in km. All of it is drawn at the far plane, before the arena, without depth, back to front. | None (correct at infinity) |
| **Regional** | Refinery, tankers, tugs | An object at true position P is drawn at `cam + (P − cam)·s` and scaled by `s = g(d)/d`, where g squeezes 1–50 km into 300–520 u: inside the far plane, beyond the arena and the rock ring. Direction and angular size are exactly true. | **True**: the refinery shifts 2.24° as the pilot crosses 60 u of arena, as it would at 15 km (measured) |
| **Local** | Arena grid and beacons, dust, asteroids, ships, bolts, effects | Unchanged scene | Full |

### 2.3 World clock (D12)

- **The clock:** world time = epoch + simulation tick × 1/60 s, interpolated between ticks for smooth motion (`src/sortie/world/clock.js`).
- **What it drives:** every ambient motion is a pure function of world time:
  - Vael's rotation, band shear, turbulence drift and storm spin;
  - Corrin's orbit and spin;
  - Ithra's surface and cloud drift;
  - the traffic;
  - the crew drum, running lights and flares;
  - the asteroid tumble.
- **What follows from that:**
  - pausing the mission pauses the world;
  - a restored mission shows the world of its snapshot tick (test S13d);
  - nothing is added to the snapshot;
  - nothing in the world writes to the simulation, so the seeded autopilot fingerprint at tick 1800 is still `e2e86078` (test S13e).

### 2.4 Surfaces baked once, sampled cheaply

- **One-time bake:** each body's surface is painted once at start-up on the GPU into an equirectangular texture (`src/sortie/world/bakes.js`). Every frame then only samples it: two to six texture reads per pixel.
- **What stays live:** storm swirl, band turbulence, cloud drift and rotation are applied at sample time, so the bakes stay static and the motion is free.
- **Seam:** lookups use a seam-free longitude method, so there is no seam line at any distance.
- **Later imagery:** when licensed survey imagery is cleared, a world pack can replace any bake with the same layout, and the body shaders do not change.

### 2.5 Stars from distributions (D13)

`src/sortie/world/stars.js`:
- **Counts:** N(<m) ∝ 10^(0.46 m), truncated at magnitude −1.4.
- **Galactic crowding:** grows with faintness.
- **Colours:** spectral-class shares of naked-eye stars, each at a typical temperature, converted with a black-body fit and kept near white.
- **Result (measured):** 30 stars brighter than magnitude 1 out of 12,000 on high, and 14 out of 5,000 on low, in line with the real sky.

## 3. Measurements (headless, SwiftShader)

| Measure | Low tier | High tier | Target |
|---|---|---|---|
| World GPU textures (bakes + sky cube) | **12.0 MB** | **30.2 MB** | Budget B: ≤ 16 / ≤ 32 MB |
| Surface bakes, one-time | 89 ms | 104 ms | ≤ 250 ms |
| Sky bake incl. star generation, one-time | 70 ms | 91 ms | ≤ 150 ms |
| Worst world-only view (8 headings, no ships) | 22 calls, 9.0k tris | 22 calls, 10.2k tris | ≤ 40 calls, ≤ 20k tris |
| Celestial layer | 4 calls, 486 tris | same | — |
| Regional layer: refinery + 9 ships | ≈ 5.1k + 1.3k tris | same | ≤ 8k |
| Asteroids (30 on high) | 15 rocks | 30 rocks, 3.4k tris | — |
| Additional download | **0 bytes** (no assets; code only) | | ≤ 1.5 MB |
| Seeded autopilot fingerprint, tick 1800 | `e2e86078` | | unchanged |

Before this stage, the world-only views were 6–14 calls and ≤ 3.8k triangles. Combat adds about
10k triangles on top, so the busiest view stays near 20k of the 30k Sortie budget (estimate from
the 2.3b budgets).

**On device (estimate, not measured):** the per-pixel work is two to six texture reads plus
analytic lighting on the pixels the bodies cover. That is far lighter than the fractal noise the
old Classic bodies evaluated every frame. Per the directive, this was not tested on the iPhone in
this stage. It belongs in the next device milestone (M2).

## 4. Files

**New**

| File | What it does |
|---|---|
| `src/data/worlds/gasGiantFrontier.js` | The world as data (sun, sky, bodies, regional layer, operational area) |
| `src/sortie/world/index.js` | Builds and animates the world; QA hook `__CD__.sortie.world()` |
| `src/sortie/world/clock.js` | World time from the simulation tick |
| `src/sortie/world/glsl.js` | Shared shader code (noise, seam-free lookup, far-plane vertex, ray–sphere) |
| `src/sortie/world/bakes.js` | One-time GPU surface bakes: Vael, Ithra, clouds, Corrin; turbulence texture |
| `src/sortie/world/celestial.js` | Vael, rings, Corrin, Ithra: shaders, placement, motion |
| `src/sortie/world/stars.js` | Star generation from astronomical distributions |
| `src/sortie/world/regional.js` | Scaled regional layer: the refinery, tankers, tugs, lights |
| `src/sortie/world/asteroids.js` | Sculpted, tumbling asteroids (same placements as before) |
| `docs/ASSET_CREDITS.md` | Licence register (no external assets used) |

**Changed**

| File | Change |
|---|---|
| `src/sortie/backdrop.js` | Sky from world data; distribution-based stars (baked faint, live bright); galaxies; Classic's bodies hidden on Sortie pages instead of borrowed |
| `src/sortie/lighting.js` | Sun, fill and fog from the world; reflections show the actual world |
| `src/sortie/environment.js` | Old uniform star sphere and flat rocks removed; world built and updated |
| `src/sortie/present.js` | Passes the interpolation fraction to the world clock |
| `src/sortie/boot.js` | QA hook `world` |
| `tests/e2e/sortie.mjs` | S11 measures the world's bodies; S12a counts drawn bodies only; new S13a–e |

**Unchanged and protected:**
- **Classic:** `src/render/scene.js` is unchanged. Classic's bodies are only hidden while a Sortie page is open, and S11d and S12c confirm Classic's backdrop and lighting.
- **Everything under `src/sim/`.**
- **Ships, cockpit, controls, phone controller and relay.**

## 5. Tests

- **New: S13** (world):
  - **S13a:** built as specified.
  - **S13b:** Budget B textures and the triangle and draw-call allocation.
  - **S13c:** true regional direction and parallax.
  - **S13d:** ambient motion restores exactly.
  - **S13e:** simulation fingerprint unchanged.
- **Updated:** S11b now measures the world's bodies; S12a counts only bodies that are drawn.
- **Regression:** results in §7.

## 6. Captures (`docs/phase2_3c_3/`)

| File | What it shows |
|---|---|
| `heading-000 … heading-315` | The full circle from the arena centre (desktop, high tier, cockpit off) |
| `refinery-centre / -near-edge / -far-edge` | The same view from three arena positions: the refinery's true parallax against the fixed sky |
| `time-t0 / -t2min / -t6min` | The same view at three world times: Vael's turbulence and storms, Corrin's climb, Ithra's clouds, the traffic |
| `combat-vael` | Combat read: an enemy fighter against Vael |
| `cockpit-335 / -255` | With the 3D cockpit, towards Vael and towards the sun |
| `phone-portrait-*`, `phone-landscape-*` | Phone, low tier, cockpit on |
| `before-*` | The same views from the baseline (`c000031`) |

## 7. Regression

Full local suite on `195dda6` (headless Chromium, SwiftShader):

| Suite | Result |
|---|---|
| `npm test` (unit) | pass |
| `classicHash.mjs` | 12/12 Classic missions identical to the pre-2.2 baseline |
| `sortie.mjs` | 46/46, including new S13a–e (fingerprint `e2e86078` unchanged) |
| `cockpit.mjs`, `visual.mjs`, `vessels.mjs` | pass |
| `phone.mjs` (controller pairing and protocol) | pass |
| `offline.mjs` | 6/6 |
| `edges.mjs` | pass |
| `npm run qa` | 64 pass, 1 fail: T25f |
| `restore.mjs` | 6/7: T25f |

T25f is the known pre-existing failure. Its Daily-run fixture depends on the date and expects a power-up on the field, and today's seed has none. It exercises Classic only, and no Classic or simulation file changed in this stage.

Draw calls and triangles for every capture are in `docs/phase2_3c_3/shots.json`. Desktop peaks at 25 calls and 10.7k triangles. Phone peaks at 24 calls and 9.3k triangles. All are well inside the Sortie budget of 120 calls and 30k triangles. No page errors occurred in any capture.

## 8. Remaining work towards the complete benchmark world

In the order I propose:

1. **Refinery detail and industrial life.** Add the following:
   - a second LOD, closer berths with docked tankers;
   - pipework, cargo transfer and docking-light sequences;
   - a gas-skimmer intake;
   - floodlights on the hull's dark side;
   - small work craft around it;
   - the refinery reacting to mission state (alert lighting, traffic hold).
2. **Debris and ice formations.** Add:
   - a sparse mid-distance debris shell in the regional layer;
   - an ice-and-dust stream from the rings' edge;
   - a hazard-capable debris field defined in area data.
3. **Celestial refinements:**
   - aurora on Vael's night side;
   - Corrin's shadow transiting Vael;
   - a cloud-shadow offset on Ithra;
   - night-side ocean specular from Vael-shine;
   - a slow eclipse/terminator sweep for long missions;
   - higher-detail Vael bakes on desktop within the budget.
4. **Operational areas.** Add two more areas (e.g. Ring Edge and Ithra Terminator) with their own viewpoint of the same system. The bodies' bearings and sizes follow from the data, so one world gives several distinct places.
5. **Mission integration (data → simulation).** Introduce a mission director that reads the area's spawn regions, navigation points, objective sites and hazards. Today's endless mode becomes the `survival` mission and must reproduce the fingerprint exactly.
6. **World packs and offline (D9).** Add a separate versioned cache for higher-quality textures, installed in the background and swapped only between waves. The current low-tier world needs no download, so it is already fully offline.
7. **Licensed imagery (D1/D3).** Once the NASA/USGS/ESA terms can be read at the source, replace selected bakes (for example the crater mosaic and the ring profile) through the world pack, and record each one in `ASSET_CREDITS.md`.
8. **Device milestone M2.** One focused iPhone XR session: frame rate, fingerprint, memory.

## 9. Decisions for review

- **The look:** do Vael's size (30°), the ring span (60°), the 14° horizon and the 15 km refinery distance give the scale you want? All are single values in the world file.
- **Sun direction:** the sun moved from heading 200° to 255° so that the spawn view frames a half-lit Vael. Keep it?
- **Ambient rates:** where a real rate would be invisible inside a mission (cloud drift, band turbulence, Corrin's orbit), the world uses the slowest rate that still reads as motion. The world file labels each such rate. Acceptable?
- **Star density:** the sky now follows a real magnitude distribution with a 7.2 limit. Next to the ocean and Vael it reads as noticeably sparser than the old uniform field (compare `before-heading-315` with `heading-315`). If you want more stars, raise `sky.stars.magLimit` or the live-star counts in the world file. Neither change affects frame rate in any measurable way.
