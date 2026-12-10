# Test Plan (Phase 0 baseline, extended in Phase 1)

The same automated suite (`tests/e2e/qa.mjs`) runs against:
1. **Legacy** — the original single-file `index.html` from commit `f5b30f2`, with the cdnjs
   Three.js r128 request served from the identical `node_modules/three` r128 build.
2. **Build** — the new Vite production build (`dist/`), served by `vite preview`.

It drives each build through an adapter exposing the same calls (`startGame`, `hitEnemy`,
`collectPU`, …). On legacy these are the original globals; on the new build they come from
`window.__CD__`. Headless Chromium with SwiftShader (software WebGL) is used, so frame
rates are low; checks are logical, not timing-exact.

| ID | Area | Check |
|----|------|-------|
| T01 | Boot | No page errors; splash visible; high score read from `cd_v3` |
| T02 | Save preservation | Pre-seeded `cd_v3` (scores, medals, kills, best wave) is read and never reset |
| T03 | Ship select | 7 ships listed; lock state follows `totalKills` / `bestWave`; locked launch disabled |
| T03b | Ship select resources | Thumbnails animate; canvases do not accumulate across visits (legacy: expected deviation) |
| T04 | Ships ×7 | Each ship starts with its HP / shield; single vs dual shot (Nova, Zeus); cooldown = `fMs` |
| T05 | Ammo | 10 shots empty the clip; next trigger starts reload; clip refills after ~1.8 s game time |
| T06 | Spawning | Wave 1 spawns enemies up to its quota of 8 |
| T07 | Wave clear | Killing all enemies → wave bonus, level-up panel with 3 choices; upgrade → wave 2 quota 12 |
| T08 | Boss | Wave 5: boss warning, boss spawns with `20 + 5*2 = 30` HP; killing it counts a boss kill |
| T09 | Power-ups | Shield, Rapid, Nova, Repair, ×2 each apply their effect |
| T10 | Upgrades | All 7 upgrades apply their effect |
| T11 | Scoring/combo | Kill score = `(10 + wave*5) * combo * mult`; combo grows and caps at 8 |
| T12 | Achievements | FIRST BLOOD awarded after first kill and persisted |
| T13a | Pause/resume | Pause freezes the simulation (enemy positions and game timers); resume continues |
| T13b | Pause timers | Boss-spawn timer does not fire while paused (legacy: expected deviation) |
| T13c | Restart | Pending level-up timer of a previous run does not leak into a restarted run (legacy: expected deviation) |
| T14 | Game over | HP → 0 shows game over with stats; score, hi score, kills, best wave saved |
| T15 | Input | Keyboard moves ship; mouse hold fires repeatedly; touch tap fires; (build only) gamepad stick + button |
| T16 | Layout | Desktop 1280×800 and phone 390×844 screenshots of splash, ship select, HUD |
| T17 | Memory | Geometry count and shader-program count after 20 s of continuous fire |
| T19 | HUD DOM | HUD nodes are not rebuilt every frame (legacy: expected deviation) |
| T18 | Audio | AudioContext created on launch; music toggle works without errors |
| T20a–f | Responsive layout | 15 viewports (5 desktop, 4 short desktop, 3 phone portrait, 3 phone landscape; phones with touch emulation). **a** main menu: no overflow, LAUNCH and buttons on screen, text contrast. **b** ship select: LAUNCH visible, list and detail need no scrolling, stats above the fold, BACK clear of the title, text contrast. **c** HUD in a busy state: no overlaps or off-screen panels, text ≥ 9 px, coverage ≤ 10 % (phones ≤ 16 %), text contrast, HUD buttons ≥ 44 px on phones. **d** touch controls on phones: joystick, FIRE, EMP, BOLT present, ≥ 44 px, on screen, clear of the HUD and of each other, and a tap on each reaches it; none shown on desktop. **e** ship: on screen at spawn, a launch tap does not move it (phones), and when driven into each corner the whole ship stays on screen and clear of the HUD and touch controls. **f** no page errors |
| T21 | Gameplay (build) | No input: waves 1 and 4 clear; the boss holds at z −18 and never comes within 10 units (fast-forwarded game time) |
| T22a–g | Deferred defects (build) | UNTOUCHABLE timing, guide from pause, Nova vs boss, piercing once per enemy, enemy contact, kills kept on quit, auto-pause when hidden |
| T23a–e | Touch controls (build) | Real multi-touch at 844×390 and 390×844: launch tap does not steer; joystick moves the ship and it stays on screen at the edge; FIRE held with a second finger while steering; EMP and BOLT buttons; drag-to-steer mode, settings saved in `cd_v3` with progress intact |
| T24a–e | Main menu (build) | Real clicks (1366×768) and taps (844×390, 390×844): pilot profile and daily card show saved progress; HANGAR, RECORDS, MEDALS, HOW TO PLAY, SETTINGS open and return; LAUNCH MISSION flies the Hangar choice; daily challenge starts, completes and locks for the day; the 3D showcase draws, shares its renderer and idles off-menu |

Unit tests (`npm test`, Node's built-in runner, no extra dependencies) cover storage
compatibility, GameClock, the object pool, InputManager merging, the remote packet decoder, the
joystick maths, settings sanitising, the ship's screen-zone bounds, and pilot rank / progression / daily reset maths.

## Status values
- **PASS** — check succeeded.
- **DEVIATION** — a defect of the original game that a later phase fixed (only allowed on the legacy run:
  T03b, T13b, T13c, T17, T19 from Phase 0; T20a–e, T21, T22, T23, T24 from Phase 1).
- **FAIL** — must be zero on the new build.

## T20 rules
T20 turns each layout measurement into a defect key per viewport (for example
`hud.overlap:hudR×hudBtns`, `ship.underHudAtCorner:topRight×hudR`). At Phase 0 the existing defects were
kept in a known-issue baseline; Phase 1 fixed them and removed the baseline, so **any defect fails**.
Measurements depend on fonts: the suite blocks Google Fonts and uses the system fallback in every run.
Contrast is computed from the computed text colour, the element's opacity and its ancestors'
backgrounds over the game's near-black backdrop, after screen fade-in animations have finished.

Baseline (legacy) results: `docs/qa/baseline-legacy.json`: 18 PASS, 5 DEVIATION (T03b, T13b, T13c, T17, T19), 0 FAIL.
Phase 0 results: `docs/qa/phase0-build.json`: 23 PASS, 0 FAIL. See `docs/QA_REPORT.md`.
Phase 1 results: `docs/qa/phase1-build.json`: 47 PASS, 0 FAIL; original game 19 PASS, 20 DEVIATION, 0 FAIL. See `docs/PHASE1_QA_REPORT.md`.
