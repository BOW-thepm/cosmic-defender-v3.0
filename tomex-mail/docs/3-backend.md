# Backend and database

One Node service (Fastify, TypeScript run directly) with three jobs, chosen by `PROCESSES`:

| Job | Does | Scaling |
| --- | --- | --- |
| `api` | Web app and JSON API | Many copies; no state in memory |
| `worker` | Virus checks, filing accepted mail, outbox, delivery and retries, clean-up | Many copies; rows are claimed with `skip locked` |
| `smtp` | Checks outside mail and saves it to a queue | Many copies behind MX records |

PostgreSQL holds everything except attachment bytes. Development uses embedded PGlite with the same SQL. File bytes sit behind `BlobStore` in `server/src/lib/storage.ts`: S3-compatible storage when `S3_BUCKET` is set, otherwise this machine's disk. Running the jobs on separate machines requires S3. With it, browsers upload straight to storage, using links the API grants after checking ownership, type, size and quota. Downloads never use a link to storage: the API reads the file, checks it, and sends those same bytes.

## Data

| Group | Tables |
| --- | --- |
| Accounts | `users`, `plans` (one set of limits), `retired_usernames`, `sessions`, `tokens`, `backup_codes`, `recovery_requests`, `security_events` |
| Mail | `messages`, `originals`, `attachments`, `labels`, `message_labels`, `rules`, `sender_verdicts`, `category_choices` |
| Transport | `trusted_senders`, `deliveries`, `outgoing_copies`, `inbound_queue`, `inbound_log`, `quarantine`, `blob_garbage`, `service_status` |
| Running the service | `abuse_reports`, `audit_log`, `settings`, `rate_limits`, `alerts` |

The schema is in `server/src/db/migrations/`. Development applies it at start. Production refuses to start until `npm run migrate` has been run. Child rows carry the owner's id in composite foreign keys, so the database itself refuses to attach one person's label or file to another's message.

**Originals.** Every message received from outside is kept byte for byte, with the address it came from, the time, and the receiving lines Tomex adds. People who got the same message share one copy, and it goes when the last of them deletes it. An original with files stays in the private bucket, out of the web app's reach, until they pass the virus check. If one is infected it is never released, and is erased after 30 days.

**Message numbers.** Each message has a number that only goes up within a mailbox and changes when it moves folder, as IMAP requires.

**Sending records** outlive the message, so deleting mail doesn't reset a limit or hide a bounce. They are erased once they are 90 days old and the message is gone. If a message is deleted while it waits to leave, the database keeps a copy of it until it has.

## Security

- Passwords use scrypt (N 2^15, r 8, p 3, an OWASP-listed setting). Older, weaker hashes are replaced at the next sign-in. Easily guessed passwords are refused from rules and a list kept in the code. Nothing is sent anywhere.
- Session, reset and recovery tokens are stored only as hashes.
- Each account on a browser has a cookie of its own. A request must name its account, and works only with that account's cookie. The API never picks one for it.
- Two-step sign-in is optional. Turning it off, or replacing backup codes, takes the password and a code.
- Losing the phone and codes takes the password, the recovery key and the recovery inbox together, then three days. See [Getting back in](1-product.md#getting-back-in).
- The database itself refuses to change or delete entries in the operators' log.
- Each file's SHA-256 is recorded when it is virus-checked. A download reads the whole file into memory once, compares it, and sends that copy, so nothing can change between the check and the delivery. The browser compares it again before saving.
- A file that no longer matches is locked in every mailbox that has it, and the operations mailbox is told. It unlocks by itself only if the original bytes return.
- Links with a secret carry it after `#`, which browsers don't send to servers, and the page removes it from the address bar. Errors are logged without the database's row details, which can include private data.
- Outside mail whose sender name claims to be Tomex, or shows one of your addresses, goes to Junk.
- Two-step secrets are encrypted with `APP_SECRET`; a code can't be used twice.
- Cookies are HttpOnly and SameSite, and changes also need an `x-tomex` header, which other sites can't send.
- Message HTML is cleaned on the server and shown in a sandboxed frame without scripts.
- Rate limits live in the database, so they hold across copies. An IPv6 home network (/64) counts as one address.
- Network addresses are removed from the sign-in history after 90 days, and entries after a year. The mail host does this through one database function and can't read the history.
- Production sends only over an encrypted connection to the relay, and won't start without `MAIL_DOMAIN`.
- The browser receives no keys or relay details.
- Files are locked until a virus check passes. In production, no scanner means no attachments.
- The web app, mail host and operator tools use separate database logins. The first two have separate storage keys. See [Deployment](6-deployment.md#2-how-the-halves-trust-each-other).

## Abuse prevention

| | What happens |
| --- | --- |
| Sign-up: bots | The browser solves a small sum in the background, well under a second on a laptop. Each answer works once. It gets harder after several accounts from one connection, or a surge everywhere. No puzzle, and no outside service |
| Sign-up: rate | 20 accounts an hour and 60 a day from one internet address. High, because homes, schools and phone networks share one |
| Sign-in | 10 wrong passwords per account from one network, and 50 from everywhere, in 15 minutes. The second limit doesn't apply to networks the holder has signed in from, so a stranger can't lock them out |
| Sending | 30 messages a minute, and the [daily limits](1-product.md#limits) |
| Outgoing spam | Messages to outside addresses are scored first. A clear match isn't sent, and the writer is told what to change |
| Everyone together | 1,000 outside messages an hour. The rest wait and operators are alerted. Reset links are exempt |
| Bounces | At least 15 in a day that are also a third of what was sent pauses outside sending for 24 hours. Only wrong addresses and spam refusals count |
| Tomex's own failures | A relay that is down, or refuses Tomex, never counts against anyone. Mail waits up to five days and leaves when the relay works again |
| Floods | In an hour, one mailbox takes 100 messages from one network, 500 in all, and 500 MB. One network gets 10 connections at a time and 1,000 messages. Beyond that the answer is "try later" |
| Address guessing | Ten unknown addresses end a connection |
| Memory | Messages still arriving wait on disk, up to 1 GB, a quarter of it per network |
| Complaints from other providers | Three different people in a week, and 2% of what was sent, does the same |
| Reports inside Tomex | Kept for an operator to judge. They never act by themselves, so they can't be used against someone |
| Emergency | One command stops new accounts. Existing ones carry on |

The hourly limits can be changed with `npm run ops -- limit`.

A pause affects only mail to other providers. The person is told why, and waiting mail goes out afterwards.

Bounces and complaints are matched by a signed return address, unique to each delivery, so they can't be made up.

## Spam filtering

`server/src/services/spam.ts` holds a list of rules. Each has a name, a number of points and, for people outside Tomex, a group: sender proof, impersonation, links, files, wording. A group has a ceiling, so wording alone can't outweigh everything else. The reasons are stored with each message. Five points (setting `spam_threshold`) means Junk, and known senders and people's own choices still apply afterwards.

An outside filter can add its opinion through one function in `scorers.ts`. An Rspamd adapter is included and is used when `SPAM_FILTER_URL` is set. The filter can only add points: it can't excuse what Tomex's own rules caught. If it fails, Tomex carries on with its own rules and raises an alert.

The adapter was tested against a stand-in. **No real Rspamd has been connected, and the built-in rules can't replace one.** They know nothing about sender reputation and don't learn.

Message bodies are **not** end-to-end encrypted. Whoever runs the database can technically read them, so use disk encryption and restrict access.

Production setup, backups and recovery are in [Deployment](6-deployment.md).
