# Deployment

**Status: built and tested locally. Not deployed.** Mail has never been exchanged with a real provider.

## 1. How it fits together

```
Browser ── HTTPS ──> Vercel: web app (CDN) + API (function)
   │                    │                    │
   │ uploads only       v                    v
   └──────────> Private storage        PostgreSQL
                        ^                    ^
                        │                    │
Other providers ─ 25 ─> Mail host: smtp + worker + ClamAV ──> Sending relay
```

The two halves never connect to each other. They share the database and storage, and either can be down without losing mail.

| | Vercel | Mail host |
| --- | --- | --- |
| Runs | Web app and API | `smtp`, `worker`, ClamAV |
| Code | `server/src/vercel.ts` | `mailhost/`, `server/src/main.ts` |
| Database login | `tomex_web` | `tomex_mail` |
| Storage | Files bucket: read and write, no delete | Files bucket and private bucket |

## 2. How the halves trust each other

- **Database:** separate logins, set in `server/src/db/grants.sql`. The mail host can't read password hashes, two-step secrets, recovery keys or session tokens. The web app can't alter mail host reports, quarantine records or the operators' log. The operator tools have a third login, `tomex_ops`, that can't read mail, recovery details or secrets, and can't open a session. None can change tables.
- **Encryption:** production connections to PostgreSQL are encrypted and the certificate is checked.
- **Status notes:** the mail host reports every 15 seconds, signed with `INTERNAL_SECRET`. The web app ignores unsigned or altered notes, and treats one older than 90 seconds as an outage.
- **ClamAV** has no password, so it is reachable only from the mail host's own containers.

## 3. What happens when something is down

| Down | Effect | Recovery |
| --- | --- | --- |
| `smtp` or the whole mail host | Other providers get no answer, keep the message and retry. Most do so for days, but each sets its own limit | Mail arrives after the restart |
| `worker` | Outgoing mail, accepted incoming mail and recovery mail wait in PostgreSQL | Sent or filed after the restart |
| Database or storage | Incoming mail gets a "try later" answer (451). It is accepted only once stored | The sender retries |
| ClamAV | Files stay locked. Outgoing mail with files waits. Incoming text arrives with its files locked | Checked and released automatically |
| Sending relay, or it refuses Tomex | Mail waits for up to five days. Nobody's account is affected, and operators are alerted. After that the sender is told it was Tomex's fault and can try again | Everything waiting leaves as soon as one message gets through |
| Another provider, or one mailbox there | Retries for about two days, then the sender is told | |
| Spam filter | Tomex uses its own rules and raises an alert | By itself |
| Vercel | The website is unavailable. Mail still arrives and leaves | |

For outages longer than a few days, run a second `smtp` on another machine and publish it as a second MX record. It needs only the same settings and its own `MAIL_HOST`.

If accepted mail fails 100 times, or brings the worker down 5 times, it is set aside, never deleted, and shown by `npm run ops -- status`. After fixing the cause, `npm run ops -- retry` tries it again.

## 4. Virus checks

| Status | Download | Send | What people see |
| --- | --- | --- | --- |
| Checking | No | Waits | "Checking for viruses" |
| Check failed, or no scanner | No | Waits. After 10 minutes the sender gets a notice; after a day the message returns to Drafts | "Couldn't be checked yet" |
| Infected | No | Returns to Drafts with a notice | "Virus found", or "Removed: it contained a virus" |
| Clean | Yes | Yes | "Virus-checked" |
| No longer the file that was checked | No | Returns to Drafts with a notice | "Locked: it no longer matches the file that was checked" |

The person gets a notice in their inbox when incoming files are late, when they become ready, and when one is removed. Infected files move to the private bucket, which the web app can't open, and are erased after 30 days. The scanner saves the exact bytes it checked under a new name, so replacing an upload afterwards has no effect. Replacing the saved copy, which takes a storage key, locks the file instead (section 10). Incoming mail with an infected file goes to Junk, without the file.

## 5. Password recovery

What each person can recover is in [Getting back in](1-product.md#getting-back-in).

- The **recovery key** works without the mail host.
- A **reset link** is queued by the web app and sent by the mail host. The link is created as it is sent, so the queue never holds one. It goes only to the address confirmed at that moment.
- Failed sends are retried for up to two hours, starting after one minute. Older requests are dropped.
- The page says when mail is late or off, in the same words whether or not the account exists.

Links hold 32 random bytes, and only a hash is stored. They work once and expire: password resets after 30 minutes, the lost-phone link after an hour, confirming an address after three days. The mail host makes each link as it sends it, so it is never in the queue or the logs. Outside recovery inboxes can't be confirmed until the relay works.

## 6. Settings

**S** = secret. Secrets live only in Vercel's settings and `mail.env`, never in Git.

| Variable | Vercel | Mail host | |
| --- | --- | --- | --- |
| `APP_SECRET` | Yes | **No** | S |
| `INTERNAL_SECRET` | Yes | Same value | S |
| `DATABASE_URL` | `tomex_web`, pooled | `tomex_mail`, direct | S |
| `DATABASE_CA` (text) or `DATABASE_CA_FILE` | If the provider has its own authority | Same | |
| `APP_ORIGIN`, `MAIL_DOMAIN`, `MAIL_HOST` | Yes | Yes | |
| `SIGNUP_WORK` | Leave out (16) | No | |
| `S3_ENDPOINT`, `S3_REGION`, `S3_BUCKET` | Yes, also while building | Yes | |
| `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` | Files bucket only | Separate key, both buckets | S |
| `S3_MAIL_BUCKET` | **No** | Yes | |
| `OUTBOUND_SMTP_URL`, `DKIM_*`, `INBOUND_TLS_*` | **No** | Yes | S |
| `ALERT_WEBHOOK_URL` | No | Yes, recommended | S |
| `SPAM_FILTER_URL`, `SPAM_FILTER_PASSWORD` | No | When Rspamd is running | S |
| `SPOOL_DIR`, `SPOOL_MB`, `WORK_MEMORY_MB` | No | Compose sets the first. The others have defaults | |

The `tomex_ops` database password belongs on the operator's own machine, in neither half. The mail host's list is in `mailhost/mail.env.example`. Previews must never use the production database.

### Secrets to set before the first deployment

Two values created earlier appeared in a chat history. Both were overwritten on Vercel: `APP_SECRET` now holds a placeholder the app refuses to start with, and `CRON_SECRET` is unused and can be deleted. Run these on your own computer, signed in to Vercel and linked to the `tomex-mail` project, so nobody else sees the values.

```bash
vercel env rm APP_SECRET production --yes
```
```bash
vercel env rm CRON_SECRET production --yes
```
```bash
openssl rand -hex 32 | vercel env add APP_SECRET production --sensitive
```
```bash
(umask 077; openssl rand -hex 32 > internal-secret.txt) && vercel env add INTERNAL_SECRET production --sensitive < internal-secret.txt
```

Put the value from `internal-secret.txt` into the mail host's `mail.env`, then delete the file. `APP_SECRET` can't be read back from Vercel. To keep a copy, which section 9 recommends, generate it in your password manager and paste it into Vercel instead.

**Changing them later:** `INTERNAL_SECRET` can change at any time; update both halves, and `ops -- status` shows the mail host as silent in between. `APP_SECRET` must not change once people use two-step sign-in, or their codes stop working. Database and storage keys: create the new one, switch, then revoke the old one.

## 7. Outside services needed

| Service | Requirements |
| --- | --- |
| Domain | Bought by you, with DNS control. `tomex.com` has not been bought |
| PostgreSQL 16 or newer | Encrypted connections, pooling, point-in-time recovery, near the Vercel region |
| Object storage | S3-compatible, two private buckets, versioning, keys limited per bucket |
| Mail host | Always-on Linux with Docker, 8 GB memory (ClamAV may use 3 GB, and Rspamd is extra), fixed IP, reverse DNS, **port 25 open inbound**. Confirm before paying |
| Sending relay | Permits ordinary mail between members of the public, and keeps Tomex's return address |
| Lawyer | Reviews the draft terms and privacy pages before strangers sign up |
| Uptime monitor | Alerts by a route that doesn't depend on Tomex mail |

Vercel's Hobby plan is for personal, non-commercial use, so a public service needs a paid plan. Check its terms.

**Storage rules for the files bucket:** allow only `PUT` from the app's address with the `content-type` header, and expire anything under `up/` after 7 days.

## 8. First deployment

1. Create the database. As its owner, run `server/src/db/roles.sql` with three new passwords.
2. Create the tables and permissions, using the owner's address:

   ```bash
   MIGRATE_DATABASE_URL='<owner address>' NODE_ENV=production npm run migrate
   ```
3. Create both buckets, their rules and the two keys.
4. On the mail host, copy `mailhost/mail.env.example` to `mailhost/mail.env`, fill it in, add the keys folder (readable by user id 1000), then start it from `mailhost/`:

   ```bash
   docker compose --env-file mail.env up -d --build
   ```
5. Put the web settings into Vercel and deploy.
6. Check `/api/health` and `/api/health/mail`, then point the uptime monitor at both.
7. Sign up for an ordinary account on the site, turn on its two-step sign-in, and make it the operations mailbox (section 12). To let only a small group in at first, close registration once they have signed up.
8. Send a 20 MB file between two accounts. Attach the harmless [EICAR file](https://www.eicar.org/download-anti-malware-testfile/) and see it caught. Stop the worker, see the alert, restart it.
9. Restore a backup (section 9) before inviting anyone.
10. Follow [the infrastructure plan](4-email-infrastructure.md) for outside mail, publishing MX last.

**Later releases:** back up, migrate, update the mail host, then deploy the web app.

## 9. Backup

| What | How | Keep |
| --- | --- | --- |
| Database | Provider's point-in-time recovery, plus a daily `pg_dump` stored with a different company | 30 days |
| Files bucket | Versioning, plus a daily copy to a different company | 30 days |
| Private bucket | Versioning. Holds mail not yet filed, and quarantine | 7 days |
| `APP_SECRET`, `INTERNAL_SECRET`, DKIM key, `mail.env` | Password manager, held by two people | Always |

**A database backup without `APP_SECRET` locks out everyone with two-step sign-in.** Take the database first and files second: files are never changed in place, so a later copy contains everything the database mentions. Keep deleted file versions for as long as database backups, or old backups will point at missing files. Backups contain private mail, so encrypt them. They also hold the operators' log.

```bash
pg_dump --format=custom --file="tomex-$(date +%F).dump" '<owner address>'
```

## 10. Recovery

**Restoring the database**

1. Stop the mail host, so nothing is sent twice. Other providers hold incoming mail.
2. Restore into a **new** database; keep the damaged one. Run `roles.sql` first if the logins don't exist.

   ```bash
   pg_restore --exit-on-error --dbname='<new owner address>' tomex-2026-01-31.dump
   ```
3. Run the migration step, which also restores permissions.
4. Decide about old outgoing mail. Messages waiting at the time of the backup may already have left. To return them to Drafts instead of sending them again:

   ```sql
   update messages set folder = 'drafts', send_at = null where folder = 'outbox';
   delete from deliveries where status in ('queued', 'deferred');
   ```
5. End all sessions, since signed-out ones come back with the backup: `delete from sessions;`
6. Restore missing files to the bucket, point both halves at the new database, start the web app, check, then start the mail host.

**Losing the mail host:** nothing on it is unique except `mail.env` and the keys. Start a new one from the backup copies, update the A record and reverse DNS, and stop the old one.

**A damaged or replaced file:** `ops -- status` and the operations mailbox say so. Copy that file back from the storage backup under the same name. It is checked again within six hours and unlocks. If nobody expected it, replace the storage keys and check who used them.

**A leaked secret:** replace it (section 6). For `APP_SECRET`, everyone must turn two-step sign-in off and on again, and changing it locks out those who can't, so get advice before acting. For a database login, end all sessions too.

Practise a restore before launch and every three months.

## 11. Going back to an earlier version

| Problem | Do this |
| --- | --- |
| Bad web release | Promote the previous deployment in Vercel. Takes effect at once |
| Bad mail host release | Set `TOMEX_VERSION` in `mail.env` to the previous version and run `docker compose --env-file mail.env up -d --no-build`. Keep the last three images |
| Bad migration | Go back in code only. Migrations add and never remove, so the previous release keeps working. Restore a backup only if data was damaged |
| Unwanted outgoing mail | `docker compose stop worker`. Mail waits |
| Trouble with incoming mail | `docker compose stop smtp`. Other providers hold it. Don't remove the MX record, or mail bounces |

**Releases before `005_public.sql`** were for company mailboxes. That migration removes their roles, holders and setup links, which is the one exception to "add and never remove" above, made because no earlier release was ever deployed. Going back past it means restoring a backup from before it.

A migration that must remove something does it one release later, after the code stops using it.

## 12. Running the service

There is no administration on the website. These tools run from a shell with the `tomex_ops` database login. They can't read, search or open mail, reset a password, or sign in as anyone.

```bash
npm run ops -- status
```

On your own machine, put `DATABASE_URL` (the `tomex_ops` address), `INTERNAL_SECRET` and `MAIL_DOMAIN` in the shell first. Anything that changes something needs your name and a reason, and is logged where it can't be edited:

```bash
npm run ops -- suspend someone --by "Your Name" --reason "Sending spam, report 41"
```

| Situation | Command |
| --- | --- |
| Is everything working? | `alerts`, `status`, `dns` |
| Too much or too little mail gets through | `limits`, then `limit <name> <number>` |
| Someone needs an account | `invite` prints a link that works once, for 7 days. `withdraw-invitations` stops unused ones |
| Accounts you didn't expect | `registration close`. Existing accounts carry on. `registration open` afterwards |
| Someone may be sending spam | `suspects`, `reports`, `account <address>` |
| Stop their outside mail for a while | `pause-sending <address> --hours 48`, `resume-sending <address>` |
| Stop the account | `suspend <address>`. Signs it out everywhere and keeps its mail. New mail still arrives. `restore <address>` undoes it |
| "My message never arrived" | `trace <address>`: times and outcomes, no contents |
| After an outage | `retry` |
| A known sender keeps landing in Junk | `trust <domain>`. Works only for mail whose signature proves the domain |
| Who receives `abuse@`? | `operations-mailbox <address>` |
| What have operators done? | `log` |

**Every day at first:** `alerts`, `suspects` and `reports`, and read the operations mailbox.

### Alerts

Both mail processes look at the whole service once a minute. A new problem, a daily reminder while it lasts, and its end are written to the operations mailbox and posted to `ALERT_WEBHOOK_URL`. Each says what is wrong and what to do. They cover stopped processes, the relay, scanner, storage, database, website errors, late or set-aside mail, floods, hourly limits, damaged files, the certificate and waiting abuse reports.

They can't report their own silence. **Point an outside uptime monitor at these two addresses:**

| Address | Answers 503 when |
| --- | --- |
| `/api/health` | The website can't use its database |
| `/api/health/mail` | A mail process has stopped, or an urgent alert is open. It names no details, because anyone can read it |

Logs are one JSON object per line, with `level`, `event` and `service`. They leave out message contents, database row details and links.

The name given with `--by` is a statement, not proof. Whoever holds the `tomex_ops` login can type any name, so give it to few people.
