# Quality report

## What was checked

| Check | Result |
| --- | --- |
| Types, server and web | Pass |
| 38 server tests on the embedded database | Pass |
| The same 38 on PostgreSQL 16 | Pass |
| 15 checks with the two halves running apart (`e2e/split.mjs`) | Pass |
| Mail host image builds, runs read-only without privileges, reports healthy and stops cleanly | Pass |
| 11 browser journeys | Pass |
| 34 screens at five sizes, plus dark on desktop and phone | No sideways scrolling, unnamed controls or console errors |
| `npm audit` | No known vulnerabilities |

Tests cover sign-up races, account recovery, two-step replay, throttling, isolation between accounts, staff roles, Bcc privacy, undo, hostile search input, HTML cleaning, relay retries, bounces, and refusing relaying or forged mail.

The two-halves run uses the packed Vercel function, PostgreSQL over TLS with the limited logins, MinIO for storage, the real ClamAV engine, and Postfix as an outside mail server. It stops each part in turn and checks that nothing is lost, then restores a backup and compares it.

## What was not checked

- Anything on Vercel itself, or a commercial storage or database service
- ClamAV with its full virus definitions, and the official ClamAV container. The test used one signature, for the EICAR test file
- The Compose file running as a whole (its syntax was checked)
- Mail to or from any real provider, or real DNS
- Safari, Firefox and physical phones (Chromium only)
- Screen readers. Names, focus and keyboard use were built in, but nobody has listened to it
- Load, and an independent security review. Do both before the public signs up

## Known limits

- New mail appears within 15 seconds, by polling.
- A profile photo is visible only to its owner. Others see the stamp.
- English only.
- Terms and privacy pages are drafts.
