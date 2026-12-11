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

Screenshots (from the E2E run, `docs/phase2_2/sortie/`):

| Desktop 1280×720, in combat | Phone portrait 390×844 (touch) |
|---|---|
| ![desktop](phase2_2/sortie/desktop-1280x720.jpg) | ![portrait](phase2_2/sortie/phone-portrait-390x844.jpg) |

Also: `briefing-desktop.jpg`, `debrief-desktop.jpg`, `phone-landscape-844x390.jpg`, `tablet-portrait-820x1180.jpg`,
`phone-controller.jpg` (the paired phone driving the Sortie).

## 3. Testing

All runs in this container: headless Chromium on SwiftShader (software rendering, no GPU), local relay (`wrangler dev --local`)
for the phone tests. Nothing deployed.

### 3.1 Sortie prototype — `tests/e2e/sortie.mjs`: **33/33 pass**

| Group | What was exercised | Result |
|---|---|---|
| S1 Access | Preview build `?sortie=1` → briefing; no parameter → Classic, no menu entry; **production build ignores `?sortie=1` and contains no Sortie chunk, style or marker** | PASS |
| S2 Desktop keyboard + mouse | Enter launches; cruise 6.07 / full 13.50 / reverse −3.37 u/s; D/A turn 2.16 / −2.09 rad/s (rate 2.56, eased); mouse centred holds heading (−0.002), right/left turn (1.62 / −1.45); mouse held fires +5, Space +1; Q heavy bolt (energy 84.8 → 56.5); E EMP state; P pause/resume; EXIT SORTIE → Classic | PASS |
| S3 Flight speeds and manoeuvres (all four ships) | Cruise/full/reverse per ship (Viper 6.1/13.5/−3.4 … Phantom 8.1/18.0/−4.5); full hard circle 2.35–3.83 s, matching each turn rate; edge runs, circles and weaving: max radius exactly 68.00, never NaN | PASS |
| S4 Aiming accuracy | The drawn reticle turns amber **exactly** when a shot will hit: 48/48 agree, 38/38 hits, desktop and portrait | PASS |
| S5 Screen sizes and orientations | 1280×720, 1920×1080, 1366×768, tablet portrait 820×1180, phone portrait 390×844, phone landscape 844×390, small phone 360×640: briefing fits, instruments on screen, reticle centred and uncovered; touch: 0 overlaps with stick/FIRE/EMP/BOLT; brackets + threat arrows drawn | PASS |
| S6 Determinism and timing | Same seed + inputs → hash `e0fd15c7` via step, runTicks, and snapshot v2 → restore → continue; Classic `restore()` still refuses Sortie snapshots; real-time 57.0 ticks/s accounted | PASS |
| S7 Debrief and storage | Ship lost → debrief; **`cd_v3` unchanged, nothing written to storage**; FLY AGAIN works | PASS |
| S8 Phone controller → desktop | Paired phone reconnects directly (no new QR); phone FIRE launches; stick right turns right (+1.20 rad), stick up opens throttle (5.6 → 12.7 u/s); FIRE held repeats (+7 in 1.2 s); BOLT, pause, resume | PASS |
| S9 Render budget | Max 19 draw calls, 5,078 triangles (Classic gameplay: 43–92 calls, ~6k triangles); no geometry or texture growth | PASS |
| S0 | No page errors on any Sortie page | PASS |

### 3.2 Unit tests — `npm test`: **122/122 pass**

Including the new Sortie section: cockpit reticle on the bolt line for every aspect ratio, controls (cruise, dead zone),
mission determinism, snapshot v2 restore = uninterrupted run, spawns in all four quadrants, first contact ahead, wave sizes,
shield overflow and recharge delay, the mission module graph imports no storage/UI/render/audio code, and the
"hidden" test: Sortie is reachable only through the guarded dynamic import, and the build flag is **false for production
(`mode=production`, `VERCEL_ENV=production`)** and true only for development, `VITE_SORTIE=1` or `VERCEL_ENV=preview`.

### 3.3 Classic regression (unchanged behaviour)

| Suite | Result |
|---|---|
| T38 Classic determinism vs the pre-2.2 baseline | **12/12 identical** (same hashes, all ships and seeds) |
| `npm run qa` (gameplay, menus, HUD, responsive T20 at 15 viewports, offline T26, standalone T27, edges T28) | **65/65** |
| `restore.mjs` (snapshot/restore) | **7/7** |
| `offline.mjs` (service worker, offline play) | **6/6** |
| `edges.mjs` (edge/corner clamping) | **all pass** (T28a–d) |
| `visual.mjs p22b` (scene budgets, palette, contrast, 4 devices) | **5/5** |
| `phone.mjs` (pairing, protocol, relay, controller) | **44/46** — T32a and T35b below their timing thresholds; see below |

**T32a / T35b — start-up timing on software rendering, not a 2.2b regression.** Both count Classic ticks in a short window
right after a mission starts (T35b > 100 in 2.5 s; T32a > 60 in 2 s) and got 90 and exactly 60. T35b already showed this in
the 2.2a report. To check, I built the pre-2.2b commit (`e960a47`) and this branch and measured both under the same conditions (3 rounds):

| Build | Ticks in the first 2.5 s | Ticks in the next 2 s (steady) |
|---|---|---|
| `e960a47` (before 2.2b) | 113, 103, 83 | 121, 120, 121 |
| this branch | 95, 91, 84 | 123, 121, 121 |

Same spread at start-up (shader compilation on the software renderer), full 60 ticks/s once running, on both. Everything functional in
those two tests passed (only the desktop simulates; the phone has no game state; the relay being down never blocks play). The thresholds were not changed.

## 4. Findings

**F-2.2b-1 — Classic: after the first second, the shield makes the hull almost immune (observed, not changed).**
In Classic (`takeDmg`, `src/game/player.js`) any hit while the shield is above zero is absorbed entirely (the shield loses 72 % of it,
nothing overflows to the hull), and the shield regenerates 1.8/s every tick with no delay. Once the shield is drained it is back above zero on the next tick, so the next hit is absorbed again.
A probe (Viper, no input, 4 minutes, seeds 5 and 9) took **197 and 181 shield hits and only 3 and 2 hull hits**; both pilots were
still alive at wave 5. Sortie uses its own rule (overflow reaches the hull; recharge waits 2.5 s after a hit). Changing Classic is
a balance decision for you; it would change the T38 baseline.

**F-2.2b-2 — Keyboard fire is one shot per key press (Classic input, unchanged).** Holding Space fires at the operating
system's key-repeat rate after its delay (about 0.5 s); mouse, gamepad, touch and the phone repeat immediately while held.
It works, but a cockpit player will expect Space to behave like the mouse button. Making Space a held control touches the
shared keyboard source, so Classic would change too — not done; needs your approval.

**F-2.2b-3 — Performance is only measured on software rendering here.** In this container (SwiftShader, no GPU) the Sortie
scene draws **≈ 16–19 calls and ≈ 5k triangles** at the high tier (Classic: 45–85 calls), so it is cheaper than Classic per frame;
the cockpit's 2D canvas redraw is the new per-frame cost. Real-device frame times (and the pending iPhone retest) are still to do.

**F-2.2b-4 — Prototype gaps (by design for this stage).** No boss, no level-up choices, no power-ups, no Sortie records or medals;
the in-game guide (`?` key, phone guide) still opens the Classic guide text (the pause panel's guide button is hidden on the Sortie page).

**F-2.2b-5 — Seen in the screenshots.** The distant ringed gas giant from the approved deep-space horizon is a fixed
backdrop, so in Sortie it appears when the pilot faces that way (a useful landmark; it is far away and does not move with the ship).
Close-range kills used to cover the reticle with a full-size explosion; explosions now scale with distance (`fxScale`), but an EMP
burst at the reticle still fills the centre for a moment (visible in the portrait screenshot).

**Not tested here:** a real phone over the internet relay, and real GPUs. The iPhone controller retest from 2.1 is still pending on your side.

## 5. Confirmations

* Classic: no gameplay, balance or behaviour change. Its code paths only gained null-guarded hooks; T38 is identical to the
  pre-2.2 baseline, and the Classic QA, restore, offline and edge suites all pass.
* Sortie is not in production builds (checked on the built bundle and in unit tests); there is no menu entry.
* Storage: `cd_v3` untouched; Sortie writes nothing.
* Phone protocol, pairing and relay: no files changed. The phone works with Sortie through the existing input path.
* Determinism, fixed step, snapshot/restore (v1 Classic, v2 Sortie) and offline play: preserved and tested.
* No paid services, no external services, no Cloudflare or Vercel changes, no deploy. `main` is still `f5b30f2`.
* The request text ended at "Different flight…"; this was read as different flight speeds and manoeuvres (§3.1 S3).

## 6. Proposed next step (2.2c — not started, awaiting approval)

Suggestions only, in priority order:

1. Decisions on F-2.2b-1 (Classic shield balance) and F-2.2b-2 (held Space fire, which would also change Classic).
2. Hands-on feel pass on real hardware (desktop GPU and your phone as controller), then tune turn rate, cruise speed and enemy aggression from that.
3. Sortie content: boss encounter, level-up choices and power-ups adapted to 360° flight.
4. Cockpit pass 2: Sortie-specific guide text, a pause screen in the cockpit style, audio cues for lock and threats.
5. Then the question of when (and whether) Sortie gets a visible entry outside preview builds.
