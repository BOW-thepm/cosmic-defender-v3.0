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
| People | `users`, `mailbox_assignments`, `plans`, `retired_usernames`, `sessions`, `tokens`, `backup_codes`, `security_events` |
| Mail | `messages`, `attachments`, `labels`, `message_labels`, `rules`, `sender_verdicts` |
| Transport | `trusted_senders`, `deliveries`, `inbound_queue`, `inbound_log`, `quarantine`, `blob_garbage`, `service_status` |
| Running the service | `abuse_reports`, `audit_log`, `settings`, `rate_limits` |

The schema is in `server/src/db/migrations/`. Development applies it at start. Production refuses to start until `npm run migrate` has been run. Child rows carry the owner's id in composite foreign keys, so the database itself refuses to attach one person's label or file to another's message.

## Security

- Passwords use scrypt. Session, reset and recovery tokens are stored only as hashes.
- Administrators never set, see or receive a password. They create a link, and the holder chooses one.
- Every mailbox needs two-step sign-in. Until it is set up, the API refuses everything except setting it up.
- The database itself refuses to change or delete activity log entries.
- Each file's SHA-256 is recorded when it is virus-checked. A download reads the whole file into memory once, compares it, and sends that copy, so nothing can change between the check and the delivery. The browser compares it again before saving.
- A file that no longer matches is locked in every mailbox that has it, and the owners are told. It unlocks by itself only if the original bytes return.
- Links with a secret carry it after `#`, which browsers don't send to servers, and the page removes it from the address bar. Errors are logged without the database's row details, which can include private data.
- Reassigning, resetting access, changing roles and changing an owner need the administrator's password again. Every change rechecks their role at the moment it is made, one change at a time.
- Outside mail whose sender name claims to be Tomex, or shows one of your addresses, goes to Spam.
- Two-step secrets are encrypted with `APP_SECRET`; a code can't be used twice.
- Cookies are HttpOnly and SameSite, and changes also need an `x-tomex` header, which other sites can't send.
- Message HTML is cleaned on the server and shown in a sandboxed frame without scripts.
- Rate limits live in the database, so they hold across copies.
- The browser receives no keys or relay details.
- Files are locked until a virus check passes. In production, no scanner means no attachments.
- The web app and mail host use separate database logins and storage keys. See [Deployment](6-deployment.md#2-how-the-halves-trust-each-other).

Message bodies are **not** end-to-end encrypted. Whoever runs the database can technically read them, so use disk encryption and restrict access.

Production setup, backups and recovery are in [Deployment](6-deployment.md).
