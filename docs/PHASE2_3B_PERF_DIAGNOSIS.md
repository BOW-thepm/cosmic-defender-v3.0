# Phase 2.3b — Why `cockpit=off` was slower than cockpit on (iPhone XR)

Status: **diagnosis only. No game source changed.** Local commit, not pushed, not deployed. `main` untouched.

## 1. The report

On the iPhone XR (A12, 60 Hz, Low Power Mode off), phone held sideways (landscape):

| Run | avg fps | p50 | p95 | p99 | > 25 ms |
|---|---|---|---|---|---|
| Cockpit **on** (minimal) | 60 | 17 ms | 17 ms | 18 ms | 0.03% |
| Cockpit **off** | 32.7 (earlier run 28.6) | 25 ms | 62 ms | 77 ms | 49.13% |

## 2. Diagnosis

**`?cockpit=off` is not "the same page minus the 3D cockpit".** It brings back the Phase 2.2b SVG canopy: a full-screen
SVG with gradient-filled struts, translucent side panels and semi-transparent paths. The 3D cockpit hides that canopy.

**The canopy gets repainted because of the hit flash.** Every time the ship takes damage, the cockpit restarts a 0.6 s
full-screen `box-shadow` animation on the vignette (`.sx-vig.hit`, `src/sortie/cockpit.css` lines 13–16). The restart
also forces a synchronous layout (`void el.vig.offsetWidth`, `src/sortie/cockpit.js` line 133). An animated `box-shadow`
cannot run on the compositor: the browser repaints the whole screen-sized region on every frame of the animation. That
region includes everything painted beneath the vignette in the same layer, which in off mode is the SVG canopy.

**On iOS that repaint is in the frame.** WebKit paints layer contents during the page's rendering update. At the XR's 2×
pixel density, a full-screen repaint is about 1.5 million pixels, done again for each of about 36 frames per hit. Every
hit therefore costs 0.6 s of heavy painting: of the vignette's gradient and blurred shadow in both modes, plus the
SVG canopy (several translucent, gradient-filled paths) in off mode. With the cockpit on, that load stayed within the
frame budget; with the canopy added, it did not. The result is alternating 16.7 / 33 ms frames: p50 25 ms, about half
the frames over 25 ms, about 30 fps average.

## 3. Evidence

Local reproduction (Chromium, emulating an iPhone XR in landscape: 896×414 CSS px at 2× density, iOS Safari's reported
2 CPU cores so the game picks the same `low` tier). Same ship, same seed, same scripted input timeline, same duration;
configurations interleaved. The same-inputs check (cockpit test C9a) separately gives an identical simulation state
for on and off.

**What is equal in both modes** (answers questions 1, 2 and 5):

| Measured | Cockpit on | Cockpit off |
|---|---|---|
| Quality tier / resolution scale | low / 1.25 | low / 1.25 (one run stepped to 1.0 late) |
| Simulation ticks in 30 s | 1,974 / 1,971 | 1,971 / 1,971 |
| Script time | ≈ 47 ms/s | ≈ 47 ms/s |
| Style recalcs / layouts | ≈ 52 / 21 per s | ≈ 53 / 21 per s |
| Draw calls / triangles (median) | 19 / 5.0 k | 17 / 4.8 k (the cockpit's own 2 meshes) |

`cockpit=off` changes no renderer setting: not the pixel ratio, quality tier, render size, tone mapping or shadows.
It only skips the 3D pass and leaves the SVG canopy visible.

**What differs: raster (painting) work, per 8 s of combat:**

| Variant (CSS/JS injected into the page for the test; source unchanged) | Raster |
|---|---|
| Cockpit on, as built | 215 – 301 ms |
| Cockpit off, as built | 337 – 444 ms |
| Off, canopy hidden | 249 – 254 ms (= cockpit on) |
| Off, canopy on its own compositor layer | 232 ms (= cockpit on) |
| Off, hit-flash animation disabled | 81 ms |
| **On, hit flash as an opacity fade of a pre-drawn glow on its own layer** | **64 ms** |
| **Off, the same** | **70 ms** |

Hiding the canopy brings off mode back to the on level. Taking the hit flash off the repaint path removes 70–80% of the
painting in **both** modes, after which the canopy no longer matters.

In Chromium this painting runs on separate threads, so the container's frame rate barely moved (43–49 fps in every
variant; the container is limited by software WebGL). That is also why the earlier container A/B didn't show the
problem. On the iPhone the same work sits on the frame's critical path, which is the mechanism behind the device
numbers. That last step is inferred from how WebKit paints; only the device can confirm it (section 5).

**The measurement harness (question 3).**
- The probe times consecutive `requestAnimationFrame` callbacks, counting only intervals that lie wholly inside live
  flight. Pauses, menus and intervals over 1 s are excluded.
- Its own work is identical in both modes: one small layout read per second.
- The cockpit-on run shows clean 16.7 ms frames (p99 18 ms), so the probe itself is not adding jitter.
- The off figures are real missed display refreshes, not a counting artefact.

**Throttling or refresh changes (question 4).** No sign of either.
- A Safari 30 fps cap (Low Power Mode, background or iframe throttling) gives a p50 of 33.3 ms and nearly 100% of
  frames over 25 ms. Off mode shows p50 25 ms and 49%: a mix of on-time and missed frames.
- The XR has a fixed 60 Hz display.
- Heat is a possible minor factor, since off ran after on, but it cannot explain a halving with p50 at 25 ms.

**Why the two off runs differ (28.6 vs 32.7).** Each launch takes a new random seed, and how often you are hit depends
on the mission and on your flying. The number of hits drives the repaint cost. The device runs were not
workload-identical; that is a probe limitation (section 4.3).

## 4. Proposed correction (for approval; not implemented)

### 4.1 Hit flash on the compositor (main fix, affects both modes)

- Draw the blue (shield) and red (hull) inset glows once, each on its own element.
- Promote each to its own layer (`will-change: opacity`).
- Flash by animating **opacity only** (1 → 0 over 0.6 s, ease-out) with the Web Animations API.
- Drop the `class` remove / `offsetWidth` / re-add restart, so damage no longer forces a synchronous layout.

The look stays the same colours, size and timing. Reduced motion keeps the flash off, as now. Expected effect, from
section 3: about 70–80% less painting during combat in both modes.

### 4.2 A fair A/B baseline

- `?cockpit=off`: no 3D pass **and no canopy**. This is the true "no cockpit" baseline for measuring the 3D cockpit's
  cost.
- `?cockpit=legacy`: the previous 2.2b SVG canopy, kept only for reference. Also give the canopy its own layer, so it
  is never repainted.

### 4.3 Probe additions, so device runs can be compared like for like

- Record the mission **seed** and the number of **hits taken** in the result.
- Accept `&seed=` so the on and off runs can fly the same mission.
- Interpret frame times together with hits per minute.

### 4.4 Tests

- An automated repaint check: during a scripted 10 s fight, painted screen area and raster time stay below a budget in
  every cockpit mode. Today that would fail, in both modes.
- C9a / S-suite / reduced-motion regressions unchanged.
- A visual before/after of the flash.

## 5. Confirming on the device (after the fix is approved and built)

Run the same pairs, landscape and portrait, alternating the order: off first, then on, then off again. Use the same
`&seed=` on each pair and note the hits count in each result. Expected: off ≈ on, both at 60 fps. If off is still
slower, the remaining cost is elsewhere, and the next step would be a Safari Web Inspector timeline on a Mac with the
iPhone connected by cable.
