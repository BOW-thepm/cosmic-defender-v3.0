# Phase 2.3c-4b — Harrow missions: Shield, Convoy, Intercept

Branch `feature/cosmic-defender-upgrade`. This is a local commit only: it is not pushed or deployed, and `main` is untouched.
Captures are in `docs/phase2_3c_4b/`. Every capture is a frame of the built game. A scripted pilot
flew the real simulation through the real cockpit.

## 1. Summary

Harrow Industrial Zone now has three playable operations. Each is a different kind of job:

| Operation | Kind | What the player does | What decides it |
|---|---|---|---|
| **OPERATION SHIELD** | Industrial defence | Beat off four escalating raids before they wreck the refinery | Refinery integrity (a shared resource that only falls) |
| **OPERATION CONVOY** | Tanker escort | Fly escort for the skimmer tanker HTV Kessel from the berth to the outer transfer buoy | The tanker's own hull; it must arrive |
| **OPERATION INTERCEPT** | Hostile interception | Find two dark groups from a rough sensor estimate, identify them, and stop them before they cross the perimeter | Navigation and time: any raider inside the perimeter fails the mission |

To choose one, go to the briefing, set **AREA: HARROW INDUSTRIAL ZONE**, then press **MISSION**. MISSION cycles
FREE FLIGHT → SHIELD → CONVOY → INTERCEPT. You can also open a briefing directly with `?mission=shield|convoy|intercept`.

Each operation has:
- a briefing: story, four objectives, deployment point, threats;
- a deployment point and heading;
- a one-line objective panel with one gauge;
- an objective marker in the canopy, on the radar and on the onboard map;
- mission event banners;
- defined success and failure;
- a debrief.

The debrief shows the result and reason, a star rating, an objective checklist with what happened
to each, score, mission bonus, the protected value, kills, accuracy and mission time.

Unchanged:
- **the default arena:** a Sortie there stores no `op`, and the S13e fingerprint is still `e2e86078`;
- **the Harrow free flight**, which still has no hostiles;
- **Classic** (12/12);
- **the phone protocol.**

## 2. The three operations

### OPERATION SHIELD — tension and urgency

- **Deployment.** DEFENCE STATION, 120 u off the spine, facing the station.
- **Objective panel.** `WAVE n/4 · <raid name> · k HOSTILE`, plus a REFINERY integrity bar that turns red below 35 %.
- **Raiders.** They fly at assigned strike points, one per sector (A–F), in open space beside the station.
  - Once there, they orbit and fire *strike charges* into the sector. Each charge costs refinery integrity: drone 1, fighter 1.5, bomber 3.5.
  - Bombers' heavy charges are slow, large and bright.
  - Escorts ignore the station and hunt the player.
  - The refinery has 130 integrity points, shown as a percentage. It cannot be repaired, so every leak costs for the rest of the mission.
- **Objective marker.** It follows the raider closest to its target, with the sector's name ("SECTOR F · TANK FARM"), and turns red when that raider is in firing range.
- **Alerts.** Strike alerts ("SECTOR D UNDER ATTACK · 72%") are rate-limited to one every 2.5 s; heavy hits always alert.
- **Pacing.** There is a 7 s break between raids, with a countdown in the objective line.

| Raid | Name | Composition (existing enemy classes) | Directions and formation |
|---|---|---|---|
| 1 | RAIDERS OVER THE TANK FARM | 4 drones → F | West, V |
| 2 | FIGHTERS FROM THE NORTH | 3 fighters → D, plus 3 escort drones | North, line, and a second V from the north-east |
| 3 | PINCER: BERTH AND HABITAT | 1 bomber → A with 2 fighter escorts; 1 bomber and 2 drones → E | Pincer from east and south-west, at once |
| 4 | MAIN ASSAULT | 2 bombers → C with 3 fighter escorts; 3 drones → F | North-west pair and V, plus a west V |

- **Success:** all four raids destroyed.
- **Failure:** integrity reaches 0 ("Harrow Refinery was crippled"), or the ship is lost.

### OPERATION CONVOY — responsibility for another vessel

- **The tanker is a real simulation object** in `op.tanker`, not a decoration on a path:
  - its distance along a five-leg route, position and smoothed heading;
  - its hull (100);
  - its speed, which eases towards 4.6 u/s cruise, drops to 3.2 u/s below half hull, and to 80 % while under fire;
  - an `under` timer.
- **Hits and arrival.** Raiders aimed at the tanker fire strike charges at its capsule (30 × 4.5 u), and only a charge that reaches the hull damages it. The mission succeeds only when `s` reaches the end of the route.
- **Physical presence.**
  - The tanker's capsule pushes the player ship clear, just like the station's structures.
  - The player's bolts stop on its hull (no friendly fire, no shooting through it).
- **Visuals.** It is drawn with the Harrow skimmer-tanker model (338 triangles) and the refinery's shared plated material: one extra draw call.
- **Ambushes** are triggered by the tanker's progress along the route, not by a clock, so they always come at the same point on the route.

| Ambush | At (u along the route) | Name | Composition | From |
|---|---|---|---|---|
| 1 | 70 | INTERCEPTORS AHEAD | 4 drones → tanker | Ahead, V |
| 2 | 230 | FLANKING ATTACK | 3 fighters → tanker, plus 3 escort drones behind the player | Far flank, line, and from the berth side |
| 3 | 380 | BOMBERS ASTERN | 2 bombers plus 4 drones in a box → tanker | Astern |
| 4 | 500 | LAST AMBUSH AT THE BUOY | 2 bombers → tanker, plus 3 fighter escorts | From the buoy end, ahead |

- **Objective panel.** `ESCORT HTV KESSEL · ROUTE 41% · 6 HOSTILE`, with a TANKER HULL bar.
- **Objective marker.** It sits on the tanker: green normally, red while it is under fire.
- **Success:** the tanker reaches the OUTER TRANSFER BUOY.
- **Failure:** the tanker is destroyed, or the ship is lost.

### OPERATION INTERCEPT — awareness, navigation and skill

- **Deployment.** STAGING POINT, south of the zone.
- **Contacts.** Two groups enter through the outer traffic corridor on their own routes:
  - UNKNOWN-1 at once, 5 ships, aiming for sector C;
  - UNKNOWN-2 after 18 s, 6 ships, from the opposite side, aiming for F.
- **Running dark.** Each group flies a kinematic formation along its route and is *hidden*:
  - it gets no brackets, threat arrows, radar blips or contact-list entries;
  - the HUD shows only a **sensor estimate**: a position with an error radius. It is updated every 4 s from the spawn stream: 22 % of the range, clamped to 8–60 u.
  - In the canopy the estimate is a violet diamond with a dashed uncertainty ring, and on the radar a ring pinned to the rim when it is out of range. The objective line gives the contact's bearing and approximate range.
- **Identification.** Closing within 70 u, or damaging any member, identifies the group ("UNKNOWN-1 IDENTIFIED · HOSTILE · 5 SHIPS").
  - The formation breaks.
  - Bombers and their wing keep going for the perimeter as raiders.
  - The escorts turn on the player.
- **Objective panel.**
  - Before identification: `CONTACT UNKNOWN-1 · BEARING 353 · ~160u`.
  - After: `DESTROY UNKNOWN-1 · 3 LEFT · BOMBERS FIRST`.
  - A PERIMETER gauge shows how close the nearest raider is to the refinery's controlled space.
- **Success:** both groups destroyed.
- **Failure:** any raider, or any ship still in formation, crosses the refinery perimeter ("Hostiles crossed the refinery perimeter"), or the ship is lost.

## 3. Determinism and new simulation state

Everything a mission does is in the simulation, at the fixed 1/60 s step, on mission time:
- **The spawn stream** (`spawnRand`, already in the Sortie state) decides spawn jitter, firing phase and the sensor estimate's error.
- **The combat stream** (`rand()`) decides strike-fire timing.
- No `Math.random`, no wall clock.

New state: `G.sortie.op`. It is plain JSON, so the existing snapshot copies it as-is.
```
{ id, t, phase, phaseT, result, reason, endT, stats { raiders, strikes, damage }, bonus, rating,
  shield:    wave, waves, integrity, maxIntegrity, lastStrike
  convoy:    tanker { route, length, s, x, z, h, hull, maxHull, speed, under, arrived }, ambush, ambushes
  intercept: groups [{ id, route, s, spawned, ident, done, est { x, z, r }, sweepT, waitT }] }
```

- **Mission enemies** are ordinary enemy records with a few extra plain fields:
  - `role` (raid, escort or form), `aim`, `tx`/`tz`, `tT`, `grp`, `then`, `lat`/`back`, `hid`.
  - Strike charges are ordinary enemy bullets with `at`, `dmg` and `heavy`.
  - The snapshot and `stateHash` cover all of them with no format change.
- **Gating.**
  - Every new branch in `mission.js` is gated by `S.op` or `e.role`.
  - The arena tick, spawn logic and enemy behaviour run exactly as before when there is no operation. The S13e fingerprint proves it.
- **Ending a mission.** It sets `G.running = false` and `G.over = true`. A restored finished mission therefore comes back as finished, and the Sortie debrief path is reused.

## 4. Rewards and records

There are no persistent player accounts or progression. This phase therefore **saves nothing**:
- Sortie still never touches storage; the existing static import test covers the new modules.
- The score, mission bonus and 1–3 star rating exist only for that run and are shown in the debrief.
- **Mission bonus:**
  - Shield: integrity × 25.
  - Convoy: tanker hull × 25.
  - Intercept: 1,500, plus 5 per second under 300 s.
  - Every mission: up to 500 more for the player's own hull.
- **Rating:**
  - What was protected: integrity share, hull share, or for Intercept the time taken.
  - Combined with the player's hull.

The debrief and the briefing say plainly that results are not saved.

Future account infrastructure would need:
- a player identity and a server-side profile;
- per-mission best rating and score, with a signed or validated result (the deterministic seed and input log make server-side replay verification possible);
- a reward ledger (credits or unlocks) and what they buy;
- first-clear flags and mission unlock order;
- an anti-tamper policy for submitted results.

None of this exists, and nothing pretends it does.

## 5. Files

New:
- `src/data/missions.js`: the three missions as data (briefing text, objectives, deployment, waves, ambushes, contacts, the tanker), the strike points and the attack tuning.
- `src/sim/sortie/operation.js`: the operation simulation:
  - creation and spawning (formations, spawn directions);
  - raid steering and strike fire;
  - formation flight;
  - strike charges hitting the refinery or tanker;
  - the tanker's movement, capsule and bolt stop;
  - the sensor estimate and identification;
  - end conditions, bonus and rating.
- `src/sortie/missionHud.js`: read-only presentation state: objective line, gauge, marker, debrief checklist, deployment info.
- `src/sortie/missionView.js`: the convoy tanker mesh (interpolated, shared hull material).
- `tests/unit/missions.test.js`: 8 tests.

Changed:
- `src/sim/sortie/mission.js`:
  - `startSortie(seed, sel, area, missionId)`;
  - operation hooks, all gated: tanker clearance, operation step in place of arena spawning, role steering, keep-clear for mission ships, firing gate, bolt stop, ship-lost.
- `src/sortie/boot.js`: MISSION selector, `?mission=`, mission briefing and debrief, CHOOSE MISSION, debrief after the mission ends, restore, QA hook (`mission`, `missionSel`, `missions`).
- `src/sortie/cockpit.js` and `cockpit.css`:
  - objective panel and objective marker (on-screen diamond with name and range, or off-screen chevron);
  - contact uncertainty ring, radar marker;
  - hidden contacts left out of brackets, arrows and radar;
  - mission banners and alerts;
  - zone sector callouts muted during an operation.
- `src/sortie/cockpit3d/displays.js`: the onboard mission and navigation pages show the operation's objective, gauge and marker; hidden contacts are left out.
- `src/sortie/present.js`: tanker view hooks, strike and tanker-lost effects (a light strike is a cheap flash, a heavy one an explosion), larger heavy strike charges.
- `src/sortie/world/regional.js`: exposes the shared hull material.
- `tests/e2e/sortie.mjs`: group S15.

## 6. Validation

Each suite was run on its own, one after another, with no captures running alongside.

| Suite | Result |
|---|---|
| `npm test` (unit) | **143/143**, including the 8 new mission tests |
| `tests/e2e/sortie.mjs` | **57/58**, with all of S14 a–g and S15 a–e passing. The one failure is **S2e** (a single Space press fires). It is a timing flake that exists before this phase: on the previous commit (`ccff86b`, run from a clean worktree) it failed 1 run in 4, always when the held mouse had fired 6 shots instead of 5. On this branch it passed when rerun alone. |
| S13e: seeded autopilot fingerprint at tick 1800 | **`e2e86078`** (unchanged) |
| `classicHash.mjs` | **12/12** Classic missions identical to the baseline |
| `restore.mjs` | 7/7 |
| `phone.mjs` | all pass (phone protocol and joystick curve unchanged) |
| `offline.mjs` | 6/6 |
| `cockpit.mjs` | 36/36 |
| `visual.mjs` | 5/5 |
| `vessels.mjs` | 13/13 |
| `edges.mjs` | all pass |
| `npm run qa` | 65 pass, 0 fail |

New mission tests, in `tests/unit/missions.test.js`:
- **Start.** Each mission starts at its deployment point, facing its objective, in the zone, in phase `deploy`, with no enemies. The `start` event names the mission.
- **Strike points** lie inside the perimeter.
- **Shield.**
  - Idle: the refinery is crippled (integrity 0, more than 50 strikes).
  - Scripted pilot: wins all 4 raids in order, with some integrity lost and a rating of at least 1.
  - The raids escalate, and bombers come in the later raids.
- **Convoy.**
  - The tanker stays docked during deployment, then sails.
  - Idle: the tanker is destroyed, and every strike was aimed at the tanker.
  - Scripted pilot: the tanker arrives at the end of its route, all 4 ambushes are sprung, and its hull is damaged but above 0.
- **Intercept.**
  - After 400 ticks, group 1 is on sensors, hidden and in formation, with the estimate near the group but not exactly on it.
  - Idle: the perimeter is crossed.
  - Scripted pilot: 2 contacts, 2 identifications, 2 groups cleared, and success.
- **Determinism and restore.** For each mission, two runs with the same seed give the same hash. A snapshot is taken at 1,500 ticks; another Sortie is flown; the snapshot is restored and the mission flown 2,100 more ticks. The hash then equals the straight 3,600-tick run.
- **A finished mission restores as finished:** `result`, `G.over` and not running.
- **Default arena and Harrow free flight:** no `op`. The free flight stays free of hostiles for 600 ticks, and an unknown mission id is ignored.
- **Storage:** the existing static test, which proves the Sortie tick never imports storage, Classic lifecycle, the DOM or rendering, now also covers `operation.js` and `missions.js` through `mission.js`.

New browser group S15, in `tests/e2e/sortie.mjs`:
- **S15a: briefing.** `?mission=convoy` opens the Convoy briefing with its story, 4 objectives, deployment, threats and the not-saved note.
  - MISSION cycles intercept → free flight → shield → convoy.
  - The arena has no MISSION button.
- **S15b: launch.**
  - The objective panel shows "FORM UP ON HTV KESSEL", and the tanker mesh is in the scene.
  - After 1,700 ticks the tanker has sailed (s ≈ 98 u), the HUD marks it, and the objective line reads "ROUTE n%".
- **S15c: restore.** A snapshot taken mid-convoy restores the same hash and tanker state after another Sortie has been flown.
- **S15d: failure and debrief.**
  - An undefended convoy fails, and the debrief shows MISSION FAILED, the reason, the 4-item checklist and the not-saved note.
  - CHOOSE MISSION returns to the Convoy briefing.
- **S15e: budget.** With the tanker and the first ambush (4 hostiles) present: 34 calls and 17,730 triangles at worst.

Headless balance runs: the `smoke.mjs` script, three seeds per mission, with an idle pilot and a scripted pilot.

| Mission | Idle | Scripted pilot |
|---|---|---|
| Shield | failed, about 104 s, integrity 0 | success in 164–171 s, integrity 25–52 %, 19–22 kills, rating 1–2 |
| Convoy | failed, tanker destroyed at 385–452 u of 598 | success in about 138 s, hull 81–86 %, rating 3 |
| Intercept | failed at 143.1 s, perimeter crossed | success in 116–123 s, both groups identified and destroyed, rating 2 |

## 7. Performance

Measured in the browser (`renderer.info`) during the capture runs:

| Frame | Draw calls | Triangles |
|---|---|---|
| Shield, raid 2 in view | 41 | 19,966 |
| Shield, completion (last kill, explosion) | 58 | 19,586 |
| Convoy, ambush 2 at the station | 44 | 19,598 |
| Intercept, briefing view at deployment | 43 | 20,556 |
| Intercept, completion | 63 | 19,716 |
| **Worst of all 18 mission frames** | **63** | **20,556** |
| S15e: convoy, 8 headings, with tanker and ambush (low quality) | 34 | 17,730 |

All are within the whole-view budget of ≤ 120 calls and ≤ 30k triangles.

What the missions add:
- **The tanker:** one mesh, one draw call, 338 triangles, and no new material or texture (it shares the refinery's hull material).
- **Enemies and strike charges:** pooled Classic meshes, as before.
- **Strike effects:**
  - A light strike charge landing is a single muzzle-flash sprite.
  - Only heavy (bomber) charges spawn a full explosion.
  - An earlier version that exploded on every strike reached 638 draw calls when many strikes landed at once, so it was changed.
- **The objective marker and panel:** drawn on the existing 2D symbology canvas and DOM, with no extra WebGL work.
- **Simulation cost:** a full 3-minute mission (about 10,000 ticks) runs headless in well under a second.

## 8. Captures (`docs/phase2_3c_4b/`)

Six frames per operation, in mission order, at 1280×720. The pilot is the scripted ace pilot running in the page
(`cap.mjs`, seed 7, VIPER MK-IV), and the browser is headless Chromium with SwiftShader. Every capture run had no page errors.

| | Shield | Convoy | Intercept |
|---|---|---|---|
| 1 Briefing | `shield_1_briefing.jpg` | `convoy_1_briefing.jpg` | `intercept_1_briefing.jpg` |
| 2 Deployment and first objective | `shield_2_deploy.jpg`: "HOLD AT DEFENCE STATION · FIRST RAID IN 3s" | `convoy_2_deploy.jpg`: "HTV KESSEL UNDOCKING · FORM UP", tanker chevron | `intercept_2_deploy.jpg`: "CONTACT UNKNOWN-1 · BEARING 327 · ~618u" |
| 3 | `shield_3_combat.jpg`: raid 2, fighters from the north | `convoy_3_combat.jpg`: ambush 2 (flanking), route 41 % | `intercept_3_progress.jpg`: sensor estimate ±42 u, 160 u out |
| 4 | `shield_4_progress.jpg`: raid 4, refinery bar falling | `convoy_4_progress.jpg`: route 92 %, "TANKER HIT · HULL 85%" | `intercept_4_combat.jpg`: "UNKNOWN-1 IDENTIFIED · HOSTILE · 5 SHIPS" |
| 5 Completion | `shield_5_complete.jpg`: ALL RAIDS BEATEN OFF | `convoy_5_complete.jpg`: HTV KESSEL AT OUTER TRANSFER BUOY | `intercept_5_complete.jpg`: BOTH GROUPS INTERCEPTED |
| 6 Debrief | `shield_6_debrief.jpg`: ★☆☆, refinery 21 % | `convoy_6_debrief.jpg` | `intercept_6_debrief.jpg` |

The three operations look different on screen:
- **Shield:** a falling red-to-green REFINERY bar, sector markers, and alerts naming the sector being hit.
- **Convoy:** a green friendly marker that follows a moving ship, and a ROUTE percentage.
- **Intercept:** a violet uncertainty ring and bearing-and-range navigation, with no hostiles marked until the group is identified.

## 9. Limits and honest notes

- **Balance has been tested only with scripted pilots, not people.**
  - A pilot that does nothing fails all three, as it should: Shield at about 104 s, Convoy at 107–124 s, Intercept at 143 s.
  - A scripted pilot with perfect lead aim wins all three. Its margins:
    - Shield: integrity 25–52 %, ratings 1–2;
    - Convoy: hull 81–86 %, rating 3;
    - Intercept: about 2 minutes, rating 2.
  - Shield is deliberately the tightest. It may prove too hard or too easy for real players; the numbers to tune are in one table (`ATTACK`, `integrity`, the wave list).
- **Raid-phase enemies use the existing enemy classes and models**, so there are no new hull types. "Heavies" are the existing bombers, which carry the heavy strike charge.
- **The tanker and raiders steer round the station's keep-out capsules** with the existing keep-clear push. It is serviceable, but ships can look as if they slide along a structure rather than plan a path round it.
- **Intercept's dark groups are still drawn as meshes** if the player is close enough to see them. They are only left out of the sensor symbology. That is deliberate (you can spot them by eye), but at 70 u identification happens anyway.
- **Rewards are not saved** (section 4).
- **No device testing** was done in this phase, as instructed. All results come from headless Chromium (SwiftShader) and Node.

---

# Phase 2.3c-4b.1: mission presentation refinement

This pass changes presentation only, starting from `8507603`. Objectives, waves, spawning, enemy behaviour, integrity and hull, difficulty, scoring, accuracy, bonuses, stars, flight, weapons, the phone protocol, ships, cockpits, the world and Classic are untouched.

## R1. What changed

**1. Objective labels stay on screen (`cockpit.js`, `missionHud.js`).**
- Before, the sector or ship label was drawn at a fixed offset from its marker or chevron. At the right edge, "SECTOR D · PROCESS & HEAT REJECTION" ran off the screen, and nothing stopped it landing on the wave title or the objective panel.
- Now the label is placed, not just drawn:
  - It has to fit inside a safe area: below the heading tape, above the instruments (or above the lower fifth of the screen on touch), clear of the screen edges.
  - It has to stay clear of the reticle, the objective panel, the title banner, the score, the wave counter, the pause button, the DOM dash and the touch controls.
  - The candidate places are tried in order: above, below, right or left of an on-screen marker; for an off-screen chevron, on the inward side, then above or below it.
- If the full label does not fit anywhere, it steps down: the full name with the distance underneath, then a short name with the distance (`SECTOR D` / `178u`; `KESSEL`; `UNKNOWN-1`), then the short name and distance on one line. Typography, colour and hierarchy are unchanged; nothing is shrunk.
- The rectangles of the DOM elements are measured at most every 500 ms, or when the window size, layout or a banner changes. The browser does not lay out the page every frame.
- On portrait phones, the objective panel moves from the bottom of the screen (where it sat under BOLT and the stick) to just below the heading tape.

**2. The briefing stands in front of a dimmed world (`cockpit.css`).**
- A radial scrim (42–66 % dark blue) dims the world, which stays visible behind it.
- While the briefing or debrief is open, the combat HUD is put away: reticle and tape, objective panel, messages, banners, score, wave counter, combo, pause button and cockpit glow. The instruments drop to 12 % opacity.
- The panel has a drop shadow and a short entrance (fade and a 10 px rise, 0.32 s).
- On short landscape screens (≤ 500 px high), the same content is set tighter: objectives in two columns and a smaller table. AREA, MISSION, the deployment, the threats, the objectives and LAUNCH all fit on one screen without scrolling.

**3. A clean state when the mission ends (`cockpit.js`, `cockpit.css`).**
- Once the operation has a result, the root gets `sx-done`:
  - the symbology canvas draws nothing: no reticle, tape, target brackets, lead marker, threat arrows or objective marker;
  - combat messages (RELOADING, hits) and the combo counter are hidden and not re-shown;
  - the instruments step back to 45 % opacity.
- The MISSION COMPLETE or FAILED announcement, the stars and the bonus are unchanged. The world keeps running behind them until the debrief opens.

**4. The convoy undocking announcement is a cinematic strip (`cockpit.js`, `cockpit.css`).**
- Before, "HTV KESSEL UNDOCKING · FORM UP" was set in the full wave-title size. It spanned the width of the screen for 2.2 s, right where the tanker was.
- Now it is a compact band below the objective panel:
  - a green "OPERATION CONVOY" kicker, "HTV KESSEL UNDOCKING", and "FORM UP" as a sub-line;
  - green hairlines above and below.
- It opens from the centre line with the letter-spacing closing up (0.55 s), holds, then narrows back to the centre and fades (0.45 s). It is gone by about 2.9 s. With reduced motion, it simply fades.
- It covers about 4.5 % of a 1280×720 screen. On portrait phones it hangs under the objective panel and above the reticle. After it goes, the tanker marker, the objective line and the hull gauge are the focus.
- Other banners (wave titles, mission result) are unchanged.

**5. The missions stay distinct.**
- Shield keeps sector markers and the red-to-green REFINERY bar.
- Convoy keeps the green friendly marker and the ROUTE readout.
- Intercept keeps the violet uncertainty ring and bearing/range.
- Only placement and the end-of-mission state are shared.

## R2. Files

| File | Change |
|---|---|
| `src/sortie/cockpit.js` | Label placement (safe area, avoid rectangles, candidate places, short forms), end-of-mission state, cinematic banner style, `--tape` CSS variable, `hudState.done` / `marker.box` / `marker.text` / `marker.chevron` for tests |
| `src/sortie/cockpit.css` | Briefing scrim and HUD suppression, panel entrance, done state, cinematic strip with entrance and exit, short-landscape briefing, portrait placement of the objective panel and banners |
| `src/sortie/missionHud.js` | A `short` name on each mission marker (display text only) |
| `tests/e2e/sortie.mjs` | New checks S15f–S15i |
| `docs/phase2_3c_4b/refine/` | 19 before and 19 after captures |

The simulation and mission rules are unchanged: `git diff 8507603` touches only the four files above, and none of them is read by the simulation step.

## R3. Before and after

All captures are in `docs/phase2_3c_4b/refine/`, as `before_*.jpg` (build of `8507603`) and `after_*.jpg`: desktop 1280×720, landscape phone 844×390 and portrait phone 390×844, the phone sizes with touch controls.

| Screen | Before | After |
|---|---|---|
| Sector label at the right edge (`edge_*_right`) | Label cut off at the screen edge; on desktop it sat against the wave title | Inside the view, on the inward side of the chevron, short form ("SECTOR D / 178u") where the full name does not fit |
| Sector label at the left edge (`edge_*_left`) | Full label pressed into the corner | Full label beside or above the chevron, inside the view |
| Briefing (`brief_*`) | Landscape: LAUNCH off-screen; score, raid counter and pause drawn over the panel | World dimmed behind a scrim; combat HUD hidden; everything including LAUNCH fits at all three sizes |
| Completion (`complete_desktop*`) | Reticle, target brackets and RELOADING over MISSION COMPLETE | Only the result, stars and bonus; instruments dimmed |
| Convoy undocking (`undock_*_200/900/1800/3000ms`) | Screen-wide title across the tanker | Compact strip under the objective panel, opening and closing; gone at 3 s with the tanker marked |

## R4. Targeted validation

New checks in `tests/e2e/sortie.mjs`:

| Check | What it asserts | Result |
|---|---|---|
| S15f | With the Shield sector marker swept through 24 bearings, the label box is wholly inside the view at desktop, landscape-phone and portrait-phone sizes | PASS: 0 of 24 outside at each size |
| S15g | The briefing hides the reticle/tape canvas, score and wave counter; LAUNCH is in view; the scrim is shown | PASS at all three sizes |
| S15h | After the mission result: `done`, no reticle, no objective marker, no combat message | PASS |
| S15i | The undocking strip has the cinematic style, says UNDOCKING, covers under 6 % of the screen (4.5 %), and is off after 3 s; the tanker is then the marked focus | PASS |

Regression run:

| Suite | Result |
|---|---|
| `npm test` (unit) | 143/143 |
| `sortie.mjs` S13–S15 | 22/22, including S13e fingerprint `e2e86078` (simulation untouched) and the budget checks S13b, S14g, S15e |
| `classicHash.mjs` | 12/12 missions identical to the pre-2.2 baseline |
| `cockpit.mjs` | 35/36 on the first run, then 7/7 for the C1 group after a fix (see below); the other 29 checks passed in the full run |
| `sortie.mjs` S15 after the final CSS | 10/10 |

**One regression found and fixed.**
- The first full `cockpit.mjs` run failed C8 (a three-line wave banner must stay clear of the reticle) on the 360×640 phone only.
- Cause: moving the portrait objective panel under the heading tape had also moved portrait banners down to `tape + 110px`, which on that short screen reached the reticle.
- Fix: portrait banners now sit just under the objective panel (`tape + 92px`), but never lower than 50 px above the screen centre. On short portrait phones, the cinematic strip drops its "OPERATION CONVOY" kicker, which the objective panel just above already shows, so it fits in the gap.
- Measured at 360×640: panel 166–219 px, wave banner 222–268, strip 228–267, reticle keep-out from 275.

As the brief asked, there was no device testing and no long test campaign.
