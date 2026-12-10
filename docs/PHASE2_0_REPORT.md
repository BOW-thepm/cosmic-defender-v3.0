# Phase 2.0 report: session core, restore and offline cache

**Status: Phase 2.0 approved at review.** After the review, the ship edge-sink defect (present since Phase 1) was fixed as approved. That fix is described in §5.1 and is awaiting review. Phase 2.1 has not been started:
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

All runs use Playwright with Chromium (SwiftShader) on the built game. Raw results:
- `docs/qa/phase2.0-build.json`, `docs/qa/phase2.0-legacy.json`;
- restore details in `docs/qa/phase2.0-restore.json`;
- screenshots in `docs/qa/screenshots/phase2.0/`.

| Suite | Result |
|---|---|
| Unit tests (`npm test`) | **42 / 42 pass**. New in 2.0: generator sequence and state copy, shuffle, fixed step at 60 Hz and 120 Hz, catch-up cap, named timers fire in order and after a copy. New with the edge fix: 5 clamp tests (§5.1). The GameClock tests were removed with GameClock. |
| Full QA, new build (`npm run qa`) | **65 PASS, 0 FAIL**: T01–T19, T21–T24 unchanged and passing; T20a–f **0 defects at all 15 viewports**; T25a–g (all six restoration scenarios), T26a–f, T27; new with the edge fix: T28a–d. |
| Same suite on the original game (`npm run qa:legacy`) | 20 PASS, 23 expected DEVIATION, 0 FAIL. T25, T26 and T28 are expected deviations: the original has no snapshot/restore and no offline cache, and its ship sinks along a side edge. T27 passes on the original too. |
| Standalone (T27) | The whole suite ran with every outside host unreachable: relay, STUN, TURN, CDNs. All traffic goes to a dead local proxy, and a probe request to an outside host failed. No startup delay or errors were caused. |

Phase 1 numbers held steady (final run, after the edge fix):
- T17: shader programs unchanged between 5 s and 20 s of fire, and 1 geometry of growth.
- T21: wave 1 cleared at 31.0 s of game time, wave 4 at 47.5 s; the boss held at z −18, minimum distance 23. Clear times vary from run to run with the random seed: 31.0–36.3 s and 47.4–55.4 s over the runs made during Phase 2.0.

Raw results for the edge fix: `docs/qa/phase2.0-edges.json` (fixed build) and `docs/qa/phase2.0-edges-prefix.json` (the same test on the pre-fix build).

### 2.1 The six restoration scenarios (T25, §10.1)
Each fixture is built by real play on page A:
- waves cleared by destroying spawned enemies;
- upgrades picked from the offered three;
- power-ups dropped by kills and collected through the normal path;
- the clip emptied with held fire, EMP and bolt used through tick input.

| Fixture | At the snapshot | Round trip | §6 fields (9 rows) | A = B, 600 ticks | Phone C | Other checks |
|---|---|---|---|---|---|---|
| F1 mid-wave combat | wave 3 after 2 upgrades; 7 enemies of 2 types with 2 health values; 7 player and 9 enemy bullets; 2 power-ups; rapid fire and ×2 score running; combo ×6; reload half-way (0.82 s left); EMP 96 % charged; bolt cooling down; shield regenerating | equal | all kept | 10/10 hashes | **10/10 identical** | Ship steered to x = 8.0 on the desktop is clamped to 3.8 on the phone; every other fact is equal after the tick |
| F2 boss warning | wave 5, warning shown, boss spawn timer pending | equal | all kept | 10/10: the boss spawns on the same tick | clamp moved ship | Warning banner shown after restore |
| F3 boss fight | boss alive at reduced health, boss shot in flight, 3 regular enemies, Nova on the field | equal | all kept | 10/10 | **10/10 identical** | Boss mesh present |
| F4 level-up open | wave 3 cleared, three offers | equal | all kept | 10/10 | clamp moved ship | All three pages show the same three upgrades; clicking the second gives the same state hash on A, B and C |
| F5 paused, guide from pause | guide open over the pause menu in combat | equal | all kept | 10/10 | clamp moved ship | Restored with the guide showing; closing it returns to the pause menu (T22b path); resume continues |
| F6 daily run | daily, Viper, combat with bullets, power-ups, rapid fire and combo | equal | all kept | 10/10 | clamp moved ship | Daily seed derived from the date |

Every fixture also passed these checks:
- **Rendering.** Mesh count per kind equals entity count per kind (enemies, boss, power-ups, player bullets, enemy bullets, ship). The menu is hidden, the HUD is shown, and the arena is not blank.
- **No leakage.** Each restore page first ran a different mission: another ship, entities in flight, and a level-up timer pending. After restore, no extra pooled mesh and no timer from it remained.
- **Page errors.** No page errors on any page (T25g).

**About copy C (390×844 portrait).** A, B and C are first compared one tick after restore:
- A and B: the full hash is equal;
- A and C: every fact the ship's position cannot change within a tick is equal.

In F1 and F3 the ship stayed inside the phone's view, so C matched A exactly for all 600 ticks. In F2, F4, F5 and F6 the scripted steering took the ship below the phone's safe area. The on-screen clamp then moved it, so the run legitimately diverged from that tick. That is the documented limitation 6 (§4 below).

### 2.2 Offline cache (T26)
| Test | Result |
|---|---|
| T26a Offline after one online visit | Started offline and played 300 ticks with firing |
| T26b Nothing outside the build cached | 1 cache, holding exactly the 3 build files. Requests for `/api/session?token=…`, `/relay/connect?pair=…` and `/pair/claim?code=…`, a POST, and a page URL with `?pair=…#key=…` left nothing in the cache. |
| T26c Update during a mission | The new version waited while the mission ran. The mission tab was not reloaded and kept playing. A new tab started on the new version, and the old cache was removed. |
| T26d Failed update | A release whose file list included a missing file never installed. The working version stayed in control and still started offline. |
| T26e Eviction | After all caches were deleted, the game loaded from the network, the cache rebuilt itself, and the next offline start worked. |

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
   - The ship keeps its world position. If the phone cannot show it there, the on-screen clamp moves it on the first tick, only along the axis that is out of view (§5.1). In F1, a ship steered to x = 8.0 on the desktop appears at x ≈ 3.8 on a 390×844 phone. From then on the two copies legitimately differ, because the ship is somewhere else.
   - T25 shows both cases. Where the ship stays inside the phone's view, the phone runs identically (F1, F3: 600 ticks). Where it does not, the runs diverge from the clamp onwards, and T25 checks that only the clamp differs.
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
**No regressions found.** The full Phase 0/1 suite passes unchanged in what it checks, on all 15 viewports. These test changes were needed, none of them weakening a check:
- Tests that read or moved entities through `mesh.position` now use a helper `posOf()`, which reads `pos` on the new build and `mesh.position` on the original. This keeps the comparison suite runnable on both.
- T20's menu measurement now waits for the menu's 0.48 s fade-in to finish, as the other T20 screens already did. One run on a heavily loaded machine measured mid-animation and reported a 6 px overflow at 667×375. The same build measured 0 px once the animation had finished.
- With the edge fix, T23d (the touch BOLT button costs 30 energy) now subtracts the energy that regenerated between the shot and the reading, measured in game time. In one loaded run the shot cost the correct 30, but about 0.3 s of play passed before the test read the energy (regeneration is 10 per second), so it read 27 and failed. The check is unchanged and still requires 28–32. In the final run it read exactly 30.
- T28 times its phases in game ticks rather than wall time, for the same reason (§5.1).

### 5.1 Fixed after review: the ship sank along a side edge (present since Phase 1)
**Defect.** If the player held the ship against the left or right edge, it slowly sank: holding → for 8 s moved it from y = 0 to y ≈ −4.2. It was found during Phase 2.0 and confirmed identical on the Phase 1 build (`72b5c0f`), so it was not a regression. The fix was approved at the Phase 2.0 review.

**Cause.** The on-screen clamp (`clampToView`, `src/render/viewport.js`) found the nearest allowed screen point, then moved the ship along the camera ray through that point to the ship's depth. The camera sits above and behind the ship and is turned slightly toward it, so that ray is not level. Each tick the ship was pushed past the edge and pulled back a little lower. The camera follows the ship, so the error repeated every tick, and the ship crept down the edge. The same mechanism also moved the ship sideways along the top and bottom edges, but only very slightly (about 0.004 units).

**Fix** (one function in `src/render/viewport.js`; no other gameplay code changed):
- **Per-axis clamp.** A side edge now changes only the ship's x; the top and bottom edges change only its y. For the axis that is out of bounds, the clamp solves exactly for the world coordinate that puts the ship's edge on the safe-area boundary, keeping the other two coordinates. Along a world axis the projected screen position is a ratio of two linear terms, so this is one division, not a search.
- **x first, then y.** Which HUD panels or touch controls limit the ship vertically depends on its horizontal position, so x is settled first.
- **Exact contact.** The ship's on-screen size shrinks slightly as it moves inward. The old clamp measured that size before moving, so it stopped a few pixels short of the edge. The clamp now re-aims a clamped axis at its edge until it settles, in two or three passes, so the ship rests exactly on the safe boundary.
- **Unchanged:** the world limits (x ±12, y −5 … 6.5), the safe-area rectangle, the measured HUD and touch-control zones with their 6 px gap, ship speeds, and the camera follow.

**Tests added.**
- *Unit tests* (`tests/unit/viewport.test.js`, 5 new):
  - a side edge changes only x, and the ship's edge lands exactly on the boundary;
  - the top and bottom edges change only y;
  - in all four corners the whole ship ends inside the rectangle;
  - a ship already inside is not moved;
  - pushing right for 480 ticks with the camera following leaves y at exactly 0.
- *T28* (`tests/e2e/edges.mjs`, now part of `npm run qa`). Three viewports: desktop 1280×800 with the keyboard, and phone landscape 844×390 and phone portrait 390×844, each with the keyboard, the virtual joystick (real multi-touch events) and drag-to-steer (repeated swipes). In every combination the ship starts at the centre and is driven into each of the **4 edges and 4 corners**: 7 combinations × 8 directions = 56 runs. Each run checks four things:
  - **T28a, edges.** The axis along the edge stays where it was (0). It may move only to keep the ship clear of a HUD panel or touch control in line with it, and the test checks that the ship then rests exactly on that zone's limit. Over the second half of a 2.4 s hold the ship may not move more than 0.05 world units.
  - **T28b, corners.** The ship comes to rest in the corner.
  - **T28c, view and HUD.** The whole ship is on screen and clear of the HUD panels (score, health, wave, buttons, ammo row) and of the touch controls.
  - **T28d, collisions.** An enemy placed on the ship at that edge or corner damages it and is removed.
- *Load-independent timing.* Each phase of T28 is measured in game ticks, not wall time, because on a loaded machine the game deliberately slows down. On desktop the mouse rests at the screen centre, because the game steers toward the pointer by design. Drag runs count swipes, because drag moves the ship by finger distance. T28 passes alone, inside the full suite, and with two extra pages running missions with held fire in the same browser.

**Before and after** (T28, same test, same machine):

| | Pre-fix build | Fixed build |
|---|---|---|
| T28a edges: position kept along the edge | **FAIL, 20 / 28.** All 8 desktop and portrait side-edge runs failed, for every input. Desktop: the ship sank to y ≈ −2.75 within 4.6 s of play and was still sinking 0.8–0.9 units in the last 1.2 s. Portrait: it sank to y ≈ −0.9 with the keyboard or joystick and to −0.24 with drag. | **PASS, 28 / 28.** Desktop and portrait side edges hold y = 0 exactly (drift 0.000). |
| T28b corners: ship at rest | PASS, 28 / 28 | PASS, 28 / 28 |
| T28c on screen, clear of HUD and touch controls | PASS, 56 / 56 | PASS, 56 / 56 |
| T28d collisions at the edge | PASS, 56 / 56 | PASS, 56 / 56 |

Where the ship stops (world units, keyboard):

| Viewport | Left / right edge | Top / bottom | Notes |
|---|---|---|---|
| Desktop 1280×800 | x −9.46 / 9.40 at y 0 | y 6.15 / −4.50 | Pre-fix: y ≈ −2.75 after 4.6 s and still sinking. |
| Phone landscape 844×390 | x −11.86, y 2.27 / x 11.13, y 3.70 | y 5.01 / −4.91 | The ship rises to stay above the joystick (left) and the fire buttons (right). This is the Phase 1 zone rule, unchanged, and T28 checks that the ship rests exactly on the zone limit. With drag-to-steer there is no joystick, so on the left the ship goes to the world limit x −12 at y 0. |
| Phone portrait 390×844 | x −3.73 / 3.71 at y 0 | world limits y 6.5 / −5 | Pre-fix: y ≈ −0.95 and sinking. |

**Effect on the rest of the game.**
- **Restore (T25).** All six fixtures still pass: A = B 10/10 everywhere, and the phone copy is identical for all 600 ticks in F1 and F3, as before. In F2, F4, F5 and F6 the phone copy diverges only through the clamp, and every non-position fact is still equal one tick after restore.
- **Phone restore position.** F1's desktop ship at x = 8.0 still appears at x = 3.8 on the phone. Its height is now kept where it was, instead of being dragged down along the camera ray.
- **Layout (T20e).** At all 15 viewports, in all four corners, the ship stays on screen and clear of the HUD and the controls.
- **Touch (T23b).** The joystick edge check still passes.

**Standing requirements, kept for all later work** (also recorded in `PHASE2_ARCHITECTURE.md` §13):
- **Portrait restoration** may adapt the ship's position to the new viewport, but must not unintentionally alter the rest of the mission state. T25 checks this one tick after every restore into a phone, and later handoff tests must keep that check.
- **Slow devices** must stay controlled and predictable: no uncontrolled catch-up. The step limits (at most 5 ticks and 0.25 s of real time per frame; the excess is dropped) are part of the contract. Handoff, reconnect and catch-up code must not bypass them, for example by replaying a backlog of ticks in one frame.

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

Edge fix (§5.1):
- changed `src/render/viewport.js` (per-axis clamp);
- new `tests/e2e/edges.mjs` (T28), run by `tests/e2e/qa.mjs`;
- 5 new unit tests in `tests/unit/viewport.test.js`;
- `tests/e2e/responsive.mjs` exports its ship and HUD selectors for T28;
- `docs/qa/phase2.0-edges.json` (fixed build) and `docs/qa/phase2.0-edges-prefix.json` (the same test on the pre-fix build).

Removed:
- `src/core/clock.js` and its unit test. GameClock is replaced by tick time and named timers.
