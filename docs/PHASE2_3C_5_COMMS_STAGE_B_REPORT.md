# Phase 2.3c-5 — Command Communications: Stage B report (prototype)

**Status: APPROVED and closed** (2026-12-13). Implementation commit `ab4b6e5`; not pushed, not deployed, `main` unchanged. The next step is the Stage C plan (`docs/PHASE2_3C_5_COMMS_STAGE_C_PLAN.md`), for review before any coding.

Baseline: `64a5d91`. The architecture follows the approved Stage A proposal (`docs/PHASE2_3C_5_COMMS_ARCHITECTURE.md`) and its decisions:
- seven separate callsign clips;
- the corrected script lines;
- ship-lost and critical-hull lines;
- tone-and-subtitle placeholders;
- music ducked to about two thirds.

**There is no voice in this stage.** Every clip is a synthesised two-tone radio chirp (0.16–0.45 s). Each one stands in for a recording that will later use the same key. No voice library was generated or commissioned, and no paid service or runtime AI is used.

All figures below are **measured**: in headless Chromium (SwiftShader, so frame times are far slower than on real hardware), with Node, ffmpeg and `gzip -9`. Nothing was tested on a device.

---

## B1. What was built

| Part | File | Role |
|---|---|---|
| Hook | `src/comms/hook.js` (main bundle, 0.9 KB raw) | The game's only link to comms. Calls do nothing until the module loads; the first error switches comms off for the session. |
| Rules engine | `src/comms/controller.js` | One channel and one waiting slot. Urgent lines (priority 1–3) interrupt lower ones. Lines expire (ttl), are re-checked just before they play (`valid`), and have once-only, cooldown and group rules, all in mission time. End lines clear everything. Decisions go to a 64-entry log. |
| Triggers | `src/comms/triggers.js` | Turn existing simulation events and state into line offers. Read-only. |
| Audio | `src/comms/audioManager.js`, `store.js` | Manifest, format choice (Opus/WebM, else AAC/MP4), fetch with size and SHA-256 checks, the `cd-comms-*` offline cache, just-in-time decode, one transmission at a time, radio filter, procedural key clicks, ducking. |
| Caption | `src/comms/subtitles.js`, `cockpit.css` (`.sx-comms`) | "COMMAND" above the line; fades in with the voice and out after it. |
| Entry | `src/comms/index.js` | Ties the parts together. Loaded with a dynamic `import()` when the page is idle, never on the start-up path. |
| Data | `src/data/comms/speakers.js`, `harrow.js` | The Captain, the 7 callsigns, the Stage B lines and clips. |
| Clip build | `scripts/comms/build.mjs` | Makes placeholders (or, later, normalises recordings), encodes both formats, content-hashes the names, writes `manifest.json`. |
| Assets | `public/comms/harrow/` | 20 clips × 2 formats plus the manifest. Not bundled into JS and not in the shell precache. |
| Settings | `src/core/settings.js`, `src/ui/settingsPanel.js`, `index.html` | Voice on/off, subtitles on/off, radio effect on/off, volume. Optional fields, so existing saves are unchanged. |
| Music ducking | `src/audio/audio.js` (`duckMusic`, `musicLevel`) | Music to 0.67× over about 0.1 s; back over about 0.5 s. |
| Integration | `src/sortie/present.js`, `boot.js`, `cockpit.js` | Guarded calls from the existing event drain and frame; begin, reset, restore and prepare hooks; objective labels avoid the caption. |

### Lines in this stage

| Line | Priority | Spoken when the simulation confirms… | Text (subtitle) |
|---|---|---|---|
| `shield.deploy` | 6 | the first frame of Shield's deploy phase | "{Callsign}, this is Command. Welcome to Harrow Industrial Zone. …Keep that installation operational." |
| `shield.sector.A/C/D/E/F` | 3 (urgent) | refinery strikes in a 3 s window and integrity at least 8 points below the last report; names the sector hit most | "Refinery control reports damage to Sector D. Break off those attackers." |
| `shield.success.high` | 2 | success with refinery integrity ≥ 60 % | "…Harrow control reports all sectors operational." |
| `shield.success.low` | 2 | success below 60 % | "…Harrow control reports heavy damage, but she's still running." |
| `shield.fail` | 1 | failure with refinery integrity 0 | "{Callsign}, we've lost the installation. Disengage. We'll regroup and reassess." |
| `convoy.fail` | 1 | failure with tanker hull 0 | "We've lost the convoy. Return to Harrow." |
| `intercept.bombers` | 4 | 8 s after identification, that group's bombers still alive and closer to their target | "Those bombers are maintaining their course. Do not let them cross the refinery perimeter." |
| `hull.critical` | 3 | player hull ≤ 25 % and > 0, mission running; re-armed only above 50 % | "{Callsign}, Command. Your hull is critical. Watch yourself out there." |
| `ship.destroyed` | 1 | the `destroyed` event with hull 0 | "Command to all stations. We've lost contact with {Callsign}." |

**One correction to the approved wording.** In Stage A I proposed that sector F keep "…before they reach the tank farm". Sector F *is* the tank farm, so once it has been hit that sentence would be false. The F line now reads "Refinery control reports damage to Sector F, the tank farm. Break off those attackers." This follows the rule that no line may claim something the simulation does not confirm.

**Callsigns.** Seven separate clips: `cs.viper`, `cs.titan`, `cs.zeus`, `cs.wraith`, `cs.seraph`, `cs.phantom`, `cs.nova`. They play before the line ("Titan, this is Command…") or after it ("…lost contact with Titan."), with an 80 ms gap.

---

## B2. Loading impact (measured)

Bundle sizes, Sortie build (`VITE_SORTIE=1`), before = `64a5d91`, after = this stage:

| File | Before raw / gzip | After raw / gzip | Change (gzip) | When it loads |
|---|---|---|---|---|
| `main-*.js` | 631,904 / 167,796 | 632,453 / 168,051 | +255 B | start-up |
| `boot-*.js` (Sortie) | 185,837 / 69,997 | 187,110 / 70,397 | +400 B | start-up (Sortie) |
| `boot-*.css` (Sortie) | 13,096 / 3,588 | 14,150 / 3,803 | +215 B | start-up (Sortie) |
| `index.html` | 22,051 / 6,236 | 23,401 / 6,386 | +150 B | start-up |
| `settings-*.js` | 6,130 / 2,458 | 6,581 / 2,615 | +157 B | settings panel |
| `settings-*.css` | 47,143 / 9,784 | 47,173 / 9,796 | +12 B | settings panel |
| `sw.js` | 3,777 / 1,722 | 3,805 / 1,734 | +12 B | service worker |
| `comms-*.js` (new) | — | 15,919 / 6,789 | +6,789 B | **after start-up, when idle** |

Production build (no Sortie, what the live site ships today): `main` +105 B, `index.html` +149 B, `settings` +169 B gzipped; there is no comms chunk and no `/comms/` request at all, because communications live only in Sortie. (gzip -9 figures.)

Start-up grows by about 1.0 KB (main + boot + boot CSS + HTML, gzip) gzipped. The comms code (6.8 KB gzipped) arrives on its own once the page is idle: 5,191 ms after the page opened in this software-rendered test. It is in the shell precache as part of the build, so captions work offline.

Network (K1, measured):

| Situation | Requests to `/comms/` | Bytes |
|---|---|---|
| Arena briefing (no mission chosen) | 0 | 0 |
| Shield chosen, briefing open about 1.5 s | 3 (manifest, the callsign, the deployment line) | 9,055 B |
| After LAUNCH, all Shield clips for that ship | 13 (manifest + 12 clips: callsign, deployment, five sector warnings, three outcomes, hull, ship destroyed) | 24,136 B |

- From LAUNCH, the voice of the first transmission was ready **177 ms** after the line was chosen; the caption appeared with it. The test observed the caption 947 ms after LAUNCH, which includes polling and slow software-rendered frames.
- No request is synchronous, and nothing waits on audio: LAUNCH, the simulation and the frame loop never block on it. If the voice is not ready within 1.5 s, the line goes out as a caption alone.

**Two loading fixes made during testing:**
- A clip load used to wait for its offline cache write, and clips were fetched with `no-cache`. A 1 KB clip took up to about 900 ms under load. Cache writes now happen in the background, and clips use normal HTTP caching (their names are content-hashed). The manifest is still fetched fresh.
- The chosen mission's essential clips (callsign, deployment, warnings, outcomes) are fetched while the briefing is up, so the first call has its voice at LAUNCH. Before this, the voice missed its window on the first launch of a page in about 6 of 7 cases.

## B3. Audio assets (measured)

| | Value |
|---|---|
| Clips | 20 (7 callsigns + 13 lines) |
| Opus/WebM, 24 kb/s mono, total | **30,258 B** (1.08–2.12 KB per clip) |
| AAC/MP4, 48 kb/s mono, total | **55,656 B** (2.03–3.92 KB per clip) |
| `manifest.json` | 7,936 B |
| Placeholder speech time | 5.49 s in total (each a 0.16–0.45 s chirp) |
| Per device | one format; Chromium picks Opus |
| In the shell precache (`sw.js`) | no (checked) |

These sizes are placeholders and say little about real voice: at these lengths the container overhead (about 1 KB) dominates. The Stage A estimate for recorded speech is about 3 KB/s in Opus and 6 KB/s in AAC; it will be measured when real recordings exist.

**Memory.**
- Compressed clips are held for the current mission only: 16,200 B for the Shield set after K1.
- Decoded audio exists only during a transmission and is released when it ends; the measured peak was 80,960 B.
- *Calculated:* a 12 s recorded deployment line would decode to about 2.3 MB at 48 kHz in float32, held for the length of the transmission only.

## B4. Behaviour

- **Priority, in the running game (K6):** a refinery warning that arrived while the 12 s deployment call was on air cut it off: `played:shield.deploy` → `interrupted:shield.deploy (urgent shield.sector.F)` → `played:shield.sector.F`. Nothing was left waiting.
- **No repeats (K4):** over 75 s of an undefended refinery (integrity down to 35 %), dozens of strikes produced two reports, 30.1 s apart.
- **Completion (K5):**
  - the scripted pilot won with the refinery at 21 %, which played `shield.success.low`, the "heavy damage" variant;
  - the idle pilot lost with the refinery at 0, which played `shield.fail`;
  - nothing was said after either.
- **Pause** stops the transmission and hides the caption. **After a restore**, the deployment is not announced again (K12).
- **Ducking (K11):** music level 0.28 → 0.20 measured during the ramp (target 0.188, which is 0.67×) → 0.28 again afterwards.

## B5. Tests

New: `tests/unit/comms.test.js` (20 tests), one settings test, and `tests/e2e/comms.mjs` (K0–K12). Results:

| Suite | Result |
|---|---|
| Unit (`npm test`) | 163 / 163 pass (incl. 20 comms, 1 new settings) |
| `comms.mjs` K0–K12 | 13 / 13 pass |
| `classicHash.mjs` (Classic determinism) | 12 / 12 missions identical to the pre-2.2 baseline |
| `sortie.mjs` | 62 / 62 pass |
| `cockpit.mjs` (incl. fingerprints, budgets) | 36 / 36 pass |
| `restore.mjs` | 7 / 7 pass |
| `offline.mjs` | 6 / 6 pass |
| `menuInteractions.mjs` | 5 / 5 pass (desktop, landscape and portrait phone) |

Simulation fingerprints (K9): with comms on, voice and subtitles off, `?comms=off`, manifest 404 and damaged clips, the same seed and inputs give **identical** hashes `45d6dace` (tick 1800) and `a03a7845` (tick 3600). The cockpit suite's mode-independence hashes (`40fd9b81`, `5717b830`) match the Phase 2.3b reports, and Sortie S13e still gives the headless fingerprint `e2e86078`.

Seven callsigns (K2): Viper, Titan, Phantom, Nova, Wraith, Zeus and Seraph each played their own separate `cs.<ship>` clip before `shield.deploy`.

Enabled / disabled / unavailable (K7, K8): voice off → caption only, 0 audio requests; subtitles off → voice only; both off → nothing shown or fetched; manifest missing, clips missing, clips damaged (SHA mismatch) or audio blocked by the browser → the caption still appears, the failure is reported in `comms()` status, nothing is retried and gameplay continues.

## B6. Captures

Kept in `docs/phase2_3c_5/`:

| File | Shows |
|---|---|
| `k1-deploy-desktop.png` | Viper deployment line, caption on desktop |
| `k2-titan-deploy.png` | Titan's callsign in the deployment line |
| `k3-caption-desktop.png`, `k3-caption-landscape.png`, `k3-caption-portrait.png` | caption placement clear of reticle and HUD on each layout |
| `k4-warning-desktop.png` | urgent Sector F damage warning |
| `k5-success-desktop.png` | completion line (heavy-damage success variant) |
| `k5-failed-desktop.png` | failure line |
| `k-settings-desktop.png`, `k-settings-portrait.png` | settings: voice, subtitles, radio effect, volume |

## B7. Limits and notes

- **No voice yet.** The radio filter, key clicks, ducking and timing have been exercised with chirps. How the Captain sounds can only be judged with recordings.
- **Caption timing without a recording** follows the text (2.8 words/s, at least 2 s), so a placeholder chirp does not cut a line short. With real recordings, the recording sets the pace.
- **Comms settings live in the menu's settings panel.** Sortie reads them and never writes storage; the voice cache uses Cache Storage, not the `cd_v3` save.
- **Bug fixed along the way:** `setSetting` merged values, so setting an optional value back to its default (for example `cockpitDetail` to auto) left the old value stored. Optional keys are now dropped when reset.
- **Seen in the landscape captures, not caused by this stage:** at mission start on a landscape phone, the large "OPERATION SHIELD" title overlaps the objective panel at the bottom of the screen. This comes from the 4b/4b.1 touch layout and is left for a presentation pass.
- **Scope kept for Stage C:** Convoy and Intercept deployments, first contact, undocking, ambush, tanker damage, identification, the remaining outcomes, and background loading for those missions.
