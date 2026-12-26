# Tomex Mail

An independent email service. Someone with an invitation link chooses an address, sets a password and uses their mailbox, and can keep several. There is no administrator or staff area.

**What is real today.** Mail between Tomex accounts is genuinely delivered. Mail to and from other providers is written and tested against local servers, but it stays off until a domain, DNS and a sending relay are set up. Until then outside mail is held and plainly marked "Not sent". No `@tomex.com` address works on the public internet yet.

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

Open http://localhost:4000 and create an account, or sign in to a sample one. `npm run seed` prints their password, or choose it with `DEMO_PASSWORD`. `abraham` has a full mailbox and `david` a nearly empty one.

To start over, delete `.data`. For live reload, run `npm run dev` and `npm run dev:web` side by side. During development, mail that would leave Tomex is written to `.data/dev-mail.txt`, including its links.

## Run it with real mailboxes

Signing up can make a real mailbox at an outside provider, Migadu. This runs on your computer and only that computer can open it. It needs the provider's API key and account address in `.env`:

```bash
npm run personal
```

It prints an invitation link for your account. See [the Migadu guide](docs/14-migadu.md) and [how it works](docs/12-sign-in-and-sign-up.md).

## Look after it

Abuse, delivery trouble and emergencies are handled from the server's shell, never from the website. The tools can't read anyone's mail.

```bash
npm run ops
```

lists what they can do. See [Running the service](docs/6-deployment.md#12-running-the-service). With the embedded database, stop the app first: it allows one program at a time.

## Test it

| Command | Covers |
| --- | --- |
| `npm run typecheck` | Server and web types |
| `npm test` | Accounts, mail, abuse limits and SMTP over local sockets. See below for PostgreSQL |
| `npm run e2e` | Browser journeys, several accounts in one browser, and every screen at five sizes, light and dark. Needs Playwright and a build |
| `node e2e/personal.mjs` | Accounts with real mailboxes in a browser, against a mail server on this machine. Runs with `npm run e2e`. It needs Dovecot and root, and skips without them, as do its server tests |
| `node e2e/split.mjs` | The Vercel half and the mail host as separate processes, with outages, real bounces and a restore. Its header lists what it needs, and how to run it against the built mail host image |

To run the server tests on PostgreSQL, one file at a time. **This wipes the database it points at.**

```bash
TEST_DATABASE_URL=postgres://localhost/tomex_test node --test --test-concurrency=1 "server/test/**/*.test.ts"
```

## Settings

All in [`.env.example`](.env.example), with the mail host's in [`mailhost/mail.env.example`](mailhost/mail.env.example). Production requires `APP_SECRET`, `INTERNAL_SECRET`, `DATABASE_URL` and `MAIL_DOMAIN`, and `npm run migrate` before starting.

## Documentation

- [Product and information architecture](docs/1-product.md)
- [Brand and design system](docs/2-design-system.md)
- [Backend, database and security](docs/3-backend.md)
- [Email infrastructure: what works, what needs setup, how to go live](docs/4-email-infrastructure.md)
- [Deployment, operation, backup and recovery](docs/6-deployment.md)
- [Quality report and known limits](docs/5-quality.md)
- [Production-readiness audit](docs/7-production-readiness.md)
- [Migadu: how it works, DNS records and test guide](docs/14-migadu.md)
- [Sign-in, sign-up and mailboxes: the current state](docs/12-sign-in-and-sign-up.md)
- [The Purelymail trial, set aside](docs/13-purelymail-trial.md)
- [Mail through an outside provider: what was built and tested](docs/11-personal-build.md)
- [Purelymail connection plan, set aside](docs/10-purelymail-plan.md)
- [Personal deployment plan: how the provider was chosen](docs/9-personal-plan.md)
- [Public infrastructure plan: set aside for now](docs/8-infrastructure-plan.md)
