# Phase 2.3a — Vessel Silhouettes: Implementation Plan (for approval)

Status: **plan only**. No source code or game assets have been changed. Nothing is pushed or deployed.
Branch `feature/cosmic-defender-upgrade`, local HEAD `8b985df` (the 2.3 discovery report, not pushed by request).

Decisions this plan follows (from the 2.3 review):

| # | Decision |
|---|---|
| 1 | The shared redesign is approved, **visible in Classic**. Gameplay, balance, controls and records unchanged. |
| 2 | Procedural modelling (the existing kit). External models may come later for interiors and big structures. |
| 3 | Sortie-only weapon and handling identities are approved, but **not part of 2.3a**: they are 2.3e. |
| 4 | Target 60 fps on the tested iPhone and modern devices, adaptive quality below that. |
| 5 | Stay on three r128. |
| — | Reduced motion is part of the implementation (§6). |

---

## 1. Goal and scope

Make every vessel recognisable from its silhouette alone, from **above** (Classic, hangar) and from the **side and front**
(Sortie, menu showcase, future views), by editing the existing procedural builders. Sizes, colours, materials, engine
counts and gameplay stay as they are.

### 1.1 Ships and the depth of change

| Tier | Ship | Change | Why |
|---|---|---|---|
| **1: silhouette rework** | **Titan Class** | New planform: hammerhead gun deck with four visible forward barrels; stepped armour block | Top view is currently near-identical to Zeus |
| **1** | **Zeus Command** | New planform: long, narrow carrier hull, flight-deck strip, bridge island offset to starboard, masts, short rear outriggers | Reads as a bigger Titan, not a carrier |
| **2: profile rework** | **Viper Mk-IV** | Keep the planform; add a dorsal spine rising into a swept tail fin, chin sensor, wing-root gun barrels | Side profile is flat and matches Wraith |
| **2** | **Wraith** | Keep the planform and V-tail; deeper "predator" fuselage, drooped nose, ventral blade fin | Profile matches Viper |
| **3: top-view detail** | **Seraph-9** | Forward sensor booms on the wing roots; fin roots shown from above | Distinct from the front, plain from above |
| **Detail only** | **Phantom-X** | Silhouette kept (the strongest); two-tone faceted top panels, engines recessed in slots | Polish, no shape change |
| **Detail only** | **Nova Prime** | Silhouette kept; reactor-ring detail, a separate-looking cockpit pod | Polish, no shape change |

Enemies and the boss are **not** changed in 2.3a.

### 1.2 Concept: before and after

![before/after concept](phase2_3/2_3a-before-after-concept.jpg)

*Left: current top and side silhouettes (rendered from the game's models). Right: concept outlines drawn to the same
scale (4.2 units across each cell). They show direction only: final shapes are built from kit parts, keep the engines,
canopies and wing details, and are tuned against the tests in §5.*

### 1.3 Design direction per ship

The bureau grammar is from the 2.3 report:
- **Fleet Yards** (Viper, Titan, Zeus): angular armour plates, visible hardpoints.
- **Black Projects** (Phantom, Wraith): faceted, dark, hidden engines.
- **Deep Survey** (Nova, Seraph): smoother, rings, nacelles and booms.

**Titan Class (Fleet Yards, assault)**
- *Before:* a rectangular block hull with two long stub-wing gun pods, four engines; from above it is a box with two prongs.
- *After:*
  - A **hammerhead**: a wide armoured gun deck across the front (span ~3.2 u) carrying **four short barrels** pointing forward. The labelled "Quad Cannon" becomes visible.
  - Behind it, a narrower stepped armour body (~1.4 u wide) and a raised armour step at mid-length for a tall side profile.
  - Four engines in a block at the rear, the same count.
- *Reads as:* the front is heavy, the rear tapers. The T-shape is unlike any other ship.

**Zeus Command (Fleet Yards, carrier)**
- *Before:* a long block with full-length side sponsons and a central bridge tower; it looks like a heavier Titan.
- *After:*
  - A **long, narrow hull** (~1.1 u wide, the longest of all) with a lit **flight-deck strip** down the centre (the existing accent glow, kept).
  - A **bridge island offset to starboard** with two thin masts.
  - Small outriggers only at the rear quarter; three engines, the same count.
- *Reads as:* asymmetric from above (unique in the roster), a long low deck with a tall tower from the side.

**Viper Mk-IV (Fleet Yards, interceptor)**
- *Before:* a needle and delta with a flat profile; small canted wingtip fins.
- *After:*
  - Planform unchanged: the delta, twin engines and canted tips stay.
  - A **dorsal spine** that rises behind the canopy into one **swept tail fin**.
  - A small **chin sensor** under the nose, and **two short gun barrels at the wing roots**, the visible "Twin Pulse".
- *Reads as:* the classic fighter profile, a tail fin and a canopy hump.

**Wraith (Black Projects, striker)**
- *Before:* a long needle, forward-swept wings, V-tail; flat in profile, close to Viper.
- *After:*
  - Planform unchanged: the forward-swept wings and V-tail stay.
  - The fuselage is **deeper with a drooped nose**, and a **ventral blade fin** points down.
  - Violet vents along the flanks are an accent light.
- *Reads as:* hunched and predatory from the side, nothing like Viper.

**Seraph-9 (Deep Survey, scout)**
- *Before:* a slender fuselage and X-fins with a halo ring (strong from the front and side, plain from above).
- *After:* two **forward sensor booms** along the wing roots, and the fin roots visible from above. Everything else is kept.

**Phantom-X** and **Nova Prime**: the silhouettes stay. Detail only:
- **Phantom-X:** two-tone faceted panels on the top surface, engines recessed into slots, amber running lights on the trailing edge.
- **Nova Prime:** reactor rings around the nacelles and a cockpit pod with its own collar, so it reads as a separate module.

---

## 2. Files

### 2.1 Changed

| File | Change |
|---|---|
| `src/render/meshes/ships.js` | Rewrite the `titan`, `zeus`, `viper`, `wraith`, `seraph` builders; detail additions to `phantom` and `nova`. The public API (`buildShip`, `createShipMesh`, `createPreviewMesh`, `createThumbMesh`, `disposeObject`) and the model contract (§3.2) stay the same. |
| `src/render/meshes/kit.js` | Small **additive** helpers only: `barrel()` (a gun barrel with a muzzle ring), `wedgeGeo()` (a tapered plate for fins and chines). The existing helpers and `build()` are unchanged, so the **enemy and boss models are byte-for-byte the same geometry**. |
| `src/render/theme.js` | Optional: one extra livery tone per ship (`mark`, for the deck strip, vents and panel accents), chosen from the existing palette. Existing livery values are unchanged. |
| `src/sortie/present.js` | **Reduced motion** (§6): camera shake and turn roll off when `prefers-reduced-motion` is set. Sortie only. |
| `tests/e2e/vessels.mjs` *(new)* | The vessel checks in §5.1. |
| `tests/e2e/visual.mjs` | Add the spacecraft gallery and silhouette sheet to the captured states (reference images for review). |
| `docs/PHASE2_3A_REPORT.md`, `docs/phase2_3a/` *(new)* | Report and screenshots. |

### 2.2 Not changed

| Area | Files |
|---|---|
| Gameplay and simulation | `src/data/ships.js` (stats and dossier), `src/game/*`, `src/sim/*`, `src/core/*` |
| Screen-safe bounds | `src/render/viewport.js` (`SHIP_HALF_W` 2.1, `SHIP_HALF_H` .8), `tests/e2e/responsive.mjs` envelope |
| Classic presentation | `src/render/present.js`, `src/render/fx.js` (shield shell, trails), `src/render/scene.js` |
| Enemies and boss | `src/render/meshes/enemies.js` |
| Menus and hangar | `src/ui/*` (scales .82 and .72 stay) |
| Phone, relay, offline | `src/net/*`, `src/controller/*`, `relay/*`, service-worker build |
| Storage | `cd_v3` records |

---

## 3. How Classic visual compatibility is preserved

### 3.1 Gameplay is independent of the models (verified in the code)

- Player hits use a fixed radius around the ship position (`weapons.js`: distance 1.2), not geometry.
- The screen-safe clamp uses the fixed `SHIP_HALF_W`/`SHIP_HALF_H` constants, not the mesh.
- The camera rig and every value in the state hash are simulation data. The models are presentation only.

**Gate:** T38 (Classic determinism against the pre-2.2 baseline) must stay **12/12 identical**. Restore, edges, QA and phone
suites must pass unchanged.

### 3.2 Model contract (what every new hull must still satisfy)

| Contract item | Value today | Rule in 2.3a |
|---|---|---|
| Draw objects per ship | 4 (hull, glass, lights, flare) | Unchanged: same 3 materials plus one flare object |
| `children[0]` | Painted hull | Unchanged |
| Engines (trail puffs, flares, ship light) | Viper 2, Titan 4, Phantom 2, Nova 2, Wraith 3, Zeus 3, Seraph 1 | **Same counts** (trail particle budget unchanged); positions may move within the envelope |
| Triangles per ship | 396–904 | ≤ **1,200** each |
| Shader programs | 3 shared material types | No new material types: nothing new to compile mid-fight |
| Livery colours | Visual Identity palette | Unchanged; the optional `mark` tone comes from the same palette |

### 3.3 Size envelope (on-screen fit, HUD clearance, shield shell)

The clamp keeps a **fixed** box on screen, so a hull larger than today's could poke past screen edges or under the HUD. I
measured today's models in Classic's pose range (pitch −.24 to −.32 rad, bank ±.36 rad):

| | Viper | Titan | Phantom | Nova | Wraith | Zeus | Seraph | **2.3a limit** |
|---|---|---|---|---|---|---|---|---|
| max \|x\| (posed) | 1.66 | 1.68 | 1.71 | 1.58 | 1.68 | 1.63 | 1.39 | **≤ 1.71** |
| max \|y\| (posed) | 1.13 | .93 | .86 | .90 | .88 | .87 | 1.24 | **≤ 1.24** |
| z range (posed) | −1.32…1.23 | −1.37…1.33 | −1.45…1.04 | −1.19…1.42 | −1.37…1.44 | −1.56…1.44 | −1.32…1.28 | **−1.56…1.44** |

So every new hull stays **inside the largest box any ship occupies today**. Framing, HUD clearance and the touch-control
clearance in Classic are then never worse than the current worst case.

The model-space shape must also stay inside the shield shell (ellipsoid 2.15 × .95 × 1.75), so the shield flash still wraps
the ship. Zeus's masts are capped at y ≤ .95.

### 3.4 What the player will notice in Classic

The ships look different in the game, the hangar, the menu showcase and the ship-select thumbnails. Nothing else changes: same
speed, size on screen (within the envelope), hit area, colours, engine glow, trails, shield flash, controls, records and
unlock rules.

---

## 4. Implementation steps (one commit each, stop at the end)

1. **Tests first**:
   - Add `tests/e2e/vessels.mjs` with the envelope, contract and silhouette checks.
   - Record today's values as the baseline. Silhouette overlap is measured, not yet enforced.
2. **Kit helpers**: `barrel()` and `wedgeGeo()`, additive. Unit-check that the enemy and boss geometry hashes are unchanged.
3. **Titan and Zeus**: silhouette rework (tier 1).
4. **Viper and Wraith**: profile rework (tier 2).
5. **Seraph, Phantom and Nova**: top-view detail and polish.
6. **Reduced motion in Sortie** (§6).
7. **Full regression** (§5.2), screenshots, and `docs/PHASE2_3A_REPORT.md`. Commit locally and stop for review. No push, no Vercel build or deploy until you authorise it.

---

## 5. Testing

### 5.1 New checks (`tests/e2e/vessels.mjs`)

| ID | Check | Pass rule |
|---|---|---|
| V1 | Envelope | Every vertex of every ship, posed over the pitch and bank range, inside the §3.3 limits |
| V2 | Real on-screen fit in Classic | Ship flown into all four clamped corners on the 15 responsive viewports, every projected vertex **on screen and clear of the HUD and touch controls** (stronger than today's box-only check, T20e/T28c) |
| V3 | Shield shell | Model-space vertices inside the 2.15 × .95 × 1.75 ellipsoid (masts and barrels: small tolerance) |
| V4 | Contract | 4 draw objects, `children[0]` is the hull, engine counts as in §3.2, triangles ≤ 1,200, no new material types |
| V5 | **Silhouette distinctness** | Orthographic top and side masks per ship; pairwise overlap (intersection over union, after aligning centres). Every pair **≤ 0.80** top and side, and the Titan–Zeus top overlap and Viper–Wraith side overlap must fall clearly below today's measured value. Thresholds are fixed after step 1 records the baseline |
| V6 | Hangar, menu and thumbnails | Each model's projected bounds fit inside its viewer canvas at the existing scales |
| V7 | Enemies unchanged | Enemy and boss geometry hash equals the pre-2.3a value |

### 5.2 Regression (must all pass)

| Suite | Notes |
|---|---|
| `npm test` (unit) | 122 today |
| T38 Classic determinism | 12/12 identical |
| `npm run qa` | 65 checks, including responsive T20 at 15 viewports |
| `restore.mjs`, `offline.mjs`, `edges.mjs` | Unchanged pass counts |
| `phone.mjs` | T32a and T35b are start-up timing tests already documented as sensitive in this container; judged as in 2.2a/2.2b |
| `visual.mjs` | Scene budgets, palette at most 6% neon, contrast; new reference images reviewed by you |
| `sortie.mjs` | 33/33, plus a reduced-motion check (shake and roll stay zero with the setting) |

### 5.3 Performance (target from decision 4)

The ship models add at most a few hundred triangles each and **no** draw calls, materials or lights. The change cannot move
frame time measurably. The visual suite's budgets (lights ≤ 16, draw calls ≤ 260, triangles ≤ 160k, particles ≤ 400) are
re-measured. The real-device check on the tested iPhone stays with you: the in-container renderer is software-only.

---

## 6. Reduced motion in this phase

- **Ships (2.3a):** the new hulls are static geometry with no new animation. Existing motion stays as it is and already follows the setting: menu showcase rotation, hangar turntable, scene drift.
- **Sortie (fix included here):** camera shake on hits and the cosmetic roll into turns are switched off when `prefers-reduced-motion: reduce` is set. The aiming line is unaffected; the reticle is exact with or without roll.
- **Later phases:** every new effect (cockpit lights, pause zoom, sky drift) follows the same single `reducedMotion()` switch from `theme.js`.

---

## 7. Risks

| Risk | Mitigation |
|---|---|
| A new hull pokes off-screen or under the HUD in Classic | V1 and V2 check real geometry, not the box; envelope capped at today's maximum |
| The hammerhead makes Titan look wider on screen than today | Span capped at |x| ≤ 1.71 (equal to today's widest); the front deck replaces the wing pods rather than adding to them |
| Thin parts (masts, barrels) flicker at small thumbnail scale | Minimum part thickness ≥ .04 u; V6 check plus a visual review of thumbnails |
| Players miss the old look | Same liveries, engines and names; the change is shape refinement, not a new art style |
| Shader compile hitch | No new material types (V4) |
| Silhouette overlap threshold too strict or too loose | Baseline measured first (step 1); thresholds proposed in the step-1 commit for your review if they need adjusting |

---

## 8. Out of scope for 2.3a

Hull panel-line shader (moved to 2.3b, with the cockpit lighting work), enemy and boss redesign, the cockpit shell, sky and
world, Sortie weapon and handling identities (2.3e), external models, any three.js upgrade, any push, build or deployment.

---

## 9. Approval requested

1. Ships and depth of change in §1.1 (tiers 1–3, Phantom and Nova detail only).
2. The design direction in §1.3 and the concept sheet.
3. The compatibility rules in §3: model contract, size envelope = today's maximum, enemies unchanged.
4. Including the small Sortie reduced-motion fix in 2.3a (§6).
5. The silhouette-distinctness method (V5), with the thresholds fixed after the baseline is measured.
