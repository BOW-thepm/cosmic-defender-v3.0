# Quality report

**Every mail test here is simulated.** The other mail servers ran on the test machine, and DNS answers and signatures were made by the tests. Nothing has been exchanged with Gmail, Outlook, Anthropic or any other real provider.

## What was checked

| Check | Result |
| --- | --- |
| Types, server and web | Pass |
| 78 server tests on the embedded database | Pass |
| The same 78 on PostgreSQL 16 | Pass |
| 20 checks with the two halves running apart (`e2e/split.mjs`) | Pass |
| The same 20 with the mail host running from its built image, read-only and without privileges, plus 2 on its health checks | Pass |
| 20 browser journeys, 3 of them in public mode | Pass |
| 37 screens at five sizes, plus dark on desktop and phone | No sideways scrolling, unnamed controls or console errors |
| `npm audit` | No known vulnerabilities |

Tests cover creating, assigning, suspending, deactivating, archiving, restoring and reassigning mailboxes; required two-step sign-in; trusted senders and forgeries of them; refusal logging; what the dashboard shows and leaves out; sign-up races, account recovery, two-step replay, throttling, isolation between accounts, staff roles, files replaced in storage before and during a download, both kinds of handover, setup links, owner recovery and owners removing each other, Bcc privacy, undo, hostile search input, HTML cleaning, relay retries, bounces, and refusing relaying or forged mail.

The two-halves run uses the packed Vercel function, PostgreSQL over TLS with the limited logins, MinIO for storage, the real ClamAV engine, and Postfix as an outside mail server. It stops each part in turn and checks that nothing is lost, then restores a backup and compares it, including holders and the activity log.

## What was not checked

- Anything on Vercel itself, or a commercial storage or database service
- ClamAV with its full virus definitions, and the official ClamAV container. The test used one signature, for the EICAR test file
- The Compose file running as a whole (its syntax was checked)
- Mail to or from any real provider, or real DNS
- Safari, Firefox and physical phones (Chromium only)
- Screen readers. Names, focus and keyboard use were built in, but nobody has listened to it
- That Vercel streams files above 4.5 MB in practice. Its documentation says streamed answers are exempt from that limit, and the local run enforces it on each piece, but only a real deployment proves it
- Load, and an independent security review. Do both before relying on it for sign-in to other services

## Known limits

- New mail appears within 15 seconds, by polling.
- A profile photo is visible only to its owner. Others see the stamp.
- English only.
- Terms and privacy pages are drafts, and hidden.
- Incoming mail refused for too many connections from one address (421) isn't tied to a mailbox.
- Each download holds the whole file, up to 20 MB, in the server's memory and uses Vercel bandwidth. Many large downloads at once need more memory.
- Checking a file proves it is the one that was scanned. Someone who can write to both the database and storage could change both.
- Damage found by the mail host reaches the owners' inboxes but not the activity log, which the mail host may not write to.
- Tomex can't tell whether two owners share a phone or an outside inbox provider. Agree that between yourselves.
- An owner can still give themselves someone's mailbox. It can't be prevented, only made visible: it needs their password, is logged, and tells the previous holder and every other owner.
- Look-alike letters from other alphabets in a sender's name, and outsiders using a colleague's name, aren't caught. The real address is always shown.
- Support staff can restore an ordinary mailbox that an owner suspended.
- There is no permanent erase for a company mailbox. That needs a decision about how long records must be kept.
