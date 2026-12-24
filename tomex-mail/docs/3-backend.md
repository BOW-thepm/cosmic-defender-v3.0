# Backend and database

One Node service (Fastify, TypeScript run directly) with three jobs, chosen by `PROCESSES`:

| Job | Does | Scaling |
| --- | --- | --- |
| `api` | Web app and JSON API | Many copies; no state in memory |
| `worker` | Virus checks, filing accepted mail, outbox, delivery and retries, clean-up | Many copies; rows are claimed with `skip locked` |
| `smtp` | Checks outside mail and saves it to a queue | Many copies behind MX records |

PostgreSQL holds everything except attachment bytes. Development uses embedded PGlite with the same SQL. File bytes sit behind `BlobStore` in `server/src/lib/storage.ts`: S3-compatible storage when `S3_BUCKET` is set, otherwise this machine's disk. Running the jobs on separate machines requires S3. With it, browsers upload and download directly, using links the API grants after checking ownership, type, size and quota.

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
- Each file's SHA-256 is recorded when it is checked. Files the servers read back must still match.
- Two-step secrets are encrypted with `APP_SECRET`; a code can't be used twice.
- Cookies are HttpOnly and SameSite, and changes also need an `x-tomex` header, which other sites can't send.
- Message HTML is cleaned on the server and shown in a sandboxed frame without scripts.
- Rate limits live in the database, so they hold across copies.
- The browser receives no keys or relay details.
- Files are locked until a virus check passes. In production, no scanner means no attachments.
- The web app and mail host use separate database logins and storage keys. See [Deployment](6-deployment.md#2-how-the-halves-trust-each-other).

Message bodies are **not** end-to-end encrypted. Whoever runs the database can technically read them, so use disk encryption and restrict access.

Production setup, backups and recovery are in [Deployment](6-deployment.md).
