# Deployment: assessment, changes and checklist

**Status: proposed, waiting for review.** Nothing is deployed. Outside email has never been configured or tested with a real provider.

## 1. Target

```
Browser ── HTTPS ──> Vercel: web app (CDN) + API (function)
                        │                    │
                        v                    v
                 PostgreSQL host     Private object storage
                        ^                    ^
                        │                    │
Other providers ─ 25 ─> Mail host: smtp + worker + ClamAV ──> Sending relay
```

The two halves never call each other. The API writes a message to the outbox in PostgreSQL; the worker on the mail host picks it up. If the mail host is down, people can still read and write, and outgoing mail waits.

This split mostly exists already: `PROCESSES=worker,smtp` runs the mail half of the same code without the API. The SMTP server and delivery code stay as they are.

## 2. What doesn't fit on Vercel

| Component | Today | Problem on Vercel | Belongs on |
| --- | --- | --- | --- |
| SMTP server (`services/inbound.ts`) | Listens on port 25 | Functions can't accept SMTP connections | Mail host, unchanged |
| Worker (`worker.ts`) | Checks the queue every second | Functions don't run continuously | Mail host, unchanged |
| Outgoing delivery (`services/delivery.ts`) | Run by the worker | Needs retries over two days | Mail host, unchanged |
| Virus scan on upload (`services/mail.ts`) | API connects to ClamAV | ClamAV must not be open to the internet | Mail host, **needs change** |
| Attachments (`lib/storage.ts`) | Local disk | No lasting disk, and both halves need the files | Object storage, **needs change** |
| 20 MB uploads and downloads | Pass through the API | Function requests are capped at 4.5 MB | Direct to storage, **needs change** |
| Embedded database | Development only | One process, needs a disk | PostgreSQL host. Already refused in production |
| Web app, API, sessions, rate limits | Stateless, all in PostgreSQL | None | Vercel |

## 3. Problems the split itself creates

These would pass a quick look and then mislead people:

1. **The API would think sending is off.** It checks for `OUTBOUND_SMTP_URL`, which should exist only on the mail host. Password-recovery emails would be marked "held" and never sent, retry would be refused, and notices would say outside mail is off.
2. **The control panel would report the wrong state** for sending, receiving, TLS and scanning, because it reads the settings of its own process.
3. **Nobody would notice a stopped worker.** Mail would sit in the outbox.

One fix covers all three: the mail host records what it has configured, plus a regular heartbeat, in PostgreSQL. The API reads that instead of its own settings. No secrets are stored there.

## 4. Changes needed

| # | Change | Effect |
| --- | --- | --- |
| 1 | S3-compatible `BlobStore`, chosen by settings; disk stays for development | Adds |
| 2 | Short-lived signed links for uploading and downloading attachments. The API still checks ownership, size, type and quota | Adds. Keeps the 20 MB limit |
| 3 | Scan on the mail host. A message with an unscanned file waits; an infected one is stopped and the sender told | **Behaviour change:** infected files are caught shortly after attaching, not instantly |
| 4 | Mail host status and heartbeat table; API and control panel read it | Adds |
| 5 | `npm run migrate` as its own step, with separate database users for running and migrating | Adds |
| 6 | Mail host package: Dockerfile and Compose file with smtp, worker and ClamAV, health checks and restarts | Adds |
| 7 | Remove delivery and clean-up from the Vercel function (`vercel.ts`), and its daily schedule | **Removes** |
| 8 | Remove storage of attachments in the database (`002_blobs.sql`, `databaseStore`) | **Removes** |
| 9 | Tests that run the two halves as separate processes sharing only the database and storage | Adds |

Changes 7 and 8 undo parts of an earlier one-host Vercel version, committed before this plan was decided. It was never deployed, so there is no data to move.

## 5. What stays intact

- **Sign-in:** sessions are hashed in PostgreSQL, with an HttpOnly, Secure, SameSite cookie. The web app and API share one address, so cookies and the cross-site protection work unchanged.
- **Mailbox isolation:** enforced by scoped queries and composite foreign keys, wherever the code runs. Signed file links are the one new path, so they get their own isolation tests.
- **Two-step sign-in:** depends on `APP_SECRET` never changing.
- All 28 server tests and both browser suites must still pass.

## 6. Settings

S = secret. Secrets live only in Vercel's and the mail host's own settings, never in Git.

| Variable | Vercel | Mail host | |
| --- | --- | --- | --- |
| `DATABASE_URL` | Yes, pooled | Yes, direct | S |
| `APP_SECRET` | Yes | Yes, same value | S |
| `MAIL_DOMAIN`, `MAIL_HOST` | Yes | Yes | |
| `APP_ORIGIN` | Yes | Yes | |
| `S3_ENDPOINT`, `S3_REGION`, `S3_BUCKET` (new) | Yes | Yes | |
| `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` (new) | Yes | Yes, separate key | S |
| `NODE_ENV=production` | Set by the app | Yes | |
| `PROCESSES=worker,smtp`, `HOST=0.0.0.0` | No | Yes | |
| `OUTBOUND_SMTP_URL` | **No** | Yes | S |
| `DKIM_PRIVATE_KEY_FILE`, `DKIM_SELECTOR` | **No** | Yes | S |
| `INBOUND_SMTP_PORT=25`, `INBOUND_TLS_CERT_FILE`, `INBOUND_TLS_KEY_FILE` | No | Yes | S |
| `CLAMD_HOST`, `CLAMD_PORT` | No | Yes | |

Vercel previews need their own database, or none. They must never use the production one.

## 7. Outside services

| Service | Requirements |
| --- | --- |
| Domain | Proven ownership and DNS control. Not checked for `tomex.com` |
| PostgreSQL 16 or newer | Encrypted connections, connection pooling, daily backups with point-in-time restore, near the Vercel region |
| Object storage | S3-compatible, private, encrypted, with browser upload rules for the app's address only |
| Mail host | Always-on Linux server, about 4 GB memory (ClamAV uses most of it), fixed IP, **inbound port 25 open**, reverse DNS. Confirm port 25 with the provider before paying |
| Sending relay | Permits personal mail between people, not only transactional mail |
| Monitoring | Alerts for a missed heartbeat, a growing outbox and a full disk |

Vercel's Hobby plan is for personal, non-commercial use. Check its current terms before opening Tomex to the public.

## 8. Checklist

**Before code**
- [ ] This assessment reviewed, including changes 3, 7 and 8
- [ ] Domain ownership confirmed, and whether it already handles mail
- [ ] Database, storage, mail host and relay chosen

**Database**
- [ ] Create it, with separate migration and app users
- [ ] Run migrations, then test restoring a backup

**Web app**
- [ ] Put the settings into Vercel and deploy
- [ ] Check sign-up, two-step sign-in, a 20 MB attachment, and that one account can't open another's files
- [ ] Make the first owner

**Mail host**
- [ ] Start worker, smtp and ClamAV; the control panel shows a fresh heartbeat
- [ ] Mail between two Tomex accounts arrives after the 10-second undo
- [ ] Stop the worker: mail waits, an alert fires, and it sends after a restart

**Outside mail**
- [ ] Follow [the infrastructure plan](4-email-infrastructure.md), publishing MX records last
- [ ] Complete its "Prove it" list. Until then, no address is described as working

**Going back:** redeploy the previous Vercel version. Migrations only add, so older code keeps working. To pause mail, stop the mail host; other providers normally retry for days.
