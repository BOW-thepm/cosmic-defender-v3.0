# Phase 2.2b — First playable Sortie prototype

Branch: `feature/cosmic-defender-upgrade` (from `e960a47`). `main` untouched (`f5b30f2`). No deploy, no paid services.

## 1. Scope confirmed before implementation

Inputs reviewed: `docs/PHASE2_2_GAMEPLAY_ASSESSMENT.md` (Approach A: 2.5D combat plane, new mode, Classic untouched),
`docs/PHASE2_2A_REPORT.md` (frame conventions, flight, swept collision, bolts, snapshot v2, T38 Classic hash guard),
and the branch log (`e960a47` … `63c807e`).

The request was cut off after "Different flight…"; this phase reads it as **different flight speeds and manoeuvres**
(throttle levels, hard turns, reversing, arena-edge flying), and tests those.

### 1.1 Access (hidden, development/preview only)

* `?sortie=1` starts Sortie **only** in builds where the compile-time flag `__SORTIE__` is true:
  the Vite dev server, a build with `VITE_SORTIE=1`, or a Vercel *preview* build (`VERCEL_ENV=preview`).
  A production build (`npm run build`, Vercel production) folds the flag to `false`, so the dynamic
  `import('./sortie/boot.js')` and every Sortie module are dropped from the bundle (checked on `dist/`).
* No menu entry. Without the parameter the page is Classic, exactly as before.

### 1.2 Files

New (all Sortie-only, loaded by the guarded dynamic import):

| File | Role |
|---|---|
| `src/sim/sortie/mission.js` | Sortie tick: flight, weapons, EMP/heavy bolt, enemy AI, enemy fire, damage, waves, scoring. Deterministic, no DOM. |
| `src/sim/sortie/events.js` | Cosmetic event queue (hits, kills, damage direction, muzzle) from the tick to presentation. Not state. |
| `src/sortie/boot.js` | Entry: page set-up, briefing, start/restart/exit, pause-panel interception, QA hook additions. |
| `src/sortie/present.js` | Meshes (existing pools), cockpit camera, interpolation, effects. |
| `src/sortie/cockpit.js` + `cockpit.css` | Cockpit HUD: canopy, reticle, lead marker, target brackets, threat arrows, radar, instruments, debrief. |
| `src/sortie/environment.js` | Fixed-world polar grid, arena boundary ring, camera-wrapped dust, full-sphere stars, landmark rocks. |
| `tests/e2e/sortie.mjs` | Prototype E2E: keyboard/mouse, phone controller (local relay), viewports, flight variations, determinism, v2 restore, bundle check. |

Changed (small, guarded; Classic paths byte-for-byte equivalent when `G.sortie` is null — T38 proves it):

| File | Change |
|---|---|
| `src/main.js` | Guarded dynamic import for `?sortie=1`. |
| `vite.config.js` | `define.__SORTIE__` (true in dev / `VITE_SORTIE=1` / Vercel preview). |
| `src/game/loop.js` | `modeHooks` (`step`, `capture`, `render`): used only when set **and** `G.sortie` is set. |
| `src/render/scene.js` | `setClassicEnvironment(on)`: hides the scrolling grid and z-streaming dust (Sortie only calls it). |
| `src/render/sortieCamera.js` | `cockpitPose()` (first-person eye on the bolt plane's vertical). |
| `src/sim/sortie/flight.js` | `sortieControls()`: cruise throttle and mouse steering with a dead zone (2.2a `controlsFromInput` unchanged). |
| `tests/unit/sortie.test.js` | 2.2a invisibility test becomes "reachable only through the guarded dynamic import"; cockpit aim tests. |

Not changed: Classic gameplay modules, records/LS keys (`cd_v3` untouched; Sortie writes **nothing** to storage),
phone protocol, pairing, relay, `restore.js` (Classic still refuses Sortie snapshots; Sortie restores through its own path),
offline/service worker.

## 2. What was built

### 2.1 Opening it

| Where | How |
|---|---|
| Dev server | `npm run dev`, then `http://localhost:5173/?sortie=1` |
| Preview build | `VITE_SORTIE=1 npm run build && npm run preview`, then `/?sortie=1` |
| Vercel preview deployment of this branch | `/?sortie=1` (the build sees `VERCEL_ENV=preview`) |
| Production build / Vercel production | Not available: `?sortie=1` is ignored and no Sortie code is shipped |

Optional test parameters: `&seed=N` (reproducible mission), `&ship=viper|titan|…` or an index (otherwise the Hangar choice).
The page opens on a briefing (controls for every device); **LAUNCH**, Enter, Space or any FIRE (mouse, gamepad, touch, paired phone) starts.
**CLASSIC** / **EXIT SORTIE** (pause panel) reload the page without the parameter.

### 2.2 Flight (first-person, free 360°)

* Cockpit camera on the ship's centre line, 0.7 u above the combat plane, looking along the heading; the hull is not drawn
  (the canopy frame is). Field of view ≈ 92° across on wide screens, 55–100° vertically on tall ones (`cockpitFov`).
* **Turn**: A/D, ←/→, gamepad/touch/phone stick x, or the mouse cursor left/right of centre (12 % dead zone, full rate at 60 %).
  The input eases in at 10/s. Turn rate from the dossier's agility: **1.2 + 1.6 × ag/100 rad/s** (Viper 147°/s, Titan 96°/s,
  Phantom 159°/s) — reduced from the 2.2a value (200°/s for the Viper was too twitchy to aim from the cockpit).
* **Throttle around a cruise speed**: stick centred = 45 % (a spacecraft keeps flying), full forward = top speed (Classic's
  `mv × 9` u/s), full back brakes into reverse (−25 %). Momentum eases at 4/s.
* A gentle cosmetic roll into turns and a small shake on hits; the reticle is projected through the rolled camera, so it stays exact.
* Arena: soft push from r 60, hard limit r 68, marked by a glowing band on the grid and beacons on the plane.

### 2.3 Combat

* **Bolts fly exactly along the reticle line** (2.2a frame): no inherited ship velocity, 40 u/s, 60 u range, dual cannons for Nova/Zeus.
  Classic's clip (10), 1.8 s reload, fire cooldown, energy cost, EMP (kills/time charge, r 22) and heavy bolt (Q / right click / BOLT) are kept.
* **Swept collision** in the target's moving frame, against hit circles sized to the drawn craft. Craft are drawn 1.6 × their
  Classic size in the cockpit so they read at range, and their hit circles grow with them (`ENEMY_SCALE`, `enemyRadius`).
* **Enemies from every direction**: each spawns 40–52 u from the player at any bearing (the very first contact of a Sortie
  comes from ahead), from the Sortie spawn stream. Flight per type (drone 10.5 u/s & 2.3 rad/s, fighter 8.5 & 1.8, bomber 6.2 & 1.25),
  attack runs from a flank angle, break-off turns after passing within 7 u, then another pass; aimed fire (with lead, ±0.1 rad spread)
  only within 38 u and a 0.35 rad nose cone; ramming costs contact damage.
* **Waves**: 4 + 2·wave hostiles (≤ 24), up to 2 + wave at once (≤ 7), wave-clear bonus `wave × 60`, 3 s break. No boss and
  no level-up choice in this prototype.
* **Damage**: the shield takes 72 % of each hit; what it cannot absorb reaches the hull; recharge waits 2.5 s after a hit (§4, F-2.2b-1).
* Destroyed → debrief (score, wave, kills, accuracy, best combo, time) with FLY AGAIN / EXIT TO CLASSIC.

### 2.4 Cockpit HUD foundation

| Element | What it tells the pilot |
|---|---|
| Canopy frame, bow, side panes | You are inside the ship; tinted by the ship's livery accent |
| Reticle | Where bolts go. Turns **amber with rotating ticks** exactly when the centre bolt's path crosses a target's hit circle |
| Target brackets | Every enemy in view, sized by distance, hit-point pips for tougher craft; the designated target shows its range |
| Lead diamond | Where to put the reticle to hit the designated (nearest, ahead) target while it moves |
| Threat arrows | Enemies outside the view, on an ellipse at their bearing (red when within 20 u) |
| Damage arcs + edge glow | Direction of the hit (cyan = shield, red = hull) |
| Hit / kill markers, floating score | Confirmation at the reticle on every hit, larger on a kill |
| Heading tape | Compass (N = the arena's −z), on the canopy bow |
| Radar | Ship-relative (heading up), 60 u: enemies with their heading, enemy bolts, arena edge, view wedge |
| Dashboard | Hull, shield, energy bars; speed (u/s) and throttle bar with the cruise mark; ammo pips / reload; EMP charge; heavy-bolt ready |
| Top strip | Score, wave, hostiles left, combo; pause button |

On touch layouts the dashboard moves to the top (scaled), clear of the stick and FIRE/EMP/BOLT, and the heading tape moves under it.

### 2.5 Environment

Fixed in the world (the ship moves, not the world): polar tactical grid 4 u below the plane, arena band and beacons,
space dust that wraps around the camera (parallax sells speed and turning), a full star sphere, and a ring of tumbling rocks
far outside the arena as turning landmarks. Classic's scrolling grid and z-streaming dust are hidden on the Sortie page.
Counts follow the quality tier; one instanced mesh for the rocks.
