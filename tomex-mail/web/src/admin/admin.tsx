import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Check, CircleDashed, Download, Flag, Gauge, Globe, Inbox, Plus, ScrollText, Send, ShieldCheck, SlidersHorizontal, TriangleAlert, Wrench, X } from 'lucide-react';
import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { Link, NavLink, useNavigate, useParams, useSearchParams } from 'react-router';
import { api, get, post, useConfig, useMe, type Plan } from '../api.ts';
import { EVENTS, Section } from '../account/account.tsx';
import { bytes, fullDate, longDate, plural, shortDate } from '../format.ts';
import { Logo, Stamp } from '../stamp.tsx';
import { Button, Dialog, Empty, Field, LoadError, Meter, Notice, SecretKey, Skeletons, useAction, useTitle, useToast } from '../ui.tsx';

const SECTIONS = [
  { id: 'overview', name: 'Overview', icon: Gauge, needs: 'users.read', view: Overview }, { id: 'accounts', name: 'Mailboxes', icon: Inbox, needs: 'users.read', view: Mailboxes },
  { id: 'reports', name: 'Abuse reports', icon: Flag, needs: 'reports.manage', view: Reports }, { id: 'delivery', name: 'Delivery', icon: Send, needs: 'delivery.read', view: Delivery },
  { id: 'trusted', name: 'Trusted senders', icon: ShieldCheck, needs: 'settings.manage', view: Trusted },
  { id: 'domain', name: 'Domain and systems', icon: Globe, needs: 'domain.read', view: Domain }, { id: 'settings', name: 'Settings', icon: SlidersHorizontal, needs: 'settings.manage', view: Settings },
  { id: 'audit', name: 'Activity log', icon: ScrollText, needs: 'audit.read', view: Audit },
] as const;

export default function Admin() {
  const me = useMe();
  const { section = 'overview' } = useParams();
  const allowed = SECTIONS.filter((s) => me.permissions.includes(s.needs));
  const current = allowed.find((s) => s.id === section);
  useTitle(`${current?.name ?? 'Control panel'}, Control panel`);
  if (!allowed.length || !current) return <div className="center"><Empty title="You don’t have access to this" action={<Link className="btn" to="/mail/inbox">Go to your inbox</Link>}>The control panel is for Tomex staff. If you should have access, ask an owner.</Empty></div>;
  const View = current.view;
  return (
    <div className="admin">
      <header><Logo size={26} /><b>Control panel</b><span className="grow" /><span className="small admin-me">{me.address}, {me.role}</span><Link to="/mail/inbox" className="btn small"><ArrowLeft size={16} aria-hidden />Mail</Link></header>
      <nav aria-label="Control panel">{allowed.map(({ id, name, icon: Icon }) => <NavLink key={id} to={`/admin/${id}`} className={section === id ? 'active' : ''}><Icon size={18} aria-hidden />{name}</NavLink>)}</nav>
      <main><h1>{current.name}</h1><View /></main>
    </div>
  );
}

function useAdmin<T = any>(path: string) { return useQuery({ queryKey: ['admin', path], queryFn: () => get<T>(`/admin/${path}`) }); }
function Loaded<T>({ q, children }: { q: ReturnType<typeof useAdmin<T>>; children: (d: T) => ReactNode }) {
  if (q.isPending) return <Skeletons rows={6} height={40} />;
  if (q.error) return <LoadError error={q.error} retry={() => q.refetch()} />;
  return <>{children(q.data as T)}</>;
}

const STATUS: Record<string, [string, string]> = { delivered: ['Delivered', 'good'], accepted: ['Accepted by provider', 'good'], queued: ['Queued', 'warn'], deferred: ['Retrying', 'warn'], held: ['Held, no route out', 'bad'], bounced: ['Bounced', 'bad'], active: ['Active', 'good'], suspended: ['Suspended', 'bad'], deactivated: ['Deactivated', 'warn'], archived: ['Archived', ''], setup: ['Waiting for setup', 'warn'], closing: ['Closing', 'warn'], spam: ['To Spam', 'warn'], rejected: ['Refused', 'bad'] };
const StatusTag = ({ s }: { s: string }) => <span className={`tag ${STATUS[s]?.[1] ?? ''}`}>{STATUS[s]?.[0] ?? s}</span>;

function Volume({ days }: { days: { day: string; sent: number }[] }) {
  const [on, setOn] = useState<number | null>(null);
  const max = Math.max(4, ...days.map((d) => d.sent));
  const top = Math.ceil(max / 4) * 4;
  const label = (d: string) => new Date(`${d}T12:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
  return (
    <figure className="chart">
      <figcaption><h2>Recipients per day</h2><p className="small muted">{on === null ? 'Last 14 days, all outcomes' : `${label(days[on]!.day)}: ${plural(days[on]!.sent, 'recipient')}`}</p></figcaption>
      <div className="plot" onMouseLeave={() => setOn(null)}>
        {[top, top / 2, 0].map((v) => <span key={v} className="grid num" style={{ bottom: `${(v / top) * 100}%` }}><i>{v}</i></span>)}
        <div className="bars" aria-hidden="true">{days.map((d, i) => <div key={d.day} className={on === i ? 'on' : ''} onMouseEnter={() => setOn(i)} onClick={() => setOn(i)}><i style={{ height: `${(d.sent / top) * 100}%` }} /></div>)}</div>
      </div>
      <div className="axis small muted" aria-hidden="true"><span>{label(days[0]!.day)}</span><span>{label(days[7]!.day)}</span><span>Today</span></div>
      <details className="small"><summary>Show as a table</summary><table><thead><tr><th>Day</th><th>Recipients</th></tr></thead><tbody>{days.map((d) => <tr key={d.day}><td>{label(d.day)}</td><td className="num">{d.sent}</td></tr>)}</tbody></table></details>
    </figure>
  );
}

const ago = (at: string | null) => (at ? shortDate(at) : 'Never');
/** Hands the browser a file the server has just written and recorded. */
function save(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv' }));
  Object.assign(document.createElement('a'), { href: url, download: `${name}-${new Date().toISOString().slice(0, 10)}.csv` }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
function ExportButton({ path, body, name }: { path: string; body: object; name: string }) {
  const a = useAction();
  const toast = useToast();
  const client = useQueryClient();
  return <div className="stack tight"><Button busy={a.busy} onClick={() => a.run(async () => {
    const out = await post<{ rows: number; total: number; csv: string }>(path, body);
    save(name, out.csv); client.invalidateQueries({ queryKey: ['admin', 'audit'] });
    toast(out.rows < out.total ? `Exported the first ${out.rows.toLocaleString()} of ${out.total.toLocaleString()}. Narrow the search for the rest.` : `Exported ${plural(out.rows, 'row')}`);
  })}><Download size={16} aria-hidden />Export</Button>{a.error && <p className="small" role="alert" style={{ color: 'var(--danger)' }}>{a.error.message}</p>}</div>;
}

function Overview() {
  const q = useAdmin('overview');
  return <Loaded q={q}>{(d) => { const m = d.mailboxes; const Row = ({ to, label, n }: { to?: string; label: ReactNode; n: ReactNode }) => <li><span className="grow">{label}</span>{to ? <Link className="num" to={to}>{n}</Link> : <b className="num nowrap">{n}</b>}</li>; return (
    <>
      {d.ownership && d.ownership.ready < d.ownership.needed && <Notice kind="bad">
        <b>{d.ownership.ready ? 'Only one owner could recover Tomex.' : 'No owner is fully set up to recover Tomex.'}</b> You need {d.ownership.needed}, each with their own password, two-step sign-in and a confirmed recovery email outside Tomex. {d.ownership.owners.length < d.ownership.needed && 'Open a trusted person’s mailbox and change their role to owner.'}
        {d.ownership.owners.some((o: any) => o.gaps.length) && <ul className="plain-list">{d.ownership.owners.filter((o: any) => o.gaps.length).map((o: any) => <li key={o.id}><Link to={`/admin/accounts/${o.id}`}>{o.address}</Link>: {o.gaps.join(', ')}</li>)}</ul>}
      </Notice>}
      {d.queues.damaged > 0 && <Notice kind="bad"><b>{plural(d.queues.damaged, 'stored file')} changed or damaged.</b> {d.queues.damaged === 1 ? 'It is' : 'They are'} locked. Check who holds the storage keys, then restore from a backup.</Notice>}
      <dl className="stats">
        <div><dt>Mailboxes</dt><dd className="num">{m.total.toLocaleString()}</dd><p>{m.awaitingSetup ? <Link to="/admin/accounts?need=setup">{m.awaitingSetup} waiting for setup</Link> : 'All set up'}</p></div>
        <div><dt>Two-step sign-in</dt><dd className="num">{m.twoStep}<span className="of"> of {m.active}</span></dd><p>{m.active > m.twoStep ? <Link to="/admin/accounts?need=two_step">See who’s missing</Link> : 'Every active mailbox'}</p></div>
        <div><dt>Mail stored</dt><dd>{bytes(m.storage)}</dd><p>across every mailbox</p></div>
        <div><dt>Refused in 14 days</dt><dd className="num">{d.inbound.rejected.toLocaleString()}</dd><p>{d.inbound.rejected ? <Link to="/admin/delivery?incoming=rejected">See why</Link> : 'Nothing turned away'}</p></div>
      </dl>
      <div className="admin-two">
        <div className="stack">
          <section className="panel"><h2>Systems</h2><ul className="rows">{d.health.map((c: any) => { const [l, tone, Icon] = STATES[c.state]!; return <li key={c.name} className="wrap"><span className="grow">{c.name}</span><span className={`tag ${tone}`}><Icon size={14} aria-hidden />{l}</span></li>; })}</ul></section>
          <Volume days={d.volume} />
        </div>
        <div className="stack">
          <section className="panel"><h2>By status</h2><ul className="rows">{['active', 'suspended', 'deactivated', 'archived', ...(m.closing ? ['closing'] : [])].map((s) => <Row key={s} label={<StatusTag s={s} />} n={m[s].toLocaleString()} to={`/admin/accounts?status=${s}`} />)}{m.noRecovery > 0 && <Row label="No confirmed recovery email" n={m.noRecovery} to="/admin/accounts?need=recovery" />}</ul></section>
          <section className="panel"><h2>Mail flow</h2><ul className="rows">
            <Row label="Last mail received" n={<span className="when">{ago(m.lastReceivedAt)}</span>} /><Row label="Last mail sent" n={<span className="when">{ago(m.lastSentAt)}</span>} />
            <Row label="Waiting to be filed" n={d.queues.inboundWaiting} />{d.queues.inboundFailed > 0 && <Row label={<span className="tag bad">Couldn’t be filed</span>} n={d.queues.inboundFailed} to="/admin/delivery" />}
            <Row label="Waiting to leave" n={d.queues.outgoingWaiting} /><Row label="Files waiting for a virus check" n={d.queues.filesWaiting} /><Row label="Files in quarantine" n={d.queues.quarantined} />{d.ownership && <Row label="Owners ready to recover Tomex" n={`${d.ownership.ready} of ${d.ownership.owners.length}`} />}
          </ul></section>
        </div>
      </div>
      <div className="two">
          <section className="panel"><h2>Incoming, last 14 days</h2><ul className="rows">{['delivered', 'spam', 'rejected', 'deferred'].map((s) => <Row key={s} label={<IncomingTag s={s} />} n={d.inbound[s].toLocaleString()} to={`/admin/delivery?incoming=${s}`} />)}</ul></section>
          <section className="panel"><h2>Outgoing, last 14 days</h2><ul className="rows">{d.deliveries.length ? d.deliveries.map((x: any) => <Row key={x.status} label={<StatusTag s={x.status} />} n={x.n.toLocaleString()} to={`/admin/delivery?status=${x.status}`} />) : <li className="muted">Nothing sent yet.</li>}{d.openReports > 0 && <Row label="Open abuse reports" n={d.openReports} to="/admin/reports" />}</ul></section>
      </div>
    </>
  ); }}</Loaded>;
}
const IncomingTag = ({ s }: { s: string }) => (s === 'deferred' ? <span className="tag warn">Asked to try again</span> : <StatusTag s={s} />);

function Mailboxes() {
  const { id } = useParams();
  const me = useMe();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const [text, setText] = useState(params.get('q') ?? '');
  const [adding, setAdding] = useState(false);
  const q = params.get('q') ?? '', status = params.get('status') ?? '', need = params.get('need') ?? '', sort = params.get('sort') ?? 'newest', page = Number(params.get('page') ?? 0);
  const set = (patch: Record<string, string>) => { const p = new URLSearchParams(params); for (const [k, v] of Object.entries(patch)) if (v) p.set(k, v); else p.delete(k); if (!('page' in patch)) p.delete('page'); setParams(p, { replace: true }); };
  // Paused while a mailbox is open: a late search update would navigate away and close it.
  useEffect(() => { if (id || text === q) return; const t = setTimeout(() => set({ q: text }), 250); return () => clearTimeout(t); }, [text, id]);
  const filter = { q, sort, ...(status ? { status } : {}), ...(need ? { need } : {}) };
  const list = useAdmin(`users?${new URLSearchParams({ ...filter, page: String(page) })}`);
  return (
    <>
      <div className="filters">
        <div className="field grow"><label htmlFor="uq">Search by address, holder or purpose</label><input id="uq" className="input" type="search" value={text} onChange={(e) => setText(e.target.value)} /></div>
        <div className="field"><label htmlFor="us">Show</label><select id="us" className="input" value={need ? `need:${need}` : status} onChange={(e) => { const v = e.target.value; set(v.startsWith('need:') ? { need: v.slice(5), status: '' } : { status: v, need: '' }); }}><option value="">All mailboxes</option><option value="active">Active</option><option value="suspended">Suspended</option><option value="deactivated">Deactivated</option><option value="archived">Archived</option>{status === 'closing' && <option value="closing">Closing</option>}<option value="need:setup">Waiting for setup</option><option value="need:two_step">Without two-step sign-in</option><option value="need:recovery">Without a recovery email</option></select></div>
        <div className="field"><label htmlFor="uo">Order</label><select id="uo" className="input" value={sort} onChange={(e) => set({ sort: e.target.value })}><option value="newest">Newest first</option><option value="name">Address</option><option value="storage">Most storage</option></select></div>
        {me.permissions.includes('audit.read') && <ExportButton path="/admin/users/export" body={filter} name="tomex-mailboxes" />}
        {me.permissions.includes('mailboxes.manage') && <Button kind="primary" onClick={() => setAdding(true)}><Plus size={17} aria-hidden />Create mailbox</Button>}
      </div>
      <Loaded q={list}>{(d) => d.users.length ? <>
        <div className="table-wrap"><table className="table"><thead><tr><th>Mailbox</th><th>Purpose</th><th>Status</th><th>Two-step</th><th className="right">Storage</th><th>Last received</th><th>Last sent</th></tr></thead><tbody>
          {d.users.map((u: any) => <tr key={u.id}><td data-l="Mailbox"><Link className="row user-cell" to={`/admin/accounts/${u.id}?${params}`}><Stamp address={u.address} name={u.address} size={36} /><span className="grow"><b className="cut">{u.address}</b><span className="small muted cut">{u.holder ?? 'No holder recorded'}{u.role !== 'member' && `, ${u.role}`}</span></span></Link></td><td data-l="Purpose" className="purpose">{u.purpose || <span className="muted">Not recorded</span>}</td><td data-l="Status"><StatusTag s={u.status === 'active' && u.setupPending ? 'setup' : u.status} /></td><td data-l="Two-step">{u.twoStep ? 'On' : 'Off'}</td><td data-l="Storage" className="right nowrap">{bytes(u.storage)}</td><td data-l="Last received" className="nowrap">{ago(u.lastReceivedAt)}</td><td data-l="Last sent" className="nowrap">{ago(u.lastSentAt)}</td></tr>)}
        </tbody></table></div>
        <div className="row"><span className="grow small muted">{d.total === 1 ? '1 mailbox' : `${d.total.toLocaleString()} mailboxes`}</span>{page > 0 && <Button kind="small" onClick={() => set({ page: String(page - 1) })}>Previous</Button>}{(page + 1) * d.pageSize < d.total && <Button kind="small" onClick={() => set({ page: String(page + 1) })}>Next</Button>}</div>
      </> : <Empty title="No mailboxes match" action={<Button onClick={() => { setText(''); set({ q: '', status: '', need: '' }); }}>Clear search</Button>} />}</Loaded>
      {adding && <CreateMailbox onClose={() => setAdding(false)} />}
      {id && <MailboxPanel id={id} onClose={() => navigate(`/admin/accounts?${params}`)} />}
    </>
  );
}

type Handoff = { via: 'email'; hours: number } | { via: 'show'; link: string; hours: number };
/** What to do after a link was made. A link is shown only when Tomex has no way to email it. */
function LinkReady({ handoff, contact, onClose, children }: { handoff: Handoff; contact: string; onClose: () => void; children?: ReactNode }) {
  const lasts = handoff.hours === 1 ? 'an hour' : `${handoff.hours} hours`;
  return <>
    {handoff.via === 'email' ? <p>A setup link is on its way to <b>{contact}</b>. It works once and expires in {lasts}. The holder chooses the password, and nobody else sees it.</p> : <>
      <p>Tomex can’t send mail to {contact} yet, so pass this link to the holder yourself, in person or over a channel you trust. It works once and expires in {lasts}.</p>
      <SecretKey label="Setup link" value={handoff.link} />
      <Notice>Whoever opens this link first gets the mailbox. It won’t be shown again, and the activity log records that you saw it.</Notice></>}
    {children}
    <div className="actions"><Button kind="primary" onClick={onClose}>Done</Button></div>
  </>;
}

const NOBODY = { holderName: '', holderContact: '', purpose: '' };
const BLANK = { ...NOBODY, reason: '', twoStep: false, history: '' as '' | 'transfer' | 'fresh', confirmAddress: '', currentPassword: '' };
const HISTORY = [
  ['fresh', 'Archive it and start empty', 'The old mail moves to an archive that nobody can sign in to. The new holder gets an empty mailbox at the same address.'],
  ['transfer', 'Hand it over', 'The new holder can read everything already sent and received here, including anything private.'],
] as const;
/** Asked again where a change could open a mailbox or hand over Tomex. */
const YourPassword = ({ f, set, a }: { f: { currentPassword: string }; set: (e: { target: { value: string } }) => void; a: ReturnType<typeof useAction> }) =>
  <Field label="Your own password" type="password" value={f.currentPassword} onChange={set} error={a.on('currentPassword')} autoComplete="current-password" maxLength={200} hint="To confirm it’s you." />;
function HolderFields({ f, set, a }: { f: typeof NOBODY; set: (k: keyof typeof NOBODY) => (e: { target: { value: string } }) => void; a: ReturnType<typeof useAction> }) {
  return <>
    <Field label="Holder’s full name" value={f.holderName} onChange={set('holderName')} error={a.on('holderName')} autoComplete="off" maxLength={100} hint="One named person. They alone will know the password." />
    <Field label="Holder’s own email" type="email" value={f.holderContact} onChange={set('holderContact')} error={a.on('holderContact')} autoComplete="off" hint="An address they can already open. Setup and recovery links go there." />
    <Field label="What it’s for" value={f.purpose} onChange={set('purpose')} error={a.on('purpose')} autoComplete="off" maxLength={300} placeholder="Claude account for the research team lead" />
  </>;
}
function CreateMailbox({ onClose }: { onClose: () => void }) {
  const domain = useConfig()?.mailDomain ?? '';
  const [f, setF] = useState({ username: '', ...NOBODY });
  const [made, setMade] = useState<{ address: string; handoff: Handoff } | null>(null);
  const a = useAction();
  const client = useQueryClient();
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => { const { value } = e.target; setF((was) => ({ ...was, [k]: value })); a.clear(); };
  const submit = (e: FormEvent) => { e.preventDefault(); a.run(async () => { setMade(await post('/admin/users', f)); client.invalidateQueries({ queryKey: ['admin'] }); }); };
  if (made) return <Dialog title={`${made.address} is ready`} onClose={onClose}><LinkReady handoff={made.handoff} contact={f.holderContact} onClose={onClose} /></Dialog>;
  return (
    <Dialog title="Create a mailbox" onClose={onClose}>
      <form className="stack" onSubmit={submit} noValidate>
        <Field label="Address" value={f.username} onChange={(e) => set('username')({ target: { value: e.target.value.toLowerCase().replace(/@.*$/, '').replace(/\s/g, '') } })} suffix={`@${domain}`} error={a.on('username')} autoFocus autoComplete="off" autoCapitalize="none" spellCheck={false} maxLength={30} />
        <HolderFields f={f} set={set} a={a} />
        {a.general('username', ...Object.keys(NOBODY)) && <Notice kind="bad">{a.general('username', ...Object.keys(NOBODY))}</Notice>}
        <div className="actions"><Button onClick={onClose}>Cancel</Button><Button type="submit" kind="primary" busy={a.busy}>Create mailbox</Button></div>
      </form>
    </Dialog>
  );
}

type Move = 'suspended' | 'active' | 'deactivated' | 'archived' | 'reassign' | 'reset' | 'purpose';
const MOVES: Record<Move, { open: string; title: string; about: string; danger?: boolean; done: string }> = {
  suspended: { open: 'Suspend', title: 'Suspend this mailbox', about: 'The holder is signed out at once and can’t sign in. Mail keeps arriving and is kept. Nothing is deleted.', danger: true, done: 'Mailbox suspended' },
  active: { open: 'Restore', title: 'Restore this mailbox', about: 'The holder can sign in again with the same password and two-step sign-in. Mail that arrived meanwhile is waiting for them.', done: 'Mailbox restored' },
  deactivated: { open: 'Deactivate', title: 'Deactivate this mailbox', about: 'The holder is signed out and can’t sign in. Mail is accepted and kept for a grace period, then refused. Everything in the mailbox stays, and you can restore it.', danger: true, done: 'Mailbox deactivated' },
  archived: { open: 'Archive', title: 'Archive this mailbox', about: 'For keeping records. Mail is refused straight away, and the password, recovery key and two-step sign-in are erased. Everything in the mailbox stays. Only assigning it to a holder opens it again.', danger: true, done: 'Mailbox archived' },
  reassign: { open: 'Reassign', title: 'Assign to someone else', about: 'The current holder is signed out everywhere and loses every way back in, whichever you choose. Both holders are told, and so are the other owners.', danger: true, done: 'Mailbox reassigned' },
  reset: { open: 'Reset access', title: 'Reset access', about: 'For a holder who is locked out, or whose password may be known to someone else. They’re signed out everywhere, and a setup link goes to their confirmed recovery email. You won’t see it.', danger: true, done: 'Access reset. A link is on its way' },
  purpose: { open: 'Edit purpose', title: 'What this mailbox is for', about: '', done: 'Purpose saved' },
};

function MailboxPanel({ id, onClose }: { id: string; onClose: () => void }) {
  const me = useMe();
  const open = useConfig()?.publicService;
  const q = useAdmin(`users/${id}`);
  const client = useQueryClient();
  const toast = useToast();
  const [move, setMove] = useState<Move | null>(null);
  const [f, setF] = useState(BLANK);
  const [role, setRole] = useState<string | null>(null);
  const [linked, setLinked] = useState<{ handoff: Handoff; previousHolderTold?: string; contact: string; archive?: { address: string } | null } | null>(null);
  const navigate = useNavigate();
  const a = useAction();
  const can = (p: string) => me.permissions.includes(p);
  const refresh = () => client.invalidateQueries({ queryKey: ['admin'] });
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => { const { value } = e.target; setF((was) => ({ ...was, [k]: value })); a.clear(); };
  const quick = (path: string, body: object, done: string) => a.run(async () => { await post(`/admin/users/${id}/${path}`, body); await refresh(); toast(done); });
  const choose = (m: Move, purpose = '') => { a.clear(); setF({ ...BLANK, purpose }); setMove(m); };
  const owner = q.data?.role === 'owner';
  const submit = (e: FormEvent) => { e.preventDefault(); a.run(async () => {
    if (move === 'purpose') await api('PUT', `/admin/users/${id}/purpose`, { purpose: f.purpose });
    else if (move === 'reset') await post(`/admin/users/${id}/reset-access`, { reason: f.reason, twoStep: f.twoStep, currentPassword: f.currentPassword });
    else if (move === 'reassign') {
      const { twoStep: _, history, ...rest } = f;
      const done = await post<{ handoff: Handoff; previousHolderTold: string; mailboxId: string; archive: { address: string } | null }>(`/admin/users/${id}/reassign`, { ...rest, ...(history ? { history } : {}) });
      setLinked({ ...done, contact: f.holderContact });
      if (done.mailboxId !== id) navigate(`/admin/accounts/${done.mailboxId}`, { replace: true }); // the address now belongs to a new mailbox
    } else await post(`/admin/users/${id}/status`, { status: move, reason: f.reason, ...(owner ? { currentPassword: f.currentPassword } : {}) });
    await refresh(); toast(MOVES[move!].done); setMove(null);
  }); };
  if (linked) return <Dialog title={linked.previousHolderTold ? 'Mailbox reassigned' : 'New setup link'} onClose={onClose}><LinkReady handoff={linked.handoff} contact={linked.contact} onClose={() => setLinked(null)}>
    {linked.archive && <p>The earlier mail is archived as <b>{linked.archive.address}</b>. The new holder can’t see it.</p>}
    {linked.previousHolderTold && linked.previousHolderTold !== 'queued' && <Notice>{linked.previousHolderTold === 'unreachable' ? 'Tomex can’t send mail to the previous holder yet, so tell them yourself that their access has ended.' : 'The previous holder had no other address on record, so tell them yourself that their access has ended.'}</Notice>}</LinkReady></Dialog>;
  return (
    <Dialog title={role ? 'Change role' : move ? MOVES[move].title : 'Mailbox'} onClose={onClose}>
      <Loaded q={q}>{(u) => {
        const staffLocked = u.role !== 'member' && me.role !== 'owner', self = u.id === me.id, now = u.history.find((h: any) => !h.to);
        if (move) return (
          <form className="stack" onSubmit={submit} noValidate>
            <p><b>{u.address}</b>{now && `, held by ${now.holder}`}</p>
            {MOVES[move].about && <p>{MOVES[move].about}</p>}
            {move === 'reassign' && <>
              <fieldset className="choices"><legend>Mail already in this mailbox</legend>
                {HISTORY.map(([v, title, about]) => <label key={v} className="check"><input type="radio" name="history" checked={f.history === v} onChange={() => { setF({ ...f, history: v, confirmAddress: '' }); a.clear(); }} /><span><b>{title}</b><br /><span className="small muted">{about}</span></span></label>)}
                {a.on('history') && <p className="error" role="alert">{a.on('history')}</p>}
              </fieldset>
              {f.history === 'transfer' && <Field label={`Type ${u.address} to confirm`} value={f.confirmAddress} onChange={set('confirmAddress')} error={a.on('confirmAddress')} autoComplete="off" autoCapitalize="none" spellCheck={false} hint="The new holder will be able to read the previous holder’s mail. This can’t be taken back once they have read it." />}
              {f.history && <p className="small muted">Mail sent to {u.address} from now on goes to the new holder. That includes replies to old messages and password resets for any service still signed up with it.</p>}
              <HolderFields f={f} set={(k) => set(k)} a={a} />
            </>}
            {move === 'purpose' && <Field label="Purpose" value={f.purpose} onChange={set('purpose')} error={a.on('purpose')} maxLength={300} autoFocus />}
            {move === 'reset' && <label className="check"><input type="checkbox" checked={f.twoStep} onChange={(e) => setF({ ...f, twoStep: e.target.checked })} /><span>Also reset two-step sign-in, because they’ve lost their phone and backup codes</span></label>}
            {move !== 'purpose' && <Field label="Reason" value={f.reason} onChange={set('reason')} error={a.on('reason')} maxLength={300} hint="Kept in the activity log." />}
            {(move === 'reassign' || move === 'reset' || (owner && move !== 'purpose')) && <YourPassword f={f} set={set('currentPassword')} a={a} />}
            {a.general(...Object.keys(BLANK)) && <Notice kind="bad">{a.general(...Object.keys(BLANK))}</Notice>}
            <div className="actions"><Button onClick={() => { setMove(null); a.clear(); }}>Go back</Button><Button type="submit" kind={MOVES[move].danger ? 'danger' : 'primary'} busy={a.busy}>{move === 'purpose' ? 'Save purpose' : move === 'reassign' ? 'Reassign mailbox' : move === 'reset' ? 'Reset access' : `${MOVES[move].open} mailbox`}</Button></div>
          </form>
        );
        if (role) return (
          <form className="stack" onSubmit={(e) => { e.preventDefault(); a.run(async () => { await post(`/admin/users/${id}/role`, { role, currentPassword: f.currentPassword }); await refresh(); toast('Role changed'); setRole(null); }); }} noValidate>
            <p>Change <b>{u.address}</b> from {u.role} to <b>{role}</b>?</p>
            {role === 'owner' ? <p>An owner can reassign any mailbox, reset anyone’s access and remove other owners, including you. The holder first needs two-step sign-in and a confirmed recovery email outside Tomex that no other owner uses.</p>
              : u.role === 'owner' && <p>They lose the ability to manage owners and recover mailboxes. Keep at least two owners.</p>}
            <p className="small muted">They’ll be signed out everywhere and told about it. The other owners are told too when ownership changes.</p>
            <YourPassword f={f} set={set('currentPassword')} a={a} />
            {a.general('currentPassword') && <Notice kind="bad">{a.general('currentPassword')}</Notice>}
            <div className="actions"><Button onClick={() => { setRole(null); a.clear(); }}>Go back</Button><Button type="submit" kind={role === 'owner' || u.role === 'owner' ? 'danger' : 'primary'} busy={a.busy}>Change role</Button></div>
          </form>
        );
        const moves: Move[] = self || staffLocked ? [] : [
          ...(u.status === 'suspended' && can('users.suspend') || u.status === 'deactivated' && can('mailboxes.manage') ? ['active' as const] : []),
          ...(u.status === 'active' && can('mailboxes.handover') && !u.setupPending ? ['reset' as const] : []), ...(can('mailboxes.handover') ? ['reassign' as const] : []),
          ...(u.status === 'active' && can('users.suspend') ? ['suspended' as const] : []),
          ...(can('mailboxes.manage') ? [...(['active', 'suspended'].includes(u.status) ? ['deactivated' as const] : []), ...(u.status !== 'archived' ? ['archived' as const] : [])] : []),
        ];
        return (
        <>
          <div className="row"><Stamp address={u.address} name={u.address} size={56} /><div className="grow"><b className="whole">{u.address}</b><span className="muted whole">{now ? `Held by ${now.holder}` : 'No holder recorded'}</span></div><StatusTag s={u.status === 'active' && u.setupPending ? 'setup' : u.status} /></div>
          {u.statusReason && <Notice kind="bad">{STATUS[u.status]![0]} {shortDate(u.statusChangedAt)}: {u.statusReason}</Notice>}
          {u.setupPending && u.status === 'active' && <Notice>
            {u.setupMail?.status === 'bounced' ? `The setup link couldn’t be delivered: ${u.setupMail.detail}` : u.setupMail && ['queued', 'deferred', 'held'].includes(u.setupMail.status) ? `The setup link is waiting to be sent${u.setupMail.detail ? `: ${u.setupMail.detail}` : '.'}` : 'The holder hasn’t chosen a password yet. Mail already arrives and is kept.'}
            {!self && can(u.setupPending === 'created' ? 'mailboxes.manage' : 'mailboxes.handover') && !staffLocked && <div style={{ marginTop: 8 }}><Button kind="small" busy={a.busy} onClick={() => a.run(async () => { const handoff = await post<Handoff>(`/admin/users/${id}/setup-link`); await refresh(); if (handoff.via === 'show') setLinked({ handoff, contact: now?.contact ?? 'the holder' }); else toast('New setup link on its way'); })}>Make a new link</Button></div>}
          </Notice>}
          <div className="row"><p className="grow"><span className="small muted" style={{ display: 'block' }}>What it’s for</span>{now?.purpose || 'Not recorded'}</p>{now && can('mailboxes.manage') && !self && !staffLocked && <Button kind="small" onClick={() => choose('purpose', now.purpose)}>Edit</Button>}</div>
          {u.earlier && <p className="small">Mail from the previous holder is in <Link to={`/admin/accounts/${u.earlier.id}`}>{u.earlier.address}</Link>.</p>}
          {u.replacedBy && <p className="small">This archive holds the earlier mail of <Link to={`/admin/accounts/${u.replacedBy.id}`}>{u.replacedBy.address}</Link>.</p>}
          <dl className="facts"><div><dt>Two-step sign-in</dt><dd>{u.twoStep ? 'On' : 'Off'}</dd></div><div><dt>Recovery email</dt><dd>{u.recoveryEmailVerified ? 'Confirmed' : 'Not confirmed'}</dd></div><div><dt>Last sign-in</dt><dd>{ago(u.lastLoginAt)}</dd></div><div><dt>Signed-in devices</dt><dd>{u.sessions}</dd></div><div><dt>Last received</dt><dd>{ago(u.lastReceivedAt)}</dd></div><div><dt>Last sent</dt><dd>{ago(u.lastSentAt)}</dd></div><div><dt>Sent this week</dt><dd>{plural(u.sentWeek, 'recipient')}, {u.bouncedWeek} bounced</dd></div>{u.reportsAgainst > 0 && <div><dt>Reports against</dt><dd>{u.reportsAgainst}</dd></div>}<div><dt>Storage</dt><dd>{bytes(u.storage.used)} of {bytes(u.storage.limit)}</dd></div></dl>
          <Meter value={u.storage.used} max={u.storage.limit} label="Storage used" />
          {self ? <p className="small muted">This is your own mailbox. Another owner has to change it.</p> : staffLocked ? <p className="small muted">Only an owner can change a staff mailbox.</p> : <>
            {(can('users.plan') || can('users.role')) && <div className="two">
              {can('users.plan') && <div className="field"><label htmlFor="ap">{open ? 'Plan (no payment is taken)' : 'Limits'}</label><select id="ap" className="input" value={u.plan} onChange={(e) => quick('plan', { plan: e.target.value }, open ? 'Plan changed' : 'Limits changed')}><option value="free">{open ? 'Free' : 'Standard'}</option><option value="premium">{open ? 'Premium' : 'Extended'}</option></select>{!open && <p className="hint">Extended has more storage and sending, send later and accent colours.</p>}</div>}
              {can('users.role') && <div className="field"><label htmlFor="ar">Role</label><select id="ar" className="input" value={u.role} disabled={u.status !== 'active'} onChange={(e) => { a.clear(); setF(BLANK); setRole(e.target.value); }}>{['member', 'support', 'operator', 'owner'].map((r) => <option key={r}>{r}</option>)}</select></div>}
            </div>}
            <div className="row wrap">{moves.map((m) => <Button key={m} kind={m === 'active' ? 'primary' : ''} onClick={() => choose(m, m === 'reassign' ? now?.purpose : '')}>{MOVES[m].open}</Button>)}</div>
          </>}
          {a.error && <Notice kind="bad">{a.error.message}</Notice>}
          <details><summary>Holders</summary><ul className="rows small">{u.history.map((h: any) => <li key={h.id}><div className="grow"><b>{h.holder}</b>{h.contact && <span className="muted">, {h.contact}</span>}<p className="muted">{h.purpose || 'No purpose recorded'}</p><p className="muted">{longDate(h.from)} to {h.to ? longDate(h.to) : 'now'}, assigned by {h.by}{h.reason && `. Ended by ${h.endedBy}: ${h.reason}`}</p></div></li>)}</ul></details>
          {u.refused.length > 0 && <details><summary>Mail refused or delayed</summary><ul className="rows small">{u.refused.map((x: any) => <li key={x.id}><div className="grow"><b className="cut">{x.sender || 'Unknown sender'}</b><p className="muted">{x.detail}{x.times > 1 && `, ${x.times} times`}</p></div><time className="muted nowrap">{shortDate(x.at)}</time></li>)}</ul></details>}
          <details><summary>Sign-ins and security</summary><ul className="rows small">{u.events.map((e: any) => <li key={e.id}><span className="grow">{EVENTS[e.kind] ?? e.kind}<span className="muted">, {e.device}, {e.ip}</span></span><time className="muted nowrap">{shortDate(e.at)}</time></li>)}{!u.events.length && <li className="muted">Nothing yet.</li>}</ul></details>
        </>); }}</Loaded>
    </Dialog>
  );
}

const REASONS: Record<string, string> = { spam: 'Spam', phishing: 'Phishing', harassment: 'Harassment', malware: 'Harmful file or link', other: 'Other' };
function Reports() {
  const [status, setStatus] = useState('open');
  const q = useAdmin(`reports?status=${status}`);
  const client = useQueryClient();
  const a = useAction();
  const mark = (id: string, s: string) => a.run(async () => { await post(`/admin/reports/${id}`, { status: s }); await client.invalidateQueries({ queryKey: ['admin'] }); });
  return (
    <>
      <div className="segmented" role="radiogroup" aria-label="Report status">{[['open', 'Open'], ['actioned', 'Actioned'], ['dismissed', 'Dismissed']].map(([v, l]) => <label key={v}><input type="radio" className="sr" name="rs" checked={status === v} onChange={() => setStatus(v!)} /><span>{l}</span></label>)}</div>
      {a.error && <Notice kind="bad">{a.error.message}</Notice>}
      <Loaded q={q}>{(rows) => rows.length ? <ul className="report-list">{rows.map((r: any) => (
        <li key={r.id} className="panel">
          <div className="row wrap"><span className="tag bad">{REASONS[r.reason]}</span><b className="grow cut">{r.sender}</b><time className="small muted">{fullDate(r.createdAt)}</time></div>
          {r.excerpt && <p>Subject: {r.subject || '(none)'}</p>}{r.note && <p>“{r.note}”</p>}
          {r.excerpt ? <details><summary>Excerpt shared by the reporter</summary><p className="excerpt">{r.excerpt}</p></details> : <p className="small muted">The reporter chose not to share the message.</p>}
          <div className="row wrap"><span className="small muted grow">Reported by {r.reporter}. {plural(r.senderReports, 'report')} about this sender.</span>
            {r.senderId && <Link className="btn small" to={`/admin/accounts/${r.senderId}`}>Open mailbox</Link>}
            {status === 'open' ? <><Button kind="small" onClick={() => mark(r.id, 'dismissed')}><X size={16} />Dismiss</Button><Button kind="small primary" onClick={() => mark(r.id, 'actioned')}><Check size={16} />Mark actioned</Button></> : <Button kind="small" onClick={() => mark(r.id, 'open')}>Reopen</Button>}</div>
        </li>))}</ul> : <Empty title={status === 'open' ? 'No open reports' : 'Nothing here yet'}>{status === 'open' ? 'Reports from mailbox holders appear here as they come in.' : undefined}</Empty>}</Loaded>
    </>
  );
}

function Delivery() {
  const [params, setParams] = useSearchParams();
  const status = params.get('status') ?? '', incoming = params.get('incoming') ?? '';
  const q = useAdmin(`delivery?${new URLSearchParams({ ...(status ? { status } : {}), ...(incoming ? { incoming } : {}) })}`);
  const pick = (k: string, v: string) => { const p = new URLSearchParams(params); if (v) p.set(k, v); else p.delete(k); setParams(p, { replace: true }); };
  // Links from the overview are about one of the two lists.
  useEffect(() => { if (q.data && incoming && !status) document.getElementById('incoming')?.scrollIntoView(); }, [Boolean(q.data)]);
  return <Loaded q={q}>{(d) => (
    <>
      {d.worker !== 'up' && <Notice kind="bad">The mail host isn’t responding. Nothing is being sent, received or virus-checked; everything waits in the queue. {d.lastSeen ? `Last heard from ${fullDate(d.lastSeen)}.` : 'It has never reported.'}</Notice>}
      {d.worker === 'up' && d.smtp === 'down' && <Notice kind="bad">The incoming mail server has stopped. Other providers keep trying for several days before giving up.</Notice>}
      {!d.outboundOn && <Notice>Outside delivery is off. {plural(d.held, 'recipient')} held and marked as not sent. <Link to="/admin/domain">See what’s needed</Link></Notice>}
      <div className="filters"><div className="field"><label htmlFor="ds">Outgoing status</label><select id="ds" className="input" value={status} onChange={(e) => pick('status', e.target.value)}><option value="">Any</option>{['delivered', 'accepted', 'queued', 'deferred', 'held', 'bounced'].map((s) => <option key={s} value={s}>{STATUS[s]![0]}</option>)}</select></div><p className="grow small muted" style={{ alignSelf: 'end', paddingBottom: 12 }}>{plural(d.waiting, 'message')} waiting to leave, {plural(d.inboundWaiting, 'message')} waiting to be filed, {plural(d.filesWaiting, 'file')} waiting for a virus check</p></div>
      {d.inboundFailed > 0 && <Notice kind="bad">{plural(d.inboundFailed, 'accepted message')} couldn’t be filed after many tries. Nothing is lost: fix the cause, then run “npm run requeue” on the mail host.</Notice>}
      {d.outgoing.length ? <div className="table-wrap"><table className="table"><thead><tr><th>From</th><th>To</th><th>Status</th><th>Detail</th><th>Updated</th></tr></thead><tbody>{d.outgoing.map((x: any) => <tr key={x.id}><td data-l="From">{x.sender}</td><td data-l="To">{x.recipient}</td><td data-l="Status"><StatusTag s={x.status} /></td><td data-l="Detail" className="small muted">{x.detail || (x.route === 'internal' ? 'Inside Tomex' : `Attempt ${x.attempts}`)}</td><td data-l="Updated" className="nowrap">{shortDate(x.at)}</td></tr>)}</tbody></table></div> : <Empty title="Nothing with this status" />}
      <p className="small muted">Addresses outside Tomex are shown in full only when something went wrong. Subjects and contents are never shown.</p>
      <h2 id="incoming">Incoming from other providers</h2>
      <div className="filters"><div className="field"><label htmlFor="di">Outcome</label><select id="di" className="input" value={incoming} onChange={(e) => pick('incoming', e.target.value)}><option value="">Any</option><option value="delivered">Delivered</option><option value="spam">To Spam</option><option value="rejected">Refused</option><option value="deferred">Asked to try again</option></select></div></div>
      {!d.inboundOn && <Notice>The incoming mail server is off, so nothing new will appear here.</Notice>}
      {d.incoming.length > 0 ? <div className="table-wrap"><table className="table"><thead><tr><th>From</th><th>To</th><th>Outcome</th><th>Detail</th><th>Received</th></tr></thead><tbody>{d.incoming.map((x: any) => <tr key={x.id}><td data-l="From">{x.sender || 'Not given'}</td><td data-l="To">{x.recipient || 'Several'}</td><td data-l="Outcome"><IncomingTag s={x.outcome} /></td><td data-l="Detail" className="small muted">{x.detail || 'Accepted'}{x.times > 1 && `, ${x.times} times`}</td><td data-l="Received" className="nowrap">{shortDate(x.at)}</td></tr>)}</tbody></table></div> : <Empty title="Nothing with this outcome" />}
      <h2>Quarantine</h2>
      {d.quarantine.length ? <div className="table-wrap"><table className="table"><thead><tr><th>Virus</th><th>Direction</th><th>Mailbox</th><th>Size</th><th>Found</th></tr></thead><tbody>{d.quarantine.map((x: any) => <tr key={x.id}><td data-l="Virus">{x.signature}</td><td data-l="Direction">{x.direction === 'incoming' ? 'Incoming' : 'Outgoing'}</td><td data-l="Mailbox">{x.account ?? 'From outside'}</td><td data-l="Size">{bytes(x.size)}</td><td data-l="Found" className="nowrap">{shortDate(x.at)}</td></tr>)}</tbody></table></div> : <p className="small muted">No infected files. Any that are found are locked away here for 30 days, then erased. Nobody can download them.</p>}
    </>
  )}</Loaded>;
}

function Trusted() {
  const q = useAdmin('trusted-senders');
  const client = useQueryClient();
  const toast = useToast();
  const [f, setF] = useState({ pattern: '', note: '' });
  const [gone, setGone] = useState<{ id: string; pattern: string } | null>(null);
  const a = useAction(), b = useAction();
  const refresh = () => client.invalidateQueries({ queryKey: ['admin'] });
  return (
    <>
      <p className="lede">Mail from these senders skips spam scoring, but only when its signature proves they sent it. A message that merely shows a trusted address is scored like any other. Virus checks and blocked file types always apply.</p>
      <Loaded q={q}>{(rows) => rows.length ? <section className="panel"><ul className="rows">{rows.map((t: any) => <li key={t.id}><div className="grow"><b className="cut">{t.pattern}</b><p className="small muted">{t.note}</p><p className="small muted">Added by {t.addedBy}, {longDate(t.at)}</p></div><Button kind="small" onClick={() => { b.clear(); setGone(t); }}>Remove</Button></li>)}</ul></section> : <Empty title="No trusted senders">Every incoming message is scored for spam.</Empty>}</Loaded>
      <section className="panel"><form className="stack" onSubmit={(e) => { e.preventDefault(); a.run(async () => { await post('/admin/trusted-senders', f); setF({ pattern: '', note: '' }); await refresh(); toast('Sender trusted'); }); }}>
        <h2>Trust a sender</h2>
        <div className="two"><Field label="Domain or full address" value={f.pattern} onChange={(e) => { const { value } = e.target; setF((was) => ({ ...was, pattern: value })); a.clear(); }} error={a.on('pattern')} hint="Subdomains are separate: add each one." autoCapitalize="none" spellCheck={false} placeholder="mail.example.com" />
          <Field label="Why you trust it" value={f.note} onChange={(e) => { const { value } = e.target; setF((was) => ({ ...was, note: value })); a.clear(); }} error={a.on('note')} maxLength={200} /></div>
        {a.general('pattern', 'note') && <Notice kind="bad">{a.general('pattern', 'note')}</Notice>}
        <Button type="submit" kind="primary" busy={a.busy} style={{ justifySelf: 'start' }}>Trust sender</Button>
      </form></section>
      {gone && <Dialog title={`Stop trusting ${gone.pattern}?`} onClose={() => setGone(null)}><p>Its mail will be scored for spam like everyone else’s.</p>{b.error && <Notice kind="bad">{b.error.message}</Notice>}<div className="actions"><Button onClick={() => setGone(null)}>Keep it</Button><Button kind="danger" busy={b.busy} onClick={() => b.run(async () => { await api('DELETE', `/admin/trusted-senders/${gone.id}`); setGone(null); await refresh(); })}>Stop trusting</Button></div></Dialog>}
    </>
  );
}

const STATES: Record<string, [string, string, typeof Check]> = { working: ['Working', 'good', Check], configured: ['Configured, confirm with a live test', 'warn', TriangleAlert], down: ['Not responding', 'bad', TriangleAlert], needs_setup: ['Needs outside setup', 'warn', Wrench], not_built: ['Not built', 'bad', CircleDashed] };
const DNS: Record<string, [string, string]> = { match: ['Published', 'good'], different: ['Different value', 'bad'], missing: ['Not published', 'bad'], unknown: ['Couldn’t check', 'warn'] };
function Domain() {
  const q = useAdmin('domain');
  const [dns, setDns] = useState<Record<string, { status: string; found: string[] }> | null>(null);
  const a = useAction();
  return <Loaded q={q}>{(d) => (
    <>
      <section className="panel"><h2>Systems</h2><ul className="rows">{[...d.components].sort((x: any, y: any) => Object.keys(STATES).indexOf(x.state) - Object.keys(STATES).indexOf(y.state)).map((c: any) => { const [l, tone, Icon] = STATES[c.state]!; return <li key={c.name} className="wrap"><div className="grow" style={{ minWidth: 220 }}><b>{c.name}</b><p className="small muted">{c.detail}</p></div><span className={`tag ${tone}`}><Icon size={14} aria-hidden />{l}</span></li>; })}</ul></section>
      <section className="panel stack"><div className="row wrap"><div className="grow"><h2>DNS records for {d.domain}</h2><p className="small muted">Add these where the domain is registered. The check asks public DNS and changes nothing.</p></div><Button busy={a.busy} onClick={() => a.run(async () => setDns(await post('/admin/domain/check')))}>{a.busy ? 'Checking' : 'Check now'}</Button></div>
        {a.error && <Notice kind="bad">{a.error.message}</Notice>}
        <ul className="dns">{d.records.map((r: any) => { const s = dns?.[r.id]; return <li key={r.id}><div className="row wrap"><span className="tag">{r.type}</span><b className="grow">{r.host}</b>{s ? <span className={`tag ${DNS[s.status]![1]}`}>{DNS[s.status]![0]}</span> : <span className="tag">Not checked</span>}</div><p className="small muted">{r.purpose}</p><code>{r.value}</code>{s?.status === 'different' && <p className="small">Found: <code>{s.found.join(' | ')}</code></p>}</li>; })}</ul>
      </section>
    </>
  )}</Loaded>;
}

function Settings() {
  const q = useAdmin('settings');
  return <Loaded q={q}>{(d) => <SettingsForm d={d} />}</Loaded>;
}
function SettingsForm({ d }: { d: { settings: { registration_open: boolean; new_account_daily_limit: number; spam_threshold: number; deactivated_grace_days: number; setup_link_hours: number }; plans: Plan[] } }) {
  const [s, setS] = useState(d.settings);
  const open = useConfig()?.publicService;
  const a = useAction();
  const toast = useToast();
  const client = useQueryClient();
  return (
    <>
      <Section title="Platform" about="Changes apply at once and are recorded in the activity log.">
        <form className="stack" onSubmit={(e) => { e.preventDefault(); a.run(async () => { await api('PUT', '/admin/settings', s); client.invalidateQueries({ queryKey: ['admin'] }); toast('Settings saved'); }); }}>
          {open && <label className="check"><input type="checkbox" checked={s.registration_open} onChange={(e) => setS({ ...s, registration_open: e.target.checked })} /><span>Accept new accounts</span></label>}
          <Field label="Days a deactivated mailbox still accepts mail" type="number" min={0} max={365} value={s.deactivated_grace_days} onChange={(e) => setS({ ...s, deactivated_grace_days: e.target.valueAsNumber || 0 })} error={a.on('deactivated_grace_days')} hint="After that, senders are told it isn’t accepting mail. 0 refuses straight away. Nothing already received is deleted." />
          <Field label="Hours a setup link works" type="number" min={1} max={72} value={s.setup_link_hours} onChange={(e) => setS({ ...s, setup_link_hours: e.target.valueAsNumber || 0 })} error={a.on('setup_link_hours')} hint="From 1 to 72. Applies to links made from now on. Shorter is safer." />
          <Field label="Daily recipients for mailboxes under a day old" type="number" min={1} value={s.new_account_daily_limit} onChange={(e) => setS({ ...s, new_account_daily_limit: e.target.valueAsNumber || 0 })} error={a.on('new_account_daily_limit')} />
          <Field label="Spam score that sends mail to Spam" type="number" step="0.5" min={1} max={20} value={s.spam_threshold} onChange={(e) => setS({ ...s, spam_threshold: e.target.valueAsNumber || 0 })} error={a.on('spam_threshold')} hint="Lower catches more and makes more mistakes." />
          {a.general('new_account_daily_limit', 'spam_threshold', 'deactivated_grace_days', 'setup_link_hours') && <Notice kind="bad">{a.general()}</Notice>}
          <Button type="submit" kind="primary" busy={a.busy} style={{ justifySelf: 'start' }}>Save settings</Button>
        </form>
      </Section>
      {d.plans.map((p) => <PlanForm key={p.id} plan={p} />)}
    </>
  );
}
function PlanForm({ plan }: { plan: Plan }) {
  const open = useConfig()?.publicService;
  const name = open ? plan.name : plan.id === 'premium' ? 'Extended' : 'Standard';
  const [p, setP] = useState({ gb: plan.storage_bytes / 1024 ** 3, send: plan.daily_send_limit, labels: plan.max_labels, rules: plan.max_rules });
  const a = useAction();
  const toast = useToast();
  const client = useQueryClient();
  const num = (k: keyof typeof p) => ({ type: 'number', min: 1, value: p[k], onChange: (e: any) => setP({ ...p, [k]: e.target.valueAsNumber || 0 }) });
  return (
    <Section title={open ? `${name} plan` : `${name} limits`} about={open ? 'Limits for everyone on this plan.' : 'Storage and sending limits for every mailbox given this set.'}>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); a.run(async () => { await api('PUT', `/admin/plans/${plan.id}`, { storage_bytes: Math.round(p.gb * 1024 ** 3), daily_send_limit: p.send, max_labels: p.labels, max_rules: p.rules }); client.invalidateQueries({ queryKey: ['config'] }); toast(`${name} limits saved`); }); }}>
        <div className="two"><Field label="Storage in GB" {...num('gb')} /><Field label="Recipients a day" {...num('send')} /><Field label="Labels" {...num('labels')} /><Field label="Rules" {...num('rules')} /></div>
        {a.error && <Notice kind="bad">{a.error.message}</Notice>}
        <Button type="submit" busy={a.busy} style={{ justifySelf: 'start' }}>Save {name} limits</Button>
      </form>
    </Section>
  );
}

function Audit() {
  const [text, setText] = useState('');
  const [f, setF] = useState({ q: '', from: '', to: '' });
  const [page, setPage] = useState(0);
  useEffect(() => { const t = setTimeout(() => { setF((was) => (was.q === text ? was : { ...was, q: text })); setPage(0); }, 250); return () => clearTimeout(t); }, [text]);
  const filter = Object.fromEntries(Object.entries(f).filter(([, v]) => v));
  const q = useAdmin(`audit?${new URLSearchParams({ ...filter, page: String(page) })}`);
  const day = (k: 'from' | 'to') => ({ type: 'date', className: 'input', value: f[k], onChange: (e: { target: { value: string } }) => { setF({ ...f, [k]: e.target.value }); setPage(0); } });
  return (
    <>
      <div className="filters">
        <div className="field grow"><label htmlFor="aq">Search by person, action, mailbox or detail</label><input id="aq" className="input" type="search" value={text} onChange={(e) => setText(e.target.value)} /></div>
        <div className="field"><label htmlFor="af">From</label><input id="af" {...day('from')} /></div><div className="field"><label htmlFor="at">To</label><input id="at" {...day('to')} /></div>
        <ExportButton path="/admin/audit/export" body={filter} name="tomex-activity" />
      </div>
      <Loaded q={q}>{(d) => d.entries.length ? <>
        <div className="table-wrap"><table className="table"><thead><tr><th>Who</th><th>Did what</th><th>To</th><th>Detail</th><th>When</th></tr></thead><tbody>{d.entries.map((r: any) => <tr key={r.id}><td data-l="Who">{r.actor}</td><td data-l="Did what"><b>{r.action}</b></td><td data-l="To" className="nowrap">{r.target || 'Platform'}</td><td data-l="Detail" className="small muted">{r.detail}</td><td data-l="When" className="nowrap">{fullDate(r.at)}</td></tr>)}</tbody></table></div>
        <div className="row"><span className="grow small muted">{d.total === 1 ? '1 entry' : `${d.total.toLocaleString()} entries`}. Entries can’t be edited or deleted.</span>{page > 0 && <Button kind="small" onClick={() => setPage(page - 1)}>Previous</Button>}{(page + 1) * d.pageSize < d.total && <Button kind="small" onClick={() => setPage(page + 1)}>Next</Button>}</div>
      </> : <Empty title={Object.keys(filter).length ? 'No entries match' : 'Nothing recorded yet'}>{Object.keys(filter).length ? 'Try fewer words or a wider range of dates.' : 'Every change made in this panel is listed here.'}</Empty>}</Loaded>
    </>
  );
}
