# Email infrastructure

## Where things stand

**Implemented and tested** means automated tests exercise it. "Outside setup" means the code is tested against local servers with simulated DNS, but it has never exchanged mail with a real provider.

| Part | State | What is missing |
| --- | --- | --- |
| Mail between Tomex accounts | Implemented and tested | |
| Queue, retries, bounce notices | Implemented and tested | |
| Bounces and complaints that come back later | Implemented and tested, bounces with a real Postfix server | A relay that keeps Tomex's return address, and feedback loops with large providers |
| Sign-up checks, sending limits, abuse reports | Implemented and tested | |
| Spam rules, with an optional outside filter | Implemented and tested against a stand-in | A running Rspamd. The built-in rules know nothing about reputation |
| Originals of received mail, message and mailbox download | Implemented and tested | |
| Limits on incoming mail | Implemented and tested | |
| Health checks and alerts | Implemented and tested | An uptime monitor and a place to post alerts, both outside Tomex |
| Known senders, by proven domain | Implemented and tested with messages signed by the tests | A real message from each one |
| Sending to other providers | Outside setup | A relay account |
| DKIM signing | Outside setup | A key and a DNS record |
| Receiving, with SPF, DKIM and DMARC checks | Outside setup | A server with port 25 open, and MX records |
| TLS for incoming mail | Outside setup | A certificate |
| Virus scanning | Implemented and tested | A mail host to run ClamAV on. Tested with the real engine and a test signature, not the full definitions |
| Mail kept safe through outages | Implemented and tested | |
| MTA-STS and TLS reports | Not built | A policy file at `mta-sts.<domain>` |
| IMAP and app passwords | Not built | See below |
| Recovery by text message | Not built | An SMS provider |
| Payments | Not built | A payment provider |

`npm run ops -- status` shows the live version. `npm run ops -- dns` lists the exact DNS records to publish and what DNS currently says.

## Going live

### 1. Confirm the domain

`tomex.com` has not been bought. Choose a domain you own, control its DNS, and set `MAIL_DOMAIN`. **If the domain already handles mail, changing its MX records will cut that mail off**, so a subdomain or spare domain is safer.

### 2. Choose hosting

Receiving needs a server with a fixed IP and port 25 open. Many cloud providers block it, and serverless platforms can't do it. Ask for a reverse DNS record matching `MAIL_HOST`.

### 3. Create the signing key

```bash
openssl genrsa -out dkim.pem 2048
```

Set `DKIM_PRIVATE_KEY_FILE`, restart, and copy the DNS value from `npm run ops -- dns`. Keep the key out of the repository.

### 4. Publish DNS

| Record | Name | Value |
| --- | --- | --- |
| A | `mx1.<domain>` | The server's IP |
| MX | `<domain>` | `10 mx1.<domain>` |
| TXT | `<domain>` | `v=spf1 mx include:<your-relay> -all` |
| TXT | `tomex1._domainkey.<domain>` | From `npm run ops -- dns` |
| TXT | `_dmarc.<domain>` | `v=DMARC1; p=none; rua=mailto:dmarc@<domain>` |

Publish MX last, once receiving is ready.

### 5. Turn on sending

Use an established relay that permits **ordinary mail between people, sent by members of the public**. Many allow only transactional mail or a single business, so ask first. It must also **keep the return address** Tomex sets (`bounces+…@<domain>`), or later bounces won't come back. **Turn off click and open tracking:** it rewrites links, which would hand confirmation and reset links to the relay's own servers and logs. The relay must accept encrypted connections, or Tomex won't use it. Set `OUTBOUND_SMTP_URL` (for example `smtps://user:password@host:465`). A new IP has no reputation, so sending directly would mostly land in spam.

### 6. Turn on receiving

The Compose file in `mailhost/` opens port 25 and runs `smtp` by itself. Add the two TLS files to `mail.env`. Renewed files are picked up within a minute, without a restart. Without Docker, set `PROCESSES=smtp`, `INBOUND_SMTP_PORT=25` and `HOST=0.0.0.0`.

A message is accepted only once it is saved. What happens during an outage is in [Deployment](6-deployment.md#3-what-happens-when-something-is-down).

`postmaster@`, `abuse@`, `hostmaster@` and `dmarc@` go to the account chosen with `npm run ops -- operations-mailbox`. It is an ordinary account with no powers. Until one is chosen, they are refused. Every public mail service must read `abuse@`.

Register `complaints@<domain>` with the feedback loops of large providers. Tomex reads those reports itself.

### 7. Prove it

Don't call an address operational until all of these have happened:

- [ ] Mail arrives from two other large providers, and replies return
- [ ] The received headers there show SPF, DKIM and DMARC passing
- [ ] A message to a non-existent outside address produces a bounce notice, both when refused at once and when returned later
- [ ] The server refuses to relay mail between two outside addresses
- [ ] ClamAV catches the harmless EICAR test file
- [ ] Sign-in and billing emails from the services people care about, such as Claude, arrive within a minute and are shown as confirmed by their domain

### 8. Open slowly

A new domain has no reputation, and strangers' mail decides it. Open to a small group first: close registration, let them in, and watch. Read DMARC reports for a few weeks, then move from `p=none` to `quarantine` and `reject`. Check `npm run ops -- suspects` daily, along with the relay's own bounce and complaint rates.

## Building IMAP

Put Dovecot, or a Node IMAP server, in front of the same tables. The originals and the per-folder message numbers it needs are in place (`originals`, `messages.uid`). It still needs a list of removed numbers, sent and draft messages as raw text, and separate app passwords so two-step sign-in isn't bypassed. Treat it as its own project.
