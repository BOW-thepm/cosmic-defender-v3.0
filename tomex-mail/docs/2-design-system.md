# Brand and design system

The idea is the letter itself. Every address gets its own perforated **stamp**, drawn from the address, so people are recognisable without photos. That is the one bold element; everything around it stays quiet.

## Colour

Tokens live in `web/src/styles/base.css`. Dark mode is chosen separately, not inverted.

| Token | Light | Dark | Used for |
| --- | --- | --- | --- |
| `--paper` | `#e4ecf4` | `#0e1628` | Page and folder background |
| `--sheet` | `#fbfdfe` | `#162036` | Reading surface |
| `--ink` | `#172243` | `#e5ecf6` | Text |
| `--action` | `#172243` | `#f2b01e` | The main button |
| `--mark` | `#f2b01e` | `#f2b01e` | Unread and brand accent |
| `--link` | `#24479a` | `#9cbcf5` | Links and focus rings |
| `--danger`, `--ok`, `--warn` | | | Status, always with words |

Premium accents (sea, brick, plum) replace only the action and mark colours.

## Type, shape and movement

- Schibsted Grotesk, self-hosted, for everything. Body 15px, page titles 28px. Inputs are 16px on phones so iOS doesn't zoom.
- Corners: 6px small, 10px controls, 16px surfaces.
- Movement only answers an action, and stops when the system asks for reduced motion.

## Components

`web/src/ui.tsx` holds buttons, fields, dialogs, notices, meters and empty states; `web/src/stamp.tsx` the stamp and logo.

## Writing

Plain verbs and sentence case. A button and its result share a word: "Archive", then "Archived". Errors say what to do next. Never say "sent" about mail that hasn't left.
