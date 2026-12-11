# Phase 2.3a — Visual review package

Every image is a real capture from the running game. No concept art and no retouching; composites only place captures side by side, crop them and add labels.

- **Before:** a clean checkout of `96d293f`, the pushed pre-2.3a code.
- **After:** the final local commit `0d0a03b`. Its source was last changed in `6cb6941`, and the working tree was clean.
- **Captures:** both versions were captured in the same session (11 Dec 2026) by the same scripts, against a local Vite dev server, in Chromium with software WebGL.

| # | File | Contents |
|---|---|---|
| 1 | `1-seven-ships.jpg` | All seven ships, hero, top, side and front views. The game's own meshes and materials, rendered in the browser from fixed cameras. These are model renders, not game screens. |
| 2 | `2-hangar-gallery.jpg` | Hangar detail viewer at 1440×900 for all seven ships. The turntable is stopped at the same frame (38°) for each ship. |
| 3a | `3a-menu-desktop.jpg` | Main-menu ship showcase at 1440×900, each ship selected in turn. |
| 3b | `3b-menu-phone.jpg` | The same at 390×844: Viper, Titan and Zeus. |
| 4a | `4a-classic-desktop.jpg` | Classic gameplay at 1280×800, all seven ships, same seed and the same scripted ticks. |
| 4b | `4b-classic-phone.jpg` | Classic gameplay at 390×844, with touch controls: Viper, Titan, Wraith and Zeus. |
| 4c | `4c-classic-desktop-zoom.jpg` | The bottom-right quarter of the 4a captures, cropped only. |
| 5a | `5a-titan-angles.jpg` | Titan in the hangar viewer at 1°, 60°, 120°, 180°, 240° and 300°, same frames before and after. |
| 5b | `5b-zeus-angles.jpg` | Zeus, the same six angles. |
| 6 | `6-viper-wraith-side.jpg` | Viper and Wraith side-on in the hangar viewer from both sides (90° and 270°), plus the model sheet's side views. |

How the angles and poses are fixed:
- **Hangar viewer:** its turntable advances a fixed step every animation frame after a ship is selected. The capture script counts frames and pauses `requestAnimationFrame` for each screenshot, so the same frame number gives the same angle before and after.
- **Menu showcase:** captured with the reduced-motion setting, so it rests in its fixed pose.
- **Classic:** the loop is held and the game is stepped through fixed ticks, so ship positions match before and after.

Expected differences:
- The only differences between the "before" and "after" images are the ship models.
- The daily-challenge countdown on the menu differs by a few minutes because of the capture time.

Raw captures, 45 per version, are in the session scratchpad, `p23a/review/`. They can be copied into the repository on request.
