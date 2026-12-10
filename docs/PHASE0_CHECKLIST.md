# Phase 0 — Foundation Migration Checklist

Branch: `feature/cosmic-defender-upgrade` only. `main` is never touched.
Goal: the same game, on a better foundation. No gameplay, balance, layout or visual changes
unless listed under "Intentional deviations" below.

## Guard rails
- [ ] All seven ships, stats and unlock rules (wave 5 / 500 kills / wave 10 / 1000 kills) unchanged
- [ ] Waves (8 enemies on wave 1, then `6 + wave*3`), boss every 5th wave (`20 + wave*2` HP) unchanged
- [ ] Power-ups (5 types, 22% drop, boss always drops), combos (×8 cap, 3 s timer), scoring formulas unchanged
- [ ] 10-round clip + 1.8 s reload unchanged
- [ ] Procedural WebAudio music and SFX unchanged
- [ ] `localStorage` key `cd_v3` and its fields read/written exactly as before; no reset, no new required fields
- [ ] Visual identity (CSS, fonts, colours, meshes, lighting look) unchanged
- [ ] Only dependencies added: `three@0.128.0` (same version the CDN served) and `vite` (dev)

## Stage 1 — Tooling and QA harness
- [ ] `package.json` (scripts: `dev`, `build`, `preview`, `test`, `qa`)
- [ ] `vite.config.js`, `vercel.json`, `.gitignore`
- [ ] Playwright QA script with two adapters: legacy single-file build and new modular build
- [ ] Run the QA suite against the original game and record the baseline

## Stage 2 — Faithful module port
- [ ] CSS moved verbatim to `src/styles/main.css`
- [ ] Data tables to `src/data/` (ships, achievements, upgrades, enemies, power-ups)
- [ ] Storage (`cd_v3`), utils, audio, UI screens, ship select, HUD, game systems to modules
- [ ] Three.js imported from npm (bundled), CDN `<script>` removed
- [ ] Inline `onclick` handlers replaced by `data-action` + one delegated listener
- [ ] `window.__CD__` read/drive hook for automated QA

## Stage 3 — Game clock
- [ ] `GameClock` advances only while gameplay is live (not paused / guide / level-up / game over)
- [ ] Gameplay timers (level-up delay, boss warning, boss spawn) scheduled on the game clock and cancelled on quit/restart
- [ ] Fire cooldown, enemy sine motion and ship bob use game time

## Stage 4 — Pooling, shared resources, disposal
- [ ] Shared geometry/material cache
- [ ] Pools: player bullets, enemy bullets, particles (explosion/trail/flash/ring), enemies, power-ups, boss
- [ ] Fixed-size `LightPool` replaces per-object `PointLight`s (constant shader-program count)
- [ ] Player ship meshes cached per ship; nothing is created per frame once warm
- [ ] Ship select: 2 shared renderers instead of 8 short-lived WebGL contexts

## Stage 5 — InputManager
- [ ] Per-player `ControlState` (`move`, `steer`, `fireHeld`, `fireTaps`) — slot 0 now, slot 1 ready for co-op
- [ ] Sources: keyboard, mouse, touch, Gamepad API, remote (packet decoder for the future phone controller)
- [ ] Actions (pause, guide, music) emitted as events
- [ ] Held fire keeps the original 55 ms repeat semantics

## Stage 6 — HUD
- [ ] Element references cached; DOM written only when a value changes
- [ ] Radar dots and power-up timers reuse elements instead of rebuilding every frame

## Stage 7 — Verification and delivery
- [ ] Unit tests (`npm test`) and QA suite (`npm run qa`) pass against the new build
- [ ] Baseline vs new comparison recorded in `docs/QA_REPORT.md`
- [ ] README with dev/build/Vercel instructions
- [ ] Push to `feature/cosmic-defender-upgrade`

## Intentional deviations (resource fixes only)
- Ship-select list thumbnails animate (they froze after ~50 ms before because the detail viewer tore them down).
- Gameplay timers pause with the game (previously a boss could spawn, or the level-up panel open, while paused).
- Held keys are released when the window loses focus (prevents stuck movement).

## Explicitly NOT in Phase 0 (deferred to Phase 1)
Bug fixes that change game rules or layout: UNTOUCHABLE awarded at start, guide → pause soft-lock,
Nova deleting bosses, PIERCING double-hit, kills lost on quit, HUD overlap, portrait camera bounds,
contrast, bloom. These stay as-is so Phase 0 remains functionally equivalent.
