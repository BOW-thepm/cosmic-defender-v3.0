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
