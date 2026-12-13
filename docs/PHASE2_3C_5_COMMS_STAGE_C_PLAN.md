# Phase 2.3c-5 — Command Communications: Stage C implementation plan

Status: **plan for review. No Stage C code has been written.**
Baseline: `feature/cosmic-defender-upgrade` at `ab4b6e5`, with Stage B approved.

Stage C extends the approved Stage B engine to cover all three Harrow missions:
- the existing event queue, triggers, controller, audio manager, subtitles and offline cache;
- **tone placeholders only**.

No voice library is generated or commissioned. That waits for your approval of the Captain's voice identity and the production method (section 10).

Figures marked *estimate* are calculations. Stage C will measure them and report the measurements.

---

## 1. Goals and boundaries

| Requirement | How Stage C meets it |
|---|---|
| Complete mission-specific dialogue | 3 missions × deployment, contact, combat, objective updates, success and failure (section 3) |
| Contextual triggers, accurate state checks | Each line is offered on a real simulation event or state change, and its `valid` check runs again right before it plays (section 4) |
| Variation without repetition | Contextual variants first; otherwise a shuffle bag with no immediate repeat (section 5) |
| Priority and interruption | The Stage B rules, plus an "imminent loss" class and per-line interrupt rules (section 6) |
| Consistent callsign | One rule decides which lines address the pilot, enforced by a test (section 7) |
| Subtitles and radio | Same component and chain; long-line handling and a cap on captions (section 8) |

**Unchanged.** The plan changes none of the following:
- the simulation: no new events, no changes to mission state, enemies, scoring or timing;
- determinism: hashes are identical with comms on, off or failing;
- Classic;
- the `cd_v3` save, which Sortie never writes;
- the shell precache;
- the Three.js version;
- frame budgets;
- the phone protocol.

All new triggers read state that the simulation already holds. Every event they need already exists (section 4).

---

## 2. Engine changes (small, inside `src/comms/`)

| File | Change |
|---|---|
| `src/data/comms/harrow.js` | Splits into `harrow/index.js`, `harrow/shield.js`, `harrow/convoy.js`, `harrow/intercept.js` and `harrow/shared.js`. Same line format, plus `variants` (section 5) and an optional `interrupts` flag (section 6). |
| `src/comms/triggers.js` | Becomes a small dispatcher plus one trigger module per mission (`src/comms/missions/{shield,convoy,intercept}.js`), sharing helpers (damage grouping, once/rearm thresholds, the `running()` check). Each module exports `onEvent`, `frame`, `reset` and `restored`. |
| `src/comms/controller.js` | Variant selection (shuffle bag); "imminent" interrupt class; a cap on lines per window (anti-chatter, section 6). The log records the variant and the state values that justified the line. |
| `src/comms/index.js` | Per-mission essential set for briefing prefetch. The rest loads at idle after LAUNCH (unchanged mechanism). |
| `scripts/comms/build.mjs` | Unchanged pipeline. One placeholder tone per clip key, with a distinct pitch contour per category so testers can tell warnings from progress by ear. |

The comms chunk stays lazy. The main bundle only changes if the hook does, and the plan doesn't touch the hook.

---

## 3. Dialogue inventory

**Key to the tables:**
- **P** is priority. 1 = failure or imminent loss, 2 = completion, 3 = critical damage, 4 = detection or new wave, 5 = objective progress, 6 = deployment, 7 = acknowledgement.
- **CS** means the line starts with the callsign clip.
- **V** is the number of variants (clips).
- The brief's wording is kept where the simulation confirms it.
- ⚠ marks wording I adapted so it stays true to the mission data. Each ⚠ needs your approval (section 11).

### 3.1 Operation Shield (four waves; the refinery must survive)

| Id | P | CS | V | Trigger | Spoken only if | Text (variant 1) |
|---|---|---|---|---|---|---|
| `shield.deploy` | 6 | ✓ | 2 | First live frame in `deploy` (done in B) | mission running | *as Stage B (brief)* |
| `shield.contact` | 4 | ✓ | 1 | `opWave` i = 0 | wave-1 raiders alive | "Command to {cs}. Multiple contacts approaching the refinery. Intercept before they reach the perimeter." (brief) |
| `shield.wave.2` ⚠ | 4 | | 1 | `opWave` i = 1 | wave-2 ships alive | "Fighters inbound from the north, with an escort. They're heading for the process block." |
| `shield.wave.3` ⚠ | 4 | | 1 | `opWave` i = 2 | wave-3 bombers alive | "Two groups closing from opposite sides. Bombers on the berth and the crew habitat." |
| `shield.wave.4` | 4 | | 2 | `opWave` i = 3 | wave-4 ships alive | "More contacts inbound. They're concentrating their attack on the refinery. Stay alert." (brief) |
| `shield.break` | 5 | | 3 | `waveClear` with waves remaining | phase `break`, no hostiles | "That's the last of them for now. Next group's already forming up." |
| `shield.clean` | 7 | | 2 | `waveClear`, refinery took no damage during that wave | same, and integrity unchanged since the wave began | "Not a scratch on her. Nicely done." (occasional encouragement, at most once per mission) |
| `shield.sector.{A,C,D,E,F}` | 3 | | 2 each | Grouped refinery strikes (as in B) | integrity > 0; that sector still being hit | *Stage B text*, plus a second variant per sector: "Sector D is taking fire. Get those raiders off the station." |
| `shield.critical` ⚠ | 1 | ✓ | 1 | Integrity ≤ 25 % for the first time | integrity > 0, raiders alive | "{cs}, the refinery can't take much more. Stop those raiders now." |
| `shield.success.high` / `.low` | 2 | | 1 + 1 | `opEnd` success (as in B) | — | *as Stage B* |
| `shield.fail` | 1 | ✓ | 1 | `opEnd`, integrity 0 (as in B) | — | *as Stage B* |

The ⚠ wave lines are checked against `missions.js`:
- Wave 2: three fighters from the north aim at sector D, "Process & Heat Rejection", with three escort drones.
- Wave 3: bombers aim at sector A (receiving and the berth) and sector E (crew habitat), from opposite sides.

If the mission data changes, a unit test fails (section 9).

### 3.2 Operation Convoy (escort HTV Kessel to the transfer buoy; four ambushes set off by her progress)

| Id | P | CS | V | Trigger | Spoken only if | Text (variant 1) |
|---|---|---|---|---|---|---|
| `convoy.deploy` | 6 | ✓ | 2 | First live frame in `deploy` | running | "{cs}, you're escorting the HTV Kessel. Keep the corridor clear and get that tanker safely to the transfer buoy." (brief) |
| `convoy.undock` | 5 | | 1 | `opPhase` (deploy → escort) | tanker hull > 0 | "HTV Kessel is clearing the berth. Form up and prepare to move." (brief) |
| `convoy.ambush.1` | 4 | | 1 | `opWave` i = 0 | ambush ships alive | "Hostiles on the convoy route, ahead of the Kessel. Protect her. We cannot afford to lose that shipment." (brief, plus "ahead") |
| `convoy.ambush.2` ⚠ | 4 | | 1 | `opWave` i = 1 | alive | "Contacts coming in on the flank. Fighters going for the tanker." |
| `convoy.ambush.3` ⚠ | 4 | | 1 | `opWave` i = 2 | alive | "Bombers coming up astern. They'll go straight for the Kessel." |
| `convoy.ambush.4` ⚠ | 4 | ✓ | 1 | `opWave` i = 3 | alive | "{cs}, one more group waiting at the buoy. Get her through." |
| `convoy.damage` | 3 | ✓/– | 3 | Grouped tanker strikes: −8 hull points since the last report, at most one per 25 s | hull > 0, attackers alive | "Command to {cs}. Kessel is taking damage. Get those attackers off the tanker." (brief; the other 2 variants have no callsign) |
| `convoy.slowed` ⚠ | 3 | | 1 | Hull falls below 50 % (the simulation then caps her speed) | hull in (0, 50 %) | "Kessel reports engine damage. She's slowing down. Keep them off her." |
| `convoy.critical` | 1 | ✓ | 1 | Hull ≤ 20 % for the first time | hull > 0, attackers alive | "{cs}, Kessel's hull is failing. One more run and we lose her." |
| `convoy.clear` | 5 | | 2 | All ships of an ambush destroyed, more ambushes to come | no hostiles alive | "Route's clear for now. Stay with her." |
| `convoy.half` | 5 | | 1 | Tanker passes 50 % of her route | not arrived; no hostiles alive (otherwise skipped, not queued) | "Kessel's halfway to the buoy. Keep that corridor clear." |
| `convoy.buoy` | 5 | | 1 | Tanker passes 85 % of her route | not arrived | "Transfer buoy in sight. Nearly there." |
| `convoy.success` | 2 | | 2 | `opEnd` success (tanker arrived) | — | "Good work. Kessel has reached the transfer buoy. Convoy operation complete." (brief) |
| `convoy.fail` | 1 | | 1 | `opEnd`, tanker hull 0 (as in B) | — | *as Stage B* (approved wording) |

`convoy.success` variant 2 depends on the tanker's hull at the end, like Shield. At or above 60 %, variant 1 is spoken. Below 60 %, it becomes: "Kessel's made the buoy. She's battered, but the cargo's intact. Good work."

The ⚠ ambush lines match the mission data: interceptors ahead, a flanking attack, bombers astern, and a last ambush at the buoy.

### 3.3 Operation Intercept (two dark groups; identify each, stop both before the perimeter)

| Id | P | CS | V | Trigger | Spoken only if | Text (variant 1) |
|---|---|---|---|---|---|---|
| `intercept.deploy` | 6 | ✓ | 2 | First live frame in `deploy` | running | "{cs}, we have unidentified contacts beyond the Harrow perimeter. Their intentions are unknown. Investigate and identify them." (brief) |
| `intercept.contact.1` | 4 | | 1 | `contact` for UNKNOWN-1 | group spawned, not identified | "Command is tracking an intermittent signal. Your sensors have the approximate position. Close the distance." (brief) |
| `intercept.closing` | 5 | | 2 | Sensor estimate of a group tightens to ≤ 15 u (≈ 3–4 sweeps away from identification) | that group not identified | "Signal's firming up. You're close." |
| `intercept.ident.1` | 4 | | 1 | `identified` UNKNOWN-1 | group has members | "Contact confirmed. Hostile formation identified. They're moving towards the refinery. Intercept immediately." (brief) |
| `intercept.contact.2` ⚠ | 4 | ✓ | 1 | `contact` for UNKNOWN-2 | not identified | "{cs}, Command has a second signal. Same pattern as the first. Check your sensors." |
| `intercept.ident.2` ⚠ | 4 | | 1 | `identified` UNKNOWN-2 | members alive | "Second group confirmed hostile. Bombers at the core again." |
| `intercept.bombers` | 4 | | 2 | ~8 s after identification, bombers alive and closing (as in B) | same, re-checked | *as Stage B (brief)*, plus a second variant |
| `intercept.groupDown` | 5 | | 2 by context | `opClear` for the first group cleared, the other not done | other group not done | Second group already on the scope: "First group's down. The second contact is still on your scope." Not yet spawned: "First group's down. Stand by, we're still listening." |
| `intercept.imminent` | 1 | ✓ | 1 | Any raider or formation ship within 25 u of the perimeter box | inside 25 u and outside the box | "{cs}, they're almost at the perimeter. Stop them now." |
| `intercept.success` | 2 | | 1 | `opEnd` success | — | "Threat eliminated. Harrow traffic control confirms the perimeter is secure. Well done." (brief) |
| `intercept.fail` | 1 | | 1 | `opEnd`, perimeter reason | — | "Hostile contacts have crossed the perimeter. Disengage. We'll review the engagement." (brief) |

`intercept.groupDown` chooses its variant from state, not at random, because UNKNOWN-2 appears 18 s after UNKNOWN-1 is *identified*, which can be before or after the first group is destroyed.

### 3.4 Shared lines (all three missions)

| Id | P | CS | V | Trigger | Spoken only if | Text |
|---|---|---|---|---|---|---|
| `hull.critical` | 3 | ✓ | 2 | Player hull ≤ 25 % (as in B; re-armed above 50 %) | still flying | *as Stage B* + "{cs}, you're badly hit. Pull back if you need to — but keep them busy." |
| `shields.down` (optional, decision 4) | 5 | ✓ | 2 | Player shield reaches 0 from damage (`damage` event, `shielded` false) | shield still 0; hull > 25 % (otherwise `hull.critical` covers it) | "{cs}, your shields are down." / "Shields gone, {cs}. Careful." |
| `ship.destroyed` | 1 | | 1 | As in B | — | *as Stage B* |

### 3.5 Count (*estimate*)

| | Lines | Clips (incl. variants) |
|---|---|---|
| Shield | 16 ids (incl. 5 sector, 2 success) | 26 |
| Convoy | 14 | 19 |
| Intercept | 11 | 15 |
| Shared | 3 | 5 |
| Callsigns (B) | — | 7 |
| **Total** | **44** | **72** (20 exist from B; 52 new) |

**Speech time *estimate*:** about 640 words at about 2.6 words/s, plus pauses, gives about 270 s for the full Harrow library once recorded.

---

## 4. Trigger rules and state checks

**Rules for every trigger:**
- It reads `G` and `G.sortie.op` and never writes them.
- It uses only events the simulation already emits: `opWave`, `waveClear`, `opPhase`, `contact`, `identified`, `opClear`, `strike`, `tankerLost`, `damage`, `destroyed`, `opEnd`.
- Every other trigger is derived from state.

| Kind | Rule |
|---|---|
| Milestones (deployment, undocking, progress points) | Taken from **state** (phase, `tanker.s / tanker.length`), so an event dropped during fast-forward cannot lose them. Once per mission. |
| Thresholds (integrity, hull, tanker hull, player hull) | Once per mission. The player-hull threshold re-arms past a recovery level. |
| Grouped damage | Stage B's 3 s window and 8-point step, now also for the tanker. The line names the sector or tanker that took most of the window's damage. |
| Wave and ambush lines | Keyed by index from `opWave`. Validity: ships of that wave (`grp` prefix `w<i>.` / `a<i>.`) are still alive. A line about a wave that is already destroyed is dropped. |
| Distance checks (closing estimate, perimeter imminent) | Evaluated at most 4× per second of mission time, never every frame. They use the same geometry as the simulation (`PERIMETER`, `toModel`). |
| End | `opEnd` / `destroyed` → one end line, then the channel is closed for the mission (as in B). |

**Where a line could over-claim, it is gated:**
- "slowing down" only when the simulation's speed cap applies (hull < 50 %);
- "halfway" and "buoy in sight" from the tanker's actual route distance;
- "almost at the perimeter" from a real distance;
- "not a scratch" only if integrity is unchanged for that whole wave;
- "second signal" only from the `contact` event for UNKNOWN-2.

**Restore.** After a snapshot restore, every milestone already past in the restored state is marked as said:
- waves or ambushes already sent;
- groups identified or cleared;
- progress points passed;
- thresholds crossed.

Nothing replays out of context. This extends Stage B's `restored()`.

---

## 5. Variation

1. **Context first.** Where the game state differs, the line differs. Examples: each wave and ambush has its own line, success varies by damage, and the group-down line varies by whether the second contact is up. This is the main source of variety, and it is always accurate.
2. **Shuffle bag for repeats.** A line with interchangeable variants (sector damage, tanker damage, wave break, hull critical, deployment) draws without replacement and never repeats the last variant used.
3. **Presentation-only randomness.** The bag uses its own small generator, seeded once per page session. It never touches the simulation's random streams, so hashes cannot change. The bag is kept in memory only; Sortie never writes storage.
4. **Rate limits on chatter** (section 6) keep the Captain from talking too much, the most common cause of perceived repetition.

---

## 6. Priority and interruption

The Stage B rules are unchanged:
- P1–3 interrupt lower priorities;
- one waiting slot;
- `ttl` expiry;
- the validity check at speak time;
- end lines clear the channel.

Stage C adds four things:

| Addition | Rule |
|---|---|
| **Imminent-loss lines** (`shield.critical`, `convoy.critical`, `intercept.imminent`) | P1, but not end lines: the mission goes on afterwards. They interrupt anything except another P1. |
| **No interrupting the same class** | A new line of the same priority never cuts one off; it waits in the slot. For example, a sector report never cuts off a sector report. |
| **Short lines are not cut** | A line with less than 0.6 s left finishes, and the interrupting line follows straight after. This avoids clipped words. |
| **Anti-chatter cap** | At most 3 non-urgent lines (P4–7) in any 20 s of mission time. Extra P5–7 lines are dropped and logged as "chatter". P4 lines wait for their ttl. P1–3 are exempt. |

**Interplay examples (to be tested):**
- A wave arrives while the break line plays: P4 waits, then plays.
- The tanker reaches 20 % during the ambush call: P1 cuts it off.
- The last raider dies while a sector report is pending: the report is stale, so it is dropped, and the success line follows.

---

## 7. Callsign policy

- The callsign is always the selected ship's, as a separate clip, never baked into a line. This is the approved Stage B decision.
- **Which lines use it.** Lines addressed to the pilot personally use it:
  - deployment lines;
  - the first contact or direct order of each mission;
  - imminent-loss and personal-danger lines;
  - failure lines that address the pilot.

  General situation reports and acknowledgements do not use it. This keeps the callsign meaningful rather than constant.
- **Position.** The callsign comes first ("Viper, …" / "Command to Viper. …"). The exception is `ship.destroyed`, where it comes last.
- **Enforced by a unit test:** a line's text contains `{cs}` exactly when its clip parts include the callsign, and in the same position. Every line × 7 ships renders the right name in the subtitle and the right `cs.<ship>` clip.

---

## 8. Subtitles and radio presentation

- **Same caption component and placement** as approved in B. It is labelled COMMAND, synchronised to voice start, and keeps clear of the reticle, objective panel, instruments and touch controls.
- **Long lines.** Deployment lines run 25–30 words. If a caption would exceed 3 lines at the current layout width, it is split at a sentence boundary into 2 pages. Each page is timed by its share of the words, so it never runs past the reticle area.
- **Text and clip stay in step.** A variant's subtitle is always the text of the clip actually playing. The log stores both, and the e2e tests compare them.
- **Radio chain, key-click and ducking are unchanged.** "Imminent" P1 lines add a second short key-click to sound urgent. There are no new visual effects.
- **Placeholder tones** get a pitch contour per category: rising for progress, falling for loss, and a double chirp for warnings.

---

## 9. Tests

**Unit tests (`tests/unit/comms.test.js`, fake clock):**
- every line has its clips, every clip is used, and every variant's text and clip align;
- callsign rule (section 7) for all lines × 7 ships;
- each trigger is offered only on its event or state, and dropped when stale. This uses state fixtures per mission phase (wave alive or dead, tanker hull 60 / 45 / 15 %, group spawned or identified or cleared);
- threshold once and re-arm behaviour;
- grouped tanker damage: 30 strikes in 3 s produce 1 line;
- variants: no immediate repeat over 100 draws, and the bag never reads simulation randomness;
- priority matrix (section 6), including no-cut-under-0.6 s and the anti-chatter cap;
- `restored()` at each milestone produces no replay;
- mission data guard: the ⚠ wave and ambush wording is checked against `missions.js` (aims, sides, bombers present).

**E2E (`tests/e2e/comms.mjs`, new groups after K12):**
- Each mission is flown by the scripted ace pilot to success and by an idle pilot to failure. The decision log is checked in order:
  - each line appears only after its real event;
  - the state recorded with it supports its text (for example, the tanker hull below 50 % when "slowing down" plays);
  - no line plays after the end line;
  - no warning repeats inside its cooldown;
  - at most 3 non-urgent lines in any 20 s.
- All 7 callsigns in each mission's deployment line.
- Captions at the 3 layouts, including a two-page deployment caption.
- Determinism: for **each of the three missions**, the same seed and inputs give identical hashes at two ticks with comms on, voice and subtitles off, `?comms=off`, and manifest 404.
- Restore in the middle of each mission: no replayed milestones.

**Regression:**
- `classicHash` 12/12;
- `sortie` (S13e `e2e86078`);
- `cockpit` (C9a / C14 hashes and budgets);
- `restore`, `offline` and `menuInteractions`;
- unit suite.

**Measured and reported:**
- clip count and bytes per format;
- per-mission essential set (bytes, requests);
- briefing prefetch;
- time to first line;
- decoded memory peak;
- comms chunk size before and after;
- start-up bundle (expected unchanged).

---

## 10. Assets and budgets

**Placeholders only.** 52 new tone clips, built locally with ffmpeg: free, no service, no licence question.

| *Estimate* | Placeholder (Stage C) | Recorded voice (later) |
|---|---|---|
| Library, Opus | ≈ 115 KB (≈ 1.6 KB/clip, as measured in B) | ≈ 0.8 MB (≈ 270 s × 3 KB/s) |
| Library, AAC | ≈ 200 KB | ≈ 1.6 MB |
| Essential per mission (deployment, first contact, damage, critical, outcomes, 1 callsign) | ≈ 15–25 KB | ≈ 150–250 KB Opus |
| Comms code chunk | 6.8 KB gz → ≈ 9–10 KB gz | — |
| Decoded at once | ≤ 2 buffers | ≤ ≈ 3 MB for a 15 s line pair |

These fit the brief's targets: 3–5 MB library and ≤ 1.5 MB essential, with room to raise the Opus bitrate for quality.

**Voice production is not decided here.** Recordings will replace placeholders key by key, with no code change, once you approve the Captain's voice identity and production method. The script in section 3 doubles as the recording script and can be reviewed independently.

---

## 11. Decisions requested before coding

1. **Line inventory (section 3):** approve, or mark lines to cut or reword. In particular the ⚠ lines:
   - Shield waves 2 and 3;
   - Convoy ambushes 2–4 and `convoy.slowed`;
   - Intercept second contact and identification;
   - `shield.critical`.
2. **Encouragement:** keep `shield.clean` (at most once per mission) as the Captain's occasional personal note, or drop it.
3. **Anti-chatter cap:** 3 non-urgent lines per 20 s. Approve, or choose another value.
4. **`shields.down`:** include it (the brief lists SHIELD_LOW), or leave player-shield events silent and rely on `hull.critical` only.
5. **Two-page captions** for long lines, or shorten the deployment lines in the script instead.

Without a decision on items 2–5 I would use what is written here.

---

## 12. Work plan and stop point

1. Split the data and add the variant and interrupt fields to the controller, with unit tests.
2. Shield triggers and lines, with unit and e2e tests.
3. Convoy, as step 2.
4. Intercept, as step 2.
5. Shared lines, two-page captions, placeholder clips, build manifest.
6. Full regression, measurements and captures (each mission's deployment, warning, imminent-loss and completion lines at the 3 layouts), then the Stage C report.

I'll commit locally only when Stage C is complete. Then I stop for approval. No push, no deploy, no change to `main`.
