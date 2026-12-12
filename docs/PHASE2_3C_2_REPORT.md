# Phase 2.3c-2 — Unified environmental lighting: report

Base: `25f98d5` (2.3c-1, device-approved). HEAD was verified before starting; the working tree was
clean. Implemented and verified locally; **not yet checked on the iPhone XR** (§7).

> The brief arrived cut off at the end ("Report actual measurements separately from estimates or
> software…"). This report keeps three kinds of number apart: **measured on this machine with
> software rendering** (all frame times), **measured and exact** (light directions, draw calls,
> triangles, textures, hashes), and **estimates**, each marked as such. Nothing here was measured
> on a real GPU or device.

## 1. What changed

One sun, at **heading 200° (south-south-west), 16° above the combat plane**, as in the approved
discovery concept. Its direction is defined once, as `SUN` in `src/sortie/lighting.js`, and every
lit thing reads it:

| What | Before | After |
|---|---|---|
| Key light (ships, rocks, enemies) | heading −138°, 45° up, `ffe2c0` × 1.7 | **the sun**: 200°, 16° up, warm white `fff1de` × 1.85 |
| Cockpit key light (3D cockpit) | copied Classic's key direction | **the sun**, turned into cockpit space every frame |
| Planet and moon shading (day side, terminator, phase) | Classic's own sun: −112°, 27.5° up (27° from the key) | **the sun** |
| Sun in the sky | none | a small white disc (about 0.45°), a tight warm corona and a faint wide glow, **baked into the sky cube** (no extra draw, no bloom) |
| Reflections on ship metal (64² environment map) | a fixed "hangar": warm patch at world −x, **teal bounce at +x**, bright blue-grey sides | repainted for the Sortie: deep navy gradient (dark below, slightly lighter above), warm glow **where the sun is**, no teal |
| Teal arena light (`2fbfae` × 2.4, range 70, fixed inside the arena) | on | **off** |
| Fill (hemisphere light) | `5a7aa0` / `0a0d12` × 1.05 | `34455e` / `0b0d12` × **0.78**: cooler, darker, still enough for shadow sides to keep detail |
| Fog colour | `060c18` (Classic's) | `070b13`: the sky's tone near the horizon, so distant objects fade into the sky |

The number of lights doesn't change. The Sortie is lit by one directional light and one
hemisphere light, plus the existing shared pool for weapons and explosions. Nothing casts
real-time shadows, and nothing is added over the full screen.

| File | Change |
|---|---|
| `src/sortie/lighting.js` (new) | `SUN`; applies key, fill, fog and teal-off once, before shaders compile; repaints the reflection map. `__CD__.sortie.lighting()` for QA. |
| `src/sortie/backdrop.js` | Sun disc and glow in the sky bake; the planet and moon read the Sortie sun. |
| `src/sortie/cockpit3d/index.js` | Cockpit key light from `SUN` (it already followed the world key light; only the source changed). |
| `src/sortie/environment.js`, `src/sortie/boot.js` | Call the lighting; QA hook. |
| `src/render/scene.js` | New export `classicLights()`. Classic never calls it, and Classic's own lights are unchanged. |
| `tests/e2e/sortie.mjs` | New group S12 (3 checks). |

Not changed: Classic, ship and cockpit geometry, HUD, weapons, enemies, controls, physics,
simulation, pairing, relay, service worker, the planet, moon and asteroid geometry, and the
Three.js version (r128).

## 2. Screenshots

Each before/after pair has the same pose, the same seed and the same tier.

### 2.1 Eight headings, cockpit off and on (desktop, high tier)

![Eight headings, cockpit off](phase2_3c_2/01-headings-off.jpg)

![Eight headings, cockpit on](phase2_3c_2/01-headings-on.jpg)

At 180° and 225° the sun is now visible ahead; the rocks there are seen backlit. At 0° and 45°
the sun is behind the camera, and the rocks are lit on the faces turned towards it.

### 2.2 Ship surfaces under direct and indirect light

An enemy parked 9 u ahead, at four headings: sun behind, to the right, ahead and to the left.

![Ship lighting](phase2_3c_2/02-ship-lighting.jpg)

The clearest case is looking towards the sun (third row). Before, the enemy's near side was lit
bright cyan and white by the teal bounce and a key light from the wrong side. After, it is
correctly backlit: dark hull, with the livery stripes, panel edges and engine still readable.

### 2.3 Planet and moon together

![Planet and moon](phase2_3c_2/03-planet-moon.jpg)

From the arena the sun is behind-left of these bodies, so both show a nearly full, slightly
gibbous phase, lit from the same side as the rocks next to them. Their size, position and geometry
are unchanged (that is the next step).

### 2.4 Phones (low tier)

![Phone landscape](phase2_3c_2/04-phone-landscape.jpg)

![Phone portrait](phase2_3c_2/05-phone-portrait.jpg)

## 3. Verification against the brief

| # | Requirement | Result | How |
|---|---|---|---|
| 1 | Key light, planet and moon use one sun direction | **Yes: identical** | S12a reads the key light, both bodies' shader uniforms and the 3D cockpit's key light (turned back into world space at headings 0°, 120° and 250°). All point to 200° (−160°), 16° up. Before: key −138°/45°, bodies −112°/27.5°. |
| 2 | No artificial teal lighting | **Yes** | The teal light is off (S12b), and the reflection map has no teal. Colour balance on the enemy when looking towards the sun: the teal index ((G+B)/2 − R over ship pixels) goes from **+6.2 to −9.9**. In the other three views it stays within ±1 or falls. |
| 3 | Shadow sides readable, scene not flattened | **Yes** | Enemy, sun ahead: median brightness 35/255 after (was 53, caused by the teal bounce), dark pixels (10th percentile) 15 (was 17.5), highlights (90th percentile) 87 (was 217). Detail stays above black, while light and shadow now differ clearly. Fill reduced from 1.05 to 0.78. |
| 4 | No lighting seams or jumps when turning | **Yes** | A full turn in 10° steps: the largest step in mean frame brightness is 3.4/255 after (3.2 before). The steps sit where large rocks or the galactic band enter view (70–80°, 150°, 180–190°, 240°), not at any lighting boundary. Between 150° and 250° the sun's glow adds up to about 4/255 to the frame mean, rising and falling smoothly from step to step; the frame mean stays between 7 and 23/255 over the whole circle (7–19 before). |
| 5 | Classic unchanged | **Yes** | Visual 5/5, Classic determinism 12/12. S12c: a Classic page keeps its key light (1.7), teal light (2.4), hemisphere 1.05 `5a7aa0` and fog `060c18`. |
| 6 | Sortie fingerprint unchanged | **Yes** | Seeded autopilot (seed 4242, Viper, low tier): tick-1800 hash `e2e86078` before and after, in all 5 runs (on/off × landscape/portrait, plus legacy). |
| 7 | Unit, visual, offline, restore, phone, full QA pass | **Yes, as at baseline** | §5: all suites match 2.3c-1. The only failure is the known date-dependent T25f in QA and Restore. |
| 8 | Rendering budgets | **Yes: unchanged** | §4 |

## 4. Cost

**Measured, exact** (renderer counters, the same poses before and after):

| View | Before: calls / triangles / textures | After |
|---|---|---|
| Desktop high, cockpit off, north | 9 / 3,318 / 9 | **9 / 3,318 / 9** |
| Desktop high, cockpit off, south | 6 / 614 / 9 | **6 / 614 / 9** |
| Desktop high, cockpit on, north | 12 / 3,768 / 10 | **12 / 3,768 / 10** |
| Phone low, landscape, enemy ahead | 11–14 / 786–3,490 / 8 | **identical** |
| Phone low, portrait, enemy ahead | 11–14 / 738–3,442 / 8 | **identical** |
| Seeded autopilot, live combat (low) | 15–17 / 3,186–3,414 | **identical** |

There are no new draws, triangles or textures. The sun is painted into the existing sky cube, and
the reflection map is repainted in place at its existing 64² size. S9 (≤ 120 calls, ≤ 30k
triangles) passes with a maximum of 15 calls and 4,012 triangles.

**Measured, software rendering, relative only.** Phone-sized page, low tier, seeded autopilot,
about 30 s each:

| Cockpit / orientation | Before: average frame (p95) | After: average frame (p95) |
|---|---|---|
| on / landscape | 16.69 ms (16.7) | 16.83 ms (16.8) |
| on / portrait | 17.01 ms (16.8) | 16.70 ms (16.8) |
| off / landscape | 16.90 ms (16.8) | 16.76 ms (16.7) |
| off / portrait | 16.69 ms (16.7) | 16.70 ms (16.7) |
| legacy / landscape | 16.75 ms (16.8) | 16.68 ms (16.7) |

All runs hold the 60 Hz frame (16.7 ms) before and after; the differences are run-to-run noise.

**Start-up, measured in software Chromium:**
- Sky bake including the sun: low 5–15 ms, high 31–36 ms (it varies from run to run). Sun terms
  added to the bake shader: no measurable change.
- Reflection-map repaint: **median 8 ms**, 33 ms on a cold first run (timed in isolation, seven
  runs).
- Both happen once, while the briefing is built.

**Estimate, not measured on the device:** per-fragment shading cost is the same or lower.
One point light fewer is evaluated by every lit material (the teal light is no longer drawn), and
the shader count is unchanged. The iPhone check in §7 confirms or corrects this.

## 5. Tests

| Suite | 2.3c-1 baseline | After |
|---|---|---|
| Unit | 129/129 | **129/129** |
| Classic determinism (T38) | 12/12 | **12/12** identical to the pre-2.2 baseline |
| QA | 64/65 (T25f) | **64/65** (T25f) |
| Restore | 6/7 (T25f) | **6/7** (T25f) |
| Offline | 6/6 | **6/6** |
| Edges | 0 failures | **0 failures** |
| Visual (Classic) | 5/5 | **5/5** (Classic budgets, palette, contrast) |
| Vessels | 13/13 | **13/13** |
| Sortie | 38/38 | **41/41** (3 new) |
| Cockpit (on/off/legacy, layouts) | 36/36 | **36/36** |
| Phone controller | 46/46 | **46/46** |

T25f is the known date-dependent Daily-run fixture. It fails the same way at every baseline since
2.3b.

New checks (S12):
- **S12a:** one sun drives the key light, both bodies and the cockpit key light.
- **S12b:** the teal light is off, the fill is restrained, and there is one directional and one
  hemisphere light (none added).
- **S12c:** a Classic page keeps all its own lighting and fog.

## 6. Design notes

- **Why 200° / 16°:** this is the approved concept direction. A low sun gives long, readable light
  and shadow on ships flying on the combat plane. It sits away from the gas giant and moon (north),
  so they are seen lit rather than as thin crescents. It also puts the sun in the busy south half
  of the sky, beside the galactic core and nebula.
- **Restraint:**
  - no bloom, flares or colour grading;
  - the sun's glow is baked, so it costs nothing per frame;
  - teal now appears only where it belongs: HUD, grid and reticle (tactical teal); ice cyan and
    controlled amber are unchanged in the instruments.
- **Fog colour:** distant objects now fade into the sky's own tone instead of a lighter blue-grey,
  so far rocks no longer read as hazy blue cut-outs. Enemy readability at range relies on the
  target brackets and threat arrows, which are unchanged.
- **Next step (2.3c-3, planet and moon):** the planet and moon shaders already take their light
  from `SUN`, so the new ocean world and the half-phase moon will light correctly without further
  changes.

## 7. Open item: iPhone XR check (needs you)

The same procedure as 2.3c-1. On your Mac, from the attached bundle:

```bash
git checkout feature/cosmic-defender-upgrade
```

```bash
npm run lan
```

On the iPhone, in Safari, run OFF, ON, ON, OFF per orientation. Each result should show the
`check` hash **`489dca86`** and about **59.7–59.8 fps**, the same as 2.3c-1. Also turn a full
circle by hand: the sun should be south-south-west, ships flying towards it backlit, and nothing
teal on the hulls.

## 8. Commit

One local commit on `feature/cosmic-defender-upgrade`. Not pushed or deployed; `main` unchanged at
`f5b30f2`. All raw numbers are in `docs/phase2_3c_2/measurements.json`.
