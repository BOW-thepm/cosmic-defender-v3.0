# Phase 2.3c — Universe & Environment Design: Discovery and Technical Assessment

Status: **discovery only. No game code changed.** `src/` is identical to `a18edb7`.
Everything shown as "concept" was injected into a running dev build by a throwaway
harness (`docs/phase2_3c/concept-env.mjs`) to measure cost and judge look; none of it
ships.

> Note: the brief arrived cut off after the bullet list for area E (lighting). This
> report covers A–E and adds what earlier discovery phases delivered: budgets, risks,
> a phased plan and decisions for approval. If the missing part asked for anything
> else, tell me and I will add it.

## 0. Baseline this work must protect

iPhone XR, iOS 17.3.1, low graphics tier, mission fingerprint `489dca86`: 8 matching
runs at **59.7–59.8 FPS** (landscape and portrait, cockpit on and off). Every proposal
below is sized against that: the environment may not cost the phone its 60 FPS.

Budgets already enforced by tests: Sortie ≤ 120 draw calls and ≤ 30k triangles.

## 1. How the audit was done

- Sortie build (`VITE_SORTIE=1`) at `a18edb7`, headless Chromium (SwiftShader).
- Camera placed at the arena centre; 8 headings (0°, 45° … 315°), cockpit off and on,
  desktop high tier and phone low tier.
- Parallax: the same view from 5 positions (centre and ±60 u on each axis).
- Scene inventory per view: draw calls and triangles from `renderer.info`.
- Concept comparison: the same views with a prototype environment swapped in, plus a
  10 s autopilot frame-time run on an iPhone-sized low-tier page.

SwiftShader frame times are **relative only**: they compare current against concept on
the same machine. Device numbers have to come from the phone (see §9).

## 2. A — Full-circle environment (current state)

![Current 360°](phase2_3c/01-current-360.jpg)

| Finding | Evidence |
|---|---|
| **The sky is one-sided.** The nebula core, gas giant, moon and wisps all sit between headings −45° and +45° (north). The southern half shows only stars and grid. | North: 16 calls / 4,834 tris. South (135–225°): 9 calls / 2,122 tris. Phone low tier: 16 / 4,758 vs 11 / 2,050. |
| **There is a hard seam due west (270°).** The nebula dome's texture does not wrap: dust lanes stop at the u = 0/1 edge and meet a bright patch. | `02-current-issues.jpg`, top left |
| **The sky rotates; the planets don't.** The dome turns at 0.002 rad/s (≈ 6.9°/min), so nebula and planets drift apart. Nothing in the sky is a stable navigation reference. | `scene.js` `buildSky` |
| **"Distant" bodies move like nearby props.** The gas giant is about 277 u from the origin, placed for Classic's camera. Across the arena it changes from 4.5° to 6.8° wide and its bearing swings from −7.5° to −30.7°. | `02-current-issues.jpg`; `measurements.json` |
| **Two starfields.** Classic's origin-centred star shells (with parallax) are still drawn under the Sortie's own camera-following star sphere. | `inventory.json` |
| **Fog hides the far field.** Exp2 0.0058 leaves 47% visibility at 150 u and 17% at 230 u. The rocks (95–165 u) are 26–60% fogged. Anything far away has to opt out of fog. | arithmetic on `environment.js` |

![Seam and parallax](phase2_3c/02-current-issues.jpg)

Cause in one line: the Sortie still reuses **Classic's backdrop**, which was built
for a camera that never turns. In a 360° flight game it shows its back.

## 3. B — Planets and moons

**Current:** a ringed gas giant and a moon, both small (≈ 5°) and above the
horizon. Shading uses a sun direction that differs from the scene's key light by
27.4° (see §6).

**Concept tested** (`03-concept-360.jpg`, `05-concept-details.jpg`):

- **Planet as a horizon.** An ocean world 68° across, its limb about 6° below the
  combat plane at headings 270–330°. It gives "down", scale and a sense of being in
  orbit without covering the play area.
- **Infinite distance.** The planet and moon follow the camera (position = camera +
  direction × 600). Bearing and size stay the same everywhere in the arena: the two
  top panels of `05` are taken 60 u apart and are identical.
- **Procedural, baked once.** At start-up a shader paints an equirectangular texture
  (RGB = ocean/land/ice, A = clouds) into a render target; the moon gets a cratered
  512×256 map. No image files, nothing to download, deterministic from a seed.
- **Physically sensible shading.** One shader with day/night from the sun direction, a
  narrow warm terminator, thin atmosphere on the limb (Fresnel to the 5th power,
  because lower powers washed the disc out) and a faint additive halo. No bloom
  pass.
- **Moon at half phase** (heading 118°), so the sun's direction can be read from it.
- **Rotation.** Cloud and surface rotation is possible at almost no cost (a uniform),
  but must be very slow (< 1°/min) to stay believable. Recommended: clouds only.

Cost: planet 3,968 tris on low (6,240 on high), 2 draws including halo; bake
≈ 70 ms total for sky, planet and moon on both tiers.

## 4. C — Asteroid fields

**Current:** one icosahedron (20 triangles) in one grey, instanced 15/22/30 times
(low/medium/high), evenly scattered in a ring at 95–165 u. It reads as toy-like and as
"decor", not as a place. `MeshStandardMaterial` also makes every rock fragment
evaluate the 12 pooled point lights.

**Concept tested** (`05`, lower left):

- 4 base shapes made by displacing a subdivided icosahedron with smooth noise
  (welded, flat-shaded): lumpy, elongated, faceted.
- Per-instance scale, tint (warm or cool regolith) and **baked aerial perspective**:
  colour fades to the sky tone by distance, so fog isn't needed.
- `MeshLambert` with vertex colours: lit by the sun only, cheap per fragment.
- Three configurations that give the arena direction:

| Configuration | Purpose | Count low / high |
|---|---|---|
| **Belt** (headings 80–200°, 80–185 u) | A dense side of the arena; frames the sun | 26 / 40 |
| **Debris haze** (all around, 120–260 u) | Small grains that give parallax and speed | 40 / 90 |
| **Landmark boulders** (3, scale 11–17) | Named points ("the Anvil") for orientation | 3 / 3 |

The field tumbles slowly as a whole. **No collision or gameplay change:** these are the
same kind of non-colliding background objects as today.

Cost: low 5,520 tris, 3 draws; high 17,040 tris (too much: see §8).

Other configurations for later sectors, at the same cost: a ring-plane slice (thin
disc, everything edge-on), a fractured moonlet (one big body plus its fragments), an ice
field (same shapes, bright albedo, cool tint).

## 5. D — Orbital infrastructure

Three tiers, defined by the job they do and what they cost.

| Tier | Example | Distance | Requirements |
|---|---|---|---|
| **1. Distant landmark** | Shipyard on the planet's limb, orbital ring arc | infinite layer (follows camera) | Silhouette only; can be baked into the sky cube or drawn as one low-poly mesh with emissive dots. ≤ 500 tris, 1 draw. Never fogged. |
| **2. Medium structure** | The station in the concept (heading 70°, ≈ 230 u) | real position, outside the hard boundary (68 u) | Readable shape at 2–8° across: ring, spine, panels, dish. Merged into **2 draws** (lit body + emissive lamps), 1,452 tris. Slow ring rotation. Lamps are emissive texels, **not lights**. |
| **3. Future interactive facility** | Dock, turret platform, objective | inside the arena | Needs gameplay design, collision and snapshots, so it is outside this phase. Visual rules now: same materials and lamp language as tier 2, LOD with a tier-2 version for far away. |

Rules for all three: no real-time lights (the 12-light pool is for combat), no
transparent sorting except single additive sprites, one shared material atlas, and
lamps that blink deterministically from game time.

## 6. E — Lighting coherence

| Problem | Measured |
|---|---|
| **The key light and the planets' sun disagree.** | Key at elevation 44.9°, heading −138.4°; planet sun at 27.5°, −111.8°: **27.4° apart.** Ships and planets are lit from different places. |
| **A teal point light with no source.** | `PointLight 0x2fbfae`, 2.4, range 70, fixed at (10, 7, −14) inside the arena. Ships turn teal near that spot. |
| **The fill light is too strong.** | Hemisphere at 1.05 against a key of 1.7 flattens terminators: shadow sides are never dark. |
| **The sky has no light source in it.** | There is no visible sun, so "where is the light coming from" has no answer. |

Concept (tested):

- **One sun** at heading 200°, elevation 16°, drawn as a 14° additive glare sprite
  (no bloom). It drives the key light (warm white 1.9), the planet and moon shaders,
  the sky halo and the asteroid shading.
- **Planet-shine:** a weak blue directional light (0.22) from the planet's side:
  ships pick up a cool edge when they bank toward it.
- **Hemisphere fill lowered** to 0.55, in cool tones: dark sides stay dark but
  readable.
- **Teal arena light removed** (intensity 0). Teal stays in the HUD and the faction
  colours, where it belongs.
- **Background depth:** a baked cube-map sky with a galactic band, dust lanes, a warm
  core and one teal/rose nebula, brightest on the sun's side. Darker overall than
  now, so the lit objects carry the image.

Ship designs, cockpit and weapon effects are unchanged; only the light that falls on
them changes. That has to be checked against the hit flash and the ship palettes
before release (see risks).

## 7. Concept vs current: summary

![Cockpit and phone](phase2_3c/04-concept-cockpit-phone.jpg)

| Measurement (phone-sized page, low tier, autopilot 10 s, 2 runs) | Current | Concept |
|---|---|---|
| Average frame (relative, SwiftShader) | 21.1 / 20.4 ms | **19.2 / 18.1 ms** |
| Draw calls | 22–23 | 24–27 |
| Triangles | ≈ 2.7k | ≈ 15.2k |
| Start-up bake | — | ≈ 91 ms |
| Texture memory | — | ≈ 5.9 MB |
| Page errors | 0 | 0 |

The concept draws 5–6× more triangles but is **not slower**: it removes the large
transparent overdraw of the dome, wisps and duplicate star shells, and the sky becomes a
single cube-map background. On the phone, fill rate matters more than triangles, so
this is the right trade, but only the device can confirm it.

## 8. Budgets (proposed)

Environment only (ships, effects and HUD come on top):

| | Low (iPhone XR) | High |
|---|---|---|
| Triangles | ≤ 15k | ≤ 22k (keeps the whole Sortie frame under 30k) |
| Draw calls | ≤ 10 | ≤ 12 |
| Texture memory | ≤ 6 MB | ≤ 22 MB |
| Start-up bake | ≤ 100 ms, during the launch screen | ≤ 120 ms |
| Real-time lights added | 0 | 0 |
| Transparent full-screen layers | 0 | 0 |
| Per-frame CPU | < 0.3 ms (uniform updates only) | same |

The concept's high tier (≈ 31k tris) breaks the 30k Sortie budget: on high, rocks drop
to detail 1 and the debris haze to 60, giving ≈ 20k.

## 9. Risks

| Risk | Mitigation |
|---|---|
| **InstancedMesh culling.** three r128 culls instances by the base geometry's bounding sphere at the origin. A field away from the origin can disappear or never be culled. | Compute a bounding sphere for the whole field, or set `frustumCulled = false` (the field is always partly visible). |
| **Fill rate on the phone** (sun sprite, halo, atmosphere) | Sprites stay small; no full-screen transparent layer; verify with `?perf=1` on the device. |
| **Texture memory** on older iPhones | Low tier 384 cube / 1024×512 planet; dispose bake render targets after use. |
| **Classic shares `scene.js`** | The Sortie gets its own environment module and hides the Classic backdrop only in Sortie mode. Classic's look and its `classicHash` tests stay untouched. |
| **Lighting change shifts ship and effect colours** | Capture the vessel and cockpit test views before and after; tune the fill if any ship loses its identity colour. |
| **Determinism** | The environment is presentation-only: no simulation reads it. Seeds come from the mission seed; the baseline mission fingerprint (`489dca86`) must not change. |
| **Shader compile on first frame** | Bake during the launch screen and warm up with `renderer.compile`. |
| **Offline support** | Everything is generated in code: no new assets to cache. |

## 10. Phased plan

Each phase ends with the full regression suite, captures and an iPhone XR check over
`npm run lan` (same seed, both orientations, cockpit on and off). The phone must stay
at 60 FPS before the next phase starts.

| Phase | Scope | Exit check |
|---|---|---|
| **2.3c-1 Foundation** | Sortie environment module; infinite layer that follows the camera; baked cube-map sky; Classic backdrop hidden in the Sortie only; seam and parallax gone | 360° captures; Classic hash unchanged |
| **2.3c-2 Light** | One sun: key light, visible glare sprite, lower hemisphere fill, teal arena light removed, planet-shine | Vessel/cockpit captures reviewed; hit flash still reads |
| **2.3c-3 Planet and moon** | Baked planet horizon and moon; slow cloud rotation | Bake ≤ 100 ms on device |
| **2.3c-4 Asteroids** | Shaped instanced rocks; belt, debris haze, landmark boulders; tier LOD; culling fix | Triangle and call budgets hold |
| **2.3c-5 Infrastructure** | Tier-1 landmark and tier-2 station (merged, emissive lamps) | 2 draws, ≤ 1.5k tris |
| **2.3c-6 Sectors (optional)** | 2–3 sector presets (sun angle, planet type, field shape) chosen by mission seed | Fingerprints unchanged |

## 11. Decisions needed from you

1. **Direction:** approve the concept look (dark sky, low sun at 200°, ocean-world
   horizon below the combat plane) or name changes, for example a gas giant instead.
2. **Planet size:** about 68° across (as tested) or smaller, more distant.
3. **Teal arena light:** remove it (recommended) or keep a much weaker version.
4. **Budgets** in §8.
5. **Phase order** in §10, and whether 2.3c-1 may start.
6. **Sectors (2.3c-6):** include it now or defer.

## 12. Files

- `docs/phase2_3c/01-current-360.jpg`: current Sortie, 8 headings.
- `docs/phase2_3c/02-current-issues.jpg`: the seam and the parallax.
- `docs/phase2_3c/03-concept-360.jpg`: current vs concept, 8 headings.
- `docs/phase2_3c/04-concept-cockpit-phone.jpg`: with the 3D cockpit; phone low tier.
- `docs/phase2_3c/05-concept-details.jpg`: planet stability, belt, station.
- `docs/phase2_3c/measurements.json`: inventory, bake and frame-time data.
- `docs/phase2_3c/concept-env.mjs`: the throwaway harness. It is not imported by the
  game. Run it with `node docs/phase2_3c/concept-env.mjs <outDir>` against a
  `VITE_SORTIE=1` dev server on port 5191.
