# Phase 1 — Stabilisation and Responsive Redesign

Status: **approved by the project owner, subject to the real-device acceptance checks** (`docs/PHASE1_DEVICE_ACCEPTANCE.md`). Phase 2 architecture: `docs/PHASE2_ARCHITECTURE.md`; implementation not started.
Branch: `feature/cosmic-defender-upgrade`. `main` is unchanged.

| Commit | Scope |
|--------|-------|
| `0e09c1c` | Gameplay: no unwinnable waves, deferred Phase 0 defects (S1, S3) |
| `a35b6a7` | Camera: whole ship always on screen, portrait field of view (S2) |
| `a05e6e9` | Mobile controls: joystick, hold-to-fire, EMP special, heavy-bolt secondary, settings (S4) |
| `963ced2` | Responsive HUD, ship select and menu at short heights, contrast pass (S2, S3) |
| `973789e` | T20 expects the corrected behaviour; known-issue baseline removed |
| `0346692` | Last T20 findings (tag contrast, small-desktop HUD size) |
| `0b9ef80` | Hidden LAUNCH button swallowed BOLT taps in portrait; T23 touch-control checks |
| `7531010` | Ship no-fly zone includes the rapid-fire indicator |
| `260c485` | Main menu: command-centre redesign (S5), T24 menu checks |

## S1 — Unwinnable waves: enemies parking on the player

**Cause.** Each enemy homed toward the ship more strongly than it drifted forward, so once it reached
the ship's depth it settled on the ship. Body contact did nothing and nothing removed it.

**Fix** (`src/game/enemies.js`). Regular enemies home only while they are more than 2 units in front
of the ship, then fly straight on. Body contact (radius 1.35) deals `15 + 2 × wave` damage and destroys
the enemy. An enemy alive for more than 30 s speeds up ×3 so it passes the despawn line. The boss homes
sideways only and holds at z = −18, well in front of the ship.

- [x] No enemy can stay stationary indefinitely (homing cut-off, 30 s straggler speed-up). — T21
- [x] An enemy overlapping the ship resolves the contact on that frame (damage + removal). — T22e
- [x] With no input at all, waves clear: wave 1 in 36 s, wave 4 in 49 s of game time. — T21
- [x] The boss does not park on the ship: it holds at z −18, never closer than 10 units. — T21
- [x] Automated regression test with no input at waves 1, 4 and the boss wave (T21, fast-forwarded game time).
- [ ] 2-player slot layout — not applicable yet: the game has one player and homing targets that
      ship. Target selection for two ships belongs to the co-op / phone-controller work (Phase 2).

## S2 — Responsive layout (QA check T20, 15 viewports)

The Phase 0 known-issue baseline (174 defects) is deleted. T20 now **fails on any defect**.

- [x] HUD overlaps removed. Corner buttons, counters, radar and kill feed share one right-hand column;
      the medal pop-up moved left; toast, rapid-fire bar and ammo row no longer cover the score or the
      control hint. — T20c
- [x] HUD text ≥ 9 px; HUD ≤ 10 % of desktop screens, ≤ 16 % of phone screens. — T20c
- [x] Ship always fully on screen: portrait widens the field of view (up to 100°), and the ship is
      clamped to the measured screen area clear of the HUD and the touch controls. Driven into all four
      corners at every viewport, it stays visible and clear of them. — T20e, T23b
- [x] A tap on LAUNCH no longer steers the ship on phones. — T20e, T23a
- [x] On-screen touch controls on phones, each at least 44 px and reachable by a tap. — T20d, T23
- [x] Ship select fits without scrolling down to 500 px high windows and in phone landscape (compact
      list, two-column detail); BACK no longer overlaps the title; LAUNCH no longer under the music
      button; locked ships stay readable. — T20b
- [x] Main menu fits in phone landscape. — T20a

## S3 — Other defects deferred from Phase 0

- [x] UNTOUCHABLE medal awarded at the start of a run → now needs one wave cleared without damage. — T22a
- [x] Guide opened from the pause menu soft-locked the game → returns to the pause menu. — T22b
- [x] Nova bomb deleted bosses → clears regular enemies (with kills and score) and deals 8 damage to the boss. — T22c
- [x] PIERCING could hit the same enemy twice → each bolt remembers what it hit. — T22d
- [x] Kills were lost when quitting a run → lifetime kills and best wave are saved on quit and restart. — T22f
- [x] Run kept going in a background tab → pauses when the page is hidden. — T22g
- [x] Text contrast → all menu, ship-select and HUD text meets WCAG AA (4.5:1, 3:1 for large text),
      measured by T20 at every viewport. Colours stay in the original blue-grey/neon palette.
- [ ] Bloom — **deferred by decision of the project owner** (performance first; no extra render pass in
      Phase 1). Phase 0's fixed 12-light pool already removed the problem the point lights caused (shader
      recompiles and slowdowns, T17). Not added in this phase.

## S4 — Mobile controls (new requirement)

| # | Requirement | Implementation | Verified |
|---|-------------|----------------|----------|
| 1 | Virtual joystick, left side | Floating stick: appears where the left thumb lands, 56 px radius, 12 % dead zone, response curve | T23b |
| 2 | Large hold-to-fire button, right | 96 px FIRE button; works while the other thumb steers (multi-touch) | T23c |
| 3 | Special ability button | **EMP burst**: charges from kills (+10, boss +40, +0.5/s); damages enemies within 22 units, clears enemy bullets | T23d |
| 4 | Secondary weapon button | **Heavy bolt**: 30 energy, 0.6 s cooldown, 3× damage, pierces (Energy previously had no use) | T23d |
| 5 | Adjustable sensitivity | Settings slider 0.5×–2×, applies to joystick and drag | unit tests |
| 6 | Ship cannot disappear | Screen-space clamp of the whole ship against the measured HUD and controls | T20e, T23b |
| 7 | Landscape-first mobile HUD | Compact HUD, one 46 px pause button (guide, settings, music, quit in the pause menu) | T20c, T20d |
| 8 | Drag-to-steer kept as an option | Settings → Controls → Drag to steer (relative finger movement anywhere outside the buttons) | T23e |

Also: keyboard E/Shift = EMP, Q = bolt; right mouse button = bolt; gamepad Y = EMP, X/LB = bolt; the
remote packet gained a SECONDARY bit for Phase 2. Settings (touch controls Auto/On/Off, joystick or
drag, sensitivity) are stored in `cd_v3.settings`; no existing progress field is changed.

## S5 — Main menu redesign: command centre (implemented)

Requested after the first Phase 1 review. Only existing features are reachable from the menu;
Campaign and Endless are **not** shown (future phases), and the Hangar is the existing ship-select screen.

| Requirement | Implementation | Verified |
|---|---|---|
| Animated starfield and subtle nebula | The menu is now see-through: the live 3D scene (4,000-star field, nebula spheres, arena grid) shows behind it, with two slow CSS nebula glows (46 s / 58 s drift), faint scan lines and a vignette on top. Static under *reduced motion*. | screenshots |
| Integrated branding | Header with a hexagonal emblem, the COSMIC DEFENDER wordmark, "GALACTIC WARFARE · v3.0" and the tagline; settings and music buttons in the header. | screenshots |
| 3D spacecraft showcase with idle animation | Centre panel: the selected ship (same model as the Hangar) on a holographic launch pad, slowly turning, hovering and banking, engines pulsing, pad rings rotating. One WebGL renderer is shared with the Hangar viewer (no extra context), and it animates only while the menu is on screen. | T24e |
| Pilot profile | High score, rank, best wave, lifetime kills, medals x/12, ships unlocked x/7 and progress to the next ship unlock. Rank is derived from lifetime kills (CADET 0 → ENSIGN 50 → LIEUTENANT 150 → COMMANDER 300 → CAPTAIN 500 → COMMODORE 1,000 → ADMIRAL 2,000 → FLEET ADMIRAL 5,000) with a progress bar; it is computed, not stored. | T24a, unit tests |
| Featured Daily Challenge | Card with the rules (one attempt per day, Viper MK-IV, from wave 1), what the run earns (kills count toward rank and ship unlocks, medals can be earned, the run is saved to Records — no invented rewards), AVAILABLE/COMPLETED status, reset countdown to local midnight and, once played, today's score and wave. | T24d |
| Navigation and hierarchy | Primary LAUNCH MISSION (shows the ship it will fly: the last ship picked in the Hangar, Viper if that ship is locked), then HANGAR, RECORDS, MEDALS (with count), HOW TO PLAY; SETTINGS in the header; daily start in its card. | T24b, T24c |
| Desktop, landscape, portrait | Three panels on desktop; compact three panels on short landscape (≤ 600 px high); one column on portrait (showcase, launch, 2×2 navigation, profile, daily). No scrolling at any of the 15 T20 viewports; every button ≥ 44 px and on screen; text contrast ≥ 4.5:1. | T20a, T20f |

Saves: two **additive** fields in `cd_v3` — `lastShip` (Hangar choice) and `dailyLast` (today's daily
result). No existing field is renamed, reset or reinterpreted.
