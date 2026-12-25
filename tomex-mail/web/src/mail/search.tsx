import { Search, SlidersHorizontal, X } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router';
import { Button, Field, IconButton } from '../ui.tsx';
import type { useBox } from './shared.ts';

const TEXTS = ['from', 'to', 'subject', 'after', 'before'] as const;
const FLAGS = { files: 'has:attachment', unread: 'is:unread', starred: 'is:starred' } as const;
type Asked = Record<(typeof TEXTS)[number] | 'words' | 'in', string> & Record<keyof typeof FLAGS, boolean>;

/** Splits what's typed into the fields of the panel. Anything the panel has no field for stays among the words. */
export function readQuery(q: string): Asked {
  const asked: Asked = { from: '', to: '', subject: '', after: '', before: '', words: '', in: '', files: false, unread: false, starred: false };
  const words: string[] = [];
  for (const [token, op, quoted, bare] of q.matchAll(/(?:(\w+):)?(?:"([^"]*)"|(\S+))/g)) {
    const flag = (Object.keys(FLAGS) as (keyof typeof FLAGS)[]).find((k) => FLAGS[k] === token.toLowerCase());
    const name = op?.toLowerCase() as keyof Asked | undefined;
    if (flag) asked[flag] = true;
    else if (name && ([...TEXTS, 'in'] as string[]).includes(name) && !asked[name]) (asked[name] as string) = quoted ?? bare ?? '';
    else words.push(token);
  }
  return { ...asked, words: words.join(' ') };
}
export function writeQuery(a: Asked) {
  const quote = (v: string) => (/\s/.test(v) ? `"${v}"` : v), clean = (v: string) => v.replace(/"/g, '').trim();
  return [a.words.trim(), ...TEXTS.filter((k) => clean(a[k])).map((k) => `${k}:${quote(clean(a[k]))}`), a.in && `in:${a.in}`, ...(Object.keys(FLAGS) as (keyof typeof FLAGS)[]).filter((k) => a[k]).map((k) => FLAGS[k])].filter(Boolean).join(' ');
}

export function SearchBar({ box }: { box: ReturnType<typeof useBox> }) {
  const navigate = useNavigate();
  const [text, setText] = useState(box.q);
  const [asked, setAsked] = useState<Asked | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const wrap = useRef<HTMLDivElement>(null);
  useEffect(() => setText(box.q), [box.q]);
  useEffect(() => { if (box.box === 'search' && !box.q) input.current?.focus(); }, [box.box, box.q]);
  useEffect(() => {
    if (!asked) return;
    const outside = (e: PointerEvent) => { if (!wrap.current?.contains(e.target as Node)) setAsked(null); };
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [Boolean(asked)]);
  const go = (q: string) => { setAsked(null); navigate(q.trim() ? `/mail/search?q=${encodeURIComponent(q.trim())}` : '/mail/inbox'); };
  const set = (patch: Partial<Asked>) => setAsked((a) => a && { ...a, ...patch });
  const submit = (e: FormEvent) => { e.preventDefault(); if (asked) go(writeQuery(asked)); };
  return (
    <div className="search-box" ref={wrap} onKeyDown={(e) => { if (e.key === 'Escape' && asked) { e.stopPropagation(); setAsked(null); input.current?.focus(); } }}>
      <form className="search" role="search" onSubmit={(e) => { e.preventDefault(); go(text); }}>
        <Search size={19} aria-hidden />
        <input ref={input} id="mail-search" type="search" value={text} onChange={(e) => setText(e.target.value)} placeholder="Search mail" aria-label="Search mail" autoComplete="off" enterKeyHint="search" />
        {(text || box.box === 'search') && <IconButton icon={X} label="Clear search" size={18} onClick={() => { setText(''); go(''); }} />}
        <IconButton icon={SlidersHorizontal} label="Search options" edge="right" size={18} aria-expanded={Boolean(asked)} onClick={() => setAsked(asked ? null : readQuery(text))} />
        <button type="submit" className="sr">Search</button>
      </form>
      {asked && (
        <form className="search-panel" aria-label="Search options" onSubmit={submit}>
          <Field label="From" value={asked.from} onChange={(e) => set({ from: e.target.value })} autoFocus autoCapitalize="none" />
          <Field label="To" value={asked.to} onChange={(e) => set({ to: e.target.value })} autoCapitalize="none" />
          <Field label="Subject" value={asked.subject} onChange={(e) => set({ subject: e.target.value })} />
          <Field label="Has the words" value={asked.words} onChange={(e) => set({ words: e.target.value })} />
          <Field label="Sent on or after" type="date" value={asked.after} onChange={(e) => set({ after: e.target.value })} />
          <Field label="Sent before" type="date" value={asked.before} onChange={(e) => set({ before: e.target.value })} />
          <div className="field"><label htmlFor="search-in">Look in</label><select id="search-in" className="input" value={asked.in} onChange={(e) => set({ in: e.target.value })}>{[['', 'All mail'], ['inbox', 'Inbox'], ['sent', 'Sent'], ['drafts', 'Drafts'], ['archive', 'Archive'], ['junk', 'Junk / Spam'], ['trash', 'Trash']].map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></div>
          <div className="search-flags">{([['files', 'Has files'], ['unread', 'Unread'], ['starred', 'Starred']] as const).map(([k, l]) => <label className="check" key={k}><input type="checkbox" checked={asked[k]} onChange={(e) => set({ [k]: e.target.checked })} />{l}</label>)}</div>
          <div className="actions"><Button onClick={() => setAsked(readQuery(''))}>Clear</Button><Button type="submit" kind="primary">Search</Button></div>
        </form>
      )}
    </div>
  );
}
