# Migadu: how it works, DNS records and test guide

Finished on 26 December 2026. This replaces the [Purelymail guide](13-purelymail-trial.md).

**No Migadu account, mailbox or real email has been used yet.** Everything was tested on the build machine against Dovecot, a real mail server program, and a copy of Migadu's mailbox-making interface written from [its documentation](https://www.migadu.com/api/). Nothing was bought or deployed, and DNS was not changed.

## 1. What changed

| Part | Now |
| --- | --- |
| Making a mailbox | Tomex asks Migadu's API, then signs in to test reading and sending before it says the address is ready |
| Mailbox passwords | One long random password for each mailbox, encrypted and tied to that mailbox. Nobody sees it |
| Waiting | Migadu says changes take about 3 minutes. The page says so and keeps trying for about 5 |
| Daily limit | Tomex stops before the plan's limit. See section 2 |
| Deleting for good | A command on your computer. The website can't do it |

The screens, switcher, invitations, reading, syncing and sending work as before. Two small database additions were needed: a record of how much was sent, and a mark for deleted addresses.

**Why not Migadu's own "app passwords"?** They are tied to a second address on the mailbox, not to the address itself. Tomex would then sign in under a name that isn't yours.

**The API key can do anything to every mailbox.** Migadu describes no smaller kind of key. It stays in the server's settings and never reaches the browser, database or logs. You can take it out once your addresses exist: mail keeps working, but new addresses and **Reconnect** stop.

## 2. The daily limit

On Micro, **all your mailboxes together** may send 20 messages and receive 200 a day.

**Sending**

- Tomex stops at 20 recipients in any 24 hours. Press **Send** beyond that and it says when to try again. The draft is kept.
- It counts **recipients**, because Migadu doesn't say how it counts a message to three people. It uses any 24 hours, because Migadu doesn't say when its day starts. So it may stop a little early, and never late.
- Migadu counts every attempt. So Tomex counts retries too, and leaves longer gaps between them.
- Mail sent by another program, such as a phone's mail app, isn't counted by Tomex.
- Everyone you invite shares the same 20.

**Receiving**

- Tomex can't limit this. Spam may count as well. Beyond 200, with up to 25% extra, Migadu makes senders wait until the next day. If that goes on for days, messages are returned.
- `npm run personal -- check` shows today's numbers.

On a bigger plan, set `MAIL_DAILY_SEND`. It is 100 for Mini.

## 3. How ready is Migadu's API?

**Not fully.** Migadu itself says it "is still in early beta". What that means here:

| Limitation | What Tomex does |
| --- | --- |
| Nearly every error is the same number, 400, with no reason | Looks up whether the mailbox exists instead of trusting the error |
| An answer can get lost after the work was done | Puts a private mark on each mailbox it makes, so it can recognise its own |
| New passwords take minutes to work | Waits, and never reports success early |
| No published limit on how often it may be asked | Asks only when you create, reconnect or delete |
| Too many sign-ins in a minute can block your address for a while. No figure is given | Tries about 4 times a minute at most while waiting, and keeps connections open between checks |
| No stated promise that it won't change | If it breaks, existing mailboxes still work, because reading and sending don't use it |

**Still unknown until the real test:** whether the trial includes the API, its length and limits, the largest message, how the limit is reported, whether Migadu accepts Vercel's network, and which name it puts on its sender checks. Tomex expects `aspmx1.migadu.com` or `aspmx2.migadu.com`, seen in [a public message](https://list.orgmode.org/orgmode/87fs5ppcx7.fsf@localhost/raw). If that is wrong, Tomex says it can't confirm senders. It never wrongly says that it can.

## 4. DNS records for `tomexmail.com`

**These need your approval. None has been added.** Migadu has no test addresses of its own, so no real email can be tested without them. I looked on 26 December: the domain uses Cloudflare's DNS and has no mail, text or website records at its root, so nothing conflicts.

| # | Type | Name | Value | What it does |
| --- | --- | --- | --- | --- |
| 1 | TXT | `@` | **Shown only in your Migadu account** | Proves you own the domain |
| 2 | MX, priority 10 | `@` | `aspmx1.migadu.com` | Delivers mail to Migadu |
| 3 | MX, priority 20 | `@` | `aspmx2.migadu.com` | The backup |
| 4 | TXT | `@` | `v=spf1 include:spf.migadu.com -all` | Says only Migadu may send for you |
| 5 | CNAME | `key1._domainkey` | `key1.tomexmail.com._domainkey.migadu.com` | Signs your mail |
| 6 | CNAME | `key2._domainkey` | `key2.tomexmail.com._domainkey.migadu.com` | The same |
| 7 | CNAME | `key3._domainkey` | `key3.tomexmail.com._domainkey.migadu.com` | The same |
| 8 | TXT | `_dmarc` | `v=DMARC1; p=quarantine;` | Tells others to treat fakes as junk |

Records 2 to 8 follow the pattern in Migadu's documentation, with your domain filled in. **Before anything is added, compare them with what your account shows.** This command prints your account's own list:

```bash
npm run personal -- dns
```

- In Cloudflare, set 5, 6 and 7 to **DNS only**, the grey cloud. With the orange cloud they fail.
- Leave Cloudflare's **Email Routing** off. It uses the same MX records.
- Only one `v=spf1` record may exist.
- To undo everything, delete the eight records. The domain does nothing else today.

## 5. Set up the trial

1. Open https://admin.migadu.com/public/signup. The form asks for a name and an existing email address, and Migadu says no card is needed. **Stop if it asks for a phone number or payment.**
2. In Migadu, add the domain `tomexmail.com` with its DNS kept at Cloudflare. Don't choose DNS hosting at Migadu.
3. Open **My Account**, then **API Keys**, and make a key called `Tomex`. If there is no such page during the trial, stop and tell me.
4. In the `tomex-mail` folder, make a file called exactly `.env` with these three lines. Fill in the first two, with no spaces or quotes:

```
MAIL_API_USER=
MAIL_API_TOKEN=
MAIL_DOMAIN=tomexmail.com
```

| Setting | What it is |
| --- | --- |
| `MAIL_API_USER` | The email address you sign in to Migadu with |
| `MAIL_API_TOKEN` | The API key. **Never put it in a chat, email or screenshot** |
| `MAIL_DOMAIN` | What addresses end in |
| `MAIL_DAILY_SEND` | Leave out for 20 |

5. On a Mac or Linux, let only your own user read the file:

```bash
chmod 600 .env
```

6. Install, then list the DNS records:

```bash
npm install
```
```bash
npm run personal -- dns
```

7. **Stop here for the DNS approval.** Send me the record list. The ownership value isn't a password, because it becomes public anyway.

## 6. After the DNS records are added

1. In Migadu, run the DNS check on the domain, then activate it.
2. Check everything. This changes nothing. All lines should say **OK**:

```bash
npm run personal -- check
```

3. Start Tomex, open the link it prints, and make the first mailbox. Save the recovery key:

```bash
npm run personal
```

4. Make the second with **Add mailbox** in the account menu. Each can take about 3 minutes.

## 7. How we test it

**Stage A, on your computer.** About 13 messages leave Tomex, inside the day's 20. Use a new subject each time, and allow 20 minutes for a message from outside.

| # | Do this | It passes when |
| --- | --- | --- |
| 1 | Look in Migadu's website after making the mailboxes | Both are there |
| 2 | Switch between them several times | Never asks for a password |
| 3 | Write from the first to the second, and answer | Both arrive, each in the right mailbox |
| 4 | Write from the first to Gmail | Arrives. Note Inbox or Spam |
| 5 | In Gmail, open it, then **Show original** | SPF, DKIM and DMARC each say PASS |
| 6 | Answer from Gmail | Arrives in the first mailbox only, in the same conversation |
| 7 | Write from the second to Outlook, and answer from there | Both arrive. Look in Junk too |
| 8 | Write new messages from Gmail and Outlook | Both arrive |
| 9 | In Tomex, open the one from Gmail, then **Show details** | The sender checks passed |
| 10 | Send a small PDF each way | Both open. Tomex says it wasn't checked for viruses |
| 11 | Write to an address that doesn't exist | A failure notice arrives, perhaps after some hours |
| 12 | Star, archive, junk and delete messages, then look in Migadu's webmail | The same there. To sign in there, set a password for that mailbox in Migadu. Tomex then shows **Disconnected**, so press **Reconnect** afterwards |
| 13 | Search one mailbox for a subject in the other | Nothing found |
| 14 | Send one message to two people, then run the check command with Tomex stopped | Shows whether Migadu counted 1 or 2 |
| 15 | Set `MAIL_DAILY_SEND=1` in `.env`, restart, and send twice | The second is stopped with a clear message, and its draft is kept. Take the line out afterwards |
| 16 | Remove the second mailbox under **Account**, then **Mailboxes**, and add it back | Its mail is still there |
| 17 | Sign out, use **Forgot password?** with the recovery key, sign in | Both mailboxes are there |
| 18 | Make a third mailbox, remove it, stop Tomex, then run the delete command below | It is gone from Migadu's website |

```bash
npm run personal -- delete name@tomexmail.com
```

This can't be undone. It asks you to type the address again, and only accepts one already removed in Tomex. Nobody can use the address in Tomex afterwards. The address you sign in with can't be removed or deleted this way.

**Stage B, from Vercel.** This needs separate approval, because it is a deployment. It checks only whether Migadu accepts sign-ins from there. **Do it before paying.**

**Pay the $19 only when** tests 1 to 9, 13 and 17 pass, and stage B does too.

For each failure, note the number, the time and the exact words. Leave out passwords and the API key.

## 8. Good to know

- Migadu deletes messages from Junk after 30 days and from Trash after 60.
- Its servers are in France, by its own account. That favours Frankfurt over Virginia for Tomex's website and database later.
- Refunds are possible within 14 days of paying.
- It doesn't promise that it will always be available. Keep a copy of important mail: **Account**, then **Storage**.
- Addresses are letters and numbers only. Migadu may treat what follows a `+` as part of the same mailbox.
- Later, online, the same settings go into Vercel's settings page, with `MAIL_API_TOKEN` marked sensitive.

## 9. Test results

**All of this ran on the build machine. None of it touched Migadu.**

| Check | Result |
| --- | --- |
| Server tests, 41 of them for real-mailbox accounts | 163 of 163 passed |
| Browser journeys, several accounts, and every screen at five sizes, light and dark | Passed |
| Browser steps for real-mailbox accounts, 17 of them | Passed. 16 of them also passed on PostgreSQL with the web app's limited login |
| The website and mail host as separate processes, with outages | 24 of 24 passed |

| You asked to verify | Result, against the stand-ins |
| --- | --- |
| Creating mailboxes | Passed: made, refused, taken, server error, no answer before and after the work was done, wrong key, slow password |
| Deleting mailboxes | Passed: only after removal and typed confirmation, with a refusal and a lost answer |
| Signing in to them | Passed, and a refused password stops all further tries for that mailbox |
| Reading over IMAP, sending over SMTP | Passed, with encrypted connections, outages and cut lines |
| Shared daily limit | Passed: two mailboxes sharing it, retries counted, and two messages after the last place at once |
| API key and mailbox passwords | Not found unencrypted in the database, logs or answers to the browser |

## Sources

[Pricing and limits](https://www.migadu.com/pricing/) · [API](https://www.migadu.com/api/) · [Drawbacks](https://www.migadu.com/procon/) · [Support](https://www.migadu.com/support/) · [Terms](https://www.migadu.com/terms/) · [Identities](https://www.migadu.com/guides/identities/) · [Automatic deletion](https://www.migadu.com/guides/autodelete/) · [Server settings](https://www.migadu.com/guides/thunderbird/)
