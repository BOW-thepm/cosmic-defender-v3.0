import { QueryClient, useQuery } from '@tanstack/react-query';

export class ApiError extends Error {
  status: number; code: string; field?: string;
  constructor(status: number, code: string, message: string, field?: string) {
    super(message); this.status = status; this.code = code; this.field = field;
  }
}

export async function api<T = any>(method: string, path: string, body?: unknown, opts: { keepalive?: boolean } = {}): Promise<T> {
  let res: Response;
  const isForm = body instanceof FormData;
  try {
    res = await fetch(`/api${path}`, {
      method, keepalive: opts.keepalive, headers: { 'x-tomex': '1', ...(body !== undefined && !isForm ? { 'content-type': 'application/json' } : {}) },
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
  if (e?.code === 'two_step_required') queryClient.invalidateQueries({ queryKey: ['me'] });
  throw new ApiError(res.status, e?.code ?? 'server', e?.message ?? 'Tomex is having trouble. Try again in a moment.', e?.field);
}
export const get = <T = any>(path: string) => api<T>('GET', path);
export const post = <T = any>(path: string, body: unknown = {}) => api<T>('POST', path, body);

export const queryClient = new QueryClient({
  defaultOptions: { queries: { staleTime: 5_000, retry: (n, err) => n < 2 && !(err instanceof ApiError && err.status >= 400 && err.status < 500) } },
});

export interface Person { name: string; address: string }
export interface Plan { id: string; name: string; storage_bytes: number; daily_send_limit: number; max_labels: number; max_rules: number; schedule_send: boolean; custom_accent: boolean; priority_support: boolean }
export interface Config { mailDomain: string; outbound: boolean; inbound: boolean; mailDelayed: boolean; directUploads: boolean; undoSeconds: number; maxAttachmentBytes: number; publicService: boolean; requireTwoStep: boolean; plans: Plan[] }
export interface Me {
  id: string; firstName: string; lastName: string; username: string; address: string; role: string; permissions: string[]; hasPhoto: boolean; photoVersion: string | null;
  signatureHtml: string; prefs: { theme?: 'system' | 'light' | 'dark'; accent?: string; loadImages?: boolean }; createdAt: string;
  recoveryEmail: string | null; recoveryEmailVerified: boolean; recoveryPhone: string | null; twoStep: boolean; twoStepNeeded: boolean; premiumInterest: boolean;
  storage: { used: number; limit: number }; plan: { id: string; name: string; scheduleSend: boolean; customAccent: boolean; maxLabels: number; maxRules: number };
}
export interface Summary {
  id: string; threadId: string; folder: string; from: Person; to: Person[]; subject: string; preview: string; date: string; sendAt: string | null;
  isRead: boolean; isStarred: boolean; isImportant: boolean; attachmentCount: number; labels: string[]; undelivered: boolean;
}
export type Scan = 'uploading' | 'pending' | 'clean' | 'infected' | 'failed' | 'not_scanned' | 'damaged';
export interface FileInfo { id: string; filename: string; contentType: string; size: number; inline: boolean; scan: Scan }
export interface Message extends Summary {
  cc: Person[]; bcc: Person[]; html: string; quotedHtml: string; hasRemoteImages: boolean; sizeBytes: number; auth: { spf: string; dkim: string; dmarc: string; verified?: string | null; trusted?: boolean } | null;
  attachments: FileInfo[]; deliveries: { recipient: string; status: string; detail: string; at: string }[];
  thread: { id: string; from: Person; preview: string; date: string; folder: string; isRead: boolean }[];
}
export interface Label { id: string; name: string; color: string; unread: number }
export interface Counts { folders: Record<string, { total: number; unread: number }>; starred: number; important: number; labels: Label[] }

export const configQuery = { queryKey: ['config'], queryFn: () => get<Config>('/config'), staleTime: 60_000, refetchInterval: 120_000 };
export const useConfig = () => useQuery(configQuery).data;
export const meQuery = {
  queryKey: ['me'], staleTime: 30_000,
  queryFn: () => get<Me>('/me').catch((e) => { if (e.status === 401) return null; throw e; }),
};
/** Only for screens behind the sign-in guard, where the account is known to be loaded. */
export const useMe = () => useQuery(meQuery).data!;
export const useCounts = () => useQuery({ queryKey: ['counts'], queryFn: () => get<Counts>('/mail/counts'), refetchInterval: 15_000 }).data;
export async function signOut() {
  await post('/auth/logout').catch(() => {});
  queryClient.clear();
  location.assign('/login');
}
