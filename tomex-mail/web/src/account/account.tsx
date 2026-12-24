import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Check, ChevronRight, Crown, HardDrive, LogOut, Palette, ShieldCheck, Tags, Trash2, UserRound } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Link, NavLink, useParams } from 'react-router';
import { api, get, post, signOut, useConfig, useCounts, useMe, type Label, type Me } from '../api.ts';
import { bytes, fullDate, isEmail, longDate, shortDate } from '../format.ts';
import { EditorContent, Toolbar, useRichText } from '../mail/editor.tsx';
import { BOXES, LABEL_COLORS, labelColor } from '../mail/shared.ts';
import { EnrolTwoStep } from '../pages/setup.tsx';
import { Logo, Stamp } from '../stamp.tsx';
import { applyLook, type Theme } from '../theme.ts';
import { Button, Dialog, Field, IconButton, LoadError, Meter, Notice, SecretKey, Skeletons, useAction, useTitle, useToast } from '../ui.tsx';

const SECTIONS = [
  { id: 'profile', name: 'Profile', icon: UserRound, view: Profile }, { id: 'security', name: 'Security', icon: ShieldCheck, view: Security },
  { id: 'organise', name: 'Labels and rules', icon: Tags, view: Organise }, { id: 'appearance', name: 'Appearance', icon: Palette, view: Appearance },
  { id: 'storage', name: 'Storage', icon: HardDrive, view: Storage }, { id: 'plan', name: 'Plan', icon: Crown, view: PlanPage },
] as const;

export function Account() {
  const { section } = useParams();
  const me = useMe();
  const open = useConfig()?.publicService;
  const sections = SECTIONS.filter((s) => s.id !== 'plan' || open);
  const current = sections.find((s) => s.id === section);
  useTitle(current?.name ?? 'Account');
  const View = current?.view ?? Profile;
  return (
    <div className={`settings ${current ? 'on-section' : 'on-index'}`}>
      <aside>
        <Link to="/mail/inbox" className="row back-mail"><ArrowLeft size={18} aria-hidden />Back to mail</Link>
        <div className="row me-card"><Stamp address={me.address} name={me.firstName} size={52} photo={photo(me)} /><div className="grow"><b className="cut" style={{ display: 'block' }}>{me.firstName} {me.lastName}</b><span className="small muted cut" style={{ display: 'block' }}>{me.address}</span></div></div>
        <nav aria-label="Account"><ul className="nav-list">
          {sections.map(({ id, name, icon: Icon }) => <li key={id}><NavLink to={`/account/${id}`} className={({ isActive }) => (isActive || (!section && id === 'profile') ? 'active' : '')}><Icon size={19} strokeWidth={1.9} aria-hidden /><span className="grow">{name}</span><ChevronRight size={17} className="chev" aria-hidden /></NavLink></li>)}
          <li><button type="button" onClick={signOut}><LogOut size={19} strokeWidth={1.9} aria-hidden />Sign out</button></li>
        </ul></nav>
        <Logo size={22} />
      </aside>
      <main>
        <Link to="/account" className="row back-index"><ArrowLeft size={18} aria-hidden />Account</Link>
        <h1>{current?.name ?? 'Profile'}</h1>
        <View />
      </main>
    </div>
  );
}
const photo = (me: Me) => (me.hasPhoto ? `/api/account/photo?v=${me.photoVersion}` : null);
const useRefreshMe = () => { const c = useQueryClient(); return () => c.invalidateQueries({ queryKey: ['me'] }); };

export function Section({ title, about, children, danger }: { title: string; about?: ReactNode; children: ReactNode; danger?: boolean }) {
  return <section className={`block ${danger ? 'danger-block' : ''}`}><div><h2>{title}</h2>{about && <p className="muted">{about}</p>}</div><div className="stack">{children}</div></section>;
}

function Profile() {
  const me = useMe();
  const open = useConfig()?.publicService;
  const refresh = useRefreshMe();
  const toast = useToast();
  const [f, setF] = useState({ firstName: me.firstName, lastName: me.lastName, signatureHtml: me.signatureHtml });
  const save = useAction();
  const pic = useAction();
  const editor = useRichText(me.signatureHtml, 'Signature', (signatureHtml) => setF((v) => ({ ...v, signatureHtml: signatureHtml === '<p></p>' ? '' : signatureHtml })));
  const upload = (file: File) => pic.run(async () => { const form = new FormData(); form.append('file', file); await api('PUT', '/account/photo', form); await refresh(); toast('Photo updated'); });
  return (
    <>
      <Section title="Your address" about={open ? 'It belongs to you for as long as you keep the account, and is never reissued.' : 'A company mailbox, assigned to you. Only you have its password. An administrator can assign it to someone else, along with the mail in it.'}>
        <div className="address-card"><Stamp address={me.address} name={me.firstName} size={88} photo={photo(me)} /><div className="grow"><b className="cut">{me.address}</b><p className="small muted">{open ? 'Yours since' : 'Created'} {longDate(me.createdAt)}</p></div></div>
        <div className="row wrap">
          <label className="btn small">{pic.busy ? 'Uploading' : me.hasPhoto ? 'Change photo' : 'Add a photo'}<input type="file" className="sr" accept="image/png,image/jpeg,image/webp" onChange={(e) => { const x = e.target.files?.[0]; if (x) upload(x); e.target.value = ''; }} /></label>
          {me.hasPhoto && <Button kind="small quiet" onClick={() => pic.run(async () => { await api('DELETE', '/account/photo'); await refresh(); })}>Use my stamp instead</Button>}
        </div>
        <p className="small muted">Your photo is only shown to you for now. Other people see your stamp.</p>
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
      {open && <CloseAccount />}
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
        <form className="stack" onSubmit={(e) => { e.preventDefault(); if (typed !== me.username) return; action.run(async () => { await post('/account/close', { currentPassword: password }); location.assign('/'); }); }}>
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
function PasswordGate({ title, about, verb, onClose, run }: { title: string; about: string; verb: string; onClose: () => void; run: (currentPassword: string) => Promise<unknown> }) {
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

function TwoStep() {
  const me = useMe();
  const refresh = useRefreshMe();
  const toast = useToast();
  const required = useConfig()?.requireTwoStep;
  const [gate, setGate] = useState(false);
  const [move, setMove] = useState(false);
  const [f, setF] = useState({ currentPassword: '', code: '' });
  const [setup, setSetup] = useState<{ secret: string; uri: string } | null>(null);
  const a = useAction();
  return (
    <Section title="Two-step sign-in" about={`A code from your phone as well as your password. ${required ? 'Every Tomex mailbox uses it.' : 'The single best protection for your account.'}`}>
      <div className="row wrap"><span className={`tag ${me.twoStep ? 'good' : 'warn'}`}>{me.twoStep ? <><Check size={14} />On</> : 'Off'}</span>
        {me.twoStep && required ? <Button kind="small" onClick={() => { a.clear(); setMove(true); }}>Move to a new phone</Button> : <Button kind="small" onClick={() => setGate(true)}>{me.twoStep ? 'Turn off' : 'Turn on'}</Button>}</div>
      {move && <Dialog title="Move to a new phone" onClose={() => setMove(false)}>
        <form className="stack" onSubmit={(e) => { e.preventDefault(); a.run(async () => { await post('/account/two-step/disable', f); await refresh(); }); }}>
          <p>Your old codes stop working, and you set up the new phone straight away. Your mail opens again once that’s done.</p>
          <Field label="Your password" type="password" autoFocus value={f.currentPassword} onChange={(e) => { const { value } = e.target; setF((was) => ({ ...was, currentPassword: value })); a.clear(); }} autoComplete="current-password" error={a.on('currentPassword')} />
          <Field label="Code from your old phone" value={f.code} onChange={(e) => { const { value } = e.target; setF((was) => ({ ...was, code: value })); a.clear(); }} autoComplete="one-time-code" error={a.on('code')} hint="A backup code works too." />
          {a.general('currentPassword', 'code') && <Notice kind="bad">{a.general('currentPassword', 'code')}</Notice>}
          <div className="actions"><Button onClick={() => setMove(false)}>Cancel</Button><Button type="submit" kind="primary" busy={a.busy}>Continue</Button></div>
        </form>
      </Dialog>}
      {gate && <PasswordGate title={me.twoStep ? 'Turn off two-step sign-in?' : 'Turn on two-step sign-in'} about={me.twoStep ? 'Your account will be protected by your password alone.' : 'You’ll need an authenticator app on your phone.'} verb={me.twoStep ? 'Turn off' : 'Continue'} onClose={() => setGate(false)}
        run={async (currentPassword) => { if (me.twoStep) { await post('/account/two-step/disable', { currentPassword }); await refresh(); toast('Two-step sign-in is off'); } else setSetup(await post('/account/two-step/begin', { currentPassword })); setGate(false); }} />}
      {setup && <Dialog title="Scan this with your authenticator app" onClose={() => { setSetup(null); refresh(); }}><EnrolTwoStep start={setup} onCancel={() => setSetup(null)} onDone={() => { setSetup(null); refresh(); }} /></Dialog>}
    </Section>
  );
}

function Recovery() {
  const me = useMe();
  const config = useConfig();
  const refresh = useRefreshMe();
  const toast = useToast();
  const [email, setEmail] = useState(me.recoveryEmail ?? '');
  const [phone, setPhone] = useState(me.recoveryPhone ?? '');
  const [gate, setGate] = useState<'save' | 'key' | null>(null);
  const [key, setKey] = useState<string | null>(null);
  const [touched, setTouched] = useState(false);
  const wrong = touched && email && !isEmail(email) ? 'Enter a complete email address, like name@example.com.' : null;
  return (
    <Section title="Getting back in" about="How you’ll recover the account if you forget your password.">
      <Field label="Recovery email" type="email" value={email} onChange={(e) => { setEmail(e.target.value); setTouched(false); }} onBlur={() => setTouched(true)} error={wrong}
        hint={me.recoveryEmail && email === me.recoveryEmail ? (me.recoveryEmailVerified ? <span style={{ color: 'var(--ok)' }}>Confirmed</span> : config?.outbound ? 'Not confirmed yet. Open the link we sent, or save again for a new one.' : 'Not confirmed. Tomex can’t email outside addresses yet.') : 'We’ll send a link to confirm it.'} />
      {config?.publicService && <Field label="Recovery phone" type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} hint="Saved for later. Recovery by text message isn’t available yet." />}
      <div className="row wrap"><Button onClick={() => { setTouched(true); if (!email || isEmail(email)) setGate('save'); }}>Save recovery details</Button><Button kind="quiet" onClick={() => setGate('key')}>Replace recovery key</Button></div>
      {gate === 'save' && <PasswordGate title="Save recovery details" about="Confirm it’s you before changing how the account is recovered." verb="Save" onClose={() => setGate(null)} run={async (currentPassword) => { await api('PUT', '/account/recovery', { currentPassword, recoveryEmail: email, recoveryPhone: phone }); await refresh(); setGate(null); toast('Recovery details saved'); }} />}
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
  account_created: 'Account created', mailbox_set_up: 'Mailbox set up', sign_in: 'Signed in', sign_in_failed: 'Wrong password entered', password_changed: 'Password changed', password_reset: 'Password reset', reset_requested: 'Password reset requested',
  recovery_updated: 'Recovery details changed', recovery_key_replaced: 'Recovery key replaced', two_step_on: 'Two-step sign-in turned on', two_step_off: 'Two-step sign-in turned off', account_closing: 'Account closed', account_reopened: 'Account reopened',
};
function Activity() {
  const q = useQuery({ queryKey: ['activity'], queryFn: () => get<{ id: number; kind: string; ip: string; device: string; at: string }[]>('/account/activity') });
  const [all, setAll] = useState(false);
  return (
    <Section title="Recent activity" about="Tomex also writes to your inbox about anything unusual.">
      {q.isPending ? <Skeletons rows={4} /> : q.error ? <LoadError error={q.error} retry={q.refetch} /> : <>
        <ul className="rows">{q.data.slice(0, all ? 50 : 6).map((e) => <li key={e.id}><div className="grow"><b style={e.kind === 'sign_in_failed' ? { color: 'var(--danger)' } : undefined}>{EVENTS[e.kind] ?? e.kind}</b><p className="small muted">{e.device}, from {e.ip}</p></div><time className="small muted nowrap">{shortDate(e.at)}</time></li>)}</ul>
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
  const open = useConfig()?.publicService;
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
      <Section title="Labels" about={`A message can have several. ${open ? `${me.plan.name} includes` : 'You can have'} ${me.plan.maxLabels}.`}>
        {!labels ? <Skeletons rows={3} /> : <ul className="rows">{labels.map((l) => <li key={l.id}><i className="dot" style={{ background: labelColor(l.color) }} /><b className="grow cut">{l.name}</b><Button kind="small quiet" onClick={() => { a.clear(); setEdit(l); }} aria-label={`Edit ${l.name}`}>Edit</Button><IconButton icon={Trash2} label={`Delete ${l.name}`} edge="right" onClick={() => setRemove(l)} /></li>)}{!labels.length && <li className="muted">No labels yet.</li>}</ul>}
        <Button style={{ justifySelf: 'start' }} onClick={() => { a.clear(); setEdit({ name: '', color: 'sea' }); }}>Add a label</Button>
      </Section>
      <Section title="Rules" about={`Sort new mail as it arrives. ${open ? `${me.plan.name} includes` : 'You can have'} ${me.plan.maxRules}.`}>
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
  const open = useConfig()?.publicService;
  const accent = me.prefs.accent ?? 'tomex';
  return (
    <>
      <Section title="Theme"><div className="theme-picks" role="radiogroup" aria-label="Theme">{([['system', 'Match device'], ['light', 'Light'], ['dark', 'Dark']] as const).map(([v, l]) => <label key={v}><input type="radio" name="theme" className="sr" checked={(me.prefs.theme ?? 'system') === v} onChange={() => set({ theme: v })} /><span className={`theme-pic ${v}`} aria-hidden><i /><i /><i /></span><span>{l}</span></label>)}</div></Section>
      {(open || me.plan.customAccent) && <Section title="Accent colour" about={me.plan.customAccent ? 'Used for buttons and unread markers.' : <>Choosing a colour is part of Premium. <Link to="/account/plan">See plans</Link></>}>
        <div className="accents" role="radiogroup" aria-label="Accent colour">{([['tomex', 'Ink', 'var(--l-ink)'], ['sea', 'Sea', 'var(--l-sea)'], ['brick', 'Brick', 'var(--l-brick)'], ['plum', 'Plum', 'var(--l-plum)']] as const).map(([v, l, c]) => <label key={v} className={!me.plan.customAccent && v !== 'tomex' ? 'off' : ''}><input type="radio" name="accent" className="sr" disabled={!me.plan.customAccent && v !== 'tomex'} checked={accent === v} onChange={() => set({ accent: v })} /><i style={{ background: c }}>{accent === v && <Check size={16} aria-hidden />}</i>{l}</label>)}</div>
      </Section>}
      <Section title="Images in messages" about="Loading images can tell the sender when you opened their message."><label className="check"><input type="checkbox" checked={Boolean(me.prefs.loadImages)} onChange={(e) => set({ loadImages: e.target.checked })} /><span>Always load images</span></label></Section>
    </>
  );
}

function Storage() {
  const q = useQuery({ queryKey: ['storage'], queryFn: () => get<{ used: number; limit: number; attachments: number; folders: { folder: string; count: number; bytes: number }[]; largest: { id: string; folder: string; subject: string; from: string; date: string; size: number }[] }>('/account/storage') });
  if (q.isPending) return <Skeletons rows={4} />;
  if (q.error) return <LoadError error={q.error} retry={q.refetch} />;
  const d = q.data;
  const name = (f: string) => BOXES.find((b) => b.id === f)?.name ?? f;
  return (
    <>
      <Section title="Space used" about="Messages and their attachments count towards your storage."><p className="big-number">{bytes(d.used)} <span>of {bytes(d.limit)}</span></p><Meter value={d.used} max={d.limit} label="Storage used" /><p className="small muted">{bytes(d.attachments)} of that is attachments.</p></Section>
      <Section title="By folder" about="Trash and Spam empty themselves after 30 days."><ul className="rows">{d.folders.map((f) => <li key={f.folder}><Link className="grow" to={`/mail/${f.folder}`}>{name(f.folder)}</Link><span className="muted num">{f.count.toLocaleString()} {f.count === 1 ? 'message' : 'messages'}</span><b style={{ minWidth: 72, textAlign: 'right' }}>{bytes(f.bytes)}</b></li>)}</ul></Section>
      <Section title="Largest messages" about="The quickest way to free up space."><ul className="rows">{d.largest.map((m) => <li key={m.id}><Link className="grow cut" to={m.folder === 'drafts' ? `/mail/drafts?compose=${m.id}` : `/mail/${m.folder}/${m.id}`}>{m.subject || '(no subject)'}<span className="small muted cut" style={{ display: 'block' }}>{m.from}, {shortDate(m.date)}</span></Link><b>{bytes(m.size)}</b></li>)}</ul></Section>
    </>
  );
}

function PlanPage() {
  const me = useMe();
  const plans = useConfig()?.plans ?? [];
  const refresh = useRefreshMe();
  const a = useAction();
  const lines = (p: (typeof plans)[number]) => [`${bytes(p.storage_bytes)} of storage`, `${p.daily_send_limit.toLocaleString()} recipients a day`, `${p.max_labels} labels and ${p.max_rules} rules`, ...(p.schedule_send ? ['Send later'] : []), ...(p.custom_accent ? ['Accent colours'] : []), ...(p.priority_support ? ['Priority support'] : ['Undo send and two-step sign-in'])];
  return (
    <>
      <div className="plan-cards">{plans.map((p) => { const mine = me.plan.id === p.id; return (
        <section key={p.id} className={mine ? 'mine' : ''}>
          <div className="row"><h2 className="grow">{p.name}</h2>{mine && <span className="tag good"><Check size={14} />Your plan</span>}</div>
          <p className="muted">{p.id === 'free' ? 'No charge' : 'Price not set yet'}</p>
          <ul>{lines(p).map((l) => <li key={l}><Check size={17} aria-hidden />{l}</li>)}</ul>
          {!mine && p.id === 'premium' && (me.premiumInterest ? <Notice kind="good">You’re on the list. We’ll write to your inbox when Premium opens.</Notice> : <Button kind="primary full" busy={a.busy} onClick={() => a.run(async () => { await post('/account/premium-interest'); await refresh(); })}>Tell me when it opens</Button>)}
        </section>); })}</div>
      {a.error && <Notice kind="bad">{a.error.message}</Notice>}
      <Section title="Billing" about="Payments, invoices and cancellation will live here.">
        <Notice>{me.plan.id === 'premium' ? 'Your Premium plan was granted by Tomex. No payment method is stored and you won’t be charged.' : 'Premium can’t be bought yet because Tomex has no payment provider connected. You won’t be asked for card details anywhere in the app.'}</Notice>
      </Section>
    </>
  );
}
