/**
 * Which account this tab belongs to. It is the first part of the address, /u/<key>/, and never changes while the page is open.
 * Every request carries it, and changing account loads a new page, so nothing from one account is left in memory for the next.
 */
export const accountKey = location.pathname.match(/^\/u\/([0-9a-f]{12})(?=\/|$)/)?.[1] ?? '';
export const accountBase = accountKey ? `/u/${accountKey}` : '/';
export const inAccount = (key: string, path = '/mail/inbox') => `/u/${key}${path}`;
/** Pictures can't send headers, so their address says which account is asking. */
export const accountUrl = (path: string) => `/api${path}${path.includes('?') ? '&' : '?'}a=${accountKey}`;

/** Things kept in this browser for this account only. */
const name = (what: string) => `tomex-${what}${accountKey && `-${accountKey}`}`;
export function recall(what: string): string | null { try { return localStorage.getItem(name(what)); } catch { return null; } }
export function keep(what: string, value: string) { try { localStorage.setItem(name(what), value); } catch { /* storage can be blocked */ } }
