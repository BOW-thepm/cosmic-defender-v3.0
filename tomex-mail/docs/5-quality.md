# Quality report

**Every mail test here is simulated.** The other mail servers ran on the test machine, and DNS answers and signatures were made by the tests. Nothing has been exchanged with Gmail, Outlook, Anthropic or any other real provider.

## What was checked

| Check | Result |
| --- | --- |
| Types, server and web | Pass |
| 58 server tests on the embedded database | Pass |
| The same 58 on PostgreSQL 16 | Pass |
| 17 checks with the two halves running apart (`e2e/split.mjs`) | Pass |
| Mail host image builds, runs read-only without privileges, reports healthy and stops cleanly | Passed for the previous release. Not repeated since |
| 18 browser journeys, 3 of them in public mode | Pass |
| 37 screens at five sizes, plus dark on desktop and phone | No sideways scrolling, unnamed controls or console errors |
| `npm audit` | No known vulnerabilities |

Tests cover creating, assigning, suspending, deactivating, archiving, restoring and reassigning mailboxes; required two-step sign-in; trusted senders and forgeries of them; refusal logging; what the dashboard shows and leaves out; sign-up races, account recovery, two-step replay, throttling, isolation between accounts, staff roles, Bcc privacy, undo, hostile search input, HTML cleaning, relay retries, bounces, and refusing relaying or forged mail.

The two-halves run uses the packed Vercel function, PostgreSQL over TLS with the limited logins, MinIO for storage, the real ClamAV engine, and Postfix as an outside mail server. It stops each part in turn and checks that nothing is lost, then restores a backup and compares it, including holders and the activity log.

## What was not checked

- Anything on Vercel itself, or a commercial storage or database service
- ClamAV with its full virus definitions, and the official ClamAV container. The test used one signature, for the EICAR test file
- The Compose file running as a whole (its syntax was checked)
- Mail to or from any real provider, or real DNS
- Safari, Firefox and physical phones (Chromium only)
- Screen readers. Names, focus and keyboard use were built in, but nobody has listened to it
- Load, and an independent security review. Do both before relying on it for sign-in to other services

## Known limits

- New mail appears within 15 seconds, by polling.
- A profile photo is visible only to its owner. Others see the stamp.
- English only.
- Terms and privacy pages are drafts, and hidden.
- Incoming mail refused for too many connections from one address (421) isn't tied to a mailbox.
- Files downloaded straight from storage are protected by the locked copy and private bucket. The servers don't hash them again at that moment.
- There is no permanent erase for a company mailbox. That needs a decision about how long records must be kept.
