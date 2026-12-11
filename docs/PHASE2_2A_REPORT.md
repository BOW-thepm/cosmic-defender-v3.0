# Phase 2.2a — Hidden groundwork for the 2.5D flight model

Branch `feature/cosmic-defender-upgrade`. Approved scope: groundwork only, **invisible to players**.
- No Sortie menu entry.
- Classic unchanged.
- Phone-controller protocol, pairing and relay untouched.
- No deploys, no paid infrastructure.

## 1. Plan (written before implementation)

### 1.1 Principles

- **Nothing new is reachable from the game.** The new modules are not imported by `main.js` or by any module it loads, so Vite leaves them out of the player bundle.
  - The only shipped changes are a few guarded lines in `snapshot.js` and `restore.js`, plus one inert field on `G`.
  - Players cannot create Sortie state. A Sortie snapshot is refused by the page's `restore()` until 2.2b.
- **Classic is frozen and proven frozen.**
  - Before any source change, a baseline of 12 seeded, scripted, 6-minute Classic missions was captured: 2 viewports × 2 ships × 3 seeds, boss waves included. It is in `tests/e2e/baselines/classic-hashes.json` (commit `63c807e`).
  - The new test `classicHash.mjs` (T38) requires every checkpoint hash to stay identical.
  - A Classic snapshot keeps exactly today's format (`v: 1`, same keys).
- **One source of truth for orientation.**
  - Ship heading → visible yaw → muzzle positions → bolt direction → reticle → camera framing all come from the same functions in `src/sim/sortie/frame.js`.
  - Tests check each link with three.js itself, not with re-derived maths.
- **Pure, seeded, serialisable.**
  - Every new simulation function takes plain data plus a fixed `dt`, uses no wall-clock time, no `Math.random` and no meshes, and returns plain data.
  - Sortie gets its own spawn RNG stream, so combat randomness cannot change which waves a player meets (fixes the daily-challenge divergence for Sortie; Classic keeps its single stream).

### 1.2 Coordinate conventions (Sortie)

| Item | Convention |
|---|---|
| Combat plane | x–z at `PLANE_Y = 0` (the grid floor stays at y −5.5, below the plane) |
| Heading `h` | Radians. 0 = facing −z (Classic's forward). Positive = turning right (clockwise seen from above). Wrapped to (−π, π] |
| Forward / right | `forward(h) = (sin h, 0, −cos h)`, `right(h) = (cos h, 0, sin h)` |
| Ship mesh yaw | `rotation.y = −h` (ship models face −z). Enemy and boss models face +z, so their yaw is `π − h` |
| Bolts | Leave the muzzles with velocity `forward(h) × 40`. They do **not** inherit ship velocity, so the reticle line is exactly the bolt path |
| Reticle | On the plane at `muzzle + forward × range`, on the bolt path by construction |

### 1.3 Files

New, not imported by the game in 2.2a:

| File | Contents |
|---|---|
| `src/data/sortie.js` | Constants: plane height, arena radius and soft edge, bolt speed, range and radius, per-type hit radii (from the measured drawn sizes, F4), boss hit circles, flight tuning, camera rig distances |
| `src/sim/sortie/frame.js` | `forward`, `right`, `shipYaw`, `modelYaw`, `localToWorld`, `muzzles`, `boltVelocity`, `reticlePoint`, `wrapAngle` |
| `src/sim/sortie/flight.js` | `flightParams(ship, spdBonus)` (speed from `mv` as in Classic; turn rate from the dossier's `ag`); `controlsFromInput(tickInput)`; `stepFlight(pos, flight, controls, params, dt)` with world-space arena bounds |
| `src/sim/sortie/collide.js` | Swept segment-vs-circle (`segmentCircle`); relative-motion swept hit against a moving target with one or several circles in its own frame (`sweptTargetHit`) |
| `src/sim/sortie/intercept.js` | Closed-form lead solution (`intercept`) for 2.2c's lead indicator |
| `src/sim/sortie/bolts.js` | `fireBolts` (plain bolt records from the ship frame) and `advanceBolts` (move, expire at range, earliest swept hit per bolt) |
| `src/sim/sortie/state.js` | `createSortieState(seed)`, the separate spawn stream `spawnRand(state)`, and `isSortieSnapshot` |
| `src/render/sortieCamera.js` | Pure camera poses (`chasePose`, `fixedPose`) and `applyPose(camera, pose)`, for 2.2b |

Changed, all inert for Classic:

| File | Change |
|---|---|
| `src/core/state.js` | `G.sortie = null`: the Sortie block, always null in Classic. It is not in `SCALAR_FIELDS`, so Classic snapshots and hashes do not change |
| `src/sim/snapshot.js` | With `G.sortie` null: exactly the current v1 output. With it set: `v: 2`, `mode: 'sortie'`, a `sortie` block, and velocity vectors on entities. `applySnapshot` accepts v1 (sets `G.sortie = null`) and v2 |
| `src/game/restore.js` | Refuses a Sortie snapshot with a clear error until 2.2b wires the Sortie loop, so the Classic loop can never run Sortie state |

Tests:

| File | Covers |
|---|---|
| `tests/unit/sortie.test.js` | Frame and yaw against three.js; camera framing at three aspects; plane ↔ screen one-to-one mapping; "on screen = in space" agreement for bolt paths and hit circles; flight model; input mapping including protocol-2 packets; swept collision without tunnelling; intercept; bolts; RNG stream separation; snapshot v1/v2; deterministic integrated run; lead-aimed shots always hit |
| `tests/e2e/classicHash.mjs` (T38) | Classic determinism against the pre-2.2a baseline |
| Existing suites | Unit, qa, phone, restore, offline, edges, visual T37: unchanged and rerun |

### 1.4 Not in 2.2a

- No game-loop dispatch, no presentation of Sortie, no menu entry, no HUD elements, no enemy AI, no changes to input sources, touch layout, phone controller, pairing, relay, service worker or settings.
- Those start in 2.2b, after review.

## 2. What was built

The plan above was followed with no change of scope. Commits:

| Commit | Content |
|---|---|
| `63c807e` | T38 Classic determinism guard; baseline captured **before** any source change |
| `c17b69d` | The groundwork modules, the guarded snapshot/restore changes, unit tests |
| (this report) | Report and regression results |

### 2.1 The orientation → camera → fire → hit chain

All of it is derived from the heading through `src/sim/sortie/frame.js`. The tests check each link against three.js itself:

| Link | Guarantee | Test |
|---|---|---|
| Heading → visible ship | `rotation.y = shipYaw(h)` turns the model's nose (−z) exactly onto `forward(h)`; enemy and boss models (+z) use `modelYaw(h)` | `frame: the visible ship yaw …` (24 headings, three.js `applyEuler`) |
| Ship → muzzles → bolts | Muzzles 1.5 ahead of the ship's centre (dual guns ±0.42 across); velocity = `forward(h) × 40`, no inherited ship velocity | `frame: muzzles, bolt path and reticle …` |
| Bolts → reticle | The reticle is 24 units along the centre bolt line, so it sits on the real path by construction | same |
| Camera → screen | Chase camera: the ship is horizontally centred and the reticle straight above it, so the nose always points up the screen. Both rigs: on screen, the nose direction equals the bolt-path direction | `camera (chase\|fixed, desktop\|portrait\|landscape): the nose, bolt path and reticle line up` |
| Screen ↔ world | Every on-screen point of the combat plane maps back to exactly one world point (ray–plane round trip, error < 1e-6) | `… the combat plane maps to the screen one-to-one` (6 rig/aspect combinations) |
| On screen ⇔ in the simulation | For 1,500 random shots per rig and aspect, "the bolt path crosses the projected hit circle on screen" agreed with the simulation's swept collision **in every case** (hits and misses both well sampled) | `… lined up on screen ⇔ hit in the simulation` |
| Hit test | Swept segment-vs-circle in the target's moving frame: no tunnelling, even for a bolt 100× today's speed against the smallest drone; a target crossing a bolt within one tick is caught | `collide: …` (4 tests) |
| Boss shape | 3 circles in the boss's own frame cover every vertex of its hull outline (Classic's single 2.3 circle missed the outer wings, F4); they rotate with the boss | `collide: the boss circles …` |
| Whole chain | 300 seeded moving targets, all three types: turn to the lead point, fire, simulate → **300/300 hits**, deterministic. Aiming at the target's current position: 145/300 | `chain: turn to the lead point, fire, hit` |

Camera framing measured with the current rig values (`src/data/sortie.js CAMERA`):

| View (FOV) | Chase: ship / reticle from top | Fixed: ship / reticle from top |
|---|---|---|
| Desktop 16:9 (70°) | 67.4% / 38.8% | 72.7% / 26.9% |
| Portrait 390×844 (99.9°) | 60.3% / 43.4% | 63.3% / 36.4% |
| Landscape 844×390 (70°) | 67.4% / 38.8% | 72.7% / 26.9% |

Both keep the ship in the lower part of the screen and the reticle below the top HUD band (the HUD reaches about 23% on phones). These are starting values for 2.2b playtesting.

### 2.2 Other groundwork

| Module | Behaviour (tested) |
|---|---|
| Flight (`flight.js`) | Top speed = Classic's `mv × 9` (× Afterburner bonus); turn rate 1.6 + 2.4 × agility (the dossier's `ag` value, display-only in Classic); momentum with a 0.25 s response; quarter-speed reverse; coasting stops; heading wrapped to (−π, π]; bit-identical over 3,000 random ticks |
| Arena | World-space, so independent of screen shape (unlike Classic's screen clamp): soft push past radius 60, hard limit 68, never exceeded in a 60 s full-throttle test |
| Input | `controlsFromInput` reads the existing TickInput (moveX = turn, moveY = thrust). A real protocol-2 phone packet, through `RemoteSource` → `InputManager` → `sampleInput`, steers Sortie. The protocol's size, type byte, button bits and encoded bytes are asserted unchanged |
| Lead solver (`intercept.js`) | Closed form; 500 random cases satisfy "bolt travel = distance" and "target is there then"; returns no solution when the bolt can never catch the target |
| Spawn stream (`state.js`) | `rngSpawn`, seeded from the run seed. Interleaving any number of combat draws leaves the spawn sequence unchanged (the Classic daily challenge diverges for this reason) |
| Snapshot | Classic: version 1, exactly the same keys in the same order (asserted). Sortie: version 2 with `mode`, the `sortie` block (deep-copied) and velocity vectors on enemies and bolts; JSON round trip gives the same state hash; applying a v1 snapshot clears Sortie state; malformed v2 and unknown versions are rejected |
| Page restore | Refuses a Sortie snapshot before touching the current mission. Players cannot create one; this only protects against a crafted or future snapshot |

### 2.3 Why players cannot see any of it

- **Import-graph guard:** a unit test walks every static and dynamic import from `src/main.js` and `src/controller/main.js` (more than 40 files) and fails if any Sortie module is reachable.
- **Built bundle:**

  | Bundle | Before | After |
  |---|---|---|
  | `main-*.js` | 625.21 kB (168.02 kB gzip) | 625.61 kB (168.16 kB gzip) |
  | Other chunks | — | identical in size |

  The 0.4 kB comes only from the snapshot-version branch and the restore guard. None of the Sortie identifiers or constants appear in `dist/`.
- **Inert field:** `G.sortie` is always `null` in the shipped game. It is not a snapshot scalar, so Classic snapshots and hashes are unchanged (T38).
- **Not touched:** no menu entry, HUD, settings, input sources, touch layout, controller page, pairing, relay, service worker or Cloudflare configuration.

## 3. Findings for 2.2b (from building and testing 2.2a)

1. **Fixed (north-up) camera:** when the ship flies towards the camera, a reticle 24 units ahead lands behind the camera. 2.2b must clamp the drawn reticle to the screen edge in that view, or shorten it. The bolt path itself stays correct; the test checks it with a point in front of the camera.
2. **Lead matters even on the plane:** aiming at a moving target's current position hits 48% (145/300); with lead, 100%. The optional lead indicator planned for 2.2c is justified.
3. **Bolts do not inherit ship velocity.** This keeps the reticle exact while drifting. If playtests show the bolts feel "left behind" at top speed, the alternative is to inherit velocity and move the reticle with it; both are one-line changes in `frame.js`.
4. **Starting values are unplaytested:** camera rig distances, turn rates and the arena radius need tuning on the pending iPhone retest device before Sortie is shown to anyone.

## 4. Regression results

All suites ran on `c17b69d` (the groundwork commit), sequentially, with nothing else running.

| Suite | Result | Notes |
|---|---|---|
| Unit (`npm test`) | **106/106** | 69 existing + 37 new Sortie tests |
| **T38 Classic determinism** (`classicHash.mjs`) | **12/12 identical** to the pre-2.2a baseline | 2 viewports × 2 ships × 3 seeds, 6 minutes each, boss waves and one game over included |
| `qa.mjs build` | **65/65** | |
| `phone.mjs` | **45/46**: T35b below threshold in the full run; **passes 5/5** when run on its own | See below |
| `restore.mjs` | **7/7** | |
| `offline.mjs` | **6/6** | |
| `edges.mjs` | **4/4** (56/56 positions) | |
| `visual.mjs --fonts=real` (T37) | **5/5** | Lights ≤ 16, draw calls 45–85, triangles 6.0k–9.1k, particles ≤ 50, neon ≤ 0.07%, contrast OK |
| Restore guard in the real page (`docs/phase2_2/restore-guard-probe.mjs`) | Pass | A Sortie snapshot is refused with "Sortie missions are not enabled in this build"; the running Classic mission's hash is unchanged; `G.sortie` stays null; a Classic restore works; no page errors |

### T35b: pre-existing timing sensitivity, not a 2.2a regression

**What it checks:** T35b counts mission ticks during a fixed 2.5 s window right after a mission starts with the relay down, and requires more than 100. On this machine's software renderer (SwiftShader, no GPU), that sits right at the threshold. It failed in the full run (87, then 92 when rerun on its own).

**How it was checked:** the commit before 2.2a (`3521ffb`) was built in a separate worktree, and T35 was run alternately against both builds, five rounds each:

| Build | Ticks in the 2.5 s window | Passes |
|---|---|---|
| Before 2.2a (`3521ffb`) | 100, 107 (full suite); 102, 97, 106, 100, 100 (T35 only) | 3 of 7 |
| After 2.2a (`c17b69d`) | 87, 92 (full suite); 103, 105, 110, 105, 106 (T35 only) | 5 of 7 |

The failures come from the machine's speed during the long full run, not from the code: the shipped 2.2a change (one null check in snapshot code, one in restore) never runs during play. The threshold was set when software rendering here ran at about 110 ticks. A frame-rate-relative threshold for T35b could be considered separately; it was not changed here.

## 5. Confirmations

- **Classic unchanged:**
  - Rules, update order, random draws, records and snapshot format are unchanged.
  - T38 hashes are identical.
  - No Classic gameplay file changed (`player.js`, `weapons.js`, `enemies.js`, `waves.js`, `loop.js`, `lifecycle.js`, scoring, data files: untouched).
- **Not visible to players:** no menu entry, no UI; Sortie code is not in the bundle.
- **Phone controller:** protocol 2, pairing, relay, controller page and Cloudflare configuration unchanged (no files touched; the protocol bytes are asserted in tests).
- **Offline:** offline suite 6/6; service worker unchanged.
- **Branch:** work only on `feature/cosmic-defender-upgrade`; `main` untouched at `f5b30f2`; nothing deployed; no new services.

## 6. Proposed next step (not started)

**2.2b, flight prototype**, behind a QA-only entry point at first (for example `?sortie=1` in development builds), with no menu entry until you have seen it working:
- the Sortie step in the fixed-step loop;
- ship presentation with yaw from `shipYaw`;
- the chase camera from `chasePose`;
- ring spawning from the spawn stream;
- the on-screen reticle (clamped in the fixed view, see §3.1);
- threat markers;
- all input devices.

Awaiting your review.
