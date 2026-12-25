# Quality report

**Every mail test here is simulated.** The other mail servers ran on the test machine, and DNS answers and signatures were made by the tests. Nothing has been exchanged with Gmail, Outlook, Yahoo, Anthropic or any other real provider.

## What was checked

| Check | Result |
| --- | --- |
| Types, server and web | Pass |
| 122 server tests on the embedded database | Pass |
| The same 122 on PostgreSQL 16 | Pass |
| 24 checks with the two halves running apart (`e2e/split.mjs`) | Pass |
| The same with the mail host running from its built image, read-only and without privileges, plus 2 on its health checks | Pass |
| 25 browser journeys | Pass |
| Layout, colours and sizes against the original screenshot | Matched, with the differences listed in `2-design-system.md` |
| 30 screens at five sizes, plus dark on desktop and phone | No sideways scrolling, unnamed controls or console errors |
| Upgrading a database from the previous release | Pass. Every account, message, file and log entry kept |
| `npm audit` | No known vulnerabilities |

| Area | What the tests cover |
| --- | --- |
| Sign-up | Address checks and lookalikes, two people racing for one name, the background sum, rate limits, closing registration in an emergency |
| Signing in and recovery | Wrong passwords, throttling, two-step sign-in and code replay, backup codes, recovery key, recovery email, and every way to call off the lost-phone wait |
| Several accounts | Separate sign-ins, a page refused when its account isn't signed in, two tabs as two people, signing out of one or all, ten-account limit |
| Mailboxes | Isolation, Social in the Inbox and on its own, moving senders, Junk, search, labels, rules, undo, Bcc privacy |
| Files | Locked until checked, quarantine, a scanner outage, a file replaced in storage before and during a download |
| Outside mail, simulated | SPF, DKIM and DMARC with test keys, forgeries, refusing to relay, queues, retries, late bounces, complaints, automatic pauses |
| Originals | Exact bytes kept, held back until checked, refused when changed, shared and erased, mailbox export, message numbers |
| Failures | Relay down or refusing Tomex, storage and database lost mid-way, crashes, several workers at once, messages deleted while waiting |
| Floods and memory | Unfinished large messages, many connections, address guessing, limits reached by many senders together |
| Alerts | Each kind raised, told once, reminded and ended, a failing webhook, a renewed certificate |
| Operator tools | Every command from the shell with its limited login, and what that login can't read |

The two-halves run uses the packed Vercel function, PostgreSQL over TLS with the limited logins, MinIO for storage, the real ClamAV engine, and Postfix as an outside mail server. It stops each part in turn and checks that nothing is lost, has Postfix return a real bounce, then restores a backup and compares it.

## What was not checked

- Anything on Vercel itself, or a commercial storage or database service
- ClamAV with its full virus definitions, and the official ClamAV container. The test used one signature, for the EICAR test file
- The Compose file running as a whole (its syntax was checked)
- Mail to or from any real provider, or real DNS
- Safari, Firefox and physical phones (Chromium only)
- Screen readers. Names, focus and keyboard use were built in, but nobody has listened to it
- Desktop notifications appearing on a real desktop
- That Vercel streams files above 4.5 MB in practice. Its documentation says streamed answers are exempt from that limit, and the local run enforces it on each piece, but only a real deployment proves it
- A real Rspamd, uptime monitor or alert service. Stand-ins were used
- Load, and an independent security review. Do both before opening to the public

## Known limits

- The sign-up sum raises the cost of bulk accounts. It doesn't stop someone patient, and a determined attacker with many internet addresses gets past the rate limits. Sending limits, automatic pauses and the emergency stop are the second line. An outside CAPTCHA service could be added if needed.
- Social is recognised from a list of about 30 services. Others need moving once by hand.
- Until Rspamd is connected, Tomex judges outside mail by its own rules. Expect mistakes both ways until real mail tunes them.
- If the mail host crashes in the instant after the relay takes a message, that message can be sent twice. The other choice is losing it.
- Leaked passwords are recognised only from a short list in the code, not from an online service.
- Mail received before originals were kept is rebuilt from its parts when downloaded. The result is complete but not identical.
- New mail appears within 15 seconds, by polling. Notifications need an open Tomex tab.
- A profile photo is visible only to its owner. Others see an initial.
- English only. Terms and privacy pages are drafts.
- Anyone using a browser where accounts are signed in can switch between them without a password, as with other mail services. Sign out on shared computers.
- Whoever has someone's password, recovery key and recovery inbox can remove two-step sign-in after three days if nobody objects.
- Each download holds the whole file, up to 20 MB, in the server's memory and uses Vercel bandwidth.
- Checking a file proves it is the one that was scanned. Someone who can write to both the database and storage could change both.
- Look-alike letters from other alphabets in a sender's name aren't caught. The real address is always shown.
- The people who run the servers could technically read stored mail. It isn't end-to-end encrypted.
