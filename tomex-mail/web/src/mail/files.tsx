import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Download, LoaderCircle, Lock, ShieldAlert } from 'lucide-react';
import { api, ApiError, get, post, type Config, type FileInfo, type Scan } from '../api.ts';
import { bytes } from '../format.ts';
import { accountUrl } from '../session.ts';
import { Button, Dialog } from '../ui.tsx';

/** What each check result means to the person looking at the file. */
export const SCAN: Record<Scan, { label: string; tone: '' | 'good' | 'warn' | 'bad'; locked: boolean }> = {
  uploading: { label: 'Didn’t finish uploading. Remove it and attach it again', tone: 'bad', locked: true },
  pending: { label: 'Checking for viruses', tone: '', locked: true },
  failed: { label: 'Couldn’t be checked yet. Locked while Tomex tries again', tone: 'warn', locked: true },
  infected: { label: 'Virus found', tone: 'bad', locked: true },
  damaged: { label: 'Locked: it no longer matches the file that was checked', tone: 'bad', locked: true },
  clean: { label: 'Virus-checked', tone: 'good', locked: false },
  not_scanned: { label: 'Not checked for viruses', tone: 'warn', locked: false },
  blocked: { label: 'Blocked: this kind of file can harm your device', tone: 'bad', locked: true },
};
const waiting = (s: Scan) => s === 'pending' || s === 'failed';

/** Follows files until every check has an answer: often while it is likely to be quick, less often after a failure. */
export function useScans(messageId: string, files: FileInfo[]): FileInfo[] {
  const { data } = useQuery({
    queryKey: ['files', messageId], queryFn: () => get<Record<string, Scan>>(`/mail/messages/${messageId}/files`),
    enabled: files.some((f) => waiting(f.scan)), staleTime: 0,
    refetchInterval: (q) => { const s = Object.values(q.state.data ?? { a: 'pending' as Scan }); return s.includes('pending') ? 1500 : s.includes('failed') ? 15_000 : false; },
  });
  return files.map((f) => ({ ...f, scan: data?.[f.id] ?? f.scan }));
}

/** Sends one file: straight to storage when the installation has it, otherwise through Tomex. */
export async function upload(draftId: string, file: File, config: Config | undefined): Promise<FileInfo> {
  if (!config?.directUploads) {
    const form = new FormData(); form.append('file', file);
    return api<FileInfo>('POST', `/mail/drafts/${draftId}/attachments`, form);
  }
  const { file: saved, upload: to } = await post<{ file: FileInfo; upload: { url: string; headers: Record<string, string> } }>(
    `/mail/drafts/${draftId}/uploads`, { filename: file.name, size: file.size, contentType: file.type || 'application/octet-stream' });
  try {
    const res = await fetch(to.url, { method: 'PUT', headers: to.headers, body: file, credentials: 'omit' }).catch(() => null);
    if (!res?.ok) throw new Error(`${file.name} didn’t upload. Check your connection and attach it again.`);
    const { scan } = await post<{ scan: Scan }>(`/mail/drafts/${draftId}/attachments/${saved.id}/uploaded`);
    return { ...saved, scan };
  } catch (e) {
    await api('DELETE', `/mail/drafts/${draftId}/attachments/${saved.id}`).catch(() => {});
    throw e;
  }
}

/** Fetches a file, proves it is the one Tomex sent, and only then hands it to the browser to save. */
export async function download(path: string, filename: string, type = 'application/octet-stream') {
  const res = await fetch(accountUrl(path), { cache: 'no-store' }).catch(() => null);
  if (!res) throw new Error('Tomex can’t be reached. Check your connection and try again.');
  if (!res.ok) { const e = (await res.json().catch(() => null))?.error; throw new ApiError(res.status, e?.code ?? 'server', e?.message ?? 'This file couldn’t be downloaded. Try again in a moment.'); }
  const data = await res.arrayBuffer().catch(() => { throw new Error('The download was cut short. Try again.'); });
  const told = res.headers.get('repr-digest')?.match(/sha-256=:([^:]+):/)?.[1];
  if (crypto.subtle) {
    const hash = btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.digest('SHA-256', data))));
    if (hash !== told) throw new Error('This file changed on its way to you, so it wasn’t saved. Try again.');
  }
  const url = URL.createObjectURL(new Blob([data], { type }));
  Object.assign(document.createElement('a'), { href: url, download: filename }).click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export function FileCard({ file, incoming }: { file: FileInfo; incoming: boolean }) {
  const client = useQueryClient();
  const [state, setState] = useState<{ busy: boolean; error?: string }>({ busy: false });
  const [asking, setAsking] = useState(false);
  const s = SCAN[file.scan];
  const text = file.scan === 'infected' ? (incoming ? 'Removed: it contained a virus' : 'Blocked: it contains a virus') : file.scan === 'blocked' && file.note ? `Blocked. ${file.note}` : s.label;
  const body = <span className="grow"><b className="cut">{file.filename}</b><span className={`small ${s.tone === 'bad' || s.tone === 'warn' ? s.tone : 'muted'}`}>{file.scan === 'infected' || file.scan === 'blocked' ? text : `${bytes(file.size)}, ${text[0]!.toLowerCase()}${text.slice(1)}`}</span></span>;
  const save = async (accept = false) => {
    if (state.busy) return;
    setAsking(false); setState({ busy: true });
    try { await download(`/mail/attachments/${file.id}${accept ? '?accept=unscanned' : ''}`, file.filename); setState({ busy: false }); } catch (e) {
      if (e instanceof ApiError && e.code === 'not_scanned') { setState({ busy: false }); return setAsking(true); }
      setState({ busy: false, error: (e as Error).message });
      client.invalidateQueries({ queryKey: ['message'] }); // it may have just been locked
    }
  };
  if (!s.locked) return <><button type="button" className="file" onClick={() => save()} aria-busy={state.busy} aria-label={`Download ${file.filename}`}>
    {state.error ? <span className="grow"><b className="cut">{file.filename}</b><span className="small bad" role="alert">{state.error}</span></span> : body}{state.busy ? <LoaderCircle size={18} className="spin" aria-hidden /> : <Download size={18} aria-hidden />}</button>
    {asking && <Dialog title="Save a file that wasn’t checked?" onClose={() => setAsking(false)}>
      <p><b>{file.filename}</b> has not been checked for viruses, because this Tomex has no virus scanner.</p>
      <p>Tomex refuses the most dangerous kinds of file, but that doesn’t make this one safe. Save it only if you know who sent it and were expecting it. Your device won’t open it by itself.</p>
      <div className="actions"><Button onClick={() => setAsking(false)}>Don’t save</Button><Button kind="danger" onClick={() => save(true)}>Save it anyway</Button></div>
    </Dialog>}</>;
  const Icon = file.scan === 'infected' || file.scan === 'blocked' ? ShieldAlert : file.scan === 'pending' ? LoaderCircle : Lock;
  return <div className="file locked" role="status">{body}<Icon size={18} className={file.scan === 'pending' ? 'spin' : undefined} aria-hidden /></div>;
}
