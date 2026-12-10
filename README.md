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

| Input | Move | Fire | Other |
|-------|------|------|-------|
| Keyboard | WASD / arrows | Space | P / Esc pause · ? guide · M music |
| Mouse | cursor steers | click / hold | — |
| Touch | touch position steers | tap | — |
| Gamepad | left stick / D-pad | A, RB or RT (hold) | Start pause · Back guide |

## Project layout

```
index.html            markup for every screen (no inline script)
src/main.js           entry point
src/core/             state, storage (cd_v3), GameClock, Pool, utils
src/data/             ships, enemies, power-ups, upgrades, achievements
src/input/            InputManager + keyboard, mouse, touch, gamepad, remote sources
src/render/           scene, ship meshes, pooled entities, particles, LightPool
src/game/             player, weapons, enemies, power-ups, waves, scoring, lifecycle, loop
src/ui/               screens, ship select, HUD, overlays, data-action wiring
src/audio/            procedural WebAudio music and SFX
src/debug/qaHook.js   window.__CD__ hook used by the QA suite
tests/unit/           node:test unit tests (npm test)
tests/e2e/qa.mjs      Playwright QA suite (npm run qa / npm run qa:legacy)
tests/e2e/responsive.mjs  T20 responsive-layout check; known issues in responsive-baseline.json
docs/                 Phase 0 checklist, test plan, QA report, Phase 1 stabilisation list
```

### Architecture notes
- **InputManager** (`src/input/InputManager.js`) turns every device into one `ControlState`
  per player slot. The game reads only that state. Sources are bound to slots, so local co-op or a
  second phone controller needs no changes to gameplay code. `RemoteSource` and
  `remoteProtocol.js` define the 8-byte packet the Phase 2 phone controller will send.
- **GameClock** (`src/core/clock.js`) only advances during live gameplay. Gameplay timers are
  scheduled on it, so pause really pauses and restarting drops pending timers.
- **Pooling** (`src/core/pool.js`, `src/render/entities.js`, `src/render/fx.js`): bullets,
  enemies, power-ups and particles are reused on shared geometry. **LightPool**
  (`src/render/lights.js`) keeps a fixed set of 12 lights, so the shader set never changes.

## Testing

```bash
npm test                 # unit tests
npm run qa               # builds, serves dist/ and runs the browser QA suite
npm run qa:legacy        # same suite against the original single-file game (commit f5b30f2)
npm run qa:responsive    # T20 only: responsive layout at 15 viewports vs the known-issue baseline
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

No environment variables are needed. The Phase 2 controller relay (Cloudflare) is not configured yet.
