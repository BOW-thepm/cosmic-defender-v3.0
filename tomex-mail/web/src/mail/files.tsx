import { useQuery } from '@tanstack/react-query';
import { Download, LoaderCircle, Lock, ShieldAlert } from 'lucide-react';
import { api, get, post, type Config, type FileInfo, type Scan } from '../api.ts';
import { bytes } from '../format.ts';

/** What each check result means to the person looking at the file. */
export const SCAN: Record<Scan, { label: string; tone: '' | 'good' | 'warn' | 'bad'; locked: boolean }> = {
  uploading: { label: 'Didn’t finish uploading. Remove it and attach it again', tone: 'bad', locked: true },
  pending: { label: 'Checking for viruses', tone: '', locked: true },
  failed: { label: 'Couldn’t be checked yet. Locked while Tomex tries again', tone: 'warn', locked: true },
  infected: { label: 'Virus found', tone: 'bad', locked: true },
  clean: { label: 'Virus-checked', tone: 'good', locked: false },
  not_scanned: { label: 'Not virus-checked', tone: '', locked: false },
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

export function FileCard({ file, incoming }: { file: FileInfo; incoming: boolean }) {
  const s = SCAN[file.scan];
  const text = file.scan === 'infected' ? (incoming ? 'Removed: it contained a virus' : 'Blocked: it contains a virus') : s.label;
  const body = <span className="grow"><b className="cut">{file.filename}</b><span className={`small ${s.tone === 'bad' || s.tone === 'warn' ? s.tone : 'muted'}`}>{file.scan === 'infected' ? text : `${bytes(file.size)}, ${text[0]!.toLowerCase()}${text.slice(1)}`}</span></span>;
  if (!s.locked) return <a className="file" href={`/api/mail/attachments/${file.id}`} download={file.filename}>{body}<Download size={18} aria-hidden /></a>;
  const Icon = file.scan === 'infected' ? ShieldAlert : file.scan === 'pending' ? LoaderCircle : Lock;
  return <div className="file locked" role="status">{body}<Icon size={18} className={file.scan === 'pending' ? 'spin' : undefined} aria-hidden /></div>;
}
