# Personal Tomex: what was built and tested

> **Partly out of date.** The provider is now Migadu. See [document 14](14-migadu.md).

> **Partly replaced by [document 12](12-sign-in-and-sign-up.md).** Accounts and mailboxes are now made inside Tomex, so the one-owner setup and typing app passwords described here are gone. Mail, attachments and limits are unchanged.

Steps 1 and 2 of the [Purelymail plan](10-purelymail-plan.md), finished on 25 December 2026. Nothing was bought, deployed or changed in DNS.

**No real email has been sent or received through Purelymail yet.** The machine this was built on can only open web connections, and the trial needs your phone number. Everything below was tested against Dovecot, a mail server many providers use, and a small sending server, both on the build machine. Section 4 is the trial.

## 1. What it does now

| You asked for | How it works |
| --- | --- |
| One login | The first visit creates the only owner. Nobody can register after that |
| Several mailboxes | Up to 50, each with its own mail, labels, rules, signature and settings |
| Switching | The existing account menu. No password |
| Encrypted app passwords | AES-256, with a key kept outside the database. Each is locked to its own mailbox, so one copied to another mailbox's record won't open. Never shown again or logged |
| Mail in step | New mail, read and starred marks, archive, junk, trash, drafts and Sent copies, both ways. About once a minute while Tomex is open, and on Refresh |
| Sending | With that mailbox's own app password, so mail can't leave from the wrong address |
| Isolation | Every request names one mailbox and is checked against it. Each has its own connection |
| Add and remove | **Account, then Mailboxes**, or **Add mailbox** in the account menu |

**Adding and removing connects and disconnects.** New addresses are created and deleted on Purelymail's website. Doing it from Tomex would need the key to your whole Purelymail account.

Personal use is a setting, `TOMEX_MODE=personal`. The public service is unchanged and is what runs without it.

## 2. Attachments

**Can virus scanning be kept?** Yes, but not on free Vercel hosting. ClamAV, the scanner Tomex already supports, keeps over 200 MB of virus signatures and over 1 GB in memory, which doesn't fit there.

| Where Tomex runs | Scanning |
| --- | --- |
| Your computer or a small server, with ClamAV | **Kept.** Set `CLAMD_HOST`. Files are scanned before they can be opened, and stay locked if the scanner stops |
| Vercel's free plan | Not possible. The rules below apply |
| An online scanning company | Possible, but it would receive your files. Not built |

Without a scanner:

- Every file says **"Not checked for viruses"**. Tomex never calls one safe.
- Saving one needs a second yes, in a window that says why. It is only ever saved, never opened.
- **Blocked outright:** programs, scripts, shortcuts, installers, disk images, Office files with macros, and files that pretend to be another type. Zip files are looked into. Password-protected zips and every other kind of archive are blocked too.
- Pictures inside a message stay off until you load them, and only real picture types are shown.
- The same rules cover sending, forwarding and downloading a whole message.

**These rules can't recognise a virus inside an allowed file**, such as a PDF that attacks a faulty reader.

## 3. Test results

| Check | Result |
| --- | --- |
| Server tests, 32 of them for personal use | 154 of 154 passed |
| Browser checks of the public service: journeys, accounts, every screen | All passed, so it still works as before |
| Browser checks of personal use: 14 steps, wide, phone and dark | All passed |
| The same 14 steps on real PostgreSQL with the web app's limited login and nothing running in the background, as on Vercel | All passed |
| Real ClamAV with a test signature: a clean file, the standard test virus, and that virus inside a zip | 1 clean, 2 caught |
| Search of the database contents and logs for app passwords | None found |

| You asked to test | Local result |
| --- | --- |
| Two independent mailboxes, and isolation | Passed. Messages, files, search, labels, drafts, rules and links of one can't be reached from the other |
| Sending and receiving | Passed between two mailboxes, and with refused and busy addresses. **Not yet tested with real email** |
| Switching | Passed |
| Failed connection and reconnection | Passed: provider down, app password replaced, and the line cut during each kind of command |
| Attachments | Passed |

**Faults these tests found, now fixed:** a line cut at the wrong moment could be taken for success, so a deletion or read mark might never reach the provider. A new mailbox couldn't be set up at first, because the server expected an answer to a question the page no longer asked. A press of Refresh soon after an outage was forgotten.

## 4. Step 3: the trial, on your computer

> **Out of date.** Use [the trial guide](13-purelymail-trial.md).

You need Node 22.18 or newer. **Type app passwords only into Tomex, never into a chat.**

1. Create a Purelymail trial account. It asks for a phone number.
2. Create two mailboxes ending in `@purelymail.com`.
3. For each, create an app password with **only IMAP and SMTP** ticked.
4. Turn on **Restrict who users can send as**.
5. In the `tomex-mail` folder of this branch, run these, then open http://localhost:4000:

```bash
npm install
```
```bash
npm run personal
```

| Try | Expect |
| --- | --- |
| Connect both mailboxes | Each opens its own inbox |
| Write from one to the other | It arrives, and is in Sent on Purelymail's website |
| Write to and from a Gmail and an Outlook address | Both ways work. A first message can take 15 minutes |
| Open a received message, then **Show details** | **Checks** lists SPF, DKIM and DMARC. If every message says "couldn't confirm who sent this", tell me. I assumed how Purelymail signs its checks, and that is one setting |
| Star, archive and delete here, then look on Purelymail's website | The same there |
| Send and receive a small PDF | It says "Not checked for viruses" |
| Delete one app password at Purelymail, then refresh | Only that mailbox asks to be reconnected |

The trial allows very little sending, so send a few messages only.

## 5. Limits to know

- Folders you make yourself at Purelymail don't show in Tomex. Their messages stay safe there.
- Labels, Important and Social exist only in Tomex, and are lost if you remove the mailbox.
- Scheduled sending is hidden.
- **Online, a message waits for Tomex to be open.** If you close it within ten seconds of sending, the message stays in the Outbox and leaves when you next open Tomex.
- Emails attached to emails are blocked unless a scanner is connected.
- "Accepted by their provider" means Purelymail took the message. A later failure arrives as an ordinary email.
- "Download your mail" leaves out attachments and says so.
- Purelymail's behaviour under many connections, its largest message size, and whether it accepts Vercel's network are still unknown.
- No outside security audit has been done.
