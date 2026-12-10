# Phase 0 — QA Report

Suite: `tests/e2e/qa.mjs` (same checks for both builds) and `npm test` (19 unit tests).
Environment: headless Chromium with SwiftShader software WebGL at 1280×800 and 390×844.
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
| T00 | No runtime errors during the suite | PASS | PASS |

**Legacy: 18 pass, 5 deviation, 0 fail. Phase 0: 23 pass, 0 fail.** Every legacy deviation is a
defect Phase 0 set out to fix; every check that passed on legacy still passes.

Raw results: `docs/qa/baseline-legacy.json`, `docs/qa/phase0-build.json`.
Screenshots (legacy vs build, desktop and phone): `docs/qa/screenshots/`.

## Resource measurements

| Metric | Legacy | Phase 0 |
|--------|--------|---------|
| GPU geometries after 5 s → 20 s of continuous fire | 188 → 989 (+801) | 36 → 37 (+1) |
| Shader programs after 5 s → 20 s | 25 → 43 | 5 → 5 |
| HUD nodes added in 2 s of play | 610 | 1 |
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
