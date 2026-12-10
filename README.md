# Cosmic Defender

Browser space shooter built on Three.js. Seven ships, wave-based combat, bosses every fifth
wave, power-ups, combos, medals and local high scores. Progress is saved in `localStorage`
under `cd_v3`.

## Quick start

```bash
npm install
npm run dev        # http://localhost:5173
npm run build      # production build in dist/
npm run preview    # serve dist/ at http://localhost:4173
```

Node 20.19+ is required (Vite 8).

## Controls

| Input | Move | Fire | EMP burst (special) | Heavy bolt (secondary) | Other |
|-------|------|------|---------------------|------------------------|-------|
| Keyboard | WASD / arrows | Space (hold) | E or Shift | Q | P / Esc pause · ? guide · M music |
| Mouse | cursor steers | left button (hold) | — | right button | — |
| Touch (phones, tablets) | virtual joystick, left half of the screen | FIRE button (hold) | EMP button | BOLT button | ⏸ pause (pause menu: guide, settings, music, quit) |
| Gamepad | left stick / D-pad | A, RB or RT (hold) | Y | X or LB | Start pause · Back guide |

- **EMP burst** charges from kills (+10 per kill, +40 per boss, slowly over time). At full charge it
  damages every enemy near the ship and clears enemy bullets.
- **Heavy bolt** costs 30 energy and has a short cooldown. It deals 3× damage and pierces.
- **Settings** (⚙ on the main menu and in the pause menu): touch controls Auto/On/Off, joystick or
  drag-to-steer, and steering sensitivity (0.5×–2×). Settings are saved inside `cd_v3`, next to
  your progress.
- On touch screens the joystick appears where your left thumb lands. Drag-to-steer is the optional
  alternative: the ship follows your finger's movement anywhere on the screen outside the buttons.
- The ship always stays fully on screen and out from under the HUD and the touch buttons.

## Main menu

The command centre shows the selected ship on a launch pad over the live starfield, your pilot
profile (high score, rank from lifetime kills, best wave, kills, medals, ships unlocked and the next
unlock) and the daily challenge (rules, status, reset countdown, today's result). **LAUNCH MISSION**
flies the ship last chosen in the **HANGAR**; RECORDS, MEDALS, HOW TO PLAY and ⚙ SETTINGS are one tap
away. The menu stores two extra fields in `cd_v3` (`lastShip`, `dailyLast`); nothing else changes.

## Project layout

```
index.html            markup for every screen (no inline script)
src/main.js           entry point
src/core/             state (SessionState), storage (cd_v3), Pool, offline (service worker), utils
src/sim/              fixed 60 Hz time, seeded RNG, named timers, tick input, snapshot/restore
src/data/             ships, enemies, power-ups, upgrades, achievements
src/input/            InputManager + keyboard, mouse, touch controls, gamepad, remote sources
src/render/           scene, ship meshes, pooled entities, presentation sync, particles, LightPool
src/game/             player, weapons, enemies, power-ups, waves, scoring, lifecycle, loop, restore
src/ui/               screens, ship select, HUD, overlays, data-action wiring
src/audio/            procedural WebAudio music and SFX
src/debug/qaHook.js   window.__CD__ hook used by the QA suite
tests/unit/           node:test unit tests (npm test)
tests/e2e/qa.mjs      Playwright QA suite (npm run qa / npm run qa:legacy)
tests/e2e/responsive.mjs  T20 responsive-layout check at 15 viewports (no known-issue baseline)
tests/e2e/restore.mjs     T25 Phase 2.0 restore fixtures F1–F6
tests/e2e/offline.mjs     T26 offline cache: offline start, safe updates, eviction
tests/e2e/edges.mjs       T28 ship at the 4 edges and 4 corners: keyboard, joystick, drag
tests/e2e/phone.mjs       T29–T35 phone controller: pairing, security, input, disconnects, latency
src/net/              phone controller: pairing (AKE), identity keys, WebRTC link, relay client
src/controller/       the phone controller page (controller.html)
relay/                Cloudflare Worker + Durable Objects relay (local development only so far)
build/                Vite plugin that generates dist/sw.js (service worker)
docs/                 Phase 0 and Phase 1 checklists, test plan, QA reports, results and screenshots
```

### Architecture notes
- **InputManager** (`src/input/InputManager.js`) turns every device into one `ControlState`
  per player slot. The game reads only that state. Sources are bound to slots, so local co-op or a
  second phone controller needs no changes to gameplay code. `RemoteSource` and
  `remoteProtocol.js` define the 8-byte packet the Phase 2 phone controller will send.
- **Session core (Phase 2.0).** All gameplay state is plain, serialisable data in `G`
  (`src/core/state.js`): entities are records with a stable `id` and a `pos` vector, never meshes.
  `step()` (`src/game/loop.js`) advances it in fixed 1/60 s ticks from one `TickInput`; the render
  loop runs 0–5 ticks per frame (excess time is dropped) and interpolates for 90/120 Hz screens.
  Gameplay randomness uses a seeded generator in the state (`src/sim/rng.js`), delays are named
  timers on tick time (`src/sim/timers.js`), and `snapshot()` / `restore()`
  (`src/sim/snapshot.js`, `src/game/restore.js`) move a mission in progress between pages.
- **Presentation** (`src/render/present.js`) keeps one pooled mesh per entity id and copies
  positions across each frame. Particles, hit flashes, the engine trail and audio are cosmetic.
- **Offline cache** (`build/swPlugin.js`, `build/sw-template.js`, `src/core/offline.js`): after
  one online visit the game starts offline. Only the build's own files are cached; updates
  install atomically in the background and are applied at the next start, never mid-mission.
- **Phone controller (Phase 2.1)** (`src/net/`, `src/controller/`, `relay/`): a phone pairs by QR
  or typed code (authenticated key exchange with a check number), then sends 8-byte input packets
  over a WebRTC DataChannel, or authenticated relay frames as a fallback. The desktop stays the only
  simulation; the phone has no game state. See `docs/PHASE2_1_PLAN.md` and `docs/PHASE2_1_REPORT.md`.
- **Pooling** (`src/core/pool.js`, `src/render/entities.js`, `src/render/fx.js`): bullets,
  enemies, power-ups and particles are reused on shared geometry. **LightPool**
  (`src/render/lights.js`) keeps a fixed set of 12 lights, so the shader set never changes.

## Testing

```bash
npm test                 # unit tests
npm run qa               # builds, serves dist/ and runs the browser QA suite
npm run qa:legacy        # same suite against the original single-file game (commit f5b30f2)
npm run qa:responsive    # T20 only: responsive layout at 15 viewports; any defect fails
node tests/e2e/restore.mjs   # T25 only, against an existing dist/ (npm run build first)
node tests/e2e/offline.mjs   # T26 only, against an existing dist/
node tests/e2e/edges.mjs     # T28 only, against an existing dist/ (or a dist folder given as argument)
node tests/e2e/phone.mjs     # T29–T35 phone controller; starts the relay locally (cd relay && npm install first)
cd relay && npm test         # relay protocol tests against wrangler dev
```

The QA suite needs the `playwright` package and a Chromium build available on the machine
(`npm i -g playwright && npx playwright install chromium`). Results and screenshots go to
`tests/e2e/artifacts/` (git-ignored).

## Deploying to Vercel

`vercel.json` pins the Vite preset, `npm ci`, `npm run build` and the `dist` output, and gives
hashed assets long-lived cache headers.

1. In Vercel, **Add New → Project** and import `BOW-thepm/cosmic-defender-v3.0`
   (or open the existing project).
2. The settings come from `vercel.json`: framework *Vite*, build `npm run build`, output `dist`.
   Set **Node.js Version** to 22.x (or newer) under *Settings → Build and Deployment*.
3. **Production branch stays `main`.** Every push to `feature/cosmic-defender-upgrade` creates a
   **Preview deployment** with its own URL. Production is unaffected until the branch is merged.
4. CLI alternative: `npm i -g vercel`, then `vercel` (preview) from the project root.
   `vercel --prod` only when you are ready to promote.

No environment variables are needed. The phone controller (Phase 2.1) needs a relay address at build time (`VITE_RELAY_URL`); without one the feature shows "Not available in this build" and the game is unchanged. The relay (Cloudflare) has not been deployed yet.
