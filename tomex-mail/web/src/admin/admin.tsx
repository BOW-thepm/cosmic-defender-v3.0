import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Check, CircleDashed, Flag, Gauge, Globe, ScrollText, Send, SlidersHorizontal, TriangleAlert, Users, Wrench, X } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { Link, NavLink, useNavigate, useParams, useSearchParams } from 'react-router';
import { api, get, post, useMe, type Plan } from '../api.ts';
import { EVENTS, Section } from '../account/account.tsx';
import { bytes, fullDate, longDate, plural, shortDate } from '../format.ts';
import { Logo, Stamp } from '../stamp.tsx';
import { Button, Dialog, Empty, Field, LoadError, Meter, Notice, Skeletons, useAction, useTitle, useToast } from '../ui.tsx';

const SECTIONS = [
  { id: 'overview', name: 'Overview', icon: Gauge, needs: 'users.read', view: Overview }, { id: 'accounts', name: 'Accounts', icon: Users, needs: 'users.read', view: Accounts },
  { id: 'reports', name: 'Abuse reports', icon: Flag, needs: 'reports.manage', view: Reports }, { id: 'delivery', name: 'Delivery', icon: Send, needs: 'delivery.read', view: Delivery },
  { id: 'domain', name: 'Domain and systems', icon: Globe, needs: 'domain.read', view: Domain }, { id: 'settings', name: 'Settings', icon: SlidersHorizontal, needs: 'settings.manage', view: Settings },
  { id: 'audit', name: 'Audit log', icon: ScrollText, needs: 'audit.read', view: Audit },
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

const STATUS: Record<string, [string, string]> = { delivered: ['Delivered', 'good'], accepted: ['Accepted by provider', 'good'], queued: ['Queued', 'warn'], deferred: ['Retrying', 'warn'], held: ['Held, no route out', 'bad'], bounced: ['Bounced', 'bad'], active: ['Active', 'good'], suspended: ['Suspended', 'bad'], closing: ['Closing', 'warn'], spam: ['To Spam', 'warn'], rejected: ['Refused', 'bad'] };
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

function Overview() {
  const q = useAdmin('overview');
  return <Loaded q={q}>{(d) => (
    <>
      <dl className="stats">
        <div><dt>Accounts</dt><dd className="num">{d.users.total.toLocaleString()}</dd><p>{d.users.joined} joined this week</p></div>
        <div><dt>Active this week</dt><dd className="num">{d.users.active.toLocaleString()}</dd><p>{d.users.suspended} suspended</p></div>
        <div><dt>Mail stored</dt><dd>{bytes(d.users.storage)}</dd><p>across every mailbox</p></div>
        <div><dt>Open reports</dt><dd className="num">{d.openReports}</dd><p>{d.openReports ? <Link to="/admin/reports">Review them</Link> : 'Nothing waiting'}</p></div>
      </dl>
      <div className="admin-two">
        <Volume days={d.volume} />
        <div className="stack">
          <section className="panel"><h2>Outcomes, last 14 days</h2><ul className="rows">{d.deliveries.length ? d.deliveries.map((x: any) => <li key={x.status}><span className="grow"><StatusTag s={x.status} /></span><Link className="num" to={`/admin/delivery?status=${x.status}`}>{x.n.toLocaleString()}</Link></li>) : <li className="muted">Nothing sent yet.</li>}</ul></section>
          <section className="panel"><h2>Plans</h2><ul className="rows">{d.plans.map((p: any) => <li key={p.name}><span className="grow">{p.name}{p.interested > 0 && <span className="small muted"> ({p.interested} asked about Premium)</span>}</span><b className="num">{p.n.toLocaleString()}</b></li>)}</ul></section>
        </div>
      </div>
    </>
  )}</Loaded>;
}

function Accounts() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const [text, setText] = useState(params.get('q') ?? '');
  const q = params.get('q') ?? '', status = params.get('status') ?? '', sort = params.get('sort') ?? 'newest', page = Number(params.get('page') ?? 0);
  const set = (patch: Record<string, string>) => { const p = new URLSearchParams(params); for (const [k, v] of Object.entries(patch)) if (v) p.set(k, v); else p.delete(k); if (!('page' in patch)) p.delete('page'); setParams(p, { replace: true }); };
  // Paused while an account is open: a late search update would navigate away and close it.
  useEffect(() => { if (id || text === q) return; const t = setTimeout(() => set({ q: text }), 250); return () => clearTimeout(t); }, [text, id]);
  const list = useAdmin(`users?${new URLSearchParams({ q, sort, page: String(page), ...(status ? { status } : {}) })}`);
  return (
    <>
      <div className="filters">
        <div className="field grow"><label htmlFor="uq">Search by name or address</label><input id="uq" className="input" type="search" value={text} onChange={(e) => setText(e.target.value)} /></div>
        <div className="field"><label htmlFor="us">Status</label><select id="us" className="input" value={status} onChange={(e) => set({ status: e.target.value })}><option value="">Any</option><option value="active">Active</option><option value="suspended">Suspended</option><option value="closing">Closing</option></select></div>
        <div className="field"><label htmlFor="uo">Order</label><select id="uo" className="input" value={sort} onChange={(e) => set({ sort: e.target.value })}><option value="newest">Newest first</option><option value="storage">Most storage</option></select></div>
      </div>
      <Loaded q={list}>{(d) => d.users.length ? <>
        <div className="table-wrap"><table className="table"><thead><tr><th>Account</th><th>Status</th><th>Plan</th><th>Role</th><th className="right">Storage</th><th>Last sign-in</th></tr></thead><tbody>
          {d.users.map((u: any) => <tr key={u.id}><td data-l="Account"><Link className="row user-cell" to={`/admin/accounts/${u.id}?${params}`}><Stamp address={u.address} name={u.name} size={36} /><span className="grow"><b className="cut">{u.name}</b><span className="small muted cut">{u.address}</span></span></Link></td><td data-l="Status"><StatusTag s={u.status} /></td><td data-l="Plan">{u.plan === 'premium' ? 'Premium' : 'Free'}</td><td data-l="Role">{u.role}</td><td data-l="Storage" className="right">{bytes(u.storage)}</td><td data-l="Last sign-in" className="nowrap">{u.lastLoginAt ? shortDate(u.lastLoginAt) : 'Never'}</td></tr>)}
        </tbody></table></div>
        <div className="row"><span className="grow small muted">{plural(d.total, 'account')}</span>{page > 0 && <Button kind="small" onClick={() => set({ page: String(page - 1) })}>Previous</Button>}{(page + 1) * d.pageSize < d.total && <Button kind="small" onClick={() => set({ page: String(page + 1) })}>Next</Button>}</div>
      </> : <Empty title="No accounts match" action={<Button onClick={() => { setText(''); set({ q: '', status: '' }); }}>Clear search</Button>} />}</Loaded>
      {id && <AccountPanel id={id} onClose={() => navigate(`/admin/accounts?${params}`)} />}
    </>
  );
}

function AccountPanel({ id, onClose }: { id: string; onClose: () => void }) {
  const me = useMe();
  const q = useAdmin(`users/${id}`);
  const client = useQueryClient();
  const toast = useToast();
  const [reason, setReason] = useState<string | null>(null);
  const a = useAction();
  const can = (p: string) => me.permissions.includes(p);
  const change = (path: string, body: object, done: string) => a.run(async () => { await post(`/admin/users/${id}/${path}`, body); setReason(null); await client.invalidateQueries({ queryKey: ['admin'] }); toast(done); });
  return (
    <Dialog title="Account" onClose={onClose}>
      <Loaded q={q}>{(u) => { const staffLocked = u.role !== 'member' && me.role !== 'owner'; const self = u.id === me.id; return (
        <>
          <div className="row"><Stamp address={u.address} name={u.name} size={56} /><div className="grow"><b className="cut" style={{ display: 'block' }}>{u.name}</b><span className="muted cut" style={{ display: 'block' }}>{u.address}</span></div><StatusTag s={u.status} /></div>
          {u.statusReason && <Notice kind="bad">Suspended: {u.statusReason}</Notice>}
          <dl className="facts"><div><dt>Joined</dt><dd>{longDate(u.createdAt)}</dd></div><div><dt>Two-step sign-in</dt><dd>{u.twoStep ? 'On' : 'Off'}</dd></div><div><dt>Signed-in devices</dt><dd>{u.sessions}</dd></div><div><dt>Sent this week</dt><dd>{plural(u.sentWeek, 'recipient')}, {u.bouncedWeek} bounced</dd></div><div><dt>Reports against</dt><dd>{u.reportsAgainst}</dd></div><div><dt>Storage</dt><dd>{bytes(u.storage.used)} of {bytes(u.storage.limit)}</dd></div></dl>
          <Meter value={u.storage.used} max={u.storage.limit} label="Storage used" />
          {self ? <p className="small muted">This is your own account. Another owner has to change it.</p> : <>
            <div className="two">
              {can('users.plan') && <div className="field"><label htmlFor="ap">Plan (no payment is taken)</label><select id="ap" className="input" value={u.plan} onChange={(e) => change('plan', { plan: e.target.value }, 'Plan changed')}><option value="free">Free</option><option value="premium">Premium</option></select></div>}
              {can('users.role') && <div className="field"><label htmlFor="ar">Role</label><select id="ar" className="input" value={u.role} onChange={(e) => change('role', { role: e.target.value }, 'Role changed')}>{['member', 'support', 'operator', 'owner'].map((r) => <option key={r}>{r}</option>)}</select></div>}
            </div>
            {can('users.suspend') && !staffLocked && (u.status === 'suspended' ? <Button onClick={() => change('restore', {}, 'Account restored')} busy={a.busy}>Restore account</Button> : reason === null ? <Button kind="danger" onClick={() => setReason('')}>Suspend account</Button> : (
              <form className="stack" onSubmit={(e) => { e.preventDefault(); change('suspend', { reason }, 'Account suspended'); }}><Field label="Reason for suspending" autoFocus value={reason} onChange={(e) => setReason(e.target.value)} error={a.error?.message} hint="Kept in the audit log. They’ll be signed out at once and can’t send or receive." /><div className="actions"><Button onClick={() => setReason(null)}>Cancel</Button><Button type="submit" kind="danger" busy={a.busy}>Suspend account</Button></div></form>))}
          </>}
          {a.error && reason === null && <Notice kind="bad">{a.error.message}</Notice>}
          <details><summary>Recent activity</summary><ul className="rows small">{u.events.map((e: any) => <li key={e.id}><span className="grow">{EVENTS[e.kind] ?? e.kind}<span className="muted">, {e.device}, {e.ip}</span></span><time className="muted nowrap">{shortDate(e.at)}</time></li>)}</ul></details>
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
          <p>Subject: {r.subject || '(none)'}</p>{r.note && <p>“{r.note}”</p>}
          {r.excerpt ? <details><summary>Excerpt shared by the reporter</summary><p className="excerpt">{r.excerpt}</p></details> : <p className="small muted">The reporter chose not to share the message.</p>}
          <div className="row wrap"><span className="small muted grow">Reported by {r.reporter}. {plural(r.senderReports, 'report')} about this sender.</span>
            {r.senderId && <Link className="btn small" to={`/admin/accounts/${r.senderId}`}>Open account</Link>}
            {status === 'open' ? <><Button kind="small" onClick={() => mark(r.id, 'dismissed')}><X size={16} />Dismiss</Button><Button kind="small primary" onClick={() => mark(r.id, 'actioned')}><Check size={16} />Mark actioned</Button></> : <Button kind="small" onClick={() => mark(r.id, 'open')}>Reopen</Button>}</div>
        </li>))}</ul> : <Empty title={status === 'open' ? 'No open reports' : 'Nothing here yet'}>{status === 'open' ? 'Reports from members appear here as they come in.' : undefined}</Empty>}</Loaded>
    </>
  );
}

function Delivery() {
  const [params, setParams] = useSearchParams();
  const status = params.get('status') ?? '';
  const q = useAdmin(`delivery${status ? `?status=${status}` : ''}`);
  return <Loaded q={q}>{(d) => (
    <>
      {d.worker !== 'up' && <Notice kind="bad">The mail host isn’t responding. Nothing is being sent, received or virus-checked; everything waits in the queue. {d.lastSeen ? `Last heard from ${fullDate(d.lastSeen)}.` : 'It has never reported.'}</Notice>}
      {d.worker === 'up' && d.smtp === 'down' && <Notice kind="bad">The incoming mail server has stopped. Other providers keep trying for several days before giving up.</Notice>}
      {!d.outboundOn && <Notice>Outside delivery is off. {plural(d.held, 'recipient')} held and marked as not sent. <Link to="/admin/domain">See what’s needed</Link></Notice>}
      <div className="filters"><div className="field"><label htmlFor="ds">Outgoing status</label><select id="ds" className="input" value={status} onChange={(e) => setParams(e.target.value ? { status: e.target.value } : {}, { replace: true })}><option value="">Any</option>{['delivered', 'accepted', 'queued', 'deferred', 'held', 'bounced'].map((s) => <option key={s} value={s}>{STATUS[s]![0]}</option>)}</select></div><p className="grow small muted" style={{ alignSelf: 'end', paddingBottom: 12 }}>{plural(d.waiting, 'message')} waiting to leave, {plural(d.inboundWaiting, 'message')} waiting to be filed, {plural(d.filesWaiting, 'file')} waiting for a virus check</p></div>
      {d.inboundFailed > 0 && <Notice kind="bad">{plural(d.inboundFailed, 'accepted message')} couldn’t be filed after many tries. Nothing is lost: fix the cause, then run “npm run requeue” on the mail host.</Notice>}
      {d.outgoing.length ? <div className="table-wrap"><table className="table"><thead><tr><th>From</th><th>To</th><th>Status</th><th>Detail</th><th>Updated</th></tr></thead><tbody>{d.outgoing.map((x: any) => <tr key={x.id}><td data-l="From">{x.sender}</td><td data-l="To">{x.recipient}</td><td data-l="Status"><StatusTag s={x.status} /></td><td data-l="Detail" className="small muted">{x.detail || (x.route === 'internal' ? 'Inside Tomex' : `Attempt ${x.attempts}`)}</td><td data-l="Updated" className="nowrap">{shortDate(x.at)}</td></tr>)}</tbody></table></div> : <Empty title="Nothing with this status" />}
      <h2>Incoming from other providers</h2>
      {!d.inboundOn && <Notice>The incoming mail server is off, so nothing new will appear here.</Notice>}
      {d.incoming.length > 0 && <div className="table-wrap"><table className="table"><thead><tr><th>From</th><th>To</th><th>Outcome</th><th>Detail</th><th>Received</th></tr></thead><tbody>{d.incoming.map((x: any) => <tr key={x.id}><td data-l="From">{x.sender}</td><td data-l="To">{x.recipient}</td><td data-l="Outcome"><StatusTag s={x.outcome} /></td><td data-l="Detail" className="small muted">{x.detail || 'Accepted'}</td><td data-l="Received" className="nowrap">{shortDate(x.at)}</td></tr>)}</tbody></table></div>}
      <h2>Quarantine</h2>
      {d.quarantine.length ? <div className="table-wrap"><table className="table"><thead><tr><th>Virus</th><th>Direction</th><th>Account</th><th>Size</th><th>Found</th></tr></thead><tbody>{d.quarantine.map((x: any) => <tr key={x.id}><td data-l="Virus">{x.signature}</td><td data-l="Direction">{x.direction === 'incoming' ? 'Incoming' : 'Outgoing'}</td><td data-l="Account">{x.account ?? 'From outside'}</td><td data-l="Size">{bytes(x.size)}</td><td data-l="Found" className="nowrap">{shortDate(x.at)}</td></tr>)}</tbody></table></div> : <p className="small muted">No infected files. Any that are found are locked away here for 30 days, then erased. Nobody can download them.</p>}
    </>
  )}</Loaded>;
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
function SettingsForm({ d }: { d: { settings: { registration_open: boolean; new_account_daily_limit: number; spam_threshold: number }; plans: Plan[] } }) {
  const [s, setS] = useState(d.settings);
  const a = useAction();
  const toast = useToast();
  const client = useQueryClient();
  return (
    <>
      <Section title="Platform" about="Changes apply at once and are recorded in the audit log.">
        <form className="stack" onSubmit={(e) => { e.preventDefault(); a.run(async () => { await api('PUT', '/admin/settings', s); client.invalidateQueries({ queryKey: ['admin'] }); toast('Settings saved'); }); }}>
          <label className="check"><input type="checkbox" checked={s.registration_open} onChange={(e) => setS({ ...s, registration_open: e.target.checked })} /><span>Accept new accounts</span></label>
          <Field label="Daily recipients for accounts under a day old" type="number" min={1} value={s.new_account_daily_limit} onChange={(e) => setS({ ...s, new_account_daily_limit: e.target.valueAsNumber || 0 })} error={a.on('new_account_daily_limit')} />
          <Field label="Spam score that sends mail to Spam" type="number" step="0.5" min={1} max={20} value={s.spam_threshold} onChange={(e) => setS({ ...s, spam_threshold: e.target.valueAsNumber || 0 })} error={a.on('spam_threshold')} hint="Lower catches more and makes more mistakes." />
          {a.general('new_account_daily_limit', 'spam_threshold') && <Notice kind="bad">{a.general()}</Notice>}
          <Button type="submit" kind="primary" busy={a.busy} style={{ justifySelf: 'start' }}>Save settings</Button>
        </form>
      </Section>
      {d.plans.map((p) => <PlanForm key={p.id} plan={p} />)}
    </>
  );
}
function PlanForm({ plan }: { plan: Plan }) {
  const [p, setP] = useState({ gb: plan.storage_bytes / 1024 ** 3, send: plan.daily_send_limit, labels: plan.max_labels, rules: plan.max_rules });
  const a = useAction();
  const toast = useToast();
  const client = useQueryClient();
  const num = (k: keyof typeof p) => ({ type: 'number', min: 1, value: p[k], onChange: (e: any) => setP({ ...p, [k]: e.target.valueAsNumber || 0 }) });
  return (
    <Section title={`${plan.name} plan`} about="Limits for everyone on this plan.">
      <form className="stack" onSubmit={(e) => { e.preventDefault(); a.run(async () => { await api('PUT', `/admin/plans/${plan.id}`, { storage_bytes: Math.round(p.gb * 1024 ** 3), daily_send_limit: p.send, max_labels: p.labels, max_rules: p.rules }); client.invalidateQueries({ queryKey: ['config'] }); toast(`${plan.name} limits saved`); }); }}>
        <div className="two"><Field label="Storage in GB" {...num('gb')} /><Field label="Recipients a day" {...num('send')} /><Field label="Labels" {...num('labels')} /><Field label="Rules" {...num('rules')} /></div>
        {a.error && <Notice kind="bad">{a.error.message}</Notice>}
        <Button type="submit" busy={a.busy} style={{ justifySelf: 'start' }}>Save {plan.name} limits</Button>
      </form>
    </Section>
  );
}

function Audit() {
  const q = useAdmin('audit');
  return <Loaded q={q}>{(rows) => rows.length ? <div className="table-wrap"><table className="table"><thead><tr><th>Who</th><th>Did what</th><th>To</th><th>Detail</th><th>When</th></tr></thead><tbody>{rows.map((r: any) => <tr key={r.id}><td data-l="Who">{r.actor}</td><td data-l="Did what"><b>{r.action}</b></td><td data-l="To">{r.target || 'Platform'}</td><td data-l="Detail" className="small muted">{r.detail}</td><td data-l="When" className="nowrap">{fullDate(r.at)}</td></tr>)}</tbody></table></div> : <Empty title="Nothing recorded yet">Every change made in this panel is listed here.</Empty>}</Loaded>;
}
