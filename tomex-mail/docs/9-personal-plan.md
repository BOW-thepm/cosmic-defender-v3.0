# Personal deployment plan

> **Purelymail was chosen.** The [Purelymail connection plan](10-purelymail-plan.md) has the details confirmed since, and is right wherever the two differ.

Revised Phase B, for review. It replaces the [public infrastructure plan](8-infrastructure-plan.md) for the first deployment, which is **for one person only**. Nothing has been bought, configured, implemented or deployed.

## 1. The short version

| Question | Answer |
| --- | --- |
| How | A mail company holds the real mailboxes. Tomex becomes a private website that shows them all behind one login |
| Least it can cost | **$10 a year** for mail with Purelymail, any number of mailboxes. Tomex itself runs on free plans |
| Sturdier choice | Zoho Mail Lite: **$1 per mailbox per month, paid yearly**. $36 a year for three, $60 for five |
| Completely free? | Zoho's free plan gives five real mailboxes, but **Tomex can't connect to it**. You would use Zoho's website instead |
| What goes away | Mail server, sending relay, virus scanner, Rspamd, paid database, file storage and backup machine |
| What is still needed | New code: Tomex can't read another company's mailboxes today |

**Sources.** Provider pages were read through search results on 25 December 2026. **[O]** is from the provider, **[T]** from someone else, **[?]** not confirmed. Prices exclude tax. Check them at the checkout before paying.

## 2. The domain

Looked up in the public registry on 25 December 2026:

| | |
| --- | --- |
| Registered | **Yes**, on 25 December 2026, until 25 December 2027 |
| Registrar on record | **NameSilo**, not Truehost |
| DNS managed at | **Cloudflare** (`leonidas` and `treasure.ns.cloudflare.com`) |
| Records | None yet: no website, no mail |
| Transfer lock | On |

**I can't confirm that it is in your Truehost account.** The registry names registrars, not customers. Hosting companies often sell domains through a larger registrar, so NameSilo may be Truehost's supplier, but I found nothing that proves it. To confirm:

1. In Truehost, open **My Domains** and check that `tomexmail.com` is listed as active.
2. Check that you can sign in to the Cloudflare account that holds it. **Mail records must be added there**, not at Truehost.

If either is missing, sort that out before paying for mail.

## 3. What counts as a separate mailbox

| | Own inbox and storage | Own Sent folder | Own password | Meets your need |
| --- | --- | --- | --- | --- |
| **Mailbox** | Yes | Yes | Yes | **Yes** |
| Alias | No. Shares another inbox | No | No | No |
| Forwarding | No. Passed to another inbox | No, and it can't send | No | No |
| Catch-all | No. One inbox takes everything | No | No | No |

Some companies call aliases "addresses" or "accounts". Every option in section 4 was checked for real mailboxes, not aliases, except where marked.

Mailboxes are separate, but **they visibly share a domain**. Anyone comparing two addresses will see that.

## 4. Mail companies compared

"Tomex can connect" means the plan offers IMAP and SMTP, the standard ways for a program to read and send mail.

| Provider | Real mailboxes | Yearly cost: 3 / 5 / 10 | Tomex can connect | Limits that matter |
| --- | --- | --- | --- | --- |
| **Purelymail** | Unlimited [O] | **$10 / $10 / $10** [O] | Yes [O] | About 3,000 sent a day [O]. "Soft" limits on heavy use. Small team. Runs on Amazon's servers with no choice of region, and Europe is only a customer request [O] |
| **Truehost** | 3, 5, 10 or 20 by plan [O] | $12.60 / $22.20 / $44 [O] | Yes [O] | About 200 an hour, from an old page [O]. Renewal price and location [?]. Mixed reviews, one claiming a wiped mailbox [T] |
| **Migadu Micro** | Unlimited [O] | $19 / $19 / $19 [O] | Yes [O] | **20 sent and 200 received a day, across all mailboxes together**. Past 25% over, incoming mail is delayed and outgoing is refused [O]. 5 GB in total |
| **Zoho Mail Lite** | One per paid user [O] | $36 / $60 / $120 [O] | Yes [O] | 5 GB each. 50 to 500 sent an hour [O]. Cheaper in some regions: about $0.70 per mailbox a month in parts of Africa and the Middle East [O]. Europe can be chosen when signing up [O], but the city is [?] |
| **MXroute** | Unlimited [O] | $59 / $59 / $59 [O] | Yes [O] | 400 an hour per address, 10 GB in total [O]. Refund statements conflict |
| **Forward Email** | Unlimited addresses. Separate storage for each [?] | $36 / $36 / $36 [O] | [?] | 10 GB shared. Its pages disagree about sending limits |
| **Namecheap** | One per paid mailbox | $42 / [?] / $271 [T] | Yes [?] | Costs rise quickly |
| **Zoho Mail Free** | Up to 5, 5 GB each [O] | **$0 / $0 / not offered** | **No** [O] | Website and Zoho's app only. One domain. Only in the US, EU and India regions [O]. A sixth user moves everyone to paid |
| **Lark** | Up to 20 free [T] | $0 | One article says so [T] | Only one source. Don't rely on it until checked |
| **Cloudflare Email Routing**, free | **None** | $0 | No | Forwarding only. Sending to anyone needs the $5 a month plan [O] |

### Could Tomex hold the mail itself for free?

Cloudflare can hand incoming mail to a program, and Resend offers 3,000 free sends a month, 100 a day [T]. That would avoid a mail company. I advise against it: Tomex would hold the only copy of your mail, on free plans, with no phone apps, and an error of ours could lose a message. It would save $10 a year.

## 5. Recommendation

**Purelymail at $10 a year**, because it is the cheapest one found that meets all five needs, and the price doesn't grow with each mailbox.

Know its weak points first:

- In September 2026 it **delayed mail coming from Gmail** until a fix the next day or so [O].
- In January 2026, a fault in its signing keys made other companies refuse some messages its customers sent [O].
- An outside write-up lists a storage failure in November 2025 that corrupted about 30 messages [T].
- Your mail would be in Northern Virginia in the United States, not Frankfurt [O].
- **Steam refuses every address hosted there**, own domains included, and other websites may too [O].

**Choose Zoho Mail Lite in its EU region instead** if any of these is true: the mailboxes will protect money or important accounts, the mail must stay in Europe, or you need only two or three mailboxes and $26 to $50 more a year is acceptable.

**You aren't locked in.** You own the domain, and Tomex would use standard connections. Moving means copying mail across and changing DNS records.

## 6. Architecture

```mermaid
flowchart LR
  Y[You: one Tomex login + two-step code] -->|HTTPS| T[Tomex on Vercel, free plan]
  T --> D[(Neon, free plan, Frankfurt: login, settings, encrypted mailbox keys)]
  T -->|IMAP and SMTP, encrypted| A[(Mailbox 1)]
  T -->|own key| B[(Mailbox 2)]
  T -->|own key| C[(Mailbox 3)]
  subgraph P[Mail company]
    A
    B
    C
  end
  P <-->|real external mail| W[Gmail, websites, everyone]
  M[Phone or computer mail app, optional] --> P
```

| Your need | How it is met |
| --- | --- |
| 1. One Tomex login | One owner account, with two-step sign-in required. Registration is closed to everyone else |
| 2. Independent mailboxes | Each is a separate mailbox at the mail company, with its own password and storage |
| 3. Switching without passwords | You connect each mailbox once. Tomex keeps an encrypted app password and uses it when you switch |
| 4. Real external mail | The mail company sends and receives. **It works even when Tomex is down** |
| 5. Verification emails | They arrive at the mail company directly. See section 7 |

- **The mail company keeps the original of every message.** Tomex keeps only a working copy of the text, which can be filled again. So a Tomex fault can't lose received mail, and a small free database is enough.
- **App passwords, not main passwords**, limited to reading and sending, and each can be revoked. Purelymail offers these [O]. They must be confirmed for whichever company you choose.
- **One login now opens everything.** That is what you asked for, and it is also the main risk. Two-step sign-in should be compulsory, and the mail company's own account needs a different password.
- **The design stays the same.** The account switcher remains and shows your connected mailboxes.

### The free plans Tomex would use

| | Allows | Will it fit one person? |
| --- | --- | --- |
| **Vercel Hobby**, $0 | Personal, non-commercial use only. 1 million requests and 4 processor hours a month [O]. Going over can pause the site for up to 30 days [O] | Yes, if new-mail checks slow from every 15 seconds to about every minute |
| **Neon Free**, $0 | 1 GB and 100 compute hours a month, sleeping after 5 minutes. Going over pauses it until next month [O] | Yes. Attachments are not stored there |

If either free plan pauses, your mail keeps arriving, and you read it at the mail company's website or in a phone app. If you ever open Tomex to others or charge for it, the free Vercel plan no longer applies.

### What would change in the app

| Works as now | Needs new code | Not available at first |
| --- | --- | --- |
| Design, reading, writing, folders, attachments up to about 3 MB | Connecting mailboxes, reading over IMAP, sending through the mail company, provider search, owner-only mode | Scheduled sending, Tomex's own spam, category and virus checks, larger attachments, alerts while Tomex is closed |

Spam filtering is the mail company's job. Whether it also scans for viruses is [?] for Purelymail, so treat attachments with normal care. Larger attachments could use Cloudflare R2's free 10 GB later.

The existing public-service code would be kept, switched off, in case you open Tomex to others one day.

## 7. Registration and verification emails

I read this as: you sign up on websites with a Tomex address, and their codes and links must arrive.

| What helps | Why |
| --- | --- |
| Real mailboxes, no catch-all | Some sign-up checks distrust domains that accept every address [T] |
| Correct SPF, DKIM and DMARC records | Needed for your own messages to be trusted |
| Look in Junk first, then mark as not spam | New mailboxes misjudge some automated mail |
| Know about delays | Purelymail asks poorly configured senders to try again, usually 1 to 15 minutes later [O]. If a code expires, ask for another |

**What nobody can promise**

- **The domain is brand new.** Some websites and spam filters distrust new domains for the first weeks. Send little at first.
- Some websites accept only large providers such as Gmail, or allow one account per person. Separate mailboxes don't change those rules, and Tomex won't try to get around them.
- No provider guarantees delivery of every message.

**Don't make a Tomex address the only way back into something important** until it has worked for a month. And never let the mail company, registrar or Cloudflare accounts depend on a `@tomexmail.com` address: use an existing outside address for those.

Tomex itself needs to send no registration emails, because nobody else can register.

## 8. DNS, all at Cloudflare

| Type | Name | Value |
| --- | --- | --- |
| Ownership check | **Pending** | **Pending**, from the mail company |
| MX | `tomexmail.com` | **Pending**, from the mail company |
| SPF (TXT) | `tomexmail.com` | **Pending**. Only one may exist |
| DKIM | **Pending** | **Pending**, from the mail company |
| DMARC (TXT) | `_dmarc` | The mail company's advice, or `v=DMARC1; p=none` at first |
| Website | `mail` | **Pending**, from Vercel |

Turn Cloudflare's proxy off for every mail record. Don't switch on Cloudflare Email Routing, because it would take over incoming mail.

## 9. Cost

| | Lowest | Sturdier | No Tomex |
| --- | --- | --- | --- |
| Mail | Purelymail, any number: $10 | Zoho Lite: $36 for 3, $60 for 5 | Zoho Free, up to 5: $0 |
| Tomex website and database | $0 | $0 | Not used |
| **Each year** | **$10** | **$36 to $60** | **$0** |
| **As a monthly figure** | **$0.83** | **$3 to $5** | **$0** |
| Your five needs | All five, once built | All five, once built | **Not one Tomex login.** Switching inside Zoho is [?] |

The domain's yearly renewal is extra. Check its price at Truehost, since the first year is often discounted. The earlier plan was $94 to $194 **a month**.

Zoho lets one user open another's mailbox without its password, which would give one login. Its pages say this is for paid plans [O], and whether Mail Lite includes it is [?].

## 10. Risks

| Risk | Response |
| --- | --- |
| Tomex login stolen, opening every mailbox | Compulsory two-step sign-in, sessions you can end, app passwords you can revoke |
| Tomex database copied | Mailbox keys are encrypted with a secret kept only at Vercel |
| The mail company fails or closes | Keep a copy on your computer with a free mail program such as Thunderbird, monthly. Move DNS elsewhere |
| Cheap mail company has another incident | Trial first. Zoho as the next choice |
| Fetching mail feels slow | Measure early |
| Domain expires or is stolen | Auto-renewal, two-step sign-in at Truehost and Cloudflare |

## 11. Sequence

Each step waits for your approval.

| Step | Work | Cost | Finished when |
| --- | --- | --- | --- |
| **1** | You confirm the domain in Truehost and Cloudflare, and choose a provider and mailbox names | $0 | Section 13 answered |
| **2** | Build the mailbox connection, tested against a local mail server | $0 | Switching, reading and sending pass. One mailbox can never show another's mail |
| **3** | You open the mail account and create the mailboxes. DNS records added | $10 or more | Mail passes both ways with Gmail and Outlook, and three websites' codes arrive |
| **4** | Two-week trial in the mail company's own website or a phone app | $0 | No lost or badly delayed mail |
| **5** | Put Tomex online for you alone | $0 | You read, send and switch from phone and computer |

**You don't have to wait for Tomex.** Steps 3 and 4 can come before step 2, and would give you working addresses straight away.

## 12. Not needed now

The mail server, relay enquiries, database isolation rules, public sign-up, legal review and monitoring from the public plan. They return only if you decide to open Tomex to others.

## 13. Decisions for you

1. **Purelymail at $10 a year, or Zoho Mail Lite in the EU at $1 per mailbox a month?** I recommend Purelymail for everyday sign-ups, and Zoho if important accounts will depend on it.
2. **How many mailboxes, and what should they be called?**
3. **Is the domain visible in your Truehost account, and can you sign in to the Cloudflare account that manages it?**

## Sources

[Domain registry record](https://rdap.verisign.com/com/v1/domain/tomexmail.com)

**Purelymail:** [pricing](https://purelymail.com/pricing) · [FAQ and sending limit](https://purelymail.com/docs/faq) · [features](https://purelymail.com/docs/features) · [delays and verification codes](https://support.purelymail.com/support/solutions/articles/159000437422-troubleshooting-missing-or-delayed-inbound-emails-greylisting-verification-codes-) · [app passwords](https://purelymail.com/docs/twoFactorAuthentication) · [2026 roadmap](https://news.purelymail.com/posts/updates/2025-12-18-roadmap-2026.html) · [September 2026 delays](https://news.purelymail.com/posts/status/2026-09-13-gmail-inbound-delivery-delays.html) · [January 2026 signing fault](https://news.purelymail.com/posts/updates/2026-01-29-dkim-public-record-issues.html) · [outside review](https://dev.to/ahsanluqman/is-purelymail-safe-for-a-custom-domain-at-10-a-year-5ek4)

**Zoho:** [pricing](https://www.zoho.com/mail/zohomail-pricing.html) · [free plan limits](https://www.zoho.com/mail/compare/overview.html) · [sending limits](https://www.zoho.com/mail/help/adminconsole/rates-and-limits.html) · [opening another mailbox](https://www.zoho.com/workplace/articles/email-delegation.html)

**Others:** [Truehost plans](https://truehost.com/cheap-email-hosting-in-2026-what-each-plan-costs-and-what-it-cuts/), [limits](https://www.truehost.com/support/knowledge-base/truehost-business-email-limitations/) and [reviews](https://www.trustpilot.com/review/truehost.cloud) · [Migadu](https://www.migadu.com/pricing/) · [MXroute](https://mxroute.com/) and [permitted uses](https://docs.mxroute.com/docs/presales/faq-core.html) · [Forward Email](https://forwardemail.net/en/private-business-email) · [Namecheap prices](https://toolradar.com/guides/cheapest-business-email) · [Lark and Resend](https://saurabhbhayana.com/free-custom-domain-email) · [Cloudflare email pricing](https://developers.cloudflare.com/email-service/platform/pricing/) · [R2 pricing](https://developers.cloudflare.com/r2/pricing/)

**Free hosting:** [Vercel Hobby](https://vercel.com/docs/plans/hobby) · [fair use](https://vercel.com/docs/limits/fair-use-guidelines) · [Neon free plan](https://neon.com/faqs/free-plan-limits-and-quotas)
