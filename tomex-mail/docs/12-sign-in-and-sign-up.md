# Sign-in, sign-up and mailboxes

> **The provider is now Migadu.** The screens, invitations and rules below still apply. What changed is how a mailbox is made, the passwords and the test numbers: see [document 14](14-migadu.md).

Finished on 25 December 2026. Nothing was bought, deployed or changed in DNS.

**No real mailbox has been made at Purelymail yet, and no real email sent.** That needs a Purelymail account and its API key. Everything below was tested against stand-ins on the build machine: Dovecot for mail, and a copy of Purelymail's mailbox-making interface written from [its published description](https://news.purelymail.com/api/index.html).

## 1. What people see

| Screen | What is on it |
| --- | --- |
| `tomexmail.com` | Sign-in: email address, password, **Sign in**, **Forgot password?**, **Create account**. Someone already signed in goes to their inbox |
| Create account | New email address with `@tomexmail.com` beside it, password, confirm password, **Create account**, and a link to sign in |
| After signing up, once | "Your address is ready", and the recovery key |
| The mail app | As before |

The landing, terms and privacy pages are gone, and so are the setup code, name, username and recovery email questions. A name can be added later under **Account, then Profile**. Until then mail goes out under the part before the @.

**The recovery key page was kept.** It is the only way back in after a forgotten password, so taking it out would remove a protection.

## 2. How an address becomes a real mailbox

*Written for Purelymail. With Migadu there is one random password for each mailbox and no app password.*

Purelymail does support this, with an API key.

1. Tomex checks the address and password, and holds the address so that nobody else can take it at the same moment.
2. It asks Purelymail to make the mailbox, with a random password that nobody ever sees.
3. It asks for an app password, then signs in with it to test both reading and sending.
4. **Only then** does the account exist, and only then does the screen say the address is ready.

If anything stops on the way, the person is told the address isn't ready and to try again. Trying again finishes the same mailbox. If the address turns out to belong to somebody else at Purelymail, it is refused as taken.

The Tomex password is never sent to Purelymail. The app password is encrypted, tied to its mailbox and never shown.

**Usernames are letters and numbers only.** Purelymail ignores dots and treats anything after `-`, `_` or `+` as part of the same mailbox, so `a.b` and `ab` would be one inbox.

## 3. The API key

[Plan 10](10-purelymail-plan.md) said Tomex would never ask for this key. Making mailboxes from the sign-up page changes that, because Purelymail has no other way to do it.

**The key controls your whole Purelymail account:** every mailbox, deletion, and what is billed. Purelymail describes no smaller kind of key. So:

- It lives only in the server's settings. It is never in the browser, the database or a log.
- Tomex uses it to make mailboxes and app passwords, to take its own app passwords back, and to check whether an address exists. It has no code to delete a mailbox or change its password.
- You can take it out once you have your addresses. Mail keeps working. Signing up, adding addresses and reconnecting a refused mailbox stop until it is back.

## 4. Who can sign up

**Only someone with an invitation link.** There is no setting that opens sign-up to everyone.

- Each link makes **one** account, works for 7 days, and stops working once used. A try that fails doesn't use it up.
- Without a working link there is no sign-up form, no account, no request to Purelymail, and no way to ask which addresses exist.
- Links are made from your computer: `npm run personal` prints the first one, and `npm run personal -- invite` makes another. Online it is `npm run ops -- invite`. Nothing about invitations is in the inbox or settings.
- The website can't make them. Its database login isn't allowed to, so somebody who breaks into an account can't invite others.
- Tomex keeps only a fingerprint of each link. Unused ones can be stopped with `npm run ops -- withdraw-invitations`.
- Your own extra mailboxes need no invitation.

The cap of 100 new addresses a day, the limits for each network, and the small background sum that slows down robots all remain.

## 5. Several mailboxes

- The address you signed up with signs you in and can't be removed.
- **Add mailbox** makes another address the same way. You switch without a password.
- **Remove** takes it out of Tomex. Its mail stays, nobody else can have the address, and you can add it back.
- **Reconnect** needs no password.
- Several people can each have an account. None can reach another's mailboxes.

A mailbox made by hand on Purelymail's website can't be connected any more, because there is no box to type its password in. Make addresses in Tomex.

## 6. Test results

| Check | Result |
| --- | --- |
| Server tests, 39 of them for this kind of account | 161 of 161 passed |
| Browser journeys, several accounts, and every screen at five sizes, light and dark | Passed |
| Browser steps for real-mailbox accounts, 16 of them | Passed on the built-in database, and on PostgreSQL with the web app's limited login |
| The website and mail host as separate processes, with outages | 24 of 24 passed |
| The API key in database dumps, logs or answers to the browser | Not found |

| You asked to test | Result, on this machine |
| --- | --- |
| New account registration | Passed |
| Invitations | Passed: missing, made up, expired, withdrawn, already used, and one link used three times at the same moment |
| Duplicate addresses | Passed: taken in Tomex, taken at the provider, and two people at the same moment |
| Password validation | Passed: too short, common, contains the address, doesn't match |
| Sign-in and sign-out | Passed, with guessing stopped |
| Password recovery | Passed with the recovery key, which then stops working |
| Mailbox provisioning | Passed: made, refused, no answer before and after the work was done, and mail server down |
| Account switching and isolation | Passed, between one person's mailboxes and between two people |
| Real email | **Not tested.** Messages went only between mailboxes on this machine |

## 7. Try it with Purelymail

Set aside. Use [the Migadu guide](14-migadu.md).

## 8. Limits to know

- **Lose both the password and the recovery key and Tomex can't let you in.** Recovery by email isn't available for these accounts yet.
- An account can't be closed from inside Tomex. Mailboxes are deleted on Purelymail's website.
- Making an address takes a few seconds, and up to a minute if Purelymail is slow.
- The wording Purelymail uses to refuse an address isn't published, so Tomex checks whether the address exists instead of trusting the message.
- If people beyond your own circle are ever invited, the site needs real terms and a privacy policy written with legal advice. The drafts were removed along with the public pages.
- The limits in [document 11, section 5](11-personal-build.md#5-limits-to-know) still apply, including virus scanning on Vercel.
- No outside security audit has been done.
