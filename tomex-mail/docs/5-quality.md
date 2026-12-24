# Quality report

## What was checked

| Check | Result |
| --- | --- |
| Types, server and web | Pass |
| 28 server tests on the embedded database | Pass |
| The same 28 on PostgreSQL 16 | Pass |
| 11 browser journeys | Pass |
| 34 screens at five sizes, plus dark on desktop and phone | No sideways scrolling, unnamed controls or console errors |
| `npm audit` | No known vulnerabilities |

Tests cover sign-up races, account recovery, two-step replay, throttling, isolation between accounts, staff roles, Bcc privacy, undo, hostile search input, HTML cleaning, relay retries, bounces, and refusing relaying or forged mail.

## What was not checked

- Mail to or from any real provider, or real DNS
- ClamAV with a real scanner
- Safari, Firefox and physical phones (Chromium only)
- Screen readers. Names, focus and keyboard use were built in, but nobody has listened to it
- Load, and an independent security review. Do both before the public signs up

## Known limits

- New mail appears within 15 seconds, by polling.
- A profile photo is visible only to its owner. Others see the stamp.
- English only.
- Terms and privacy pages are drafts.
