# Brand and design system

Clean white surfaces on a light blue-grey background, with Tomex blue for the brand, the main button and anything unread. Everything else stays quiet.

This follows the written description of the reference screenshot. **The screenshot itself wasn't available while this was built**, so colours and proportions still need comparing with it. Colours are all in one block at the top of `web/src/styles/base.css`.

| Token | Light | Dark | Used for |
| --- | --- | --- | --- |
| `--brand` | `#1a56c4` | `#3b78e7` | Logo |
| `--paper` | `#eaf1f8` | `#0d1526` | Page and folder background |
| `--sheet` | `#ffffff` | `#141e33` | Reading surface |
| `--ink` | `#14213d` | `#e6edf8` | Text |
| `--action`, `--mark` | `#1a56c4` | `#7aa9f7` | Main button; unread and selected |
| `--link` | `#1a56c4` | `#93b9fa` | Links and focus rings |
| `--danger`, `--ok`, `--warn` | | | Status, always with words |

Accent colours (sea, brick, plum) replace only the action and mark colours. Dark mode is chosen separately, not inverted.

## Type, shape and movement

- Schibsted Grotesk, self-hosted, for everything. Body 15px, page titles 28px. Inputs are 16px on phones so iOS doesn't zoom.
- Corners: 8px small, 12px controls, 18px surfaces. People are round initials, coloured from their address.
- Movement only answers an action, and stops when the system asks for reduced motion.

## Components

`web/src/ui.tsx` holds buttons, fields, dialogs, notices, meters and empty states; `web/src/brand.tsx` the logo and initials.

## Writing

Plain verbs and sentence case. A button and its result share a word: "Archive", then "Archived". Errors say what to do next. Never say "sent" about mail that hasn't left.
