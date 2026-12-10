# Phase 1 — Stabilisation and Responsive Redesign

Status: **implemented, awaiting review.** Phase 2 (QR phone controller) has not been started.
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
- [ ] Bloom — **not implemented.** The audit roadmap listed "bloom instead of point lights" under
      Phase 1. Phase 0's fixed 12-light pool already removed the problem the point lights caused (shader
      recompiles and slowdowns, T17), but no bloom post-processing pass was added. Outstanding;
      needs a decision on whether it stays in Phase 1.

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

## S5 — Main menu visual redesign: NOT implemented

The Phase 1 brief asked to preserve the existing visual identity, and its list did not include a
main-menu redesign. Phase 1 made the existing menu responsive and readable and added a SETTINGS
button. The cinematic redesign described in the Phase 0 audit (UI/UX table) has **not** been built:

| Item | Status |
|------|--------|
| Cinematic animated space environment | Not done. The menu still has the original static dark gradient background; the animated starfield scene runs behind it but is not visible. |
| Integrated Cosmic Defender branding | Not done. The original gradient logo and tagline are unchanged. |
| Better spacecraft showcase | Not done on the menu. Ship select still has its 3D viewer (made to fit short screens in Phase 1). |
| Campaign, Endless, Daily, Hangar, Records, Settings navigation | Not done. The menu still has LAUNCH, HOW TO PLAY, SCORES, MEDALS, a Daily Challenge link, plus the new SETTINGS button. Campaign, Endless and Hangar do not exist as modes yet (roadmap Phases 4–5). |
| Pilot profile and progression display | Not done. Only the high score is shown. |
| Featured Daily Challenge section | Not done. Daily Challenge is the original one-line link. |
