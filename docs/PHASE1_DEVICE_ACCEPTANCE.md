# Phase 1 — Real-device acceptance checklist

Preview (always the latest build of `feature/cosmic-defender-upgrade`):
https://cosmic-defender-v3-0-git-feature-cosmic-def-e5b7a4-bow-projects.vercel.app

Tested build: commit `72b5c0f` (main-menu redesign), deployment
https://cosmic-defender-v3-0-b4djcztc4-bow-projects.vercel.app.

Before you start: hold the phone in **landscape** (portrait also works but is not the primary layout).
Touch controls switch on automatically on a touch screen; if they do not, open ⚙ SETTINGS on the main
menu and set *Touch controls* to **ON**. Tap **LAUNCH MISSION** on the main menu (or HANGAR → choose a ship →
LAUNCH MISSION).

| Control | How to use it | Expected behaviour | Pass if |
|---|---|---|---|
| **Joystick** | Put your left thumb anywhere on the left half of the screen and slide it. | The stick appears under your thumb (not at a fixed spot). Full speed at about 56 px of travel; a small dead zone in the middle. Releasing your thumb stops steering. The ship never leaves the screen and never goes under the HUD, the joystick or the buttons. | Ship moves smoothly in all 8 directions; tapping LAUNCH did not make it drift; it stays fully visible when pushed into every corner. |
| **Hold-to-fire** | Hold the big cyan **FIRE** button (bottom right) with your right thumb. | Fires continuously while held, using the 10-round clip; reloads automatically (1.8 s) when empty. Works while the left thumb is steering. | Continuous fire while steering at the same time; no page scrolling or zooming. |
| **EMP** | Tap the yellow **EMP** button (above FIRE). | The ring fills as you score kills (+10 % per kill, +40 % per boss, slowly on its own). When full it pulses. Tapping it then damages every enemy near the ship and clears enemy bullets; the charge resets to 0. Tapping before it is full only shows "EMP CHARGING — n%". | Nearby enemies are hit or destroyed, enemy shots vanish, the ring empties. |
| **Heavy bolt** | Tap the orange **BOLT** button (left of FIRE; below-left of it in portrait). | Fires one large bolt that pierces through enemies and deals 3× damage. Costs 30 Energy (amber bar), 0.6 s cooldown. With less than 30 Energy it shows "LOW ENERGY". The button's fill shows your Energy and it brightens when a bolt is ready. | A big bolt fires and the Energy bar drops by about a third. **Check this in portrait too** (a defect here was fixed in Phase 1). |
| **Sensitivity** | ⏸ (top right) → ⚙ SETTINGS → *Sensitivity* slider, 0.5× – 2.0×. → DONE → RESUME. | Higher values reach full speed with less thumb travel (2× = full speed at half travel); lower values give finer control. Applies to the joystick and to drag-to-steer. Saved on the device. | The ship's response clearly changes between 0.5× and 2.0×; the value is still set after reloading the page. |
| **Drag-to-steer** | ⏸ → ⚙ SETTINGS → *Touch movement* → **DRAG TO STEER** → DONE → RESUME. | The joystick disappears and "DRAG TO STEER" is shown. Dragging a finger anywhere outside the buttons moves the ship by the same relative amount (it does not jump to your finger). FIRE, EMP and BOLT work as before. Switch back with **JOYSTICK**. | The ship follows the finger's movement; switching back restores the joystick. |

Main menu (command centre), in landscape **and** portrait:
- The starfield moves slowly behind the menu; the selected ship turns and hovers on its pad.
- The pilot profile shows your existing high score, rank, best wave, kills, medals and ships; nothing is reset.
- HANGAR → pick an unlocked ship → ← BACK: the showcase and LAUNCH MISSION now show that ship, and
  LAUNCH MISSION flies it. The choice is remembered after reloading.
- RECORDS, MEDALS, HOW TO PLAY open and ← BACK returns; ⚙ opens settings; ♪ toggles music.
- Daily challenge: START DAILY flies the Viper; after the run the card shows COMPLETED with today's
  result and the countdown to reset; tapping it again only shows "DAILY ALREADY COMPLETED TODAY".
- Nothing on the menu needs scrolling and no button is cut off.

Also check:
- **HUD (landscape):** health bars top left, score/wave top centre, counters, radar and a single ⏸ button
  top right; nothing overlaps. ⏸ opens the pause menu with Resume, Guide, Settings, Music, Abort.
- **Progress kept:** your existing high score, medals and unlocked ships are still there after
  changing settings and after quitting a run (kills from a quit run count towards lifetime kills).
- **Notch / home bar:** controls and HUD stay clear of the notch and the home indicator
  (safe-area insets cannot be tested in emulation).
- **Background:** switching apps or locking the phone pauses the run.
