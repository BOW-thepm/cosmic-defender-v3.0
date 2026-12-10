# Phase 1 — Stabilisation Checklist

Status: **not started.** Phase 1 begins only after Phase 0 is approved.
This list collects the known defects carried over unchanged from the original game.
Phase 0 kept them on purpose so that it stayed functionally equivalent.

## S1 — Unwinnable waves: enemies parking on the player (priority: high)

**Observed.** If the ship stays still, enemies close in and settle on or next to it. They stop
advancing, never pass the despawn line (`z > 10`) and are never destroyed, so the wave-clear
condition (`eLeft <= 0 && enemies.length === 0`) is never met and the wave never ends.
Reproduced identically in the original single-file game (commit `f5b30f2`) and in the Phase 0 build.

**Cause** (`src/game/enemies.js`, `updateEnemies`). Each enemy homes toward the ship at
`spd × 0.58` and drifts forward at `spd × 0.42`. Once an enemy reaches the ship's depth, the homing
pull back toward the ship is stronger than the forward drift, so the enemy settles at an
equilibrium point on the ship. Nothing else removes it: body contact does no damage and there is
no time limit.

**Acceptance criteria**
- [ ] No enemy can stay stationary indefinitely. Every non-boss enemy either reaches the player and
      resolves (collides, deals damage and is destroyed) or passes the despawn line within a bounded time.
- [ ] Enemies cannot overlap the player's ship and remain there. An enemy whose body overlaps the ship
      resolves the contact (damage and removal, or pass-through) on that frame.
- [ ] A wave always ends with a stationary or idle player: with no input at all, every wave reaches its
      clear condition (or game over) within a fixed upper bound.
- [ ] The boss is exempt from forced despawn but must not park on the ship either.
- [ ] Automated regression test: start a wave, give no input for at least 60 s of game time, and assert
      that the wave clears or the run ends. Run it at waves 1, 4 (fast enemies) and 5 (boss).
- [ ] Same result in single-player and in the 2-player slot layout (homing must pick a valid target
      when a player is absent or dead).

## S2 — Responsive layout (tracked by QA check T20)

The known defects are recorded per viewport in `tests/e2e/responsive-baseline.json`. Remove each
entry from the baseline once it is fixed. T20 then guards against it coming back.

- [ ] HUD overlap: the top-right stats panel overlaps the corner buttons, kill feed and medal pop-up;
      top-centre panel overlaps toasts; ammo counter overlaps the control hint; in portrait also
      left × centre and centre × corner buttons (`hud.overlap:*`)
- [ ] HUD text smaller than 9 px (`hud.textBelow9px`); HUD covers more than 10 % of phone screens
      (`hud.coverageOver10pct`)
- [ ] Portrait and narrow viewports: camera shows only part of the ship's legal range
      (`ship.legalRangeWiderThanView`); the steering vector from the launch tap/click carries the ship
      off-screen (`ship.leavesViewAfterLaunchTap`)
- [ ] No on-screen touch movement and fire controls on phones (`touch.noOnScreenControls`)
- [ ] Ship select: list and detail need scrolling at short heights, stats below the fold in phone
      landscape, BACK button box overlaps the header title (`shipselect.*`)
- [ ] Main menu overflows in phone landscape (`menu.*`)

## S3 — Other defects deferred from Phase 0

- [ ] UNTOUCHABLE medal awarded at the start of a run
- [ ] Opening the guide during pause can soft-lock the game
- [ ] Nova bomb deletes bosses outright
- [ ] PIERCING upgrade can hit the same enemy twice
- [ ] Kills are lost when quitting a run
- [ ] Text contrast and bloom
