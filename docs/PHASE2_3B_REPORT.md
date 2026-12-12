# Phase 2.3b — 3D Cockpit: Implementation Report

Status: **implemented locally, committed, not pushed, not deployed.** Stopped for review before Phase 2.3c.
Branch `feature/cosmic-defender-upgrade`. `main` untouched at `f5b30f2`. Production untouched. No new dependencies,
no external assets, no paid infrastructure. Three.js stays at r128.

**60 fps on the tested iPhone is not verified.** I have no access to the device. Section 7 gives the measurement
procedure and a built-in probe (`?perf=1`) for it.

## 1. Summary

| Requirement (approval of 2.3b) | Result |
|---|---|
| Struts in the outer fifth only | Innermost cockpit pixel in the middle band at **≥ .863** of the half-width (desktop), ≥ .92 phone landscape, ≥ .96 portrait. **0 cockpit pixels** in the combat area on all 8 tested screens (C1b, C1c) |
| Desktop gauges on the 3D displays, with an accessible DOM equivalent | Three canvas-textured displays in the dash; the DOM dash stays in the page as a visually hidden mirror (`role="group"`, "Flight instruments"), with screen-reader text for throttle, ammunition, EMP and bolt (C5c) |
| Landscape phones: minimal frame, lip ≤ 7% | Lip **5.1–5.8%**, centred between the stick and the buttons; **0 pixels** under the touch controls (C1d, C1e) |
| Zeus: mission and navigation; fleet panel reserved | Zeus pages: *Vessel status · Mission/sector · Fleet link (reserved, "no wingmen assigned")* (C5a) |
| Landscape-phone wave banner over the reticle | **Fixed** (CSS only). Clear of the reticle and of target brackets on all 8 screens (C8) |
| Classic menu bleed | **Found and fixed**: a load-time fade-out, not an architectural problem (section 4) |
| Aiming layer, brackets, lead marker, threat indicators | Unchanged; drawn above the cockpit as before |
| Presentation only | Same Sortie state hash for full, minimal, helmet and cockpit-off (**40fd9b81** at tick 1200, C9a) |
| Seven identities | 7 distinct shapes (smallest pairwise difference 2.18% of the screen) and 7 distinct page sets (C7) |
| Classic, determinism, snapshots, restore, phone protocol, offline, reduced motion | All suites pass (section 6). Classic determinism **12/12** |
| Budgets | +3 draw calls; shell 180–642 triangles; atlas 1024×512 (512×256 low); 1 directional light; no post-processing (C3a, C3b) |
| Pause, briefing, debrief on the displays | Not implemented, as instructed |

## 2. What was built

New code is in `src/sortie/cockpit3d/`. It is loaded only by the Sortie chunk (`?sortie=1`, preview builds), so Classic and the production bundle are unaffected.

| File | Role |
|---|---|
| `specs.js` | The seven cockpit specifications: colours, bow style, struts, dash, hood, display pages, lamps, ribs. Also `LIMITS` (strut .80 / .90 minimal, bow 7%, dash 18%, lip 7%) |
| `layout.js` | Picks the layout: **full** (desktop, non-touch, height ≥ 500), **minimal** (touch landscape or height < 500), **helmet** (portrait). Override order is `?cockpit=` → `cd_v3.cockpitDetail` → automatic; touch screens never get full. Also measures the touch-control zones |
| `shell.js` | Builds the shell in screen units at the eye, so it projects exactly as drawn. The frame and trim are extruded, and the solid always lies outward of its outline, so the keep-out holds by construction. Merged into ≤ 3 meshes. Struts are clipped above the touch zones |
| `displays.js` | One canvas atlas, three rows, one page per display. Repaints at 12 / 8 / 6 Hz by quality tier, only when a value changed, and uploads only what was painted. Text contrast ≥ 7:1 |
| `index.js` | Mounting, relayout on resize/ship/tier, shader pre-compile, status lamps (hull, shield, reload), and the cockpit render pass. QA hooks are under `__CD__.sortie.cockpit` |
| `../perfProbe.js` | On-device frame-time probe, loaded only with `?perf=1` |

**Render pass.** The cockpit has its own scene and camera: eye at the origin, same field of view and aspect as the world camera. It renders after the world in the same animation frame (depth cleared, `autoClear` off), with one directional light that follows the world key light into the eye's frame, plus a soft ambient. It reads flight state and writes nothing.

**Accessibility.** In the full layout the DOM dash is visually hidden but stays in the accessibility tree with current values. In minimal and helmet the DOM dash remains the visible instrument set, as before.

**Layout setting.** `cd_v3` accepts an optional `cockpitDetail` (`full` / `minimal` / `helmet`). It is stored only when set, and the defaults and existing records are unchanged. `?cockpit=full|minimal|helmet|auto|off` overrides it for the page. `off` restores the previous 2D canopy and DOM dash for A/B comparison.

## 3. The seven cockpits

| Ship | Shape | Displays (left · centre · right) |
|---|---|---|
| Viper | Arched bow, single slim strut each side | Sensors + vitals · Target · Weapons |
| Titan | Flat armoured plate bow, heavy strut + slim outer post | Armour + shield · Quad battery · Sensors |
| Zeus | Long hood with many lamps, double struts | Vessel status · **Mission / sector** · **Fleet link (reserved)** |
| Wraith | Low faceted frame, dimmed displays | Passive array · Signature · (standby) |
| Seraph | Clean arch, slim posts, pink trim | Energy flow · Navigation · Weapons |
| Phantom | Double struts, amber trim | Contacts list · Threat (360°) · Weapons |
| Nova | Wide arch, orange trim | Weapons · Twin-core reactor · Sensors + vitals |

Captures: `docs/phase2_3b/implementation/13-seven-cockpits-desktop.jpg`.

## 4. Menu bleed and wave banner

**Menu bleed: found and fixed.** Four checks on preview builds earlier in this phase showed nothing. The new S5a assertion ("no Classic screen showing") then failed during the full regression. Probing the computed style showed the cause: on a `?sortie=1` page, the Classic splash is fully visible until the Sortie chunk has loaded. It then fades out over 0.4 s behind the briefing. On a slow phone that is a visible flash of the Classic menu, which matches the report. Under heavy test load, the check caught the fade itself.

Fix, with no architectural change:
- `main.js` adds `body.sortie-boot` in the same task as the Sortie import, before the first paint.
- `main.css` adds `body.sortie-boot .screen, body.sortie .screen { display:none }`.

Classic never has these classes. Afterwards the splash is `display:none` from the first frame, and S5a passes on all 7 sizes. The test servers also now refuse to start on a busy port, which removes the other possible cause: a stale preview server answering the tests.

**Wave banner.** The banner sat across the reticle in phone landscape (confirmed in the before capture). In phone landscape it now sits low, above the lip and between the stick and the buttons. On short desktop windows it sits at 13% height; in portrait at 31%. It is clear of the reticle and target brackets on all 8 screens (C8). Captures: `11-landscape-before-after.jpg`, `15-banner-placement-after.jpg`.

## 5. Performance

All numbers come from **software rendering (SwiftShader) in a container**. They are relative costs, not device numbers.

**GPU time per frame**, measured as world vs world + cockpit with a 1-pixel `readPixels` to force completion. Titan unless noted, 1× pixel ratio:

| Screen | Layout | World | Cockpit adds (first build) | Cockpit adds (final) |
|---|---|---|---|---|
| Desktop 1280×720, high | full | 23–25 ms | 7.7 ms | **3.9 ms** |
| Desktop 1280×720, low | full | 16–17 ms | 4.1 ms | **1.9 ms** |
| Desktop, high, Zeus | full | 24–25 ms | 7.7 ms | **5.4 ms** |
| Phone landscape 844×390, medium | minimal | 9–10 ms | 1.1 ms | **0.3 ms** |
| Phone portrait 390×844, medium | helmet | 10 ms | 0.7 ms | **0.4 ms** |

The first build's desktop cost was too high, so I made two changes that leave the image the same:

1. **Nearest-first draw order** (displays, then trim, then frame). Surfaces hidden behind the displays are no longer shaded. No pixel changes.
2. **Lambert material for the frame** instead of Standard. A side-by-side comparison on Titan, Zeus and Seraph showed no visible difference; the frame is rough and dark. This was a deviation from the plan's material choice.

**Live flight, 10 s, cockpit vs `?cockpit=off`, same build** (two runs each):

| Screen | 3D cockpit | Cockpit off |
|---|---|---|
| Desktop 1280×720 | 28.1 / 29.3 fps | 32.7 / 32.9 fps |
| Phone landscape 844×390 | 59.9 / 59.8 fps (p95 16.8 ms) | 59.7 / 59.8 fps |
| Phone portrait 390×844 | 59.5 / 59.7 fps (p95 16.8 ms) | 59.7 / 59.9 fps |

(Before the two optimisations the desktop pair was 24 vs 30 fps.) In software rendering the desktop cost scales with pixel count, so a real GPU will be far less affected. That is still to be measured on hardware.

**Other:** display repaint about 0.1 ms per page; about 4.3 texture uploads per second in combat and 0 while nothing changes. Atlas 2 MB (512 KB low). Heap about 9–11 MB. Sortie total stays ≤ 22 draw calls and ≤ 5.6 k triangles, against the Classic budget of 120 / 30 k (S9). Under low power, the auto full layout falls back to minimal after 10 s at the minimum pixel ratio.

## 6. Tests

New tests:
- `tests/unit/cockpitLayout.test.js` (6 tests).
- `tests/e2e/cockpit.mjs` (C0–C10, 20 checks, 8 screens including a 1100×480 short window).

Updated tests:
- `sortie.mjs` S5 measures the 3D displays in full layout and asserts that no Classic screen shows.
- `settings.test.js` covers `cockpitDetail`.

| Suite | Result |
|---|---|
| Unit (`npm test`) | **129 / 129** |
| Classic determinism | **12 / 12** identical to the pre-2.2 baseline |
| QA (`npm run qa`) | **64 / 65**, only T25f failing (see below) |
| Restore | **6 / 7**, T25f (see below) |
| Offline | **6 / 6** |
| Edge / corner | pass, 0 failures |
| Visual | **5 / 5** |
| Vessels | **13 / 13** |
| Sortie | **34 / 34** |
| Cockpit | **20 / 20** |
| Phone controller | **46 / 46** |

**T25f (restore fixture F6), pre-existing and date-dependent.** F6 is built from *today's* Daily seed. On 2026-12-12 no power-up drops in the fixture's 80 attempts, so its precondition "power-up on field" is not met. Restore itself still matches (hashes A=B 10/10). It fails the same way on the untouched commit `f1a6cda` (checked in a temporary worktree), so it is not caused by this phase. It was not changed here. A sensible follow-up is to pin F6 to a fixed date.

**Intermittent results seen and resolved:**
- S2b/S2c (keyboard timing) failed once under full-suite load and passed on every rerun.
- C4 (lighting) failed once because the live simulation moved the camera between its two frames. The test now holds the simulation during the measurement and passes.

## 7. iPhone measurement (still to do)

*Superseded by the full procedure in `docs/PHASE2_3B_ACCEPTANCE.md`, section 1 (local-network serving with
`npm run lan`, and the probe's flight-only recording and no-clipboard result box).*

On a preview build of this branch, which needs your push or a LAN `vite preview --host`:

1. Open `…/?sortie=1&perf=1` in Safari, in landscape, and launch a mission. The probe box shows live fps, layout, tier, pixel ratio and size.
2. Tap **RUN 60 s TEST** and fly normally for 60 s. It reports median, p95 and p99 frame times, % of frames over 25 ms, average fps, draw calls and triangles.
3. Tap **COPY** and paste the JSON into the review.
4. Repeat with `&cockpit=off` for the A/B, and once in portrait.

60 fps counts as achieved if the median is ≈ 16.7 ms with p95 ≤ 20 ms and fewer than 1% of frames over 25 ms, with cockpit on, close to the cockpit-off run.

## 8. Deviations from the plan

1. **Render pass hook.** The pass runs at the end of the Sortie's own animation-frame callback, not through a new `renderAfter` hook in `game/loop.js`. The shared loop is unchanged.
2. **No settings-panel control** for the cockpit layout yet: only the `cd_v3.cockpitDetail` field and `?cockpit=`.
3. **Low-tier atlas** is 512×256, smaller than the 512×512 allowed.
4. **Titan's struts** were moved out and slimmed (.91 / .968) to meet the occlusion limits. Its heavier identity is carried by the plate bow and trim.
5. **Occlusion thresholds** were set from evidence: ≤ 4% of enemy sightings hidden, ≤ 1% in the dash band, ≤ 4% of enemies within 15 u. Measured worst: 2.15%, 0.18%, 2.48%.
6. **Lighting:** one directional light as planned, plus a soft ambient so the frame isn't black on the unlit side.
7. **Frame material:** Lambert instead of Standard, for fill-rate (section 5).
8. **Added:** `?cockpit=off` (A/B) and `?perf=1` (device probe). Both are URL-only.
9. **Menu-bleed fix** is a small CSS/boot change, as section 4 describes. The plan expected only a verification.

## 9. Known limitations

- 60 fps on the iPhone is unverified (section 7). Desktop GPU cost is measured only in software rendering.
- Enemy bolts are hidden more often than enemies near the struts. The worst case is Phantom: 12% of bolt sightings, all at the sides. This is reported, not limited.
- The displays show flight data only. Pause, briefing and debrief remain DOM panels, as instructed.
- T25f is date-dependent, as described in section 6.
