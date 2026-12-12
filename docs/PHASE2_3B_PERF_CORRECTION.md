# Phase 2.3b performance correction

Branch `feature/cosmic-defender-upgrade`, local only: nothing pushed or deployed, `main` untouched.
This follows the diagnosis in [PHASE2_3B_PERF_DIAGNOSIS.md](PHASE2_3B_PERF_DIAGNOSIS.md): on the iPhone XR, the old
`?cockpit=off` ran at about 30 fps while the 3D cockpit ran at 60. The cause was the hit flash. It was an animated
full-screen `box-shadow`, restarted with a forced layout, which repainted the whole screen on every frame of every
hit. In the old off mode that repaint also included the SVG canopy.

## 1. What changed

### Hit flash (`src/sortie/cockpit.js`, `src/sortie/cockpit.css`)

- **Before:** `.sx-vig.hit` animated `box-shadow` for 0.6 s. Every hit toggled classes and read `offsetWidth` to
  restart the animation, which forced a layout.
- **After:** two glow layers, `#sx-glow-sh` (blue) and `#sx-glow-hull` (red), each drawn **once** with the original
  first-keyframe shadow:
  - shield: `inset 0 0 120px rgba(90,200,255,.45)`;
  - hull: `inset 0 0 160px rgba(255,70,60,.6)`.

  Each layer rests at opacity 0 with `will-change: opacity`. A hit runs one Web Animation on **opacity only**
  (0.6 s). A new hit cancels the running one and starts again in its own colour, as before. There are no classes,
  no `offsetWidth` and no layout.
- **Same look:** the old animation shrank the shadow's alpha and blur together, so its visible strength fell
  roughly as (1 − ease‑out(t))². The opacity keyframes (`GLOW_FADE`) follow that curve: 1 · .39 · .10 · .01 at
  0 / 150 / 300 / 450 ms. A plain linear fade would have lingered visibly longer; measured, it was about 1.5× too
  bright at 150–300 ms.
- **Reduced motion:** unchanged in effect, so there is still no flash. `hitFlash()` returns early, and the layers are
  `display: none`, so they are not drawn at all.
- **Every cockpit mode:** the layers sit in the Sortie HUD root, above the canopy and the instruments, so every mode
  gets the same flash.

### Cockpit comparison modes (`src/sortie/cockpit3d/index.js`)

| URL | What you see | 3D cockpit pass | 2D SVG canopy |
|---|---|---|---|
| no parameter / `cockpit=auto` | approved 3D cockpit (unchanged default) | yes | hidden |
| **`cockpit=on`** | approved 3D cockpit, the same layout as the default on every screen | yes | hidden |
| **`cockpit=off`** | no cockpit frame at all; same instruments, reticle and vignette as the 3D cockpit | no | hidden |
| **`cockpit=legacy`** | the original Phase 2.2b 2D canopy, kept for reference | no | shown |

`full`, `minimal` and `helmet` keep working as before, as do the cd_v3 `cockpitDetail` setting and the seven
cockpit identities.

> **Changed meaning:** `cockpit=off` used to show the legacy canopy. That is now `cockpit=legacy`. The device
> results from the acceptance check (*off* 32.7 fps) were the legacy canopy **with the old flash**.

### Reproducible performance runs (`src/sortie/boot.js`, `src/sortie/perfProbe.js`)

- **`?seed=N`** (up to 10 digits) fixes the mission seed for every launch, *FLY AGAIN* included. Before this change,
  it applied only to the parked mission behind the briefing. Without the parameter, launches use a random seed as
  before.
- **`?perf=1&autopilot=1`:** the ship is flown by a fixed script of inputs computed from the simulation tick. It
  turns in a slow sine, works the throttle, fires in bursts, fires a heavy bolt every 4 s and EMP every 10 s. Human
  flight input is ignored. Together with `seed` and `ship`, every run simulates **exactly the same mission** at any
  frame rate and in any cockpit mode. When the ship is lost, the next mission launches by itself after the debrief
  (1.5 s).
- **The probe records:**
  - `seed`, `seedFixed`, `autopilot` and `ship`;
  - `hits`: hits taken *while recording*;
  - `missions`: launches during the recording;
  - `check`: the state hash at tick 1800, 30 s into the mission. The same `check` in two results proves they flew
    the same mission.

  The RESULT line shows the seed and the hits. Flight-only gating, the 60 s length and the existing fields are
  unchanged.
- **Copying on iOS Safari:** unchanged and still works. Over plain http there is no clipboard, so the JSON appears in
  a selected box to long-press and copy.
- These are URL-only test aids, active only with `?perf=1`. Without that parameter nothing changes: the step
  function and the inputs are exactly as before.

### LAN test server (`scripts/serve-lan.mjs`)

`npm run lan [port] [seed]` now prints, per network address, the ON, OFF and LEGACY links with
`&perf=1&autopilot=1&seed=4242&ship=viper`, and the alternating order to run them in.

## 2. Before / after captures

**Hit flash:** frozen at 0, 150, 300 and 450 ms, shield and hull, 3D cockpit and legacy canopy, 1280×720.
`before` is the build before this change; `after` is this commit.
![flash before/after](phase2_3b/correction/flash-before-after.jpg)

Measured on the outer 160 px band, as the flash's added colour (flash frame minus the no-flash frame), 0–255 per channel:

| Mode | Hit | 0 ms before → after | 150 ms | 300 ms | 450 ms |
|---|---|---|---|---|---|
| 3D cockpit | shield (R,G,B) | 4.6 11.7 15.0 → 4.4 11.7 15.1 | 1.5 4.3 5.7 → 1.2 4.1 5.4 | 0.3 0.9 1.3 → −0.2 0.6 1.0 | 0 → 0 |
| 3D cockpit | hull | 29.9 4.0 1.3 → 29.8 4.0 1.4 | 11.5 1.2 0.1 → 11.0 0.9 −0.1 | 2.8 0.1 −0.2 → 2.1 −0.3 −0.5 | 0.2 → 0 |
| legacy canopy | shield | 4.6 11.1 14.0 → 4.6 11.1 14.0 | 1.6 4.2 5.5 → 1.3 3.9 5.1 | 0.3 1.0 1.4 → −0.1 0.6 0.9 | 0 → 0 |
| legacy canopy | hull | 27.7 4.4 1.8 → 27.7 4.4 1.8 | 10.8 1.5 0.4 → 10.3 1.1 0.1 | 2.6 0.3 0 → 2.0 −0.2 −0.4 | 0.2 → 0 |

Largest mean absolute difference over the band: **2.0 / 255**.

The peaks are identical. The fade differs by at most about 2 of 255 per channel, which is within the frame-to-frame
noise of the live scene.

**The three modes** at 1280×720, 844×390 and 390×844, in the same scripted fight:
![modes](phase2_3b/correction/modes.jpg)

**Flash in every mode** (hull hit, 0 ms):
![flash per mode](phase2_3b/correction/flash-modes.jpg)

## 3. Performance measurements

### Hit flash cost

**Diagnosis page** (iPhone-XR-like Chromium page): 896×414 at 2×, 2 cores, low tier, DPR 1.25. Same seed and
keyboard script, 24 s per run, traced for 8 s mid-run.

| Build | Mode | Raster ms / 8 s | Hit flash running |
|---|---|---|---|
| before | default (3D cockpit) | **252.5** | 97% of frames |
| before | old `off` (legacy canopy) | **432.0** | 96% of frames |
| after | `on` | **74.6** | flash on hits only (opacity) |
| after | `off` | **88.5** | 〃 |
| after | `legacy` | **79.1** | 〃 |

The other per-second costs were equal before and after: style, layout, script time, ticks and draw calls.

**C15:** the same page under the autopilot's scripted combat, with a flash every 250 ms (32 per 8 s, far more often
than real hits). It compares no flash, the new flash and the old technique re-created in the same page.

| Mode | No flash | New flash ×32 | Old flash ×32 | Added by new | Added by old | Glow-layer paints (new) | Vignette paints (old) |
|---|---|---|---|---|---|---|---|
| on | 457 ms | 487 ms | 3126 ms | **+30 ms** | +2669 ms | **0** | 393 |
| off | 474 ms | 482 ms | 2942 ms | **+8 ms** | +2468 ms | **0** | 402 |
| legacy | 499 ms | 486 ms | 3826 ms | **≈0** (−14, noise) | +3327 ms | **0** | 380 |

Raster time per 8 s of trace.

Across 32 flashes per trace, the new glow layers were painted **0 times**. The old flash repainted the full-screen vignette on
every frame.

### Autopilot workload (finding, not changed)

The autopilot's sustained fire exercises the HUD more than the earlier keyboard script did. During it, these repaint
on most frames:

- the heavy-bolt button's cooldown;
- the instrument dash;
- the "RELOADED" message;
- the root layer.

On this machine that costs about 450–480 ms of raster per 8 s, compared with 50–80 ms without the autopilot. It is
the same in every cockpit mode, so the ON/OFF comparison stays fair. A human who keeps firing and using bolts would
see the same cost. It is outside the approved scope (hit flash only), so it is **reported, not changed**. It is a
good candidate for the next round: cooldown and reload indicators through transform or opacity.

### Identical workloads (C14)

Seed 777, Viper, autopilot, random human input fed on top. The input is ignored, as intended.

| Mode | Layout | Seed | check (tick 1800) | Hits | End hash |
|---|---|---|---|---|---|
| on | minimal (phone landscape) | 777 | `5717b830` | 6 | `5717b830` |
| off | off | 777 | `5717b830` | 6 | `5717b830` |
| legacy | legacy | 777 | `5717b830` | 6 | `5717b830` |
| off, real time, probe armed | off | 777 | `5717b830` | 6 | (at tick 1826) |

## 4. Tests

New and extended groups in `tests/e2e/cockpit.mjs`:

| ID | Checks |
|---|---|
| C9a | same inputs give the same state hash in **default, helmet, minimal, off, on, legacy** |
| C11a | glow layers carry the original shadows (120 px blue .45, 160 px red .6), rest at opacity 0, opacity-only layers, no vignette animation left |
| C11b | 0.6 s, opacity only, fade 1 · .39 · .10 · .01 at 0/150/300/450 ms (±.03), 0 at the end; a new hit restarts in its own colour (one animation) |
| C11c | 40 flashes in a row: **0 layouts** |
| C11d | on screen in each mode: blue edge for shield, red for hull, faded by 300 ms |
| C11e | same flash strength in on / off / legacy (within 25%) |
| C11f | a real simulated hit starts the flash |
| C12 | reduced motion: no animation, layers `display: none`, also past a real hit; all three modes |
| C13a–d | on = default layout with 3D pass and no canopy; off = no 3D pass, no canopy, instruments shown; legacy = canopy, no 3D pass; draw calls (3D pass adds 4–6) |
| C13e | `cockpit=on` keeps the C1 clearances: combat area, reticle and touch controls |
| C14a–b | same seed + autopilot: same tick-1800 hash, hits and end state in all modes; a real-time run with the probe armed reaches the same hash |
| C15a–b | scripted combat: new flash never repaints; adds < half the old technique's raster, in every mode |

### Regression results

Full regression, 12 December 2026, on this working tree:

| Suite | Result | Previous (`97098bb`) |
|---|---|---|
| Unit | 129/129 | 129/129 |
| Classic determinism (T38) | 12/12 identical to the pre-2.2 baseline | 12/12 |
| QA (build) | 64/65: T25f only | 64/65 (T25f) |
| Restore | 6/7: T25f only | 6/7 (T25f) |
| Offline | 6/6 | 6/6 |
| Edges (T28) | 0 failures (56/56 per check) | 0 failures |
| Visual (T37) | 5/5 | 5/5 |
| Vessels | 13/13 | 13/13 |
| Sortie | 34/34 | 34/34 |
| Cockpit | **36/36** (20 before + 16 new) | 20/20 |
| Phone controller | 46/46 | 46/46 |

The first QA attempt in the batch aborted because its preview server did not start within its 15 s limit: an
earlier measurement script of mine had left a server running and the machine was busy. I stopped that server and
reran QA alone: 64/65. The proxy refusals logged during the phone suite are the intended "outside hosts blocked"
checks.

## 5. Device test

Build and serve on the computer, with the phone on the same Wi-Fi:

```bash
npm run lan
```

The script prints three links per address, all with `&perf=1&autopilot=1&seed=4242&ship=viper`, ending
`&cockpit=on`, `&cockpit=off` and `&cockpit=legacy`.

**Before you start:**

- Low Power Mode off.
- Charger unplugged.
- Brightness fixed.
- Other apps closed.
- Let the phone sit for 2 minutes.

**Order:** alternate, so warm-up and heat affect both modes alike. Per orientation:

| Run | Mode | Landscape | Portrait |
|---|---|---|---|
| 1 | OFF | L1 | P1 |
| 2 | ON | L2 | P2 |
| 3 | ON | L3 | P3 |
| 4 | OFF | L4 | P4 |

**Each run:**

1. Open the link in Safari. Turn the phone to the orientation first, then reload.
2. Tap **RUN 60 s TEST**, then **LAUNCH**.
3. Put the phone down. The autopilot flies, and the test records 60 s of flight only.
4. When **RESULT** appears, long-press the JSON box, choose *Select All*, then *Copy*, and paste it into a note.
5. Close the tab and wait **1 minute** before the next link.

**Check before comparing:**

- All results show `"seed":4242`, `"autopilot":true` and `"ship":"viper"`.
- `check.hash` is the **same in every run**. Different hashes mean different missions, so discard that run.
- `hits` and `missions` should be equal or very close. They come from the same mission, but the 60 s window can
  start at slightly different points.

**Optional:** one LEGACY run per orientation, as a reference for the old 2D canopy.

**What to send:** the eight JSON results, or more. Mainly I need `avgFps`, `p95`, `p99` and `slowPct` per run. The
expectation is that ON and OFF are now close, with OFF equal or slightly faster.

## 6. Deviations and notes

- **Autopilot:** added so that "identical simulation workloads" holds on a phone, where a human cannot repeat the
  same inputs. It is only active with `?perf=1&autopilot=1`. The `?perf=1` step wrapper records the tick-1800 hash
  and otherwise calls the normal step unchanged.
- **`seed` is honoured by every launch.** It used to apply only to the parked mission. Tests that pass `?seed=` all
  launch with explicit seeds (Sortie 34/34 still passes).
- **Glow layers:** two always-present full-screen layers at opacity 0. Their memory is two composited layers, about
  1.3 MB each at the XR's resolution. They are never repainted after the first draw (C15a).
- **The fade uses keyframes, not a single opacity ramp:** a single ramp would not match the old look (section 1).
- **T25f:** a pre-existing, date-dependent failure (see the acceptance report). Today is 12 December, and the test
  fails identically on the untouched baseline.

## 7. Commit history (local, not pushed)

`origin/feature/cosmic-defender-upgrade` is at `96d293f`; `main` is at `f5b30f2` (untouched). Local commits since the last push, newest first:

| Commit | Summary |
|---|---|
| *(this commit)* | Phase 2.3b performance correction: opacity hit flash, cockpit on/off/legacy, seeded perf runs, tests C11–C15, report |
| `75e66fa` | Phase 2.3b: diagnosis of cockpit=off being slower on iPhone XR (docs only) |
| `97098bb` | Phase 2.3b acceptance check: iPhone test over local Wi-Fi, T25f baseline, setting proposal |
| `36bcb5f` | Phase 2.3b: 3D cockpit shell, onboard displays, responsive layouts, seven identities |
| `f1a6cda` | Phase 2.3b discovery report: cockpit audit, concepts, plan and captures |
| `4f4834b` | Phase 2.3a refinement report and before/after captures |
| `bd1b1f5` | Phase 2.3a refinement: Titan, Zeus, Viper and Wraith airframes |
| `d246e31` | Phase 2.3a visual review package (real captures, before/after) |
| `0d0a03b` | Phase 2.3a step 7: report, test results, before/after screenshots |
| `1a88aec` | Phase 2.3a: V2 compares the outward sides of the projected ship |
| `6cb6941` | Phase 2.3a step 6: Sortie honours reduced motion (no camera roll or shake) |
| `05a796d` | Phase 2.3a step 5: Seraph, Phantom and Nova detail |
| `9ae6707` | Phase 2.3a step 4: Viper and Wraith side profiles |
| `141e2d6` | Phase 2.3a step 3: Titan hammerhead gunship and Zeus carrier silhouettes |
| `e0da156` | Phase 2.3a step 2: additive kit helpers barrelGeo and wedgeGeo |
| `f592e6e` | Phase 2.3a step 1: vessel tests V1-V7 and pre-2.3a baseline |
| `ee76a95` | Phase 2.3a vessel silhouette implementation plan (docs only, for approval) |
| `8b985df` | Phase 2.3 design discovery report (docs only): vessels, cockpit, world, future theatres, roadmap |
