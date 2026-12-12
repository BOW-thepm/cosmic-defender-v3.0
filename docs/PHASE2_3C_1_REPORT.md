# Phase 2.3c-1 — Environment foundation: report

Status: implemented and verified locally. **Not yet verified on the iPhone XR** (§6). That
check needs your phone, so it is the one item still open.

Scope, as approved: a dedicated Sortie backdrop module; Classic's backdrop replaced in the Sortie
only; a baked, full-circle cube-map sky that follows the camera; no seam; no background rotation
or planet drift; the same view from every heading and arena position.

Not changed: Classic, ships, cockpits, weapons, gameplay, controls, simulation, mission records,
lighting, asteroids (apart from one change, below), and the Three.js version (r128). There is no
new lighting, planet horizon, asteroid redesign or station: those belong to 2.3c-2 to 2.3c-5.

## 1. What changed

| File | Change |
|---|---|
| `src/sortie/backdrop.js` (new) | The Sortie backdrop. At start-up it paints the sky once into a cube map and sets it as the scene background. It also carries the distant bodies (for now Classic's gas giant, ring and moon, unchanged in look) at a fixed offset from the camera, every frame. |
| `src/sortie/environment.js` | Hides Classic's backdrop, builds the Sortie backdrop and updates it each frame. The rock ring no longer orbits the arena (see below). |
| `src/render/scene.js` | Two new exports: `setClassicBackdrop(on)` and `classicDistantBodies()`. Classic never calls them, and no existing line of Classic behaviour changed. |
| `src/sortie/boot.js` | QA hook `__CD__.sortie.env()`: sky size, texture bytes and bake time. |
| `tests/e2e/sortie.mjs` | New group S11 (four checks, §4). |

**How the problems were removed**

- **Seam:** the old sky was a flat picture wrapped round a sphere; its left and right edges met due
  west. The new sky is computed from a 3D direction, so it has no edges.
- **Rotation and drift:** the old dome turned at 0.002 rad/s while the planets stood still. The new
  sky never rotates. It is the scene background, which is always drawn around the camera.
- **Parallax:** the old planets were real objects about 280 u from the arena. The new backdrop moves
  them with the camera, so from anywhere they keep the same bearing, elevation and size against
  the sky.
- **Classic's star layers:** the origin-centred star shells and the near star box are hidden in the
  Sortie. The Sortie's own camera-following star sphere stays, and faint unresolved stars are baked
  into the sky.

**One change outside the brief's list:** the ring of background rocks used to rotate around the
arena (0.23°/s, about 41° over a three-minute mission). That made the only nearby landmarks drift
too, which is the problem this phase removes. They now stay fixed. Their look, count and placement
are unchanged; tumbling and the redesign come in 2.3c-4. If you would rather keep the rotation until
then, it is one line to restore.

The sky content follows the approved direction:
- near-black space with a faint cool ambience;
- a tilted galactic band all the way round, with dark dust lanes and a warm core near heading 120°;
- one faint teal-to-rose nebula near heading 150°.

The visible sun and its glow belong to the lighting phase (2.3c-2), so they are not in the sky yet.

## 2. Eight headings, before and after

Arena centre, desktop high tier. Before = `a18edb7`, after = this phase.

![Headings, cockpit off](phase2_3c_1/01-headings-off.jpg)

![Headings, 3D cockpit on](phase2_3c_1/01-headings-on.jpg)

Before, the south (135–225°) showed only stars on flat blue. After, the galactic band, its core
and the nebula give every heading content, and the north keeps the gas giant and moon.

Phone-sized, low tier:

![Phone landscape](phase2_3c_1/05-phone-landscape.jpg)

![Phone portrait](phase2_3c_1/06-phone-portrait.jpg)

## 3. Verification

### 3.1 Seam: gone

![Seam due west](phase2_3c_1/02-seam-270.jpg)

Due west, with the image median-filtered so stars don't count, the largest brightness step across
3 pixels drops from **2.02** (the seam) to **0.97**, which is ordinary nebula texture. The new sky
has no texture edge anywhere, so there is no other direction to check.

### 3.2 Drift: none

![Drift over 20 seconds](phase2_3c_1/04-drift.jpg)

The same view 20 s apart, with the simulation held:

| | Sky area: mean pixel difference | Pixels changed by more than 8/255 |
|---|---|---|
| Before | 2.05 | 2,045 |
| After | **0** | **0** (pixel-identical) |

Below the horizon the grid and arena-edge pulses still animate; that is intentional.

### 3.3 Five arena positions: stable

![Five positions](phase2_3c_1/03-positions.jpg)

The gas giant, measured from the camera at heading 340°:

| Ship at | Before: size / bearing / elevation | After: size / bearing / elevation |
|---|---|---|
| (0, 0) | 5.46° / −19.9° / 2.46° | **5.21° / −19.0° / 1.50°** |
| (60, 0) | 4.99° / −30.7° / 2.25° | **5.21° / −19.0° / 1.50°** |
| (−60, 0) | 5.76° / −7.5° / 2.60° | **5.21° / −19.0° / 1.50°** |
| (0, 60) | 4.53° / −16.4° / 2.04° | **5.21° / −19.0° / 1.50°** |
| (0, −60) | 6.83° / −25.3° / 3.08° | **5.21° / −19.0° / 1.50°** |

After, the numbers are identical, and they are exactly the values Classic's scene places the giant
at (−19° bearing, 1.5° up). The automated check S11b repeats this over 5 positions × 4 headings on
both tiers. The largest spread is **0.0000°**.

## 4. Tests

| Suite | Before (2.3b) | After |
|---|---|---|
| Unit | 129/129 | **129/129** |
| Classic determinism (classicHash, T38) | 12/12 | **12/12**: all missions identical to the pre-2.2 baseline |
| QA | 64/65 (T25f) | **64/65** (T25f, the known date-dependent Daily-run fixture) |
| Restore | 6/7 (T25f) | **6/7** (same) |
| Offline | 6/6 | **6/6** |
| Edges | 0 failures | **0 failures** |
| Visual (Classic screenshots) | 5/5 | **5/5** |
| Vessels | 13/13 | **13/13** |
| Sortie | 34/34 | **38/38** (4 new) |
| Cockpit | 36/36 | **36/36** |
| Phone controller | 46/46 | **46/46** |

New checks (S11):
- **S11a:** the background is a baked cube map; Classic's dome, wisps and star layers are hidden;
  the low tier uses ≤ 6 MB and ≤ 100 ms.
- **S11b:** the distant bodies keep bearing, elevation and size from 5 positions × 4 headings.
- **S11c:** the sky is pixel-identical 3 s apart.
- **S11d:** a Classic page still draws its own dome, wisps, bodies and star layers on a colour
  background.

**Mission fingerprint.** The seeded autopilot (the `npm run lan` link: seed 4242, Viper) gives the
same tick-1800 hash before and after, in all four runs (cockpit on and off, landscape and
portrait), with the same 2 hits. Headless Chromium computes it as `e2e86078`, not the iPhone's
`489dca86`. Safari and Chromium use different maths libraries (`Math.sin` and similar can differ in
the last bit), so each browser has its own fingerprint, and each must stay the same before and
after. Here it did; the iPhone check is §6.

## 5. Cost

### Draw calls and triangles (arena centre)

| View | Before: calls / triangles | After: calls / triangles |
|---|---|---|
| Desktop high, cockpit off, north | 16 / 4,834 | **9 / 3,318** |
| Desktop high, cockpit off, south | 9 / 2,122 | **6 / 614** |
| Desktop high, cockpit on, north | 19 / 5,284 | **12 / 3,768** |
| Desktop high, cockpit on, south | 12 / 2,572 | **9 / 1,064** |
| Phone low, landscape, north | 16 / 4,758 | **11 / 3,246** |
| Phone low, landscape, south | 11 / 2,050 | **8 / 542** |

**Removed:** the dome (1,600 triangles over the whole screen, transparent wisps on top), two star
shells, the near star box and the wisp sprites. **Added:** one cube background (12 triangles). The
distant bodies are culled when out of view, as before.

### Memory and start-up

| | Low (iPhone tier) | Medium | High |
|---|---|---|---|
| Sky cube | 6 × 384² | 6 × 512² | 6 × 768² |
| Sky texture memory | **3.4 MB** | 6.0 MB | 13.5 MB |
| Bake at start-up (headless, software GL) | **10–18 ms** | — | 12–49 ms |
| Textures in use | 7 (was 6) | — | 9 (was 8) |

The bake runs once, while the briefing is built. Classic's dome and wisp textures stay allocated
but are never drawn (about 0.7–2.7 MB with mipmaps, depending on tier); releasing them is a small follow-up if
memory gets tight.

### Frame time: phone-sized page, low tier, seeded autopilot, about 30 s each

| Cockpit / orientation | Before: average frame (p95) | After: average frame (p95) | Fingerprint |
|---|---|---|---|
| on / landscape | 20.8 ms (33.4) | **16.8 ms (16.8)** | same |
| on / portrait | 21.0 ms (33.4) | **16.7 ms (16.8)** | same |
| off / landscape | 19.6 ms (33.4) | **16.7 ms (16.8)** | same |
| off / portrait | 19.6 ms (33.4) | **16.7 ms (16.7)** | same |

After the change, every run holds the 60 Hz frame (16.7 ms) with no slow frames at the 95th
percentile; before, at least 5% of frames took two refreshes. These are software-GL numbers on
this machine: **relative only**. The difference agrees with the discovery finding: the full-screen
transparent layers were the cost. Cockpit on and off now cost the same.

## 6. Open item: iPhone XR check (needs you)

Same procedure as Phase 2.3b:

```bash
git checkout feature/cosmic-defender-upgrade
```

```bash
npm run lan
```

On the iPhone, on the same Wi-Fi, open the printed **ON** and **OFF** links in Safari. For each
orientation run OFF, ON, ON, OFF: tap **RUN 60 s TEST**, tap **LAUNCH**, wait for the RESULT, then
copy the JSON.

What to check:
1. Every result shows `"check"` hash **`489dca86`**. This proves the mission is unchanged on Safari.
2. The average stays at about **59.7–59.8 fps** in both orientations, cockpit on and off (the
   baseline).
3. Turn a full circle by hand: no seam due west, the gas giant and moon stay put, and the sky looks
   the same after a minute.

If the hash differs or the frame rate drops, send me the JSON and I will investigate before 2.3c-2.

## 7. Notes for later phases

- **Fog:** Sortie fog still fades distant objects towards Classic's blue-grey (`060c18`), which is
  slightly lighter than the new sky. Distant rocks therefore read as faint blue silhouettes. Baked
  aerial perspective (from the discovery) replaces this in 2.3c-4. Lighting stays as it was until
  2.3c-2, including the teal arena light you asked to remove there.
- The gas giant and moon are the existing Classic bodies, carried by the new backdrop. In 2.3c-3
  the ocean-world horizon and the half-phase moon replace them; the backdrop layer they need
  already exists.
- `docs/phase2_3c_1/measurements.json` holds all raw numbers, before and after.

## 8. Commit

One local commit on `feature/cosmic-defender-upgrade`. Not pushed or deployed; `main` unchanged at
`f5b30f2`.
