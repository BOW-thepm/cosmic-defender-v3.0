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
| Mail | `messages`, `attachments`, `labels`, `message_labels`, `rules`, `sender_verdicts`, `category_choices` |
| Transport | `trusted_senders`, `deliveries`, `inbound_queue`, `inbound_log`, `quarantine`, `blob_garbage`, `service_status` |
| Running the service | `abuse_reports`, `audit_log`, `settings`, `rate_limits` |

The schema is in `server/src/db/migrations/`. Development applies it at start. Production refuses to start until `npm run migrate` has been run. Child rows carry the owner's id in composite foreign keys, so the database itself refuses to attach one person's label or file to another's message.

## Security

- Passwords use scrypt. Session, reset and recovery tokens are stored only as hashes.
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
- Rate limits live in the database, so they hold across copies.
- The browser receives no keys or relay details.
- Files are locked until a virus check passes. In production, no scanner means no attachments.
- The web app, mail host and operator tools use separate database logins. The first two have separate storage keys. See [Deployment](6-deployment.md#2-how-the-halves-trust-each-other).

## Abuse prevention

| | What happens |
| --- | --- |
| Sign-up: bots | The browser solves a small sum in the background, well under a second on a laptop. Each answer works once. It gets harder after several accounts from one connection, or a surge everywhere. No puzzle, and no outside service |
| Sign-up: rate | 20 accounts an hour and 60 a day from one internet address. High, because homes, schools and phone networks share one |
| Sign-in | 10 wrong passwords per account, 100 tries per internet address, in 15 minutes |
| Sending | 30 messages a minute, and the [daily limits](1-product.md#limits) |
| Outgoing spam | Messages to outside addresses are scored first. A clear match isn't sent, and the writer is told what to change |
| Bounces | At least 15 in a day that are also a third of what was sent pauses outside sending for 24 hours |
| Complaints from other providers | Three different people in a week, and 2% of what was sent, does the same |
| Reports inside Tomex | Kept for an operator to judge. They never act by themselves, so they can't be used against someone |
| Emergency | One command stops new accounts. Existing ones carry on |

A pause affects only mail to other providers. The person is told why, and waiting mail goes out afterwards.

Bounces and complaints are matched by a signed return address, unique to each delivery, so they can't be made up.

Message bodies are **not** end-to-end encrypted. Whoever runs the database can technically read them, so use disk encryption and restrict access.

Production setup, backups and recovery are in [Deployment](6-deployment.md).
