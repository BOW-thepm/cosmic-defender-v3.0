import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, CalendarClock, ChevronDown, Ellipsis, FileCheck, LoaderCircle, Maximize2, Minimize2, Paperclip, Send, Trash2, X } from 'lucide-react';
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { api, get, post, useConfig, useMe, type FileInfo, type Message, type Person } from '../api.ts';
import { bytes, fullDate, isEmail, who } from '../format.ts';
import { Avatar } from '../brand.tsx';
import { keep, recall } from '../session.ts';
import { syncSoon } from '../sync.ts';
import { Button, Dialog, Field, IconButton, LoadError, Menu, Notice, Skeletons, useToast } from '../ui.tsx';
import { EditorContent, Toolbar, useRichText } from './editor.tsx';
import { SCAN, upload, useScans } from './files.tsx';
import { MessageBody } from './reader.tsx';
import { useAct, type useBox } from './shared.ts';

type Box = ReturnType<typeof useBox>;

function parsePeople(text: string): Person[] {
  return text.split(/[,;\n]+/).map((s) => s.trim()).filter(Boolean).map((s) => {
    const m = s.match(/^"?(.*?)"?\s*<([^>]+)>$/);
    return m ? { name: m[1]!.trim(), address: m[2]!.trim().toLowerCase() } : { name: '', address: s.toLowerCase() };
  });
}

function Recipients({ label, value, onChange, domain, autoFocus, children, invalid }: { label: string; value: Person[]; onChange: (p: Person[]) => void; domain: string; autoFocus?: boolean; children?: ReactNode; invalid?: boolean }) {
  const [text, setText] = useState('');
  const [pick, setPick] = useState(0);
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const { data: found = [] } = useQuery({ queryKey: ['contacts', text], queryFn: () => get<Person[]>(`/mail/contacts?q=${encodeURIComponent(text.trim())}`), enabled: text.trim().length > 0, staleTime: 60_000 });
  const options = text.trim() ? found.filter((f) => !value.some((v) => v.address === f.address)) : [];
  const add = (people: Person[]) => {
    // A bare word means a Tomex address: "sarah" becomes sarah@tomex.com.
    const full = people.map((p) => (p.address.includes('@') ? p : { ...p, address: `${p.address}@${domain}` }));
    onChange([...value, ...full.filter((p, i) => !value.some((v) => v.address === p.address) && full.findIndex((q) => q.address === p.address) === i)]);
    setText(''); setPick(0);
  };
  return (
    <div className={`recipients ${invalid ? 'invalid' : ''}`} onClick={(e) => { if (e.target === e.currentTarget) input.current?.focus(); }}>
      <label htmlFor={id}>{label}</label>
      <div className="chips">
        {value.map((p) => (
          <span key={p.address} className={`chip ${isEmail(p.address) ? '' : 'bad'}`} title={p.address}>
            <Avatar address={p.address} name={who(p)} size={22} /><span className="cut">{who(p)}</span>
            <button type="button" aria-label={`Remove ${p.address}`} onClick={() => onChange(value.filter((v) => v !== p))}><X size={14} /></button>
          </span>
        ))}
        <input ref={input} id={id} value={text} autoFocus={autoFocus} autoComplete="off" autoCapitalize="none" spellCheck={false} inputMode="email" role="combobox" aria-expanded={options.length > 0} aria-controls={`${id}-list`} aria-autocomplete="list" aria-activedescendant={options.length ? `${id}-${pick}` : undefined}
          onChange={(e) => { if (/[,;]/.test(e.target.value)) add(parsePeople(e.target.value)); else { setText(e.target.value); setPick(0); } }}
          onPaste={(e) => { const t = e.clipboardData.getData('text'); if (/[,;\n]/.test(t)) { e.preventDefault(); add(parsePeople(t)); } }}
          onBlur={() => { if (text.trim()) add(parsePeople(text)); }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { if (options.length) { e.preventDefault(); setPick((pick + (e.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length); } }
            else if ((e.key === 'Enter' || (e.key === 'Tab' && options.length)) && text.trim()) { e.preventDefault(); add(options[pick] ? [options[pick]] : parsePeople(text)); }
            else if (e.key === 'Escape' && text) { e.stopPropagation(); setText(''); }
            else if (e.key === 'Backspace' && !text && value.length) onChange(value.slice(0, -1));
          }} />
        {options.length > 0 && (
          <ul className="menu suggest" id={`${id}-list`} role="listbox">
            {options.map((o, i) => <li key={o.address} id={`${id}-${i}`} role="option" aria-selected={i === pick} onMouseDown={(e) => { e.preventDefault(); add([o]); }}><Avatar address={o.address} name={who(o)} size={30} /><span className="grow"><b className="cut" style={{ display: 'block' }}>{o.name || o.address}</b>{o.name && <span className="small muted cut" style={{ display: 'block' }}>{o.address}</span>}</span></li>)}
          </ul>
        )}
      </div>
      {children}
    </div>
  );
}

const phone = matchMedia('(max-width: 799px)');
function usePhone() {
  const [is, setIs] = useState(phone.matches);
  useEffect(() => { const h = () => setIs(phone.matches); phone.addEventListener('change', h); return () => phone.removeEventListener('change', h); }, []);
  return is;
}

/** Writing happens in a window over the mail, so the inbox or the message being answered stays in view. On phones it's the whole screen. */
export function Compose({ id, box }: { id: string; box: Box }) {
  const { data, error, isPending, refetch } = useQuery({ queryKey: ['draft', id], queryFn: () => get<Message>(`/mail/messages/${id}`), staleTime: Infinity, gcTime: 0 });
  const [large, setLarge] = useState(recall('compose') === 'large');
  const size = () => { keep('compose', large ? '' : 'large'); setLarge(!large); };
  const lost = error || (data && data.folder !== 'drafts');
  return <>
    {large && <div className="scrim" />}
    <div className={`composer ${large ? 'large' : ''}`}>
      {isPending || lost ? <div className="reader"><div className="reader-bar"><b className="grow">New message</b><IconButton icon={X} label="Close" edge="right" onClick={box.stopWriting} /></div>{lost ? <LoadError error={error ?? new Error('This message has already been sent.')} retry={() => refetch()} /> : <div style={{ padding: 24 }}><Skeletons rows={5} height={36} /></div>}</div>
      : <Writer key={id} draft={data} box={box} large={large} onSize={size} />}
    </div>
  </>;
}

function Writer({ draft, box, large, onSize }: { draft: Message; box: Box; large: boolean; onSize: () => void }) {
  const small = usePhone();
  const config = useConfig();
  const me = useMe();
  const client = useQueryClient();
  const toast = useToast();
  const { act, refresh } = useAct();
  const [f, setF] = useState({ to: draft.to, cc: draft.cc, bcc: draft.bcc, subject: draft.subject, html: draft.html, keepQuote: Boolean(draft.quotedHtml) });
  const [more, setMore] = useState(draft.cc.length + draft.bcc.length > 0);
  const [attached, setFiles] = useState<FileInfo[]>(draft.attachments);
  const files = useScans(draft.id, attached);
  const [uploading, setUploading] = useState<{ name: string }[]>([]);
  const [state, setState] = useState<'saved' | 'dirty' | 'saving' | 'failed'>('saved');
  const [problem, setProblem] = useState<{ message: string; field?: string } | null>(null);
  const [sending, setSending] = useState(false);
  const [quoteOpen, setQuoteOpen] = useState(false);
  const [scheduling, setScheduling] = useState(false);
  const [askSubject, setAskSubject] = useState<{ at?: Date } | null>(null);
  const [dragging, setDragging] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const latest = useRef(f); latest.current = f;
  const dirty = useRef(false);
  const over = useRef(false); // sent or discarded: stop saving
  const saving = useRef<Promise<void>>(Promise.resolve());
  const domain = config?.personal ? me.address.split('@')[1]! : config?.mailDomain ?? '';

  /** Saves run one after another, so an older version can never land on top of a newer one. */
  const save = useCallback((keepalive = false) => {
    saving.current = saving.current.catch(() => {}).then(async () => {
      if (!dirty.current || over.current) return;
      dirty.current = false; setState('saving');
      try { await api('PUT', `/mail/drafts/${draft.id}`, latest.current, { keepalive }); setState(dirty.current ? 'dirty' : 'saved'); }
      catch (e) { dirty.current = true; setState('failed'); throw e; }
    });
    return saving.current;
  }, [draft.id]);

  const update = (patch: Partial<typeof f>) => { setF((v) => ({ ...v, ...patch })); dirty.current = true; setState('dirty'); setProblem(null); };
  useEffect(() => { if (state !== 'dirty') return; const t = setTimeout(() => save().catch(() => {}), 800); return () => clearTimeout(t); }, [f, state, save]);
  const editor = useRichText(draft.html, 'Message', (html) => update({ html }));

  const filesRef = useRef(files); filesRef.current = files;
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    const leaving = () => { if (dirty.current) save(true).catch(() => {}); };
    window.addEventListener('pagehide', leaving);
    return () => {
      window.removeEventListener('pagehide', leaving);
      mounted.current = false;
      // Deferred, so React's development remount doesn't count as leaving.
      setTimeout(() => { if (!mounted.current && !over.current) finish(); });
    };
    function finish() {
      (blank() ? post('/mail/act', { ids: [draft.id], action: 'delete' }) : save()).catch(() => {}).then(refresh);
    }
  }, []);
  const blank = () => {
    const v = latest.current;
    return !v.to.length && !v.cc.length && !v.bcc.length && !v.subject && !filesRef.current.length && !draft.quotedHtml && !v.html.replace(/<[^>]+>/g, '').replace(me.signatureHtml.replace(/<[^>]+>/g, ''), '').trim();
  };

  const attach = async (list: Iterable<File>) => {
    for (const file of list) {
      const entry = { name: file.name };
      setUploading((u) => [...u, entry]);
      try {
        if (config && file.size > config.maxAttachmentBytes) throw new Error(`${file.name} is over ${bytes(config.maxAttachmentBytes)}. Share a link to it instead.`);
        const saved = await upload(draft.id, file, config);
        setFiles((x) => [...x, saved]);
      } catch (e) { setProblem({ message: (e as Error).message }); }
      setUploading((u) => u.filter((x) => x !== entry));
    }
  };
  const detach = async (a: FileInfo) => { setFiles((x) => x.filter((y) => y.id !== a.id)); try { await api('DELETE', `/mail/drafts/${draft.id}/attachments/${a.id}`); } catch (e) { setFiles((x) => [...x, a]); setProblem({ message: (e as Error).message }); } };

  const everyone = [...f.to, ...f.cc, ...f.bcc];
  const outside = everyone.filter((p) => isEmail(p.address) && !p.address.endsWith(`@${domain}`));

  const send = async (at?: Date, confirmed = false) => {
    if (sending) return;
    (document.activeElement as HTMLElement | null)?.blur?.(); // commits a half-typed recipient
    await new Promise((r) => setTimeout(r));
    const v = latest.current;
    if (![...v.to, ...v.cc, ...v.bcc].length) return setProblem({ message: 'Add at least one recipient.', field: 'to' });
    const bad = [...v.to, ...v.cc, ...v.bcc].find((p) => !isEmail(p.address));
    if (bad) return setProblem({ message: `“${bad.address}” isn’t a complete email address.`, field: 'to' });
    if (uploading.length) return setProblem({ message: 'Wait for your files to finish attaching.' });
    const virus = files.find((a) => a.scan === 'infected');
    if (virus) return setProblem({ message: `${virus.filename} contains a virus. Remove it before sending.` });
    if (!v.subject.trim() && !confirmed) return setAskSubject({ at });
    setAskSubject(null); setSending(true); setProblem(null);
    try {
      await save();
      await post(`/mail/drafts/${draft.id}/send`, at ? { sendAt: at.toISOString() } : {});
      over.current = true;
      client.removeQueries({ queryKey: ['message', draft.id] });
      refresh();
      box.stopWriting();
      const wait = config?.undoSeconds ?? 10;
      toast(at ? `Scheduled for ${fullDate(at.toISOString())}` : `Sending in ${wait} seconds`, {
        label: 'Undo', run: async () => { try { await post(`/mail/messages/${draft.id}/unsend`); refresh(); box.write(draft.id); } catch (e) { toast((e as Error).message); } },
      }, wait * 1000);
      if (!at) { setTimeout(refresh, (wait + 2) * 1000); syncSoon(false, (wait + 1) * 1000); }
    } catch (e: any) { setProblem({ message: e.message, field: e.field }); setSending(false); }
  };
  const discard = async () => { await saving.current.catch(() => {}); over.current = true; act([draft.id], 'trash'); box.stopWriting(); };

  const keepDraft = async () => { if (blank()) { toast('Nothing to save yet'); return; } try { await save(); toast('Saved to Drafts'); box.stopWriting(); } catch (e) { setProblem({ message: (e as Error).message }); } };
  const title = f.subject.trim() || (draft.quotedHtml ? 'Reply' : 'New message');

  const tomorrow = new Date(); tomorrow.setDate(tomorrow.getDate() + 1); tomorrow.setHours(8, 0, 0, 0);
  const monday = new Date(tomorrow); monday.setDate(monday.getDate() + ((8 - monday.getDay()) % 7 || (tomorrow.getDay() === 1 ? 7 : 0)));
  if (!editor) return null;
  // A personal Tomex may have nothing running between visits, so it can't promise to send at a set time.
  const sender = config?.personal ? <Button kind="primary" busy={sending} onClick={() => send()}><Send size={17} />Send</Button> : (
    <div className="send-split">
      <Button kind="primary" busy={sending} onClick={() => send()}><Send size={17} />Send</Button>
      <Menu up={!small} align={small ? 'right' : 'left'} trigger={(p) => <button type="button" className="btn primary" aria-label="Send later" {...p}><ChevronDown size={17} /></button>}>
        <button type="button" onClick={() => send(tomorrow)}><CalendarClock size={17} />Tomorrow at 8:00</button>
        <button type="button" onClick={() => send(monday)}><CalendarClock size={17} />Monday at 8:00</button>
        <button type="button" onClick={() => setScheduling(true)}><CalendarClock size={17} />Choose a time</button>
      </Menu>
    </div>
  );
  return (
    <section className={`reader writer ${dragging ? 'dragging' : ''}`} aria-label="Compose a message"
      onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); send(); } }}
      onDragOver={(e) => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); setDragging(true); } }} onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setDragging(false); }}
      onDrop={(e) => { if (e.dataTransfer.files.length) { e.preventDefault(); setDragging(false); attach(e.dataTransfer.files); } }}>
      <header className="write-bar">
        {small && <IconButton icon={ArrowLeft} label="Save and close" onClick={box.stopWriting} />}
        <div className="grow"><h2 className="cut">{title}</h2><span className="small muted" role="status">{{ saved: 'Saved to Drafts', dirty: 'Saving', saving: 'Saving', failed: 'Not saved. Trying again when you type' }[state]}</span></div>
        {small ? <><IconButton icon={Paperclip} label="Attach files" onClick={() => picker.current!.click()} />{sender}
          <Menu align="right" trigger={(p) => <IconButton icon={Ellipsis} label="Draft options" edge="right" {...p} />}><button type="button" onClick={keepDraft}><FileCheck size={17} />Save draft</button><button type="button" onClick={discard}><Trash2 size={17} />Discard draft</button></Menu></>
        : <><IconButton icon={large ? Minimize2 : Maximize2} size={17} label={large ? 'Smaller window' : 'Larger window'} edge="right" onClick={onSize} /><IconButton icon={X} label="Save and close" edge="right" onClick={box.stopWriting} /></>}
      </header>
      <div className="reader-scroll">
        <div className="write-fields">
          <Recipients label="To" value={f.to} onChange={(to) => update({ to })} domain={domain} autoFocus={!f.to.length} invalid={problem?.field === 'to'}>{!more && <button type="button" className="link-btn small" onClick={() => setMore(true)}>Cc, Bcc</button>}</Recipients>
          {more && <><Recipients label="Cc" value={f.cc} onChange={(cc) => update({ cc })} domain={domain} /><Recipients label="Bcc" value={f.bcc} onChange={(bcc) => update({ bcc })} domain={domain} /></>}
          <div className="recipients"><label htmlFor="subject">Subject</label><input id="subject" value={f.subject} maxLength={998} onChange={(e) => update({ subject: e.target.value })} /></div>
        </div>
        {problem && <div className="pad"><Notice kind="bad">{problem.message}</Notice></div>}
        {config && !config.outbound && outside.length > 0 && <div className="pad"><Notice>Tomex isn’t connected to other email providers yet. Your message to {outside.length === 1 ? outside[0]!.address : `${outside.length} outside addresses`} will be kept in Sent and marked as not sent.</Notice></div>}
        {me.sendingPausedUntil && outside.length > 0 && <div className="pad"><Notice kind="bad">Mail to other providers is paused for this account until {fullDate(me.sendingPausedUntil)}. The message in your inbox says why. You can still write to Tomex addresses.</Notice></div>}
        {config?.mailDelayed && <div className="pad"><Notice>Delivery is running late at the moment. Your message will be kept and sent as soon as it’s back.</Notice></div>}
        <EditorContent editor={editor} className="write-body" />
        {f.keepQuote && (
          <div className="pad quote-box">
            <div className="row"><button type="button" className="link-btn small" aria-expanded={quoteOpen} onClick={() => setQuoteOpen(!quoteOpen)}>{quoteOpen ? 'Hide' : 'Show'} the original message</button><span className="small muted">Included below yours</span><span className="grow" /><button type="button" className="link-btn small" onClick={() => update({ keepQuote: false })}>Leave it out</button></div>
            {quoteOpen && <MessageBody html={draft.quotedHtml} images={false} title="Original message" />}
          </div>
        )}
        {(files.length > 0 || uploading.length > 0) && (
          <ul className="write-files pad" aria-label="Attached files">
            {files.map((a) => <li key={a.id} className={SCAN[a.scan].tone}><Paperclip size={16} aria-hidden /><span className="grow name"><span className="cut">{a.filename}</span><span className="small state" role="status">{SCAN[a.scan].label}</span></span><span className="small muted nowrap">{bytes(a.size)}</span><IconButton icon={X} size={16} label={`Remove ${a.filename}`} edge="right" onClick={() => detach(a)} /></li>)}
            {uploading.map((u, i) => <li key={i}><LoaderCircle size={16} className="spin" aria-hidden /><span className="cut grow">{u.name}</span><span className="small muted">Attaching</span></li>)}
          </ul>
        )}
        {files.some((a) => a.scan === 'pending' || a.scan === 'failed') && <p className="small muted pad">You can send now. Your message leaves once its files pass the virus check.</p>}
      </div>
      <input ref={picker} type="file" multiple hidden onChange={(e) => { if (e.target.files) attach([...e.target.files]); e.target.value = ''; }} />
      <div className="write-tools"><Toolbar editor={editor} /></div>
      {!small && <div className="write-foot">
        {sender}
        <Button kind="quiet" onClick={() => picker.current!.click()}><Paperclip size={18} />Attach files</Button>
        <span className="grow" />
        <Button kind="quiet" onClick={keepDraft}>Save draft</Button>
        <IconButton icon={Trash2} label="Discard draft" edge="right" onClick={discard} />
      </div>}
      {dragging && <div className="drop">Drop files to attach them</div>}
      {askSubject && <Dialog title="Send without a subject?" onClose={() => setAskSubject(null)}><p>A subject helps people find your message later.</p><div className="actions"><Button onClick={() => setAskSubject(null)}>Add a subject</Button><Button kind="primary" onClick={() => send(askSubject.at, true)}>Send anyway</Button></div></Dialog>}
      {scheduling && <Schedule onClose={() => setScheduling(false)} onPick={(d) => { setScheduling(false); send(d); }} />}
    </section>
  );
}

function Schedule({ onClose, onPick }: { onClose: () => void; onPick: (d: Date) => void }) {
  const local = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
  const [value, setValue] = useState(local(new Date(Date.now() + 3_600_000)));
  const date = new Date(value);
  const ok = date.getTime() > Date.now() + 60_000;
  return (
    <Dialog title="Send later" onClose={onClose}>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); if (ok) onPick(date); }}>
        <Field label="Date and time" type="datetime-local" value={value} min={local(new Date())} onChange={(e) => setValue(e.target.value)} error={ok ? null : 'Choose a time in the future.'} hint="In your own time zone. The message waits in your Outbox." />
        <div className="actions"><Button onClick={onClose}>Cancel</Button><Button type="submit" kind="primary">Schedule</Button></div>
      </form>
    </Dialog>
  );
}
