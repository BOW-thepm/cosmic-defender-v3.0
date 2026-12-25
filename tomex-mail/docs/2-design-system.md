# Brand and design system

White surfaces on a very light blue-grey page, with bright Tomex blue for the brand, main buttons and anything unread. Everything else stays quiet.

This follows the original Tomex Mail screenshot. It is a 1176 × 712 window captured at 1.7 times, and colours and sizes below were measured from it. Colours are all in one block at the top of `web/src/styles/base.css`.

| Token | Light | Dark | Used for |
| --- | --- | --- | --- |
| `--brand`, `--brand-ink` | `#1546e6` | `#2f62f0`, `#9ab8ff` | TMX tile, TOMEX word |
| `--paper` | `#f6f8fc` | `#0d1526` | Page, header and folders |
| `--sheet` | `#ffffff` | `#141e33` | The mail card |
| `--field` | `#e8f0fc` | `#1a2743` | Search |
| `--picked`, `--on-picked` | `#d3e3fd`, `#0b3d91` | `#22355a`, `#cfe0ff` | Open folder, selected mail |
| `--compose`, `--on-compose` | `#c2e7ff`, `#001d35` | `#164a6b`, `#d6efff` | Compose beside the folders |
| `--fab` | `#1a73e8` | `#1a73e8` | Floating Compose |
| `--ink` | `#202327` | `#e6edf8` | Text |
| `--action`, `--mark`, `--link` | `#1546e6` | `#7aa9f7`, `#93b9fa` | Buttons, unread, links and focus |
| `--danger`, `--ok`, `--warn` | | | Status, always with words |

## Layout

| Part | Size |
| --- | --- |
| Header | 64px, one thin line under it. Menu, logo, search, refresh, Logout |
| Search | 52px pill, starts 279px in, up to 670px wide |
| Folders | 255px column, 52px pills with 4px between; 42px on short windows |
| Compose | 156 × 64px, 16px corners. Floating: 55px pill, bottom right |
| Mail card | 20px below the header, 11px from the right, 16px corners; 80px heading |
| Message | One 69px line when the card is 680px or wider, stacked when narrower |

The list fills the card. An open message covers it, and the list waits underneath with its page and scroll position, so Back returns to the same place. Reply, Reply all and Forward stay at the foot of the message. Writing happens in a 640 × 680px window at the bottom right, or a larger centred one, so the mail being answered stays in view. Under 1100px the folders start as icons; the menu button folds and unfolds them. Under 800px reading and writing each fill the screen, with a bottom bar and the floating Compose around the list.

A row shows the star, sender, subject, preview and date. Labels are dots; files and Social are small icons. The checkbox and the ⋯ menu, which holds every other action, appear on hover or keyboard focus, and always on touch screens. On phones, tap the round initial to select, and open the message for its actions. Select all and the filters share one menu. Search options (sender, dates, folder and so on) open from the search box and only write the same `from:` style search people can type. Starred, Archive and labels are under More; storage, shortcuts and the two-step reminder are in the account menu. The storage meter returns beside the folders above 80%.

Kept from the working app, though the screenshot doesn't show them: All, Primary and Social tabs, checkboxes, filter, labels, Starred, Archive, Outbox and the account menu on the profile card. Two things in the screenshot are faults and weren't copied: the white box inside search, and `<p>` tags showing in previews.

Accent colours (sea, brick, plum) replace the action, mark, Compose and selected colours. Dark mode is chosen separately, not inverted.

## Type, shape and movement

- Inter for everything, including messages that don't bring their own font, served from Tomex itself (48 KB for Latin text). Compared with Arial at the same sizes it has a taller lowercase and clearer small text, with the same plain shapes as the screenshot. Emphasis is 600, titles 700. Arial is the fallback. Body 15px, page titles 28px. Inputs are 16px on phones so iOS doesn't zoom.
- Corners: 8px small, 12px controls, 16px surfaces, full pills for buttons and folders. People are round initials, coloured from their address.
- Movement only answers an action, and stops when the system asks for reduced motion.

## Components

`web/src/ui.tsx` holds buttons, fields, dialogs, notices, meters and empty states; `web/src/brand.tsx` the logo and initials.

## Writing

Plain verbs and sentence case. A button and its result share a word: "Archive", then "Archived". Errors say what to do next. Never say "sent" about mail that hasn't left.
