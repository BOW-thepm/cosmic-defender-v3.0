# Phase 2.3b: cockpit interior and onboard systems (discovery and implementation plan)

**Status: discovery only.** No game source, assets, tests or configuration were changed. Nothing was committed, pushed or deployed. Everything under "concept" is a proposal: the concept images were made by injecting a prototype cockpit into the running dev page from a scratch script (`docs/phase2_3b/concept-preview.mjs`). They are labelled **CONCEPT PREVIEW · NOT IMPLEMENTED** in every frame.

**Where the evidence is:** captures and measurements are in `docs/phase2_3b/`. The raw numbers are in `measurements.json`. All captures run the same scripted fight: seed 31, launched, then auto-aimed until the target is in front.

**Summary.**
- The current Sortie cockpit is a 2D layer. It has three parts:
  - an SVG canopy, the same for all seven ships;
  - a DOM dashboard;
  - one full-screen canvas for the combat symbology.
- **Proposal:** a lit, procedural 3D shell drawn in its own render pass, with onboard displays painted into one texture atlas.
- **What stays:** the head-up layer (reticle, brackets, lead marker, threat arrows, heading tape) remains the screen-space canvas it is today, so aiming stays pixel-exact and nothing in the shell can hide it.
- **Seven identities** come from one parametric builder and seven small data specs. They are visual only: no mechanic or balance value changes.
- **Measured cost (prototype, unmerged):**
  - 276–554 triangles;
  - three 512-px display canvases (0.85–1.36 MB);
  - painting the three displays took 2.4–9 ms in software GL (see §5).
- **Proposed budget:** ≤ 1,500 triangles, ≤ 4 draw calls, one display atlas repainted at 6–12 Hz. The budget must be confirmed on the iPhone before the layout is committed (§5, §7).

---

## 1. Audit of the current Sortie cockpit and HUD

### 1.1 Where it lives

| File | Lines | Role |
|---|---|---|
| `src/sortie/boot.js` | 200 | Entry, loaded only by the guarded dynamic import (`?sortie=1`, and `__SORTIE__` true in dev and preview builds only). Puts the Classic menu away, plugs into `modeHooks` (step, capture, render), runs briefing, flight and debrief, and exposes QA hooks. |
| `src/sortie/present.js` | 191 | Presentation of the simulation: pooled meshes, interpolation, camera placement (`placeCamera`: turn roll and hit shake, both off with reduced motion), and event effects. Calls `updateCockpit`. |
| `src/sortie/cockpit.js` | 339 | The cockpit (described below). Exports `hudState` for tests. |
| `src/sortie/cockpit.css` | 112 | Cockpit styling, touch and portrait rules, reduced-motion rules. |
| `src/render/sortieCamera.js` | — | `cockpitPose` (eye .7 above the plane, .4 forward, looking 30 ahead and 1.4 down) and `cockpitFov` (about 92° across; vertical clamped to 55–100°). |
| `src/sortie/environment.js` | 144 | Sortie world: grid, beacons, dust, stars, rocks. Not in scope. |

The cockpit draws these layers, back to front:
1. **WebGL world.** One `renderer.render(scene, camera)` per frame (`game/loop.js`).
2. **SVG canopy.** A bow and two struts in a 1000×1000 viewBox with `preserveAspectRatio="none"`, so it stretches with the window. It is the same for every ship; only the `--accent` edge colour changes.
3. **Vignette** `div`, which flashes on hits (CSS; off with reduced motion).
4. **Symbology canvas.** Full screen, DPR ≤ 2, cleared and redrawn every frame. It draws:
   - the reticle, which is projected from the real bolt line so it is exactly where bolts go, and turns amber when on target;
   - target brackets with hit pips, plus range and the lead diamond on the designated target;
   - threat arrows for enemies off-screen;
   - the heading tape;
   - hit and kill markers, score pop-ups and damage-direction arcs.
5. **Top strip (DOM):** pause, score, wave and hostiles, combo, and the "SORTIE · PROTOTYPE" tag.
6. **Dashboard (DOM):**
   - hull, shield and energy bars;
   - a 132 px radar canvas;
   - speed and throttle, ammo pips, EMP charge and the BOLT ready state.
7. **Banners and messages:** wave, sector clear, reload, low energy.
8. **Panels:**
   - The briefing and debrief are DOM modal panels.
   - Pause reuses Classic's `#pause-panel`, whose Exit button is relabelled.

**Data flow.** The cockpit only reads `G` and `G.sortie`. Simulation events are drained once per frame and are cosmetic only. DOM text is written only when a value changes (`ui/dom.js`). Nothing in the cockpit writes simulation state. This is why the determinism, snapshot and phone-protocol tests are independent of it, and the proposal keeps it that way.

**Touch and phones.**
- With `body.touch-ui`, the dashboard moves to the top and is scaled to .78 in landscape, .66 in portrait, and .62 when the screen is under 460 px high.
- The stick takes the lower-left quarter, and FIRE, EMP and BOLT the lower right.
- The S5 tests check that the dashboard never overlaps them and that the reticle stays at the centre, uncovered.

**Phone as controller.**
- The desktop shows the cockpit.
- The paired phone shows the controller page: a strip with link state, latency, hull, energy and wave; a pause button; the stick; and FIRE, EMP and BOLT (`tests/e2e/artifacts/sortie/phone-controller.png`).
- The phone never shows the cockpit. This must stay true: phone-as-main-screen is out of scope.

### 1.2 Measured cost today

These were measured with the dev build in SwiftShader. They are synchronous frames at the capture moment, mid-combat; numbers vary with explosions and bullets.

| View | Draw calls | Triangles | Geometries | Textures | Shader programs | JS heap |
|---|---|---|---|---|---|---|
| Desktop 1280×720 | 47 | 5,190 | 26 | 9 | 27 | 15.1 MB |
| Phone landscape 844×390 | 40–73 | 4,840–5,104 | 26 | 7 | 27 | 14.6 MB |
| Phone portrait 390×844 | 71 | 4,988 | 26 | 7 | 27 | 15.2 MB |

The 2.3a Sortie suite (S5) records 71–73 draw calls and 4,988–5,104 triangles across seven viewports, which agrees. The 2D cockpit adds no draw calls; its cost is the full-screen canvas redraw and DOM compositing.

### 1.3 Findings

1. **One cockpit for seven ships.** Only the edge colour differs. The SVG struts change angle with the aspect ratio because the canopy is stretched to the window.
2. **No physical presence.** The canopy and dash are flat DOM over the world, are not lit, and never react to the ship turning toward or away from the star.
3. **The dashboard is DOM text.** That is good for accessibility, because screen readers can read the values, so any 3D move must keep a DOM mirror (§6).
4. **The wave banner covers the reticle on phone landscape.** At `top: 36%` on touch layouts, "INCOMING WAVE 2" sits on the reticle and the target (`03-phone-layouts.jpg`, current landscape). It is cosmetic and lasts 1.8 s, but it hides the target at the start of each wave. It should be fixed in the layout step (2.3b-3).
5. **Open observation: Classic menu showing through.** One 2.3a regression capture (`tests/e2e/artifacts/sortie/desktop-1280x720.png`, preview build, S5) shows Classic menu elements (title, Launch Mission, pilot profile) behind the Sortie cockpit. It was **not reproduced** here: three dev-build sessions reported no visible Classic `.screen` element. The S5 test still passes because it does not look for this. It needs one targeted check in the preview build before implementation (2.3b-0). Until then it is not established as a bug.
6. **Pause, briefing and debrief are modal panels in front of the cockpit,** not part of it. Moving them onto the cockpit display is a later step and is not implemented here (§3.5).

![Current cockpit](phase2_3b/01-current-cockpit.jpg)

---

## 2. Cockpit concepts for the seven ships

**Shared rules.**
- Same structure for every ship: canopy frame, glare shield, dash with up to three displays, and annunciator lamps. The head-up glass is unchanged.
- Each identity is a data spec: frame proportions, number and position of struts, dash height and hood width, palette, the page shown on each display, and one signature detail.
- Every display reads only values that exist today (`G.hp/maxHp`, `shield`, `energy`, `ammo`, `special`, `wave`, `eLeft`, `enemies`, `sortie.flight`, `bullets`).
- **No new mechanic, data field or balance value is introduced.** Where a requested identity implies a system the game does not have (fleet coordination for Zeus), the display presents what exists and the panel is reserved, not faked.

| Ship | Canopy and frame | Displays (left · centre · right) | Palette and lighting | Signature detail |
|---|---|---|---|---|
| **Viper** (fighter) | Thin bubble bow, one slim strut pair far out (≥ .86 of half-width), low dash (~18%) | Sensors (radar) · **Target** (range, closure, lead state of the designated target, the same target the reticle uses) · Weapons (ammo pips, energy, EMP, heavy bolt ready) | Ice-blue trim, bright and clean | Narrow hood; compact, responsive feel |
| **Titan** (heavy assault) | Heavy armoured bow with a raised visor plate, thick struts | Armour and shield diagram (hull outline filled by hull %, shield ellipse by shield %) · **Quad cannon battery** (four gun boxes plus the ammo bank) · Sensors | Teal trim on dark gunmetal; deeper bow | Reinforced frame, visible bolts and plates |
| **Zeus** (command) | Wide bridge glazing with mullions (outer mullions only, see §4) and a long hood | Sensors · **Mission and sector map** (arena circle, every contact, own position and heading, wave, hostiles) · Vessel status (all four systems as bars) | Mint trim, wide and calm | Widest centre display; "fleet" panel reserved for when allied units exist |
| **Wraith** (stealth) | Narrow angular slit frame, very dark, few edges | Side displays dark (STANDBY) · **one minimal centre display**: signature, hull, shield, energy in small text | Restrained violet, lowest brightness | Lowest dash (~15%); the most open view |
| **Seraph** (advanced) | Very thin, smooth bubble frame | Energy flow (shield, energy, hull bars) · **Navigation** (sector map plus heading readout) · Sensors | Rose and pearl trim, soft glow | Precise thin linework; energy-system emphasis |
| **Phantom** (reconnaissance) | Faceted frame, two strut pairs (outer pair only on phones) | Sensors · **Threat awareness 360°** (a ring with an arc per contact, red within 20 u, count in the centre) · Contacts list (nearest five by range) | Amber on dark slate | Sensor emphasis: the same information as the radar, presented as a ring |
| **Nova** (experimental) | Rounded pod frame | Weapons · **Twin core reactor** (two rings showing energy, the twin-core identity) · Sensors | Orange reactor glow | Reactor ring display; warm light from the dash |

![Seven concepts, desktop](phase2_3b/02-concepts-desktop.jpg)

Full-size frames: `docs/phase2_3b/concept-desktop-<ship>.jpg`.

**What the previews show.**
- The live symbology stays fully readable over the shell, because it is drawn above WebGL.
- The displays are legible at 1280×720.
- The shells feel physical: they are lit by the scene's key light.

**What the previews also show are mistakes the plan avoids.**
- Zeus's and Phantom's inner struts (at .60–.64 of half-width) cross bracketed enemies.
- The previews' dash (18–24%) is taller than it needs to be.

---

## 3. Proposed 3D cockpit component architecture

### 3.1 Modules (all under `src/sortie/`, loaded only with the Sortie module)

| Module | Responsibility |
|---|---|
| `cockpit3d/specs.js` | Seven `CockpitSpec` objects keyed by ship id: frame family, strut positions and widths, bow depth, dash height per layout, hood width, palette, display pages, and lamps. Data only. |
| `cockpit3d/shell.js` | Parametric builder: a spec plus the layout (fov, aspect, mode) produces one `Group`. Geometry is built in screen terms at a reference depth and scaled to project exactly where it was drawn (the method used in the preview). Parts are merged by material into ≤ 3 meshes: frame (MeshStandard), trim and lamps (MeshBasic with vertex colours), and displays (MeshBasic on the atlas). Rebuilt only on resize, ship change or mode change. |
| `cockpit3d/displays.js` | One canvas atlas (1024×512, or 512×512 on the low tier) holding all display pages. Each page is a small paint function over existing state with a dirty check. Repaint at 12 / 8 / 6 Hz by tier, and only for pages whose inputs changed. The texture is uploaded only when something was painted. |
| `cockpit3d/pass.js` | The cockpit render pass. A separate scene and camera (same fov and aspect, at the origin) drawn after the world with `autoClear=false` and `clearDepth()`, so the world can never cut into the cockpit. It has one directional light whose direction is the world key light rotated into camera space each frame: turning toward the star lights the dash, turning away darkens it. Shader programs are compiled with `renderer.compile` at boot (no hitch at launch). |
| `cockpit3d/layout.js` | Picks the **Full / Minimal / Helmet** mode from viewport size, orientation, touch, quality tier and the governor, plus a user override. Exposes the projected rectangles of all geometry so tests can check keep-out zones. |
| `cockpit.js` (existing) | Keeps the head-up glass (symbology canvas), top strip, banners, messages and panels. Gains a visually hidden DOM mirror of the gauge values when the 3D displays replace the DOM dashboard. |

### 3.2 Integration points (the only shared code touched)

- **`game/loop.js`:** today the Sortie path calls `mode.render(...)` and then `G.renderer.render(G.scene, G.camera)`. Add one optional hook after it, `if (mode.renderAfter) mode.renderAfter()`, which the cockpit pass sets. The Classic path is not touched; T38 and the QA suite guard this.
- **`present.js`:** after `placeCamera`, it passes the camera's roll and shake to the cockpit pass.
  - Normal motion: the cockpit stays fixed to the eye while the world rolls and shakes. A very small cockpit vibration on hull hits is optional.
  - Reduced motion: none of this happens.
- **Settings:** a `cockpitDetail` field (auto | full | minimal | helmet) inside the existing `settings` object of the `cd_v3` save. It is optional, so older saves get `auto`. The storage key is unchanged.

### 3.3 Readability guarantees

- The head-up glass stays a screen-space canvas above WebGL. The reticle, brackets, lead marker, threat arrows, hit markers and damage arcs are always drawn over the cockpit and keep their pixel-exact projection (S4).
- **Keep-out zones.** No shell geometry may project inside:
  - the central combat area, |x| < .80 of half-width, above the dash line;
  - the reticle and its brackets;
  - the touch controls and the stick area;
  - the top strip.

  The reason for the .80 limit comes from measuring where enemies actually appear on screen over 60 seconds of scripted combat:

  | Viewport | Enemy sightings | Beyond .6 of half-width | Beyond .8 of half-width |
  |---|---|---|---|
  | Desktop | 535 | 8.2% | 3.7% |
  | Phone landscape | 537 | 7.6% | 2.0% |
  | Phone portrait | 478 | 14.6% | 4.8% |

  Struts beyond .80 hide very little, and the brackets are still drawn on them.
- **Dash height.** Over the same 60 seconds:
  - **Enemies:** 0% fell into the bottom 24% of the desktop screen (0.2% in the bottom 30%).
  - **Enemy bolts:** 3.8% of sightings fell in the bottom 18%, and 6.3% in the bottom 24%. These are bolts in the last moments before impact, which the damage arcs already show.

  **Proposal:**
  - desktop dash ≤ 18%, with the displays in the lower part of it;
  - minimal layout ≤ 7% (0% of enemies and ≤ 1.3% of bolts there);
  - helmet layout: no dash.

### 3.4 What the centre display is for

- **During flight:** mission and contextual status, not a copy of the HUD. It shows:
  - the sector or arena map with every contact;
  - wave and hostiles;
  - heading;
  - the ship's signature page (target data for Viper, the reactor for Nova, and so on).
- **The left and right displays:** sensors, weapons and vessel status.
- **The head-up glass:** keeps everything needed to aim and survive.

### 3.5 Pause, briefing and debrief through the cockpit (later, not in this phase)

The design is in the 2.3 report §4.3 and is unchanged:
- **Pages:** the pause, briefing and debrief pages appear on the centre display as real DOM, perspective-transformed onto the display's projected rectangle with one CSS `matrix3d`.
- **Unchanged behaviour:** buttons keep their existing `data-action` names, so keyboard shortcuts, the Sortie action interceptor and phone pause and resume all keep working.
- **Accessibility:** text stays sharp, focusable and readable by screen readers.

None of this is part of the 2.3b plan below; it is listed so the architecture leaves room for it.

---

## 4. Layout proposals

| Form factor | Mode | Shell | Instruments | Notes |
|---|---|---|---|---|
| **Desktop and laptop** (landscape, height ≥ 600) | Full | Bow ≤ 6% of height; struts beyond .80 of half-width (Titan, Zeus and Phantom identities come from strut thickness, bow and glazing, not from struts in the combat area); side sills; dash ≤ 18% with a hood | Three 3D displays replace the DOM dashboard; the top strip stays | Previews: `02-concepts-desktop.jpg` (struts and dash there are earlier, larger values) |
| **Tablet landscape** | Full, shallower | Dash ≤ 15%, narrower side displays | As desktop | |
| **Phone landscape** (height < 500) | Minimal | Bow, outer struts only (beyond .90), sills, a glare-shield lip ≤ 7%; nothing under the stick or the FIRE, EMP and BOLT buttons | The DOM top-strip dashboard stays (as today); the wave banner moves off the reticle (finding 4) | Preview: the Zeus inner strut at .60 collides with an enemy and the EMP button. That is why minimal mode keeps only the outermost struts. |
| **Phone portrait** | Helmet | Edge struts and a thin bow; no dash | The DOM top strip stays | Previews: Viper and Titan helmet frames |
| **Phone as controller** | Desktop chooses by its own size (normally Full) | — | The desktop cockpit is unchanged by pairing | The phone keeps its controller page; no cockpit on the phone; no protocol change |
| **Weak devices** | Auto drops one mode | Minimal on desktop if the governor sits at its lowest resolution for 10 s | Display repaint falls to 6 Hz | Override in Settings |

![Phone layouts](phase2_3b/03-phone-layouts.jpg)

---

## 5. Performance and asset strategy

### Measured (prototype, `measurements.json`)

| Item | Value |
|---|---|
| Shell triangles | 276 (helmet) · 356–404 (minimal) · 458–518 (full) |
| Shell meshes | 8–27 (prototype, unmerged). The production build merges by material into 3 meshes: frame, trim and lamps, displays. |
| Display canvases | Three per ship at 512 px wide, 852–1,360 KB in total. Production uses one atlas of 2 MB at 1024×512, or 1 MB on the low tier. |
| Painting three displays | 2.4–9 ms (SwiftShader software GL) |
| One frame with all three displays repainted and uploaded | 1.1–1.8 ms, against 0.2–0.7 ms without repainting (SwiftShader) |
| Scene draw calls in combat | Roughly 30–230, depending on explosions and bullets. The shell adds a small fixed amount (≤ 4 calls). |

**Caveat.** SwiftShader is a CPU renderer. These timings show how costs compare to each other, not device performance. The display repaint is the item that matters most, so it is rate-limited and dirty-checked.

### Budgets (proposed)

| Budget | Desktop / high | Medium (phones) | Low |
|---|---|---|---|
| Shell triangles | ≤ 1,500 | ≤ 1,000 | ≤ 600 |
| Extra draw calls | ≤ 4 | ≤ 4 | ≤ 3 |
| Display atlas | 1024×512 | 1024×512 | 512×512 |
| Display repaint rate | 12 Hz | 8 Hz | 6 Hz |
| Lights | 1 directional, in the cockpit pass only | same | same |
| Transparency | Thin additive edge strips only; no full-screen glass | same | none |
| Post-processing | none | none | none |

### Acceptance on devices

The approved target is 60 fps on the tested iPhone and modern devices. The iPhone retest is still pending, so these numbers are not yet confirmed on that phone.

On the iPhone, a 3-minute scripted Sortie with the cockpit on must keep:
- the same sustained resolution from the governor as with the cockpit off;
- a 95th-percentile frame time no more than 1 ms worse;
- no long frames on launch, because the shaders are compiled at boot.

If the iPhone misses the budget, minimal mode becomes the phone default. The design already allows this.

### Assets

- Procedural geometry only, in the same style as the ship kit.
- Displays are painted on canvas with the existing fonts.
- No external models, textures, fonts, services or purchases.
- The service worker already precaches every bundle file, including the Sortie chunk in the builds that have it, so offline play is unaffected.

---

## 6. Existing systems at risk and how they are protected

| System | Risk | Protection | Test |
|---|---|---|---|
| **Classic mode** | Shared loop or renderer changes leak into Classic | All cockpit code under `src/sortie/` (Sortie module only); the one loop hook is optional and unused by Classic; production builds exclude Sortie | T38 12/12, QA 65/65, S1 (production has no Sortie) |
| **Determinism, fixed step, snapshots** | The presentation writes state, or does work inside the tick | The cockpit only reads `G`; no new state fields; nothing runs in `sortieStep` | S6 (hash equal with the cockpit on and off); restore 7/7; snapshot schema unchanged |
| **Aiming accuracy** | Geometry or a changed projection moves the reticle | The head-up glass stays as is; the shell is a separate pass, and the world camera is untouched | S4a and S4b unchanged |
| **Readability** | Struts or the dash hide enemies or the reticle | Keep-out zones (§3.3) computed from the projected geometry | New C1 (keep-out) and C2 (enemy-occlusion share) |
| **Touch controls** | Geometry under the stick and buttons | Minimal and helmet modes avoid the control rectangles | S5b extended to shell rectangles |
| **Phone controller protocol** | None expected | No protocol, pairing or controller-page change | S8, phone 46/46 |
| **Offline** | A new asset fetched from the network | Procedural only; precache unchanged | offline 6/6 |
| **Reduced motion** | Cockpit vibration and display animation | All static with reduced motion (roll and shake are already off since 2.3a) | S10 extended to the cockpit pass |
| **Accessibility** | Gauge values moved into a canvas | Visually hidden DOM mirror (`aria-live="off"`, readable on demand); display text contrast ≥ 4.5:1 | New C5 (mirror equals the state; contrast) |
| **Performance** | Fill rate and texture uploads on phones | Budgets, rate-limited dirty repaint, no large transparency, auto mode | New C3 (budgets); device acceptance (§5) |
| **Ship selection and balance** | Cockpit specs drift into ship data | Specs live in their own file keyed by ship id; `data/ships.js` is not touched | Hash of the ship data before and after |
| **Production configuration** | — | None changed; Sortie stays preview-only | S1 |

---

## 7. Phased implementation plan

Each step ends with the full regression suite on the final code, before-and-after captures and a stop for review:
- Classic determinism, QA, restore, offline, edges, visual, vessels, Sortie, phone;
- the new C-tests.

| Step | Scope | Acceptance |
|---|---|---|
| **2.3b-0 Groundwork** (no visible change) | Resolve the menu-showing-through observation in the preview build; add the optional `renderAfter` loop hook; an empty cockpit pass; record a performance baseline for 3 viewports; add test scaffolding | Full regression unchanged; baseline file committed; observation closed or fixed with a test |
| **2.3b-1 Shell v1** | The parametric shell with one spec (Viper), Full mode on desktop only, replacing the SVG canopy there; the key light in the cockpit pass | S4, S5, S6, S10 pass. New tests: **C1** (no geometry in the keep-out zones at 7 viewports), **C2** (≤ 1% of scripted enemy sightings hidden), **C3** (budgets), **C4** (the dash is brighter facing the star than away from it) |
| **2.3b-2 Onboard displays** | The atlas and the display pages (sensors, mission map, status, weapons) replace the DOM dashboard in Full mode; DOM mirror; repaint rate by tier | **C5** (displayed values equal `G` after N ticks; mirror present; contrast ≥ 4.5:1), **C6** (atlas uploads ≤ the configured rate), phone 46/46 |
| **2.3b-3 Responsive modes** | Minimal (phone landscape) and Helmet (portrait); the `cockpitDetail` setting (inside `cd_v3.settings`); the wave banner moved off the reticle; the governor fallback | S5 extended (shell vs touch controls, reticle, top strip at 7 viewports); S8 (paired phone: desktop in Full, phone unchanged); restore and offline |
| **2.3b-4 Seven identities** | Seven specs and their display pages (§2) | **C7** (each ship within budget; specs differ in their identity parameters; ship-data hash unchanged); per-ship captures for review |
| **2.3b-5 Device validation** | iPhone run with the governor and frame-time capture; tune the tiers; report | Device acceptance (§5); no regression |

**Later, not in this plan:**
- pause, briefing and debrief on the centre display (§3.5);
- a real fleet panel for Zeus, which would need allied units.

---

## 8. Visual material

| File | What it is | Status |
|---|---|---|
| `phase2_3b/01-current-cockpit.jpg` | Current cockpit: desktop, phone landscape, phone portrait | **Implemented today** (real captures) |
| `phase2_3b/02-concepts-desktop.jpg`, `concept-desktop-<ship>.jpg` | Seven cockpit identities, Full layout | **Concept preview, not implemented** |
| `phase2_3b/03-phone-layouts.jpg` | Current vs Minimal (landscape) and Helmet (portrait) | Current = implemented; others = **concept preview** |
| `phase2_3b/measurements.json` | Draw calls, triangles, memory, display cost, occlusion statistics | Measurement data |
| `phase2_3b/concept-preview.mjs` | The scratch script that injected the concept shells (Playwright; dev server) | Discovery tool, not game code |

**Limits of the previews.**
- The shells were built from camera-attached meshes in the world scene, not the proposed separate pass.
- They are unmerged.
- The strut positions and dash heights are earlier values than §3.3 and §4 recommend, which is why some struts cross enemies.
- The previews use the dev build in SwiftShader, so lighting and anti-aliasing differ from real GPUs.

---

## 9. Decisions needed before implementation

1. **Keep-out width.** Struts only beyond .80 of half-width (recommended) vs letting Titan, Zeus and Phantom keep inner struts. Inner struts hide about 8% of enemy sightings, and the brackets would still show through them.
2. **Desktop dashboard.** Move the gauges fully into the 3D displays, with a DOM mirror for accessibility (recommended), or keep the DOM dashboard as well.
3. **Phone landscape.** Minimal shell (recommended) or no shell, keeping today's look.
4. **Zeus "fleet coordination".** Present mission and navigation now and reserve a fleet panel for later (recommended), rather than showing data that does not exist.
