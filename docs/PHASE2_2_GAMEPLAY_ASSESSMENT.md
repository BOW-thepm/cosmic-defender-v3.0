# Phase 2.2 — Gameplay evolution, flight mechanics and immersion: assessment

**Status: investigation and recommendation only.** No source code, assets, infrastructure or game mechanics were changed for this report.
Branch `feature/cosmic-defender-upgrade`, assessed at `3521ffb` (not the old `c141309` baseline). `main` is untouched at `f5b30f2`.

How to read the findings:

| Label | Meaning |
|---|---|
| **Verified** | Reproduced by measurement in the running game, or read directly from the code path that runs (file and line given) |
| **Recommendation** | A design proposal. It needs approval before any work |
| **Hypothesis** | Plausible but untested. It must be checked in the phase that relies on it |

Measurements come from two read-only probes that drive the game through its QA hook (`window.__CD__`):
- `docs/phase2_2/aim-probe.mjs` (raw output: `aim-results.json`)
- `docs/phase2_2/reach-probe.mjs` (raw output: `reach-results.json`)

Run them against `npx vite --port 5199`. Runs are seeded (seed 12345 and 7), so the numbers reproduce.

---

## 0. Summary

1. **Aiming misses come from the camera, not the hitboxes.**
   - The game is a corridor shooter. The ship moves in a vertical x–y plane and enemies fly towards it along the depth axis (z).
   - A bolt hits only if the ship matches the enemy in **both** x and y, but the screen shows y and depth on the same vertical axis.
   - Result: an enemy can sit exactly on the bolt's on-screen path (0 px apart) and still be missed by 2.5 world units. The hit radius is 1.4 units.
   - Travel time adds to this. At spawn distance, a perfectly aligned shot hits 43% of enemies; with lead it hits 88% (100% where the ship can reach the aim point).
   - The fixed crosshair at screen centre points at the bolt path only when the ship is exactly at the centre. Otherwise it is 167–287 px away on desktop, and it is hidden on touch screens.
2. **Recommended flight model: Approach A, enhanced 2.5D on a flat combat plane.**
   - The ship flies on the existing grid plane, with free 360° heading and momentum.
   - The camera is an elevated chase camera that follows the heading. Enemies attack from any bearing, and their positions are shown by edge-of-screen threat markers.
   - Because every combatant lives on one plane, each screen point maps to exactly one world point: **what the player sees lined up is what the bolt hits.** This removes the main aiming defect at its root.
   - It works with every current input device, including the phone controller's existing 8-byte packet, unchanged.
   - It also fits the fixed-step simulation, seeded RNG and snapshot/restore with small additions.
3. **Approach B (full 3D flight)** is feasible but costs about three times as much, is harder to play on phones, and risks disorientation. Treat it as a later option that A's data model can grow into.
4. **Ship it as a new mode, not a replacement.** "Classic" stays byte-for-byte identical, so its state hashes, records and existing tests are untouched.
5. **The oversized foreground planet is verified gone** (§7.1) in every camera view, on desktop, portrait and landscape.

---

## 1. Current gameplay architecture

| Layer | Files | What it does |
|---|---|---|
| Session state | `src/core/state.js` | One object `G`; the mission fields are plain, serialisable data. Entities are records `{id, pos, …}` |
| Fixed-step loop | `src/game/loop.js` | 1/60 s ticks. `step(inp)` runs a fixed order: timers → ship → fire → abilities → bullets → enemies → power-ups → spawning → wave state → combo → regen → camera → medals |
| Input | `src/input/*`, `src/sim/tickInput.js` | `InputManager` merges keyboard, mouse, gamepad, touch and the paired phone (`RemoteSource`) into one `TickInput {mx,my,sx,sy,fire,taps,spc,sec,dx,dy}` per tick |
| Randomness | `src/sim/rng.js`, `src/sim/random.js` | One seeded stream `G.rng`. It is shared by spawning, enemy fire spread, power-up drops and level-up choices |
| Timers | `src/sim/timers.js` | Named and serialisable (level-up, boss warning, boss spawn) |
| Snapshot | `src/sim/snapshot.js` (`SNAPSHOT_VERSION = 1`) | All scalar fields, plus ship `{pos, rz}` and the enemy, bullet and power-up records |
| Presentation | `src/render/present.js`, `entities.js`, `fx.js`, `scene.js` | One pooled mesh per entity id, interpolated between ticks. Particles, flashes, lights and camera smoothing are cosmetic only |
| Progression | `src/data/{ships,ranks,achievements,progress}.js`, `game/lifecycle.js` | `localStorage` key `cd_v3`: scores (top 20), hiScore, totalKills, bestWave, achs, totalBossKills, gamesPlayed, daily |

The simulation is well separated. Gameplay never reads meshes, DOM or wall-clock time, with **one exception (verified)**:
- The ship's screen-safe clamp projects through `G.camera`'s FOV and aspect (`player.js:24-34`, `viewport.js clampToView`).
- So the ship's reachable area, and therefore the simulation, depends on the screen shape (see the table in §2).

---

## 2. Current movement and aiming limitations

### Answers to the flight questions

| # | Question | Answer |
|---|---|---|
| 1 | Why is movement constrained to its playfield? | **Verified.** Two layers of limits (details below the table). Both exist because the camera always faces −z and moves only slightly with the ship (camera x = 0.17 × ship x, `player.js:40`), so the ship must stay inside one fixed screen slab. There is no world beyond that slab: enemies spawn only ahead, inside it. |
| 2 | Can the ship rotate independently of movement? | **No (verified).** `G.ship.rz` is a cosmetic bank driven by sideways input (`player.js:63`). Nothing reads it for gameplay. Bolts always fly along −z (`weapons.js:28,58`). |
| 3 | Can we add genuine multidirectional orientation? | **Yes.** Add a heading (and velocity) to the ship record and derive the fire direction from it. The tick structure needs no change (§5). |
| 4 | Can enemies approach from different directions? | **Not today (verified).** Every enemy spawns at z = −50, x ±11.5, y −3…6.5 (`enemies.js:36`; `randSpread(23)` = ±11.5) and moves towards +z. An enemy that passes z = +10 damages the player (`enemies.js:72`). Multidirectional threats need a world that extends around the ship, which Approach A provides. |
| 5 | What would controlled 3D flight need? | Orientation as a quaternion; pitch and yaw rates; throttle; a 3D chase camera; a 3D radar; a reticle that fires along the camera ray; enemy AI in 3D; and new controls on every device (§4). |
| 6 | Effect on controls | See §9. A needs no protocol change for the phone controller; B needs a throttle input that the packet does not have. |
| 7 | Can the fixed-step, serialisable state support it? | **Yes.** `step()` is pure over `G` plus one `TickInput`. New fields (heading, velocity, enemy behaviour state) are plain numbers. The snapshot needs version 2 with a v1 → v2 default (heading 0). See §11 for the cross-engine float caveat that already applies today. |

The two layers of limits from question 1:
- **Hard world bounds:** x ±12, y −5…6.5 (`player.js:58-59`).
- **A screen-safe clamp:** keeps the whole ship on screen and clear of the HUD and touch controls (`player.js:61` → `viewport.js clampToView`).

### Reachable area vs enemy spawn area (verified, `reach-probe.mjs`)

| View | Ship x reach | Ship y reach | Enemy spawn x | Enemy spawn y |
|---|---|---|---|---|
| Desktop 1920×1080 | −10.6 … 10.6 | −4.85 … 6.32 | ±11.5 | −3 … 6.5 |
| Portrait 390×844 | **−3.75 … 3.72** | −5 … 6.5 | ±11.5 | −3 … 6.5 |
| Landscape 844×390 | −11.9 … 11.2 | −4.48 … **4.75** | ±11.5 | −3 … 6.5 |

- **Portrait:** about two thirds of the spawn width cannot be lined up with until the enemy homes in.
- **Landscape:** enemies spawning above y 4.75 cannot be matched in height.
- Across 180 seeded trials, **27% of exact aim points (49 of 180) were outside the reachable area** on desktop (§3, "clamped").

### Other movement and aim facts (verified)

- **Mouse:** the cursor is not an aim point. Its offset from screen centre adds a small steering nudge (0.18 × speed in x, 0.14 in y; `mouse.js:12`, `player.js:55`). The game has no screen → world conversion at all, so "incorrect coordinate conversion" cannot be the cause of misses.
- **Visible pose vs bolt direction:**
  - The ship model is drawn pitched about 16° nose-down (`present.js:125`, rotation.x −0.28) and banks up to 0.36 rad.
  - Bolts always leave level along −z from the ship's centre, or ±0.42 for Nova and Zeus.
  - The mismatch is small but real.
- **Radar mixes two coordinate frames** (`hud.js:77,80`):
  - The ship dot is plotted from x/13 and **height** (y).
  - Enemy dots are plotted from x/27 and **depth** (z).
  - Example: an enemy directly ahead of a ship at x = 12 shows at 69.5% across the radar, while the ship shows at 90.6%.

---

## 3. Projectile and collision pipeline: trace and findings

### Trace

| Stage | Where | Behaviour |
|---|---|---|
| Input | `InputManager` → `sampleInput` | Fire press: `taps` on the first tick of a frame. Held fire: retried every 55 ms (`weapons.js:13,40`) |
| Fire gate | `tryShoot` `weapons.js:17` | Cooldown `fMs × fBonus` (×0.32 with Rapid), 10-round clip with 1.8 s reload, −4.5 energy |
| Spawn | `weapons.js:27-31` | Bolt at the ship's (x, y, z − 1.5). Nova/Zeus: two bolts at x ± 0.42. Speed 40 u/s, straight −z |
| Camera | `stepCamera` `player.js:38`; `syncCamera` `present.js:138` | Camera at (0.17x, 5.5 + 0.07y, 14), looking at (0.07x, 0.04y, 0). FOV 70° (desktop/landscape), up to ~100° (portrait) |
| Enemy motion | `updateEnemies` `enemies.js:47` | Homing at 0.58 × speed towards the ship while ≥ 2 units in front of it, forward drift 0.42 × speed, plus sideways sine drift of up to 2.1 u/s (from absolute mission time) |
| Collision | `weapons.js:63` | Each tick: centre distance < **1.4** (all three enemy types) or **2.3** (boss), ×1.3 for the heavy bolt. No swept test; at 0.67 u per tick there is no tunnelling today |
| Damage | `hitEnemy` `enemies.js:85` | −1 hp, or a kill with score, combo, drop chance and EMP charge. Feedback: 120 ms emissive flash + sound (`present.js:85`); a score float on a kill only |
| Enemy bolts vs ship | `weapons.js:74` | Centre distance < 1.2. The ship is drawn 2.1 units half-wide, so wing hits are ignored (player-favouring) |

### Findings

| # | Finding | Status | Evidence |
|---|---|---|---|
| F1 | **The fixed crosshair is decorative and misleading.** It sits at screen centre (960, 540) and never moves. Distance from the crosshair to the bolt's on-screen path, for ship at (0,0) / (6,0) / (−8,2) / (0,4) / (10,−3): **0 / 220 / 287 / 167 / 244 px**. Hidden on touch layouts (`main.css:404`). | Verified | `aim-results.json → reticle` |
| F2 | **Depth ambiguity: lined up on screen ≠ lined up in space.** With the ship at (0,0), an enemy at (0, −2.5, −30) lies exactly on the bolt's screen path (0 px gap) but 2.5 units below it. An enemy at (0, 1.5, −20) is on the path with 0 px gap and misses by 1.5. The screen shows one 2D projection of a 2-degree-of-freedom alignment problem, so the player cannot see height errors. | Verified | `aim-results.json → depthAmbiguity` |
| F3 | **Travel time and enemy drift cause about half of perfectly aligned misses at range.** See the hit-rate table below. | Verified | `aim-results.json → hitRates` |
| F4 | **Hitboxes do not match the drawn craft.** Half-width × half-height drawn vs hit sphere radius: drone 0.46 × 0.13 vs **1.4**; fighter 0.93 × 0.19 vs 1.4; bomber 1.31 × 0.38 vs 1.4; boss **2.75** × 0.65 vs 2.3. Small drones are hit by bolts that visibly pass beside them, which feels random. Bolts that strike the boss's outer wings (x 2.3–2.75) pass through without a hit. | Verified | `enemyDrawnHalfExtents` |
| F5 | **Targets are tiny at spawn distance on phones.** Hit-sphere diameter on screen at z −50 / −30 / −10: desktop 35 / 51 / 90 px, portrait 16 / 23 / 41 px, landscape 13 / 18 / 33 px. A drone is drawn at about a third of that width. | Verified | `hitDiameterPx` |
| F6 | **Weak hit feedback.** A hit is a 120 ms emissive flash and a sound. There is no hit marker, no remaining-health hint on multi-hit enemies (fighter 2 hp, bomber 4+ hp, boss 20 + 2·wave hp), and no feedback on a near miss. | Verified (code) | `present.js:82-86`, `enemies.js:85-104` |
| F7 | **The visible ship pose differs from the fire direction** (16° pitch, up to 20° bank). | Verified (code) | `present.js:125`, `player.js:63` |
| F8 | **The radar mixes coordinate frames** (§2). | Verified (code) | `hud.js:77,80` |
| F9 | **"Leak" damage.** An enemy that flies past z = +10 damages the player (20 + 3·wave) even though it never touched the ship. | Verified (code) | `enemies.js:72-75` |

**Single-shot hit rate by aiming strategy** (desktop; seed 12345; 60 seeded enemies at each depth; one Viper bolt):

| Enemy depth | Lateral only (x matched, ship at rest height) | Exact x and y, no lead | Exact with lead | Aim point outside reach |
|---|---|---|---|---|
| z −50 (spawn) | 12% | 43% (50% of reachable) | **88% (100% of reachable)** | 30% |
| z −30 | 20% | 68% (77% of reachable) | 88% (100%) | 27% |
| z −15 | 23% | 90% (100%) | 92% (100%) | 25% |

How to read the table:
- **Lead closes the whole remaining gap:** every reachable, lead-aimed shot hit.
- **Hitbox size is not the cause of misses.** The hit spheres are generous; the problems are depth ambiguity (F2), travel time (F3) and reach (§2).

### Ranking the suspected causes

| Suspected cause | Verdict |
|---|---|
| Reticle misalignment | **Yes** (F1) |
| Incorrect coordinate conversion | **No**: there is none (mouse = nudge) |
| Projectile travel time | **Yes** at range (F3) |
| Enemy movement | **Yes**, combined with travel time (F3: sine drift of up to 2.1 u/s plus homing) |
| Hitbox dimensions | **Inconsistent rather than too small** (F4) |
| Camera perspective | **Main cause** (F2) |
| Weapon direction vs visible orientation | **Minor** (F7) |

---

## 4. Flight approaches compared

**A. Enhanced 2.5D on a flat combat plane**
- The ship flies on the grid plane (x–z) at a fixed altitude, with free 360° heading, thrust, momentum and a turn rate.
- An elevated chase camera follows the heading, keeping the current look: the grid below and the horizon in the upper band.
- Enemies, bolts and power-ups also live on the plane. Height variation is cosmetic only.
- Enemies come from any bearing, and threats off screen are shown by edge markers.
- Optional "fixed orientation" camera (north-up) for players who dislike a rotating view.

**B. Controlled 3D flight**
- Full orientation (yaw, pitch, optional roll), a 3D chase camera, enemies anywhere in a volume.
- A reticle fixed ahead of the ship, firing along the camera ray, with a 3D radar.

| Criterion | A — 2.5D plane | B — 3D flight |
|---|---|---|
| Fixes the aiming defect | **Structurally.** The plane maps to the screen one-to-one, so on-screen alignment equals real alignment | Partly. Firing along the camera ray fixes alignment, but range and lead must still be judged in 3D |
| Expressive movement and orientation | High: turns, strafing runs, flanking, momentum | Highest: loops and vertical manoeuvres |
| Multidirectional threats | Yes, with readable bearings | Yes, but threats above and below are hard to read |
| Complexity (estimate) | **Medium**: one new kinematics module, camera rig, spawn rings, threat markers, enemy steering in 2D | **High**: about 3× A — quaternions, 3D steering, 3D radar, camera collision with the boss, new HUD, every edge/corner test replaced |
| Accessibility | Good; a fixed-orientation option and reduced motion are easy | Weaker: spatial disorientation and motion-sickness risk; needs more assist options |
| Mobile usability | **One thumb steers**: stick x = turn, y = thrust; FIRE / EMP / BOLT unchanged. Portrait suits a forward-facing chase view | Two axes plus throttle; needs an extra control or auto-throttle; precision aiming on a thumb stick in 3D is hard |
| Phone controller (protocol 2) | **Works unchanged** (stick + 4 buttons) | No throttle in the packet: needs protocol 3, or auto-throttle |
| Determinism and snapshot | A few fields (heading, velocity, enemy state); snapshot v2 | More state (quaternions, 3D AI); same principles; more float-sensitive maths |
| Viewport independence | **Improves**: world-space arena bounds replace the screen-shape clamp in this mode | Improves the same way |
| Performance | About the same as today: the same entity counts; the environment must exist in all directions | Higher: more visible volume, more overdraw from all-round content |
| Fit with the visual identity | High: keeps the grid, horizon bodies and the current camera angle | Medium: the grid floor loses meaning; needs a new space reference |
| Test impact | New mode tests; Classic tests unchanged | Large rewrite of the movement, edge and responsive tests |

### 5. Recommended flight model: A, as a new "Sortie" mode

Reasons:
1. It removes the verified depth ambiguity (F2) instead of compensating for it.
2. It gives real rotation, flanking and multidirectional threats.
3. It is controllable with one thumb.
4. It needs no change to the phone-controller protocol or the relay.
5. It keeps the grid and the visual identity.
6. It fits the fixed-step, seeded, snapshot-based simulation with small additive changes.

Model details (recommendation):
- **Ship kinematics, on the plane, per tick:**
  - `heading += turnRate × turnInput × dt`
  - velocity eases towards `heading × thrustInput × maxSpeed`, with drag
  - position += velocity × dt, then bounded by a world-space arena (soft edge: a "return to combat zone" push, not a screen clamp).
  - Ship stats `mv` and the dossier's `ag` (agility, currently display-only) can drive speed and turn rate, making the dossier real.
- **Fire direction:**
  - Bolts always leave along the heading, from the visible muzzles; the ship mesh has no pitch offset in this mode. This removes F7.
  - The reticle sits on the plane at weapon range along the heading. It is exact because of the one-to-one mapping.
- **Camera:**
  - The chase camera trails the heading with damping, pitched about 25–35° down. The horizon stays in the top band and the ship sits in the lower third, so the central combat area stays clear.
  - Option "fixed orientation": a north-up camera; the stick then sets the travel direction and the ship turns to face it.
  - Reduced motion: the fixed camera is the default.
- **Enemies:** spawn on a ring around the ship (bearing from the spawn RNG), steer in 2D. Behaviours are in §8.
- **Classic mode** keeps today's rules and code paths untouched, so existing records, determinism hashes and tests stay valid. Sortie gets its own record table.

---

## 6. Recommended aiming improvements

**Sortie mode (recommendation):**
1. **Accurate reticle.**
   - A ring on the plane at weapon range along the heading, plus a faint line from the ship.
   - It lights up when the bolt's swept path will intersect a target hit circle at current velocities (computed in the simulation's terms, drawn by presentation).
2. **Optional lead indicator** (setting: Off / On; default On for touch).
   - A small diamond at the closed-form intercept point (constant-velocity quadratic) for the nearest enemy within ±20° of the heading.
   - It is information only and never steers the ship.
3. **Fair hit detection.**
   - Swept segment-vs-circle tests in 2D, so faster bolts can never tunnel.
   - **Per-type hit radius** = drawn radius × 1.15 + bolt radius, so what looks like a hit is a hit.
   - The boss gets 3 circles (core and wings) to match its silhouette (fixes F4).
   - The player keeps a forgiving hull circle: asymmetric in the player's favour, as today.
4. **Better hit feedback.**
   - A spark and a brief reticle tick at the impact point; health pips on multi-hit enemies when damaged.
   - A distinct "armour ping" when a shot is deflected (see the bomber in §8).
   - A kill-confirm cross; a red edge arc showing where incoming damage came from.
   - Positional audio panning.
5. **Restrained mobile aim assistance** (setting: Off / Low; default Low on touch only).
   - The bolt direction may bend by at most **3°** towards a target already inside a **±6°** cone of the heading.
   - No auto-fire, no lock-on, no turning of the ship.
   - It is a pure function of state, so it is deterministic and snapshot-safe.

**If Classic is kept as is, minimum fixes (recommendation; each changes only presentation):**
- Remove or repurpose the fixed crosshair (F1).
- Project the reticle onto the bolt path at the nearest enemy's depth.
- Fix the radar frames (F8).
- Add hit markers.

These do not remove F2, which is why Sortie is recommended.

---

## 7. Environment and immersion

### 7.1 The oversized foreground planet: verified corrected

Commit `98058cd` removed `buildPlanet`. Verification:
- **Scene scan** (`reach-probe.mjs`): in the menu and in gameplay, at desktop, portrait and landscape, the only objects with an angular radius above 3° are:
  - the sky dome (backdrop) and the grid plane;
  - four faint nebula wisp sprites at a distance of about 360 (17–28°, additive, opacity 0.45);
  - the gas giant's ring (5.3° at 290 units);
  - the player's own ship.

  No planet-sized mesh is near the camera.
- **Screenshots:** `docs/visual/desktop-gameplay.jpg`, `phone-gameplay.jpg`, `phoneland-gameplay.jpg` and the menus show the gas giant (2.6°) and moon (0.85°) on the horizon, clear of the centre, the grid and the HUD.
- **Regression after the change** (run on `98058cd`):

  | Suite | Result |
  |---|---|
  | unit | 69/69 |
  | qa | 65/65 |
  | phone | 46/46 |
  | restore | 7/7 |
  | offline | 6/6 |
  | edges | 4/4 (56/56 positions) |
  | visual T37 | 5/5 |

### 7.2 Opportunities (recommendations; costs in §10)

| Item | Proposal | Why it helps |
|---|---|---|
| Spatial depth | Anchor the grid to the world (in Sortie it moves with real travel instead of scrolling); dust parallax tied to velocity | Real motion cues; speed is readable |
| Planets and moons as landmarks | 3–4 bodies spread around the horizon (giant, moon, distant sun glare, nebula band) at fixed bearings | With a rotating camera they become a compass: orientation without a HUD |
| Asteroid fields | First decorative: an instanced belt beyond the arena edge, slow rotation. Later, optional gameplay rocks as simulation entities (cover, hazards) in specific encounters | Depth and scale; later tactical terrain. Gameplay rocks must be seeded entities in the snapshot |
| Orbital structures | One distant station or derelict silhouette with blinking beacons at the arena edge; later the objective in a "defend the relay" encounter | Sense of place; a natural objective |
| Environmental movement | Planet rotation, wisp drift, slowly passing debris; all stop with reduced motion | Life without clutter |
| Varied encounter environments | Sector themes every 5 waves: nebula tint, landmark set, debris type (uniform and texture swaps, no new shaders) | Progress you can see, at almost no cost |
| Enemy visibility and threat | A floor ring or underglow under each enemy (Sortie); edge-of-screen threat markers coloured by type; brighter rim lighting on approach; a boss telegraph glow | Threat bearing and type at a glance; fixes F5 readability |

Rule kept throughout: nothing large between the ship and the combat plane. Environment objects stay beyond the arena edge or far below or above the plane.

---

## 8. Combat and progression

### 8.1 Current combat (verified)

- **Enemy types differ only in numbers.**
  - Drone: hp 1, speed 3.9, size 0.65. Fighter: 2, 2.7, 0.9. Bomber: 4, 1.55, 1.2 (`data/enemies.js`).
  - All three share one behaviour (home, drift, aimed shot with spread every 1.3–4.3 s).
  - The type mix unlocks by wave (`enemies.js:34`).
- **Boss:**
  - Hp 20 + 2·wave; tracks the ship sideways and holds at z −18 (`enemies.js:27,51`).
  - Fires a second shot after wave 5. It has no phases and asks for no decisions.
- **Ship weapons:**
  - Every ship fires the same bolt; only Nova and Zeus fire two.
  - The dossier promises more: "twin-bolt cannon" (Viper), "cloaking burst" (Wraith), "void beam cuts through shields" (Seraph). None of it is implemented (`data/ships.js`, `weapons.js:15`).
  - The dossier stats `sp/fp/hu/sh/ag/en/rof` are display only; gameplay uses `hp`, `ms`, `fMs`, `mv`.
- **Upgrades:** 7 run upgrades drawn 3 at a time; EMP (special) and heavy bolt (secondary) exist on every device.

### 8.2 Recommendations (each needs approval: they change mechanics in Sortie)

- **Behaviours, not numbers:**
  - **Drone, flanking swarm:** enters from the sides or rear in pairs and makes fast passes. Teaches lead and rotation.
  - **Fighter, strafing run:** turns to face you, telegraphs with a nose glow (0.4 s), fires a short burst, then breaks away. Teaches timing and sidestepping.
  - **Bomber, armoured front:** front hits are deflected (armour ping) and the engines at the rear are weak. It lays slow mines in its wake. Rewards flanking; this is where rotation matters.
  - **Later, carrier:** slow; launches drones until destroyed. A priority-target decision.
- **Directional awareness:** edge threat markers (type-coloured; they pulse when the enemy is about to fire), damage-direction arcs, stereo panning, and a radar in the ship's own frame (fixes F8).
- **Boss with decisions:**
  - Phase 1: shield pylons on the flanks; destroy them in either order (left first opens the beam side, right first the hangar side).
  - Phase 2: a telegraphed sweeping beam (move out of its arc) while it launches drones (clear them or focus the core).
  - Phase 3: the weak point is exposed at the rear while it turns. This pays off positioning, not damage per second.
- **Weapon identity** (makes the dossier true):

  | Weapon | Ship(s) | Behaviour |
  |---|---|---|
  | Twin pulse | Viper | 2 parallel bolts |
  | Quad cannon | Titan | 4-bolt short spread |
  | Burst laser | Phantom | 3-round fast burst |
  | Dual cannon | Nova | as today |
  | Plasma dart | Wraith | piercing |
  | Ion storm | Zeus | arcs to 1 nearby enemy |
  | Void beam | Seraph | short charged beam that ignores bomber armour |

  Balance each against the current damage per second so unlock pacing holds.
- **Impact feedback:** hit sparks on the hull at the impact point, a small knockback on bombers, a camera kick limited by reduced motion, and explosion size by type. Particle budgets stay within T37c.
- **Not recommended:** more enemies, more bullets or more particles as the main lever.

### 8.3 Player identity and long-term engagement (current state verified, proposals recommended)

| Area | Today (verified) | Proposal |
|---|---|---|
| Pilot profile and ranks | Rank from lifetime kills (8 ranks) | Keep the kill thresholds (no rank moves for existing saves); add a **service record** per ship: kills, best wave, accuracy, time flown |
| Ship unlocks | 5 waves / 10 waves / 500 kills / 1000 kills | Keep. Add **ship mastery**: cosmetic liveries and decals earned per ship. No power creep |
| Records | Top 20 by score, ship name | Separate tables for Classic and Sortie; add accuracy and wave |
| Medals | 12. Note: "Survive to Wave 5" requires reaching wave 6 (`g.wave>5`, `achievements.js:8`) | Fix the wording; add skill medals (flank kill on a bomber, 70% accuracy wave, boss without hull damage) |
| Daily challenge | Date seed, Viper only, one attempt. The seed is shared with combat randomness, so two players' missions diverge as soon as they play differently (verified, code: one `G.rng` stream) | Separate spawn and combat random streams (Sortie), so every player meets the same waves; a daily modifier (e.g. asteroid sector); show your past daily results. **No streak penalties** |
| Mission results | Score, wave, kills, best combo, time, high score, medals | A debrief: accuracy (shots and hits), damage taken by direction, what destroyed you, rank and unlock progress gained this run |
| Phone controller | Stick plus FIRE / EMP / BOLT / PAUSE; vibration exists on the phone side | Later: hull and ammo mirrored to the phone and haptics on hit or kill. Needs a desktop-to-phone status message, so it is a separate small protocol addition, out of 2.2 core |

**Not proposed:** login rewards, loot boxes, timers or energy systems, streak loss, nagging notifications. Multiplayer and co-op remain separate research and are not in this scope.

---

## 9. Mobile and desktop implications (Sortie)

| Device | Mapping | Change needed |
|---|---|---|
| Keyboard | W/↑ thrust, S/↓ brake, A/D or ←/→ turn; Space fire; E/Shift EMP; Q bolt (unchanged) | New meaning of mx/my in Sortie only |
| Mouse | Optional "mouse aim": the ship turns towards the cursor's point on the plane (exact raycast to the plane), within its turn rate; click fires | New `aim` field in TickInput (a world bearing) |
| Gamepad | Left stick turn/thrust; optional twin-stick: right stick sets the heading (axes 2/3 are unused today) | Read axes 2/3 |
| Touch | Floating stick: x = turn, y = thrust (or the stick direction = travel direction in the fixed camera); FIRE / EMP / BOLT unchanged; optional aim assist (§6) | Layout unchanged; the safe-zone measurement now frames the camera instead of clamping the simulation |
| Phone controller | Protocol 2 stick → turn/thrust; buttons unchanged | **None** (no protocol, relay or pairing change). A second stick (twin-stick) would be protocol 3: deferred |
| Portrait | The forward view runs along the long axis: more look-ahead. Threat markers along the edges | Camera framing per aspect |
| Landscape | Wider flanks visible; HUD side columns | Same |

---

## 10. Performance implications

Measured today (SwiftShader, so relative numbers only):

| Measure | Value |
|---|---|
| Calm gameplay, high / medium / low tier | 20–24 / 20–21 / 18–20 draw calls; ~4.9–5.1k triangles; 22 shader programs |
| Combat, T37c on `98058cd` | 43–105 draw calls, 5.9k–9.0k triangles, 12–16 lights, ≤ 71 particles |
| Budgets (T37c) | ≤ 260 draw calls, ≤ 160k triangles, ≤ 16 lights, ≤ 400 particles |

Estimated additions for Sortie (to be measured in each phase):

| Addition | Draw calls | Triangles (high / medium / low) | Notes |
|---|---|---|---|
| Decorative asteroid belt (InstancedMesh, 1–2 shapes) | +1–2 | 150 / 90 / 45 rocks × ~80 ≈ 12k / 7k / 3.6k | Count scales with the existing `q.stars` factor |
| Landmark bodies (2 more) | +2 | ~2k | Same shader as the current giant and moon |
| Station silhouette | +2 | ~1.5k | Emissive beacons are sprites, not lights |
| Threat markers | 0 (DOM) or +1 (sprite batch) | — | Capped at the enemy maximum (15 + boss) |
| Enemy floor rings | +1 (instanced) | ~0.5k | |
| Lights | **0** | — | The fixed light count of 16 must hold (shader-stall safeguard) |

- Total worst case is about 125 draw calls and 25k triangles, well inside the budgets.
- The quality tiers, adaptive resolution, start-up shader warm-up and pooling all stay. New entity kinds join `prewarm()` so nothing compiles mid-fight.
- **Hypothesis:** a rotating chase camera increases overdraw from the sky dome and wisps only marginally. Measure it on the iPhone retest device.

---

## 11. Risks and dependencies

| Risk | Impact | Mitigation |
|---|---|---|
| "Feel" needs real-device tuning | High | Playtest gate after the flight prototype; the iPhone retest from Phase 2.1 is still pending and should be done first |
| Rotating camera disorients some players | Medium | Fixed-orientation option; reduced motion defaults to it; turn-rate damping |
| Maintaining two modes | Medium | Classic frozen (hash-tested); Sortie gets its own modules (`game/sortie/*`) sharing the core |
| Snapshot version 2 | Medium | v1 → v2 migration (defaults); keep restoring v1 snapshots; restore tests in both modes |
| Cross-engine float determinism (`Math.sin`, `atan2` may differ between browser engines) | Low today, the same as now | The desktop stays the only authority; snapshots move state rather than replaying it. Do not depend on bit-exact replays across browsers |
| Kill-rate changes alter unlock pacing (kill-based unlocks) | Medium | Balance weapon damage per second against Classic; telemetry-free check: scripted bot runs comparing kills per minute |
| Test suite time (the sequential regression run already takes tens of minutes) | Medium | Sortie suites as separate files; run Classic suites unchanged |
| Low-end phones | Medium | All new environment counts scale with tiers; budgets enforced by T37c |
| Scope creep | High | Phases below each end in a review; nothing in §8 starts without approval |

Dependencies:
- The user's approval of this report.
- The pending iPhone phone-controller retest.
- No new infrastructure, services or paid components.

---

## 12. Proposed implementation phases (each ends with tests and a review)

| Phase | Content | Visible change |
|---|---|---|
| **2.2a Foundations** | Planar kinematics module; swept segment-vs-circle collision; intercept solver; per-type hit radii (Sortie data); separate spawn/combat RNG streams (Sortie only); snapshot v2 + migration; mode flag; Classic untouched | None |
| **2.2b Flight prototype** | "Sortie (experimental)" in the menu. Heading flight, chase camera plus fixed-camera option, world-space arena bounds, ring spawning with today's three enemy types, heading reticle, threat markers, all input devices including protocol-2 phone. **Playtest gate (your decision)** | New mode only |
| **2.2c Aim and feedback** | Lead indicator, hit markers, health pips, damage arcs, optional mobile assist, ship-frame radar | Sortie |
| **2.2d Combat** | Drone, fighter and bomber behaviours; boss phases; weapon identities; balance pass | Sortie |
| **2.2e Environment** | Landmark ring, asteroid belt, station, sector themes, tiers | Sortie, plus optional backdrop for Classic |
| **2.2f Progression** | Debrief, service record, mastery cosmetics, per-mode records, medals, daily improvements (all additive `cd_v3` keys) | Menus |

## 13. Tests required per phase

| Phase | Tests |
|---|---|
| All | Full existing regression (unit, qa, phone, restore, offline, edges, visual T37) with **Classic state hashes identical to the pre-2.2 baseline**; `main` untouched |
| 2.2a | Unit: kinematics (turn rate, drag, bounds), swept collision (no tunnelling at 4× speed), intercept solver (moving and stationary targets, no-solution case), RNG stream separation (same spawn sequence for different combat inputs), snapshot v1 → v2 migration and v2 round trip, `stateHash` stability |
| 2.2b | E2E: Sortie start, play, pause, restore (F-tests in Sortie); determinism (same seed and inputs → same hash, run twice); input mapping per device (keyboard, gamepad incl. axes 2/3, touch stick, phone protocol 2 decode → turn/thrust); responsive layout at the 15 viewports (threat markers and reticle clear of the HUD); offline; reduced motion → fixed camera |
| 2.2c | **Aim probe as a test:** reticle on the bolt path (0 px error); lead-aimed shots on reachable targets ≥ 95% hit; assist never bends more than 3°, never fires, Off means exactly no bend; hit-marker events equal hit events |
| 2.2d | Behaviour unit tests (strafing telegraph precedes fire by ≥ 0.4 s; bomber front deflection; boss phase transitions from seeded runs); kills-per-minute bot comparison per ship vs Classic within ±15% |
| 2.2e | T37c budgets per tier with the environment on; programs stable over 20 s (T17); no new lights; visual screenshots at desktop, portrait and landscape; scan proving no object larger than 3° within 100 units of the camera except the ship |
| 2.2f | Save compatibility: old `cd_v3` saves load, ranks and unlocks unchanged; new keys additive; records split per mode; medal unit tests |

## 14. Do NOT change

- SessionState architecture, the fixed 1/60 s step and tick order, the seeded RNG approach, named timers, snapshot/restore semantics (only additive v2), and the desktop as the sole simulation authority.
- **Classic mode rules and code paths**, so its hashes, balance and records hold.
- The localStorage key `cd_v3` and the existing keys' meaning (rank thresholds, unlock rules, medal ids).
- Phone-controller protocol 2, pairing, the relay, Cloudflare infrastructure, the CSP, and the 8 s first-connection wait.
- Offline play and the service worker; standalone play without network.
- Mobile controls layout and settings (Sortie reuses them).
- The visual identity (palette, typography, liveries, HUD style) and the performance safeguards: quality tiers, governor, fixed light count, start-up shader warm-up, pooling.
- `main` and production. No deploys, no paid services, no multiplayer in this phase.

---

*Prepared on `feature/cosmic-defender-upgrade`. Awaiting review; nothing in §5–§12 will be implemented until approved.*
