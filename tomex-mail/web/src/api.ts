import { QueryClient, useQuery } from '@tanstack/react-query';
import { accountKey } from './session.ts';

export class ApiError extends Error {
  status: number; code: string; field?: string;
  constructor(status: number, code: string, message: string, field?: string) {
    super(message); this.status = status; this.code = code; this.field = field;
  }
}

export async function api<T = any>(method: string, path: string, body?: unknown, opts: { keepalive?: boolean; headers?: Record<string, string> } = {}): Promise<T> {
  let res: Response;
  const isForm = body instanceof FormData;
  try {
    res = await fetch(`/api${path}`, {
      method, keepalive: opts.keepalive, headers: { 'x-tomex': '1', ...opts.headers, ...(accountKey ? { 'x-tomex-account': accountKey } : {}), ...(body !== undefined && !isForm ? { 'content-type': 'application/json' } : {}) },
      body: body === undefined ? undefined : isForm ? body : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, 'offline', "Tomex can't be reached. Check your connection and try again.");
  }
  const data = await res.json().catch(() => null);
  if (res.ok) return data as T;
  const e = data?.error;
  // A session that ended elsewhere: let the route guards take the person to sign in.
  if (res.status === 401 && e?.code === 'signed_out' && path !== '/me') queryClient.setQueryData(['me'], null);
  throw new ApiError(res.status, e?.code ?? 'server', e?.message ?? 'Tomex is having trouble. Try again in a moment.', e?.field);
}
export const get = <T = any>(path: string) => api<T>('GET', path);
export const post = <T = any>(path: string, body: unknown = {}) => api<T>('POST', path, body);

/** A new mailbox can take the mail server a few minutes. Asks again by itself for that one reason, and gives up after about five. */
export async function patiently<T>(work: () => Promise<T>, waiting: () => void): Promise<T> {
  for (let left = 6; ; left--) {
    try { return await work(); } catch (err) { if (!(err instanceof ApiError && err.code === 'settling') || !left) throw err; }
    waiting();
    await new Promise((r) => setTimeout(r, 15_000));
  }
}

export const queryClient = new QueryClient({
  defaultOptions: { queries: { staleTime: 5_000, retry: (n, err) => n < 2 && !(err instanceof ApiError && err.status >= 400 && err.status < 500) } },
});

export interface Person { name: string; address: string }
export interface Config { mailDomain: string; outbound: boolean; inbound: boolean; mailDelayed: boolean; directUploads: boolean; undoSeconds: number; maxAttachmentBytes: number; registrationOpen: boolean; inviteOnly: boolean;
  /** Set when one sign-in covers several mailboxes, each of them a real one. */
  personal: { virusChecks: boolean } | null;
}
export interface MailboxState { status: 'ok' | 'sign_in' | 'unreachable'; problem: string; importing: boolean; syncedAt: string | null }
export interface AccountHere { key: string; address: string; firstName: string; lastName: string; status?: MailboxState['status'] }
export interface Me {
  id: string; key: string; firstName: string; lastName: string; username: string; address: string; hasPhoto: boolean; photoVersion: string | null;
  signatureHtml: string; prefs: { theme?: 'system' | 'light' | 'dark'; accent?: string; loadImages?: boolean }; createdAt: string;
  recoveryEmail: string | null; recoveryEmailVerified: boolean; twoStep: boolean; twoStepOffAt: string | null; backupCodesLeft: number;
  sendingPausedUntil: string | null;
  mailbox: MailboxState | null;
  storage: { used: number; limit: number }; limits: { labels: number; rules: number };
}
export interface Summary {
  id: string; threadId: string; folder: string; from: Person; to: Person[]; subject: string; preview: string; date: string; sendAt: string | null;
  isRead: boolean; isStarred: boolean; isImportant: boolean; attachmentCount: number; labels: string[]; category: 'primary' | 'social'; undelivered: boolean;
}
export type Scan = 'uploading' | 'pending' | 'clean' | 'infected' | 'failed' | 'not_scanned' | 'damaged' | 'blocked';
export interface FileInfo { id: string; filename: string; contentType: string; size: number; inline: boolean; scan: Scan; note?: string }
export interface Message extends Summary {
  cc: Person[]; bcc: Person[]; replyTo: Person[]; html: string; quotedHtml: string; hasRemoteImages: boolean; sizeBytes: number; auth: { spf: string; dkim: string; dmarc: string; verified?: string | null; trusted?: boolean } | null;
  sendProblem: string; attachments: FileInfo[]; deliveries: { recipient: string; status: string; detail: string; at: string }[];
  thread: { id: string; from: Person; preview: string; date: string; folder: string; isRead: boolean }[];
}
export interface Label { id: string; name: string; color: string; unread: number }
export interface Counts { folders: Record<string, { total: number; unread: number }>; starred: number; important: number; socialUnread: number; labels: Label[] }

export const configQuery = { queryKey: ['config'], queryFn: () => get<Config>('/config'), staleTime: 60_000, refetchInterval: 120_000 };
export const useConfig = () => useQuery(configQuery).data;
export const meQuery = {
  queryKey: ['me'], staleTime: 30_000,
  queryFn: () => get<Me>('/me').catch((e) => { if (e.status === 401) return null; throw e; }),
};
/** Only for screens behind the sign-in guard, where the account is known to be loaded. */
export const useMe = () => useQuery(meQuery).data!;
export const useCounts = () => useQuery({ queryKey: ['counts'], queryFn: () => get<Counts>('/mail/counts'), refetchInterval: 15_000 }).data;
/** The accounts signed in on this browser. */
export const accountsQuery = { queryKey: ['accounts'], queryFn: () => get<AccountHere[]>('/auth/accounts'), staleTime: 10_000 };
/** The sign-in page then offers any other account that is still signed in here. */
export async function signOut(all = false) {
  await post(all ? '/auth/logout-all' : '/auth/logout').catch(() => {});
  queryClient.clear();
  location.assign('/login');
}
