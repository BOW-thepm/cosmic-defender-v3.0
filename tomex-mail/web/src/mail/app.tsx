import { ChevronsUpDown, LogOut, Menu as MenuIcon, PenLine, Plus, Search, Settings, ShieldHalf, Inbox } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link, NavLink } from 'react-router';
import { post, queryClient, useCounts, useMe } from '../api.ts';
import { bytes, plural } from '../format.ts';
import { Logo, Stamp } from '../stamp.tsx';
import { Dialog, Menu, Meter, useTitle } from '../ui.tsx';
import { Compose } from './compose.tsx';
import { List } from './list.tsx';
import { Reader } from './reader.tsx';
import { BOXES, labelColor, useAct, useBox, useList, useStartDraft, type Action } from './shared.ts';

export async function signOut() {
  await post('/auth/logout').catch(() => {});
  queryClient.clear();
  location.assign('/login');
}
export const photoUrl = (me: ReturnType<typeof useMe>) => (me.hasPhoto ? `/api/account/photo?v=${me.photoVersion}` : null);

function Folders({ onGo }: { onGo?: () => void }) {
  const counts = useCounts();
  return (
    <>
      <ul className="nav-list">
        {BOXES.filter((b) => b.id !== 'outbox' || counts?.folders.outbox?.total).map(({ id, name, icon: Icon }) => {
          const n = id === 'inbox' || id === 'spam' ? counts?.folders[id]?.unread : id === 'drafts' || id === 'outbox' ? counts?.folders[id]?.total : 0;
          return <li key={id}><NavLink to={`/mail/${id}`} onClick={onGo} title={name}><Icon size={19} strokeWidth={1.9} aria-hidden /><span className="grow">{name}</span>{n ? <span className={`count num ${id === 'inbox' ? 'new' : ''}`}>{n}<span className="sr">{id === 'inbox' || id === 'spam' ? ' unread' : ''}</span></span> : null}</NavLink></li>;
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
  const me = useMe();
  return <>
    <Link to="/account/profile"><Settings size={17} />Account settings</Link>
    {me.permissions.length > 0 && <Link to="/admin"><ShieldHalf size={17} />Control panel</Link>}
    <hr /><button type="button" onClick={signOut}><LogOut size={17} />Sign out</button>
  </>;
}

const SHORTCUTS: [string, string][] = [['C', 'Write a message'], ['/', 'Search'], ['J', 'Next message'], ['K', 'Previous message'], ['R', 'Reply'], ['A', 'Reply all'], ['F', 'Forward'], ['E', 'Archive'], ['S', 'Star'], ['#', 'Move to Trash'], ['Esc', 'Back to the list'], ['?', 'Show shortcuts']];

export function MailApp() {
  const me = useMe();
  const box = useBox();
  const counts = useCounts();
  const start = useStartDraft();
  const { act } = useAct();
  const list = useList(box.query, box.box !== 'search' || Boolean(box.q));
  const items = list.data?.pages.flatMap((p) => p.items) ?? [];
  const [folders, setFolders] = useState(false);
  const [help, setHelp] = useState(false);
  const unread = counts?.folders.inbox?.unread ?? 0;
  useTitle(box.box === 'inbox' && unread ? `(${unread}) Inbox` : box.name);

  const step = (by: number) => {
    const i = items.findIndex((m) => m.id === box.id);
    const next = i < 0 ? items[0] : items[i + by];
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

  const showing = box.compose ? 'pane' : box.id ? 'pane' : 'list';
  return (
    <div className={`mail show-${showing}`}>
      <a className="skip" href="#mail-list">Skip to messages</a>
      <nav className="side" aria-label="Mailboxes">
        <Link to="/mail/inbox" className="side-logo" aria-label="Tomex inbox"><Logo size={30} /></Link>
        <button type="button" className="btn primary write" aria-label="Write a message" title="Write a message" onClick={() => start()}><PenLine size={18} aria-hidden /><span>Write</span></button>
        <div className="side-scroll"><Folders /></div>
        <Link className="side-storage" to="/account/storage"><Meter value={me.storage.used} max={me.storage.limit} label="Storage used" /><span className="small muted">{bytes(me.storage.used)} of {bytes(me.storage.limit)} used</span></Link>
        <Menu up trigger={(p) => <button type="button" className="who-am-i" {...p}><Stamp address={me.address} name={me.firstName} size={38} photo={photoUrl(me)} /><span className="grow"><b className="cut">{me.firstName} {me.lastName}</b><span className="small muted cut">{me.address}</span></span><ChevronsUpDown size={16} aria-hidden /></button>}><AccountMenuItems /></Menu>
      </nav>
      <main className="work">
        <List box={box} />
        <div className="pane">
          {box.compose ? <Compose id={box.compose} box={box} /> : box.id ? <Reader key={box.id} box={box} id={box.id} onMove={move} /> : (
            <div className="rest">
              <Stamp address={me.address} name={me.firstName} size={120} photo={photoUrl(me)} />
              <h2>{unread ? `${plural(unread, 'unread message')}` : 'You’re all caught up'}</h2>
              <p className="muted">Choose a message to read it here, or press <kbd>C</kbd> to write one.</p>
              <button type="button" className="link-btn small" onClick={() => setHelp(true)}>Keyboard shortcuts</button>
            </div>
          )}
        </div>
      </main>
      <nav className="tabs" aria-label="Main">
        <NavLink to="/mail/inbox"><span className="tab-ic"><Inbox size={22} aria-hidden />{unread > 0 && <i className="tab-dot" />}</span>Inbox{unread > 0 && <span className="sr">, {unread} unread</span>}</NavLink>
        <NavLink to="/mail/search"><span className="tab-ic"><Search size={22} aria-hidden /></span>Search</NavLink>
        <button type="button" className="tab-write" onClick={() => start()} aria-label="Write a message"><PenLine size={24} aria-hidden /></button>
        <button type="button" onClick={() => setFolders(true)}><span className="tab-ic"><MenuIcon size={22} aria-hidden /></span>Folders</button>
        <Link to="/account"><span className="tab-ic"><Stamp address={me.address} name={me.firstName} size={24} photo={photoUrl(me)} /></span>Account</Link>
      </nav>
      {folders && <Dialog title="Folders" onClose={() => setFolders(false)}><div className="sheet-folders"><Folders onGo={() => setFolders(false)} /></div></Dialog>}
      {help && <Dialog title="Keyboard shortcuts" onClose={() => setHelp(false)}><dl className="shortcuts">{SHORTCUTS.map(([k, l]) => <div key={k}><dt><kbd>{k}</kbd></dt><dd>{l}</dd></div>)}</dl></Dialog>}
    </div>
  );
}
