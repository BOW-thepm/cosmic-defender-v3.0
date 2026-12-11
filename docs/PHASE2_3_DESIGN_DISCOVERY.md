# Phase 2.3 — Design Discovery: Vessel & World Design ("The Galactic Frontier")

Assessment and proposal only. No source, asset, gameplay, rendering or infrastructure changes; nothing deployed.
Branch `feature/cosmic-defender-upgrade` (HEAD `96d293f` when this was written), `main` untouched (`f5b30f2`).
Classic stays as it is; Sortie stays experimental behind `?sortie=1` in dev/preview builds.

How the evidence was gathered: reading the render, data and Sortie code; rendering every ship model in a throwaway
browser script (hero view, orthographic top/side/front silhouettes, a pilot-eye view with the canopy hidden) and
recording geometry metrics; capturing the Sortie cockpit in all four directions from the dev build and reading the
renderer's counters. Scripts lived in the session scratchpad; only the images and the metrics file are kept in
`docs/phase2_3/`.

---

## 1. Current-state audit

### 1.1 The seven player vessels

All seven are built in code (`src/render/meshes/ships.js`) from a small parts kit (`kit.js`): extruded plates,
tapered bodies, boxes, a canopy (scaled sphere or box) and engine nozzles with plasma discs. The parts are merged per
material, so each craft is **4 draw objects** (painted hull, canopy glass, emissive lights, one engine-flare point
sprite). There are no image textures and no UVs (the kit deletes them); colour comes from per-vertex livery colours.
The same model is used in the game, the hangar, the menu showcase and the list thumbnails at different scales.

| Ship | Class (dossier) | Hull / shield | Fire interval | Speed (`mv`) | Weapon as labelled | What the weapon actually does | Size w×h×l (u) | Triangles | Engines |
|---|---|---|---|---|---|---|---|---|---|
| Viper Mk-IV | Interceptor | 100 / 80 | 160 ms | 1.5 | Twin Pulse | Single centre bolt | 3.31 × .75 × 2.59 | 492 | 2 |
| Titan Class | Assault cruiser | 160 / 140 | 265 ms | 0.9 | Quad Cannon | Single centre bolt | 3.36 × .77 × 2.68 | 680 | 4 |
| Phantom-X | Stealth racer | 70 / 55 | 115 ms | 2.0 | Burst Laser | Single centre bolt | 3.41 × .45 × 2.42 | 396 | 2 |
| Nova Prime | Dual-core fighter | 120 / 110 | 200 ms | 1.3 | Dual Cannon | **Two bolts** (±0.42) | 3.15 × .59 × 2.58 | 568 | 2 |
| Wraith | Shadow striker | 85 / 70 | 145 ms | 1.7 | Plasma Dart | Single centre bolt | 3.36 × .70 × 2.88 | 428 | 3 |
| Zeus Command | Command carrier | 200 / 180 | 220 ms | 1.1 | Ion Storm | **Two bolts** (±0.42) | 3.25 × .89 × 2.99 | 500 | 3 |
| Seraph-9 | Celestial scout | 130 / 120 | 175 ms | 1.6 | Void Beam | Single centre bolt | 2.57 × 1.19 × 2.68 | 904 | 1 |

(Full numbers: `docs/phase2_3/ship-metrics.json`.)

**Handling and weapons today.**
- *Classic* uses only `hp`, `ms` (shield), `fMs` (fire interval) and `mv` (speed). Agility, the dossier bars
  (speed/firepower/hull/shield/agility/energy) and `rof` are display-only; `rof` does not quite match `fMs` (Viper shows 5.6/s and fires 6.25/s).
- *Sortie* adds handling identity: agility sets the turn rate (Viper 147°/s, Titan 96°/s, Phantom 159°/s) and `mv × 9` the top speed.
- The weapon names (Quad Cannon, Burst Laser, Plasma Dart, Ion Storm, Void Beam) and dossier promises such as Wraith's
  "cloaking burst" are **labels only**: every ship fires the same bolt; only Nova and Zeus fire two.

**Materials and lighting.** One flat-shaded `MeshStandardMaterial` for the hull (metalness .62, roughness .44) with vertex
colours and a procedural 64-px cube map for reflections (`theme.js`), a dark glossy canopy tinted by the ship's accent,
unlit emissive strips, additive engine flares. Scene light: a cool hemisphere fill, a warm key from the upper left and a
teal point rim light. The look is clean and consistent (the Visual Identity phase), but every surface is the same metal:
there is no panelling, wear, markings or material contrast.

**Silhouettes** (`docs/phase2_3/ship-sheet.jpg`, columns: hero, top, side, front, pilot eye):

| | Top view | Side / front | Verdict |
|---|---|---|---|
| Viper | Needle + delta, canted tips | Flat, twin nacelles | Good baseline fighter, but shares the needle + delta family with Wraith and Seraph |
| Titan | Block hull, stub wings, gun pods | Low box | **Too close to Zeus** from above (both a block with sponsons) |
| Phantom | Clean flying wing | Thinnest of all (.45 u) | Strongest, most distinct silhouette |
| Nova | Twin reactor nacelles | Three discs from the front | Distinct and readable |
| Wraith | Forward-swept wings, V-tail | Flat | Distinct from above; reads like Viper from the side |
| Zeus | Long armoured block, bridge tower | Low box + tower | Reads as Titan's bigger sibling, not a carrier |
| Seraph | Narrow fuselage | X-fins + halo ring from the front | Distinct from the front/side; plain from above |

All seven are built to be seen **from above and behind** (Classic's camera): they are wide and very flat (height
.45–1.19 u against ~3.3 u span). From the side, the front or the pilot's seat, which Sortie and any third-person view
will show, the differences shrink and the hulls look thin.

**Cockpit readiness.** None. The canopy is a scaled sphere or a box with nothing inside; from the pilot's eye
(right-hand column of the sheet) you see the inside of that shell, or with it hidden, a six-sided cone for a nose. Sortie therefore
draws its cockpit as a 2D overlay (below), the same for every ship.

### 1.2 The Sortie cockpit (2.2b)

![Sortie cockpit, four headings](phase2_3/sortie-4dir.jpg)

What exists (`src/sortie/cockpit.js`, `cockpit.css`): an SVG canopy frame (bow, two struts, side panes, tinted by the
ship's accent); a full-screen 2D canvas for symbology (reticle with exact hit cue, brackets, lead diamond, threat arrows,
heading tape, hit/kill markers, damage arcs); a DOM dashboard (hull/shield/energy bars, heading-up radar, speed and
throttle, ammo pips, EMP and heavy-bolt state); a top strip (score, wave, combo, pause); DOM briefing and debrief panels;
the Classic pause panel (relabelled "EXIT SORTIE"). Touch layouts move the dashboard to the top.

Strengths: readable at every tested size, exact aiming feedback, cheap (draws nothing in WebGL), tested (S4/S5).
Limits:
- It is a flat overlay. Nothing moves with the ship's light or motion, there is no depth, and the dashboard reads as a web panel rather than ship hardware.
- One cockpit for seven very different craft.
- Pause, briefing and debrief are generic modal panels in front of the cockpit, not part of it.
- Reduced motion is not honoured in Sortie's JavaScript: camera shake and turn roll always run. Only the CSS animations respect the setting. **Fix this before any cockpit motion work.**

### 1.3 World and environment

**Classic** (`src/render/scene.js`), tuned for a camera that never turns:
- a nebula sky dome painted on a canvas, with the bright core placed where Classic's camera looks;
- four soft nebula wisps;
- a ringed gas giant and a small moon a few degrees above the horizon, lit by the same sun direction as the ships;
- a far star shell plus a bright-star layer, and near stars inside the fog;
- forward-streaming dust and a scrolling tactical grid;
- exponential fog.

All of it is generated at start-up, with no image files.

**Sortie** (`src/sortie/environment.js`): hides Classic's dust and grid and adds:
- a polar grid fixed in the world, with the arena edge band and beacons;
- dust that wraps around the camera;
- a star sphere that travels with the camera;
- 10–30 grey icosahedral rocks at r 95–165, as turning landmarks.

Measured at the parked cockpit (desktop high tier): **10 draw calls, 2,124 triangles, 5,094 points, 15 geometries, 8 textures.**

What the four-direction capture shows:
1. **The sky is one-sided.** Everything interesting (nebula core, gas giant, moon) sits in one direction, because it was composed for Classic's fixed view. Two of the four headings are a near-empty starfield.
2. **Scale is weak.** The rocks are all the same grey icosahedron. There is no near/mid/far layering, and the planet is small and far. Nothing gives a sense of how big the place is.
3. **Lighting is the same everywhere.** There is no strong sun, no shadowed side and no colour change by direction. Turning toward or away from the light changes nothing.
4. **There is nothing to fly around or defend.** The arena is a grid and a ring.

### 1.4 Technical baseline

- **Engine and bundle:**
  - three.js 0.128 (r128) with the plain WebGL renderer.
  - No post-processing, shadow maps or image textures; canvas-generated textures only.
  - Main bundle 627 kB (169 kB gzip), mostly three.js. The Sortie chunk adds 37 kB and is excluded from production.
- **Performance safeguards:**
  - Quality tiers (high/medium/low) set star, dust and effect counts, nebula texture size and maximum pixel ratio.
  - A run-time governor lowers resolution after about 3 s of slow frames.
  - Lights are pooled at a fixed count, so no shader recompiles.
  - Materials are cached per craft; pools hold enemies, bullets and particles.
- **Budgets enforced by tests:**
  - Classic: at most 260 draw calls, 160k triangles and 16 lights; measured 43–92 calls and ~6k triangles.
  - Sortie: at most 120 calls and 30k triangles; measured 19 calls and 5k triangles in combat.
- **Offline:** the service worker precaches **every built file** in one atomic install (all or nothing) and never caches at run time. Fonts come from Google Fonts; offline play falls back to system fonts.
- **Reduced motion:** honoured in Classic (scene drift, effects, menu showcase, hangar turntable and CSS). Not yet in Sortie's shake and roll (see 1.2).

---

## 2. Proposed visual direction — The Galactic Frontier

**One sentence:** a lived-in frontier at the edge of charted space, where the scale of the place is felt through
light, distance and hardware, and every object's shape says what it is for.

Four pillars, each with a test that can be checked on screen:

| Pillar | Means | Test |
|---|---|---|
| **Scale** | Near, mid and far layers; huge things far away; parallax | In any heading, at least three depth layers are visible |
| **Function** | Shape and colour follow role; manufacturer families | Each ship recognisable from its silhouette alone, from top **and** side |
| **Lived-in** | Panel lines, markings, wear, working lights, hardware in the cockpit | The cockpit reads as a machine with the HUD switched off |
| **Restraint** | The Visual Identity palette (navy, gunmetal, teal, ice, amber, enemy red) stays; saturated colour is a signal | Saturated neon stays under 6% of the frame (existing T37d), with readable text contrast |

**Lighting rule (applies everywhere):** each sector has one star. The key light, the planet's lit side, the
reflection map's bright side and the ship's lit side must all agree. Turning the ship then visibly changes the light
in the cockpit and on the hull. This is the cheapest single change that makes the world feel physical.

**Sector palettes:** each region gets its own star colour and nebula hue within the palette family, for example
*Frontier Gate* (cool teal and ice) and *Ember Reach* (amber sun, dust). Sectors then feel different without new
assets, and the change is mostly hemisphere-light colours, fog colour and sky texture.

---

## 3. Vessel design recommendations

### 3.1 Classes and manufacturer families

Group the seven into three design bureaus with a shared shape language. The roster stays the same; only its visual grammar is defined.

| Bureau | Ships | Shape language | Cockpit family |
|---|---|---|---|
| **Fleet Yards** (standard military) | Viper, Titan, Zeus | Angular armour plates, gunmetal, teal/ice markings, visible hardpoints | **A — Fighter canopy** (Viper); **C — Armoured bridge** (Titan, Zeus) |
| **Black Projects** (classified) | Phantom, Wraith | Faceted, dark, low-reflectance, thin amber/violet lines, hidden engines | **A** (narrow, low canopy) |
| **Deep Survey** (science/exploration) | Nova, Seraph | Smoother, lighter hull, rings and nacelles, warm white | **B — Survey dome** (wide glass, instrument-heavy) |

Three cockpit families instead of seven unique interiors: each is one parametric build (frame width, strut count, glass
tint, instrument layout), with per-ship trim and accent.

### 3.2 Per-ship recommendations (no rebuild; edits to each ship's existing builder)

| Ship | Keep | Change |
|---|---|---|
| Viper | Proportions, twin engines | Taller spine and dorsal fin for a side silhouette; nose sensor and gun barrels on the wing roots so "twin pulse" is visible |
| Titan | Heavy feel, four engines | **Silhouette rework**: a wide hammerhead gun deck at the front with four visible barrels ("quad cannon"), stepped armour; it must not read as Zeus from above |
| Phantom | Flying wing (best silhouette) | Faceted top surface (two-tone panels), hide the engines in slots, amber running lights only on the trailing edge |
| Nova | Twin reactor nacelles | Glowing reactor rings as the signature, wiring between the nacelles, a cockpit pod that looks like a separate module |
| Wraith | Forward-swept wings | Deeper fuselage and a dark canopy for a distinct side view; violet vents for the dossier's "shadow" theme |
| Zeus | Bridge tower | **Silhouette rework**: longer and narrower, an offset bridge island, a visible flight deck or launch bay strip, antenna masts; carrier, not tank |
| Seraph | X-fins and halo ring | Top-view interest (fin roots, sensor booms); keep it the brightest, cleanest hull |

**Surface detail without textures:** the kit already outputs vertex colours and has no UVs. A small shader addition
could draw panel lines, hazard markings and wear as procedural (triplanar or object-space) patterns from the existing
vertex colours, adding no draw calls and no downloads. This suits offline play and the current procedural pipeline
better than authored texture maps.

### 3.3 Handling and weapon identity (Sortie only; Classic unchanged)

Make the dossier honest in Sortie:
- **Handling:**
  - Viper: balanced.
  - Phantom: fastest turn with low inertia.
  - Titan and Zeus: slow turn and high inertia, but more hull.
  - Wraith: a short sideways evasive boost (the "cloak burst").
  - Seraph: smooth with long range.
- **Weapons:** realise the labelled weapon types as Sortie variants on the existing bolt system:

  | Weapon | Ship | Sortie behaviour |
  |---|---|---|
  | Quad Cannon | Titan | 4 bolts, wider spread |
  | Burst Laser | Phantom | 3-round bursts |
  | Plasma Dart | Wraith | Faster, smaller, longer range |
  | Ion Storm | Zeus | Chain arc to a nearby second target |
  | Void Beam | Seraph | Short continuous beam |

Each is a deterministic simulation change with balance testing. It is listed here for direction, not as part of the visual work.

### 3.4 Shared models: decision needed

The ship models are **shared by Classic, the hangar, the menu and Sortie**. Any vessel redesign therefore changes how Classic
*looks* (not how it plays). Two options:
- (a) Allow the improved models in Classic too. This is simplest; the visual suites would need updated reference images, but gameplay tests are unaffected.
- (b) Keep Classic's models frozen and give Sortie its own versions. This duplicates the builders and the two would drift apart over time.

**Recommendation: (a).** The silhouette and detail changes above are visual only, and the hit circles in both modes stay as they are.

---

## 4. Cockpit design recommendations

### 4.1 Physical cockpit structure

Replace the SVG canopy with a **real 3D cockpit shell** attached to the camera, drawn in a second pass after the world
(clear the depth buffer, draw the cockpit with its own near plane, so the world never cuts into it). Parts:
- **canopy frame:** the bow and struts, shaped to the ship's canopy;
- **glare shield:** a dark hood over the instruments that blocks glare and frames the view;
- **dashboard:** with three display bays;
- **side consoles and throttle:** seen at the bottom corners;
- **canopy glass:** a faint reflection of the instrument glow and a thin rim of light at the frame edges.

The shell is lit by the **same world key light**, so turning toward the sun lights the dash and turning away darkens it. This is
the main thing that makes a cockpit feel physical, and it costs very little.

Budget: one family shell at most ~3k triangles, 3–5 draw calls (frame, displays, emissive trim), all procedural with the existing kit.

### 4.2 Displays: what goes where

| Layer | Content | How it is drawn | Why |
|---|---|---|---|
| **Head-up glass** (combiner in front of the pilot) | Reticle and hit cue, brackets, lead marker, threat arrows, heading tape, hit and kill markers | Screen-space canvas, as now | Aiming must stay pixel-exact on every aspect ratio (tested by S4) |
| **Left display** | Navigation: radar, arena map, objective direction, sector name | Canvas texture on the 3D dash | Glanceable, not time-critical |
| **Centre mission display** | Mission state: wave, objective, hostiles, time, plus the pause, briefing and debrief pages | 3D screen frame, content as DOM projected onto it (see 4.3) | Needs clear text and clickable or tappable controls |
| **Right display** | Weapons and vessel status: ammo, heat, EMP, bolt, hull/shield/energy as a ship diagram with damaged sections | Canvas texture on the 3D dash | Ties damage to the ship, not to bars |
| **Warning lamps and annunciators** | Shield down, hull critical, lock warning | Emissive parts on the shell | Peripheral warning without text |

Canvas-texture displays update at 10–15 Hz (not every frame) at 512×256 or less, to limit texture uploads on phones.

### 4.3 The onboard display and the simulation and pause system

The display system is **presentation only**, like the 2.2b cockpit. It reads `G` and `G.sortie` and never writes them,
so determinism, the fixed step, snapshots and the phone protocol are unaffected.

- **Pause on the vessel's screen:**
  - Today `pauseGame()` sets `G.paused`, `isLive()` becomes false, and the fixed-step loop stops advancing while frames keep rendering.
  - The centre display switches to a **pause page** (resume, settings, music, exit sortie) instead of opening the full-screen panel.
  - The buttons keep the existing `data-action` names (`resumeGame`, `openSettings`, `toggleMusic`, `quitGame`), so the 2.2b interceptor, keyboard shortcuts and **phone pause/resume** behave as now, with no protocol change.
  - The world stays visible and frozen behind the glass, so the pilot never leaves the ship.
- **Interactive content stays DOM:**
  - The page is HTML positioned and perspective-transformed over the display's projected rectangle. One CSS `matrix3d`, computed from the 3D display's corners each frame, does this.
  - Text stays sharp, focusable and screen-reader readable; keyboard focus rings and the 44 px touch targets stay; nothing is lost to a canvas.
  - While paused, the camera eases slightly toward the centre display (skipped with reduced motion), which also makes the page larger on small screens.
- **Briefing and debrief:** the same display shows mission start and the results page, replacing today's modal panels.
- **Mission information:** wave, hostiles, combo and time exist today. True objectives ("defend the station", "reach the gate") need new deterministic mission state in `G.sortie` and a Sortie snapshot (v2) extension. That is a simulation phase of its own; the display only reads it.

### 4.4 Responsive layouts

| Form factor | Layout |
|---|---|
| Desktop and laptop (landscape, ≥ 1024 px) | Full shell: glare shield, three displays in the bottom ~25% of the view, side consoles at the corners. Head-up glass in the centre. |
| Tablet landscape | Same shell, shallower dash (~20%); left and right displays narrow; side consoles cropped |
| Phone landscape | **Minimal shell**: canopy frame and a thin glare-shield edge only; the three displays shrink to a compact top strip (as now); the centre display slides up full-height only when paused. Stick and fire buttons keep the bottom corners. |
| Phone portrait | **Helmet mode**: no 3D dash (no vertical room). Frame struts at the edges, head-up glass, a compact top strip; pause opens the centre display as a full-screen sheet styled as the ship's screen. |

A *Cockpit detail* setting (Full / Minimal / Helmet) chosen automatically from size and quality tier, and
overridable, covers weaker devices and personal taste.

---

## 5. World and environment recommendations (in order of value)

1. **A Sortie sky composed for 360°** (instead of Classic's one-sided dome). One canvas-painted panorama per sector:
   a dominant nebula band that circles the sky, a dark dust lane, and a bright core near the sun. Same technique and cost
   as today (one texture, one draw). Every heading gets a reference point.
2. **Planetary horizon and moon with real scale.** A very large planet low on one side and partly below the combat plane, with:
   - an atmosphere rim shader that extends the existing body shader with day-side scattering colour and a night side with faint city lights;
   - clouds as a second, slightly larger sphere;
   - a moon in a different direction.

   This gives the "huge and far" layer and anchors the sun direction (rule in §2). It costs 3–4 draws.
3. **Sector lighting.** The key light, hemisphere colours, fog colour and reflection map are all set from the sector's
   star. Add a subtle sun disc and a soft additive glare sprite, with no full-screen post-processing.
4. **An asteroid field with meaning, in two steps:**
   - *Visual:* replace the identical rocks with a few base shapes, deformed per instance, with a noise-shaded material and dust trails. Near, mid and far bands, with distant slow-moving debris.
   - *Gameplay, later:* rocks inside the arena as cover and obstacles. This requires deterministic collision in the simulation: seeded placement, swept tests, snapshot fields. Classic is unaffected.
5. **An orbital station or gate as a landmark and mission anchor.** One large structure with working lights and docking-bay glow,
   visible from anywhere. It is the natural first objective ("defend the station"). Build it procedurally with the kit and keep it
   instanced and simple at a distance.
6. **Moving debris and dust layers.** Keep the wrapping dust (it sells speed). Add a few slow-tumbling wreck fragments near the arena
   edge. Atmospheric effects (thin nebula sheets the ship flies through) are soft sprites with tight overdraw limits.

Avoid:
- scattering many decorative objects;
- full-screen bloom or depth of field on mobile;
- particle-heavy nebulae (fill-rate on phones);
- anything that competes with enemy red or the reticle for attention.

---

## 6. Future mission environments: architecture

Each environment would be a **Theatre**: a lazily loaded, data-described module, like the Sortie boot chunk today, with:

```
Theatre = {
  sim:     { flightModel, gravity, drag, bounds, collisionWorld, hazards },   // deterministic, snapshot-able
  render:  { sky, lighting, atmosphere/fog, surface, props, postEffects },    // presentation only
  cockpit: { family, displays, sensor (radar | sonar | terrain) },
  assets:  { procedural builders, optional packs },
}
```

**Shared by every theatre:**
- input sources (keyboard, mouse, touch, gamepad, phone);
- the fixed-step loop and the seeded random streams;
- entity ids and pools;
- the presentation sync pattern (`modeHooks`, events, interpolation);
- bolts and swept collision;
- the cockpit shell and display system;
- head-up symbology and scoring;
- the Sortie snapshot (v2) framework;
- audio, quality tiers, the governor and the offline shell.

**What differs:**

| Theatre | Simulation | Rendering |
|---|---|---|
| **Deep space** (now) | 2.5D plane, arena ring; later possibly free 3D flight (larger change: aiming, collision and the head-up display become fully 3D) | Sky panorama, planets, fields, stations |
| **Planetary and atmospheric flight** | Gravity, lift and drag, altitude, stall; **terrain height must be in the simulation** (a seeded height function both sides evaluate), ground collision | Atmospheric scattering sky, terrain with level of detail (chunked heightfield), cloud layers, distance haze; fog is the main performance lever |
| **Ocean operations** | Sea surface as a deterministic wave function if low flight or ship collisions matter; surface ships as entities | Wave shader on a grid, environment-map reflections (no real-time reflection on mobile), foam and wake sprites |
| **Underwater** | Different medium: heavy drag, buoyancy, slower weapons (torpedoes); sonar contacts instead of radar | Short visibility (good for performance), caustics, light shafts, particles; a submersible cockpit family with a sonar display |
| **Urban defence** | Dense static collision world (buildings) in a deterministic broad-phase grid; ground and air threats; line-of-sight | Instanced or merged building sets with level of detail, occlusion by distance and fog, many small lights done as emissive textures (not real lights) |

**Rules that keep this safe:**
1. Anything that changes an outcome (terrain height, buildings, waves, gravity, currents) lives in the
   deterministic simulation and is reproduced by snapshots; renderers only display it.
2. Each theatre is a separate lazy chunk and never enters Classic's bundle, as Sortie does now.
3. A theatre ships behind its own hidden flag until approved.

---

## 7. Technical implementation strategy

- **Stay on three r128 for the vessel, cockpit and sky work.** Everything above runs on r128 (canvas textures, custom shaders,
  instancing, second-pass rendering).
  - Upgrading three.js is a separate, tested task, not to be mixed with art work.
  - It brings colour-space and lighting API changes, renamed utilities and more mature loaders.
  - It becomes worthwhile only if authored glTF assets or WebGPU are wanted later.
- **Procedural first.** Vessels, cockpit shells, the station, rocks and skies can all be built with the existing kit and canvas
  painters. That means no downloads, offline from the first byte, and tiny bundles.
  - Authored assets (glTF with meshopt/KTX2) only where procedural reaches its limit, such as detailed interiors or cities.
  - Lazy-load them per theatre.
- **Material reuse.** One shared hull material per bureau, with panel patterns from shader parameters, not textures. Light and
  effect materials are shared across ships. The existing per-craft material cache and enemy clone pattern carry over.
- **Assets and memory.** Texture budget per tier (high ≤ 64 MB, medium ≤ 32 MB, low ≤ 16 MB GPU). Canvas textures at power-of-two
  sizes, created once and disposed with their theatre. The renderer's memory counters are already readable by tests.
- **Offline compatibility.** Today's service worker installs everything atomically. Large theatre packs would make that install slow
  and all-or-nothing.
  - Proposal: keep the **shell cache** as is, and add **per-theatre caches** filled on first use or by an explicit "available offline" choice.
  - This keeps today's rule: build files only, never runtime data.
- **Draw-call and shader discipline.** Keep the fixed light pool (no new real-time lights per object; use emissive surfaces). Compile
  each theatre's shaders at its briefing, as Sortie does. Merge static props; instance repeated ones.
- **Reduced motion.** Make it one switch shared by all modes:
  - no camera shake, no turn roll and no pause zoom;
  - slower or still sky drift;
  - the same wrapping dust with less parallax;
  - static warning lamps instead of blinking.
- **Testing.** Extend the existing suites:
  - budgets per form factor;
  - "three depth layers in every heading" checked by sampling;
  - silhouette distinctness checked by overlap ratios between ship top and side masks;
  - reticle and display alignment on all viewports;
  - Classic visual snapshots after approved model changes.

**Proposed performance budgets** (Sortie and future theatres):

| | Desktop high | Mobile medium | Mobile low |
|---|---|---|---|
| Draw calls | ≤ 150 | ≤ 80 | ≤ 50 |
| Triangles | ≤ 150k | ≤ 60k | ≤ 30k |
| GPU texture memory | ≤ 64 MB | ≤ 32 MB | ≤ 16 MB |
| Full-screen passes | ≤ 1 | 0 | 0 |
| Frame time target | 16.7 ms | 16.7 ms (governor may lower resolution) | 33 ms acceptable; simulation stays at 60 Hz |

---

## 8. Performance and compatibility risks

| Risk | Impact | Mitigation |
|---|---|---|
| Mobile fill rate (cockpit glass, nebula sprites, glare) | Frame drops on phones; the governor lowers resolution and the image blurs | Opaque cockpit parts; overdraw caps per tier; helmet mode on small screens; no full-screen passes on mobile |
| iOS Safari WebGL memory limit (tab reload) | Crash or reload mid-mission | Texture budgets per tier; dispose per theatre; test on a real iPhone (the iPhone retest is still pending) |
| Shader compile hitches | Stutter at first sight of a new effect | Compile at the briefing; few shader variants; shared materials |
| Atomic offline install grows with assets | Slow first install; all-or-nothing | Shell cache plus per-theatre caches; procedural first |
| Determinism with environmental gameplay | Desync of snapshots and replays | Environment that affects outcomes lives in the simulation with seeded functions; hash tests per theatre, as T38 and S6 do now |
| Readability versus immersion | Busy backgrounds hide enemies and the reticle | Palette discipline (T37d); a dark band behind the head-up glass; contrast checks |
| Shared ship models change Classic's look | Visual regression in Classic | Decision in §3.4; visual suites updated deliberately |
| three.js upgrade | API breakage across the renderer | Separate task with full regression; not bundled with art work |
| Accessibility of in-world interfaces | Canvas text unreadable by assistive tech; small touch targets | Interactive pages stay DOM (projected); 44 px targets; focus handling |
| Scope creep across five theatres | Diluted quality | One theatre at a time, each with its own discovery and a hidden flag |

---

## 9. Phased roadmap (each step stops for review; Classic gameplay untouched; Sortie stays hidden)

| Phase | Scope | Gate |
|---|---|---|
| **2.3a Art bible and silhouette pass** | Bureau shape language; Titan and Zeus silhouette rework; side profiles for Viper and Wraith; procedural panel lines in the hull shader. Edits to existing builders, no new pipeline | Silhouette test passes; hangar and Classic screenshots approved (§3.4 decision) |
| **2.3b Cockpit shell v1 and onboard display** | 3D shell (family A), lit by the key light; left, centre and right displays; pause, briefing and debrief on the centre display; responsive modes; reduced-motion fix | S4/S5 still pass; display tests; budgets; phone pause unchanged |
| **2.3c Sector sky and lighting** | 360° panorama, sun and lighting rule, planet horizon with atmosphere, moon | "Three layers in every heading"; budgets on mobile |
| **2.3d Field and landmark** | Visual asteroid field (instanced, varied), orbital station landmark; then optional gameplay rocks with deterministic collision | Determinism and restore tests extended; budgets |
| **2.3e Identities** | Cockpit families B and C; Sortie handling and weapon identities per ship (balance review) | Balance probes (as in 2.2b); decision on keyboard Space |
| **2.4 Theatre architecture** | Theatre module, lazy chunks, per-theatre caches; first planetary-flight discovery | Architecture review before any new environment |
| Later | Ocean, underwater, urban: each with its own discovery | — |

### Decisions requested before 2.3a

1. **Shared models (§3.4):** may vessel visual improvements also appear in Classic (visual only, no gameplay change)?
2. **Procedural only, or authored assets allowed** (glTF) for later interiors and stations?
3. **Sortie weapon and handling identities** (§3.3): approve diverging from the single shared bolt in Sortie?
4. **Device floor:** which phone and tablet tier must hold 60 fps? (This sets the helmet-mode threshold and the budgets.)
5. **three.js upgrade:** keep r128 for now (recommended), or plan an upgrade before art work?

---

## 10. Screenshots

| | |
|---|---|
| ![ship sheet](phase2_3/ship-sheet.jpg) | **All seven vessels**: hero view, orthographic top, side and front silhouettes, and the pilot-eye view with the canopy hidden (`phase2_3/ship-sheet.jpg`) |
| ![gallery](visual/spacecraft-gallery.jpg) | Existing spacecraft gallery from the Visual Identity phase: player ships, enemies and boss (`visual/spacecraft-gallery.jpg`) |
| ![sortie 4 headings](phase2_3/sortie-4dir.jpg) | Sortie cockpit facing N, E, S, W (top-left, top-right, bottom-left, bottom-right): the sky's interest sits in one hemisphere (`phase2_3/sortie-4dir.jpg`); a single full-size view is `phase2_3/sortie-cockpit-north.jpg` |
| ![sortie combat](phase2_2/sortie/desktop-1280x720.jpg) | Sortie 2.2b in combat on desktop |
| ![sortie portrait](phase2_2/sortie/phone-portrait-390x844.jpg) | Sortie 2.2b on a phone, portrait |
| ![classic](visual/desktop-gameplay.jpg) | Classic gameplay (unchanged) |
| ![hangar](visual/desktop-hangar.jpg) | Hangar viewer (shares the ship models) |
