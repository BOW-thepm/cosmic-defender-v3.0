# Backend and database

One Node service (Fastify, TypeScript run directly) with three jobs, chosen by `PROCESSES`:

| Job | Does | Scaling |
| --- | --- | --- |
| `api` | Web app and JSON API | Many copies; no state in memory |
| `worker` | Outbox, delivery queue, retries, clean-up | Many copies; rows are claimed with `skip locked` |
| `smtp` | Receives outside mail | Many copies behind MX records |

PostgreSQL holds everything except attachment bytes. Development uses embedded PGlite with the same SQL. Attachments sit behind a three-method `BlobStore` in `server/src/lib/storage.ts`. The version supplied writes to disk, so **running on several machines needs shared or S3-compatible storage first**.

## Data

| Group | Tables |
| --- | --- |
| People | `users`, `plans`, `retired_usernames`, `sessions`, `tokens`, `backup_codes`, `security_events` |
| Mail | `messages`, `attachments`, `labels`, `message_labels`, `rules`, `sender_verdicts` |
| Transport | `deliveries`, `inbound_log`, `blob_garbage` |
| Running the service | `abuse_reports`, `audit_log`, `settings`, `rate_limits` |

The schema is `server/src/db/migrations/001_init.sql`; migrations apply at start. Child rows carry the owner's id in composite foreign keys, so the database itself refuses to attach one person's label or file to another's message.

## Security

- Passwords use scrypt. Session, reset and recovery tokens are stored only as hashes.
- Two-step secrets are encrypted with `APP_SECRET`; a code can't be used twice.
- Cookies are HttpOnly and SameSite, and changes also need an `x-tomex` header, which other sites can't send.
- Message HTML is cleaned on the server and shown in a sandboxed frame without scripts.
- Rate limits live in the database, so they hold across copies.
- The browser receives no keys or relay details.

Message bodies are **not** end-to-end encrypted. Whoever runs the database can technically read them, so use disk encryption and restrict access.

## Production checklist

1. Managed PostgreSQL with backups you have restored at least once.
2. A reverse proxy with HTTPS, and `TRUST_PROXY=true`.
3. `APP_SECRET` in a secret manager.
4. Backups of attachment storage.
5. Monitoring of `/api/health`, queue length and disk space.
