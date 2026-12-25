# Production infrastructure plan

> **Set aside for now.** The first deployment is for one person. Use the [personal deployment plan](9-personal-plan.md). This plan applies only if Tomex is later opened to the public.

Phase B, for review. **Nothing here has been bought, configured, deployed or approved by any provider.** The application and its design stay as they are.

## 1. The short version

| Question | Answer |
| --- | --- |
| Can the design run a public service at `@tomexmail.com`? | Yes, with one unsolved dependency: **who carries outgoing mail** |
| What decides everything? | **No sending provider has been found whose terms clearly allow a free public mailbox service.** MailChannels, the earlier favourite, forbids it without written permission |
| What do I recommend? | Vercel Pro, Neon PostgreSQL in Frankfurt, one Hetzner mail server, Cloudflare R2 for files, Backblaze B2 for backups, Better Stack for alerts. Frankfurt is a working assumption until you choose a region |
| What will it cost? | Before the sending relay: about **$95** a month for a beta, **$150** for 100 people, **$330** for 500 and **$630** for 1,000. The relay adds roughly $1 to $525, depending on who agrees |
| What comes first? | Written answers from relay providers. That costs nothing and can start now |

**How far to trust the figures.** Provider websites can't be opened from this environment, so everything was read through search results on 25 December 2026. Marks used below:

- **[O]** came from the provider's own pages, through search results.
- **[T]** came from another website.
- **[?]** was not confirmed. Ask, or check the provider's page, before relying on it.

Euro prices are converted at an assumed $1.15 and exclude tax.

## 2. Architecture

```mermaid
flowchart LR
  P[People's browsers] -->|HTTPS| V[Vercel: website and API]
  P -->|upload with a signed link| F[(R2: files bucket)]
  O[Other mail providers] -->|port 25, TLS| S
  subgraph H[Mail server: Docker]
    S[smtp: accepts mail]
    W[worker: files, sends, cleans up, alerts]
    C[ClamAV]
    R[Rspamd + Redis]
    S -.asks.-> R
    W -.asks.-> R
    W -.asks.-> C
  end
  V -->|tomex_web login| D[(PostgreSQL: mailboxes and queues)]
  S --> D
  W -->|tomex_mail login| D
  V --> F
  W --> F
  S --> M[(R2: private mail bucket)]
  W --> M
  W -->|port 587, TLS| X[Sending relay: UNDECIDED]
  X --> O
  X -->|bounces| S
  B[Backup machine, different company] -->|reads| D
  B -->|reads| F
  B --> K[(B2: encrypted, locked copies)]
  U[Outside monitor] -->|checks| V
  U -->|port 25| S
  W -->|alerts| U
```

- **Vercel can't receive mail or run background work.** The mail server does both. Either half can stop without losing mail.
- **The mail server holds nothing unique.** Accepted mail is in the private bucket and database before the sender is told "accepted", so the server can be rebuilt from its settings and keys.
- **Only port 25 is open** to the internet on the mail server. Management access should be limited to known addresses or a private network.
- **The two halves have different database logins and storage keys**, as built today.

## 3. Provider comparison

"Port 25" and "reverse DNS" matter only for machines that speak to other mail servers. For the rest they don't apply.

### 3.1 Website: Vercel

| | |
| --- | --- |
| **Price** | Pro is $20 a month and includes $20 of usage [O]. Frankfurt: $0.184 per processor hour, $0.0152 per GB-hour of memory, $0.60 per million requests to the API [O] |
| **Estimate** | $20 for 100 people, about $30 for 500, about $60 for 1,000. An open mailbox checks for new mail every 15 seconds, and that is most of the cost |
| **Limits** | 4.5 MB per request or unstreamed response. Tomex already uploads straight to storage and streams downloads. No permanent processes |
| **Acceptable use** | The free plan is for non-commercial use, so use Pro. Specific rules about webmail services: [?] |
| **Locations** | Functions can run in Frankfurt or London, among others [O]. Choose the database's region |
| **Port 25 / reverse DNS** | Outgoing 25 is blocked [O] and incoming mail isn't possible. Reverse DNS doesn't apply |
| **Scaling** | Automatic. The database's connection limit is reached first, so use its pooled address |
| **Integration** | Already built and tested against Vercel's output format. Needs settings and the domain |

**Recommendation: use it.** Set a spending limit on day one. An alternative is to run the website on the mail server too, which saves $20 but makes one machine responsible for everything.

### 3.2 Mail server

It needs a fixed IPv4 address, editable reverse DNS, **incoming** port 25 and at least 8 GB of memory. **Outgoing** port 25 matters only if we ever send without a relay. Most published "port 25 is blocked" rules are about outgoing mail. A provider's silence about incoming mail is not a promise, so test it on the first day.

| | Hetzner Cloud | OVHcloud VPS | Akamai (Linode) | Vultr | DigitalOcean | AWS Lightsail / EC2 |
| --- | --- | --- | --- | --- | --- | --- |
| **Price a month** | CX43, 16 GB: from €16.49. CX33, 8 GB: €8.99 on one page, €6.49 on another. CPX32, 8 GB: €30.49 [O] | VPS-2, 8 GB: €9.99. VPS-3, 12 GB: €19.99 [O]. US pages differ | 8 GB: $48 [T] | 8 GB: $40 [T] | [?] | [?] |
| **Server backups** | +20% [O] | Weekly included [O] | Extra, sources disagree | Extra, sources disagree | [?] | [?] |
| **Incoming 25** | [?] test it | [?] test it | [?] | [?] | [?] | Allowed once opened in the firewall [O] |
| **Outgoing 25** | Blocked, with 465. Can be requested after a month and one paid invoice, case by case [O] | FAQ: open, except in Local Zones, and cut off automatically if spam is seen. An older page says blocked [O] | Blocked by default. Ticket needed [O] | Blocked. Case by case [O] | Blocked, **with 465 and 587** [O] | Limited. Request form, may be refused [O] |
| **Reaching a relay on 587** | Not in the documented block [O] | Recommended by OVH [O] | Also blocked by default, per older posts [O] | [?] | Blocked. Needs 2525 | [?] |
| **Reverse DNS** | Yes, in the console [O] | Yes [O] | Yes [O] | [?] | [?] | Yes, by request [O] |
| **Locations** | Falkenstein, Nuremberg, Helsinki, Singapore [O]. US sites [?] | Europe and US [O]. City list [?] | Worldwide [?] | Worldwide [?] | New York, Amsterdam, Frankfurt, London and others [O] | Worldwide, with Frankfurt and London [O] |
| **Rules on mail services** | "Valid use case" needed to open outgoing 25 [O]. Otherwise [?] | Automatic anti-spam blocking [O] | Ticket must confirm lawful mail [O] | Must describe anti-spam setup [O] | Steers mail to relays [O] | Steers mail to Amazon SES [O] |
| **Limits** | No provider-managed failover. Prices rose in 2026 | Same. A spam block affects the whole address | Cost | Cost | Poor fit for mail | Approval uncertain |

**Scaling:** larger machine first, then a second `smtp` machine as `mx2`. The queues live in the database and are claimed safely by several workers, but two mail hosts running together has not been load-tested.

**Integration:** the same for all. Docker, `mail.env`, a certificate for `mx1`, reverse DNS and firewall rules.

**Recommendation: Hetzner CX43** (16 GB, about $23 with backups), because it leaves room for ClamAV and Rspamd at a low price. If we end up sending without a relay, choose **OVHcloud** instead, because its published rules on outgoing port 25 are friendlier.

### 3.3 Sending mail to other providers

This is the most important table in the plan. Tomex needs a relay that:

1. allows ordinary letters written by members of the public, including people on free accounts;
2. keeps our return address, `bounces+…@tomexmail.com`, because bounce tracking depends on it;
3. doesn't rewrite links or add tracking;
4. can identify or stop one abusive user without stopping everyone.

| Provider | Price | Terms and a public mailbox service | Return address | Where | Verdict |
| --- | --- | --- | --- | --- | --- |
| **MailChannels** Outbound Filtering | $99.99 for 40,000 messages, $524.99 for 1,000,000. Rejected mail is charged [O] | **Forbidden without written permission.** The terms bar sending "for users of a commercial email service you operate" [O] | [?] | [?] | **Ask for permission.** Best technical fit: built for hosts, tracks each sender |
| **N-able Mail Assure** (SpamExperts) | Quote only. Resellers charge about $3 a domain for outgoing [T] | [?] Sold to hosts and internet providers [T] | [?] | [?] | **Ask** |
| **SpamWall SafeRoute** | $29 (250 users), $49 (500), $129 (5,000) [O], but some pages are years old and disagree | [?] Aimed at internet providers and hosts [O]. No terms found | [?] | [?] | **Ask**, and check how sound the company is |
| **Amazon SES** | $0.10 per 1,000 plus $0.12 per GB of attachments, or newer plans from $0.16 per 1,000 plus a fixed fee [O] | [?] No rule for or against was found. Access is reviewed. The **whole account** is reviewed at 5% bounces or 0.1% complaints, and may be paused at 10% or 0.5% [O] | Uses its own, or a separate subdomain we give it [O]. **Bounce tracking would need new code** | Frankfurt, London and others [O] | **Ask.** Cheapest, but one bad user could stop everyone unless its separate "tenants" are used |
| **Mailprotector** | [?] Sold through IT partners | Meant for "person-to-person" mail, up to 200 an hour per mailbox. Over 2% bounces counts as abuse [O]. Public sign-up [?] | [?] | [?] | **Ask.** Right kind of mail, wrong kind of customer |
| **MXGate** | $49 for 250,000, $99 for 1,000,000 [T] | [?] Aimed at hosts. No terms found | [?] | Turkey [O] | Ask only if data may pass through Turkey |
| **Polaris Mail** | Filtered: $0.01 each, then $0.008 [O]. About $600 at 75,000 a month | [?] | [?] | [?] | Too costly beyond a beta |
| **DuoCircle** | $4 for 2,500 to $550 for 1,000,000 [T] | Recipients must have opted in [O]. Personal letters don't fit that | [?] | EU-only and US-only routes [O] | Unlikely |
| **SMTP2GO** | $10 to $15 for 10,000 [O] | Recipients must have a relationship or have opted in. Forwarding others' mail is banned [O] | [?] | US and others | Unlikely |
| **Mailgun, SendGrid** | From about $20 [T] | Consent rules. Mailgun is for "commercial and professional purposes only" [O] | [?] | [?] | Unlikely |
| **Postmark** | [?] | Use is limited to communicating about your own organisation [O] | [?] | [?] | **No** |
| **Our own server** (a mail program such as Postfix beside Tomex) | Included. Extra addresses cost a few dollars | No relay terms, but the server company must allow outgoing 25 | Ours | Ours | **Fallback.** A new address has no reputation, and we would do all the warming, abuse work and blocklist removal |

**For all of them:** port 25 is their concern, not ours. Reverse DNS is theirs too, except on our own server. Scaling is by plan. Integration is `OUTBOUND_SMTP_URL`, one SPF entry and possibly a DNS check, plus code changes for SES.

**Recommendation**

1. Send the questions in section 11 to MailChannels, N-able, SpamWall and Amazon now.
2. Accept only a written yes from someone who has read a full description of the service.
3. Describe the service truthfully: public, self-registered and possibly free. An approval based on anything less can be withdrawn overnight, and everyone's outgoing mail would stop.
4. If nobody agrees, run the beta on our own server with 20 to 50 trusted people. Tomex needs no new code for this, but Postfix, its queue and its monitoring would need setting up and testing.
5. Later, keep a second approved route ready. Switching is one setting plus DNS.

### 3.4 PostgreSQL

| | Neon | DigitalOcean | Supabase | Amazon RDS |
| --- | --- | --- | --- | --- |
| **Price** | Launch $0.106 or Scale $0.222 per compute unit per hour. $0.35 per GB, history $0.20 per GB [O] | 2 GB: $30.45. 4 GB: $60.90 [O] | Pro $25, Medium compute about $60, less $10 credit [O] | 4 GB: about $54 in Frankfurt [T]. Storage extra |
| **Recovery to any minute** | Up to 7 days (Launch) or 30 (Scale). **The default is 1 day: raise it** [O] | 7 days, included [O] | $100 a month for 7 days [O] | Included, up to 35 days [?] |
| **Estimate: 100 / 500 / 1,000** | $43 / $183 / $364 | $61 / $61 / about $122 | $175 and up | $75 and up |
| **Limits** | Tomex's worker keeps it awake, so sleeping saves nothing. Uptime promise on Scale only [O] | Notices say standby copies and plans above 4 GB are being withdrawn from the standard edition [O]. **Check first** | Recovery is a costly extra | Most to set up. Pooling is a separate service |
| **Pooling** | Built in, transaction mode [O]. Works with section 4 | Built in [?] | Built in [?] | RDS Proxy, extra [?] |
| **Locations** | Frankfurt, London, Virginia and others. Can't be changed later [O] | Frankfurt, London, Amsterdam, New York and others [O] | [?] | Worldwide |
| **Scaling** | Resizes automatically between limits we set | Larger plans, subject to the notice | Larger plans | Largest range |
| **Acceptable use** | No bar found on storing customer mail [?] | Same [?] | Same [?] | Same [?] |

Port 25 and reverse DNS don't apply. **Integration:** a pooled address for Vercel, a direct one for the mail server and migrations, the roles in `roles.sql`, and a certificate check.

**Recommendation: Neon.** Launch plan for the beta, Scale before opening to the public. DigitalOcean is the cheaper second choice if its notice turns out not to affect us.

### 3.5 Private file storage

| | Cloudflare R2 | Backblaze B2 | Hetzner Object Storage | Amazon S3 |
| --- | --- | --- | --- | --- |
| **Price** | $15 per TB. Downloads free. $4.50 per million writes, $0.36 per million reads. First 10 GB free [O] | $6.95 per TB (US West rate). Downloads free up to three times what is stored [O] | €4.99 or €6.49 including 1 TB, pages disagree [O] | About $24.50 per TB in Frankfurt [O, from 2016] plus downloads [?] |
| **Undo a deletion** | **No versioning.** Has locks instead [O] | Versions and locks [O] | Versioning [O] | Both |
| **Keys limited to one bucket** | Yes [O] | Yes. Delete is a separate permission [O] | [?] | Yes |
| **Locations** | EU-only guarantee available [O] | EU region [O]. City [?] | Falkenstein, Nuremberg, Helsinki [O] | Worldwide |
| **Limits** | An EU bucket has its own address and can't be changed later [O] | Some pages give older prices | 50 million files and 100 TB a bucket [O]. Small files are charged as 64 KB [O] | Download costs are hard to predict |
| **Scaling** | No practical limit for us | Same | Within the limits above | Same |
| **Acceptable use** | No bar found [?] | [?] | [?] | [?] |

Port 25 and reverse DNS don't apply. **Integration:** two private buckets, separate keys for each half, upload rule for the app's address, and deletion of `up/` after 7 days. Uploads with signed links must be tested on the real provider: Tomex has only been tested against a local S3 server.

**Recommendation: R2 for live files, B2 for backups.** Different companies, so one closed account or stolen key can't destroy both. Because R2 has no versioning, the backup copy must be more frequent (section 7). Choose Hetzner or S3 if you would rather have versioning on the live bucket.

### 3.6 Background work and queues

**No extra service is needed.** The queues are PostgreSQL tables, claimed by the worker on the mail server, with retries and alerts.

| Option | Price | Assessment |
| --- | --- | --- |
| **PostgreSQL queues (built)** | $0 extra | One backup covers mail and queues together. Enough for 1,000 people: about 1 million messages a month is one every 2 to 3 seconds |
| Redis or a hosted queue | $10 and up [?] | Another thing to secure and back up. A restore could bring back mail without its queue |
| Vercel scheduled jobs | Included, with limits | Can't scan with ClamAV or hold long connections |

Port 25, reverse DNS and provider terms are those of the mail server. **Scaling:** add workers. Revisit above roughly 50 messages a second.

### 3.7 Spam and virus checks

| | Price | Limits and terms | Needs |
| --- | --- | --- | --- |
| **ClamAV** (built in) | Free | The project recommends 3 to 4 GB of memory [O]. Our limit is 3 GB, so raise it to 4 GB on the larger server. Catches known viruses only | Already packaged |
| **Rspamd** | Software free | **Its free online lists are only for non-commercial use, under 5,000 queries a day** [O]. An older page said 100,000. Turn those lists off or buy them. Paid price [?] | Rspamd and Redis containers, about 1 GB. The adapter exists but has only met a stand-in |
| **Spamhaus** lists | Paid from about $250 a year [T, old] | Free only for small non-commercial use [O]. Must not be queried through public DNS | Account key in Rspamd |

All run on the mail server, so location, ports and scaling follow it. Rspamd must see the real sender's address, and must not be reachable from the internet.

**Recommendation:** Rspamd in the beta with commercial-only lists switched off, then paid Spamhaus before public sign-up. If Rspamd fails, mail is still delivered using Tomex's own rules, and an alert is raised.

### 3.8 Monitoring and alerts

| | Price | Limits | Fit |
| --- | --- | --- | --- |
| **Better Stack** | Free: 10 checks, 10 heartbeats, every 3 minutes. $29 a month per person on call, with phone calls [O] | Phone calls need the paid plan | **Recommended** |
| **UptimeRobot** | Free: 50 checks every 5 minutes, business use allowed [O] | Slower, text messages extra | Good second opinion |
| **Healthchecks.io** | Free: 20 checks. $20 for 100 [T] | Heartbeats only | Good for "did the backup run?" |

Location, port 25 and reverse DNS don't apply. None of them should receive mail content, and Tomex's alerts contain none.

| Watch | How | Wake someone? |
| --- | --- | --- |
| Website and database | `/api/health` | Yes |
| Mail server, worker and queues | `/api/health/mail` | Yes |
| Port 25 from outside, with encryption | Outside check | Yes |
| Certificate for `mx1` expires within 14 days | Outside check | Next day |
| Outgoing mail refused or slowing, bounces rising | Tomex alerts through `ALERT_WEBHOOK_URL` | Yes |
| Backup finished today | Heartbeat from the backup machine | Next day |
| Disk, memory, spending | Provider alerts | Next day |
| Blocklists, Google Postmaster Tools, Microsoft's equivalent, DMARC reports | Weekly look | No |

**Integration:** the webhook sends `text` and `alerts` as JSON. Slack accepts that directly. Better Stack's format must be checked and may need a small adapter. Alerts must never depend on Tomex mail alone.

## 4. Database-level mailbox isolation

**Today:** every query filters by the signed-in person, tests check this, and database keys stop a message being linked to someone else's label or file. But the website's database login *could* read every mailbox. One forgotten filter would be a leak.

**Proposed:** PostgreSQL row-level security, so the database itself refuses.

```sql
-- Design only. Not applied.
-- Who is asking is worked out from the session, never from an id the website supplies.
create function current_mailbox() returns uuid
language sql stable security definer set search_path = public, pg_temp as $$
  select s.user_id from sessions s join users u on u.id = s.user_id
  where s.token_hash = nullif(current_setting('tomex.session', true), '')
    and s.expires_at > now() and u.status = 'active'
$$;

alter table messages enable row level security;
create policy own_mail on messages for all to tomex_web
  using (user_id = (select current_mailbox()))
  with check (user_id = (select current_mailbox()));
create policy mail_host on messages for all to tomex_mail using (true) with check (true);
```

Each signed-in request runs in a transaction that begins with `select set_config('tomex.session', $1, true)`. The setting ends with the transaction, so it is safe with Neon's pooling [O]. **No setting means no rows**, not all rows.

| Data | Rule for the website's login |
| --- | --- |
| `messages`, `attachments`, `labels`, `message_labels`, `rules`, `sender_verdicts`, `category_choices`, `deliveries`, `outgoing_copies`, `security_events`, `sessions`, `backup_codes`, `recovery_requests` | Own rows only |
| `users` | Own row only. Can't change its own limits, status or storage count |
| `originals` | Only through a message the person owns |
| `tokens` | No direct access |
| `abuse_reports`, `audit_log` | Add only, as now |
| `rate_limits`, `blob_garbage` | Unchanged. Counters and file names, no mail |
| `inbound_log`, `inbound_queue`, `quarantine` | No access, as now |

**Signing in happens before we know who is asking.** Sign-up, sign-in, recovery and session lookup would use a separate login, `tomex_auth`, that can touch account tables but **no mail**. The mail login then can't create a session for anyone.

**What this does and doesn't do**

- It stops coding mistakes and most database injection from crossing mailboxes.
- It does not stop someone who controls the whole website, because they would see live sessions as people use them.
- The mail server must file mail into any mailbox, so its login stays broad. It still can't read passwords.
- **Files are not covered.** The website's storage key opens the whole files bucket. File names are random and are given out only after a database check, which this design strengthens.

**Tried in miniature:** on a throwaway database, the SQL above returned nothing without a session or with an expired one, showed only the person's own mail, and refused writing into another mailbox. It has not been tried with Tomex's real tables or code.

**Work needed:** a migration, the second login, passing the session through each mailbox route, and tests that try to cross mailboxes using the limited logins with the code's own filters removed. Two things to measure: search speed, because PostgreSQL may avoid the search index under these rules, and the extra round trip per request. Make sure no website login has the "bypass" privilege, which some hosts give to logins made in their dashboard.

**Do this before anyone outside is invited.**

## 5. DNS plan for tomexmail.com

The domain was registered on 25 December 2026 and its DNS is at Cloudflare, with no records yet. See [what the registry shows](9-personal-plan.md#2-the-domain). "Pending" means the value doesn't exist until that service is set up.

| Step | Type | Name | Value | Source |
| --- | --- | --- | --- | --- |
| **1. Protect** | TXT | `tomexmail.com` | `v=spf1 -all` | Us. Says nobody sends yet |
| | TXT | `_dmarc` | `v=DMARC1; p=reject` | Us |
| | MX | `tomexmail.com` | `0 .` | Us. Says no mail is accepted yet |
| | CAA | `tomexmail.com` | **Pending** | The certificate companies Vercel and we use |
| **2. Website** | A, CNAME or as told | `tomexmail.com` or `mail` | **Pending** | Vercel |
| **3. Mail server** | A | `mx1` | **Pending:** its fixed address | Server company |
| | Reverse DNS | that address | `mx1.tomexmail.com` | Set at the server company |
| | TXT | `mx1` | `v=spf1 a -all` | Us |
| **4. Sending** | TXT | `tomex1._domainkey` | **Pending:** public key | `npm run ops -- dns` |
| | TXT | `tomexmail.com` | `v=spf1` + **pending relay part** + `-all`, replacing step 1 | Relay. Only one SPF record may exist |
| | TXT or CNAME | **Pending** | **Pending** | Relay's own domain check, if any |
| | MX and TXT | **Pending** subdomain | **Pending** | Only with Amazon SES |
| | TXT | `_dmarc` | `v=DMARC1; p=none; rua=mailto:dmarc@tomexmail.com`, replacing step 1 | Us. Then `quarantine`, then `reject` |
| **5. Receiving** | MX | `tomexmail.com` | `10 mx1.tomexmail.com`, replacing `0 .` | Us. **Last of all** |
| **6. Later** | MX | `tomexmail.com` | `20 mx2.tomexmail.com` | Second server |
| | TXT, CNAME | `_mta-sts`, `mta-sts`, `_smtp._tls` | **Pending** | Needs a small policy page, not built |

- `dmarc@` can't receive reports until step 5. Until then use an address elsewhere. A different domain must publish a record agreeing to receive them.
- **Test on a subdomain first**, such as `@test.tomexmail.com`, with its own full set of records.
- Use a 5-minute lifetime while changing records, then an hour or more.
- Add an IPv6 address for `mx1` only if it has reverse DNS too.
- Turn on DNSSEC and a transfer lock, and protect the registrar account with two-step sign-in. **Whoever controls this domain can read everyone's mail.**
- Don't publish SPF with `mx` unless our own server sends. The current DNS check expects `mx` and should be corrected in Phase C.

## 6. Settings and secrets

**S** is secret. "New" doesn't exist in the code yet. Never commit any of these. Use different values for staging.

| Setting | | Website (Vercel) | Mail server | Who creates it |
| --- | --- | --- | --- | --- |
| `APP_SECRET` | S | Yes | **Never** | You, 32 random bytes. Losing it breaks two-step sign-in |
| `INTERNAL_SECRET` | S | Yes | Same value | You, 32 random bytes |
| `DATABASE_URL` | S | `tomex_web`, pooled | `tomex_mail`, direct | Database |
| `AUTH_DATABASE_URL` (new) | S | `tomex_auth`, pooled | No | Database, for section 4 |
| `DATABASE_CA` or `DATABASE_CA_FILE` | | If needed | If needed | Database |
| `APP_ORIGIN`, `MAIL_DOMAIN`, `MAIL_HOST` | | Yes | Same | You |
| `S3_ENDPOINT`, `S3_REGION`, `S3_BUCKET` | | Yes, also when building | Yes | Storage |
| `S3_MAIL_BUCKET` | | **Never** | Yes | Storage |
| `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` | S | Files bucket only | Separate key, both buckets | Storage |
| `OUTBOUND_SMTP_URL` | S | **Never** | Yes | Relay |
| `DKIM_SELECTOR`, `DKIM_PRIVATE_KEY_FILE` | S | **Never** | Yes | You, on the mail server |
| `INBOUND_TLS_CERT_FILE`, `INBOUND_TLS_KEY_FILE` | S | No | Yes | Certificate company, renewed automatically |
| `SPAM_FILTER_URL`, `SPAM_FILTER_PASSWORD` | S | No | Yes | You |
| `ALERT_WEBHOOK_URL` | S | No | Yes | Monitoring |
| `TOMEX_VERSION` | | No | Yes | The release |
| `SPOOL_MB`, `WORK_MEMORY_MB`, `SIGNUP_WORK` | | Leave the defaults | Leave the defaults | |

`NODE_ENV`, `PROCESSES`, `HOST`, `PORT`, `INBOUND_SMTP_PORT`, `CLAMD_HOST`, `CLAMD_PORT`, `DATA_DIR` and `SPOOL_DIR` are set by the packaging. `OUTBOUND_TLS=off` and `DATABASE_TLS=off` must not be used across a network.

**Kept outside both halves**

| Secret | Where |
| --- | --- |
| `MIGRATE_DATABASE_URL` (table owner) and the `tomex_ops` login | Operator's password manager |
| Read-only database login for backups (new), read-only storage key, B2 key that can add but not delete | Backup machine only |
| Backup decryption key | Offline, two people. **Never on the backup machine** |
| Spamhaus key | Rspamd's settings |
| Logins for the registrar, DNS, Vercel, server, database, storage, relay and monitoring | Password manager, two-step sign-in, two people |

## 7. Backups and disaster recovery

| What | How | How often | Kept |
| --- | --- | --- | --- |
| Database | Neon's recovery to any minute | Continuous | 7 days, then 30 |
| Database | Encrypted dump to B2 | Daily, then every 6 hours | 30 days |
| Files and originals | Copy of new files to B2 | Hourly | Until 30 days after deletion |
| Private mail bucket | Copy to B2 | Every 15 minutes | 7 days |
| Keys and settings | Password manager | When changed | Always |

A small server at a **different company** does the copying (OVHcloud VPS-1, about €6.49 [O]). Its B2 key can add but not delete, and copies are locked for 30 days. **The copying script doesn't exist yet.** Erased accounts would remain in backups for up to about 30 days more, so the privacy page must say so.

| Disaster | What happens | Back within (target) | Most that could be lost |
| --- | --- | --- | --- |
| Mail server dies | Other providers keep retrying, usually for days. Rebuild it, move `mx1` | 4 hours | None expected |
| Database damaged | Restore to the minute before | 2 hours | Minutes |
| Database company gone | Restore the dump elsewhere | 8 hours | 6 to 24 hours |
| Files deleted or R2 gone | Restore from B2, or point at the copy | Hours to a day, by size | Up to 1 hour of files |
| Vercel down | Mail still arrives. Nobody can read it | Vercel's recovery, or run the website as an ordinary Node program on another server | None |
| Relay stops us | Mail waits and retries for 5 days. Switch route | 1 day if a second is approved | None within 5 days |
| Domain lost or hijacked | Nothing technical fixes this | Unknown | Everything. Hence section 5's locks |

These are targets, not results. They count only after a practice restore, before the beta and then every three months.

## 8. Monthly cost

**Assumptions, not forecasts.** 4 in 10 people active daily with a tab open for 2 hours. Per person each month: 900 messages received and 150 sent outside, averaging 150 KB. At the end of year one, 2 GB of files and 0.1 GB of database each.

| | Beta, 50 | 100 people | 500 people | 1,000 people |
| --- | --- | --- | --- | --- |
| Vercel Pro and usage | $20 | $20 | $30 | $60 |
| PostgreSQL (Neon) | $41 | $43 | $183 | $364 |
| Mail server and its backups | $23 | $23 | $23 | $46 (two) |
| Files (R2) | $1 | $4 | $17 | $33 |
| Backup machine and B2 | $9 | $10 | $15 | $22 |
| Monitoring | $0 | $29 | $29 | $58 (two people) |
| Spam lists | $0 | $21 | $30 | $50 |
| **Before the relay** | **$94** | **$150** | **$327** | **$633** |
| Relay, if approved: Amazon SES | $1 | $2 | $9 | $18 |
| Relay, if approved: SpamWall | $29 | $29 | $49 | $129 |
| Relay, if approved: MailChannels | $100 | $100 | $525 | $525 |
| **Total range** | **$95 to $194** | **$152 to $250** | **$336 to $852** | **$651 to $1,158** |

- **The database is the largest certain cost.** Its rise at 500 is the move to Neon Scale, for the uptime promise and 30 days of recovery. Compute is assumed at 0.5, 0.5, 1 and 2 units.
- **If everyone filled their 5 GB:** 1,000 people would need at least 5 TB, about $75 on R2 plus $35 on B2, and more for originals.
- **MailChannels at 500 people** needs the larger plan, because 75,000 messages exceeds the smaller one.
- **Not included:** tax, the domain, a lawyer, an independent security test, and people's time. Someone must answer abuse reports every day, and that will probably cost more than the servers.

## 9. The least needed for a controlled beta

20 to 50 invited people who know it is a trial, for about a month.

| Needed | Can wait |
| --- | --- |
| `tomexmail.com` confirmed as yours, with the final address ending chosen | Second mail server |
| Vercel Pro, one project | Neon Scale |
| Neon Launch with recovery raised to 7 days | Paid spam lists |
| One 16 GB mail server with ClamAV and Rspamd | Phone alerts |
| Two R2 buckets | MTA-STS |
| Backup machine, B2, **and one successful practice restore** | IMAP and phone apps |
| A relay's written approval, **or** our own server sending for trusted people only | |
| Mailbox isolation (section 4) | |
| Free outside monitoring and one person watching | |
| Real `postmaster@` and `abuse@` mailboxes | |
| Privacy and terms pages reviewed | |

**A way to limit sign-up is also needed.** Registration can be open or closed today, but there are no invitations. The simplest answer is to open it briefly while the invited people join. An invitation code would be a small addition, for you to decide.

**Stop the beta if** any mail is lost, any mailbox shows another's data, complaints pass 0.1%, bounces pass 5%, or our address appears on a major blocklist.

## 10. Risks

| Risk | Likelihood | Damage | Response |
| --- | --- | --- | --- |
| No relay agrees | **High** | Can't send dependably | Ask now, before spending. Own server as fallback |
| A relay suspends us because of one abuser | Medium | Everyone's sending stops | Daily limits and automatic pauses exist. Second route, separate tenants |
| Spammers register in bulk | **High** once public | Lost reputation | Sign-up work and limits exist. Open slowly, with a daily cap |
| Gmail or Outlook files new-domain mail as spam | **High** at first | People lose trust | Slow growth, correct DNS, watch reputation |
| Provider prices or rules change | Medium | Cost or a forced move | Standard PostgreSQL, S3, SMTP and Docker, so each part can be replaced |
| Prices here are out of date | Medium | Budget wrong | Confirm each on the provider's page. Keep 30% spare |
| One mail server | Medium | Delay, not loss | Rebuild practice, then `mx2` |
| Personal data law, police requests, illegal content | Certain for a public service | Legal | Lawyer and written procedures before opening |
| Domain account stolen | Low | Total | Locks, two-step sign-in, two people |

## 11. What to ask relay providers

Send as written, once you are happy with it. Nothing has been sent.

> We are building a public email service. Anyone can register and receive a free mailbox at one domain we own. People write ordinary personal messages to people elsewhere. We allow no bulk mail. We limit new accounts, scan attachments, pause accounts with high bounces and sign with DKIM. We expect about 15,000 messages a month at first and 150,000 within a year.
>
> 1. Do your terms allow this, including free accounts? Will you confirm it in writing?
> 2. Do you keep our envelope sender, `bounces+id@ourdomain`, so bounces return to us?
> 3. Do you change links, content or headers, or break a DKIM signature?
> 4. If one user abuses the service, do you stop that user or our whole account? What notice do you give?
> 5. What bounce and complaint levels do you accept?
> 6. Where is mail processed, and how long is it kept?
> 7. What does it cost at 15,000, 75,000 and 150,000 messages, including rejected ones?

Ask server companies: "May we run a public mail service that receives on port 25? Is incoming port 25 open? Can we set reverse DNS? Under what conditions is outgoing port 25 opened?"

## 12. Implementation sequence

Each step needs your approval. No step begins until the one before it is finished.

| Step | Work | Spending | Finished when |
| --- | --- | --- | --- |
| **B1** | You confirm the domain and region. Relay questions sent | None | Written answers |
| **C1** | Code: mailbox isolation, backup script, Rspamd packaging, DNS check fix, alert format | None | Cross-mailbox tests pass on limited logins. A local restore works |
| **C2** | Private staging: database, storage, mail server, Vercel. Registration closed, no real MX | Starts, about $95 a month | Uploads, queues and alerts work on the real services. Port 25 answers from outside |
| **C3** | Practice disasters | | Restore and server rebuild done, with times written down |
| **D** | Sending from `test.tomexmail.com` | Relay starts | Passes SPF, DKIM and DMARC at Gmail, Outlook and Yahoo. A real bounce returns to the right message |
| **E** | Receiving on the test subdomain, then the real domain | | Mail arrives from five providers. None is lost during a restart |
| **F** | Beta (section 9) | | A month without a stop condition |
| **G** | Independent security test, load test, legal review, paid spam lists, Neon Scale | One-off costs, quotes needed | Serious findings fixed |
| **H** | Public opening with a daily cap | Section 8 | Reputation holds at each increase |

## 13. Decisions for you

1. **Is `tomexmail.com` registered to you, and where is its DNS managed?** Nothing can start without this.
2. **Where should people's data be kept?** I assumed Frankfurt. The database and an EU storage bucket can't be moved later without a migration.
3. **May the relay questions be sent, and from which address?** You would send them.
4. **If no relay agrees, do you accept a small beta sent from our own server?** I recommend yes for the beta, but not for a public launch.
5. **Who answers abuse reports and alerts each day?**
6. **What monthly budget should this fit?** I suggest allowing $250 during the beta.

## Sources

**Website:** [Vercel pricing](https://vercel.com/pricing) · [Pro plan](https://vercel.com/docs/plans/pro-plan) · [function prices](https://vercel.com/docs/functions/usage-and-pricing) · [fair use](https://vercel.com/docs/limits/fair-use-guidelines) · [SMTP on Vercel](https://vercel.com/kb/guide/serverless-functions-and-smtp)

**Mail server:** [Hetzner cloud FAQ](https://docs.hetzner.com/cloud/servers/faq/), [billing](https://docs.hetzner.com/cloud/billing/faq/), [cost-optimized](https://www.hetzner.com/cloud/cost-optimized/) and [regular](https://www.hetzner.com/cloud/regular-performance/) prices · [OVHcloud prices](https://blog.ovhcloud.com/en/posts/pricing-evolution-of-public-cloud-bare-metal-and-vps-at-ovhcloud/), [VPS FAQ](https://docs.ovhcloud.com/en/guides/bare-metal-cloud/virtual-private-servers/vps-faq), [anti-spam](https://docs.ovhcloud.com/en/guides/bare-metal-cloud/dedicated-servers/antispam-best-practices) · [Linode ports](https://www.linode.com/community/questions/19516/cannot-send-email-using-smtp-on-linode) · [Vultr port 25](https://docs.vultr.com/support/products/compute/why-is-smtp-blocked) · [Linode and Vultr prices](https://bestusavps.com/vs/vultr-vs-linode/) · [DigitalOcean SMTP](https://docs.digitalocean.com/support/why-is-smtp-blocked/) · [Lightsail port 25](https://repost.aws/knowledge-center/lightsail-port-25-throttle)

**Sending:** [MailChannels terms](https://www.mailchannels.com/terms-of-service/), [pricing](https://www.mailchannels.com/pricing/), [rejected mail](https://docs.mailchannels.com/outbound/billing/why-we-charge-for-rejected-emails) · [SES pricing](https://aws.amazon.com/ses/pricing/), [return address](https://docs.aws.amazon.com/ses/latest/dg/mail-from.html), [bounce and complaint limits](https://docs.aws.amazon.com/ses/latest/dg/reputationdashboardmessages.html), [tenants](https://aws.amazon.com/blogs/messaging-and-targeting/implement-tenants-in-your-amazon-ses-environment-part-3-implementation-guide/) · [SMTP2GO terms](https://www.smtp2go.com/terms/) and [pricing](https://www.smtp2go.com/pricing/) · [Postmark terms](https://postmarkapp.com/terms-of-service) · [Mailgun terms](https://www.mailgun.com/legal/terms/) and [acceptable use](https://www.mailgun.com/legal/aup/) · [SendGrid prohibited uses](https://support.sendgrid.com/hc/en-us/articles/4404316003483-Email-Prohibited-Content-Types-and-Uses) · [DuoCircle acceptable use](https://www.duocircle.com/legal/aup/) · [Mailprotector limits](https://support.mailprotector.com/hc/en-us/articles/360049234071-Limitations-of-outbound-relay-through-Mailprotector) and [hourly limit](https://support.mailprotector.com/hc/en-us/articles/200156025-SMTP-Email-Relay-Limit) · [SpamWall](https://spamwall.com/smarthost_provider.html) · [MXGate](https://mxgate.com.tr/en/smarthost/) · [Polaris Mail](https://www.polarismail.com/email-relaying-services/) · [N-able comparison](https://mailroute.net/compare/mailroute-vs-spamexperts)

**Database:** [Neon plans](https://neon.com/docs/introduction/plans), [history](https://neon.com/docs/postgres/backup-restore/history-window), [pooling](https://neon.com/docs/connect/connection-pooling), [regions](https://neon.com/docs/introduction/regions) · [DigitalOcean PostgreSQL](https://docs.digitalocean.com/products/databases/postgresql/details/pricing/) and [notices](https://docs.digitalocean.com/products/databases/) · [Supabase compute](https://supabase.com/docs/guides/platform/manage-your-usage/compute) and [recovery](https://supabase.com/docs/guides/platform/manage-your-usage/point-in-time-recovery) · [RDS prices](https://www.bytebase.com/dbcost/rds/instance/db.t4g.medium/)

**Storage:** [R2 pricing](https://developers.cloudflare.com/r2/pricing/), [location](https://developers.cloudflare.com/r2/reference/data-location/), [S3 support](https://developers.cloudflare.com/r2/api/s3/api/), [keys](https://developers.cloudflare.com/r2/api/tokens/) · [B2 pricing](https://www.backblaze.com/cloud-storage/pricing) and [key permissions](https://www.backblaze.com/docs/cloud-storage-application-key-capabilities) · [Hetzner storage](https://www.hetzner.com/storage/object-storage/)

**Checks and monitoring:** [Rspamd usage policy](https://docs.rspamd.com/other/usage_policy/) · [Spamhaus fair use](https://www.spamhaus.org/blocklists/dnsbl-fair-use-policy/) and [paid service](https://www.spamhaus.com/de/produkte/data-query-service/) · [ClamAV](https://docs.clamav.net/) · [Better Stack](https://betterstack.com/community/comparisons/better-stack-vs-uptimerobot/) · [UptimeRobot](https://uptimerobot.com/knowledge-hub/comparisons-and-alternatives/uptime-kuma-alternatives/) · [Healthchecks.io](https://betterstack.com/community/comparisons/better-stack-vs-healthchecks-io/)
