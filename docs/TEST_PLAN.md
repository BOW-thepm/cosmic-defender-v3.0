# Phase 0 — Baseline Test Plan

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

Unit tests (`npm test`, Node's built-in runner, no extra dependencies) cover storage
compatibility, GameClock, the object pool, InputManager merging and the remote packet decoder.

## Status values
- **PASS** — check succeeded.
- **DEVIATION** — a known legacy defect that Phase 0 is meant to fix (only allowed on the legacy run).
- **FAIL** — regression; must be zero on the new build.

Baseline (legacy) results: `docs/qa/baseline-legacy.json`: 18 PASS, 5 DEVIATION (T03b, T13b, T13c, T17, T19), 0 FAIL.
Phase 0 results: `docs/qa/phase0-build.json`: 23 PASS, 0 FAIL. See `docs/QA_REPORT.md`.
