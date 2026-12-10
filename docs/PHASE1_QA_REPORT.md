# Phase 1 — QA Report

Suite: `tests/e2e/qa.mjs` (T01–T24, T20 from `tests/e2e/responsive.mjs`, T23 from
`tests/e2e/touchControls.mjs`, T24 from `tests/e2e/menuInteractions.mjs`) and `npm test` (36 unit tests).
Environment: headless Chromium with SwiftShader software WebGL; phones emulated with touch and mobile
viewport; T23 sends real multi-touch events through the Chrome DevTools Protocol.
Final run: 2026-12-10, branch `feature/cosmic-defender-upgrade`, code at commit `72b5c0f` (after the
main-menu redesign). A full run at `260c485` (menu before a pad-colour tweak) gave the same result, as did
the earlier runs at `7531010` and `0b9ef80` for the checks that existed then.
Legacy = original single-file game (commit `f5b30f2`), run through the same suite for comparison.

## Summary

| Run | PASS | Expected deviation | FAIL | Raw results |
|-----|------|--------------------|------|-------------|
| Phase 1 build | **47** | 0 | **0** | `docs/qa/phase1-build.json` |
| Original game | 19 | 20 | 0 | `docs/qa/phase1-legacy.json` |
| Unit tests | 36 | — | 0 | `npm test` |

The original game's deviations are the five Phase 0 items (T03b, T13b, T13c, T17, T19) plus every
Phase 1 check: T21, T22a–g, T23, T24, and T20a–e, where it shows **297 layout defects** across the 15
viewports under the new rules (283–298 across runs: the original game's ship drift and timers vary
slightly between runs). The Phase 1 build shows **0**.

## Phase 1 checks

| ID | Check | Original | Phase 1 build |
|----|-------|----------|---------------|
| T20a | Main menu fits, readable contrast (15 viewports) | 19 defects | PASS (command-centre menu) |
| T20b | Ship select fits without scrolling, BACK clear of title, contrast | 47 defects | PASS |
| T20c | HUD: no overlaps, text ≥ 9 px, coverage, contrast, 44 px buttons on phones | 136 defects | PASS |
| T20d | Touch controls present, ≥ 44 px, clear of HUD, reachable by a tap | 42 defects | PASS |
| T20e | Ship on screen at spawn, no drift after the launch tap, clear of HUD/controls in all four corners | 53 defects | PASS |
| T20f | No page errors at any viewport | PASS | PASS |
| T21 | Idle player: wave 1 clears (34.1 s), wave 4 clears (47.4 s); boss holds at z −18, ≥ 23 units away | deviation | PASS |
| T22a | UNTOUCHABLE not at the start, awarded after a flawless wave | deviation | PASS |
| T22b | Guide from pause returns to the pause menu | deviation | PASS |
| T22c | Nova clears regulars, boss takes 8 damage and survives | deviation | PASS |
| T22d | Piercing bolt damages each enemy once | deviation | PASS |
| T22e | Enemy contact damages the ship (17 at wave 1) and removes the enemy | deviation | PASS |
| T22f | Quitting mid-run keeps lifetime kills | deviation | PASS |
| T22g | Run pauses when the page is hidden | deviation | PASS |
| T23a | Launch tap does not steer (844×390, 390×844) | no touch controls | PASS |
| T23b | Joystick moves the ship; held at the edge it stays fully on screen | — | PASS |
| T23c | FIRE held with a second finger while steering: 5–7 shots in 1.2 s | — | PASS |
| T23d | EMP damages nearby enemies and empties the charge; BOLT spends ~30 energy, fires a heavy bolt | — | PASS |
| T23e | Drag-to-steer moves the ship, joystick hidden; `cd_v3.settings` saved, kills and high score intact | — | PASS |
| T24a | Menu profile and daily card show the saved progress (high score, rank, kills, wave, medals, ships, next unlock); nothing reset — 1366×768, 844×390, 390×844 | different menu | PASS |
| T24b | Real clicks/taps: HANGAR, RECORDS, MEDALS, HOW TO PLAY open the right screen with the right data, ← BACK returns; ⚙ SETTINGS opens and closes | — | PASS |
| T24c | Ship picked in the Hangar shows on the menu, LAUNCH MISSION flies it, choice saved as `cd_v3.lastShip` | — | PASS |
| T24d | START DAILY flies the Viper; after game over the card shows COMPLETED and today's result, `dailyDate`/`dailyLast` saved, a second tap only shows the toast; Hangar choice restored | — | PASS |
| T24e | Showcase draws the ship, hands its renderer to the Hangar and back, and issues 0 draw calls while another screen is open | — | PASS |

All Phase 0 checks (T01–T19, T00) still pass on the Phase 1 build. T17: geometry +1 over 20 s of fire,
5 shader programs, unchanged between 5 s and 20 s (4 before the menu redesign; original game: +528
geometries, 26 → 40 programs). The menu showcase shares one WebGL renderer with the Hangar viewer, so the
redesign adds no WebGL context; bloom was not added (deferred).

## Defects found by the new tests during Phase 1

- **BOLT button dead in portrait** (found by T23d). The hidden ship-select screen's LAUNCH button had an
  inline `pointer-events:all`, which overrode the hidden screen's `pointer-events:none`; in portrait it
  lies exactly over the BOLT button, so BOLT taps went to the invisible LAUNCH button. Fixed in
  `0b9ef80`: hidden screens never take input. T20d now checks that a tap on each control reaches it.
- **Contrast measured mid-animation** (T20 harness). The ship-select fade-in was still running at some
  viewports; T20 now waits for finite animations before measuring.
- Small desktop (800×600) HUD at 10.8 % of the screen → slimmer bars and radar below 900 px (9.9 %).
- After the first full run, a screenshot review showed the short-lived rapid-fire bar could sit on the
  ship; it was added to the ship's no-fly zones (`7531010`). The final full run above includes this fix:
  T20 0 defects at all 15 viewports.

## Screenshots
`docs/qa/screenshots/phase1/`: main menu at 1440×900, 844×390 and 390×844, main menu with the daily
challenge completed at 667×375; desktop HUD 1280×800, phone landscape HUD 844×390, phone portrait HUD
390×844; ship select at 667×375 and 1280×500. Every viewport's screenshots are
written to `tests/e2e/artifacts/build/responsive/` on each run.

## Not covered by automation
- Real devices: notch/safe-area insets (`viewport-fit=cover` and `env(safe-area-inset-*)` are used but
  emulation reports zero insets), real touch latency, haptics, iOS Safari specifics. A check on an actual
  phone, as done for Phase 0, is recommended.
- Gameplay feel: joystick sensitivity defaults, EMP and bolt balance.
- Frame rate: SwiftShader gives ~20 fps; it measures relative cost, not device performance.
- Bloom: deferred by decision of the project owner (see `docs/PHASE1_STABILISATION.md`).
- Menu look on real GPUs: screenshots come from SwiftShader; real hardware antialiases the showcase better.
