import type { ReactNode } from 'react';
import { Notice, useTitle } from '../ui.tsx';
import { PublicFooter, PublicHeader } from './landing.tsx';

function Page({ title, children }: { title: string; children: ReactNode }) {
  useTitle(title);
  return <><PublicHeader /><main className="legal stack"><h1>{title}</h1><Notice>This is a working draft that describes how the software behaves today. It needs a lawyer’s review before Tomex opens to the public.</Notice>{children}</main><PublicFooter /></>;
}

export const Terms = () => (
  <Page title="Terms of service">
    <h2>Your account</h2><p>You’re responsible for what is sent from your address and for keeping your password, recovery key and backup codes safe. You can have more than one account. Each stands on its own.</p>
    <h2>What isn’t allowed</h2><p>Don’t use Tomex to send bulk unsolicited mail, impersonate others, spread malware, harass people or break the law. Tomex may pause sending from an account, or suspend it, when its mail is reported or keeps coming back. A suspended account’s mail is kept.</p>
    <h2>Limits</h2><p>Accounts have storage and daily sending limits. New accounts can write to fewer people outside Tomex in their first week, because that is where spam usually comes from.</p>
    <h2>Getting back in</h2><p>A recovery email and two-step sign-in are optional. If you lose your password and recovery key and have no confirmed recovery email, nobody can open the account again, including Tomex.</p>
    <h2>Closing your account</h2><p>You can close your account at any time. Sign in within 30 days to keep it. After that your mail is erased, and your address is never given to anyone else.</p>
    <h2>Service status</h2><p>Tomex is in development. Mail to and from other providers may not be available, and the app says so where it matters.</p>
  </Page>
);
export const Privacy = () => (
  <Page title="Privacy policy">
    <h2>What Tomex stores</h2><p>Your name, address, recovery details, messages, attachments, labels and rules. For security, it also stores the network address and browser of each sign-in.</p>
    <h2>Who can read your mail</h2><p>You. The tools Tomex uses to handle abuse and delivery problems show account status and delivery records, never the contents of a mailbox. If you report a message, Tomex sees its sender and subject, and an excerpt only if you choose to include one. The people who run the servers could technically reach stored mail, as with any service that isn’t end-to-end encrypted.</p>
    <h2>Automated checks</h2><p>Incoming mail is scored for spam, sorted into Primary or Social, and your own rules are applied to it. Files are checked for viruses. Messages you send outside Tomex are checked for signs of spam. This happens on Tomex’s servers.</p>
    <h2>Several accounts</h2><p>Your browser keeps a separate sign-in for each account. Tomex doesn’t record that the accounts belong to one person, though each account’s security log holds the network address it was used from.</p>
    <h2>Images and tracking</h2><p>Remote images in messages are blocked until you load them, because loading one can tell the sender you opened their message.</p>
    <h2>How long it’s kept</h2><p>Messages in Trash and Junk are erased after 30 days. Each received message is also kept as it arrived, so you can download it, and that copy is erased with the message. A copy that contained a virus is erased after 30 days. The record of who you sent mail to and whether it was delivered is kept for 90 days, even if you delete the message, because it is how Tomex limits spam. In your sign-in history, network addresses are removed after 90 days and entries after a year. Closed accounts are erased 30 days after closing.</p>
  </Page>
);
