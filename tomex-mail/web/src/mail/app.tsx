import { ChevronDown, ChevronsUpDown, ChevronUp, HardDrive, Keyboard, Mail, Menu as MenuIcon, Plus, RotateCw, Search, Settings, ShieldCheck } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link, NavLink } from 'react-router';
import { photoUrl, SwitchAccount } from '../account/switch.tsx';
import { signOut, useConfig, useCounts, useMe } from '../api.ts';
import { bytes } from '../format.ts';
import { useNewMail } from '../notify.ts';
import { Logo, Avatar } from '../brand.tsx';
import { keep, recall } from '../session.ts';
import { syncSoon, useSync } from '../sync.ts';
import { Dialog, Menu, Meter, useTitle } from '../ui.tsx';
import { Compose } from './compose.tsx';
import { List } from './list.tsx';
import { SearchBar } from './search.tsx';
import { Reader } from './reader.tsx';
import { BOXES, labelColor, useAct, useBox, useList, useStartDraft, type Action } from './shared.ts';

/** The everyday folders are always in view. Starred, Archive and labels are under More. */
const EXTRA = ['starred', 'archive'];
function Folders({ onGo, all }: { onGo?: () => void; all?: boolean }) {
  const counts = useCounts();
  const box = useBox();
  const [more, setMore] = useState(() => recall('more') === 'open');
  const inside = EXTRA.includes(box.box) || Boolean(box.labelId);
  const open = all || more || inside;
  const item = ({ id, name, icon: Icon }: (typeof BOXES)[number]) => {
    const n = id === 'social' ? counts?.socialUnread : id === 'inbox' || id === 'spam' ? counts?.folders[id]?.unread : id === 'drafts' || id === 'outbox' ? counts?.folders[id]?.total : 0;
    return <li key={id}><NavLink to={box.folder(id)} onClick={onGo} title={name}><Icon size={20} strokeWidth={1.8} aria-hidden /><span className="grow">{name}</span>{n ? <span className={`count num ${id === 'inbox' ? 'new' : ''}`}>{n}<span className="sr">{id === 'inbox' || id === 'spam' || id === 'social' ? ' unread' : ''}</span></span> : null}</NavLink></li>;
  };
  return (
    <>
      <ul className="nav-list">
        {BOXES.filter((b) => !EXTRA.includes(b.id) && (b.id !== 'outbox' || counts?.folders.outbox?.total)).map(item)}
        {!all && !inside && <li><button type="button" aria-expanded={open} title={open ? 'Less' : 'More'} onClick={() => { keep('more', more ? '' : 'open'); setMore(!more); }}>{open ? <ChevronUp size={20} strokeWidth={1.8} aria-hidden /> : <ChevronDown size={20} strokeWidth={1.8} aria-hidden />}<span className="grow">{open ? 'Less' : 'More'}</span></button></li>}
        {open && BOXES.filter((b) => EXTRA.includes(b.id)).map(item)}
      </ul>
      {open && <div className="nav-labels">
        <div className="row"><h2 className="grow">Labels</h2><Link className="icon-btn" to="/account/organise" aria-label="Edit labels" onClick={onGo}><Plus size={17} /></Link></div>
        <ul className="nav-list">
          {counts?.labels.map((l) => <li key={l.id}><NavLink to={box.folder(`label-${l.id}`)} onClick={onGo} title={l.name}><i className="dot" style={{ background: labelColor(l.color) }} /><span className="grow cut">{l.name}</span>{l.unread > 0 && <span className="count num">{l.unread}<span className="sr"> unread</span></span>}</NavLink></li>)}
          {counts && !counts.labels.length && <li className="small muted" style={{ padding: '0 12px' }}>Group mail your way. Add your first label.</li>}
        </ul>
      </div>}
    </>
  );
}

function AccountMenuItems({ onHelp }: { onHelp: () => void }) {
  const me = useMe();
  const personal = Boolean(useConfig()?.personal);
  return <>
    <Link to="/account/profile"><Settings size={17} />Account settings</Link>
    {!me.twoStep && <Link to="/account/security"><ShieldCheck size={17} />Turn on two-step sign-in</Link>}
    <Link to="/account/storage"><HardDrive size={17} /><span className="grow">Storage</span><span className="small muted">{bytes(me.storage.used)}{!personal && ` of ${bytes(me.storage.limit)}`}</span></Link>
    <button type="button" onClick={onHelp}><Keyboard size={17} />Keyboard shortcuts</button>
    <hr /><SwitchAccount />
  </>;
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
  const { folded, fold } = useFolded();
  const personal = Boolean(useConfig()?.personal);
  const checking = useSync();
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
  };
  /** After a message leaves the folder, the list is there again, where it was. */
  const move = (action: Action) => { act([box.id!], action); box.close(); };
  const at = items.findIndex((m) => m.id === box.id);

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

  const showing = box.id ? 'pane' : 'list';
  const full = !personal && me.storage.used / me.storage.limit > .8;
  return (
    <div className={`mail show-${showing} ${folded ? 'folded' : ''} ${box.compose ? 'writing' : ''}`}>
      <a className="skip" href="#mail-list">Skip to messages</a>
      <header className="top">
        <div className="top-brand">
          <button type="button" className="icon-btn" aria-label="Main menu" title="Main menu" aria-expanded={!folded} onClick={() => (matchMedia('(max-width: 799px)').matches ? setFolders(true) : fold())}><MenuIcon size={21} aria-hidden /></button>
          <Link to="/mail/inbox" aria-label="Tomex inbox"><Logo size={40} /></Link>
        </div>
        <SearchBar box={box} />
        <button type="button" className="icon-btn refresh" aria-label="Refresh" title="Refresh" aria-busy={checking} onClick={() => { refresh(); syncSoon(true); setTurns(turns + 1); }}><RotateCw key={turns} size={20} className={checking ? 'spin' : turns ? 'turn' : ''} aria-hidden /></button>
        <button type="button" className="btn primary logout" title={`Sign out of ${personal ? 'Tomex' : me.address}`} onClick={() => signOut()}>Logout</button>
      </header>
      <nav className="side" aria-label="Mailboxes">
        <button type="button" className="write" aria-label="Compose a message" title="Compose a message" onClick={() => start()}><Plus size={22} strokeWidth={2.8} aria-hidden /><span>Compose</span></button>
        <div className="side-scroll"><Folders /></div>
        {full && <Link className="side-storage" to="/account/storage"><Meter value={me.storage.used} max={me.storage.limit} label="Storage used" /><span className="small muted">{bytes(me.storage.used)} of {bytes(me.storage.limit)} used</span></Link>}
        <Menu up wide trigger={(p) => <button type="button" className="who-am-i" {...p}><Avatar address={me.address} name={me.firstName} size={32} photo={photoUrl(me)} /><span className="grow"><b className="cut">{me.firstName} {me.lastName}</b><span className="small muted cut">{me.address}</span></span><ChevronsUpDown size={16} aria-hidden /></button>}><AccountMenuItems onHelp={() => setHelp(true)} /></Menu>
      </nav>
      <main className="work">
        <List box={box} />
        {box.id && <div className="pane"><Reader box={box} id={box.id} onMove={move} newer={at > 0 ? () => step(-1) : undefined} older={at >= 0 && (at < items.length - 1 || list.hasNextPage) ? () => step(1) : undefined} /></div>}
      </main>
      {box.compose && <Compose id={box.compose} box={box} />}
      {showing === 'list' && !box.compose && <button type="button" className="fab" aria-label="Compose a message" onClick={() => start()}><Plus size={22} strokeWidth={2.8} aria-hidden /><span>Compose</span></button>}
      <nav className="tabs" aria-label="Main">
        <NavLink to="/mail/inbox"><span className="tab-ic"><Mail size={22} aria-hidden />{unread > 0 && <i className="tab-dot" />}</span>Inbox{unread > 0 && <span className="sr">, {unread} unread</span>}</NavLink>
        <NavLink to="/mail/search"><span className="tab-ic"><Search size={22} aria-hidden /></span>Search</NavLink>
        <button type="button" onClick={() => setFolders(true)}><span className="tab-ic"><MenuIcon size={22} aria-hidden /></span>Folders</button>
        <Link to="/account"><span className="tab-ic"><Avatar address={me.address} name={me.firstName} size={24} photo={photoUrl(me)} /></span>Account</Link>
      </nav>
      {folders && <Dialog title="Folders" onClose={() => setFolders(false)}><div className="sheet-folders"><Folders all onGo={() => setFolders(false)} /></div></Dialog>}
      {help && <Dialog title="Keyboard shortcuts" onClose={() => setHelp(false)}><dl className="shortcuts">{SHORTCUTS.map(([k, l]) => <div key={k}><dt><kbd>{k}</kbd></dt><dd>{l}</dd></div>)}</dl></Dialog>}
    </div>
  );
}
