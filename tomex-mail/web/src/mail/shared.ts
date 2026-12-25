import { useInfiniteQuery, useMutation, useQueryClient, type InfiniteData } from '@tanstack/react-query';
import { Archive, Bookmark, Clock, Club, FileText, Flag, Mail, Send, Star, Trash2, type LucideIcon } from 'lucide-react';
import { useLocation, useNavigate, useParams, useSearchParams } from 'react-router';
import { get, post, useConfig, useCounts, type Message, type Person, type Summary } from '../api.ts';
import { plural } from '../format.ts';
import { syncSoon } from '../sync.ts';
import { useToast } from '../ui.tsx';

export const BOXES: { id: string; name: string; icon: LucideIcon; about: string }[] = [
  { id: 'inbox', name: 'Inbox', icon: Mail, about: 'Your messages' }, { id: 'sent', name: 'Sent', icon: Send, about: 'Messages you’ve sent' },
  { id: 'drafts', name: 'Drafts', icon: FileText, about: 'Messages you haven’t finished' }, { id: 'starred', name: 'Starred', icon: Star, about: 'Messages you’ve starred' },
  { id: 'important', name: 'Important', icon: Bookmark, about: 'Messages marked important' }, { id: 'social', name: 'Social', icon: Club, about: 'Also in your Inbox' },
  { id: 'outbox', name: 'Outbox', icon: Clock, about: 'Waiting to go' }, { id: 'archive', name: 'Archive', icon: Archive, about: 'Messages you’re done with' },
  { id: 'spam', name: 'Junk / Spam', icon: Flag, about: 'Erased after 30 days' }, { id: 'trash', name: 'Trash', icon: Trash2, about: 'Erased after 30 days' },
];
export const LABEL_COLORS = ['ink', 'sky', 'sea', 'leaf', 'marigold', 'brick', 'rose', 'plum'];
export const labelColor = (c: string) => `var(--l-${c})`;

/** The open mailbox, message and draft all live in the URL, so back, reload and links behave. */
export function useBox() {
  const { box = 'inbox', id } = useParams();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const location = useLocation();
  const counts = useCounts();
  const personal = Boolean(useConfig()?.personal);
  const labelId = box.startsWith('label-') ? box.slice(6) : undefined;
  const q = params.get('q') ?? '';
  const filter = params.get('filter') ?? '';
  const tab = box === 'inbox' && ['primary', 'social'].includes(params.get('tab') ?? '') ? params.get('tab')! : '';
  const compose = params.get('compose');
  const query = new URLSearchParams();
  if (labelId) query.set('label', labelId);
  else if (box === 'search') query.set('q', q);
  else if (box === 'starred' || box === 'important') query.set('view', box);
  else { query.set('folder', box === 'social' ? 'inbox' : box); if (box === 'social' || tab) query.set('view', tab || 'social'); }
  if (filter) query.set(filter, '1');
  const keep = (drop: string[] = []) => { const p = new URLSearchParams(params); drop.forEach((d) => p.delete(d)); const s = p.toString(); return s ? `?${s}` : ''; };
  return {
    box, id, q, filter, tab, compose, labelId, query: query.toString(),
    name: labelId ? counts?.labels.find((l) => l.id === labelId)?.name ?? 'Label' : box === 'search' ? 'Search' : BOXES.find((b) => b.id === box)?.name ?? 'Mail',
    about: labelId ? 'Messages with this label' : box === 'search' ? (q ? `Results for “${q}”` : 'Every folder except Junk and Trash')  : personal && (box === 'spam' || box === 'trash') ? 'Kept until you empty it' : BOXES.find((b) => b.id === box)?.about ?? '',
    open: (messageId: string) => navigate(`/mail/${box}/${messageId}${keep()}`, { replace: Boolean(id) }),
    close: () => navigate(`/mail/${box}${keep()}`),
    /** Where a folder link goes: the draft being written comes along. */
    folder: (to: string) => `/mail/${to}${compose ? `?compose=${compose}` : ''}`,
    /** Closes the open message and edits it as a draft. */
    rewrite: (draftId: string) => navigate(`/mail/${box}?compose=${draftId}`),
    write: (draftId: string) => { const p = new URLSearchParams(params); p.set('compose', draftId); navigate(`${location.pathname}?${p}`, { replace: Boolean(compose) }); },
    stopWriting: () => navigate(`${location.pathname}${keep(['compose'])}`, { replace: true }),
    setTab: (t: string) => { const p = new URLSearchParams(params); if (t) p.set('tab', t); else p.delete('tab'); const s = p.toString(); navigate(`/mail/inbox${s && `?${s}`}`); },
    setFilter: (f: string) => { const p = new URLSearchParams(params); if (f) p.set('filter', f); else p.delete('filter'); navigate(`/mail/${box}?${p}`, { replace: true }); },
  };
}

interface Page { items: Summary[]; nextCursor: string | null }
export const useList = (query: string, enabled = true) => useInfiniteQuery({
  queryKey: ['list', query], enabled, initialPageParam: '', refetchInterval: 15_000,
  queryFn: ({ pageParam }) => get<Page>(`/mail/messages?${query}${pageParam && `&cursor=${encodeURIComponent(pageParam)}`}`),
  getNextPageParam: (last) => last.nextCursor ?? undefined,
});

export type Action = 'read' | 'unread' | 'star' | 'unstar' | 'important' | 'unimportant' | 'archive' | 'inbox' | 'trash' | 'spam' | 'not_spam' | 'restore' | 'label' | 'unlabel' | 'delete' | 'social' | 'primary';
const PATCH: Partial<Record<Action, Partial<Summary>>> = {
  read: { isRead: true }, unread: { isRead: false }, star: { isStarred: true }, unstar: { isStarred: false }, important: { isImportant: true }, unimportant: { isImportant: false }, social: { category: 'social' }, primary: { category: 'primary' },
};
const MOVED: Partial<Record<Action, string>> = { archive: 'archived', trash: 'moved to Trash', spam: 'moved to Junk', inbox: 'moved to Inbox', not_spam: 'moved to Inbox', restore: 'restored', delete: 'deleted for good' };

/** Applies an action at once in the interface, then on the server. Moves offer Undo; failures roll back. */
export function useAct() {
  const client = useQueryClient();
  const toast = useToast();
  const refresh = () => { client.invalidateQueries({ queryKey: ['list'] }); client.invalidateQueries({ queryKey: ['counts'] }); client.invalidateQueries({ queryKey: ['message'] }); client.invalidateQueries({ queryKey: ['me'] }); };
  const mutation = useMutation({
    mutationFn: (v: { ids: string[]; action: Action; labelId?: string }) => post<{ changed: string[] }>('/mail/act', v),
    onMutate: async ({ ids, action, labelId }) => {
      await client.cancelQueries({ queryKey: ['list'] });
      const before = client.getQueriesData<InfiniteData<Page>>({ queryKey: ['list'] });
      const hit = new Set(ids);
      const change = (m: Summary): Summary => ({
        ...m, ...PATCH[action],
        ...(action === 'label' ? { labels: [...new Set([...m.labels, labelId!])] } : action === 'unlabel' ? { labels: m.labels.filter((l) => l !== labelId) } : {}),
      });
      client.setQueriesData<InfiniteData<Page>>({ queryKey: ['list'] }, (data) => data && {
        ...data, pages: data.pages.map((p) => ({ ...p, items: MOVED[action] ? p.items.filter((m) => !hit.has(m.id)) : p.items.map((m) => (hit.has(m.id) ? change(m) : m)) })),
      });
      if (!MOVED[action]) for (const id of ids) client.setQueryData<Message>(['message', id], (m) => m && ({ ...m, ...change(m) }));
      return { before };
    },
    onError: (e, _v, ctx) => { ctx?.before.forEach(([key, data]) => client.setQueryData(key, data)); toast(e.message); },
    onSuccess: ({ changed }, { action }) => {
      if (action === 'social' || action === 'primary') {
        if (changed.length) toast(`Moved to ${action === 'social' ? 'Social' : 'Primary'}. New mail from ${changed.length === 1 ? 'this sender' : 'these senders'} will go there too`, { label: 'Undo', run: () => mutation.mutate({ ids: changed, action: action === 'social' ? 'primary' : 'social' }) });
        return;
      }
      if (!MOVED[action] || !changed.length) return;
      toast(`${plural(changed.length, 'message')} ${MOVED[action]}`, ['delete', 'restore'].includes(action) ? undefined : { label: 'Undo', run: () => mutation.mutate({ ids: changed, action: 'restore' }) });
    },
    onSettled: () => { refresh(); syncSoon(); },
  });
  return { act: (ids: string[], action: Action, labelId?: string) => { if (ids.length) mutation.mutate({ ids, action, labelId }); }, refresh };
}

export function useStartDraft() {
  const { write } = useBox();
  const toast = useToast();
  const client = useQueryClient();
  return async (mode: 'new' | 'reply' | 'reply_all' | 'forward' = 'new', sourceId?: string, to?: Person[]) => {
    try {
      const { id, leftOut } = await post<{ id: string; leftOut?: string[] }>('/mail/drafts', { mode, sourceId, to });
      if (leftOut?.length) toast(`Not forwarded, because ${leftOut.length === 1 ? 'it isn’t' : 'they aren’t'} safe to pass on or too large: ${leftOut.join(', ')}`);
      client.invalidateQueries({ queryKey: ['counts'] });
      write(id);
    } catch (e) { toast((e as Error).message); }
  };
}
