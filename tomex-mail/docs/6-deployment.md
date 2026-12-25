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

- **Database:** separate logins, set in `server/src/db/grants.sql`. The mail host can't read password hashes, two-step secrets, recovery keys or session tokens. The web app can't alter mail host reports or quarantine records. Neither can change tables.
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
| Sending relay | Retries for about two days, then the sender is told | |
| Vercel | The website is unavailable. Mail still arrives and leaves | |

For outages longer than a few days, run a second `smtp` on another machine and publish it as a second MX record. It needs only the same settings and its own `MAIL_HOST`.

If accepted mail fails 100 times, it is set aside, never deleted, and shown in the control panel. After fixing the cause, run this on the mail host:

```bash
docker compose --env-file mail.env run --rm worker node server/src/requeue.ts
```

## 4. Virus checks

| Status | Download | Send | What people see |
| --- | --- | --- | --- |
| Checking | No | Waits | "Checking for viruses" |
| Check failed, or no scanner | No | Waits. After 10 minutes the sender gets a notice; after a day the message returns to Drafts | "Couldn't be checked yet" |
| Infected | No | Returns to Drafts with a notice | "Virus found", or "Removed: it contained a virus" |
| Clean | Yes | Yes | "Virus-checked" |
| No longer the file that was checked | No | Returns to Drafts with a notice | "Locked: it no longer matches the file that was checked" |

The holder gets a notice in their inbox when incoming files are late, when they become ready, and when one is removed. Infected files move to the private bucket, which the web app can't open, and are erased after 30 days. The scanner saves the exact bytes it checked under a new name, so replacing an upload afterwards has no effect. Replacing the saved copy, which takes a storage key, locks the file instead (section 10). Incoming mail with an infected file goes to Spam, without the file.

## 5. Password recovery

- The **recovery key** works without the mail host.
- **Recovery email** is queued by the web app and sent by the mail host. The link is created as it is sent, so the queue never holds one. It goes only to the address confirmed at that moment.
- Failed sends are retried for up to two hours, starting after one minute. Older requests are dropped.
- The page says when mail is late or off, in the same words whether or not the account exists.

**Setup links**

| | |
| --- | --- |
| Made from | 32 random bytes. Only a hash is stored |
| Works | Once, for 24 hours. Owners and operators can choose 1 to 72 under **Settings** |
| Stops working | When used, when a newer one is made, and when the mailbox is reassigned, suspended, deactivated or archived |
| In production | Emailed to the holder only. The mail host makes the link as it sends it, so it is never in the queue, the logs or the control panel |
| Before the relay works | The control panel refuses to make mailboxes. Only the server's shell can show a link, for the first owner |
| In development | Shown once in the control panel. Mail that would leave is written to `.data/dev-mail.txt`, which only you can read |

A link is as safe as the inbox it goes to. Use an address the holder already protects with two-step sign-in.

## 6. Settings

**S** = secret. Secrets live only in Vercel's settings and `mail.env`, never in Git.

| Variable | Vercel | Mail host | |
| --- | --- | --- | --- |
| `APP_SECRET` | Yes | **No** | S |
| `INTERNAL_SECRET` | Yes | Same value | S |
| `DATABASE_URL` | `tomex_web`, pooled | `tomex_mail`, direct | S |
| `DATABASE_CA` (text) or `DATABASE_CA_FILE` | If the provider has its own authority | Same | |
| `APP_ORIGIN`, `MAIL_DOMAIN`, `MAIL_HOST` | Yes | Yes | |
| `PUBLIC_SERVICE` | Leave out, or `false` | Same | |
| `S3_ENDPOINT`, `S3_REGION`, `S3_BUCKET` | Yes, also while building | Yes | |
| `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` | Files bucket only | Separate key, both buckets | S |
| `S3_MAIL_BUCKET` | **No** | Yes | |
| `OUTBOUND_SMTP_URL`, `DKIM_*`, `INBOUND_TLS_*` | **No** | Yes | S |

The mail host's list is in `mailhost/mail.env.example`. Previews must never use the production database.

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

**Changing them later:** `INTERNAL_SECRET` can change at any time; update both halves, and the control panel shows the mail host as silent in between. `APP_SECRET` must not change once people use two-step sign-in, or their codes stop working. Database and storage keys: create the new one, switch, then revoke the old one.

## 7. Outside services needed

| Service | Requirements |
| --- | --- |
| Domain | Bought by the company, with DNS control. `tomex.com` has not been bought |
| PostgreSQL 16 or newer | Encrypted connections, pooling, point-in-time recovery, near the Vercel region |
| Object storage | S3-compatible, two private buckets, versioning, keys limited per bucket |
| Mail host | Always-on Linux with Docker, about 4 GB memory, fixed IP, reverse DNS, **port 25 open inbound**. Confirm before paying |
| Sending relay | Permits ordinary mail between people, not only automated mail |
| Uptime monitor | Alerts by a route that doesn't depend on Tomex mail |

Vercel's Hobby plan is for personal, non-commercial use, so company email needs a paid plan. Check its terms.

**Storage rules for the files bucket:** allow only `PUT` from the app's address with the `content-type` header, and expire anything under `up/` after 7 days.

## 8. First deployment

1. Create the database. As its owner, run `server/src/db/roles.sql` with two new passwords.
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
7. Create the first owner. Run this where the web settings are available, with the web login's database address:

   ```bash
   DATABASE_URL='<tomex_web address>' NODE_ENV=production npm run admin -- create your.name --holder "Your Name" --contact you@elsewhere.example --purpose "Running Tomex" --role owner
   ```

   The holder gets the setup link by email once the relay works. Until then it is printed, so run this somewhere that doesn't record its output.

   Then make the second owner: create their mailbox in the control panel, let them finish setup, and change their role to Owner. Check both:

   ```bash
   DATABASE_URL='<tomex_web address>' NODE_ENV=production npm run admin -- owners
   ```
8. Send a 20 MB file between two mailboxes. Attach the harmless [EICAR file](https://www.eicar.org/download-anti-malware-testfile/) and see it caught. Stop the worker, see the alert, restart it.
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

**A database backup without `APP_SECRET` locks out everyone with two-step sign-in.** Take the database first and files second: files are never changed in place, so a later copy contains everything the database mentions. Keep deleted file versions for as long as database backups, or old backups will point at missing files. Backups contain private mail, so encrypt them. They also hold the holder history and activity log.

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

**A locked-out owner**

| Lost | Way back |
| --- | --- |
| Password | Recovery key, or a link to their outside recovery email. Their two-step code is still needed |
| Phone | A backup code. Otherwise another owner resets access, including two-step sign-in |
| Password, phone and codes | Another owner resets access. The link goes to the locked-out owner's outside address |
| Outside inbox as well | Another owner reassigns the mailbox and makes someone else an owner |
| Every owner | Someone with the server and the `tomex_web` database login makes a new one with the command in section 8. It is logged as "Server shell". Store that login where two people can reach it without Tomex |

The last row means the database login is as powerful as an owner. Protect it like one.

**A damaged or replaced file:** the Overview and the owners' inboxes say so. Copy that file back from the storage backup under the same name. It is checked again within six hours and unlocks. If nobody expected it, replace the storage keys and check who used them.

**A leaked secret:** replace it (section 6). For `APP_SECRET`, reset access for every mailbox, including two-step sign-in. For a database login, end all sessions too.

Practise a restore before launch and every three months.

## 11. Going back to an earlier version

| Problem | Do this |
| --- | --- |
| Bad web release | Promote the previous deployment in Vercel. Takes effect at once |
| Bad mail host release | Set `TOMEX_VERSION` in `mail.env` to the previous version and run `docker compose --env-file mail.env up -d --no-build`. Keep the last three images |
| Bad migration | Go back in code only. Migrations add and never remove, so the previous release keeps working. Restore a backup only if data was damaged |
| Unwanted outgoing mail | `docker compose stop worker`. Mail waits |
| Trouble with incoming mail | `docker compose stop smtp`. Other providers hold it. Don't remove the MX record, or mail bounces |

**Mailbox states:** releases before `003_company.sql` know only "suspended". They would let the holder of a deactivated mailbox sign in again and reopen it, and they don't require two-step sign-in. If you must go back past it, suspend every deactivated mailbox first.

**Releases before `004_hardening.sql`** don't read the new form of link, so make new setup links after going back. They also give a new holder the old mail without asking, so don't reassign mailboxes until you are forward again. Locked files stay locked.

**The exception:** never go back to a release from before this split (before `002_split.sql`). It doesn't understand locked files. No such release was ever deployed.

A migration that must remove something does it one release later, after the code stops using it.
