import { ChevronsUpDown, Mail, Menu as MenuIcon, Plus, RotateCw, Search, Settings, ShieldCheck } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link, NavLink } from 'react-router';
import { photoUrl, SwitchAccount } from '../account/switch.tsx';
import { signOut, useCounts, useMe } from '../api.ts';
import { bytes } from '../format.ts';
import { useNewMail } from '../notify.ts';
import { Logo, Avatar } from '../brand.tsx';
import { keep, recall } from '../session.ts';
import { Dialog, Menu, Meter, useTitle } from '../ui.tsx';
import { Compose } from './compose.tsx';
import { List, SearchBar, useSearch } from './list.tsx';
import { Reader } from './reader.tsx';
import { BOXES, labelColor, useAct, useBox, useList, useStartDraft, type Action } from './shared.ts';

function Folders({ onGo }: { onGo?: () => void }) {
  const counts = useCounts();
  return (
    <>
      <ul className="nav-list">
        {BOXES.filter((b) => b.id !== 'outbox' || counts?.folders.outbox?.total).map(({ id, name, icon: Icon }) => {
          const n = id === 'social' ? counts?.socialUnread : id === 'inbox' || id === 'spam' ? counts?.folders[id]?.unread : id === 'drafts' || id === 'outbox' ? counts?.folders[id]?.total : 0;
          return <li key={id}><NavLink to={`/mail/${id}`} onClick={onGo} title={name}><Icon size={20} strokeWidth={1.8} aria-hidden /><span className="grow">{name}</span>{n ? <span className={`count num ${id === 'inbox' ? 'new' : ''}`}>{n}<span className="sr">{id === 'inbox' || id === 'spam' || id === 'social' ? ' unread' : ''}</span></span> : null}</NavLink></li>;
        })}
      </ul>
      <div className="nav-labels">
        <div className="row"><h2 className="grow">Labels</h2><Link className="icon-btn" to="/account/organise" aria-label="Edit labels" onClick={onGo}><Plus size={17} /></Link></div>
        <ul className="nav-list">
          {counts?.labels.map((l) => <li key={l.id}><NavLink to={`/mail/label-${l.id}`} onClick={onGo} title={l.name}><i className="dot" style={{ background: labelColor(l.color) }} /><span className="grow cut">{l.name}</span>{l.unread > 0 && <span className="count num">{l.unread}<span className="sr"> unread</span></span>}</NavLink></li>)}
          {counts && !counts.labels.length && <li className="small muted" style={{ padding: '0 12px' }}>Group mail your way. Add your first label.</li>}
        </ul>
      </div>
    </>
  );
}

function AccountMenuItems() {
  return <><Link to="/account/profile"><Settings size={17} />Account settings</Link><hr /><SwitchAccount /></>;
}

const SHORTCUTS: [string, string][] = [['C', 'Compose a message'], ['/', 'Search'], ['J', 'Next message'], ['K', 'Previous message'], ['R', 'Reply'], ['A', 'Reply all'], ['F', 'Forward'], ['E', 'Archive'], ['S', 'Star'], ['#', 'Move to Trash'], ['Esc', 'Back to the list'], ['?', 'Show shortcuts']];

/** Wide screens show folder names unless they're folded away. Smaller ones start with icons only. */
const compact = matchMedia('(max-width: 1100px)');
function useFolded() {
  const [folded, setFolded] = useState(() => compact.matches || recall('folders') === 'folded');
  useEffect(() => { const h = () => setFolded(compact.matches || recall('folders') === 'folded'); compact.addEventListener('change', h); return () => compact.removeEventListener('change', h); }, []);
  return { folded, fold: () => { if (!compact.matches) keep('folders', folded ? 'open' : 'folded'); setFolded(!folded); } };
}

export function MailApp() {
  const me = useMe();
  const box = useBox();
  const counts = useCounts();
  const start = useStartDraft();
  const { act, refresh } = useAct();
  const search = useSearch(box);
  const { folded, fold } = useFolded();
  const [turns, setTurns] = useState(0);
  const list = useList(box.query, box.box !== 'search' || Boolean(box.q));
  const items = list.data?.pages.flatMap((p) => p.items) ?? [];
  const [folders, setFolders] = useState(false);
  const [help, setHelp] = useState(false);
  const unread = counts?.folders.inbox?.unread ?? 0;
  useNewMail((id) => box.open(id));
  useTitle(box.box === 'inbox' && unread ? `(${unread}) Inbox` : box.name);

  const step = async (by: number) => {
    const i = items.findIndex((m) => m.id === box.id);
    let next: (typeof items)[number] | undefined = i < 0 ? items[0] : items[i + by];
    if (!next && by > 0 && list.hasNextPage) next = (await list.fetchNextPage()).data?.pages.flatMap((p) => p.items)[i + by];
    if (next && next.folder !== 'drafts') box.open(next.id);
    if (next) document.querySelector(`[data-id="${next.id}"]`)?.scrollIntoView({ block: 'nearest' });
  };
  /** After a message leaves the list, show the next one on wide screens and the list on phones. */
  const move = (action: Action) => {
    const i = items.findIndex((m) => m.id === box.id);
    const next = items[i + 1] ?? items[i - 1];
    act([box.id!], action);
    if (next && next.folder !== 'drafts' && i >= 0 && matchMedia('(min-width: 800px)').matches) box.open(next.id); else box.close();
  };

  const keys = useRef<(e: KeyboardEvent) => void>(() => {});
  keys.current = (e) => {
    const t = e.target as HTMLElement;
    if (e.metaKey || e.ctrlKey || e.altKey || t.closest('input:not([type=checkbox]), textarea, select, [contenteditable], dialog, .menu') || document.querySelector('dialog[open]')) return;
    const open = items.find((m) => m.id === box.id);
    const run = ({
      c: () => start(), '/': () => document.getElementById('mail-search')?.focus(), j: () => step(1), k: () => step(-1), '?': () => setHelp(true),
      Escape: () => (box.compose ? box.stopWriting() : box.id && box.close()),
      ...(box.id && !box.compose ? {
        r: () => start('reply', box.id), a: () => start('reply_all', box.id), f: () => start('forward', box.id), s: () => act([box.id!], open?.isStarred ? 'unstar' : 'star'),
        e: () => open?.folder === 'inbox' && move('archive'), '#': () => open && !['trash', 'spam', 'outbox'].includes(open.folder) && move('trash'),
      } : {}),
    } as Record<string, () => void>)[e.key];
    if (run) { e.preventDefault(); run(); }
  };
  useEffect(() => { const h = (e: KeyboardEvent) => keys.current(e); document.addEventListener('keydown', h); return () => document.removeEventListener('keydown', h); }, []);

  const showing = box.compose || box.id ? 'pane' : 'list';
  return (
    <div className={`mail show-${showing} ${folded ? 'folded' : ''}`}>
      <a className="skip" href="#mail-list">Skip to messages</a>
      <header className="top">
        <div className="top-brand">
          <button type="button" className="icon-btn" aria-label="Main menu" title="Main menu" aria-expanded={!folded} onClick={() => (matchMedia('(max-width: 799px)').matches ? setFolders(true) : fold())}><MenuIcon size={21} aria-hidden /></button>
          <Link to="/mail/inbox" aria-label="Tomex inbox"><Logo size={40} /></Link>
        </div>
        <SearchBar box={box} search={search} />
        <button type="button" className="icon-btn refresh" aria-label="Refresh" title="Refresh" onClick={() => { refresh(); setTurns(turns + 1); }}><RotateCw key={turns} size={20} className={turns ? 'turn' : ''} aria-hidden /></button>
        <button type="button" className="btn primary logout" title={`Sign out of ${me.address}`} onClick={() => signOut()}>Logout</button>
      </header>
      <nav className="side" aria-label="Mailboxes">
        <button type="button" className="write" aria-label="Compose a message" title="Compose a message" onClick={() => start()}><Plus size={22} strokeWidth={2.8} aria-hidden /><span>Compose</span></button>
        <div className="side-scroll"><Folders /></div>
        <Link className="side-storage" to="/account/storage"><Meter value={me.storage.used} max={me.storage.limit} label="Storage used" /><span className="small muted">{bytes(me.storage.used)} of {bytes(me.storage.limit)} used</span></Link>
        <Menu up wide trigger={(p) => <button type="button" className="who-am-i" {...p}><Avatar address={me.address} name={me.firstName} size={32} photo={photoUrl(me)} /><span className="grow"><b className="cut">{me.firstName} {me.lastName}</b><span className="small muted cut">{me.address}</span></span><ChevronsUpDown size={16} aria-hidden /></button>}><AccountMenuItems /></Menu>
      </nav>
      <main className="work">
        <List box={box} search={search} />
        {showing === 'pane' && <div className="pane">{box.compose ? <Compose id={box.compose} box={box} /> : <Reader key={box.id} box={box} id={box.id!} onMove={move} />}</div>}
      </main>
      {showing === 'list' && <div className="under">
        {!me.twoStep && <Link to="/account/security" className="protect"><ShieldCheck size={18} aria-hidden /><span><b>Turn on two-step sign-in</b><span className="muted"> so a stolen password isn’t enough to open your mail</span></span></Link>}
        <button type="button" className="link-btn small" onClick={() => setHelp(true)}>Keyboard shortcuts</button>
      </div>}
      {showing === 'list' && <button type="button" className="fab" aria-label="Compose a message" onClick={() => start()}><Plus size={22} strokeWidth={2.8} aria-hidden /><span>Compose</span></button>}
      <nav className="tabs" aria-label="Main">
        <NavLink to="/mail/inbox"><span className="tab-ic"><Mail size={22} aria-hidden />{unread > 0 && <i className="tab-dot" />}</span>Inbox{unread > 0 && <span className="sr">, {unread} unread</span>}</NavLink>
        <NavLink to="/mail/search"><span className="tab-ic"><Search size={22} aria-hidden /></span>Search</NavLink>
        <button type="button" onClick={() => setFolders(true)}><span className="tab-ic"><MenuIcon size={22} aria-hidden /></span>Folders</button>
        <Link to="/account"><span className="tab-ic"><Avatar address={me.address} name={me.firstName} size={24} photo={photoUrl(me)} /></span>Account</Link>
      </nav>
      {folders && <Dialog title="Folders" onClose={() => setFolders(false)}><div className="sheet-folders"><Folders onGo={() => setFolders(false)} /></div></Dialog>}
      {help && <Dialog title="Keyboard shortcuts" onClose={() => setHelp(false)}><dl className="shortcuts">{SHORTCUTS.map(([k, l]) => <div key={k}><dt><kbd>{k}</kbd></dt><dd>{l}</dd></div>)}</dl></Dialog>}
    </div>
  );
}
