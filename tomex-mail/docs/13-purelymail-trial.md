# The Purelymail trial: setup and test checklist

> **Set aside.** Purelymail was dropped because its SMS code never arrived. Use [document 14, for Migadu](14-migadu.md).

Prepared on 25 December 2026. **Nothing here has been done yet.** Where this describes Purelymail, it comes from their own guides, linked at the end.

## Before you start

| You need | Notes |
| --- | --- |
| A mobile phone | For Purelymail's text message. Internet phone numbers often don't receive it |
| Node 22.18 or newer, and this branch, on your computer | `node --version` shows yours |
| A Gmail address and an Outlook address | To write to and from |
| No card | The trial is free. Choose **Start a free trial**, not **Pay $10 and sign up** |

### Which addresses to test with

| | `@purelymail.com` | `@tomexmail.com` |
| --- | --- | --- |
| DNS changes | None | Seven records. **Needs your approval first** |
| Sending allowance | Very low | Higher |
| Purelymail's view | "Highly discouraged", and being restricted | Recommended |
| Can Tomex make addresses there? | **Not known.** Their guide doesn't say. Part 3 tells you | Yes, once the DNS records pass |

Start with `@purelymail.com`, because it changes nothing. If Purelymail refuses, or its low limits get in the way, move to part 6.

## 1. Make the Purelymail account

1. Open https://purelymail.com/signup.
2. Choose a username and a long password for the **admin user**. This is not one of your two test mailboxes, so pick a name you won't want in Tomex. Save the password in a password manager.
3. Choose **Start a free trial**. The page works for about 3 minutes. Keep it open, then enter your phone number and the code.
4. Sign in at https://purelymail.com/manage/login.
5. Turn on two-step sign-in for the admin user. This login controls everything.
6. Open **Settings**, then **API Key**, and make a key. Go straight to part 2 with it.

Leave **Sending Restrictions** as it is for now. Tomex already sends each message with its own mailbox's sign-in.

## 2. Enter the key safely

The API key controls your whole Purelymail account: every mailbox, deletion and billing.

1. In the `tomex-mail` folder, make a text file called exactly `.env`.
2. Put in these two lines, and paste your key after the first `=`, with no spaces or quotes:

```
MAIL_API_TOKEN=
MAIL_DOMAIN=purelymail.com
```

3. On a Mac or Linux, let only your own user read it:

```bash
chmod 600 .env
```

- **Never** paste the key into a chat, an email or a screenshot. I don't need to see it.
- Git ignores `.env`, so it can't be committed by accident.
- If it leaks, make a new key on the same Settings page and put that one in the file.

| Setting | For the trial | What it is |
| --- | --- | --- |
| `MAIL_API_TOKEN` | **Required** | The API key |
| `MAIL_DOMAIN` | **Required** | What addresses end in |
| `AUTH_RESULTS_SERVER` | Leave out | Only if test 11 below fails |
| `IMAP_HOST`, `SMTP_HOST` and their ports | Leave out | Already Purelymail's: `imap.purelymail.com` 993 and `smtp.purelymail.com` 465 |

Your mailbox passwords aren't in this list. Tomex makes them, encrypts them and never shows them.

## 3. Check the setup

```bash
npm install
```
```bash
npm run personal -- check
```

This changes nothing. Each line says **OK** or **PROBLEM**, with what to do.

- "Your account can use purelymail.com" is **OK**: go on.
- It is a **PROBLEM**: Purelymail doesn't offer that domain to your account. Go to part 6.

## 4. Make two test mailboxes

```bash
npm run personal
```

1. It prints a link ending in `/register#invite=…`. Open it. **It makes one account and works for 7 days.** Opening `http://localhost:4000/register` without it only says that an invitation is needed.
2. Choose the first address, such as `yournametest1`, and a password. Letters and numbers only.
3. Wait for "is ready". That means Purelymail made the mailbox and Tomex signed in to it.
4. **Save the recovery key.** Without it, a forgotten password can't be recovered.
5. In the inbox, open the account menu at the bottom left, then **Add mailbox**, and make the second address, such as `yournametest2`.
6. On Purelymail's website, open **Users**. Both should be there.

If Tomex says "The mail server wouldn't create this address", try a longer name first, because short ones may be taken. If it happens again, go to part 6.

If it says "isn't ready yet", wait a minute and press **Create account** again with the same address.

**You don't need another invitation for your own mailboxes.** To let somebody else have an account, stop Tomex with Ctrl and C, then:

```bash
npm run personal -- invite
```

## 5. Test with real email

Send only a few messages, because the trial's allowance is small. Use a new subject each time. A first message **to** you can take 1 to 15 minutes, because Purelymail makes unknown senders try twice.

| # | Do this | It passes when |
| --- | --- | --- |
| 1 | Switch between the two mailboxes, several times | Never asks for a password |
| 2 | Write from the first to the second, and answer | Both arrive |
| 3 | Write from the first to **Gmail** | Arrives. Note whether it is in Inbox or Spam |
| 4 | In Gmail, open it, then **Show original** | SPF, DKIM and DMARC each say PASS |
| 5 | Answer from Gmail | Arrives in the first mailbox, in the same conversation, and **not** in the second |
| 6 | Write from the second to **Outlook** | Arrives. Look in Junk too |
| 7 | Answer from Outlook | Arrives in the second mailbox only |
| 8 | Write a new message from Gmail and one from Outlook, not as answers | Both arrive within 20 minutes |
| 9 | Look at the sender's address in Gmail and Outlook | Always the mailbox you sent from |
| 10 | Send a small PDF each way | Both open. Tomex says "Not checked for viruses" |
| 11 | In Tomex, open a message from Gmail, then **Show details** | The sender checks are listed as passed. If every message says "couldn't confirm who sent this", tell me: it is one setting |
| 12 | Write to an address that doesn't exist, such as a misspelling of your own Gmail | A failure notice arrives. It can take an hour |
| 13 | Star, archive and delete here, then look at https://inbox.purelymail.com | The same there. To sign in there, set a password for that mailbox under **Users** on Purelymail's admin site. Their guide says this doesn't affect programs already connected. If Tomex shows **Disconnected**, press **Reconnect** |
| 14 | Mark a message as junk | It moves to Junk in both places |
| 15 | Search in one mailbox for a subject from the other | Nothing found |
| 16 | Sign out, use **Forgot password?** with the recovery key, and sign in | Both mailboxes are there |
| 17 | Remove the second mailbox under **Account**, then **Mailboxes**, and add it back | Its mail is still there |
| 18 | Ask for a code from a website you use | Arrives within 20 minutes |

**Please note for each failure:** the number, the time, the exact words on the screen, and whether it was Gmail or Outlook. Leave out passwords, codes and the API key.

**Go on to the real domain only when 1 to 9, 15 and 16 pass.** A Spam or Junk result in tests 3 or 6 on `@purelymail.com` doesn't predict how your own domain will do.

## 6. Testing with `@tomexmail.com`

**This needs DNS changes, so it waits for your approval.** Nothing has been changed.

1. On Purelymail, open **Domains**, then **Add new domain**, and enter `tomexmail.com`. It shows an ownership value made only for you.
2. In Cloudflare, where the domain's DNS is, add:

| # | Type | Name | Value | Purelymail calls it |
| --- | --- | --- | --- | --- |
| 1 | TXT | `@` | `purelymail_ownership_proof=…` copied from their page | Required |
| 2 | MX, priority 50 | `@` | `mailserver.purelymail.com` | Required |
| 3 | TXT | `@` | `v=spf1 include:_spf.purelymail.com ~all` | Required |
| 4 | CNAME | `purelymail1._domainkey` | `key1.dkimroot.purelymail.com` | Recommended |
| 5 | CNAME | `purelymail2._domainkey` | `key2.dkimroot.purelymail.com` | Recommended |
| 6 | CNAME | `purelymail3._domainkey` | `key3.dkimroot.purelymail.com` | Recommended |
| 7 | CNAME | `_dmarc` | `dmarcroot.purelymail.com` | Recommended |

- **Add all seven.** 4 to 7 prove your mail is genuine, which Gmail and Outlook look for.
- **Set 4 to 7 to "DNS only", the grey cloud.** With the orange cloud they don't work.
- Before adding, look for existing MX or `v=spf1` records, and leave Cloudflare's own Email Routing off. There were none when I last looked. A domain must have only one `v=spf1` record.
- No record for the website is needed. Tomex still runs on your computer.

3. Back on Purelymail, press **Check DNS records**, and when they pass, **press Save**. Without Save, sending fails.
4. In `.env`, change the second line to `MAIL_DOMAIN=tomexmail.com`, then run the check again:

```bash
npm run personal -- check
```

5. Repeat parts 4 and 5. Tomex keeps each domain's data apart, so this starts with a new account and the trial one isn't touched.

Their guide doesn't say whether a free trial can add its own domain. If it can't, activating costs at least $10. **Stop there and tell me. Don't pay yet**, because we still have to check that Purelymail accepts connections from Vercel.

## 7. After the trial

- Stop Tomex with Ctrl and C.
- Test mailboxes are deleted on Purelymail's **Users** page, and the account under **Settings**. Deleting is immediate and can't be undone.
- Tomex's local copy is in `tomex-mail/.data/`.

## 8. Later, online

Not now, but so that the settings are known. Production refuses to start without the first four:

| Setting | Value |
| --- | --- |
| `APP_SECRET`, `INTERNAL_SECRET` | Two different random values: `openssl rand -hex 32` |
| `DATABASE_URL` | The database, with the web app's limited login |
| `MAIL_DOMAIN` | `tomexmail.com` |
| `TOMEX_MODE` | `personal` |
| `APP_ORIGIN` | `https://tomexmail.com` |
| `MAIL_API_TOKEN` | The API key, entered in Vercel's own settings page and marked sensitive |

Invitations are then made from your computer, never from the website. This needs the operator's database login as `DATABASE_URL`, and the same `APP_ORIGIN`, on your computer:

```bash
npm run ops -- invite --by "Your name" --reason "My own account"
```

## Sources

[Quickstart](https://support.purelymail.com/support/solutions/articles/159000406775) · [Signing up and text messages](https://support.purelymail.com/support/solutions/articles/159000437356) · [Trial and refunds](https://support.purelymail.com/support/solutions/articles/159000437395) · [Shared domains](https://support.purelymail.com/support/solutions/articles/159000437373) · [DNS records](https://support.purelymail.com/support/solutions/articles/159000360245) · [API key and settings](https://support.purelymail.com/support/solutions/articles/159000437396) · [Delayed messages](https://support.purelymail.com/support/solutions/articles/159000437422) · [API](https://news.purelymail.com/api/index.html)
