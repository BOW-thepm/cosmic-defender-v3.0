# Email infrastructure

## Where things stand

**Implemented and tested** means automated tests exercise it. "Outside setup" means the code is tested against local servers with simulated DNS, but it has never exchanged mail with a real provider.

| Part | State | What is missing |
| --- | --- | --- |
| Mail between Tomex mailboxes | Implemented and tested | |
| Queue, retries, bounce notices | Implemented and tested | |
| Rate limits, daily caps, abuse reports | Implemented and tested | |
| Spam scoring | Implemented, basic | Rspamd if the spam volume grows |
| Trusted senders, by proven domain | Implemented and tested with messages signed by the tests | A real message from each trusted sender |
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

The control panel shows the live version under **Domain and systems**, including the exact DNS records to publish and a check of what DNS currently says.

## Going live

### 1. Confirm the domain

`tomex.com` has not been bought. Choose a domain the company owns, control its DNS, and set `MAIL_DOMAIN`. **If the domain already handles mail, changing its MX records will cut that mail off**, so a subdomain or spare domain is safer.

### 2. Choose hosting

Receiving needs a server with a fixed IP and port 25 open. Many cloud providers block it, and serverless platforms can't do it. Ask for a reverse DNS record matching `MAIL_HOST`.

### 3. Create the signing key

```bash
openssl genrsa -out dkim.pem 2048
```

Set `DKIM_PRIVATE_KEY_FILE`, restart, and copy the DNS value from the control panel. Keep the key out of the repository.

### 4. Publish DNS

| Record | Name | Value |
| --- | --- | --- |
| A | `mx1.<domain>` | The server's IP |
| MX | `<domain>` | `10 mx1.<domain>` |
| TXT | `<domain>` | `v=spf1 mx include:<your-relay> -all` |
| TXT | `tomex1._domainkey.<domain>` | From the control panel |
| TXT | `_dmarc.<domain>` | `v=DMARC1; p=none; rua=mailto:dmarc@<domain>` |

Publish MX last, once receiving is ready.

### 5. Turn on sending

Use an established relay that permits **personal mail between people**; some only allow transactional mail. **Turn off click and open tracking:** it rewrites links, which would hand setup and reset links to the relay's own servers and logs. Set `OUTBOUND_SMTP_URL` (for example `smtps://user:password@host:465`). A new IP has no reputation, so sending directly would mostly land in spam.

### 6. Turn on receiving

The Compose file in `mailhost/` opens port 25 and runs `smtp` by itself. Add the two TLS files to `mail.env`. Without Docker, set `PROCESSES=smtp`, `INBOUND_SMTP_PORT=25` and `HOST=0.0.0.0`.

A message is accepted only once it is saved. What happens during an outage is in [Deployment](6-deployment.md#3-what-happens-when-something-is-down).

`postmaster@`, `abuse@`, `hostmaster@` and `dmarc@` go to the longest-standing owner. Without an owner, they are refused.

### 7. Prove it

Don't call an address operational until all of these have happened:

- [ ] Mail arrives from two other large providers, and replies return
- [ ] The received headers there show SPF, DKIM and DMARC passing
- [ ] A message to a non-existent outside address produces a bounce notice
- [ ] The server refuses to relay mail between two outside addresses
- [ ] ClamAV catches the harmless EICAR test file
- [ ] A Claude sign-in email arrives in the inbox within a minute, and the reader says it was confirmed as sent by its domain

### 8. Open slowly

Start with two or three mailboxes and low caps. Read DMARC reports for a few weeks, then move from `p=none` to `quarantine` and `reject`. Watch bounce and complaint rates at the relay. Bounces reported later, by returned email or relay webhook, are not matched to the original message yet.

## Building IMAP

Put Dovecot, or a Node IMAP server, in front of the same tables. It needs per-folder message numbers that never change, stored original messages (today only the parsed parts are kept), and separate app passwords so two-step sign-in isn't bypassed. Treat it as its own project.
