# Running on Vercel

Vercel serves the web app from its CDN and runs the API as one function (`server/src/vercel.ts`). `scripts/build-vercel.mjs` packs both.

## Setup

1. Create a project with the root directory `tomex-mail`.
2. Set two secrets, each from `openssl rand -hex 32`: `APP_SECRET` and `CRON_SECRET`. Set `MAIL_DOMAIN` too if it isn't `tomex.com`.
3. In the project's **Storage** tab, add Neon PostgreSQL and connect it. That sets `DATABASE_URL`.
4. Redeploy. Tables are created on the first request.
5. Sign up, turn on two-step sign-in, then make yourself the owner in the database's SQL editor:

```sql
update users set role = 'owner' where username = 'your.username';
```

## What is different from a normal server

| | On Vercel |
| --- | --- |
| Incoming mail from other providers | **Impossible.** Vercel can't listen for SMTP. Run `PROCESSES=smtp` on a small server against the same database, but it also needs shared attachment storage first |
| Attachments | Kept in the database, 4 MB each, because requests are capped at 4.5 MB |
| Send later, retries | Move when anyone uses Tomex, or at the daily scheduled run. A quiet service can send late |
| Undo send | The function stays up for the 10 seconds, then sends |

The free Hobby plan is for personal, non-commercial use. A public or paid service needs Pro, which also allows a schedule every minute.
