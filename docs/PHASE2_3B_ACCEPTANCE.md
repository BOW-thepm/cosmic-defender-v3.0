# Phase 2.3b — Acceptance Check

Status: **Phase 2.3b provisionally accepted. Waiting for the real-device results. Phase 2.3c not started.**
Everything is local: no push, no deployment, no production change. `main` is untouched at `f5b30f2`.
`origin/feature/cosmic-defender-upgrade` is still `96d293f`.

Contents:
1. Real-device performance test (iPhone over local Wi-Fi)
2. Regression baseline, including T25f as a known pre-existing failure
3. Proposal: cockpit display setting (not implemented)
4. Review package (screenshots, device results, regression report, limitations, commit history)

---

## 1. Real-device performance test

### 1.1 How the build reaches the iPhone without pushing

This work was done in a cloud container, and the commits exist only there and in the bundle file sent with this
review (`cosmic-defender-2.3b.bundle`). A git bundle is the whole repository in one file. Cloning from it needs no
GitHub access and changes nothing on GitHub.

On your computer (Node.js 20.19 or later, on the same Wi-Fi as the iPhone):

```bash
git clone -b feature/cosmic-defender-upgrade cosmic-defender-2.3b.bundle cosmic-defender-2.3b
cd cosmic-defender-2.3b
git log --oneline -3
npm ci
npm run lan
```

`git log` should show the commit that added this document at the top. `npm run lan` (new, `scripts/serve-lan.mjs`) does three things:
- builds the game as a preview build would (`VITE_SORTIE=1`, so the hidden Sortie prototype is included; a normal
  production build leaves it out);
- serves the built files with `vite preview` on your local network only (not the development server, no hot reload);
- prints the two test addresses, for example `http://192.168.1.23:4173/?sortie=1&perf=1`.

If the computer asks whether Node may accept incoming connections, allow it for the private network only. Stop the
server with **Ctrl+C** when you are done. Don't run it on public or shared Wi-Fi.

Nothing is exposed to the internet. In the clone, `origin` is the bundle file itself, so a stray `git push` from it
cannot reach GitHub.

### 1.2 What was checked here first

The page was served exactly this way and opened from a non-localhost address in an iPhone-sized touch browser
(Chromium with iPhone 13 emulation, landscape and portrait, cockpit on and off). That address is an *insecure
context*, as your iPhone will see it:
- no page errors;
- the service worker correctly stays off (it needs HTTPS);
- there is no clipboard API.

Three probe changes came out of that check (measurement tool only, `?perf=1`; no gameplay or cockpit change):

| Found | Change |
|---|---|
| COPY did nothing without HTTPS (no clipboard on `http://192.168…`) | The JSON result now also appears in a text box: long-press, **Select All**, **Copy**. A one-line summary stays readable for a screenshot |
| The test also counted briefing, pause and debrief frames | It counts **only live flight**. You can start it at the briefing; it holds while paused or between missions and finishes after 60 s of flight |
| The box sat over the thumb-stick area | While recording it shrinks to one line ("REC 23/60 s"), top left, under the score, or below the instruments in portrait. Checked clear of the stick, FIRE/EMP/BOLT, instruments, banner and reticle in all four runs |

In that emulation all four runs held 59.7 fps. That is a desktop CPU pretending to be a phone; it proves the
procedure works, **not** the iPhone's performance.

### 1.3 The four runs

Before you start:
- **Low Power Mode off** (it caps Safari at 30 fps).
- Charger unplugged or plugged in, but the same for every run.
- Brightness about the same each time, other apps closed.
- Let the phone cool for a minute between runs.

> **Superseded (performance correction):** `cockpit=off` now means no cockpit at all; the 2D canopy these runs used is `cockpit=legacy`. Use the seeded, alternating procedure in [PHASE2_3B_PERF_CORRECTION.md](PHASE2_3B_PERF_CORRECTION.md) §5.

| Run | Hold the phone | Address |
|---|---|---|
| 1 | Landscape | `…/?sortie=1&perf=1` (3D cockpit on) |
| 2 | Landscape | `…/?sortie=1&perf=1&cockpit=off` |
| 3 | Portrait | `…/?sortie=1&perf=1` (3D cockpit on) |
| 4 | Portrait | `…/?sortie=1&perf=1&cockpit=off` |

For each run:
1. Open the address in Safari, holding the phone the right way **before** the page loads. Reload if you rotate.
2. At the briefing, tap **RUN 60 s TEST** in the probe box, then tap **LAUNCH**.
3. Fly normally for about a minute: turn, fire, use EMP and BOLT. The box counts "REC n/60 s".
4. When it shows **RESULT …**, tap pause (II), then tap **COPY**. A text box with the JSON appears: long-press it,
   **Select All**, **Copy**, and paste it into a note or message. If that's awkward, a screenshot of the RESULT line
   is enough.

**On "full cockpit" on a phone.** By the approved design (decision 3), phones never get the full desktop dashboard.
In landscape the 3D cockpit is the **minimal** frame (bow, outer struts, ≤ 7% lip). In portrait it is the **helmet** frame.
`?cockpit=full` is ignored on touch screens. So the "cockpit on" runs show `minimal` or `helmet` as the mode. That is
the cockpit an iPhone player gets.

### 1.4 Reading the results

The result line and JSON give these fields:

| Field | Meaning |
|---|---|
| `avgFps` | Average frame rate over the 60 s of flight |
| `p50` / `p95` / `p99` | Median, 95th and 99th percentile frame time (ms). At 60 Hz a frame is 16.7 ms |
| `slowPct` | Share of frames over 25 ms (visible stutter) |
| `tierStart → tier`, `dprStart → dpr` | Quality tier and resolution at the start and end. A drop means the game's quality governor had to lower the resolution or detail to keep up |
| `mode` | `minimal`, `helmet` or `off`: which cockpit was drawn |
| `calls`, `tris` | Draw calls and triangles of the last frame |

**60 fps achieved** (per run) if all of these hold:
- `p50` ≤ 17.0 ms,
- `p95` ≤ 20 ms,
- `slowPct` < 1%,
- `avgFps` ≥ 58,
- the tier did not drop during the run.

**Cockpit cost acceptable** if the cockpit-on run is within about 2 fps (`avgFps`) and 2 ms (`p95`) of the cockpit-off
run in the same orientation, and its tier is not lower.

Things to watch for:
- About 30 fps in every run, cockpit or not: Low Power Mode, or the phone is hot.
- About 120 fps (ProMotion): judge against 8.3 ms instead of 16.7 ms.
- Results differ by more than about 3 fps between repeats: thermal throttling. Let the phone cool and repeat the pair.
- A tier drop in the cockpit-on run only: the cockpit is what pushes the phone over budget. That would need action before 2.3c.

### 1.5 Device results

*To be filled in from your four results.*

| Run | Mode | avg fps | p50 | p95 | p99 | > 25 ms | Tier | Verdict |
|---|---|---|---|---|---|---|---|---|
| 1 Landscape, cockpit | | | | | | | | |
| 2 Landscape, off | | | | | | | | |
| 3 Portrait, cockpit | | | | | | | | |
| 4 Portrait, off | | | | | | | | |

iPhone model and iOS version: *(from the `ua` field and you)*.

---

## 2. Regression baseline

### 2.1 Results

All suites ran on the final 2.3b code (commit `36bcb5f`). Unit, sortie and cockpit ran again after the probe change in this acceptance check.

| Suite | Result |
|---|---|
| Unit (`npm test`) | **129 / 129** |
| Classic determinism (12 missions vs. the pre-2.2 baseline) | **12 / 12** identical |
| QA (`npm run qa`) | **64 / 65**, only T25f failing (known, see 2.2) |
| Restore | **6 / 7**, T25f (same) |
| Offline | **6 / 6** |
| Edges / corners | pass, 0 failures |
| Visual | **5 / 5** |
| Vessels | **13 / 13** |
| Sortie | **34 / 34** |
| Cockpit | **20 / 20** |
| Phone controller | **46 / 46** |

### 2.2 T25f: known pre-existing fixture failure

**What fails.** T25f checks that a Daily run, snapshotted mid-combat (fixture F6), restores correctly. Before the
restore checks, the test verifies its own fixture: F6 must include at least one power-up on the field. On 2026-12-12 the
fixture never gets one, so T25f reports "FAILED: fixture [power-up on field]".

**The restore itself works.** In the same run the restored copy matches the original **10/10** hashes, and the portrait
copy behaves as expected.

**Why.** F6 uses that day's Daily seed (`tests/e2e/restore.mjs`, line 96). Power-ups drop at random from that seed, and
the fixture tries 80 kills to get one. For 12 December's seed, no power-up drops in those 80 kills.

**Evidence:**

| Check | Result |
|---|---|
| `96d293f`: last pushed commit, before any local work, built and run unchanged (temporary worktree) | **FAIL**, identical: 7 enemies, 11+8 bullets, 0 power-ups |
| `f1a6cda`: the commit before 2.3b's implementation | **FAIL**, identical |
| Current code, unchanged test, browser date set to 2026-12-12 | **FAIL** (0 power-ups) |
| Same, dated 2026-12-10 / 11 / 13 / 14 / 15 | **PASS** each (1, 4, 1, 2, 1 power-ups; hashes 10/10) |

(`main` at `f5b30f2` is the original upload and predates the restore test, so it cannot run T25f.)

**Status.** Kept as a visible failure. The test was not weakened, skipped or changed. Suggested follow-up, for your
decision: build F6 from a fixed date, or force a power-up drop in the fixture, so the result no longer depends on the
calendar. The Daily mode itself would stay untouched.

### 2.3 Intermittent results seen in the 2.3b runs

- S2b/S2c (keyboard timing) failed once under full-suite load and passed on every rerun.
- C4 (cockpit lighting) failed once because the live simulation moved between its two frames. The test now holds
  the simulation while measuring and has passed every run since.

---

## 3. Proposal: cockpit display setting (not implemented)

**Goal.** Let a player choose how much cockpit they see in the Sortie, or switch the 3D cockpit off, without URL
parameters. Today the choice exists only as `?cockpit=…` and an unexposed `cd_v3.cockpitDetail` field.

**Control.** One row in Settings, matching the existing rows (a radio-style segmented control like "Touch movement"):

> **SORTIE COCKPIT** `AUTO` · `FULL` · `MINIMAL` · `OFF`
> *Auto picks the best cockpit for this screen.*

It appears only where the Sortie exists (preview builds); production stays as it is. It is reachable from the Settings
panel and, later, from the Sortie pause panel. It applies immediately, with no reload.

| Choice | Desktop / laptop | Phone landscape, short window | Portrait (phone, tablet) |
|---|---|---|---|
| **Auto** (default) | Full dashboard | Minimal frame | Helmet frame |
| **Full** | Full dashboard | Minimal frame (*Full needs a larger, non-touch screen*) | Helmet frame |
| **Minimal** | Minimal frame, visible instrument strip | Minimal frame | Helmet frame |
| **Off** | No 3D cockpit: the earlier 2D canopy outline and instruments | Same | Same |

Design points:
- **Approved limits hold for every choice.** Touch screens never get the full dashboard (decision 3), so `Full` is shown
  disabled on touch screens, with the note in italics above. Portrait always uses the helmet frame. "Helmet" is the
  portrait form of Minimal, not a separate choice.
- **Off** is also a comfort and performance option. It removes the 3D pass (no extra draw calls). The instrument values
  stay on screen and in the accessibility tree.
- **Auto keeps its low-power fallback** (full → minimal after 10 s at the lowest resolution). An explicit `Full` choice
  is respected. If the device can't keep up, the game's quality governor still lowers resolution as it does today.
- **Storage.** `cd_v3.cockpitDetail` becomes `auto | full | minimal | off`. It is written only when the player picks
  something other than Auto; anything unknown reads as Auto. A stored `helmet` from 2.3b reads as `minimal`.
  No other `cd_v3` field changes.
- **`?cockpit=`** keeps overriding the setting for testing.
- **Accessibility.** Radio group with labels, keyboard operable, the current choice announced, visible focus ring.

Tests it would need:
- unit: values, unknown values, the `helmet` migration;
- e2e: each choice × desktop / landscape / portrait gives the mode above; persistence across reload; the same Sortie
  state hash for every choice; `Off` adds no draw calls; `Full` is disabled on touch;
- the existing Classic, restore and offline suites unchanged.

Questions for you:
1. Should the setting appear in the Classic Settings panel at all while the Sortie is a hidden prototype, or only on Sortie pages?
2. Should an explicit `Full` also fall back to Minimal on low-power devices, as Auto does? (Proposed: no.)

---

## 4. Review package

| Item | Where |
|---|---|
| Desktop before / after | `docs/phase2_3b/implementation/10-desktop-before-after.jpg` |
| Phone landscape before / after | `docs/phase2_3b/implementation/11-landscape-before-after.jpg` |
| Phone portrait before / after | `docs/phase2_3b/implementation/12-portrait-before-after.jpg` |
| Other screens (1920×1080, 1366×768, short window, tablet, small phone) | `docs/phase2_3b/implementation/14-other-screens-after.jpg` |
| Wave banner placement | `docs/phase2_3b/implementation/15-banner-placement-after.jpg` |
| Seven-cockpit comparison | `docs/phase2_3b/implementation/13-seven-cockpits-desktop.jpg` |
| Device performance results | Section 1.5 (waiting for your runs) |
| Container performance measurements | `docs/PHASE2_3B_REPORT.md`, section 5 |
| Regression report | Section 2 above |
| Implementation report and deviations | `docs/PHASE2_3B_REPORT.md` |

### 4.1 Known limitations

- **60 fps on the iPhone is unverified** until the runs in section 1 are done.
- **Desktop GPU cost is measured only in software rendering.** The full dashboard adds about 3.9 ms per frame there (1.9 ms on
  low quality); live flight ran 28–29 fps with the cockpit against about 33 fps without. A real GPU should be much less affected; not yet measured.
- **Enemy bolts are hidden by the struts more often than enemies.** Worst: Phantom, 12% of bolt sightings, all at the screen sides. Reported, not limited.
- The cockpit displays show flight data only. Pause, briefing and debrief remain screen panels, as instructed.
- The cockpit layout can be chosen only through `?cockpit=` (section 3 proposes a setting).
- **T25f** is a date-dependent fixture failure (section 2.2).
- **`npm run preview` and `npm run lan` both listen on all network interfaces** (`preview: { host: true }` in
  `vite.config.js`, unchanged from earlier phases). On a trusted home network that is what the device test needs.

### 4.2 Local commit history

Commits on `feature/cosmic-defender-upgrade` that are not on GitHub, newest first (the commit that adds this document goes on top):

```
36bcb5f 2026-12-12 Phase 2.3b: 3D cockpit shell, onboard displays, responsive layouts, seven identities
f1a6cda 2026-12-12 Phase 2.3b discovery report: cockpit audit, concepts, plan and captures
4f4834b 2026-12-11 Phase 2.3a refinement report and before/after captures
bd1b1f5 2026-12-11 Phase 2.3a refinement: Titan, Zeus, Viper and Wraith airframes
d246e31 2026-12-11 Phase 2.3a visual review package (real captures, before/after)
0d0a03b 2026-12-11 Phase 2.3a step 7: report, test results, before/after screenshots
1a88aec 2026-12-11 Phase 2.3a: V2 compares the outward sides of the projected ship
6cb6941 2026-12-11 Phase 2.3a step 6: Sortie honours reduced motion (no camera roll or shake)
05a796d 2026-12-11 Phase 2.3a step 5: Seraph, Phantom and Nova detail
9ae6707 2026-12-11 Phase 2.3a step 4: Viper and Wraith side profiles
141e2d6 2026-12-11 Phase 2.3a step 3: Titan hammerhead gunship and Zeus carrier silhouettes
e0da156 2026-12-11 Phase 2.3a step 2: additive kit helpers barrelGeo and wedgeGeo
f592e6e 2026-12-11 Phase 2.3a step 1: vessel tests V1-V7 and pre-2.3a baseline
ee76a95 2026-12-11 Phase 2.3a vessel silhouette implementation plan (docs only, for approval)
8b985df 2026-12-11 Phase 2.3 design discovery report (docs only): vessels, cockpit, world, future theatres, roadmap
96d293f            (origin/feature/cosmic-defender-upgrade: last pushed commit)
```

`main`: `f5b30f2`, untouched.
