# Product and information architecture

Tomex Mail gives a person a permanent address and a calm place to handle correspondence. It competes on three things: it tells the truth about delivery, it protects people by default, and you can always get back in with a recovery key.

## Screens

| Area | Path | Contents |
| --- | --- | --- |
| Landing | `/` | Live address claim, features, plans |
| Sign-up | `/register` | Name, address, password, recovery, then the recovery key |
| Sign-in | `/login` | Password, then a two-step or backup code |
| Recovery | `/recover`, `/verify` | Recovery key, or a link to a confirmed recovery email |
| Mail | `/mail/:folder/:message` | Inbox, Starred, Important, Sent, Drafts, Archive, Spam, Trash, Outbox, labels, search |
| Compose | `?compose=` on any mail page | Formatting, files, Cc and Bcc, drafts, undo, send later |
| Account | `/account/:section` | Profile, Security, Labels and rules, Appearance, Storage, Plan |
| Control panel | `/admin/:section` | Overview, Accounts, Abuse reports, Delivery, Domain and systems, Settings, Audit log |
| Legal | `/terms`, `/privacy` | **Drafts that need a lawyer's review** |

Wide screens show folders, list and message together. Tablets shrink folders to a rail. Phones show one thing at a time with a bottom bar.

## Rules worth knowing

- Addresses are never reissued, even after an account closes. `ruth.a` and `rutha` count as the same name.
- Every message waits 10 seconds in the outbox, so Undo truly prevents sending.
- Closing an account can be reversed for 30 days. Trash and Spam empty after 30 days.
- Remote images are blocked until asked for.

## Plans

| | Free | Premium |
| --- | --- | --- |
| Storage | 5 GB | 100 GB |
| Recipients a day | 200 | 1,000 |
| Labels and rules | 10 and 5 | 200 and 100 |
| Extras | | Send later, accent colours, priority support |

These limits are placeholders, editable in the control panel. No price is set and no payment provider is connected: people can register interest in Premium, and staff can grant it.

## Staff roles

| | Support | Operator | Owner |
| --- | --- | --- | --- |
| Find and suspend accounts, handle reports, see delivery | Yes | Yes | Yes |
| Change plans, settings, domain; read the audit log | | Yes | Yes |
| Change roles | | | Yes |

The server checks the role on every request, and production also requires two-step sign-in. No role can read anyone's mailbox. Staff see message text only when a reporter chooses to share an excerpt.
