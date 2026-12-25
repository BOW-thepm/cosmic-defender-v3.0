import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Bell, Check, ChevronRight, HardDrive, Mailbox, Palette, ShieldCheck, Tags, Trash2, UserRound } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Link, NavLink, useParams } from 'react-router';
import { api, get, post, useConfig, useCounts, useMe, type Label, type Me } from '../api.ts';
import { accountUrl } from '../session.ts';
import { bytes, fullDate, isEmail, longDate, shortDate } from '../format.ts';
import { EditorContent, Toolbar, useRichText } from '../mail/editor.tsx';
import { BOXES, LABEL_COLORS, labelColor } from '../mail/shared.ts';
import { useNotifySetting, type Notify } from '../notify.ts';
import { photoUrl as photo, SwitchAccount } from './switch.tsx';
import { Mailboxes } from './mailboxes.tsx';
import { TwoStep } from './two-step.tsx';
import { Logo, Avatar } from '../brand.tsx';
import { applyLook, type Theme } from '../theme.ts';
import { Button, Dialog, Field, IconButton, LoadError, Meter, Notice, SecretKey, Skeletons, useAction, useTitle, useToast } from '../ui.tsx';

const SECTIONS = [
  { id: 'mailboxes', name: 'Mailboxes', icon: Mailbox, view: Mailboxes },
  { id: 'profile', name: 'Profile', icon: UserRound, view: Profile }, { id: 'security', name: 'Security', icon: ShieldCheck, view: Security },
  { id: 'organise', name: 'Labels and rules', icon: Tags, view: Organise }, { id: 'appearance', name: 'Appearance', icon: Palette, view: Appearance },
  { id: 'notifications', name: 'Notifications', icon: Bell, view: Notifications }, { id: 'storage', name: 'Storage', icon: HardDrive, view: Storage },
] as const;

export function Account() {
  const { section } = useParams();
  const me = useMe();
  const personal = Boolean(useConfig()?.personal);
  const sections = SECTIONS.filter((s) => personal || s.id !== 'mailboxes');
  const current = sections.find((s) => s.id === section);
  useTitle(current?.name ?? 'Account');
  const View = current?.view ?? Profile;
  return (
    <div className={`settings ${current ? 'on-section' : 'on-index'}`}>
      <aside>
        <Link to="/mail/inbox" className="side-logo" aria-label="Tomex inbox"><Logo size={40} /></Link>
        <Link to="/mail/inbox" className="row back-mail"><ArrowLeft size={18} aria-hidden />Back to mail</Link>
        <div className="row me-card"><Avatar address={me.address} name={me.firstName} size={52} photo={photo(me)} /><div className="grow"><b className="cut" style={{ display: 'block' }}>{me.firstName} {me.lastName}</b><span className="small muted cut" style={{ display: 'block' }}>{me.address}</span></div></div>
        <nav aria-label="Account"><ul className="nav-list">
          {sections.map(({ id, name, icon: Icon }) => <li key={id}><NavLink to={`/account/${id}`} className={({ isActive }) => (isActive || (!section && id === 'profile') ? 'active' : '')}><Icon size={19} strokeWidth={1.9} aria-hidden /><span className="grow">{name}</span><ChevronRight size={17} className="chev" aria-hidden /></NavLink></li>)}
        </ul></nav>
        <nav className="switcher" aria-label={personal ? 'Your other mailboxes' : 'Your accounts'}><h2>{personal ? 'Switch mailbox' : 'Accounts on this browser'}</h2><SwitchAccount /></nav>
      </aside>
      <main>
        <Link to="/account" className="row back-index"><ArrowLeft size={18} aria-hidden />Account</Link>
        <h1>{current?.name ?? 'Profile'}</h1>
        <View />
      </main>
    </div>
  );
}
export const useRefreshMe = () => { const c = useQueryClient(); return () => c.invalidateQueries({ queryKey: ['me'] }); };

export function Section({ title, about, children, danger }: { title: string; about?: ReactNode; children: ReactNode; danger?: boolean }) {
  return <section className={`block ${danger ? 'danger-block' : ''}`}><div><h2>{title}</h2>{about && <p className="muted">{about}</p>}</div><div className="stack">{children}</div></section>;
}

function Profile() {
  const me = useMe();
  const personal = useConfig()?.personal;
  const refresh = useRefreshMe();
  const toast = useToast();
  const [f, setF] = useState({ firstName: me.firstName, lastName: me.lastName, signatureHtml: me.signatureHtml });
  const save = useAction();
  const pic = useAction();
  const editor = useRichText(me.signatureHtml, 'Signature', (signatureHtml) => setF((v) => ({ ...v, signatureHtml: signatureHtml === '<p></p>' ? '' : signatureHtml })));
  const upload = (file: File) => pic.run(async () => { const form = new FormData(); form.append('file', file); await api('PUT', '/account/photo', form); await refresh(); toast('Photo updated'); });
  return (
    <>
      <Section title="Your address" about={personal ? `This mailbox is held by ${personal.provider}. Connect and remove mailboxes under Mailboxes.` : 'It belongs to you for as long as you keep the account, and is never given to anyone else.'}>
        <div className="address-card"><Avatar address={me.address} name={me.firstName} size={88} photo={photo(me)} /><div className="grow"><b className="cut">{me.address}</b><p className="small muted">{personal ? 'Connected since' : 'Yours since'} {longDate(me.createdAt)}</p></div></div>
        <div className="row wrap">
          <label className="btn small">{pic.busy ? 'Uploading' : me.hasPhoto ? 'Change photo' : 'Add a photo'}<input type="file" className="sr" accept="image/png,image/jpeg,image/webp" onChange={(e) => { const x = e.target.files?.[0]; if (x) upload(x); e.target.value = ''; }} /></label>
          {me.hasPhoto && <Button kind="small quiet" onClick={() => pic.run(async () => { await api('DELETE', '/account/photo'); await refresh(); })}>Remove photo</Button>}
        </div>
        <p className="small muted">Your photo is only shown to you for now. Other people see your initial.</p>
        {pic.error && <Notice kind="bad">{pic.error.message}</Notice>}
      </Section>
      <Section title="Name and signature" about="Your name appears on everything you send. Your signature is added to new messages.">
        <form className="stack" onSubmit={(e) => { e.preventDefault(); save.run(async () => { await api('PATCH', '/account/profile', f); await refresh(); toast('Profile saved'); }); }}>
          <div className="two"><Field label="First name" value={f.firstName} onChange={(e) => setF({ ...f, firstName: e.target.value })} error={save.on('firstName')} autoComplete="given-name" /><Field label="Last name" value={f.lastName} onChange={(e) => setF({ ...f, lastName: e.target.value })} error={save.on('lastName')} autoComplete="family-name" /></div>
          <div className="field"><span className="label">Signature</span>{editor && <div className="rich-box"><EditorContent editor={editor} /><Toolbar editor={editor} /></div>}</div>
          {save.general('firstName', 'lastName') && <Notice kind="bad">{save.general('firstName', 'lastName')}</Notice>}
          <Button type="submit" kind="primary" busy={save.busy} style={{ justifySelf: 'start' }}>Save profile</Button>
        </form>
      </Section>
      {!personal && <CloseAccount />}
    </>
  );
}

function CloseAccount() {
  const me = useMe();
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState('');
  const [typed, setTyped] = useState('');
  const action = useAction();
  return (
    <Section danger title="Close account" about="You have 30 days to change your mind by signing in. After that your mail is erased and the address is retired.">
      <Button kind="danger" style={{ justifySelf: 'start', alignSelf: 'start' }} onClick={() => setOpen(true)}><Trash2 size={17} />Close my account</Button>
      {open && <Dialog title={`Close ${me.address}?`} onClose={() => setOpen(false)}>
        <form className="stack" onSubmit={(e) => { e.preventDefault(); if (typed !== me.username) return; action.run(async () => { await post('/account/close', { currentPassword: password }); location.assign('/login'); }); }}>
          <p>You’ll be signed out everywhere and new mail to this address will be returned to its sender.</p>
          <Field label={`Type ${me.username} to confirm`} value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" autoCapitalize="none" error={typed && !me.username.startsWith(typed) ? 'That doesn’t match your username.' : null} />
          <Field label="Your password" type="password" value={password} onChange={(e) => { setPassword(e.target.value); action.clear(); }} autoComplete="current-password" error={action.error?.message} />
          <div className="actions"><Button onClick={() => setOpen(false)}>Keep my account</Button><Button type="submit" kind="danger" busy={action.busy} disabled={typed !== me.username || !password}>Close account</Button></div>
        </form>
      </Dialog>}
    </Section>
  );
}

/** Asks for the current password, then hands it to the action it guards. */
export function PasswordGate({ title, about, verb, onClose, run }: { title: string; about: string; verb: string; onClose: () => void; run: (currentPassword: string) => Promise<unknown> }) {
  const [password, setPassword] = useState('');
  const action = useAction();
  return <Dialog title={title} onClose={onClose}><form className="stack" onSubmit={(e) => { e.preventDefault(); action.run(() => run(password)); }}>
    <p>{about}</p><Field label="Your password" type="password" autoFocus value={password} onChange={(e) => { setPassword(e.target.value); action.clear(); }} autoComplete="current-password" error={action.error?.message} />
    <div className="actions"><Button onClick={onClose}>Cancel</Button><Button type="submit" kind="primary" busy={action.busy}>{verb}</Button></div>
  </form></Dialog>;
}

function Security() {
  return <><Password /><TwoStep /><Recovery /><Devices /><Activity /></>;
}

function Password() {
  const toast = useToast();
  const refresh = useQueryClient();
  const [f, setF] = useState({ currentPassword: '', password: '' });
  const a = useAction();
  return (
    <Section title="Password" about="Changing it signs out every other device.">
      <form className="stack" onSubmit={(e) => { e.preventDefault(); a.run(async () => { await post('/account/password', f); setF({ currentPassword: '', password: '' }); toast('Password changed'); refresh.invalidateQueries(); }); }}>
        <Field label="Current password" type="password" value={f.currentPassword} onChange={(e) => { const { value } = e.target; setF((was) => ({ ...was, currentPassword: value })); a.clear(); }} autoComplete="current-password" error={a.on('currentPassword')} />
        <Field label="New password" type="password" value={f.password} onChange={(e) => { const { value } = e.target; setF((was) => ({ ...was, password: value })); a.clear(); }} autoComplete="new-password" error={a.on('password')} hint="At least 10 characters." />
        {a.general('currentPassword', 'password') && <Notice kind="bad">{a.general('currentPassword', 'password')}</Notice>}
        <Button type="submit" busy={a.busy} style={{ justifySelf: 'start' }}>Change password</Button>
      </form>
    </Section>
  );
}

function Recovery() {
  const me = useMe();
  const config = useConfig();
  const refresh = useRefreshMe();
  const toast = useToast();
  const [email, setEmail] = useState(me.recoveryEmail ?? '');
  const [gate, setGate] = useState<'save' | 'key' | null>(null);
  const [key, setKey] = useState<string | null>(null);
  const [touched, setTouched] = useState(false);
  const personal = Boolean(config?.personal);
  const wrong = touched && email && !isEmail(email) ? 'Enter a complete email address, like name@example.com.' : null;
  return (
    <Section title="Getting back in" about={personal ? 'Your recovery key is the only way back if you forget your password.' : 'How you’ll recover the account if you forget your password. A recovery email is optional.'}>
      {!personal && <Field label="Recovery email" type="email" value={email} onChange={(e) => { setEmail(e.target.value); setTouched(false); }} onBlur={() => setTouched(true)} error={wrong}
        hint={me.recoveryEmail && email === me.recoveryEmail ? (me.recoveryEmailVerified ? <span style={{ color: 'var(--ok)' }}>Confirmed</span> : config?.outbound ? 'Not confirmed yet. Open the link we sent, or save again for a new one.' : 'Not confirmed. Tomex can’t email outside addresses yet.') : 'We’ll send a link to confirm it.'} />}
      {!personal && !me.recoveryEmail && !email && <Notice><b>Without a recovery email</b><ul className="plain-list"><li>Your recovery key is the only way back if you forget your password.</li><li>If you lose your phone with two-step sign-in on, only a backup code works.</li><li>Tomex can’t let you in without them, even if you can prove who you are.</li></ul></Notice>}
      {me.recoveryEmail && !email && <Notice>Saving this removes your recovery email. Password reset links will no longer be possible, so make sure you have your recovery key.</Notice>}
      {email && email !== me.recoveryEmail && <p className="small muted">Use an inbox only you can open. Whoever opens it can reset your password.</p>}
      <div className="row wrap">{!personal && <Button onClick={() => { setTouched(true); if (!email || isEmail(email)) setGate('save'); }}>Save recovery details</Button>}<Button kind={personal ? '' : 'quiet'} onClick={() => setGate('key')}>Replace recovery key</Button></div>
      {gate === 'save' && <PasswordGate title="Save recovery details" about="Confirm it’s you before changing how the account is recovered." verb="Save" onClose={() => setGate(null)} run={async (currentPassword) => { await api('PUT', '/account/recovery', { currentPassword, recoveryEmail: email }); await refresh(); setGate(null); toast('Recovery details saved'); }} />}
      {gate === 'key' && <PasswordGate title="Replace your recovery key" about="Your old key stops working straight away." verb="Replace key" onClose={() => setGate(null)} run={async (currentPassword) => { setKey((await post('/account/recovery-key', { currentPassword })).recoveryKey); setGate(null); }} />}
      {key && <Dialog title="Your new recovery key" onClose={() => setKey(null)}><p>Keep it somewhere safe. It won’t be shown again.</p><SecretKey label="Recovery key" value={key} /><div className="actions"><Button kind="primary" onClick={() => setKey(null)}>I’ve saved it</Button></div></Dialog>}
    </Section>
  );
}

function Devices() {
  const q = useQuery({ queryKey: ['sessions'], queryFn: () => get<{ id: string; device: string; ip: string; lastSeenAt: string; current: boolean }[]>('/account/sessions') });
  const toast = useToast();
  const end = async (path: string, done: string) => { try { await api('DELETE', `/account/sessions${path}`); toast(done); } catch (e) { toast((e as Error).message); } q.refetch(); };
  return (
    <Section title="Signed-in devices" about="Sign out anything you don’t recognise, then change your password.">
      {q.isPending ? <Skeletons rows={2} /> : q.error ? <LoadError error={q.error} retry={q.refetch} /> : <>
        <ul className="rows">{q.data.map((s) => <li key={s.id}><div className="grow"><b>{s.device}</b><p className="small muted">{s.current ? 'This device' : `Last used ${fullDate(s.lastSeenAt)}`}, from {s.ip}</p></div>{s.current ? <span className="tag good">Active now</span> : <Button kind="small" onClick={() => end(`/${s.id}`, 'Device signed out')}>Sign out</Button>}</li>)}</ul>
        {q.data.length > 1 && <Button kind="small" style={{ justifySelf: 'start' }} onClick={() => end('', 'Other devices signed out')}>Sign out all other devices</Button>}
      </>}
    </Section>
  );
}

export const EVENTS: Record<string, string> = {
  mailbox_connected: 'Mailbox added', mailbox_reconnected: 'Mailbox reconnected with a new app password', mailbox_removed: 'Mailbox removed',
  account_created: 'Account created', sign_in: 'Signed in', sign_in_failed: 'Wrong password entered', password_changed: 'Password changed', password_reset: 'Password reset', reset_requested: 'Password reset requested',
  recovery_updated: 'Recovery details changed', recovery_key_replaced: 'Recovery key replaced', two_step_on: 'Two-step sign-in turned on', two_step_off: 'Two-step sign-in turned off', backup_codes_replaced: 'Backup codes replaced',
  two_step_recovery_asked: 'Asked to turn off two-step sign-in', two_step_recovery_started: 'Three-day wait to turn off two-step sign-in began', two_step_recovery_cancelled: 'Two-step sign-in kept on', two_step_recovered: 'Two-step sign-in turned off after the wait', account_closing: 'Account closed', account_reopened: 'Account reopened',
};
function Activity() {
  const q = useQuery({ queryKey: ['activity'], queryFn: () => get<{ id: number; kind: string; ip: string; device: string; at: string }[]>('/account/activity') });
  const [all, setAll] = useState(false);
  const personal = Boolean(useConfig()?.personal);
  return (
    <Section title="Recent activity" about={`Tomex also writes to ${personal ? 'the mailbox you connected first' : 'your inbox'} about anything unusual.`}>
      {q.isPending ? <Skeletons rows={4} /> : q.error ? <LoadError error={q.error} retry={q.refetch} /> : <>
        <ul className="rows">{q.data.slice(0, all ? 50 : 6).map((e) => <li key={e.id}><div className="grow"><b style={e.kind === 'sign_in_failed' ? { color: 'var(--danger)' } : undefined}>{EVENTS[e.kind] ?? e.kind}</b><p className="small muted">{e.device}{e.ip && `, from ${e.ip}`}</p></div><time className="small muted nowrap">{shortDate(e.at)}</time></li>)}</ul>
        {q.data.length > 6 && !all && <Button kind="small" style={{ justifySelf: 'start' }} onClick={() => setAll(true)}>Show more</Button>}
      </>}
    </Section>
  );
}

function Swatches({ value, onChange }: { value: string; onChange: (c: string) => void }) {
  return <div className="swatches" role="radiogroup" aria-label="Colour">{LABEL_COLORS.map((c) => <label key={c} title={c}><input type="radio" className="sr" name="colour" checked={value === c} onChange={() => onChange(c)} aria-label={c} /><i style={{ background: labelColor(c) }}>{value === c && <Check size={14} aria-hidden />}</i></label>)}</div>;
}

interface Rule { id: string; field: string; contains: string; action: string; labelId: string | null }
const RULE_FIELDS = { from: 'sender', to: 'recipient', subject: 'subject', body: 'message' };
const RULE_ACTIONS = { label: 'add a label', archive: 'archive it', star: 'star it', important: 'mark it important', read: 'mark it as read', trash: 'move it to Trash' };

function Organise() {
  const me = useMe();
  const labels = useCounts()?.labels;
  const rules = useQuery({ queryKey: ['rules'], queryFn: () => get<Rule[]>('/mail/rules') });
  const client = useQueryClient();
  const refresh = () => { client.invalidateQueries({ queryKey: ['counts'] }); client.invalidateQueries({ queryKey: ['rules'] }); client.invalidateQueries({ queryKey: ['list'] }); };
  const [edit, setEdit] = useState<Partial<Label> | null>(null);
  const [remove, setRemove] = useState<Label | null>(null);
  const [r, setR] = useState({ field: 'from', contains: '', action: 'label', labelId: '' });
  const a = useAction();
  const b = useAction();
  return (
    <>
      <Section title="Labels" about={`A message can have several. You can have ${me.limits.labels}.`}>
        {!labels ? <Skeletons rows={3} /> : <ul className="rows">{labels.map((l) => <li key={l.id}><i className="dot" style={{ background: labelColor(l.color) }} /><b className="grow cut">{l.name}</b><Button kind="small quiet" onClick={() => { a.clear(); setEdit(l); }} aria-label={`Edit ${l.name}`}>Edit</Button><IconButton icon={Trash2} label={`Delete ${l.name}`} edge="right" onClick={() => setRemove(l)} /></li>)}{!labels.length && <li className="muted">No labels yet.</li>}</ul>}
        <Button style={{ justifySelf: 'start' }} onClick={() => { a.clear(); setEdit({ name: '', color: 'sea' }); }}>Add a label</Button>
      </Section>
      <Section title="Rules" about={`Sort new mail as it arrives. You can have ${me.limits.rules}.`}>
        {rules.isPending ? <Skeletons rows={2} /> : rules.error ? <LoadError error={rules.error} retry={rules.refetch} /> : rules.data.length > 0 && <ul className="rows">{rules.data.map((x) => <li key={x.id}><p className="grow">When the {RULE_FIELDS[x.field as keyof typeof RULE_FIELDS]} contains <b>{x.contains}</b>, {x.action === 'label' ? <>label it <b>{labels?.find((l) => l.id === x.labelId)?.name}</b></> : RULE_ACTIONS[x.action as keyof typeof RULE_ACTIONS]}.</p><IconButton icon={Trash2} label="Delete rule" edge="right" onClick={() => b.run(async () => { await api('DELETE', `/mail/rules/${x.id}`); refresh(); })} /></li>)}</ul>}
        <form className="rule-form" onSubmit={(e) => { e.preventDefault(); b.run(async () => { await post('/mail/rules', { ...r, labelId: r.action === 'label' ? r.labelId || labels?.[0]?.id : undefined }); setR({ ...r, contains: '' }); refresh(); }); }}>
          <div className="field"><label htmlFor="rf">When the</label><select id="rf" className="input" value={r.field} onChange={(e) => setR({ ...r, field: e.target.value })}>{Object.entries(RULE_FIELDS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></div>
          <Field label="contains" value={r.contains} onChange={(e) => { setR({ ...r, contains: e.target.value }); b.clear(); }} error={b.on('contains')} />
          <div className="field"><label htmlFor="ra">then</label><select id="ra" className="input" value={r.action} onChange={(e) => setR({ ...r, action: e.target.value })}>{Object.entries(RULE_ACTIONS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></div>
          {r.action === 'label' && <div className="field"><label htmlFor="rl">Label</label><select id="rl" className="input" value={r.labelId || labels?.[0]?.id || ''} onChange={(e) => setR({ ...r, labelId: e.target.value })}>{labels?.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select></div>}
          <Button type="submit" busy={b.busy}>Add rule</Button>
        </form>
        {b.general('contains') && <Notice kind="bad">{b.general('contains')}</Notice>}
      </Section>
      {edit && <Dialog title={edit.id ? 'Edit label' : 'Add a label'} onClose={() => setEdit(null)}><form className="stack" onSubmit={(e) => { e.preventDefault(); a.run(async () => { await api(edit.id ? 'PUT' : 'POST', `/mail/labels${edit.id ? `/${edit.id}` : ''}`, { name: edit.name, color: edit.color }); setEdit(null); refresh(); }); }}>
        <Field label="Name" value={edit.name} autoFocus maxLength={40} onChange={(e) => { setEdit({ ...edit, name: e.target.value }); a.clear(); }} error={a.error?.message} />
        <div className="field"><span className="label">Colour</span><Swatches value={edit.color!} onChange={(color) => setEdit({ ...edit, color })} /></div>
        <div className="actions"><Button onClick={() => setEdit(null)}>Cancel</Button><Button type="submit" kind="primary" busy={a.busy}>{edit.id ? 'Save label' : 'Add label'}</Button></div>
      </form></Dialog>}
      {remove && <Dialog title={`Delete ${remove.name}?`} onClose={() => setRemove(null)}><p>Your messages stay where they are and lose this label. Rules that use it are deleted.</p><div className="actions"><Button onClick={() => setRemove(null)}>Keep label</Button><Button kind="danger" busy={a.busy} onClick={() => a.run(async () => { await api('DELETE', `/mail/labels/${remove.id}`); setRemove(null); refresh(); })}>Delete label</Button></div></Dialog>}
    </>
  );
}

function Appearance() {
  const me = useMe();
  const refresh = useRefreshMe();
  const toast = useToast();
  const set = async (prefs: Partial<Me['prefs']>) => { try { applyLook(prefs as { theme?: Theme; accent?: string }); await api('PATCH', '/account/prefs', prefs); } catch (e) { toast((e as Error).message); } refresh(); };
  const accent = me.prefs.accent ?? 'tomex';
  return (
    <>
      <Section title="Theme"><div className="theme-picks" role="radiogroup" aria-label="Theme">{([['system', 'Match device'], ['light', 'Light'], ['dark', 'Dark']] as const).map(([v, l]) => <label key={v}><input type="radio" name="theme" className="sr" checked={(me.prefs.theme ?? 'system') === v} onChange={() => set({ theme: v })} /><span className={`theme-pic ${v}`} aria-hidden><i /><i /><i /></span><span>{l}</span></label>)}</div></Section>
      <Section title="Accent colour" about="Used for buttons and unread markers.">
        <div className="accents" role="radiogroup" aria-label="Accent colour">{([['tomex', 'Tomex blue', 'var(--brand)'], ['sea', 'Sea', 'var(--l-sea)'], ['brick', 'Brick', 'var(--l-brick)'], ['plum', 'Plum', 'var(--l-plum)']] as const).map(([v, l, c]) => <label key={v}><input type="radio" name="accent" className="sr" checked={accent === v} onChange={() => set({ accent: v })} /><i style={{ background: c }}>{accent === v && <Check size={16} aria-hidden />}</i>{l}</label>)}</div>
      </Section>
      <Section title="Images in messages" about="Loading images can tell the sender when you opened their message."><label className="check"><input type="checkbox" checked={Boolean(me.prefs.loadImages)} onChange={(e) => set({ loadImages: e.target.checked })} /><span>Always load images</span></label></Section>
    </>
  );
}

function Notifications() {
  const { value, set } = useNotifySetting();
  const a = useAction();
  const choose = (v: Notify) => a.run(async () => { const problem = await set(v); if (problem) throw new Error(problem); });
  return (
    <Section title="New mail" about="For this account, on this browser. They appear while a Tomex tab is open in the background.">
      <fieldset className="choices"><legend className="sr">Notify me about</legend>
        {([['all', 'All new mail', 'Everything that reaches your Inbox.'], ['primary', 'Primary only', 'Leaves out Social messages.'], ['off', 'Nothing', '']] as const).map(([v, l, d]) => <label className="check" key={v}><input type="radio" name="notify" checked={value === v} onChange={() => choose(v)} /><span>{l}{d && <span className="small muted" style={{ display: 'block' }}>{d}</span>}</span></label>)}
      </fieldset>
      <p className="small muted">Junk never notifies you.</p>
      {a.error && <Notice kind="bad">{a.error.message}</Notice>}
    </Section>
  );
}

/** The whole mailbox as mbox files, which other mail programs can open. Large mailboxes come in parts. */
function DownloadMail() {
  const q = useQuery({ queryKey: ['export'], queryFn: () => get<{ from: number; to: number; messages: number; bytes: number }[]>('/mail/export'), staleTime: 0 });
  if (!q.data?.length) return null;
  return (
    <Section title="Download your mail" about="A copy of every message, in the mbox format other mail programs can open.">
      <ul className="rows">{q.data.map((p, i) => <li key={p.from}><span className="grow">{q.data.length > 1 ? `Part ${i + 1}` : 'All your mail'}<span className="small muted" style={{ display: 'block' }}>{p.messages.toLocaleString()} {p.messages === 1 ? 'message' : 'messages'}, about {bytes(p.bytes)}</span></span><a className="btn small" download href={accountUrl(`/mail/export/part?from=${p.from}&to=${p.to}`)} aria-label={q.data.length > 1 ? `Download part ${i + 1}` : undefined}>Download</a></li>)}</ul>
    </Section>
  );
}

function Storage() {
  const config = useConfig();
  const q = useQuery({ queryKey: ['storage'], queryFn: () => get<{ used: number; limit: number; attachments: number; folders: { folder: string; count: number; bytes: number }[]; largest: { id: string; folder: string; subject: string; from: string; date: string; size: number }[] }>('/account/storage') });
  if (q.isPending) return <Skeletons rows={4} />;
  if (q.error) return <LoadError error={q.error} retry={q.refetch} />;
  const d = q.data;
  const personal = config?.personal;
  const name = (f: string) => BOXES.find((b) => b.id === f)?.name ?? f;
  return (
    <>
      <Section title="Space used" about={personal ? `The size of this mailbox’s messages. ${personal.provider} shows how much space your plan has.` : 'Messages and their attachments count towards your storage.'}><p className="big-number">{bytes(d.used)}{!personal && <> <span>of {bytes(d.limit)}</span></>}</p>{!personal && <Meter value={d.used} max={d.limit} label="Storage used" />}<p className="small muted">{bytes(d.attachments)} of that is attachments.</p></Section>
      <Section title="By folder" about={personal ? undefined : 'Trash and Junk empty themselves after 30 days.'}><ul className="rows">{d.folders.map((f) => <li key={f.folder}><Link className="grow" to={`/mail/${f.folder}`}>{name(f.folder)}</Link><span className="muted num">{f.count.toLocaleString()} {f.count === 1 ? 'message' : 'messages'}</span><b style={{ minWidth: 72, textAlign: 'right' }}>{bytes(f.bytes)}</b></li>)}</ul></Section>
      <Section title="Largest messages" about="The quickest way to free up space."><ul className="rows">{d.largest.map((m) => <li key={m.id}><Link className="grow cut" to={m.folder === 'drafts' ? `/mail/drafts?compose=${m.id}` : `/mail/${m.folder}/${m.id}`}>{m.subject || '(no subject)'}<span className="small muted cut" style={{ display: 'block' }}>{m.from}, {shortDate(m.date)}</span></Link><b>{bytes(m.size)}</b></li>)}</ul></Section>
      <DownloadMail />
    </>
  );
}
