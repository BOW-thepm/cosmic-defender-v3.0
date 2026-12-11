# Visual identity — Cinematic Galactic Warfare

Branch `feature/cosmic-defender-upgrade`, from baseline `c141309` (relay smoke test `9a767e4` on top).
`main` stays at `f5b30f2`. Nothing was deployed.

A visual transformation only: the engine (three.js r128), session state, simulation, scoring,
progression, controls, phone-controller protocol, pairing and relay are unchanged. Gameplay
colours in the data files (`SHIPS`, `ET`, `PUS`) are untouched; the render layer maps them to the
palette (`src/render/theme.js`).

## Direction

| | |
|---|---|
| Palette | deep-space navy `#03070f / #07101e / #0c1a2e`, gunmetal `--gun-900…500`, steel `#8b98a6 / #a9b6c3 / #dbe4ec`, tactical teal `#2fbfae`, ice cyan `#9fe6ff`, restrained amber `#f0a94a`, enemy red `#ff5a4f` |
| Type | Saira Condensed (display) and Barlow Semi Condensed (text); HUD numerals tabular |
| Surfaces | flat chamfered gunmetal panels, one teal or amber index line, no glow, no scan lines |
| Primary action | one amber button per screen (LAUNCH MISSION, START DAILY, PLAY AGAIN) |
| 3D | metal hulls (PBR, flat-shaded facets, shared procedural environment map), engine flares, livery accents per ship |

## Screenshots (`docs/visual/`)

| Area | Files |
|---|---|
| Main menu | `desktop-menu.jpg`, `laptop-menu.jpg`, `phone-menu.jpg`, `phoneland-menu.jpg` |
| Gameplay | `desktop-gameplay.jpg`, `desktop-explosions.jpg`, `desktop-boss.jpg`, `desktop-boss-warning.jpg` |
| Ship selection and spacecraft | `desktop-hangar.jpg`, `desktop-hangar-ship2.jpg`, `desktop-hangar-ship3.jpg`, `spacecraft-gallery.jpg` (7 player ships, drone, fighter, bomber, boss) |
| Mobile | `phone-menu.jpg`, `phone-gameplay.jpg`, `phone-hangar.jpg`, `phone-boss.jpg`, `phoneland-*.jpg` |
| Supporting screens | `desktop-briefing.jpg`, `desktop-pause.jpg`, `desktop-levelup.jpg`, `desktop-settings.jpg`, `desktop-gameover.jpg`, `desktop-records.jpg`, `desktop-medals.jpg` |

The full set (every screen at 1920×1080, 1280×800, 390×844 @2x and 844×390 @2x) is produced by
`node tests/e2e/visual.mjs <label> --fonts=real` into `tests/e2e/artifacts/visual/<label>/`.

## New and modified assets

All 3D assets and textures are procedural and generated at run time; no image, model or font file
is added to the bundle. Fonts are loaded from Google Fonts (already allowed by the CSP).

**New**
- `src/render/theme.js` — palette, `tone()` mapping of gameplay colours, ship/enemy/boss liveries, shared 64 px procedural environment map, glow sprite, reduced-motion helper.
- `src/render/meshes/kit.js` — mesh kit: hull/glass/glow buckets merged into one geometry each (vertex colours), mirrored pairs, engine flares as one Points object.
- `src/render/meshes/enemies.js` — drone, fighter, bomber and the boss dreadnought (with its slow command ring).
- `src/render/quality.js` — quality tiers (high / medium / low) and the adaptive-resolution governor.
- `tests/e2e/visual.mjs` (T37) — screenshot capture and visual regression checks.
- `tests/unit/quality.test.js` — tiers, governor, palette mapping, liveries.

**Rewritten / modified**
- `src/render/meshes/ships.js` — seven distinct player silhouettes (Viper, Titan, Phantom, Nova, Wraith, Zeus, Seraph).
- `src/render/scene.js` — lighting rig (hemisphere, warm key, teal rim), nebula sky dome, distant horizon bodies (ringed gas giant, small moon) with horizon haze, nebula wisps, three star layers, streaming dust, shader grid, quality and governor wiring.
- `src/render/fx.js` — fireball, sparks, hull debris, shock ring, engine trail, shield shimmer; shader warm-up.
- `src/render/entities.js`, `src/render/present.js` — new bolts, enemy and power-up looks; enemies face the player and bank; permanent engine-glow light; start-up shader warm-up.
- `src/styles/main.css`, `src/styles/menu.css`, `src/styles/phone.css`, `index.html`, `controller.html` — tokens, type, logo (SVG insignia and two-tone wordmark), menu, hangar, HUD, overlays, transitions, game over, touch controls.
- `src/ui/hud.js`, `overlays.js`, `screens.js`, `shipSelect.js`, `menuShowcase.js`, `src/game/waves.js` (wave banner DOM only) — palette colours, hangar lighting, thumbnail scheduling.
- `src/main.js` — runs the shader warm-up at the end of start-up.

## Deep-space environment

The large foreground planet is gone from every camera (gameplay, menu, hangar background). In its place:
- **Layered starfield**: far shell, a sparse bright layer and the mid layer, plus streaming dust; counts scale with the tier.
- **Nebula depth**: the sky dome, plus faint additive wisps low on the horizon (4 on high, 3 on medium, 2 on low).
- **Horizon bodies**: a ringed gas giant (2.6° radius, left of centre) and a small moon (0.85°, right), both ~300 units away and sitting just above the horizon line. Below the camera's eye line they fade into a horizon haze, so they never overlap the grid or the combat area.
- They stay above the grid's far fade and clear of the HUD and screen centre at 1920×1080, 390×844 and 844×390 (`desktop-gameplay.jpg`, `phone-gameplay.jpg`, `phoneland-gameplay.jpg`).
- Cost: 3 draw calls for the giant, ring and moon, up to 4 wisp sprites and ~2.8k triangles; no extra lights, and no new texture above 256 px.

## Performance

| Measure | Before | After |
|---|---|---|
| Gameplay draw calls (T37, all views) | 30–120 | 43–105 (36–91 in the run before the planet change) |
| Triangles in view | ~1k–3.6k | 5.9k–9.0k (budget 160k) |
| Scene lights | ≤ 16 | ≤ 16 (fixed: light count never changes) |
| Particles at peak (explosions) | ≤ 97 | ≤ 71 |
| Shader programs during play (T17) | stable | 20, stable over 20 s of fire |
| Geometry growth over 20 s of fire (T17) | ≤ 5 | 3 |
| JS + CSS, gzip | 195.7 KB | 210.1 KB (+14.4 KB) |
| Saturated-neon share of a gameplay frame | 0.3–0.99 % | 0–0.06 % |

Safeguards added:
- **Quality tiers** chosen from the device (touch, CPU cores, memory, Data Saver, `?quality=`): high (pixel ratio ≤ 2), medium (≤ 1.75, phones), low (≤ 1.25, no MSAA). Stars, dust, particle counts and the nebula texture (1024 / 768 / 512 px) scale with the tier.
- **Adaptive resolution**: after ~3 s of slow frames the render scale drops by 0.25, down to 0.6 on a 1× screen; it climbs back after ~8 s of headroom. A forced tier keeps resolution fixed.
- **No shader compiles mid-game**: every mission shader (enemies, bolts, power-ups, particles, shield, the selected ship) compiles at start-up, and the engine-glow light is permanent so a ship appearing never changes the light count. Mission start in software rendering went from a 952 ms stall to ~330–390 ms.
- **Hangar**: thumbnails all turn but only two are redrawn per frame (two renders instead of seven); with reduced motion they rest and are drawn once. Under load the hangar frame time matches the original build (~70 ms in software rendering).
- **Reduced motion**: background drift, grid scroll and dust stop; sparks and debris travel less; pulsing titles are removed.

## Tests

| Suite | Result |
|---|---|
| `npm test` (unit) | 69 / 69 |
| `node tests/e2e/qa.mjs build` (incl. T17 memory, T20 responsive at 15 viewports, T24 menu, T26 offline) | 65 / 65 |
| `node tests/e2e/phone.mjs` (pairing, phone controller, relay down) | 46 / 46 |
| `node tests/e2e/restore.mjs` | 7 / 7 |
| `node tests/e2e/offline.mjs` | 6 / 6 |
| `node tests/e2e/edges.mjs` | pass (56 / 56 positions per check) |
| `node tests/e2e/visual.mjs final --fonts=real` (T37a–e) | 5 / 5 |

T37 checks: no page errors in any captured state; the gameplay canvas is drawn with the ship and
enemies; scene budgets (lights ≤ 16, draw calls ≤ 260, triangles ≤ 160k, particles ≤ 400);
saturated neon ≤ 6 % of a gameplay frame; text contrast ≥ 4.5:1 on every captured screen.

Regressions found and fixed during verification: identity type sizes overriding the compact-screen
rules (menu, hangar and HUD overflow, T20); a shader recompile stall at mission start (T35b); a
slow hangar under load (T20b); static thumbnails (T03b, restored).

## Outstanding

- The phone-controller page received the new fonts and colours only; its layout is unchanged (the controller protocol was out of scope).
- Fonts come from Google Fonts. On a first offline visit the fallback face is used; every layout check (T20) runs with fonts blocked, so layouts hold, but the look is plainer.
- Slow devices may render below native resolution (down to 0.6×) by design.
- Enemies are small at their spawn distance; they read as red silhouettes until they close in.
- Mission start still costs ~0.3–0.4 s in software rendering (texture uploads); on GPUs it is short.
- Pending from Phase 2.1: the iPhone retest of the phone controller. Phase 2.2 has not been started.

## Commits

| Commit | Stage |
|---|---|
| `2b37aec` | Spacecraft, enemies, boss, environment and effects |
| `c05b32b` | Tokens, typography, logo, menu, hangar, HUD and screens |
| `aad83ae` | Compact HUD, menu and hangar sizing on small screens |
| `1127e2a` | Hangar compact header, subtitles, quote and tags |
| `583843f` | Compact sizes keep T20 budgets with fallback fonts |
| `9e7c91d` | No shader stalls at mission start; lighter hangar; dynamic resolution |
| `9298fe0` | Thumbnails all turn (two redrawn per frame); start-up warm-up |
| `800302a` | Planet as a small horizon arc (superseded) |
| `98058cd` | Foreground planet removed; distant deep-space horizon |
| (this report) | Screenshots and report |
