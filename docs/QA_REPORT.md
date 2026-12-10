# Phase 0 — QA Report

Suite: `tests/e2e/qa.mjs` (same checks for both builds, including T20 from `tests/e2e/responsive.mjs`)
and `npm test` (19 unit tests).
Environment: headless Chromium with SwiftShader software WebGL; T01–T19 at 1280×800 and 390×844,
T20 at 15 viewports.
Final run: 2026-12-10, test code at commit `8d6c375`, branch `feature/cosmic-defender-upgrade`.
Legacy = original single-file game (commit `f5b30f2`) with Three.js r128 from npm in place of the CDN.

## Results

| ID | Check | Legacy | Phase 0 build |
|----|-------|--------|---------------|
| T01 | Boot | PASS | PASS |
| T02 | Existing cd_v3 data read, not reset | PASS | PASS |
| T03 | Ship select and unlock rules | PASS | PASS |
| T03b | Ship-select thumbnails animate; canvases do not accumulate | DEVIATION | PASS |
| T04 | All 7 ships: stats, shot pattern, cooldown | PASS | PASS |
| T05 | Clip of 10 and 1.8 s reload | PASS | PASS |
| T06 | Wave 1 spawning against quota of 8 | PASS | PASS |
| T07 | Wave clear, level-up choices, wave 2 | PASS | PASS |
| T08 | Boss wave: warning, 30 HP boss, boss kill counted | PASS | PASS |
| T09 | Power-ups: shield, rapid, nova, repair, ×2 | PASS | PASS |
| T10 | All 7 upgrades apply | PASS | PASS |
| T11 | Kill score formula and combo cap | PASS | PASS |
| T12 | FIRST BLOOD awarded and persisted | PASS | PASS |
| T13a | Pause freezes simulation, resume continues | PASS | PASS |
| T13b | Gameplay timers respect pause | DEVIATION | PASS |
| T13c | Restart cancels pending timers of the previous run | DEVIATION | PASS |
| T14 | Game over screen and save persistence | PASS | PASS |
| T15 | Input: keyboard, mouse hold, touch tap, gamepad | PASS (no gamepad) | PASS |
| T16 | Desktop and mobile layouts render | PASS | PASS |
| T17 | Memory: no geometry growth during 20 s of fire | DEVIATION | PASS |
| T18 | Audio context and music toggle | PASS | PASS |
| T19 | HUD does not rebuild DOM nodes every frame | DEVIATION | PASS |
| T20a | Responsive: main menu | KNOWN (4) | KNOWN (4) |
| T20b | Responsive: ship selection | KNOWN (32) | KNOWN (32) |
| T20c | Responsive: gameplay HUD, overlap, touch controls | KNOWN (126) | KNOWN (126) |
| T20d | Responsive: ship visibility | KNOWN (12) | KNOWN (12) |
| T20e | Responsive: no page errors at any viewport | PASS | PASS |
| T00 | No runtime errors during the suite | PASS | PASS |

**Legacy: 19 pass, 4 known, 5 deviation, 0 fail. Phase 0: 24 pass, 4 known, 0 fail.**
Unit tests: 19 pass, 0 fail. Every legacy deviation is a defect Phase 0 set out to fix; every check
that passed on legacy still passes. KNOWN = only defects already recorded in the T20 baseline were
found (number in brackets = defect instances across the 15 viewports).

Raw results: `docs/qa/baseline-legacy.json`, `docs/qa/phase0-build.json`.
Screenshots (legacy vs build, desktop and phone): `docs/qa/screenshots/`.

## Resource measurements

| Metric | Legacy | Phase 0 |
|--------|--------|---------|
| GPU geometries after 5 s → 20 s of continuous fire | 1739 → 2509 (+770) | 29 → 30 (+1) |
| Shader programs after 5 s → 20 s | 26 → 46 | 5 → 5 |
| HUD nodes added in 2 s of play | 622 | 1 |
| WebGL contexts on ship select | 8 per visit (disposed/recreated) | 2 for the whole session |
| 2-minute soak, waves 1–4 (Phase 0) | — | 21 geometries, 4 programs, ~5 MB JS heap, pool levels off at ~185 objects |

## Functional equivalence notes
- Ship stats, unlocks, waves, boss HP, power-ups, upgrades, scoring and combo produced identical values in both builds (T04–T11).
- A pre-seeded `cd_v3` save (scores, medals, kills, best wave) is read unchanged, and new results are appended without losing existing entries (T02, T14).
- Visuals compared side by side: HUD and ship-select screens match on desktop and phone.
- Enemies parking on a stationary ship (so a wave never ends) reproduces identically in legacy. It is original logic, logged under known issues.

## Not covered by automation
- Real GPUs and real phones (iOS Safari, Android Chrome): recommended manual check on the Vercel preview.
- Physical gamepads (the test uses a mocked Gamepad API).
- Audio output quality (only creation and toggling are verified).

## T20 — Responsive layout

15 viewports: desktop 1920×1080, 1440×900, 1366×768, 1280×800, 1024×768; short desktop 1280×600,
1280×500, 1024×600, 800×600; phone portrait 390×844, 375×667, 360×740; phone landscape 844×390,
667×375, 740×360 (phones with touch and mobile emulation; the game is started by a real tap or click
on LAUNCH). Rules and the baseline are described in `docs/TEST_PLAN.md`.

**Result.** Both builds found the same 174 defect instances, with identical defect lists at all
15 viewports, and both match `tests/e2e/responsive-baseline.json` exactly (0 new, 0 resolved, 0 page
errors). None of these layout problems is a migration regression; all exist in the original game.

| Defect | Viewports | Where |
|--------|-----------|-------|
| HUD overlap: stats panel × corner buttons, × kill feed, × medal pop-up; kill feed × medal pop-up; top-centre panel × toast; ammo × control hint | 15 each | all |
| HUD text below 9 px (smallest 7.68 px) | 15 | all |
| Ship select: BACK button box overlaps the header title | 15 | all |
| Ship select: list needs scrolling | 9 | short desktop, phones |
| Ship's legal movement range (x ±12, y −5..6.5) wider than the camera view | 7 | 1440×900, 1280×800, 1024×768, 800×600, portrait |
| HUD covers more than 10 % of the screen (13.6–17.8 %; 1920×1080: 2.2 %) | 6 | phones |
| No on-screen touch movement/fire controls | 6 | phones |
| Ship leaves the view after the launch tap/click and comes to rest off-screen | 5 | 1024×768, 800×600, portrait |
| Ship select: detail panel needs scrolling | 5 | 1280×500, 375×667, landscape |
| HUD overlap: left × centre panel, centre panel × corner buttons, medal pop-up × toast | 3 each | portrait |
| Main menu content overflows | 3 | landscape |
| Ship select: stats below the fold | 3 | landscape |
| Main menu buttons outside the viewport | 1 | 740×360 |

In portrait 390×844 the camera shows x −3.25..3.25 of the ship's ±12 range; the launch tap leaves a
steering target that moves the ship to (12, −5), off-screen, in about 20 s of SwiftShader time.

**Stability.** An earlier version waited a fixed 8 s before checking where the ship was. Under load
the ship had not yet reached its resting point at 1024×768 and 800×600, so two baseline issues were
reported as "resolved" (no failure). The check now waits until the ship stops moving (limit 45 s).
After that change, every run matched the baseline exactly.

**Negative control (T20 detects regressions).** A copy of the Phase 0 build was served with an
injected stylesheet (not committed) that moves the left HUD panel 38 vw to the right and moves the
LAUNCH button off-screen. T20 run at 1280×800 and 390×844:

| Check | Result |
|-------|--------|
| T20a main menu | PASS |
| T20b ship selection | **FAIL**: 4 new (`shipselect.launchHidden`, `shipselect.launchNotClickable` at both viewports) |
| T20c gameplay HUD | **FAIL**: 3 new (`hud.overlap:hudL×hudC` desktop; `hudL×hudBtns`, `hudL×hudR` portrait) |
| T20d ship visibility | KNOWN; 1 resolved, expected because the game had to be started without the tap |
| T20e page errors | PASS |

The first attempt exposed a weakness: with LAUNCH unreachable, T20 aborted on a click timeout instead
of reporting it. It now records `shipselect.launchNotClickable` and keeps measuring (commit `8d6c375`).
A first injection using `left:` was itself a no-op (the panel is not absolutely positioned) and was
replaced by `transform`.

## Known issues carried into Phase 1
See `docs/PHASE1_STABILISATION.md`: the enemy-parking defect (a wave can become unwinnable when
enemies settle on a stationary ship; reproduced in both builds), the T20 responsive defects above, and
the other defects deferred from Phase 0.

## Phase 1
Phase 1 results are in `docs/PHASE1_QA_REPORT.md`. The known issues above are resolved there.
