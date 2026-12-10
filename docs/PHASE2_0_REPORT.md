# Phase 2.0 report: session core, restore and offline cache

**Status: implemented on `feature/cosmic-defender-upgrade`, awaiting review. Phase 2.1 has not been started:**
- no Cloudflare (or other) infrastructure has been created;
- no relay dependency has been added;
- there is no device pairing.

`main` is unchanged.

Scope, as approved (D5, D6 of `PHASE2_ARCHITECTURE.md` revision 2):
- separate game state from rendering;
- snapshot and restore;
- fixed 60 Hz simulation;
- offline cache.

## 1. What was built

### 1.1 Game state separated from rendering
- **SessionState.** Every gameplay fact is plain data in `G` (`src/core/state.js`). Enemies, bullets and power-ups are records with a stable `id` and a `pos` vector; none of them holds a mesh. The ship is `{ pos, rz }`. The camera rig (`G.cam`) is also part of the state, because the Phase 1 on-screen clamp projects through it. Without it in the state, a restored mission would not clamp the ship the same way.
- **Presentation** (`src/render/present.js`). Each frame it keeps one pooled mesh per entity id, places it, and releases meshes whose entity is gone. These stay outside the state, are never saved, and never affect gameplay:
  - enemy and power-up rotation, computed from age;
  - hit flashes;
  - the ship's engine trail and glow pulse;
  - particles;
  - toasts;
  - audio.
- Gameplay modules no longer import meshes. They only push and splice records.

### 1.2 Fixed 1/60 s simulation (D5) and its safeguards

| Safeguard you asked for | How it is done |
|---|---|
| Fixed 1/60 s step, independent of the display | `FixedStepper` (`src/sim/time.js`) accumulates real time. Each frame runs 0, 1 or more ticks of `step()` (`src/game/loop.js`), each exactly 1/60 s. |
| Controlled, serialisable random numbers | A mulberry32 generator whose whole state is one 32-bit integer in `G.rng` (`src/sim/rng.js`, `src/sim/random.js`). It covers every gameplay draw: enemy type, position, fire interval and phase; enemy shot spread; power-up drop and type; and the level-up offers, now a Fisher–Yates shuffle instead of `sort(() => Math.random() - .5)`. Only cosmetic effects still use `Math.random`. A run's seed is random; the daily run's seed comes from the date. |
| Simulation time for timers and scheduled events | Time is `G.tick / 60`. The three delayed events (level-up after a cleared wave, boss warning off, boss spawn) are now named timers stored as data (`{ name, at: tick, seq, arg }`, `src/sim/timers.js`), with handlers registered by name. Weapon cooldown, bolt cooldown and enemy sway all read tick time. `Date.now()` is gone from gameplay: the mission time on the pause and game-over screens is now simulation time. |
| Inputs applied at defined steps | The InputManager is sampled once per frame into a `TickInput` (`src/sim/tickInput.js`). Movement, steering and held fire apply to every tick in that frame. Fire taps, EMP and bolt presses and drag distance apply to the first tick only, so a press is never doubled or lost. `step()` reads nothing else from devices, and tests feed `TickInput`s directly. The held-fire repeat accumulator moved into the state (`G.fireAcc`). |
| Consistent entity update order | `step()` runs in one documented order: tick and timers, ship, fire, abilities, bullets, enemies, power-ups, spawning, wave check, combo, regeneration, timed effects, reload, camera, medals. Within each list, entities update from last to first, as before. |
| Rendering independent, interpolated on 90/120 Hz | Before each tick, presentation records every entity's previous position. Each frame draws at `alpha` = leftover time ÷ 1/60 s between the previous and the current tick. This covers ship, entities and camera. Unit test: a 120 Hz display runs one tick every second frame, with alpha ≈ 0.5 in between. |
| No uncontrolled catch-up | At most 5 ticks per frame, and at most 0.25 s of real time counted per frame. Time beyond that is dropped, so a slow device runs the game slower instead of freezing in a catch-up spiral. Pause, menus, level-up and restore reset the accumulator. |

### 1.3 Snapshot and restore
- **Snapshot.** `snapshot()` (`src/sim/snapshot.js`) returns the full SessionState as JSON-safe data, covering every §6 field:
  - wave state and the UI phase;
  - ship and camera rig;
  - health, ammo, energy, weapons and abilities;
  - all enemies, bullets and power-ups with their ids;
  - score and combo, upgrades;
  - tick, pending named timers, the level-up offers, medals earned this run;
  - `isDaily`, `runId` (a `crypto.randomUUID()` per run), seed and generator state.
- **What a snapshot never contains:**
  - meshes or particles;
  - DOM or audio state;
  - anything from `localStorage`;
  - credentials.
- **Restore.** `restore()` (`src/game/restore.js`) works on any page, from any screen, and after any earlier mission:
  1. It drops the old mission's entities, timers, meshes and particles.
  2. It validates and applies the snapshot.
  3. It rebuilds the screens for the restored phase: HUD, pause panel, guide, level-up panel with the same three offers, and the boss warning.
- `stateHash()` gives a hash of the canonical form, used by the tests.

### 1.4 Offline cache (D6)

| Requirement | How it is done |
|---|---|
| Game starts offline after one online visit | `build/swPlugin.js` writes `dist/sw.js` at build time. It lists every built file (HTML, JS, CSS; three.js is bundled) and is versioned by a hash of their contents. Page loads are served from the installed version's cache. |
| Updates never interrupt a mission | A new version installs in the background and then **waits**. It takes over only when a page starts with no mission running (`src/core/offline.js` switches it in, then reloads once at startup) or when all game tabs have closed. A tab with a mission in progress is never reloaded. |
| Cached versions replaced safely and atomically | Each version has its own cache (`cd-shell-<hash>`). It is filled with `cache.addAll`: all files or nothing, and a partial cache is deleted. The old cache is removed only when the new version activates. |
| Pairing credentials and live session data never cached | Nothing is cached at runtime. Only the build's own files are ever stored. Other requests go straight to the network: API, relay and pairing paths, query strings, POSTs and anything cross-origin. Page URLs are matched to the cached `index.html`, so a query or `#fragment` is never a cache key. |
| Keeps the working version if an update fails | If any file of a new release fails to download, its install fails and the current version stays in control (T26d). |
| Storage eviction handled (mobile) | If the cache is gone, requests fall back to the network and the cache rebuilds itself in the background (T26e). After a mission ends, the game asks once for persistent storage (`navigator.storage.persist()`), which also protects the `cd_v3` save. It never asks at startup. |
| Development | The service worker registers only in production builds, on HTTPS or localhost. `vite dev` is unaffected. `vercel.json` serves `/sw.js` with `Cache-Control: no-cache`, so update checks always see the latest release. |

## 2. Results

RESULTS_PLACEHOLDER

## 3. Changes in behaviour you may notice
1. **Mission time** on the pause and game-over screens now counts play time only. It used to count wall-clock time, including pauses. This follows from removing `Date.now()` from gameplay.
2. **The daily challenge is the same mission for every player on a given day**, because its seed comes from the date. Before, it was a normal random run on the Viper.
3. **Low frame rates.** Below 12 fps the game now slows down (5 ticks per frame at most). Before, it slowed below 20 fps (50 ms frame cap). At normal frame rates nothing changes. On 90 and 120 Hz screens the simulation runs at 60 Hz with interpolated drawing. Before, it ran once per displayed frame.
4. **The camera** follows the ship in 60 Hz steps with the same easing as before, interpolated for drawing. It is no longer advanced per displayed frame.
5. **Engine-trail puffs** are spawned per drawn frame rather than per simulation step. This is cosmetic.

Gameplay rules and balance are unchanged:
- speeds, damage, spawn rates, drop chance, cooldowns and timer lengths;
- the Phase 1 fixes.

The only difference is where the random numbers come from. T21 still clears waves 1 and 4 and keeps the boss at z −18.

## 4. Remaining limitations
1. **Portrait clamp after a desktop → phone restore** (architecture §13, limitation 6).
   - The ship keeps its world position. If the phone cannot show it there, the Phase 1 clamp moves it on the first tick. In F1, a ship steered to x = 9.7 on the desktop appears at x ≈ 4.3 on a 390×844 phone. From then on the two copies legitimately differ, because the ship is somewhere else.
   - In the tests, the desktop's rest position is below the portrait safe area, so copy C always diverges after the first tick. T25 therefore checks C differently:
     - C equals A exactly at restore;
     - after one tick, every fact the ship's position cannot affect is equal;
     - the ship is on screen.
2. **Medals depend on the device's saved progress.** `checkAchs` compares against the medals already saved in `cd_v3` on that device. Two devices with different save files can therefore award a medal at different moments. Gameplay is unaffected. Hash comparisons leave out `runAchs`, and Phase 2.2 handoff will carry the medals earned in the run.
3. **Determinism holds within one browser engine.** It relies on IEEE-754 doubles and `Math.sin` / `Math.sqrt`.
   - The tests prove it for Chromium on one machine: A, B and C are separate pages and contexts.
   - Engines may differ in the last bit of `Math.sin`. Phase 2's design does not depend on bit-exactness across devices: only the authority simulates, and a handoff transfers the snapshot rather than replaying inputs.
4. **Offline start needs one online visit**, and a browser that supports service workers (all current ones). Private browsing modes may discard the cache when the window closes.
5. **The first deploy with a service worker** reaches existing visitors on their next visit. The page they already have open has no worker yet, and that is harmless.
6. **The update is applied by one reload at startup**, only when no mission is running and within 15 s of the page opening. Later updates wait for the next start.
7. **Cosmetic state is not restored:** particles, hit flashes, music position, toasts and the kill feed. This is by design (§6).
8. **Real devices.** Everything here was tested in headless Chromium, with real input events, emulated phones and Playwright's offline mode. The Phase 1 real-device acceptance checks (`PHASE1_DEVICE_ACCEPTANCE.md`) still apply. Two items worth adding to that checklist:
   - an offline start on an iPhone and on an Android phone after one visit;
   - smoothness on a 120 Hz screen.

## 5. Regressions
REGRESSIONS_PLACEHOLDER

## 6. Files

New files:
- `src/sim/`: `time.js`, `rng.js`, `random.js`, `timers.js`, `tickInput.js`, `snapshot.js`
- `src/render/present.js`
- `src/game/restore.js`
- `src/core/offline.js`
- `build/swPlugin.js`, `build/sw-template.js`
- `tests/unit/sim.test.js`
- `tests/e2e/restore.mjs`, `tests/e2e/offline.mjs`

Changed files:
- `src/core/state.js`
- `src/game/` modules: `player`, `weapons`, `enemies`, `abilities`, `powerups`, `waves`, `scoring`, `lifecycle`, `loop`
- `src/render/entities.js`
- `src/ui/hud.js`
- `src/debug/qaHook.js`
- `src/main.js`
- `vite.config.js`, `vercel.json`
- QA scripts: helper `posOf()`, so the same checks run on the original game and on the new build.

Removed:
- `src/core/clock.js` and its unit test. GameClock is replaced by tick time and named timers.
