import { Archive, ArrowLeft, ArrowRight, Bookmark, Check, ChevronLeft, ChevronRight, Club, Ellipsis, Flag, Inbox, ListFilter, Mail, MailOpen, Paperclip, ShieldCheck, SquareCheck, Star, Tag, Trash2, Undo2, UserRound, X, type LucideIcon } from 'lucide-react';
import { useEffect, useRef, useState, type PointerEvent as RPointerEvent } from 'react';
import { Link } from 'react-router';
import { api, useConfig, useCounts, useMe, type Summary } from '../api.ts';
import { dayGroup, shortDate, who } from '../format.ts';
import { Avatar } from '../brand.tsx';
import { Button, Dialog, Empty, IconButton, LoadError, Menu, Notice, useAction } from '../ui.tsx';
import { syncSoon } from '../sync.ts';
import { labelColor, useAct, useList, type Action, type useBox } from './shared.ts';

type Box = ReturnType<typeof useBox>;

const EMPTY: Record<string, [string, string]> = {
  inbox: ['Your inbox is clear', 'New mail lands here. Write to someone with a Tomex address to start a conversation.'],
  social: ['Nothing from social networks', 'Notifications from social networks show up here and in your Inbox. Use Move to Social on any message to add its sender.'],
  starred: ['No starred messages', 'Star the messages you’ll want to find again.'],
  important: ['Nothing marked important', 'Mark a message as important, or add a rule that does it for you.'],
  sent: ['Nothing sent yet', 'Messages you send are kept here, with the delivery status of each recipient.'],
  drafts: ['No drafts', 'Anything you start writing is saved here as you go.'],
  outbox: ['Nothing waiting to go', 'Messages wait here for ten seconds, or until the time you schedule.'],
  archive: ['Nothing archived', 'Archive messages you’re done with. They stay searchable.'],
  spam: ['No junk', 'Suspicious mail is kept here for 30 days, then erased.'],
  trash: ['Trash is empty', 'Deleted messages are kept here for 30 days, then erased.'],
};

const EMPTY_PERSONAL: typeof EMPTY = {
  ...EMPTY,
  inbox: ['Your inbox is clear', 'New mail lands here.'],
  outbox: ['Nothing waiting to go', 'Messages wait here for ten seconds, so you can take them back.'],
  spam: ['No junk', 'Mail your provider thinks is junk is kept here.'],
  trash: ['Trash is empty', 'Deleted messages are kept here until you empty it.'],
};

/** Says when a connected mailbox isn't up to date, and what to do about it. */
function Connection() {
  const provider = useConfig()?.personal?.provider, box = useMe().mailbox;
  if (!provider || !box) return null;
  if (box.status === 'sign_in') return <div className="pad"><Notice kind="bad">{provider} no longer accepts this mailbox’s app password, so mail isn’t coming in or going out. <Link to="/account/mailboxes">Reconnect it</Link></Notice></div>;
  if (box.status === 'unreachable') return <div className="pad"><Notice>Tomex can’t reach {provider} right now. You’re seeing the mail it already has, and it keeps trying.</Notice></div>;
  return box.importing ? <div className="pad" role="status"><Notice>Bringing in your mail, newest first. You can use Tomex while it works.</Notice></div> : null;
}

function useSwipe(m: Summary, enabled: boolean, onArchive: () => void, onTrash: () => void) {
  const start = useRef<{ x: number; y: number; on: boolean } | null>(null);
  const [dx, setDx] = useState(0);
  const swiped = useRef(false);
  const end = () => { if (dx > 90 && m.folder === 'inbox') onArchive(); else if (dx < -90) onTrash(); start.current = null; setDx(0); };
  return {
    dx, swiped,
    handlers: enabled ? {
      onPointerDown: (e: RPointerEvent) => { if (e.pointerType === 'touch') { start.current = { x: e.clientX, y: e.clientY, on: false }; swiped.current = false; } },
      onPointerMove: (e: RPointerEvent) => {
        const s = start.current;
        if (!s) return;
        const x = e.clientX - s.x, y = e.clientY - s.y;
        if (!s.on && Math.abs(y) > 10 && Math.abs(y) > Math.abs(x)) { start.current = null; return; }
        if (!s.on && Math.abs(x) > 12) { s.on = true; swiped.current = true; (e.currentTarget as Element).setPointerCapture(e.pointerId); }
        if (s.on) setDx(m.folder === 'inbox' ? x : Math.min(0, x));
      },
      onPointerUp: end, onPointerCancel: () => { start.current = null; setDx(0); },
    } : {},
  };
}

function Row({ m, active, picked, picking, onPick, onOpen, box }: { m: Summary; active: boolean; picked: boolean; picking: boolean; onPick: (range: boolean) => void; onOpen: () => void; box: Box }) {
  const { act } = useAct();
  const me = useMe();
  const labels = useCounts()?.labels ?? [];
  const outgoing = ['sent', 'drafts', 'outbox'].includes(m.folder);
  const person = outgoing ? m.to[0] : m.from;
  const name = outgoing ? (m.to.length ? `To ${m.to.map(who).join(', ')}` : 'No recipient yet') : m.from.address === me.address ? 'Me' : who(m.from);
  const unread = !m.isRead && !outgoing;
  const canTrash = !['trash', 'outbox'].includes(m.folder);
  const received = !outgoing && m.from.address !== me.address, movable = ['inbox', 'archive'].includes(m.folder), gone = ['trash', 'spam'].includes(m.folder);
  const more = ([
    [Undo2, 'Restore', 'restore', m.folder === 'trash'], [ShieldCheck, 'Not junk', 'not_spam', m.folder === 'spam'],
    [Archive, 'Archive', 'archive', m.folder === 'inbox'], [Inbox, 'Move to Inbox', 'inbox', m.folder === 'archive'],
    [m.isRead ? Mail : MailOpen, m.isRead ? 'Mark as unread' : 'Mark as read', m.isRead ? 'unread' : 'read', !outgoing],
    [Bookmark, m.isImportant ? 'Not important' : 'Mark as important', m.isImportant ? 'unimportant' : 'important', !gone && m.folder !== 'outbox'],
    [m.category === 'social' ? UserRound : Club, m.category === 'social' ? 'Move to Primary' : 'Move to Social', m.category === 'social' ? 'primary' : 'social', received && m.folder === 'inbox'],
    [Flag, 'Move to Junk', 'spam', received && movable],
    [Trash2, gone ? 'Delete for good' : 'Move to Trash', gone ? 'delete' : 'trash', m.folder !== 'outbox'],
  ] as [LucideIcon, string, Action, boolean][]).filter((x) => x[3]);
  const swipe = useSwipe(m, canTrash && !picking, () => act([m.id], 'archive'), () => act([m.id], 'trash'));
  return (
    <li className={`mail-row ${unread ? 'unread' : ''} ${active ? 'active' : ''} ${picked ? 'picked' : ''}`} data-id={m.id}>
      {swipe.dx !== 0 && <div className={`swipe ${swipe.dx > 0 ? 'archive' : 'trash'} ${Math.abs(swipe.dx) > 90 ? 'ready' : ''}`} aria-hidden>{swipe.dx > 0 ? <><Archive size={20} /> Archive</> : <>Delete <Trash2 size={20} /></>}</div>}
      <div className="mail-row-in" style={swipe.dx ? { transform: `translateX(${swipe.dx}px)`, transition: 'none' } : undefined} {...swipe.handlers}>
        <label className="pick" onClick={(e) => e.stopPropagation()}>
          <input type="checkbox" checked={picked} onChange={(e) => onPick((e.nativeEvent as MouseEvent).shiftKey)} aria-label={`Select message from ${name}: ${m.subject || 'no subject'}`} />
          <Avatar address={person?.address ?? me.address} name={person ? who(person) : '?'} size={40} />
        </label>
        <button type="button" className="mail-row-body" onClick={() => { if (!swipe.swiped.current) onOpen(); }} aria-current={active || undefined}>
          <span className="mail-row-top"><span className="who cut">{unread && <span className="sr">Unread. </span>}{name}</span>{m.isImportant && <Bookmark size={15} fill="currentColor" aria-label="Important" className="imp" />}<time dateTime={m.sendAt ?? m.date}>{m.sendAt ? `Sends ${shortDate(m.sendAt)}` : shortDate(m.date)}</time></span>
          <span className="subject cut">{m.subject || '(no subject)'}</span>
          <span className="preview">{m.preview || 'No text'}</span>
          <span className="marks">
            {m.undelivered && <span className="tag bad">Not delivered</span>}
            {box.box === 'search' && m.folder !== 'inbox' && <span className="tag">In {m.folder === 'spam' ? 'junk' : m.folder}</span>}
            {m.category === 'social' && box.box === 'inbox' && !box.tab && <span title="Social"><Club size={15} aria-hidden /><span className="sr">Social</span></span>}
            {m.labels.map((id) => labels.find((l) => l.id === id)).filter((l) => l !== undefined).map((l) => <span key={l.id} title={l.name}><i className="dot" style={{ background: labelColor(l.color) }} /><span className="sr">{l.name}</span></span>)}
            {m.attachmentCount > 0 && <span title={`${m.attachmentCount} attached`}><Paperclip size={15} aria-hidden /><span className="sr">{m.attachmentCount} attached</span></span>}
          </span>
        </button>
        <button type="button" className={`star ${m.isStarred ? 'on' : ''}`} aria-pressed={m.isStarred} aria-label={m.isStarred ? 'Remove star' : 'Add star'} onClick={() => act([m.id], m.isStarred ? 'unstar' : 'star')}><Star size={18} fill={m.isStarred ? 'currentColor' : 'none'} /></button>
        {more.length > 0 && <span className="more"><Menu float trigger={(p) => <button type="button" className="icon-btn" aria-label={`More for ${m.subject || 'this message'}`} title="More" {...p}><Ellipsis size={19} aria-hidden /></button>}>{more.map(([Icon, label, action]) => <button key={action} type="button" onClick={() => act([m.id], action)}><Icon size={17} aria-hidden />{label}</button>)}</Menu></span>}
      </div>
    </li>
  );
}

export function LabelMenuItems({ current, onToggle }: { current: (id: string) => boolean; onToggle: (id: string, on: boolean) => void }) {
  const labels = useCounts()?.labels ?? [];
  return <>
    {labels.map((l) => <button key={l.id} type="button" role="menuitemcheckbox" aria-checked={current(l.id)} onClick={() => onToggle(l.id, !current(l.id))}><i className="dot" style={{ background: labelColor(l.color) }} /><span className="grow cut">{l.name}</span>{current(l.id) && <X size={15} aria-hidden />}</button>)}
    {labels.length > 0 && <hr />}
    <Link to="/account/organise">{labels.length ? 'Edit labels' : 'Create your first label'}</Link>
  </>;
}

export function List({ box }: { box: Box }) {
  const list = useList(box.query, box.box !== 'search' || Boolean(box.q));
  const { act, refresh } = useAct();
  const counts = useCounts();
  const empty = useConfig()?.personal ? EMPTY_PERSONAL : EMPTY;
  const socialUnread = counts?.socialUnread;
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const lastPick = useRef<number>(-1);
  const [emptying, setEmptying] = useState(false);
  const emptyAction = useAction();
  const pages = list.data?.pages ?? [];
  const loaded = pages.reduce((n, p) => n + p.items.length, 0);
  const [place, setPlace] = useState({ query: box.query, page: 0 });
  let page = place.query === box.query ? Math.max(0, Math.min(place.page, pages.length - 1)) : 0;
  while (page > 0 && !pages[page]!.items.length) page--;
  const items = pages[page]?.items ?? [];
  const scroller = useRef<HTMLDivElement>(null);
  useEffect(() => setPicked(new Set()), [box.query]);
  const goTo = (n: number) => { setPlace({ query: box.query, page: n }); setPicked(new Set()); lastPick.current = -1; scroller.current?.scrollTo(0, 0); };
  // J, K and "next after archiving" can walk onto another page.
  const onPage = box.id ? pages.findIndex((p) => p.items.some((m) => m.id === box.id)) : -1;
  useEffect(() => { if (onPage >= 0 && onPage !== page) goTo(onPage); }, [box.id, onPage]);
  // The list waits behind an open message, where it was. Closing gives focus back to that message; it only scrolls if J or K went further.
  const last = useRef('');
  useEffect(() => {
    if (box.id) { last.current = box.id; return; }
    const row = last.current && scroller.current?.querySelector<HTMLElement>(`[data-id="${last.current}"]`);
    last.current = '';
    if (row) { row.scrollIntoView({ block: 'nearest' }); if (!box.compose) row.querySelector<HTMLElement>('.mail-row-body')?.focus({ preventScroll: true }); }
  }, [box.id]);

  const first = pages.slice(0, page).reduce((n, p) => n + p.items.length, 0) + 1;
  const known = box.filter || box.tab ? undefined : box.box === 'starred' || box.box === 'important' ? counts?.[box.box] : counts?.folders[box.box]?.total;
  const total = list.hasNextPage ? known : loaded;
  const range = `${first}–${first + items.length - 1}${total ? ` of ${Math.max(total, first + items.length - 1)}` : ''}`;
  const canGo = page < pages.length - 1 || list.hasNextPage;
  const newer = () => goTo(page - 1);
  const older = async () => { if (page < pages.length - 1 || (await list.fetchNextPage()).isSuccess) goTo(page + 1); };

  const chosen = items.filter((m) => picked.has(m.id));
  const ids = chosen.map((m) => m.id);
  const pick = (i: number, range: boolean) => {
    const next = new Set(picked);
    const on = !next.has(items[i]!.id);
    const [a, b] = range && lastPick.current >= 0 ? [Math.min(i, lastPick.current), Math.max(i, lastPick.current)] : [i, i];
    for (let k = a; k <= b; k++) if (on) next.add(items[k]!.id); else next.delete(items[k]!.id);
    lastPick.current = i;
    setPicked(next);
  };
  const run = (action: Action, labelId?: string) => { act(ids, action, labelId); if (!['label', 'unlabel'].includes(action)) setPicked(new Set()); };
  const f = box.box, called = f === 'spam' ? 'Junk' : 'Trash';
  const inTrash = f === 'trash', inSpam = f === 'spam';
  const bulk: [LucideIcon, string, Action, boolean][] = [
    [chosen.some((m) => !m.isRead) ? MailOpen : Mail, chosen.some((m) => !m.isRead) ? 'Mark as read' : 'Mark as unread', chosen.some((m) => !m.isRead) ? 'read' : 'unread', true],
    [Undo2, 'Restore', 'restore', inTrash], [ShieldCheck, 'Not junk', 'not_spam', inSpam],
    [Archive, 'Archive', 'archive', chosen.some((m) => m.folder === 'inbox')],
    [Star, 'Star', 'star', !inTrash && !inSpam], [Bookmark, 'Mark as important', 'important', !inTrash && !inSpam],
    [Club, 'Move to Social', 'social', ['inbox', 'social'].includes(f) && chosen.some((m) => m.category === 'primary')], [UserRound, 'Move to Primary', 'primary', ['inbox', 'social'].includes(f) && chosen.length > 0 && chosen.every((m) => m.category === 'social')],
    [Flag, 'Move to Junk', 'spam', !inSpam && chosen.some((m) => ['inbox', 'archive'].includes(m.folder))],
    [Trash2, inTrash || inSpam ? 'Delete for good' : 'Move to Trash', inTrash || inSpam ? 'delete' : 'trash', f !== 'outbox'],
  ];
  const filterName = { unread: 'Unread', attachments: 'With files' }[box.filter];
  let group = '';

  return (
    <section className={`list ${picked.size ? 'picking' : ''}`} aria-label={box.name}>
      <div className="list-head">
        {picked.size ? (
          <div className="bulk" role="toolbar" aria-label="Actions for selected messages">
            <IconButton icon={X} label="Clear selection" onClick={() => setPicked(new Set())} />
            <b className="num" aria-live="polite">{picked.size}</b><span className="grow" />
            {bulk.filter((b) => b[3]).map(([icon, label, action]) => <IconButton key={label} icon={icon} label={label} edge="right" onClick={() => run(action)} />)}
            {!inTrash && !inSpam && <Menu align="right" trigger={(p) => <IconButton icon={Tag} label="Label" edge="right" {...p} />}><LabelMenuItems current={(id) => chosen.every((m) => m.labels.includes(id))} onToggle={(id, on) => run(on ? 'label' : 'unlabel', id)} /></Menu>}
          </div>
        ) : (
          <div className="list-title">
            <div className="grow"><h1 className="cut">{box.name}</h1><p className="cut">{box.about}</p></div>
            {(inTrash || inSpam) && items.length > 0 && <Button kind="quiet small" onClick={() => setEmptying(true)}>Empty {called}</Button>}
            {(f !== 'search' || items.length > 0) && <Menu align="right" trigger={(p) => <IconButton icon={ListFilter} label="Filter and select" edge="right" aria-pressed={Boolean(box.filter)} {...p} />}>
              {f !== 'search' && [['', 'All messages'], ['unread', 'Unread'], ['attachments', 'With files']].map(([v, l]) => <button key={v} type="button" role="menuitemradio" aria-checked={box.filter === v} onClick={() => box.setFilter(v!)}><Check size={17} aria-hidden style={{ opacity: box.filter === v ? 1 : 0 }} />{l}</button>)}
              {f !== 'search' && items.length > 0 && <hr />}
              {items.length > 0 && <button type="button" onClick={() => setPicked(new Set(items.map((m) => m.id)))}><SquareCheck size={17} aria-hidden />Select all</button>}
            </Menu>}
            {items.length > 0 && <div className="pager"><span className="num">{range}</span><IconButton icon={ChevronLeft} label="Newer messages" edge="right" disabled={page === 0} onClick={newer} /><IconButton icon={ChevronRight} label="Older messages" edge="right" disabled={!canGo || list.isFetchingNextPage} onClick={older} /></div>}
          </div>
        )}
        {f === 'inbox' && !picked.size && <div className="cats" role="tablist" aria-label="Inbox categories">
          {[['', 'All'], ['primary', 'Primary'], ['social', 'Social']].map(([v, l]) => <button key={v} type="button" role="tab" aria-selected={box.tab === v} onClick={() => box.setTab(v!)}>{l}{v === 'social' && socialUnread ? <span className="num">{socialUnread}<span className="sr"> unread</span></span> : null}</button>)}
        </div>}
        {filterName && <div className="filter-on"><span>Showing: {filterName.toLowerCase()}</span><button type="button" className="link-btn" onClick={() => box.setFilter('')}>Show all</button></div>}
      </div>
      <div className="list-scroll" id="mail-list" ref={scroller}>
        <Connection />
        {f === 'search' && !box.q ? (
          <Empty title="Search your mail">Type a name or a word from the message. Use the button in the search box to look by sender, date or folder.</Empty>
        ) : list.isPending || (!items.length && list.hasNextPage) ? (
          <ul role="status" aria-label="Loading messages">{Array.from({ length: 7 }, (_, i) => <li key={i} className="mail-row"><div className="mail-row-in"><div className="skeleton" style={{ width: 40, height: 40, borderRadius: 99 }} /><div className="grow stack tight"><div className="skeleton" style={{ height: 14, width: '45%' }} /><div className="skeleton" style={{ height: 14, width: '80%' }} /><div className="skeleton" style={{ height: 14 }} /></div></div></li>)}</ul>
        ) : list.isError && !items.length ? <LoadError error={list.error} retry={() => list.refetch()} />
        : !items.length ? (
          f === 'search' ? <Empty title={`Nothing matches “${box.q}”`}>Check the spelling or use fewer words. Junk and Trash are only searched when you choose them in the search options.</Empty>
          : box.filter ? <Empty title="Nothing here matches the filter" action={<Button onClick={() => box.setFilter('')}>Show all messages</Button>} />
          : <Empty title={box.labelId ? `Nothing labelled ${box.name}` : empty[box.tab === 'social' ? 'social' : f]?.[0] ?? 'Nothing here'}>{box.labelId ? 'Add this label from any message, or let a rule do it.' : empty[box.tab === 'social' ? 'social' : f]?.[1]}</Empty>
        ) : (
          <ul>
            {items.map((m, i) => {
              const g = f === 'search' ? '' : dayGroup(m.sendAt ?? m.date);
              const head = g !== group ? (group = g) : null;
              return [
                head && <li key={`g-${head}`} className="day" role="presentation"><h2>{head}</h2></li>,
                <Row key={m.id} m={m} box={box} active={box.id === m.id || box.compose === m.id} picked={picked.has(m.id)} picking={picked.size > 0} onPick={(r) => pick(i, r)} onOpen={() => (m.folder === 'drafts' ? box.write(m.id) : box.open(m.id))} />,
              ];
            })}
          </ul>
        )}
        {items.length > 0 && !(f === 'search' && !box.q) && (
          <footer className="list-foot">
            <span className="num">{range} {total === 1 ? 'message' : 'messages'}</span><span className="grow" />
            <button type="button" disabled={page === 0} onClick={newer}><ArrowLeft size={15} aria-hidden />Back</button>
            <button type="button" disabled={!canGo || list.isFetchingNextPage} onClick={older}>{list.isFetchingNextPage ? 'Loading' : 'Forward'}<ArrowRight size={15} aria-hidden /></button>
          </footer>
        )}
      </div>
      {emptying && (
        <Dialog title={`Empty ${called}?`} onClose={() => setEmptying(false)}>
          <p>Every message in {called} will be erased. This can’t be undone.</p>
          {emptyAction.error && <p className="error" role="alert">{emptyAction.error.message}</p>}
          <div className="actions"><Button onClick={() => setEmptying(false)}>Keep them</Button><Button kind="danger" busy={emptyAction.busy} onClick={async () => { if (await emptyAction.run(() => api('POST', '/mail/empty', { folder: f }))) { setEmptying(false); box.close(); refresh(); syncSoon(); } }}>Empty {called}</Button></div>
        </Dialog>
      )}
    </section>
  );
}
