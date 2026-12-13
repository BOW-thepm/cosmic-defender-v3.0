# Phase 2.3c-5 — Command Communications: Stage C report (Harrow dialogue)

Status: **implemented, for review**. Baseline `7cc6bc9` (Stage B approved, Stage C plan approved with decisions 1–5).

The Captain's communications now cover all three Harrow missions.
- **What is used:** the approved Stage B architecture, with the same event queue, controller, audio manager, subtitles and offline cache.
- **Audio:** still **tone placeholders, no voice**. No voice library was generated or commissioned, and no paid service, runtime AI or new dependency is used.
- **What does not change:** the simulation, mission balance, Classic and the `cd_v3` save. Comms only reads the simulation.

All figures are **measured** unless marked otherwise: in headless Chromium (SwiftShader), Node, ffmpeg and `gzip -9`. Nothing was tested on a device.

---

## C1. What was built

| Part | Files | What changed |
|---|---|---|
| Library | `src/data/comms/harrow.js` (index), `harrow/{shield,convoy,intercept,shared,lines}.js` | 45 lines, 65 variants (the plan had 44 lines and 72 clips. `convoy.success` became two lines, high and low, and a `cmd.to` clip was added: 73 clips in total). Each variant is one recording with its own subtitle. Callsign position comes from the text (`{cs}, …` / `Command to {cs}. …` / `… {cs}.`), so one recording serves all seven ships. |
| Controller | `src/comms/controller.js` | Variants (state-chosen, or a shuffle bag with no immediate repeat, using its own generator); the chatter cap; a nearly finished line is never clipped; a played history with the facts behind each line. |
| Triggers | `src/comms/triggers.js` (dispatcher), `src/comms/missions/{shield,convoy,intercept,player,common}.js` | One module per mission plus the pilot's ship. Each has `onEvent`, `frame` and `restored`. |
| Comms glue | `src/comms/index.js` | Prefetches every variant of the essential lines. |
| Clips | `public/comms/harrow/` (73 × Opus + 73 × AAC + manifest) | Built by the existing `scripts/comms/build.mjs`. The pitch contour marks each line's class. |
| Tests | `tests/unit/comms.test.js` (+11), `tests/e2e/comms.mjs` (K13–K15, K1/K2 adjusted for variants) | See C6. |

Nothing outside `src/comms`, `src/data/comms`, `public/comms` and the tests changed in this stage.

## C2. How your decisions were applied

1. **Wording.**
   - The adjusted lines are kept and checked against the mission data by a unit test (aims, sides, bombers, wave sizes, ambush names).
   - Every line carries the state behind its words, and the e2e runs check those facts line by line (C6).
2. **"Not a scratch on her".**
   - Said after a Shield wave only if refinery integrity is **exactly unchanged from the moment that wave was sent**, checked again at speak time.
   - Once per mission, at the lowest priority.
   - After a restore it is never said, because we cannot know whether it already was.
3. **Three non-urgent transmissions per 20 s** (priorities 4–7, mission time):
   - a 4th objective-update or acknowledgement line is dropped;
   - a wave or ambush call (p4) waits for room until its time limit;
   - critical lines (p1–3) are exempt but keep their own priority and cooldown rules.
4. **Shields down** (`shields.down`) is separate from critical hull:
   - It fires only on the **transition** from shields up to zero, while the hull is above 25 %. Below 25 %, `hull.critical` is the warning.
   - It is re-armed only after the shields recharge past 50 %, with a 45 s cooldown on top, so a shield flickering at zero is reported once.
   - A mission that starts, or is restored, with shields at zero says nothing.
5. **Long lines shortened, no paging.**
   - Every subtitle is at most **20 words** for every ship name, enforced by a unit test. The deployment lines were rewritten from 26–31 words to 15–18.

## C3. Final script inventory

P = priority (1 failure / imminent loss … 7 acknowledgement). *{callsign}* is the separate clip of the ship being flown. A line with several variants plays one of them (C4).
### Shield

| Line | P | Flags | Trigger | Spoken only if | Variant (clip) — subtitle |
|---|---|---|---|---|---|
| `shield.deploy` | 6 | once, essential | first live frame of the deploy phase | mission running | `shield.deploy` — *{callsign}*, this is Command. Welcome to Harrow. Unidentified contacts are approaching the perimeter. Keep that refinery operational.<br>`shield.deploy.2` — *{callsign}*, Command. The refinery is running at full capacity, and we have contacts inbound. Keep her that way. |
| `shield.contact` | 4 | once, essential | `opWave` 1 of 4 | wave-1 ships alive | `shield.contact` — Command to *{callsign}*. Multiple contacts approaching the refinery. Intercept before they reach the perimeter. |
| `shield.wave.2` | 4 | once | `opWave` 2 | wave-2 ships alive | `shield.wave.2` — Fighters inbound from the north, with an escort. They're heading for the process block. |
| `shield.wave.3` | 4 | once | `opWave` 3 | wave-3 ships alive | `shield.wave.3` — Two groups, from opposite sides. Bombers going for the berth and the crew habitat. |
| `shield.wave.4` | 4 | once | `opWave` 4 | wave-4 ships alive | `shield.wave.4` — More contacts inbound. They're concentrating their attack on the refinery. Stay alert.<br>`shield.wave.4.2` — Last wave, and the biggest yet. Bombers are going for fractionation. |
| `shield.break` | 5 |  | `waveClear`, waves remaining, refinery hit during that wave | break phase, no hostiles | `shield.break` — That's the last of them for now. The next group is already forming up.<br>`shield.break.2` — Wave cleared. Use the break, more are on the way.<br>`shield.break.3` — Good. Reset and stand by. There's another group coming. |
| `shield.clean` | 7 | once | `waveClear`, refinery integrity unchanged for that whole wave | still unchanged; break phase; once per mission | `shield.clean` — Not a scratch on her. Nicely done. |
| `shield.sector.A` | 3 | cd 30 s, essential | grouped refinery strikes: −8 points since the last report, A hit most in 3 s | integrity > 0; 30 s cooldown shared by all sector lines | `shield.sector.A` — Refinery control reports damage to Sector A. Break off those attackers.<br>`shield.sector.A.2` — Sector A is taking fire. Get those raiders off the station. |
| `shield.sector.C` | 3 | cd 30 s, essential | as A, for C | as A | `shield.sector.C` — Refinery control reports damage to Sector C. Break off those attackers.<br>`shield.sector.C.2` — Sector C is taking fire. Get those raiders off the station. |
| `shield.sector.D` | 3 | cd 30 s, essential | as A, for D | as A | `shield.sector.D` — Refinery control reports damage to Sector D. Break off those attackers.<br>`shield.sector.D.2` — Sector D is taking fire. Get those raiders off the station. |
| `shield.sector.E` | 3 | cd 30 s, essential | as A, for E | as A | `shield.sector.E` — Refinery control reports damage to Sector E. Break off those attackers.<br>`shield.sector.E.2` — Sector E is taking fire. Get those raiders off the station. |
| `shield.sector.F` | 3 | cd 30 s, essential | as A, for F (the tank farm) | as A | `shield.sector.F` — Refinery control reports damage to Sector F, the tank farm. Break off those attackers.<br>`shield.sector.F.2` — The tank farm is taking fire. Get those raiders off it. |
| `shield.critical` | 1 | once, essential | refinery integrity first ≤ 25 % | integrity > 0, raiders present | `shield.critical` — *{callsign}*, the refinery can't take much more. Stop those raiders now. |
| `shield.success.high` | 2 | once, end, essential | `opEnd` success, integrity ≥ 60 % | — | `shield.success.high` — Excellent work, pilot. The refinery is secure. Harrow control reports all sectors operational. |
| `shield.success.low` | 2 | once, end, essential | `opEnd` success, integrity < 60 % | — | `shield.success.low` — Excellent work, pilot. The refinery is secure. Harrow reports heavy damage, but she's still running. |
| `shield.fail` | 1 | once, end, essential | `opEnd` failed, integrity 0 | — | `shield.fail` — *{callsign}*, we've lost the installation. Disengage. We'll regroup and reassess. |

### Convoy

| Line | P | Flags | Trigger | Spoken only if | Variant (clip) — subtitle |
|---|---|---|---|---|---|
| `convoy.deploy` | 6 | once, essential | first live frame of the deploy phase | mission running | `convoy.deploy` — *{callsign}*, you're escorting the HTV Kessel. Keep the corridor clear and get her safely to the transfer buoy.<br>`convoy.deploy.2` — *{callsign}*, Command. Kessel is loaded and waiting at the berth. Stay with her all the way to the buoy. |
| `convoy.undock` | 5 | once | `opPhase` (deploy → escort) | tanker hull > 0 | `convoy.undock` — HTV Kessel is clearing the berth. Form up and prepare to move. |
| `convoy.ambush.1` | 4 | once, essential | `opWave` ambush 1 (interceptors ahead) | ambush ships alive | `convoy.ambush.1` — Hostiles on the convoy route, ahead of the Kessel. Protect her. We can't afford to lose that cargo. |
| `convoy.ambush.2` | 4 | once | `opWave` ambush 2 (flanking fighters) | alive | `convoy.ambush.2` — Contacts coming in on the flank. Fighters going for the tanker. |
| `convoy.ambush.3` | 4 | once | `opWave` ambush 3 (bombers astern) | alive | `convoy.ambush.3` — Bombers coming up astern. They'll go straight for the Kessel. |
| `convoy.ambush.4` | 4 | once | `opWave` ambush 4 (last, at the buoy) | alive | `convoy.ambush.4` — *{callsign}*, one more group, waiting at the buoy. Get her through. |
| `convoy.damage` | 3 | cd 25 s, essential | grouped tanker strikes: −8 hull points since the last report | hull > 0, raiders on the tanker; 25 s cooldown | `convoy.damage` — Command to *{callsign}*. Kessel is taking damage. Get those attackers off the tanker.<br>`convoy.damage.2` — Kessel's under fire. Clear them off her.<br>`convoy.damage.3` — The tanker's taking hits. Break up that attack. |
| `convoy.slowed` | 3 | once | tanker hull first < 50 % (the simulation caps her speed) | hull in (0, 50 %) | `convoy.slowed` — Kessel reports engine damage. She's slowing down. Keep them off her. |
| `convoy.critical` | 1 | once, essential | tanker hull first ≤ 20 % | hull > 0, raiders on the tanker | `convoy.critical` — *{callsign}*, Kessel's hull is failing. One more run and we lose her. |
| `convoy.clear` | 5 |  | all ships of an ambush destroyed, more ambushes to come | no hostiles | `convoy.clear` — Route's clear for now. Stay with her.<br>`convoy.clear.2` — That's the last of that group. Keep your eyes open. |
| `convoy.half` | 5 | once | tanker passes 50 % of her route with no hostiles (skipped if past 62 %) | route < 62 % | `convoy.half` — Kessel's halfway to the buoy. Keep that corridor clear. |
| `convoy.buoy` | 5 | once | tanker passes 92 % of her route | not arrived | `convoy.buoy` — Transfer buoy in sight. Nearly there. |
| `convoy.success.high` | 2 | once, end, essential | `opEnd` success, hull ≥ 60 % | — | `convoy.success.high` — Good work. Kessel has reached the transfer buoy. Convoy operation complete. |
| `convoy.success.low` | 2 | once, end, essential | `opEnd` success, hull < 60 % | — | `convoy.success.low` — Kessel's made the buoy. She's battered, but the cargo's intact. Good work. |
| `convoy.fail` | 1 | once, end, essential | `opEnd` failed, tanker hull 0 | — | `convoy.fail` — We've lost the convoy. Return to Harrow. |

### Intercept

| Line | P | Flags | Trigger | Spoken only if | Variant (clip) — subtitle |
|---|---|---|---|---|---|
| `intercept.deploy` | 6 | once, essential | first live frame of the deploy phase | mission running | `intercept.deploy` — *{callsign}*, we have unidentified contacts beyond the Harrow perimeter. Intentions unknown. Investigate and identify them.<br>`intercept.deploy.2` — *{callsign}*, Command. Something is running dark outside the perimeter. Find it and identify it. |
| `intercept.contact.1` | 4 | once, essential | `contact` UNKNOWN-1 | group on the scope, not identified | `intercept.contact.1` — Command is tracking an intermittent signal. Your sensors have the approximate position. Close the distance. |
| `intercept.closing` | 5 |  | sensor estimate error first ≤ 28 u for a group (once per group) | group not identified | `intercept.closing` — Signal's firming up. You're close.<br>`intercept.closing.2` — You're closing on it. Eyes open. |
| `intercept.ident.1` | 4 | once, essential | `identified` UNKNOWN-1 | group ships alive | `intercept.ident.1` — Contact confirmed. Hostile formation identified. They're moving towards the refinery. Intercept immediately. |
| `intercept.contact.2` | 4 | once | `contact` UNKNOWN-2 | not identified | `intercept.contact.2` — *{callsign}*, Command has a second signal. Same pattern as the first. Check your sensors. |
| `intercept.ident.2` | 4 | once | `identified` UNKNOWN-2 | alive | `intercept.ident.2` — Second group confirmed hostile. Bombers at the core again. |
| `intercept.bombers` | 4 | cd 40 s | 8 s after identification, that group's bombers alive and closer to their target | same, re-checked; 40 s cooldown | `intercept.bombers` — Those bombers are maintaining their course. Do not let them cross the refinery perimeter.<br>`intercept.bombers.2` — Their bombers haven't turned. Stop them before the perimeter. |
| `intercept.down` | 5 | once | `opClear` while the other group is not done; variant from the other group: not up / on the scope / identified | other group's state unchanged | `intercept.down.wait` — One group down. Stand by, we're still listening.<br>`intercept.down.scope` — One group down. The other contact is still on your scope.<br>`intercept.down.finish` — One group down. Finish off the other. |
| `intercept.imminent` | 1 | cd 30 s, essential | a raider or formation ship within 25 u of the perimeter box | still within 25 u; 30 s cooldown | `intercept.imminent` — *{callsign}*, they're almost at the perimeter. Stop them now. |
| `intercept.success` | 2 | once, end, essential | `opEnd` success | — | `intercept.success` — Threat eliminated. Harrow traffic control confirms the perimeter is secure. Well done. |
| `intercept.fail` | 1 | once, end, essential | `opEnd` failed, perimeter crossed | — | `intercept.fail` — Hostile contacts have crossed the perimeter. Disengage. We'll review the engagement. |

### Shared

| Line | P | Flags | Trigger | Spoken only if | Variant (clip) — subtitle |
|---|---|---|---|---|---|
| `shields.down` | 5 | cd 45 s | player shields go from > 0 to 0, hull > 25 % | shields still 0; re-armed only after recharging past 50 %; 45 s cooldown | `shields.down` — *{callsign}*, your shields are down.<br>`shields.down.2` — *{callsign}*, shields are down. Careful out there. |
| `hull.critical` | 3 | cd 45 s, essential | player hull ≤ 25 % | still ≤ 25 %; re-armed above 50 %; 45 s cooldown | `hull.critical` — *{callsign}*, Command. Your hull is critical. Watch yourself out there.<br>`hull.critical.2` — *{callsign}*, you're badly hit. Ease off if you need to, but keep them busy. |
| `ship.destroyed` | 1 | once, end, essential | `destroyed` with hull 0 | — | `ship.destroyed` — Command to all stations. We've lost contact with *{callsign}*. |

Flags: *once* = at most once per mission; *cd* = cooldown in mission time (the line, or its group); *end* = the mission is over after it, nothing else is said; *essential* = fetched while the briefing is up.

Clips: 65 line clips + 7 callsigns + the shared "Command to" clip = **73**.

## C4. Variation, priority and repetition

- **State first.** These variants come from the mission state, never by chance:
  - each Shield wave and each Convoy ambush has its own line;
  - success lines follow the refinery or tanker condition;
  - "one group down" follows the other group's state.
- **Shuffle bag** for interchangeable variants (deployment, sector damage, tanker damage, wave break, closing, clear, bombers, shields, hull). It never plays the same variant twice in a row. Its generator is seeded per page and is separate from the simulation's random streams; a unit test fails if `Math.random` is used.
- **Priority:**
  - p1–3 cut off lower priorities;
  - a line never cuts off another of the same priority;
  - a line with less than 0.6 s left finishes first, and the urgent line follows at once;
  - imminent-loss lines (`shield.critical`, `convoy.critical`, `intercept.imminent`) are p1 but not end lines.
- **No build-up:** one line plays, at most one waits, each has a time limit, each is checked against the state right before it is spoken, and nothing is said after the end line.

## C5. Restore

On a restore (`restored()` per mission module), every moment the restored state shows as already past is marked as said:
- deployment and undocking;
- waves and ambushes already sent;
- contacts and identifications;
- one group down;
- halfway and buoy;
- refinery or tanker critical, "slowing down", and "not a scratch".

Repeating warnings that still hold (critical hull, shields at zero, raiders near the perimeter, bombers still pressing on) restart their cooldown instead of playing again.

Tested in unit tests (one restore per mission) and in a browser (K15): the mission is resumed in a **fresh page**, the reload case, where nothing survives but the snapshot.

## C6. Tests

| Suite | Result |
|---|---|
| Unit (`npm test`) | **174 / 174** (comms: 20 from Stage B, adapted to variants, + 11 new) |
| `comms.mjs` K0–K15 | **16 / 16**. K1, K4–K6, K12 and K0 come from a rerun after the K6 test fix (see below); the rest come from the full real-time run. |
| `classicHash.mjs` | **12 / 12** missions identical to the pre-2.2 baseline |
| `sortie.mjs` | **62 / 62**, incl. S13e fingerprint `e2e86078`. The first run had 61/62: S2e (one Space press right after a held mouse burst gave +0 shots). It passed on the rerun (+1). This is a keyboard timing check in the arena, where comms is idle. |
| `cockpit.mjs` | **36 / 36** (mode-independence hashes `40fd9b81` / `5717b830`, budgets) |
| `restore.mjs` | **7 / 7** |
| `offline.mjs` | **6 / 6** |
| `menuInteractions.mjs` | **5 / 5** (desktop, landscape and portrait phone) |

**New unit tests (Stage C):**
- every subtitle is at most 20 words for all 7 ships, and every variant has its own clip;
- the callsign rule: the subtitle names the ship exactly when that ship's clip plays, in the same position, for all lines × 7 ships;
- the adjusted wording matches the mission data;
- variants never repeat back to back, and `Math.random` is never used;
- same-priority lines don't cut in, and a nearly finished line is never clipped;
- the chatter cap: a 4th non-urgent line is dropped, a wave call waits and expires, warnings are exempt;
- Shield: wave calls, break versus "not a scratch", and critical;
- Convoy: undocking, ambushes, grouped damage, slowing, critical, clear, halfway (and never late), buoy, and the success variants;
- Intercept: contacts, closing, identification, the three "one group down" variants, imminent, failure only on the perimeter reason;
- shields down: transitions only, never while the hull is critical, re-arms after recharge, nothing at mission start;
- restore in each mission: nothing replayed.

**Determinism:**
- Shield (K9): hashes are identical with comms on, voice and subtitles off, `?comms=off`, manifest 404 and damaged clips (`45d6dace` / `a03a7845`), unchanged since Stage B.
- Convoy (K14): `085ac2f2` / `d4c5d195`, identical with comms on, voice and subtitles off, `?comms=off` and files 404.
- Intercept (K14): `9e8ea84b` / `656dbf2e`, identical across the same four modes.

**Restore in a fresh page (K15).** Each mission was resumed in a new page from a mid-mission snapshot. Nothing already said was repeated, and new events were still reported:

| Mission | Said before the snapshot | Said after the resume |
|---|---|---|
| Shield | deploy, contact, break, wave 2, "not a scratch", wave 3 | nothing new in 25 s |
| Convoy | deploy, undock, ambush 1, clear, ambush 2 | damage, clear, halfway |
| Intercept | deploy, contact 1, closing, ident 1 | one group down, contact 2 |

**Test fix during the run (K6).** The deployment lines are now shorter (decision 5). In one run, the deployment had already finished before the refinery warning arrived. The old test assumed a 12 s deployment and expected an interruption.

The controller now logs when a line finishes (`done`), and K6 checks the order:
- if the warning arrived while the deployment was on air, the deployment must have been cut off;
- if it arrived later, the deployment must have finished first.

K6 also renders less often while fast-forwarding, so the overlap really happens. In the rerun the warning arrived during the deployment and cut it off: `played:shield.deploy → interrupted:shield.deploy (urgent shield.sector.F) → played:shield.sector.F`.

### Full missions in the browser (K13, real time)

| Mission | Pilot (ship) | Result | Lines played, in order (mission time) | Dropped |
|---|---|---|---|---|
| Shield | ace (viper) | success — All four raids beaten off | 0s `shield.deploy` · 5.1s `shield.contact` · 26.3s `shield.break` · 33.3s `shield.wave.2` · 55s `shield.clean` · 62s `shield.wave.3` · 83s `shield.sector.A` · 113.1s `shield.sector.E.2` · 131.2s `shield.break.3` · 138.2s `shield.wave.4` · 152s `shield.sector.F` · 171.8s `shield.critical` · 180.75s `shield.success.low` | — |
| Shield | idle (nova) | failed — Harrow Refinery was crippled | 0s `shield.deploy.2` · 5.1s `shield.contact` · 26.9s `shield.sector.F.2` · 57s `shield.sector.F` · 83.6s `shield.critical` · 87.1s `shield.sector.F.2` · 105.4s `shield.fail` | — |
| Convoy | ace (titan) | success — HTV KESSEL reached the outer transfer buoy | 0s `convoy.deploy.2` · 5.1s `convoy.undock` · 22.3s `convoy.ambush.1` · 37.5s `convoy.clear` · 57.4s `convoy.ambush.2` · 72s `convoy.damage` · 80.6s `convoy.clear.2` · 82.9s `convoy.half` · 92s `convoy.ambush.3` · 109.4s `convoy.clear` · 118s `convoy.ambush.4` · 128.7s `convoy.damage.3` · 130.5s `convoy.buoy` · 140.45s `convoy.success.high` | — |
| Convoy | idle (wraith) | failed — HTV KESSEL was destroyed | 0s `convoy.deploy.2` · 5.1s `convoy.undock` · 22.3s `convoy.ambush.1` · 59.1s `convoy.ambush.2` · 62.4s `convoy.damage` · 87.5s `convoy.damage.2` · 93.4s `convoy.slowed` · 100.2s `convoy.ambush.3` · 111.8s `convoy.critical` · 114.2s `convoy.damage.3` · 120.25s `convoy.fail` | — |
| Intercept | ace (phantom) | success — Both groups intercepted | 0s `intercept.deploy.2` · 3.1s `intercept.contact.1` · 31.2s `intercept.closing.2` · 33.8s `intercept.ident.1` · 38.9s `shields.down` · 51.8s `intercept.contact.2` · 87.5s `intercept.ident.2` · 94.93s `intercept.success` | intercept.down:chatter |
| Intercept | idle (zeus) | failed — Hostiles crossed the refinery perimeter | 0s `intercept.deploy` · 3.1s `intercept.contact.1` · 136.5s `intercept.imminent` · 143.05s `intercept.fail` | — |

Every line in these runs was checked against the facts recorded when it was offered:
- wave or ambush ships alive;
- refinery or tanker values at or past the threshold its words claim;
- route fraction for "halfway" (0.50–0.62) and "buoy in sight" (≥ 0.92);
- sensor error ≤ 28 u for "firming up";
- distance ≤ 25 u for "almost at the perimeter";
- integrity unchanged for "not a scratch".

The runs were also checked for:
- no once-only line twice, and no line inside its cooldown;
- at most 3 non-urgent starts in any 20 s;
- the correct end line for the real outcome, with nothing after it;
- no other ship's callsign.

**Result: 0 findings in all six runs.**

The chatter cap dropped one line, Intercept's "one group down", as specified.

**Not reached in these runs** (covered by the unit tests): `shield.sector.C`, `shield.sector.D`, `shield.success.high`, `convoy.success.low`, `intercept.bombers`, `intercept.down`, `hull.critical`, `ship.destroyed`.

## C7. Audio sizes and loading (measured)

**Clip library** (`public/comms/harrow/`, not in the shell precache: checked):

| | Stage B | Stage C |
|---|---|---|
| Clips | 20 | **73** (65 line variants + 7 callsigns + "Command to") |
| Opus/WebM total | 30,258 B | **113,651 B** (1,040–1,848 B per clip) |
| AAC/MP4 total | 55,656 B | **209,428 B** (1,845–3,440 B per clip) |
| `manifest.json` | 7,936 B | **28,773 B** raw, **5,809 B** gzip |
| Placeholder audio length | 5.5 s | 21.1 s |

A device downloads one format only. Chromium uses Opus.

**Per mission, for one ship (Opus / AAC):**

| Mission | Essential, fetched during the briefing | Everything that mission can say |
|---|---|---|
| Shield | 22 clips, 35.5 KB / 65.1 KB | 32 clips, 50.6 KB / 92.9 KB |
| Convoy | 15 clips, 24.0 KB / 44.3 KB | 26 clips, 40.9 KB / 75.3 KB |
| Intercept | 11 clips, 18.0 KB / 33.3 KB | 22 clips, 34.8 KB / 64.1 KB |

**Code** (raw / gzip, Stage B `7cc6bc9` → Stage C):

| File | Stage B | Stage C | When it loads |
|---|---|---|---|
| `comms-*.js` | 15,919 / 6,789 | **29,746 / 11,314** (+4.5 KB gz) | after start-up, when idle |
| `main-*.js` | 632,453 / 168,047 | 632,453 / 168,049 | start-up (unchanged; the gzip delta is the chunk's file name) |
| `boot-*.js` (Sortie) | 187,110 / 70,399 | 187,128 / 70,407 | start-up (+18 B: the comms chunk's file name) |
| `index.html`, `sw.js`, CSS | — | unchanged | — |
| **Production build** (no Sortie) | — | **byte-identical** to Stage B | — |

**Loading in the browser (K1, Shield, Viper):**
- arena briefing (no mission chosen): **0** requests;
- Shield briefing, after about 1.5 s: **3 requests, 29,892 B**, mostly the larger manifest; the essential clips continue in the background at 2 at a time;
- after LAUNCH: 12 files, 42,180 B;
- the deployment's voice was ready **151 ms** after the line was chosen (622 ms in the full run, still inside the 1.5 s window);
- the caption appeared 954 ms after LAUNCH (test polling included);
- compressed clips in memory: 13.4 KB;
- peak decoded audio: 81 KB, released after each line.

**Offline (K10):** the verified clip cache is `cd-comms-harrow-92b87c0ad6d7` (19 entries), separate from the shell cache. Offline, the next mission's lines played from it (8 from the cache, 0 missed).

**Recorded voice later (*estimate*).** The full script is 730 words, counted over all 65 variants. At about 2.6 words/s that is about 4.7 min of speech: about 0.85 MB in Opus at 24 kb/s, or 1.7 MB in AAC. That is inside the brief's 3–5 MB library target. The largest essential set, Shield's 22 clips, would be about 0.2 MB in Opus, inside the 1.5 MB target.

## C8. Captures

In `docs/phase2_3c_5/stage_c/`, taken during the K13 real-time runs (desktop, 1280 × 720):

| Mission | Deployment | Warning | Imminent loss | Completion |
|---|---|---|---|---|
| Shield | `kc-shield-deploy-desktop.png` | `kc-shield-warning-desktop.png` (Sector A) | `kc-shield-imminent-desktop.png` | `kc-shield-completion-desktop.png` (heavy-damage success) |
| Convoy (Titan / Wraith) | `kc-convoy-deploy-desktop.png` | `kc-convoy-warning-desktop.png` (tanker damage) | `kc-convoy-imminent-desktop.png` (Kessel 19 %) | `kc-convoy-completion-desktop.png` |
| Intercept (Phantom / Zeus) | `kc-intercept-deploy-desktop.png` | — (the bomber warning did not occur in these runs) | `kc-intercept-imminent-desktop.png` | `kc-intercept-completion-desktop.png` |

Caption layout with the longest (deployment) line: `k3-caption-desktop.png`, `k3-caption-landscape.png` and `k3-caption-portrait.png`. K3 passes: the caption is in view, and clear of the reticle, the objective panel, the instruments and the touch controls. `k1-deploy-desktop.png` shows the shortened Shield deployment.

## C9. Notes and limits

- **Still no voice.** Timing, ducking, the radio filter and priority have been exercised with tones. How the Captain sounds needs the voice decision.
- **Lines not reached in the scripted browser runs** are covered by unit tests against the same trigger code. These are the lines in K13's "never played" list: rarer outcomes such as a destroyed ship or a high-integrity Shield win, which the scripted pilot does not produce.
- **The chatter cap does drop lines.** In K13 the cap dropped Intercept's "one group down" (three non-urgent lines had started in the previous 20 s), as specified. If this turns out to cost useful objective updates in play, it is one constant (`CHATTER_MAX` in `controller.js`).
- **The manifest grew** from 7.9 KB to 28.8 KB raw, with 73 clips × 2 formats × hash. It is fetched once per page with the briefing, and served compressed if the host compresses JSON.
