# Tomex Mail

An independent personal email service: sign-up, webmail, account management, a staff control panel, and the mail server behind them.

**What is real today.** Mail between Tomex accounts is genuinely delivered. Mail to and from other providers is written and tested against local servers, but it stays off until a domain, DNS and a sending relay are set up. Until then outside mail is held and plainly marked "Not sent". No `@tomex.com` address works on the public internet yet.

**Check first:** nobody has verified that you own `tomex.com`. If you don't, set `MAIL_DOMAIN` to a domain you control.

## Run it

Needs Node 22.18 or newer. No database to install: development uses an embedded one.

```bash
npm install
```
```bash
npm run build
```
```bash
npm run seed
```
```bash
npm start
```

Open http://localhost:4000. `npm run seed` prints the password for the sample accounts (set `DEMO_PASSWORD` to choose it):

| Account | What it shows |
| --- | --- |
| `abraham` | A full Premium mailbox |
| `david` | A Free account |
| `amara` | The owner, with the control panel at `/admin` |

To start over, delete `.data`. For live reload, run `npm run dev` and `npm run dev:web` side by side.

On a real installation nothing is seeded. Sign up normally, then make yourself the owner from the server's shell:

```bash
npm run admin -- your.username owner
```

## Test it

| Command | Covers |
| --- | --- |
| `npm run typecheck` | Server and web types |
| `npm test` | Accounts, permissions, mail and real SMTP over sockets. See below for PostgreSQL |
| `node e2e/split.mjs` | The Vercel half and the mail host as separate processes, with outages and a restore. Its header lists what it needs |
| `npm run e2e` | Browser journeys and every screen at five sizes, light and dark. Needs Playwright and a build |

To run the server tests on PostgreSQL, one file at a time. **This wipes the database it points at.**

```bash
TEST_DATABASE_URL=postgres://localhost/tomex_test node --test --test-concurrency=1 "server/test/**/*.test.ts"
```

## Settings

All in [`.env.example`](.env.example), with the mail host's in [`mailhost/mail.env.example`](mailhost/mail.env.example). Production requires `APP_SECRET`, `INTERNAL_SECRET` and `DATABASE_URL`, and `npm run migrate` before starting.

## Documentation

- [Product and information architecture](docs/1-product.md)
- [Brand and design system](docs/2-design-system.md)
- [Backend and database](docs/3-backend.md)
- [Email infrastructure: what works, what needs setup, how to go live](docs/4-email-infrastructure.md)
- [Deployment, backup, recovery and rollback](docs/6-deployment.md)
- [Quality report and known limits](docs/5-quality.md)
