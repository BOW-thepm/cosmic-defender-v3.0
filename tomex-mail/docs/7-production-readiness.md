# Production-readiness audit

25 December 2026, at commit `1f44073`. Sections 1 to 10 are the audit as written then. **What has been fixed since is in the next table.** Nothing has been deployed, bought or configured.

**Verdict: the application is sound and nearly all of it can be kept. It isn't ready to handle real mail yet.** Nine faults must be fixed first (section 2). After that, the main work is outside the code: a domain, a sending relay, a mail server, a database and storage.

How to read the evidence:

- **Measured**: reproduced against the real code with a throwaway script, on this machine.
- **Read**: found by reading the code, not reproduced.
- Tomex has never exchanged a message with a real outside provider. Every "outside server" so far was a test program.
- This is an engineering audit by the project's own tooling. It is **not an independent security review**, which is still needed.

## Phase A: what has been fixed

Every item below has a test that covers the fault. All of it was tested on this machine with invented senders and stand-in services.

| Section 2 | Now |
| --- | --- |
| 1. Originals | Kept byte for byte, checked by fingerprint, held back until virus-checked. People can download a message or their whole mailbox. Permanent message numbers are in place for IMAP |
| 2. Sending limit | Counted from records that outlive the message |
| 3. Deleted while waiting | Still delivered, from a copy kept until it has left |
| 4. Outages | Tomex's own failures wait up to five days, count against nobody, and alert operators |
| 5. Memory | Arriving messages wait on disk. 80 unfinished 30 MB messages took the server from 156 to 264 MB |
| 6. Floods | Hourly limits by network and by mailbox. Guessing addresses ends the connection |
| 7. Reply-To | Used for replies, and shown |
| 8. Alerts | Checks every minute, to a mailbox and a webhook. **Still needs an outside uptime monitor** |
| 9. Spam filter | Named rules with reasons and ceilings, and an Rspamd adapter. **Still needs a running Rspamd** |

| Section 3 | State |
| --- | --- |
| Locking someone out, IPv6 limits, Tomex recovery addresses, total ceiling, password hashing, missing `MAIL_DOMAIN`, impostor names, crashing messages, kept network addresses, mailbox download, relay encryption | **Fixed** |
| Passwords from known leaks | **Partly.** A wider built-in check. Asking an online service is a Phase B decision |
| Terms and privacy | **Open.** The privacy page now states the new retention periods. A lawyer must still review both |

**Still open from other sections:** row-level security in the database, an index for `from:`, `to:` and `subject:` searches, reusing relay connections, checking reverse DNS in `ops -- dns`, MTA-STS, load testing, automated tests on each push, and the independent review.

## 1. Regression tests

| Suite | Result |
| --- | --- |
| Type check, production build | Pass |
| Server tests, embedded database | 68 of 68 |
| Server tests, PostgreSQL 16 | 68 of 68 |
| Browser journeys: mail and accounts | 25 of 25 |
| 30 screens at five sizes, light and dark | No problems found |
| Web app and mail host running apart, with failures forced | 22 of 22 |
| Known vulnerabilities in dependencies (`npm audit`) | 0 |

The tests miss every fault in section 2, so each fix needs a test of its own. There is no automated run of these tests on each push. Browser tests use Chromium only.

## 2. Must be fixed before real mail

| # | Fault | Evidence | Fix |
| --- | --- | --- | --- |
| 1 | **Originals of received mail are thrown away.** Once a message is filed, the raw copy is deleted and only cleaned HTML and text remain. IMAP, "show original", checking a signature again, and a faithful export all need the original, and it can't be recovered later | Measured | Keep each original in private storage from the first real message |
| 2 | **Deleting sent mail resets the daily sending limit.** 50 sent, then 10 refused. After deleting the sent message, 50 more were accepted. It also erases the bounce and complaint record that pauses spammers | Measured | Count sending in a record that outlives the message |
| 3 | **Mail can be lost silently.** If a message is waiting for the relay and its sender deletes it from Sent and then Trash, it is never sent and nobody is told | Measured | Keep the delivery until it finishes, or ask the sender whether to cancel |
| 4 | **Our outage punishes users.** If the relay rejects Tomex itself, or is down for the two-day retry period, each message is marked as failed for good. An account with 20 waiting recipients was paused for "many of its messages came back undelivered" | Measured, both cases | Tell relay faults from bad addresses. Hold the queue, alert operators, never count it against a user |
| 5 | **A few connections can exhaust the mail server.** Incoming messages are held in memory. Twelve unfinished 30 MB messages used 371 MB. 200 connections of up to 35 MB are allowed: about 7 GB on a planned 4 GB machine | Measured, then calculated | Write to disk while receiving, cap the total, and limit connections per address |
| 6 | **A mailbox can be flooded.** One connection delivered 300 messages to one mailbox in 2.5 seconds, and tried 400 made-up addresses without being cut off. Limits count connections, not messages or guesses | Measured | Limits per sending server and per mailbox, and disconnect guessers |
| 7 | **Reply ignores Reply-To.** Replying to a shop that asks for `help@` writes to `no-reply@` | Measured | Store and use the Reply-To address |
| 8 | **Nobody would be told when something breaks.** `/api/health/mail` and `ops -- status` give answers, but nothing sends an alert | Read | Uptime checks, error reporting and queue alerts |
| 9 | **The spam filter is a placeholder.** A few phrases and sign-in results, with no reputation lists and no learning. Its own notes say to put Rspamd in front | Read | Rspamd on the mail host, feeding the existing Junk logic |

## 3. Must be fixed before opening to the public

| Fault | Evidence | Fix |
| --- | --- | --- |
| **Anyone can lock someone out.** Ten wrong passwords from a stranger block the owner's right password for 15 minutes, repeatable forever | Measured | Slow down by connection and known device, not by address alone |
| **Connection limits don't work on IPv6.** The next address in the same home block starts afresh, for sign-in, sign-up and incoming mail | Measured | Count by /64 block |
| **A Tomex address can confirm another Tomex account.** That doubles the day-one sending limit, to 100, with no outside proof | Measured | Only outside addresses raise the limit |
| **No ceiling on total outside sending.** Many small accounts together could ruin the domain's reputation | Read | A service-wide hourly limit with an alert and an emergency stop |
| **Password hashing is below current guidance.** scrypt uses 2^15. OWASP asks for 2^17, or an equivalent | Read | Raise it, and upgrade each hash at next sign-in |
| **Passwords aren't checked against known leaks.** Only a short list of common patterns | Read | A privacy-preserving leaked-password check |
| **A missing setting would use someone else's domain.** Without `MAIL_DOMAIN`, production starts as `tomex.com` | Read | Refuse to start |
| **Impostors named "TomexMail Support" aren't caught.** The check knows "Tomex" and "Tomex Mail" only, which matters now the domain is tomexmail.com | Measured | Add the joined name |
| **One bad message can crash the worker forever.** The 100-try limit works only if the failure is caught. If the process dies, the message is picked up again, even after 5,000 tries | Measured: still picked up. The crash itself wasn't forced | Check the count before starting |
| **Sign-in history and IP addresses are kept until the account is erased** | Read | A stated retention period |
| **No way to download your mailbox or account data** | Read | Export, using the originals from fault 1 |
| **Encryption to the relay is optional** with an `smtp://` address | Read | Require it |
| **Terms and privacy pages are drafts** | Read | A lawyer's review |

## 4. Application architecture

| Area | State |
| --- | --- |
| **Web app** | React pages, and one API that runs on Vercel or a normal server |
| **Mail host** | A worker, an incoming mail server and a virus scanner, in Docker. It shares only the database and storage with the web app. Either half can fail without losing mail, as tested locally |
| **Sign-in** | A separate session per account, 30 days, in a secure cookie. The server stores only a hash of it |
| **Account isolation** | Every mail query starts from the signed-in account, and the database refuses to link one account's labels or files to another's messages. Tested |
| **Database** | 26 tables, in five versioned steps. Separate limited logins for web, mail and operators |
| **Messages** | Each person has their own copy, with text search in the database. Search by `from:`, `to:` or `subject:` has no index and will slow down in large mailboxes |
| **Attachments** | Browser to private storage, then scanned, then released. Copies are shared between sender and recipients, and checked against a fingerprint on every download |
| **Several accounts** | Up to 10 per browser. Each tab belongs to one account and can't act as another. Tested |
| **Company features** | None. No staff accounts, no admin pages. Some empty columns and tables from the earlier company version remain and are harmless |

**Main isolation risk:** the web login can technically read every mailbox. The code is the only barrier between accounts. PostgreSQL row-level security would add a second one, and is worth adding before public opening.

## 5. Email functionality

### What is real, and what is simulated

| Feature | State |
| --- | --- |
| Mail between Tomex accounts, drafts, undo, send later, search, labels, rules, Junk, Social | **Complete.** Real, not simulated |
| Sending outside | **Built, never proven.** Without a relay, messages are marked "Not sent" and never shown as delivered |
| Receiving from outside | **Built, never proven.** Tested with local programs only |
| SPF, DKIM and DMARC checks and signing | **Built, simulated.** Tested with made-up DNS |
| Bounces and spam complaints | **Built, simulated.** Real providers' reports vary more than the test ones |
| Password reset and recovery email | **Built, simulated.** Development writes the link to a private file |
| Virus scanning | **Built.** A real ClamAV engine with one harmless test signature, not the full set |
| Private storage | **Built.** Tested with a local S3 server, not the provider you'll choose |
| Demo mailbox contents | **Simulated.** `npm run seed`, development only |
| IMAP, phone mail apps, mailbox import | **Not built** |
| Push notifications with Tomex closed, vacation replies, address book, aliases, forwarding | **Not built** |

### Sending

**Built:** queue, one signed return address per recipient, DKIM signing, about two days of retries, bounce handling, pauses for abuse.

**Still needed:** faults 2 to 4, a relay account, a signing key, DNS, and connection reuse. Each recipient now opens a new connection and fetches the attachments again.

"Accepted" means the relay took the message. It doesn't mean it reached the inbox, and Tomex says so.

**Relay or our own sending server?** Start with a relay. A new server has no reputation, and many hosts block outgoing port 25 by default. The relay must:

1. Allow **ordinary person-to-person mail from members of the public**. Many are for receipts and newsletters only. Get this in writing.
2. Keep our return addresses, `bounces+…@tomexmail.com`. If it replaces them, bounces won't match and an adapter is needed.
3. Not rewrite links or add tracking.
4. Pass on complaints, and ideally identify individual abusive senders.

### Receiving

**Built:** saving before accepting, retries, refusing unknown addresses, sender checks, scanning, Junk, quarantine.

**Still needed:** faults 1, 5, 6 and 9, a server with inbound port 25, a certificate, and a test with real providers.

- **Certificate:** it is read once at start, so renewal must restart the mail server.
- **Mailing lists and forwarding:** mail from strict domains can be refused after forwarding. Watch for this in the pilot.
- **Second mail server:** not needed at first. Senders normally retry for days, but the server must come back quickly.

### IMAP

Not built, and not needed to launch: the website works directly on the mailbox, so there is nothing to synchronise. It is needed for phone and desktop mail apps.

It needs stored originals, permanent message numbers in each folder, app passwords and mail submission on port 465 or 587. **Recommendation: launch with the website, keep originals from day one, and build IMAP later.** Building on Dovecot is likely safer than writing an IMAP server.

### Capacity

One worker handles up to 5 incoming messages, 20 outgoing recipients and 4 files per pass, with a second between passes. That is enough for a pilot. More workers can run side by side. **No load test has been done.**

## 6. Security

| Area | In place | Gap |
| --- | --- | --- |
| **Passwords** | scrypt, 10 characters or more | Strength and leak check (section 3) |
| **Sessions** | Hashed, revocable, ended by a password change | None found |
| **Two-step sign-in** | App codes, backup codes, encrypted secrets | No passkeys. A good later addition |
| **Recovery** | Reset link, recovery key, 3-day wait for a lost phone. Operators can't let anyone in | Without a confirmed recovery email, losing both password and key is final. By design |
| **Mailbox isolation** | See section 4 | Row-level security |
| **Spam and abuse** | Sign-up puzzle, daily limits, automatic pauses, reports | Faults 2, 6 and 9, total ceiling |
| **Attachments** | Program files refused, everything else scanned and locked until clean, quarantine unreachable from the web | Full virus definitions not yet tested. Programs inside archives rely on the scanner |
| **Rate limits** | Sign-in, sign-up, recovery, sending, uploads, connections | IPv6, lockout. Search and reading have none |
| **Deletion** | Trash after 30 days. Closed accounts erased after 30 days, files included. Addresses never reissued | Backups keep erased mail until they expire. The privacy policy must give that period |
| **Encryption** | In transit everywhere in the design | Mail isn't end-to-end encrypted. Whoever controls the database or storage can read it. Say so publicly |

## 7. Infrastructure required

Nothing here has been bought or set up.

| Part | Needs | Starting size (estimate) |
| --- | --- | --- |
| **Vercel** | A paid plan: the free one is for non-commercial personal use. Same region as the database | One project |
| **Mail server** | Always-on Linux with Docker, fixed IPv4, editable reverse DNS, **inbound port 25 confirmed open**. Not Vercel | 2 processors, 8 GB. The scanner alone may use 3 GB, and Rspamd is extra |
| **PostgreSQL** | Version 16 or later, encrypted connections, connection pooling, recovery to any minute | 2 processors, 4 to 8 GB, 50 GB that can grow |
| **Private storage** | S3-compatible. Two private buckets, separate keys, encryption, protection from accidental deletion | Pay for use |
| **Workers** | On the mail server, already packaged | Included |
| **Sending relay** | See section 5 | By volume |
| **Monitoring** | Uptime, errors, queues, disk, certificate expiry, backups | One alerting service |
| **Reputation** | Google Postmaster Tools, Microsoft's equivalent, a DMARC report reader, blocklist checks | Several are free |
| **Backups** | A copy of database and files with a different provider, and a practised restore | Same size as the data |

- **Storage is what grows.** The limit is 5 GB each. If 1,000 people averaged 500 MB, that is 500 GB of files, and keeping originals adds more. These are assumptions to plan with, not a forecast.
- **Cloudflare R2 doesn't list bucket versioning as supported** and offers retention locks instead. Our recovery plan assumes versioning, so choosing R2 means changing the plan. Locks must also not block erasing accounts.
- **Published prices found:** Vercel Pro at $20 a month. **Correction:** MailChannels, named here earlier, forbids serving users of an email service without its written permission. See the [infrastructure plan](8-infrastructure-plan.md) for all providers and costs.

## 8. Domain readiness: tomexmail.com

**Ownership isn't confirmed.** This environment couldn't look up the domain's registration. Please confirm who holds it and where its DNS is managed.

Switching from `tomex.com` is mostly a setting (`MAIL_DOMAIN`). Default values in `config.ts`, `auth.tsx`, `landing.tsx` and two example files also need updating. **Choose the domain before anyone registers**, because addresses can't be moved afterwards.

| Record | Name | Value | Comes from |
| --- | --- | --- | --- |
| Website | your choice, such as `tomexmail.com` or `mail.tomexmail.com` | **Pending** | Vercel |
| A | `mx1.tomexmail.com` | **Pending:** the fixed IP | Mail server host |
| MX | `tomexmail.com` | `10 mx1.tomexmail.com` | Us. **Publish last** |
| SPF (TXT) | `tomexmail.com` | `v=spf1 <relay's part> -all` | Relay. One SPF record only |
| DKIM (TXT) | `tomex1._domainkey.tomexmail.com` | **Pending:** public key | Us: `npm run ops -- dns` prints it. The relay may need its own as well |
| DMARC (TXT) | `_dmarc.tomexmail.com` | `v=DMARC1; p=none; rua=mailto:dmarc@tomexmail.com` | Us. Move to `quarantine`, then `reject`, once reports are clean |
| Reverse DNS | the mail server's IP | `mx1.tomexmail.com` | Set at the **server host**, not in the domain's DNS |
| Relay domain check | **Pending** | **Pending** | Relay |
| MTA-STS and TLS reports (TXT) | `_mta-sts` and `_smtp._tls` | **Later** | Us. Needs a small policy page, not built |

**Certificates:** Vercel issues the website's. The mail server needs its own for `mx1.tomexmail.com`, from a public authority such as Let's Encrypt, with automatic renewal.

**Postmaster and abuse addresses** refuse mail until an operations mailbox is chosen. Do that before publishing MX.

`npm run ops -- dns` checks MX, SPF, DKIM and DMARC. It doesn't check reverse DNS or certificates, and it doesn’t confirm the relay’s part of SPF. It also expects `mx` in the SPF record, which is only needed if our own server sends mail directly.

## 9. Summary

| | |
| --- | --- |
| **Complete** | Registration, sign-in, recovery, two-step sign-in, several accounts, mail between Tomex accounts, the whole interface, attachments, operator tools |
| **Incomplete** | The faults in sections 2 and 3, monitoring, export, load testing, legal pages, independent review |
| **Simulated** | Every exchange with another provider, public DNS, bounces, complaints, full virus definitions |
| **Rebuild** | No whole part. Rework storage of originals, sending records, fault handling and the incoming data path. Replace the spam scoring |
| **Reuse** | The interface unchanged, accounts, database design, queues, attachment pipeline, split hosting, operator tools |

### Architectural risks, highest first

1. **Reputation.** Free public sign-up attracts spammers. One bad week can send everyone's mail to Junk, and recovery is slow.
2. **Relay terms.** Many relays may refuse this kind of service. Without one, there is no outside sending.
3. **Originals not kept.** Every day of real mail without them is lost to IMAP and export for good.
4. **One mail server and one database.** Failures delay mail rather than lose it, provided backups are restored in practice.
5. **People.** Somebody must read abuse reports and answer alerts every day. There is no tool that replaces this.

## 10. Recommended sequence

| Phase | Work | Finished when |
| --- | --- | --- |
| **A. Fix the code** | Section 2 except monitoring and Rspamd, then section 3's code items. No outside services needed | Each fault has a test that failed before and passes now |
| **B. Decide** | The choices below | Relay approval in writing, domain confirmed |
| **C. Private staging** | Database, storage, mail server, Vercel, Rspamd, monitoring. Registration closed, no MX | A backup has been restored. Alerts arrive |
| **D. Prove sending** | DKIM, SPF, DMARC, reverse DNS, relay | Real messages pass all checks at Gmail, Outlook and Yahoo, and a real bounce comes back |
| **E. Prove receiving** | Certificate, then MX | Real mail arrives from several providers, and none is lost while the server is restarted |
| **F. Private pilot** | 20 to 50 invited people for about a month | Few bounces, complaints under 0.1%, no lost mail |
| **G. Independent review** | Security test, load test, legal review | Serious findings fixed |
| **H. Open gradually** | Limited daily sign-ups, then more | Reputation holds |
| **I. Later** | IMAP and app passwords, passkeys, push notifications | |

### Decisions needed from you

1. Is tomexmail.com registered in your name, and where is its DNS managed?
2. Will addresses end in `@tomexmail.com`? This is permanent.
3. Which region should hold people's data? It decides the providers and the law that applies.
4. Launch with the website only, and add phone mail apps later? (Recommended)
5. Who answers abuse reports and alerts every day?
6. What is the monthly budget, and how many people do you expect in the first six months?

## Sources

[Vercel fair use](https://vercel.com/docs/limits/fair-use-guidelines) · [Vercel pricing](https://vercel.com/pricing) · [Google sender guidelines](https://support.google.com/mail/answer/81126) and [FAQ](https://support.google.com/mail/answer/14229414) · [OWASP password storage](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html) · [R2 S3 compatibility](https://developers.cloudflare.com/r2/api/s3/api/) and [bucket locks](https://developers.cloudflare.com/r2/buckets/bucket-locks/) · [MailChannels pricing](https://www.mailchannels.com/pricing) · [Port 25 on cloud servers](https://www.ionos.com/help/server-cloud-infrastructure/firewall-policies/unblocking-port-25-for-sending-emails/)

Read through search results on 25 December 2026. Confirm each on the provider's own page before signing up.
