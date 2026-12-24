import { config } from '../config.ts';

export interface Address { name: string; address: string }

const EMAIL = /^[^\s@<>()[\]\\,;:"]{1,64}@(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/i;
export const isEmail = (value: string) => value.length <= 254 && EMAIL.test(value);

/** Matches the username rules shown at sign-up. */
export const USERNAME = /^[a-z][a-z0-9]*(?:[._-][a-z0-9]+)*$/;
export const usernameKey = (username: string) => username.toLowerCase().replace(/[._-]/g, '');

/** For one of our own addresses, the key that identifies its mailbox ("Abra.ham+shop@" → "abraham"). */
export function localKey(address: string): string | null {
  const at = address.lastIndexOf('@');
  if (address.slice(at + 1).toLowerCase() !== config.mailDomain) return null;
  return usernameKey(address.slice(0, at).split('+')[0]!);
}
export const addressOf = (username: string) => `${username}@${config.mailDomain}`;

const RESERVED = new Set(`
abuse accounts admin administrator alerts api app auth autoconfig autodiscover billing bounce bounces careers ceo cert
compliance contact copyright customercare customerservice dev developer dkim dmarc dns donotreply email enquiries ftp
founder finance fraud hello help helpdesk hostmaster hr imap info investor invoice invoices it jobs legal listserv
login mail mailbox mailer mailerdaemon marketing media moderator mx mx1 mx2 network news newsletter noc noreply notifications
notify nobody office official operator operators owner password payments phishing pop pop3 postmaster premium press privacy
recovery register registration reply root sales security service signin signup smtp spam staff status subscribe
support sysadmin system team test tls tomex tomexmail tomexsecurity tomexsupport trust undisclosedrecipients unsubscribe
updates usenet uucp verify verification webmail webmaster www
`.trim().split(/\s+/));

/** Names Tomex writes from or answers itself. A person holding one could pose as the service, so even administrators can't assign them. */
const SYSTEM = new Set(['security', 'hello', 'mailerdaemon', 'noreply', 'donotreply', 'root', 'undisclosedrecipients', 'postmaster', 'abuse', 'hostmaster', 'dmarc']);
export const isSystemName = (username: string) => SYSTEM.has(usernameKey(username)) || usernameKey(username).startsWith('tomex');

export function isReserved(username: string): boolean {
  const key = usernameKey(username);
  return RESERVED.has(key) || key.startsWith('tomex') || /^(admin|support|security|noreply)\d*$/.test(key);
}
