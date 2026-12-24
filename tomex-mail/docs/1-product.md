# Product and information architecture

Tomex Mail is email the company controls. Each mailbox belongs to the company, has one named holder and a written purpose, and can be suspended, handed over or kept for records. Its first use is company-managed Claude accounts.

## Screens

| Area | Path | Contents |
| --- | --- | --- |
| Setup | `/setup`, `/two-step` | The holder's first password, recovery key and two-step sign-in |
| Sign-in | `/login` | Password, then a two-step or backup code |
| Recovery | `/recover`, `/verify` | Recovery key, or a link to a confirmed recovery email |
| Mail | `/mail/:folder/:message` | Inbox, Starred, Important, Sent, Drafts, Archive, Spam, Trash, Outbox, labels, search |
| Compose | `?compose=` on any mail page | Formatting, files, Cc and Bcc, drafts, undo, send later |
| Account | `/account/:section` | Profile, Security, Labels and rules, Appearance, Storage |
| Control panel | `/admin/:section` | Overview, Mailboxes, Abuse reports, Delivery, Trusted senders, Domain and systems, Settings, Activity log |
| Public pages, off by default | `/`, `/register`, `/terms`, `/privacy`, `/account/plan` | Need `PUBLIC_SERVICE=true`. The legal pages are drafts that need a lawyer's review |

Wide screens show folders, list and message together. Tablets shrink folders to a rail. Phones show one thing at a time with a bottom bar.

## Rules worth knowing

- Addresses are never reissued to a different mailbox. `ruth.a` and `rutha` count as the same name.
- Every message waits 10 seconds in the outbox, so Undo truly prevents sending.
- Trash and Spam empty after 30 days, but only while the mailbox is active.
- Remote images are blocked until asked for.

## Mailbox states

| | Holder can sign in | New mail | Mail already there | Way back |
| --- | --- | --- | --- | --- |
| Active | Yes | Accepted | Kept | |
| Suspended | No | Accepted and kept | Kept | Restore |
| Deactivated | No | Accepted for 30 days (adjustable), then refused | Kept | Restore |
| Archived | No. Password, recovery key and two-step sign-in are erased | Refused | Kept, including Trash and Spam | Assign to a holder, who gets new credentials |

- **Nothing is deleted** when a mailbox changes state, and there is no button that erases one.
- A refused sender's mail server gets a permanent error (550) and tells the sender. Every refusal is logged with its reason, for 90 days.
- Suspended and deactivated mailboxes may grow to twice their storage limit, because nobody can tidy them. Past that, senders are asked to try later (452), which is logged.
- Mail in the outbox returns to Drafts, and mail waiting for another provider is marked "not sent".
- Every change needs a reason, except creating a mailbox and editing its purpose.

## One holder each

A mailbox can't exist without a holder, their own outside email address, and a purpose. The database allows one current holder at a time and keeps every earlier one.

**Creating:** the holder gets a link that works once, for 72 hours. They choose a password, save a recovery key and set up two-step sign-in. If Tomex can't send to outside addresses yet, the administrator is shown the link once to pass on. The activity log records that they saw it, because whoever opens it first gets the mailbox.

**Reassigning** (owners only) signs the old holder out everywhere, erases their password, recovery key, two-step sign-in and links, returns the role to member, and sends a link to the new holder. Both holders and the other owners are told. **The new holder can read the mail already in the mailbox**, so write down the reason and tell holders from the start that this can happen.

**Resetting access** (owners only) is for a holder who is locked out. The link goes only to their own confirmed address. The administrator never sees it.

## Claude accounts

Read against Anthropic's published rules in December 2026. Check them again before relying on this.

- Claude signs people in with a link sent by email, so **control of a mailbox is control of its Claude account**.
- A Claude login belongs to one person and can't be shared. Reassigning a mailbox doesn't make its Claude account transferable: remove the old person in Claude and invite the new one.
- Use a Claude team plan and invite each named person. Creating accounts automatically is banned, and Tomex has nothing that does it.

## Limits

| | Standard | Extended |
| --- | --- | --- |
| Storage | 5 GB | 100 GB |
| Recipients a day | 200 | 1,000 |
| Labels and rules | 10 and 5 | 200 and 100 |
| Extras | | Send later, accent colours |

Owners and operators can change these under **Settings**. With `PUBLIC_SERVICE=true` they appear as the Free and Premium plans. No price is set and no payment provider is connected.

## Staff roles

| | Support | Operator | Owner |
| --- | --- | --- | --- |
| See mailbox records and delivery, handle reports, suspend and restore | Yes | Yes | Yes |
| Create, deactivate and archive mailboxes; edit purposes, limits, settings, trusted senders and domain; read and export the activity log | | Yes | Yes |
| Reassign, reset access, change roles, change staff mailboxes | | | Yes |

The server checks the role on every request. **No role opens anyone's mailbox.** Staff see addresses, sizes, times and outcomes. They see a subject and an excerpt only when the person reporting a message chooses to share it.
