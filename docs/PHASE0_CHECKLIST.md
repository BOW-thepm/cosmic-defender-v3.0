# Phase 0 — Foundation Migration Checklist

Branch: `feature/cosmic-defender-upgrade` only. `main` is never touched.
Goal: the same game, on a better foundation. No gameplay, balance, layout or visual changes
unless listed under "Intentional deviations" below.

## Guard rails
- [x] All seven ships, stats and unlock rules (wave 5 / 500 kills / wave 10 / 1000 kills) unchanged
- [x] Waves (8 enemies on wave 1, then `6 + wave*3`), boss every 5th wave (`20 + wave*2` HP) unchanged
- [x] Power-ups (5 types, 22% drop, boss always drops), combos (×8 cap, 3 s timer), scoring formulas unchanged
- [x] 10-round clip + 1.8 s reload unchanged
- [x] Procedural WebAudio music and SFX unchanged
- [x] `localStorage` key `cd_v3` and its fields read/written exactly as before; no reset, no new required fields
- [x] Visual identity (CSS, fonts, colours, meshes, lighting look) unchanged
- [x] Only dependencies added: `three@0.128.0` (same version the CDN served) and `vite` (dev)

## Stage 1 — Tooling and QA harness
- [x] `package.json` (scripts: `dev`, `build`, `preview`, `test`, `qa`)
- [x] `vite.config.js`, `vercel.json`, `.gitignore`
- [x] Playwright QA script with two adapters: legacy single-file build and new modular build
- [x] Run the QA suite against the original game and record the baseline

## Stage 2 — Faithful module port
- [x] CSS moved verbatim to `src/styles/main.css`
- [x] Data tables to `src/data/` (ships, achievements, upgrades, enemies, power-ups)
- [x] Storage (`cd_v3`), utils, audio, UI screens, ship select, HUD, game systems to modules
- [x] Three.js imported from npm (bundled), CDN `<script>` removed
- [x] Inline `onclick` handlers replaced by `data-action` + one delegated listener
- [x] `window.__CD__` read/drive hook for automated QA

## Stage 3 — Game clock
- [x] `GameClock` advances only while gameplay is live (not paused / guide / level-up / game over)
- [x] Gameplay timers (level-up delay, boss warning, boss spawn) scheduled on the game clock and cancelled on quit/restart
- [x] Fire cooldown, enemy sine motion and ship bob use game time

## Stage 4 — Pooling, shared resources, disposal
- [x] Shared geometry/material cache
- [x] Pools: player bullets, enemy bullets, particles (explosion/trail/flash/ring), enemies, power-ups, boss
- [x] Fixed-size `LightPool` replaces per-object `PointLight`s (constant shader-program count)
- [x] Player ship meshes cached per ship; nothing is created per frame once warm
- [x] Ship select: 2 shared renderers instead of 8 short-lived WebGL contexts

## Stage 5 — InputManager
- [x] Per-player `ControlState` (`move`, `steer`, `fireHeld`, `fireTaps`) — slot 0 now, slot 1 ready for co-op
- [x] Sources: keyboard, mouse, touch, Gamepad API, remote (packet decoder for the future phone controller)
- [x] Actions (pause, guide, music) emitted as events
- [x] Held fire keeps the original 55 ms repeat semantics

## Stage 6 — HUD
- [x] Element references cached; DOM written only when a value changes
- [x] Radar dots and power-up timers reuse elements instead of rebuilding every frame

## Stage 7 — Verification and delivery
- [x] Unit tests (`npm test`) and QA suite (`npm run qa`) pass against the new build
- [x] Baseline vs new comparison recorded in `docs/QA_REPORT.md`
- [x] README with dev/build/Vercel instructions
- [x] Push to `feature/cosmic-defender-upgrade`
- [x] T20 responsive-layout check (15 viewports) with known pre-existing defects recorded in `tests/e2e/responsive-baseline.json`

## Intentional deviations (resource fixes only)
- Launching from ship select after a game over clears the previous run's leftover objects (they used to stay in the scene).
- An enemy hit twice within 120 ms no longer keeps its hit-flash glow permanently.
- Ship-select list thumbnails animate (they froze after ~50 ms before because the detail viewer tore them down).
- Gameplay timers pause with the game (previously a boss could spawn, or the level-up panel open, while paused).
- Held keys are released when the window loses focus (prevents stuck movement).

## Explicitly NOT in Phase 0 (deferred to Phase 1)
Bug fixes that change game rules or layout: UNTOUCHABLE awarded at start, guide → pause soft-lock,
Nova deleting bosses, PIERCING double-hit, kills lost on quit, HUD overlap, portrait camera bounds,
contrast, bloom. These stay as-is so Phase 0 remains functionally equivalent.

The full list, with acceptance criteria, is in `docs/PHASE1_STABILISATION.md` (including the
enemy-parking issue that can make a wave unwinnable).
