# Product and information architecture

Tomex Mail is a public email service. A person picks an address, sets a password, and has a mailbox. Nobody else creates it, approves it or can open it.

## Screens

| Area | Path | Contents |
| --- | --- | --- |
| Signed out | `/`, `/login`, `/register`, `/recover` | Sign-in, sign-up and password recovery. There are no other public pages |
| Sign-up | `/register` | Name, address with a live check, password, optional recovery email, then the recovery key |
| Sign-in | `/login` | Password, then a two-step or backup code if it's on. Also adds another account |
| Recovery | `/recover`, `/verify`, `/two-step-off`, `/two-step-keep` | Password resets, confirming a recovery email, and the lost-phone wait |
| Mail | `/u/<account>/mail/:folder/:message` | Inbox (All, Primary, Social), Starred, Important, Social, Sent, Drafts, Outbox, Archive, Junk, Trash, labels, search |
| Compose | `?compose=` on any mail page | Formatting, files, Cc and Bcc, drafts, undo, send later |
| Account | `/u/<account>/account/:section` | Profile, Security, Labels and rules, Appearance, Notifications, Storage, and the accounts on this browser |

Wide screens show folders, list and message together. Tablets shrink folders to a rail. Phones show one thing at a time with a bottom bar.

## Personal use

With `TOMEX_MODE=personal`, Tomex belongs to one person and connects to mailboxes at an outside provider. The screens are the same, with these differences:

- `/` sets up the owner once, then only signs in. There is no public page or sign-up.
- **Account, Mailboxes** adds, reconnects and removes mailboxes. The account menu switches between them without a password.
- Hidden, because they don't apply: send later, closing an account, reporting abuse, recovery email and the storage limit.
- Here Tomex does record that the mailboxes belong to one person, because one login opens them all.

See [what was built and tested](11-personal-build.md). The rest of this page describes the public service.

## Several accounts

One browser holds up to ten signed-in accounts. Each has its own password, mailbox, settings, recovery details and sign-in.

- **Every page belongs to one account**, named in its address. Two tabs can be two accounts, and neither can act as the other.
- Switching loads a fresh page, so nothing from one account stays in memory for the next.
- Sign out of one account, or all of them. Other tabs lose access too.
- Tomex doesn't record that two accounts belong to one person.

## Getting back in

Two-step sign-in and a recovery email are both optional. Sign-up and Security explain what goes wrong without them.

| Lost | With a confirmed recovery email | Without one |
| --- | --- | --- |
| Password | A link by email, or the recovery key | The recovery key only |
| Phone | A backup code | A backup code |
| Phone and backup codes | Password, recovery key and a link to the recovery inbox together, then a 3-day wait | **No way back** |
| Password and recovery key | A link by email | **No way back** |

A password reset never skips two-step sign-in. During the 3-day wait the account's inbox and recovery email are both told, and either can stop it. So does signing in with a code, or changing the password. Nobody at Tomex can let someone in, so nobody can be talked into it.

## Categories

- **Social** mail stays in the Inbox, with a tag. It also has its own tab and folder.
- It is recognised by the sender's domain. Sign-in codes, security warnings and receipts stay in Primary even from a social site.
- **Move to Social** and **Move to Primary** move the message and all future mail from that sender.
- **Junk** is a separate folder. It never appears in the Inbox and never causes a notification.

## Rules worth knowing

- Addresses are never given to anyone else, even after closing. `ruth.a` and `rutha` count as the same name.
- Every message waits 10 seconds in the outbox, so Undo truly prevents sending.
- Deleting a sent message doesn't stop it. If it is still waiting to leave, it is delivered, then forgotten.
- A reply goes to the address the sender asked for, when that differs from the one they wrote from. The message's details show it.
- Anyone can download one message (More, Download message), or their whole mailbox (Account, Storage) as standard files.
- Trash and Junk empty after 30 days.
- Remote images are blocked until asked for.
- A closed account can be reopened by signing in within 30 days. After that its mail is erased.
- Notifications are chosen per account and per browser, and appear while a Tomex tab is open.

## Limits

Everyone gets the same. Nothing is for sale.

| | |
| --- | --- |
| Storage | 5 GB |
| Recipients a day, in all | 500 |
| Of those, outside Tomex | 50 on the first day, 150 in the first week, then 300. Twice that with a confirmed recovery email at another provider, up to 500 |
| Labels and rules | 100 and 50 |
| One file, one message | 20 MB, 25 MB |
| Received in an hour | 500 messages or 500 MB. Beyond that, senders are asked to try again later |

## Using a Tomex address with other services

Once the domain and mail infrastructure are live, other services can send sign-in links, receipts and notices like any other mail. Whether a service accepts an address at a new domain is its own decision. Tomex has nothing that creates accounts elsewhere or gets around another service's checks. **Control of a mailbox is control of any account that signs in through it**, so use two-step sign-in.
