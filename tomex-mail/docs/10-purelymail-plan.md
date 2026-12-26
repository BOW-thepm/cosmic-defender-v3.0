# Purelymail connection plan

> **Set aside.** Purelymail was dropped because its SMS code never arrived. Use [document 14, for Migadu](14-migadu.md).

**Steps 1 and 2 are approved and built: see [what was built and tested](11-personal-build.md).** Nothing has been bought, configured or deployed. This turns the [personal plan](9-personal-plan.md) into steps for Purelymail.

**How it was checked.** I read Purelymail's own pages on 25 December 2026, linked at the end. I have not signed in to its mail servers: the machine I work on can only open web connections, so the first real connection is step 3.

## 1. Read this first

**Steam refuses every address hosted at Purelymail, including your own domain.** Purelymail says so itself, updated on 14 December 2026. Steam looks at which company handles the domain's mail, so a different mailbox name won't help. Purelymail warns that other websites may do the same and that it can't make them stop.

So "reliable website registration" is true for most websites, not all. If one you need refuses, use another address there. **Tomex would be built so the mail company can be changed in its settings**, so moving to Zoho Mail Lite later wouldn't mean rebuilding.

## 2. Connection requirements

| | Confirmed |
| --- | --- |
| Reading | `imap.purelymail.com`, port 993, encrypted from the start |
| Sending | `smtp.purelymail.com`, port 465, encrypted from the start |
| User name | The full address of the mailbox |
| Password | The mailbox's password, or an app password. An app password is required once two-step sign-in is on |
| "Sign in with Purelymail" | Not mentioned anywhere. Only passwords are documented |
| App passwords | 20 letters, shown once, up to 50 per mailbox. Each can be limited to reading and sending, and removed separately |
| Who can create them | Only you, in Purelymail's admin page |
| Sent copies | Purelymail doesn't save one for mail sent by a program. **Tomex must save it to Sent** |

> **Changed on 25 December 2026.** Signing up in Tomex now makes the mailbox, which needs the API key on the server. See [document 12](12-sign-in-and-sign-up.md#3-the-api-key).

**Tomex would never ask for your Purelymail admin password or API key.** Either could control every mailbox and the bill. You paste one app password per mailbox, once.

### Settings to choose in Purelymail

| Setting | Why |
| --- | --- |
| App password scopes: tick only **IMAP** and **SMTP** | All five are on at first |
| **Restrict who users can send as** | Off at first, which lets any of your mailboxes send as any other |
| Mailbox names: letters and numbers only | With its default setting, `shop-tomex@` is delivered to `shop@`, and dots are ignored |
| Password reset: leave on | If it is off and you lose the password, the mail can never be recovered |

## 3. Limits

| | Limit |
| --- | --- |
| Mailboxes | No fixed number. Fair use of about $10 of resources a year |
| Sending | About 3,000 messages a day, 300 at once, for the whole account |
| Reading | Simple plan has a "conservative" download speed limit. No figure given |
| Connections at once, largest message | **Not published.** Step 3 measures them |
| Sign-in failures | Too many from one place cause a block of about 15 to 30 minutes |
| Refused networks | **It blocks some data-centre addresses.** Vercel's are shared with strangers, so Tomex could be refused. See section 7 |
| First message from an unusual sender | Can be delayed 1 to 15 minutes. Purelymail names verification codes as a common case |
| Old mail servers | New accounts refuse senders without modern encryption (TLS 1.2). You can relax this |
| Outgoing trouble | Purelymail retries five times over about an hour, then tells you in the inbox |
| Where mail is kept | Northern Virginia, USA. No choice |

## 4. Terms that matter to you

- Nothing I found forbids a private program like Tomex. Its pages describe connecting other mail apps as normal use.
- **Not allowed:** spam, mailing lists, advertising, and "warming up" a new domain by sending mail to build its reputation. An account can be suspended at once.
- You must be 18, or have a parent's or guardian's permission.
- **No promise of availability or safe storage.** It can end the service without cause or notice, and need not return your mail. Keep a monthly copy of your own.
- If your credit runs out, sending stops.
- Refund within 30 days if usage is under $3, less a $3 charge. A bank chargeback restricts the account and costs $20 to undo.
- **A free trial exists.** It needs a phone number for a text message, allows very little sending, and has the same features otherwise.

## 5. How it works

1. **You sign in to Tomex once**, with a password and a code from your phone. Nobody else can register.
2. **Add mailbox** asks for the address and app password. Tomex signs in to test both reading and sending, encrypts the password, and never shows it again.
3. **The account switcher you have now** lists the connected mailboxes. Switching asks for nothing.
4. **Purelymail keeps the original of every message.** Tomex keeps a working copy of the text, one set per mailbox, so your lists, search, conversations and labels keep working. If Tomex's copy were lost, it would be filled again from Purelymail.
5. **Changes go both ways:** read, starred, archive, junk, trash and drafts. Your phone's mail app shows the same.
6. **Sending uses that mailbox's own sign-in**, so a message can never leave from the wrong mailbox.

The working copy is a change from the personal plan, which said Tomex would read mail live. It reuses almost all of today's code and leaves the interface alone, so it is less work. Attachments aren't copied. They are fetched when you open them.

## 6. Shortest implementation plan

| Step | Work | Needs from you | Finished when |
| --- | --- | --- | --- |
| **1. One login** | Owner-only mode. One sign-in that holds several mailboxes. Encrypted app passwords. Disconnect and replace | Approval of this plan | One mailbox's mail, search and files can never appear in another, proven by tests |
| **2. Mail connection** | Reading, two-way changes, sending, Sent copies, attachments, and "reconnect" when a password stops working. Tested against real mail server software on my machine | Nothing | All existing tests still pass, and the new ones too. Screens unchanged except **Add mailbox** and the switcher |
| **3. Free trial** | Tomex runs on your computer against a Purelymail trial with two `@purelymail.com` mailboxes. No purchase, no DNS | A trial account. You type the app passwords into Tomex, never into this chat | Real mail passes both ways with Gmail and Outlook. Unpublished limits measured |
| **4. Go live** | Buy, add DNS, put Tomex online | **Separate approval for each** | Three websites' codes arrive at `@tomexmail.com`, then a two-week trial |

Steps 1 and 2 are the build. They add one well-known free library for reading mail (`imapflow`, MIT licence) and use the sending library Tomex already has. The public-service code stays in place, switched off.

## 7. The main technical risk

**Purelymail may refuse Vercel's network.** Steps 1 to 3 can't show this, because it depends on where Tomex runs. The first thing to do in step 4 is a sign-in test from Vercel, **before paying**.

If it is refused, ask Purelymail support to allow it. If that fails, run Tomex on a small rented server with its own address, typically a few dollars a month.

**I also suggest Virginia instead of Frankfurt** for Tomex's website and database. Your mail will be in Virginia whatever we choose, so Frankfurt would add a trip across the Atlantic to every action and protect nothing.

## 8. What can't be supported

| Feature | Why | Instead |
| --- | --- | --- |
| **Sign-up at Steam**, and any website that blocks Purelymail | The website's choice | Another address there |
| **Scheduled sending** | Free hosting can wake Tomex only once a day | Hidden. Undo send still works |
| **Alerts when Tomex is closed**, and instant arrival | Nothing runs while you're away | New mail is checked about once a minute while Tomex is open, and when you refresh. A phone mail app can alert you. Apple's own Mail app can only check at intervals |
| **Virus scanning on free hosting** | It needs an always-on computer, and Purelymail describes only spam filtering | Files marked "not checked for viruses", and dangerous types blocked. It works where ClamAV can run beside Tomex |
| **Attaching a file over about 4 MB** | Free hosting limits uploads | Purelymail's website or a mail app. Free storage could be added later |
| **Delivered or failed status for each recipient** | Purelymail reports failures as ordinary mail | Tomex shows "Sent". Failures arrive in the inbox |
| **Creating or deleting mailboxes in Tomex** | It would need the key to your whole account | Purelymail's admin page |
| **Password reset by email** for the Tomex login | It has no mailbox of its own | Recovery key and backup codes, which exist today |

**Works, with a difference**

- **Labels, Important and Social** exist only in Tomex. Other mail apps won't show them.
- **Rules** run when Tomex next checks for mail.
- **Junk** follows Purelymail's filter. Moving mail in or out of Junk teaches it.
- **Separate mailboxes still share one owner.** Your Purelymail admin page and your Tomex login each reach all of them.

## 9. Decisions for you

1. **Start the trial, step 3?** It costs nothing.
2. **Virginia instead of Frankfurt?** Needed only before step 4.

## Sources

[Server settings](https://support.purelymail.com/support/solutions/articles/159000430778-server-settings-imap-smtp-pop3-and-managesieve-protocols) · [App passwords](https://support.purelymail.com/support/solutions/articles/159000412945-how-to-create-and-scope-app-passwords-imap-smtp-only-dav-) · [Terms](https://purelymail.com/termsofservice) · [Company policy](https://purelymail.com/docs/companyPolicy) · [FAQ: limits and location](https://purelymail.com/docs/faq) · [Plans and download limit](https://support.purelymail.com/support/solutions/articles/159000437393-purelymail-pricing-plans-overview) · [Sending limits](https://support.purelymail.com/support/solutions/articles/159000437407-sending-rate-limits-and-how-to-request-a-volume-increase) · [Trial and refunds](https://support.purelymail.com/support/solutions/articles/159000437395-trial-accounts-account-cancellation-and-30-day-refund-policy) · [Blocked networks](https://support.purelymail.com/support/solutions/articles/159000430960-troubleshooting-421-service-not-available-ip-connection-blocks) · [Steam](https://support.purelymail.com/support/solutions/articles/159000437798-steam-valve-block-the-email-address-you-re-trying-to-use-to-create-a-steam-account-is-not-current) · [Other websites that block](https://support.purelymail.com/support/solutions/articles/159000438421-third-party-websites-blocking-purelymail-or-custom-domain-addresses) · [Delayed codes](https://support.purelymail.com/support/solutions/articles/159000437422-troubleshooting-missing-or-delayed-inbound-emails-greylisting-verification-codes-) · [Symbols in names](https://support.purelymail.com/support/solutions/articles/159000406702-understanding-symbolic-subaddressing-plus-addressing-user-tag-) · [Sending restrictions and encryption](https://support.purelymail.com/support/solutions/articles/159000437396-account-settings-security-policies) · [Sent copies](https://support.purelymail.com/support/solutions/articles/159000437454-what-to-do-if-your-account-is-compromised) · [Retries](https://support.purelymail.com/support/solutions/articles/159000437583-outbound-email-delivery-bounces) · [DNS records](https://support.purelymail.com/support/solutions/articles/159000360245-setting-up-your-custom-domain-dns-records-mx-spf-dkim-dmarc-) · [Vercel Hobby](https://vercel.com/docs/plans/hobby)
