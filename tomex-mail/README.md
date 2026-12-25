# Tomex Mail

Email the company controls: administrators create each mailbox and assign it to one named person. It includes webmail, account security, a control panel, and the mail server behind them.

Sign-up, plans and public pages are switched off. They are kept in the code and return with `PUBLIC_SERVICE=true`.

**What is real today.** Mail between Tomex mailboxes is genuinely delivered. Mail to and from other providers is written and tested against local servers, but it stays off until a domain, DNS and a sending relay are set up. Until then outside mail is held and plainly marked "Not sent". No `@tomex.com` address works on the public internet yet.

**The domain:** `tomex.com` has not been bought and may belong to someone else. It is only a placeholder. Set `MAIL_DOMAIN` to a domain you own before going live.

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

Open http://localhost:4000. `npm run seed` prints the sample accounts' password and a two-step key to add to an authenticator app. Choose your own with `DEMO_PASSWORD` and `DEMO_TWO_STEP_KEY`, or set `REQUIRE_TWO_STEP=false` to skip two-step setup during development.

| Account | What it shows |
| --- | --- |
| `abraham` | A full mailbox |
| `david` | A nearly empty mailbox |
| `noor` | Someone who still has to set up two-step sign-in |
| `amara` | The owner, with the control panel at `/admin` |

To start over, delete `.data`. For live reload, run `npm run dev` and `npm run dev:web` side by side.

On a real installation nothing is seeded. Create the first owner from the server's shell. It emails (or, before outgoing mail works, prints) a link where the holder chooses their own password:

```bash
npm run admin -- create your.name --holder "Your Name" --contact you@elsewhere.example --purpose "Running Tomex" --role owner
```

Everyone else is created in the control panel, under **Mailboxes**. Then make a second person an owner, so one lost phone can't lock the company out. `npm run admin -- owners` shows who is ready.

During development, mail that would leave Tomex is written to `.data/dev-mail.txt`, including its links.

## Test it

| Command | Covers |
| --- | --- |
| `npm run typecheck` | Server and web types |
| `npm test` | Accounts, mailbox lifecycle, permissions, mail and SMTP over local sockets. See below for PostgreSQL |
| `node e2e/split.mjs` | The Vercel half and the mail host as separate processes, with outages and a restore. Its header lists what it needs, and how to run it against the built mail host image |
| `npm run e2e` | Browser journeys, the public mode, and every screen at five sizes, light and dark. Needs Playwright and a build |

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
