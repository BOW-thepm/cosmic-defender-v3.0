# Phase 2.3c-5 — Command Communications: Stage A architecture proposal

Status: **proposal for review**. Nothing in this document has been implemented. No voice audio has been generated or downloaded.
Baseline: `feature/cosmic-defender-upgrade` at `64a5d91`, working tree clean (verified before starting).

Figures marked *estimate* are calculations from assumptions stated next to them. Nothing here has been measured yet; Stage D measures it.

---

## 1. What exists today (inspected)

| Area | What the code does now | What it means for comms |
|---|---|---|
| Simulation events | `src/sim/sortie/events.js`: a bounded (256) queue. The tick only appends; the render frame drains it (`present.js` `drain` → `handle`, plus `cockpit.js` and `boot.js` `onSimEvent`). It is not part of the state, never snapshotted or hashed. | This is the event interface to use. The comms controller becomes one more consumer of the existing drain, so no new event system and no change to the simulation. |
| Events available | `start`, `opWave` (index, name, bearing), `opPhase` (convoy undocking), `strike` (target refinery/tanker, sector, value %, heavy), `tankerLost`, `contact` (intercept group, bearing), `identified` (group, size), `opClear`, `waveClear`, `opEnd` (result, reason, rating), `damage` (player, shielded), `destroyed` (player). | They cover almost every trigger in the brief (mapping in section 4). The rest are read from state (integrity, hull, player HP, group positions), read-only. |
| State | `G.sortie.op`: `phase`, `t` (mission time), `wave`, `integrity/maxIntegrity`, `tanker.hull`, `groups[]` (ident, done, members), `result`, `reason`. | The controller checks these right before speaking, so a line is never about something already resolved. |
| Event loss | The queue drops events past 256 if ticks run without a render (fast-forward, `runTicks` in tests). | Comms must tolerate missed events. Milestones that matter (deploy, end) are also detected from state. |
| Audio | `src/audio/audio.js`: procedural WebAudio only, with no audio files. One `AudioContext`, created on the LAUNCH click (`boot.js` `initAudio`). Master gain `.72`; the music toggle mutes only the music gain. | Comms reuses the same context and adds its own gain node straight to the output, so the music toggle does not mute the Captain. No audio library is needed. |
| Settings | `src/core/settings.js`: optional fields inside the `cd_v3` save, sanitised with defaults; panel in `src/ui/settingsPanel.js` (menu). Sortie never writes storage. | Four optional comms fields; old saves get the defaults. Changed in the menu's settings panel; Sortie only reads them. |
| Offline | `build/sw-template.js`: precaches only the build's own bundle files (all or nothing) into `cd-shell-<version>`; anything else goes to the network uncached; on activate it deletes only other `cd-shell-*` caches. | Voice files stay out of the shell precache. They go in a separate Cache Storage bucket, `cd-comms-*`, which the shell's clean-up never touches (section 6). |
| CSP | `connect-src 'self'`. | Fetching same-origin audio and `decodeAudioData` need no CSP change. |
| Tooling | `ffmpeg` with `libopus` and the native `aac` encoder is installed here. | Encoding is local and free; no service is needed. |

---

## 2. Module boundaries

```
simulation (authoritative, unchanged)
   │ emit() → bounded event queue          read-only access to G.sortie.op, G.hp …
   ▼
present.js drain ──► cockpit / effects (as today)
          └────────► comms.onEvent(ev)      (one added line; no-op until comms loads)
                         │
        ┌────────────────┴────────────────┐
        │ comms/controller.js             │  pure logic: triggers, priority, cooldowns,
        │  + data/comms/<world>.js tables │  validity checks, queue; injectable clock
        └───────┬───────────────┬─────────┘
                ▼               ▼
     comms/audioManager.js   comms/subtitles.js
     (fetch, cache, decode,  (one DOM caption)
      play/stop, radio fx)
```

Rules that keep the simulation safe:
- **Comms never writes to `G`, never calls a simulation function, never changes timing.** It reads events and state. The tick and its hash cannot depend on it, because the simulation does not import it.
- **One boundary, guarded.** `present.js` calls `comms?.onEvent(ev)` and `comms?.frame(now)` inside `try/catch`. Any exception switches comms off for the session and logs once, so the frame loop is never interrupted.
- **Comms is loaded lazily** with `import('../comms/index.js')` after LAUNCH, as its own small chunk. If the chunk fails to load, the game plays exactly as today.
- **Clock.** Cooldowns and expiry use mission time (`op.t`, read-only), so a pause does not burn through them. Audio timing uses `AudioContext.currentTime`. Nothing runs on the simulation tick.

### Proposed files

```
src/comms/
  index.js          entry: initComms({ root, settings }) → { onEvent, frame, reset, pause, resume, qa }
  controller.js     rules engine: candidate lines, priority, single pending slot, cooldowns, expiry, validity
  triggers.js       event + state → candidate (per-mission trigger tables), damage aggregation
  audioManager.js   format choice, fetch, compressed cache, just-in-time decode, one voice channel, stop/fade
  radioFx.js        filter chain + procedural key-up/key-off clicks (no audio files)
  subtitles.js      one caption element, fade, timing without audio
  store.js          Cache Storage wrapper: verified put, match, version clean-up
src/data/comms/
  speakers.js       the Captain (display label COMMAND), future speakers by id
  harrow.js         Harrow line table (id, speaker, text, priority, ttl, cooldown, condition, audio key)
public/comms/harrow/
  manifest.json     library version; per line: duration, and for each format url, bytes, sha256
  <line-id>.<hash8>.webm / .m4a
scripts/comms/
  build.mjs         masters (WAV/FLAC) → loudness-normalised, encoded, hashed files + manifest
tests/unit/comms.test.js   controller logic with fake clock and fake audio
tests/e2e/comms.mjs        browser checks (section 9)
```

Adding a world later means a new `data/comms/<world>.js` table and a `public/comms/<world>/` folder. Adding a speaker means a new entry in `speakers.js`. The engine itself does not change.

---

## 3. Dialogue controller

### Priority (brief section 6)

| P | Class | Examples |
|---|---|---|
| 1 | Mission failure / imminent objective loss | failure lines; integrity or tanker hull below 20 % |
| 2 | Mission completion | success lines |
| 3 | Critical damage (objective or player) | sector damage, tanker damage, player hull critical |
| 4 | Detection / new wave | first contact, ambush, identification, escalation |
| 5 | Objective progress | undocking, convoy progress |
| 6 | Deployment | deploy lines |
| 7 | Acknowledgement | optional, none in the first library |

### One channel, at most one waiting line

- **Something is playing, and a new line arrives:**
  - P1–P3 cuts off a lower-priority line, with a short squelch.
  - Anything else goes into the single pending slot. A newer line of equal or higher priority replaces what is waiting there; a lower one is dropped.
  - There is never a backlog.
- **Every line has a time limit** (about 3–4 s for warnings, 8 s for deployment). A pending line that has waited past it is dropped.
- **Every line has a validity check**, run against the current state right before it is spoken: mission still running, group not already destroyed, tanker still alive, and so on. If it fails, the line is dropped and logged as "stale".
- **The mission ending** (`opEnd`, or the player's ship destroyed) clears the channel: the current line fades out and the pending slot is emptied. The end line plays, and nothing else is spoken in that mission.
- **Pause** stops the current line and clears the pending slot. Nothing replays on resume.
- **Restore** (snapshot) resets the controller. Lines whose moment has already passed in the restored state (the deploy line, a group already identified) are marked as spoken, so nothing replays out of context.

### Repetition and grouping

- Once-per-mission lines: deploy, undocking, identification per group, success, failure.
- Cooldowns per line and per category, in mission time. For example, sector damage at most once every 30 s and tanker damage once every 25 s.
- **Damage is grouped.** `strike` events add up over a 3 s window. A damage line fires only when integrity (or hull) has fallen by at least 8 points since the last report, and only for the sector that took most of the damage in that window. Single hits never trigger a line.

### Decision log

Every decision is recorded in a bounded ring of 64 entries: played, queued, replaced, dropped as expired, dropped as stale, cooldown, no audio. It is exposed as `__CD__.sortie.comms.log()` for tests and debugging.

---

## 4. Event → line mapping for Harrow (Stage C)

The brief's wording is kept wherever the simulation can confirm it. Where the script would state something the simulation does not guarantee, I've adapted it and marked it ⚠ for your approval.

| Mission | Line | Trigger | Checked before speaking |
|---|---|---|---|
| Shield | Deployment | first live frame with `op.phase` deploy (state; not only the `start` event) | mission running |
| Shield | First contact | `opWave` i = 1 | wave 1 hostiles alive |
| Shield | Sector damage ⚠ | grouped `strike` on the refinery (above) | integrity > 0; that sector is still the one being hit |
| Shield | Escalating attack | `opWave` i ≥ 3 (once) | hostiles alive |
| Shield | Success ⚠ | `opEnd` success | — |
| Shield | Failure | `opEnd` failed, refinery reason | — |
| Convoy | Deployment | first live frame | — |
| Convoy | Undocking | `opPhase` | tanker alive |
| Convoy | Ambush | `opWave` (first ambush; later ones share a cooldown) | hostiles alive |
| Convoy | Tanker damage | grouped `strike` on the tanker | hull > 0 |
| Convoy | Success | `opEnd` success | — |
| Convoy | Failure ⚠ | `opEnd` failed | — |
| Intercept | Deployment | first live frame | — |
| Intercept | Uncertain contact | first `contact` | that group not yet identified |
| Intercept | Identification | `identified` (once per group; the second shares a cooldown) | group still has members |
| Intercept | Threat escalation ⚠ | about 8 s after identification, if that group's bombers (`ti` 2, raid role) are still alive and closing on the perimeter (state) | same check, re-run at speak time |
| Intercept | Success | `opEnd` success | — |
| Intercept | Failure | `opEnd` failed, perimeter reason | — |

**⚠ Adaptations proposed:**
1. **Shield sector damage** names the sector actually hit. Raids aim at sectors A, C, D, E and F (from `missions.js`); only F is the tank farm. The line becomes "Refinery control reports damage to Sector D. Break off those attackers." Sector F alone keeps "…before they reach the tank farm." That is 5 recorded variants (about 4 s each).
2. **Shield success** can come with the refinery at 21 % (seen in the 4b captures), so "all sectors operational" would be false. I propose two variants: integrity at or above 60 % keeps the brief's line; below 60 % it becomes "The refinery is secure. Harrow control reports heavy damage, but she's still running."
3. **Convoy failure:** there is no recovery point in the world. I propose "Return to Harrow" instead of "the designated recovery point". Or keep the original as a plain order; your call.
4. **Intercept escalation** plays only when the state confirms bombers are alive and closing.
5. **Missing case:** the player's ship can be destroyed, which ends the mission without an operation result. The script has no line for it. I propose one P1 line in the Captain's voice, for example "We've lost Viper's signal. All stations, Harrow is uncovered." Or stay silent; your call.
6. **Player damage** (hull critical, shield low) is in the brief's event list but has no script. I propose at most one optional line: hull below 25 %, once per mission, P3. Text to be agreed, or left out of the first library.

**Callsign (decision needed).** The script addresses the player as "Viper", but the player can fly any of 7 ships. Options:
- **(a) Recommended:** record the callsign as a short separate clip per ship ("Viper," "Titan," "Zeus," …, about 1 s each), played right before the lines that address the pilot. A short break after a callsign sounds natural on a radio.
- **(b)** Use a fixed pilot callsign whatever the ship.
- **(c)** Use callsign-free wording ("Pilot, this is Command.").

**Briefing.** The Captain does not speak over the briefing screen. There has been no user gesture yet at that point, so browsers would block the audio anyway. The first transmission is the deployment line, right after LAUNCH (which is a gesture).

---

## 5. Audio manager and radio identity

**Format.**
- Ship each line in two formats: Opus in WebM (about 24 kb/s mono) and AAC-LC in MP4 (about 48 kb/s mono). The manager picks one per device with `canPlayType`, then confirms that the first decode succeeds; if Opus fails, it falls back to AAC once.
- Each device downloads only one format.
- Safari's `decodeAudioData` support for Opus is the main compatibility question, and why AAC is there. It will be checked in Stage D in Chromium and WebKit headless.

**Memory.**
- Compressed bytes are kept in a small map for the active mission only.
- A line is decoded just in time, asynchronously (`decodeAudioData` does not block the main thread), and at most 2 decoded buffers are held: the current line and the pending one. They are released after playback and when the mission ends.
- *Estimate:* a decoded mono line at 48 kHz in float32 takes 192 KB per second, so a 6 s line is about 1.15 MB. The cap is therefore about 2.5 MB decoded at once, plus at most about 300 KB compressed for the current mission.

**Playback.**
- One `AudioBufferSourceNode` at a time, so only one Captain transmission ever plays.
- Chain: source → radio filter (bypassable) → comms gain → output.
- If a line has not decoded within 600 ms of its turn, the subtitle shows without voice and the line is not played late.

**Radio effects** (when the setting is on; designed to be subtle):
- high-pass at about 300 Hz, a gentle presence peak at about 2.2 kHz, low-pass at about 3.6 kHz, and light compression;
- a procedurally generated key-up click (about 60 ms) at the start and a softer key-off with a 120 ms noise tail at the end;
- no continuous static;
- the music dips by about 35 % during a transmission. This needs one small exported `duck()` in `audio.js`; the existing sound effects are unchanged.

**Browser restrictions.**
- The context is created and resumed on the LAUNCH gesture, as now.
- If the context is `suspended` or `interrupted` (iOS) when a line is due, the subtitle shows and the voice is skipped; no prompt appears.
- A failed fetch or decode marks that line "no audio" for the session and shows the subtitle; it is never retried in a loop.

**Loudness.** Masters are normalised by `scripts/comms/build.mjs` (ffmpeg `loudnorm`, about −16 LUFS, −1 dBTP) so every line sits at the same level.

---

## 6. Loading and offline strategy

**What is in the shell bundle (precached as today):**
- The comms code and the Harrow text tables, as one lazily loaded chunk, *estimated* at under 15 KB.
- As a bundle file it is part of the existing all-or-nothing shell precache, so **subtitles always work offline**, even with no voice files.
- Voice files are not bundled into JavaScript.

**Voice files:**
- They live in `public/comms/harrow/`. Vite copies `public/` as-is, and I expect it not to pass through the bundle hook that builds the precache list, so voice is not a mandatory install. Stage B verifies this in the built `sw.js`.
- File names carry a content hash.
- `manifest.json` lists the size and SHA-256 of every file.

**Loading order:**
1. On LAUNCH: fetch the manifest. It is small, and if it is unavailable, the session runs with subtitles only.
2. Then fetch the active mission's **essential** lines: deployment, its first warning, success and failure, plus the callsign clip. Fetches run in parallel, at most 2 at a time.
3. After deployment has played: fetch the rest of that mission's lines in the background, when the browser is idle (`requestIdleCallback`, falling back to `setTimeout`).
4. Other missions' lines are not fetched until that mission is chosen.

Nothing is fetched synchronously, and nothing waits on audio before the game starts or the mission launches.

**Offline caching** (from the page, using the Cache API; no service-worker change is needed):
- Cache `cd-comms-<library version>`.
- A file is stored only after its byte count and SHA-256 match the manifest. Incomplete or corrupt downloads are never cached.
- When a newer library version is fetched, older `cd-comms-*` caches are removed.
- The shell cache (`cd-shell-*`) is untouched. The service worker only deletes caches with its own prefix, so a game update does not wipe the voice files, and a voice update does not invalidate the shell.
- Offline, lines come from the cache. A line that was never downloaded plays as subtitle only.
- Storage persistence stays as it is now (`requestPersistence` after a mission).

---

## 7. Budgets (all *estimates* until measured in Stage D)

| Item | Assumption | Estimate | Brief target |
|---|---|---|---|
| Harrow script, all lines incl. 5 sector variants, 2 success variants, 7 callsigns, 2 optional lines | about 360 words at about 2.6 words/s, plus pauses | about 150 s of speech | — |
| Library, Opus 24 kb/s | 3 KB/s | about 0.45 MB | 3–5 MB ✓ |
| Library, AAC 48 kb/s | 6 KB/s | about 0.9 MB | ✓ |
| Both formats on the server | | about 1.35 MB | (one format per device) |
| Essential per mission (4 lines + callsign) | about 22 s | about 70 KB Opus / about 130 KB AAC | ≤ 1.5 MB ✓ |
| Decoded at any moment | 2 buffers ≤ 6.5 s | ≤ about 2.5 MB | bounded ✓ |
| JS added to the initial page load | comms is a lazy chunk | about 0.2 KB (the guarded call sites) | — |

There is room to raise the bitrates if the voice sounds compressed, for example Opus at 32 kb/s and AAC at 64 kb/s, and still stay well inside the brief's targets. Quality comes first, as the brief says.

---

## 8. Settings

These are optional fields in the existing `settings` object; absent means default, so existing saves are unchanged.

| Field | Default | Effect |
|---|---|---|
| `commsVoice` | on | voice playback on or off |
| `commsSubs` | on | captions on or off |
| `commsFx` | on | radio filtering and clicks |
| `commsVol` | 0.8 | comms gain, independent of music |

- The four settings go in a new "COMMUNICATIONS" section of the existing settings panel in the menu.
- Voice off with subtitles on works; so does voice on with subtitles off.
- Sortie reads the settings (and listens for changes) but never writes them, keeping the rule that Sortie never writes storage.

**Subtitles** (`.sx-comms`, one element in the cockpit root):
- A small "COMMAND" kicker in the accent colour above the line.
- Fade in over 0.2 s. It stays for the audio's length plus 1.2 s; without audio, for max(2.5 s, words ÷ 2.8 s + 1 s).
- Placement, avoiding the reticle, the objective panel, the instruments and the touch controls:
  - desktop: lower left, above the instruments' left edge;
  - landscape phone: upper left, under the score;
  - portrait phone: between the reticle and the touch controls.
- It is added to the 4b.1 label placer's list of rectangles to avoid, so objective labels move around it.
- It is hidden under the briefing or debrief (`sx-modal`), and when the mission ends only the end line shows.

---

## 9. Validation plan (Stage B–D)

**Unit tests (fake clock and fake audio):**
- priority pre-emption;
- the single pending slot is replaced, not stacked;
- expired lines are dropped;
- stale lines are dropped, for example a group already destroyed;
- cooldowns and once-only lines;
- damage grouping: 30 strikes in 3 s produce one line;
- the end of the mission clears the queue;
- restore marks past moments as already spoken.

**E2E (`tests/e2e/comms.mjs`):**
- each mission's lines appear in the decision log only after their real event;
- no repeated warnings over a scripted 60 s defence;
- subtitles appear with voice off;
- with every `/comms/` request failing (404, timeout, corrupt bytes), the game launches and finishes with subtitles only and no page errors;
- with comms disabled, no fetches and no caption.

**Determinism:**
- the S13e fingerprint `e2e86078`, plus the same seed and inputs run with comms on, off and failing, giving identical hashes (as the cockpit C9a check does for cockpit modes);
- `classicHash` 12/12;
- `restore` and `offline` suites unchanged.

**Offline:**
- after a mission is played online, it plays offline with voice;
- an unplayed mission plays offline with subtitles;
- the shell cache name and contents are unchanged by comms downloads.

**Measurements reported:** file sizes per format, bytes fetched before the first line, time to first audible line after LAUNCH, decoded memory peak (counted from buffer sizes), and long-task count during play compared with comms off.

---

## 10. Voice production: options and licensing (decision needed before Stage B audio)

| Option | Cost | Quality | Licensing | Notes |
|---|---|---|---|---|
| **A. Human voice performer, recorded** | free if a volunteer; paid if hired (needs your approval) | best, and matches "real human commander" | needs a **written release**: perpetual, worldwide, use in the game and its marketing, editing and processing allowed | about 35 short lines; one session. **My recommendation for the final library.** |
| **B. Local open-weight text-to-speech** (for example Kokoro, Piper voices) | free, runs offline, no subscription | good, but at risk of sounding synthetic, which the brief wants to avoid; limited control of delivery | **each model and each voice has its own licence, and the training data matters**. I have not verified any of them and will not state a licence until it is checked at its source. | Model weights are hosted on huggingface.co, which this environment's network does not allow, so using one here would need a network change you approve. |
| **C. Commercial voice generation** | paid service or subscription | high | under the provider's terms | Excluded unless you approve it. |

No option imitates a specific real person or actor.

**Stage B placeholders.** The pipeline needs a few clips to prove itself: a deployment line, one urgent warning and one completion line. Choices:
- **(i) Preferred:** you, or someone you choose, record those three lines on a phone. I process them through the same pipeline.
- **(ii)** Clearly labelled development placeholders: a radio key-up and a short tone, with the subtitle carrying the words. They prove loading, priority and failure handling without a voice.
- **(iii)** A local text-to-speech engine installed from the Ubuntu archive, for example espeak-ng. It sounds robotic, its licence would need checking before use, and its clips would be dev-only, flagged `placeholder: true` in the manifest and excluded from builds.

Without a decision I would use (ii), which needs no licence and proves everything but the voice itself.

---

## 11. Risks

| Risk | Mitigation |
|---|---|
| Opus decode unsupported on some Safari versions | AAC fallback, chosen by capability and confirmed by the first decode |
| iOS audio session interrupted (calls, silent switch) | state check before each line; subtitles carry the message |
| Event loss when ticks run unrendered | milestones also detected from state; warnings are best-effort by design |
| Voice "late" relative to the action (decode or fetch) | 600 ms readiness limit, then subtitle only; essential lines prefetched |
| Captions crowding the HUD on small phones | fixed zones per layout, plus the 4b.1 placer avoiding the caption; checked at the 3 test sizes and 360×640 |
| `public/` files accidentally entering the shell precache | asserted in a build check (Stage B) |
| Storage eviction on mobile | voice simply re-downloads when online; subtitles always present |
| Script lines that over-claim | validity checks at speak time; the ⚠ adaptations above |
| Licence of voice assets | no asset is added until its licence is verified and recorded in the report |
| A comms error during play | try/catch boundary; comms switches itself off; the simulation never sees it |

---

## 12. Decisions requested before Stage B

1. Approve the module boundaries and loading/offline strategy (sections 2, 5 and 6).
2. Callsign handling: (a) per-ship callsign clips, (b) a fixed callsign, or (c) callsign-free.
3. The script adaptations marked ⚠ (sector variants, two success variants, convoy failure wording, escalation condition, the player-destroyed line, the optional hull line).
4. Voice production route for the final library (A, B or C), and the Stage B placeholder choice (i, ii or iii).
5. Music ducking during transmissions (a small `duck()` export in `audio.js`): yes or no.
