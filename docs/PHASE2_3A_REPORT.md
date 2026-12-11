# Phase 2.3a — Vessel Silhouettes and Sortie Reduced Motion: Report

Status: **implemented locally, committed, not pushed, not deployed.** Stopped for review.
Branch `feature/cosmic-defender-upgrade`. `main` untouched at `f5b30f2`. Production untouched.
`origin/feature/cosmic-defender-upgrade` is still `96d293f`. Everything since then (the 2.3 discovery report, the 2.3a plan and
this work) exists only locally, by request.

## 1. Summary

| Item | Result |
|---|---|
| Titan vs. Zeus from above (the main 2.3 finding) | Silhouette overlap (IoU) **0.66 → 0.49** |
| Titan vs. Zeus from the side / in the Classic camera | **0.80 → 0.68** / **0.73 → 0.50** |
| Viper vs. Wraith from the side | **0.73 → 0.56** |
| Most alike pair, any of six angles | **0.80 → 0.75** (worst before: Titan–Zeus side; worst now: Titan–Nova side 0.746, unchanged from 0.743) |
| Gameplay envelope, shield shell, model contract | Inside the pre-2.3a limits; 4 draw objects, same engine counts, ≤ 1,048 triangles |
| Classic in every clamped corner, 15 viewports, 7 ships | No ship reaches further towards a screen edge, or onto more HUD, than before (corner contacts 252 → 228) |
| Hangar, menu showcase, thumbnails | Whole ship in frame through the full turntable; size within 15 % of before |
| Enemies and boss | Geometry hash identical to before |
| Sortie with reduced motion | No camera roll and no shake (were 0.05 rad roll and shake before) |
| Classic gameplay, balance, controls, records, `cd_v3` | Unchanged. Classic determinism **12/12** |

## 2. What changed, ship by ship

All changes are in `src/render/meshes/ships.js` (the shared models), so they show in Classic, the hangar, the menu
showcase, the list thumbnails and the Sortie prototype alike. Colours come from the existing livery; no new material type.

| Ship | Change | Triangles |
|---|---|---|
| **Titan Class** | Hammerhead gun deck across the bow (about 3.1 wide) with **four short forward barrels** under two turret housings; a narrower **waisted** armour body behind it (0.92 wide at the waist, 1.32 at the engine block); raised command step and bridge. Four engines. | 680 → 804 |
| **Zeus Command** | **Long narrow carrier hull** (1.2 wide), dark **flight deck** with a lit centre line and edge lights, **bridge island offset to starboard** with two masts (top at y 0.87), **rear-quarter outriggers** with pods. Three engines. | 500 → 512 |
| **Viper Mk-IV** | Planform kept. **Dorsal spine rising into a raked tail fin**, **chin sensor** under the nose, **two short gun barrels** beside the nose. Two engines. | 492 → 624 |
| **Wraith** | Planform and V-tail kept. **Deeper fuselage with a drooped nose** (a keel under the front half), **ventral blade fin**, **violet flank vents**. Three engines. | 428 → 508 |
| **Seraph-9** | **Sensor booms** forward from the wing roots, a **root fairing** that shows from above. One engine. | 904 → 1,012 |
| **Phantom-X** | Silhouette kept. **Two-tone wing panels**, **engines recessed in slots** under a short roof, **amber trailing-edge lights**. | 396 → 524 |
| **Nova Prime** | Silhouette kept. **Reactor rings** on both nacelles, a **collar** round the cockpit pod. | 568 → 1,048 |

Enemies and the boss are unchanged. `src/render/meshes/kit.js` gained two helpers (`barrelGeo`, `wedgeGeo`); the existing
helpers and `Kit.build` are untouched.

**Deviation from the plan.** The plan put Viper's two barrels at the wing roots. There they filled the notch between the nose
and the wing's leading edge, which made Viper's top view *more* like Phantom's delta (IoU 0.735 → 0.765). They now sit
beside the nose, where the overlap stays at 0.74. Phantom's engine-slot roof was also cut back to the trailing-edge notch for the
same reason.

**Not done (out of scope, as approved):** no weapon, handling, cockpit, environment or enemy changes; no panel-line shader (2.3b);
`theme.js` did not need the optional `mark` tone and is unchanged.

## 3. Sortie reduced motion

`src/sortie/present.js` `placeCamera` now checks the system's reduced-motion setting (`reducedMotion()` from `render/theme.js`, the
same helper Classic uses). With it on, the cockpit camera does not bank into turns and does not shake on hits, rams or loss of
the ship; the view stays level and still. Nothing else in Sortie changes, and the simulation never read these values.

New test **S10** in `tests/e2e/sortie.mjs` flies two pages, one with reduced motion and one without, turning hard while an enemy is
moved onto the ship every frame (rams and damage). Before the fix both pages rolled 0.05 rad and shook. After it:

| Page | Max roll | Max camera height change | Damage taken |
|---|---|---|---|
| normal | 0.0499 rad | 0.019 | 51 |
| reduced motion | **0** | **0** | 51 |

## 4. How Classic compatibility was kept

- **Gameplay is independent of the models.** Collision is a 1.2-unit radius round the ship's position, and the screen clamp uses
  a fixed 2.1 × 0.8 box (`render/viewport.js`). Neither reads the model, and neither changed. Classic determinism (T38) confirms
  the simulation is unchanged.
- **Envelope.** Every ship, posed as Classic poses it (pitch −0.32…−0.24, bank ±0.36), stays inside the extents measured on the
  pre-2.3a models: |x| ≤ 1.71, |y| ≤ 1.24, z −1.56…1.44. Titan and Zeus are now *narrower* than before (1.57 and 1.29 against 1.68
  and 1.63).
- **Real projected fit (V2).** The redesigned model is driven into each clamped corner on all 15 responsive viewports (420
  positions) and every vertex is projected through the game camera. **Finding (pre-existing, not introduced by 2.3a):** the
  pre-2.3a models already reach past the clamp's 2.1 × 0.8 box at many corners (252 of 420 positions touch a screen edge or
  a HUD panel or touch control by a few pixels, mostly wing tips and noses). After 2.3a it is 228 of 420, because Titan and Zeus
  are narrower. V2 holds every new model to the pre-2.3a reach on the sides that face the screen edges, and allows no HUD or touch
  contact that no ship had before. Titan's longer barrels reach up to 7 px further *towards the centre of the screen* in the
  bottom corners, into open play area. (V2 first compared all four sides and flagged exactly that; it was narrowed to the
  outward sides in a separate commit, `1a88aec`, so the change is visible.)
- **Shield shell.** Every vertex lies inside the shield ellipsoid (2.15 × 0.95 × 1.75), with the small tolerance (≤ 1.02) that the
  pre-2.3a Seraph already needed (1.014).

## 5. Silhouette tests across multiple viewing angles

`tests/e2e/vessels.mjs` renders each ship as a black mask from six angles: **top**, **side**, **front**, **front three-quarter**,
**rear three-quarter** and the **Classic gameplay camera** (behind and above, ship pitched). The masks are drawn on a 2D canvas
from the real model triangles (no GPU), aligned on their centroids, and compared pairwise by intersection-over-union (IoU:
1 = identical outline, 0 = no overlap).

![Silhouette masks before and after](phase2_3a/silhouettes.png)

Selected pairs, before → after:

| Pair | top | side | front | front ¾ | rear ¾ | Classic camera |
|---|---|---|---|---|---|---|
| Titan–Zeus | 0.66 → **0.49** | 0.80 → **0.68** | 0.70 → **0.45** | 0.71 → **0.59** | 0.73 → **0.60** | 0.73 → **0.50** |
| Viper–Wraith | 0.47 → 0.47 | 0.73 → **0.56** | 0.63 → **0.47** | 0.50 → 0.58 | 0.49 → 0.48 | 0.58 → 0.56 |
| Viper–Phantom | 0.73 → 0.74 | 0.63 → 0.47 | 0.72 → 0.70 | 0.67 → 0.66 | 0.66 → 0.65 | 0.68 → 0.67 |
| Titan–Nova | 0.42 → 0.30 | 0.74 → 0.75 | 0.37 → 0.44 | 0.51 → 0.56 | 0.54 → 0.60 | 0.42 → 0.43 |
| Phantom–Wraith | 0.40 → 0.40 | 0.57 → 0.50 | 0.66 → 0.48 | 0.44 → 0.47 | 0.43 → 0.46 | 0.45 → 0.45 |

Most alike pair per view, before → after: top 0.735 → 0.740 (Viper–Phantom, both deltas: unchanged in substance), side
0.799 → 0.746, front 0.717 → 0.698, front ¾ 0.710 → 0.660, rear ¾ 0.728 → 0.652, Classic camera 0.733 → 0.674. Mean over all
126 pairs and views: 0.478 → 0.458.

Thresholds, fixed after the baseline and before the redesign: every pair ≤ 0.75 in every view (the plan allowed 0.80; the
baseline's worst was 0.799); Titan–Zeus ≤ 0.50 top, ≤ 0.70 side, ≤ 0.62 Classic camera; Viper–Wraith ≤ 0.60 side; and no pair may
become markedly more alike (+0.10 and over 0.70).

## 6. Test results

All run locally on the final commit, in this container (Chromium with software WebGL).

| Suite | Result | Notes |
|---|---|---|
| Unit (`npm test`) | **pass** | |
| Classic determinism T38 (`classicHash.mjs`) | **12/12** missions identical to the pre-2.2 baseline | Gameplay unchanged |
| QA (`npm run qa`, includes responsive T20 at 15 viewports and edges T28) | **65/65** | HUD clearance and viewport rules hold |
| Restore (`restore.mjs`) | **7/7** | |
| Offline / service worker (`offline.mjs`) | **6/6** | |
| Edges and corners (`edges.mjs`) | **T28a–d all pass** (28/28, 28/28, 56/56, 56/56) | |
| Visual (`visual.mjs p23a-after`) | **5/5** | Budgets, palette, contrast, no errors |
| Vessels (`vessels.mjs`, new) | **13/13** | V1–V7 (envelope, Classic fit, shield, contract, silhouettes, framing, enemy hash) |
| Sortie (`sortie.mjs`) | **34/34** | The 33 from 2.2b plus S10 reduced motion |
| Phone controller (`phone.mjs`) | **45/46** in the full run | T35b failed once: 100 ticks in 3.35 s against a "> 100" threshold (the known timing-sensitive check from 2.2b). Run alone it passed twice on this commit (107 and 105 ticks) and once on the pre-redesign commit (105). Same ~30 ticks/s before and after: not a regression |

The new vessel test was also run on the unchanged models first: everything passed except the V5 separation targets, which
is the gap 2.3a had to close. S10 was run on the code before the fix and failed (reduced motion rolled 0.05 rad and shook).

## 7. Screenshots (before → after)

All in `docs/phase2_3a/`. "Before" images come from a clean checkout of the commit before the redesign (`e0da156`), "after"
from the final commit, captured by the same scripts. The hangar gallery stops the turntable at the same angle for every ship;
the Classic captures use the same seed and inputs, so only the ship differs.

| File | Shows |
|---|---|
| `ship-sheet-before.jpg`, `ship-sheet-after.jpg` | Every ship: hero, top, side, front and pilot-eye views |
| `silhouettes.png` | The V5 masks, six angles per ship |
| `hangar-gallery.jpg` | The hangar detail viewer for all seven ships |
| `hangar-screen.jpg` | The hangar screen with list thumbnails, desktop and phone |
| `menu.jpg` | Main-menu ship showcase, desktop and phone |
| `classic-gameplay-viper.jpg` | Classic gameplay from the visual suite (Viper), desktop, laptop and phone |
| `classic-gameplay-titan-zeus.jpg` | Classic gameplay with Titan and Zeus, same seed and inputs |

![Ship sheet after](phase2_3a/ship-sheet-after.jpg)

![Hangar gallery](phase2_3a/hangar-gallery.jpg)

![Classic with Titan and Zeus](phase2_3a/classic-gameplay-titan-zeus.jpg)

## 8. Commits (local only)

| Commit | Step |
|---|---|
| `f592e6e` | 1. Vessel tests V1–V7 and the pre-2.3a baseline |
| `e0da156` | 2. Additive kit helpers `barrelGeo`, `wedgeGeo` (enemy hash unchanged) |
| `141e2d6` | 3. Titan and Zeus |
| `9ae6707` | 4. Viper and Wraith |
| `05a796d` | 5. Seraph, Phantom and Nova |
| `6cb6941` | 6. Sortie reduced motion and test S10 |
| `1a88aec` | V2 compares the outward sides of the projected ship (see §4) |
| *(this commit)* | 7. Report and screenshots |

Also local and unpushed: `8b985df` (2.3 discovery report) and `ee76a95` (2.3a plan).

## 9. Open points for review

1. **Clamp box vs. real models (pre-existing).** The 2.1 × 0.8 clamp box is smaller than the real projected ships, so wing
   tips and noses can touch a screen edge or a HUD panel by a few pixels in some corners. This is the same before and after 2.3a.
   Fixing it means changing `render/viewport.js`, which changes where the ship can go in Classic, so it was left alone. It could
   be a small, separately approved Classic change.
2. **Viper and Phantom from above** stay the most alike top-view pair (0.74). Both are deltas. Separating them means changing
   one planform, which the plan ruled out.
3. **Nova** roughly doubles its triangles (568 → 1,048) because of the rings. That is within the 1,200 budget but the most of any ship.
   The rings can use fewer segments if the iPhone measurements in 2.3b need it.
4. The intermediate commits for steps 3 and 4 were checked for syntax; the full suites ran on the final state.
