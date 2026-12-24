import type { ReactNode } from 'react';
import { Notice, useTitle } from '../ui.tsx';
import { PublicFooter, PublicHeader } from './landing.tsx';

function Page({ title, children }: { title: string; children: ReactNode }) {
  useTitle(title);
  return <><PublicHeader /><main className="legal stack"><h1>{title}</h1><Notice>This is a working draft that describes how the software behaves today. It needs a lawyer’s review before Tomex opens to the public.</Notice>{children}</main><PublicFooter /></>;
}

export const Terms = () => (
  <Page title="Terms of service">
    <h2>Your account</h2><p>You’re responsible for what is sent from your address and for keeping your password and recovery key safe. One person or organisation holds each address.</p>
    <h2>What isn’t allowed</h2><p>Don’t use Tomex to send bulk unsolicited mail, impersonate others, spread malware, harass people or break the law. Accounts that do may be suspended, and the reason is recorded.</p>
    <h2>Limits</h2><p>Each plan has storage and daily sending limits, shown under Account. New accounts have a lower sending limit for their first day.</p>
    <h2>Closing your account</h2><p>You can close your account at any time. Sign in within 30 days to keep it. After that your mail is erased, and your address is never given to anyone else.</p>
    <h2>Service status</h2><p>Tomex is in development. Mail to and from other providers may not be available, and the app says so where it matters.</p>
  </Page>
);
export const Privacy = () => (
  <Page title="Privacy policy">
    <h2>What Tomex stores</h2><p>Your name, address, recovery details, messages, attachments, labels and rules. For security, it also stores the network address and browser of each sign-in.</p>
    <h2>Who can read your mail</h2><p>The staff control panel shows account details and delivery records, never the contents of a mailbox. If you report a message, staff see its sender and subject, and an excerpt only if you choose to include one.</p>
    <h2>Automated checks</h2><p>Incoming mail is scored for spam and your own rules are applied to it. This happens on Tomex’s servers.</p>
    <h2>Images and tracking</h2><p>Remote images in messages are blocked until you load them, because loading one can tell the sender you opened their message.</p>
    <h2>How long it’s kept</h2><p>Messages in Trash and Spam are erased after 30 days. Closed accounts are erased 30 days after closing.</p>
  </Page>
);
