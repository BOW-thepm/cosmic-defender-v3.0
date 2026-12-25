import { useMutation, useQuery } from '@tanstack/react-query';
import { ArrowLeft, ChevronRight, LoaderCircle } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router';
import { accountsQuery, post, useConfig } from '../api.ts';
import { fullDate, isEmail } from '../format.ts';
import { inAccount } from '../session.ts';
import { startWork, takeWork } from '../work.ts';
import { Logo, Avatar } from '../brand.tsx';
import { Button, Field, Notice, Saved, SecretKey, useAction, useLinkToken, useTitle } from '../ui.tsx';
import { cleanUsername, useAvailability } from './landing.tsx';

export function Shell({ children, aside }: { children: ReactNode; aside?: ReactNode }) {
  return (
    <div className="auth">
      <header><Link to="/" aria-label="Tomex home" style={{ textDecoration: 'none' }}><Logo size={32} /></Link></header>
      <main className={aside ? 'with-aside' : ''}><div className="auth-card">{children}</div>{aside}</main>
    </div>
  );
}

/** The other accounts signed in on this browser, each a full page load away. */
export function AccountsHere({ except }: { except?: string }) {
  const { data } = useQuery(accountsQuery);
  return <>{data?.filter((a) => a.key !== except).map((a) => (
    <a key={a.key} className="account-link" href={inAccount(a.key)}><Avatar address={a.address} name={a.firstName} size={36} /><span className="grow"><b className="cut">{a.firstName} {a.lastName}</b><span className="small muted cut">{a.address}</span>{a.status === 'sign_in' && <span className="small" style={{ color: 'var(--danger)' }}>Needs a new app password</span>}</span><ChevronRight size={17} aria-hidden /></a>
  ))}</>;
}

type SignIn = { step: 'done'; key: string } | { step: 'code'; ticket: string; twoStepOffAt: string | null };
export function Login() {
  useTitle('Sign in');
  const [params] = useSearchParams();
  const personal = Boolean(useConfig()?.personal);
  const here = useQuery(accountsQuery).data ?? [];
  const [address, setAddress] = useState(params.get('u') ?? '');
  const [password, setPassword] = useState('');
  const [ticket, setTicket] = useState<Extract<SignIn, { step: 'code' }> | null>(null);
  const [code, setCode] = useState('');
  const [lost, setLost] = useState(false);
  const action = useAction();
  const next = params.get('next');
  const done = (r: SignIn) => {
    if (r.step === 'code') return setTicket(r);
    // The page someone was sent from is only opened again for the account it belongs to.
    location.assign(next?.startsWith(inAccount(r.key, '/')) ? next : inAccount(r.key));
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    action.run(async () => done(ticket ? await post('/auth/login/code', { ticket: ticket.ticket, code }) : await post('/auth/login', { address, password })));
  };
  const again = () => { setTicket(null); setLost(false); setCode(''); action.clear(); };
  if (ticket && lost) return <LostPhone ticket={ticket.ticket} address={address} onBack={() => setLost(false)} onExpired={again} />;
  return (
    <Shell>
      <form className="stack" onSubmit={submit} noValidate>
        {ticket ? (
          <>
            <div><h1>Enter your code</h1><p className="muted">Open your authenticator app and type the 6-digit code for Tomex. A backup code works too.</p></div>
            {ticket.twoStepOffAt && <Notice>Two-step sign-in will be turned off on {fullDate(ticket.twoStepOffAt)}, and your password will then be enough. Signing in with a code calls that off.</Notice>}
            <Field label="Code" value={code} onChange={(e) => { setCode(e.target.value); action.clear(); }} autoFocus autoComplete="one-time-code" error={action.error?.message} />
            <Button type="submit" kind="primary full" busy={action.busy}>Sign in</Button>
            <div className="row wrap" style={{ justifyContent: 'space-between' }}>
              {!personal && <button type="button" className="link-btn" onClick={() => { action.clear(); setLost(true); }}>Lost your phone and codes?</button>}
              <button type="button" className="link-btn" onClick={again}>{personal ? 'Start again' : 'Use a different account'}</button>
            </div>
          </>
        ) : (
          <>
            <div><h1>{here.length ? 'Add an account' : 'Sign in'}</h1>{here.length > 0 && <p className="muted">Each account has its own password and mailbox. The others stay signed in.</p>}</div>
            {here.length > 0 && <nav className="accounts-here" aria-label="Signed in on this browser"><AccountsHere /></nav>}
            {action.general('address', 'password') && <Notice kind="bad">{action.general('address', 'password')}</Notice>}
            <Field label={personal ? 'Username' : 'Tomex address'} value={address} onChange={(e) => { setAddress(e.target.value); action.clear(); }} autoFocus autoComplete="username" autoCapitalize="none" spellCheck={false} error={action.on('address')} hint={personal ? undefined : 'You can leave out the part after @.'} />
            <Field label="Password" type="password" value={password} onChange={(e) => { setPassword(e.target.value); action.clear(); }} autoComplete="current-password" error={action.on('password')} />
            <Button type="submit" kind="primary full" busy={action.busy}>Sign in</Button>
            <div className="row wrap" style={{ justifyContent: 'space-between' }}><Link to="/recover">Forgot your password?</Link>{!personal && <Link to="/register">Create an account</Link>}</div>
          </>
        )}
      </form>
    </Shell>
  );
}

function LostPhone({ ticket, address, onBack, onExpired }: { ticket: string; address: string; onBack: () => void; onExpired: () => void }) {
  const [recoveryKey, setKey] = useState('');
  const [sent, setSent] = useState<string | null>(null);
  const a = useAction();
  if (sent) return <Shell><div className="stack">
    <h1>Check your recovery inbox</h1><p>{sent === 'delayed' ? 'A link is waiting to be sent' : 'A link is on its way'}. Open it within an hour to start the 3-day wait. After that, your password alone will sign you in to {address}.</p>
    {sent === 'off' && <Notice>Tomex can’t reach other email providers yet, so the link only arrives if your recovery email is another Tomex address.</Notice>}
    <Link className="btn full" to="/login" reloadDocument>Back to sign in</Link>
  </div></Shell>;
  return <Shell><form className="stack" onSubmit={(e) => { e.preventDefault(); a.run(async () => { setSent((await post('/auth/two-step/lost', { ticket, recoveryKey })).sending); }); }} noValidate>
    <div><h1>Turn off two-step sign-in</h1><p className="muted">For when you’ve lost both your authenticator app and your backup codes.</p></div>
    <ol className="how"><li>Enter the recovery key you saved for this account.</li><li>Open the link we send to your confirmed recovery email.</li><li>Wait 3 days. Your inbox and recovery email are both told, and either can stop it.</li></ol>
    <Field label="Recovery key" value={recoveryKey} onChange={(e) => { setKey(e.target.value); a.clear(); }} autoFocus autoComplete="off" autoCapitalize="characters" spellCheck={false} placeholder="XXXXX-XXXXX-XXXXX-XXXXX-XXXXX" error={a.on('recoveryKey')} />
    {a.general('recoveryKey') && <Notice kind="bad">{a.general('recoveryKey')}</Notice>}
    <Button type="submit" kind="primary full" busy={a.busy}>Send the link</Button>
    <div className="row wrap" style={{ justifyContent: 'space-between' }}><button type="button" className="link-btn" onClick={onBack}>I have a code</button><button type="button" className="link-btn" onClick={onExpired}>Start again</button></div>
  </form></Shell>;
}

/** Both links from the recovery inbox. Opening one does nothing by itself, because some mail programs open links to check them. */
function LinkStep({ title, about, verb, path, kind, done }: { title: string; about: ReactNode; verb: string; path: string; kind: string; done: (r: any) => ReactNode }) {
  useTitle(title);
  const token = useLinkToken();
  const go = useMutation({ mutationFn: () => post(path, { token }) });
  return <Shell><div className="stack">{go.isSuccess ? done(go.data) : <>
    <h1>{title}</h1>{go.isError ? <Notice kind="bad">{go.error.message}</Notice> : about}
    <Button kind={kind} busy={go.isPending} onClick={() => go.mutate()}>{verb}</Button><Link to="/login">Go to sign in</Link>
  </>}</div></Shell>;
}
export const TwoStepOff = () => <LinkStep title="Start the 3-day wait?" path="/auth/two-step/start" kind="primary full" verb="Start the wait"
  about={<p>After 3 days, the password alone will open this account. If you didn’t ask for this, close this page, then change your password and recovery key. Someone else has both.</p>}
  done={(r) => <><h1>The wait has started</h1><p>Sign in with only your password after {fullDate(r.readyAt)}. If you find your phone or a backup code before then, signing in with it calls this off.</p><Link className="btn full" to="/login">Go to sign in</Link></>} />;
export const TwoStepKeep = () => <LinkStep title="Keep two-step sign-in on?" path="/auth/two-step/cancel" kind="primary full" verb="Keep it on"
  about={<p>This stops the request to turn it off.</p>}
  done={() => <><h1>Two-step sign-in stays on</h1><p>If you didn’t make that request, someone has your password and recovery key. Sign in, change your password, and replace your recovery key under Security.</p><Link className="btn primary full" to="/login">Go to sign in</Link></>} />;

const STEPS = ['Name', 'Address', 'Password', 'Recovery'];

export function strength(p: string) {
  if (!p) return null;
  if (p.length < 10) return { label: `${10 - p.length} more to go`, value: p.length / 25 };
  const variety = new Set(p).size;
  return p.length >= 16 && variety > 8 ? { label: 'Strong', value: 1 } : p.length >= 12 && variety > 7 ? { label: 'Good', value: 0.75 } : { label: 'Acceptable. Longer is stronger', value: 0.5 };
}

/** The first visit to a personal Tomex. One sign-in for its owner; mailboxes are connected afterwards. */
export function Setup() {
  useTitle('Set up Tomex');
  const code = useConfig()?.personal?.setupCode;
  const [f, setF] = useState({ setupCode: '', firstName: '', lastName: '', username: '', password: '', confirm: '' });
  const [tried, setTried] = useState(false);
  const [made, setMade] = useState<{ recoveryKey: string; key: string } | null>(null);
  const a = useAction();
  useEffect(() => { startWork(); }, []);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => { const value = k === 'username' ? cleanUsername(e.target.value) : e.target.value; setF((was) => ({ ...was, [k]: value })); a.clear(); };
  const problems: Record<string, string | null> = {
    setupCode: !code || f.setupCode ? null : 'Enter the setup code.', firstName: f.firstName.trim() ? null : 'Enter your first name.', lastName: f.lastName.trim() ? null : 'Enter your last name.',
    username: f.username.length >= 3 ? null : 'Use at least 3 characters.', password: f.password.length >= 10 ? null : 'Use at least 10 characters.', confirm: f.confirm === f.password ? null : 'These passwords don’t match.',
  };
  const err = (k: string) => (tried ? problems[k] : null) ?? a.on(k);
  if (made) return <Shell><div className="stack">
    <div><h1>Save your recovery key</h1><p className="muted">It is the only way back in if you forget your password, and this is the only copy.</p></div>
    <SecretKey value={made.recoveryKey} label="Recovery key" />
    <Saved what="my recovery key" verb="Add my first mailbox" next={() => location.assign(inAccount(made.key))} />
  </div></Shell>;
  const meter = strength(f.password);
  return <Shell><form className="stack" noValidate onSubmit={(e) => {
    e.preventDefault(); setTried(true);
    if (Object.values(problems).some(Boolean)) return;
    a.run(async () => setMade(await post('/auth/register', { ...f, confirm: undefined, work: await takeWork() })));
  }}>
    <div><h1>Set up your Tomex</h1><p className="muted">Choose how you’ll sign in. This one sign-in opens every mailbox you connect.</p></div>
    {code && <Field label="Setup code" type="password" value={f.setupCode} onChange={set('setupCode')} autoComplete="off" error={err('setupCode')} hint="The SETUP_CODE you gave Tomex when you installed it. It proves this Tomex is yours." />}
    <div className="two"><Field label="First name" value={f.firstName} onChange={set('firstName')} error={err('firstName')} autoComplete="given-name" maxLength={60} /><Field label="Last name" value={f.lastName} onChange={set('lastName')} error={err('lastName')} autoComplete="family-name" maxLength={60} /></div>
    <Field label="Username" value={f.username} onChange={set('username')} error={err('username')} autoComplete="username" autoCapitalize="none" spellCheck={false} maxLength={30} hint="Only for signing in. Nobody you write to sees it." />
    <Field label="Password" type="password" value={f.password} onChange={set('password')} error={err('password')} autoComplete="new-password" maxLength={200} hint={meter ? <><div className="meter"><i style={{ width: `${meter.value * 100}%` }} /></div><span>{meter.label}</span></> : 'At least 10 characters. It protects all your mailboxes, so make it one you use nowhere else.'} />
    <Field label="Type it again" type="password" value={f.confirm} onChange={set('confirm')} error={err('confirm')} autoComplete="new-password" maxLength={200} />
    {a.general(...Object.keys(problems)) && <Notice kind="bad">{a.general(...Object.keys(problems))}</Notice>}
    <Button type="submit" kind="primary full" busy={a.busy}>Continue</Button>
  </form></Shell>;
}

export function Register() {
  useTitle('Create your account');
  const [params] = useSearchParams();
  const config = useConfig();
  const [step, setStep] = useState(0);
  const [f, setF] = useState({ firstName: '', lastName: '', username: cleanUsername(params.get('u') ?? ''), password: '', confirm: '', recoveryEmail: '', acceptTerms: false });
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [created, setCreated] = useState<{ recoveryKey: string; address: string; key: string } | null>(null);
  const action = useAction();
  const { result, checking } = useAvailability(f.username);
  const heading = useRef<HTMLHeadingElement>(null);
  const moved = useRef(false);
  useEffect(() => { if (moved.current) (heading.current?.parentElement?.parentElement?.querySelector<HTMLElement>('input') ?? heading.current)?.focus(); moved.current = true; if (step > 0) startWork(); }, [step]);

  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => {
    // Functional updates: password managers fill several fields before the next render.
    const value = k === 'username' ? cleanUsername(e.target.value) : e.target.value;
    setF((was) => ({ ...was, [k]: value }));
    setTouched((was) => ({ ...was, [k]: false }));
    if (action.error?.field === k) action.clear();
  };
  const blur = (k: string) => () => setTouched((t) => ({ ...t, [k]: true }));
  const problems: Record<string, string | null> = {
    firstName: f.firstName.trim() ? null : 'Enter your first name.',
    lastName: f.lastName.trim() ? null : 'Enter your last name.',
    username: !f.username ? 'Choose an address.' : result && !result.available ? result.message : null,
    password: f.password.length < 10 ? 'Use at least 10 characters.' : f.username && f.password.toLowerCase().includes(f.username) ? 'Leave your username out of your password.' : null,
    confirm: f.confirm === f.password ? null : "These passwords don't match.",
    recoveryEmail: !f.recoveryEmail || isEmail(f.recoveryEmail) ? null : 'Enter a complete email address, like name@example.com.',
    acceptTerms: f.acceptTerms ? null : 'Accept the terms and privacy policy to continue.',
  };
  const fields = [['firstName', 'lastName'], ['username'], ['password', 'confirm'], ['recoveryEmail', 'acceptTerms']];
  const err = (k: string) => (touched[k] ? problems[k] : null) ?? action.on(k);
  const domain = config?.mailDomain ?? 'tomex.com';
  const ideas = [f.firstName, `${f.firstName}.${f.lastName}`, `${f.firstName[0] ?? ''}${f.lastName}`]
    .map((s) => s.toLowerCase().normalize('NFD').replace(/[^a-z0-9.]/g, '')).filter((s, i, a) => s.length >= 3 && /^[a-z]/.test(s) && !s.endsWith('.') && a.indexOf(s) === i);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const current = fields[step]!;
    setTouched((t) => ({ ...t, ...Object.fromEntries(current.map((k) => [k, true])) }));
    if (current.some((k) => problems[k]) || (step === 1 && !result?.available)) return;
    if (step < 3) return setStep(step + 1);
    action.run(async () => {
      try {
        setCreated(await post('/auth/register', { ...f, confirm: undefined, work: await takeWork() }));
      } catch (e2: any) {
        const back = fields.findIndex((s) => s.includes(e2.field));
        if (back >= 0) setStep(back);
        throw e2;
      }
    });
  };

  if (config && !config.registrationOpen && !created) return <Shell><div className="stack"><h1>New accounts are paused</h1><p>Tomex isn’t opening new accounts at the moment. Existing accounts work as usual. Please try again later.</p><Link className="btn full" to="/login">Sign in</Link></div></Shell>;
  if (created) return <Welcome recoveryKey={created.recoveryKey} address={created.address} account={created.key} name={f.firstName} />;
  const meter = strength(f.password);
  return (
    <Shell aside={<div className="auth-aside" aria-hidden="true"><Avatar address={`${f.username || 'you'}@${domain}`} name={f.username || f.firstName || 'you'} size={132} /><p className="cut">{f.username || 'your.name'}@{domain}</p></div>}>
      <form className="stack" onSubmit={submit} noValidate>
        <div className="row">
          {step > 0 && <button type="button" className="icon-btn" aria-label="Go back" onClick={() => setStep(step - 1)}><ArrowLeft size={20} /></button>}
          <ol className="steps" aria-label="Progress">{STEPS.map((s, i) => <li key={s} aria-current={i === step ? 'step' : undefined} className={i <= step ? 'on' : ''}><span className="sr">{s}{i < step ? ', done' : ''}</span></li>)}</ol>
          <span className="small muted nowrap">Step {step + 1} of 4</span>
        </div>
        {step === 0 && <>
          <div><h1 ref={heading} tabIndex={-1}>What’s your name?</h1><p className="muted">People see it when you write to them.</p></div>
          <Field label="First name" value={f.firstName} onChange={set('firstName')} onBlur={blur('firstName')} error={err('firstName')} autoComplete="given-name" autoFocus maxLength={60} />
          <Field label="Last name" value={f.lastName} onChange={set('lastName')} onBlur={blur('lastName')} error={err('lastName')} autoComplete="family-name" maxLength={60} />
        </>}
        {step === 1 && <>
          <div><h1 ref={heading} tabIndex={-1}>Choose your address</h1><p className="muted">It’s yours for good. Nobody else can ever be given it.</p></div>
          <Field label="Username" value={f.username} onChange={set('username')} onBlur={blur('username')} suffix={`@${domain}`} maxLength={30} autoComplete="off" autoCapitalize="none" spellCheck={false}
            error={f.username && result && !result.available ? result.message : err('username')} good={result?.available ? result.message : null}
            hint={checking ? <span className="row"><LoaderCircle size={15} className="spin" /> Checking</span> : 'Letters, numbers, dots, hyphens and underscores.'} />
          {((result?.suggestions.length || !f.username) && (result?.suggestions.length ? result.suggestions : ideas).length > 0) ? (
            <div className="row wrap">{(result?.suggestions.length ? result.suggestions : ideas).map((s) => <Button key={s} kind="small" onClick={() => setF({ ...f, username: s })}>{s}</Button>)}</div>
          ) : null}
        </>}
        {step === 2 && <>
          <div><h1 ref={heading} tabIndex={-1}>Create a password</h1><p className="muted">A few unrelated words are easier to remember and harder to guess.</p></div>
          <input type="text" name="username" autoComplete="username" value={`${f.username}@${domain}`} readOnly hidden />
          <Field label="Password" type="password" value={f.password} onChange={set('password')} onBlur={blur('password')} error={err('password')} autoComplete="new-password" maxLength={200}
            hint={meter ? <><div className="meter"><i style={{ width: `${meter.value * 100}%` }} /></div><span>{meter.label}</span></> : 'At least 10 characters.'} />
          <Field label="Type it again" type="password" value={f.confirm} onChange={set('confirm')} onBlur={blur('confirm')} error={err('confirm')} good={f.confirm && !problems.confirm && !problems.password ? 'Passwords match.' : null} autoComplete="new-password" maxLength={200} />
        </>}
        {step === 3 && <>
          <div><h1 ref={heading} tabIndex={-1}>A way back in</h1><p className="muted">A recovery email is optional, and you can add one later.</p></div>
          <Field label="Recovery email (optional)" type="email" value={f.recoveryEmail} onChange={set('recoveryEmail')} onBlur={blur('recoveryEmail')} error={err('recoveryEmail')} autoComplete="email"
            hint={config && !config.outbound ? 'Tomex can’t email outside addresses yet, so only another Tomex address can be confirmed today.' : 'We’ll send a link to confirm it. Use an inbox only you can open, because whoever opens it can reset your password.'} />
          {!f.recoveryEmail && <Notice><b>Without a recovery email</b><ul className="plain-list"><li>Your recovery key is the only way back if you forget your password.</li><li>If you turn on two-step sign-in and lose your phone, only a backup code will work.</li><li>Tomex can’t let you in without them, even if you can prove who you are.</li></ul></Notice>}
          <div className="field">
            <label className="check" style={{ fontWeight: 400 }}><input type="checkbox" checked={f.acceptTerms} onChange={(e) => { setF({ ...f, acceptTerms: e.target.checked }); }} aria-invalid={Boolean(err('acceptTerms'))} /><span>I accept the <Link to="/terms" target="_blank">terms</Link> and <Link to="/privacy" target="_blank">privacy policy</Link>.</span></label>
            {err('acceptTerms') && <p className="error" role="alert">{err('acceptTerms')}</p>}
          </div>
        </>}
        {action.general(...fields.flat()) && <Notice kind="bad">{action.general(...fields.flat())}</Notice>}
        <Button type="submit" kind="primary full" busy={action.busy}>{step < 3 ? 'Continue' : 'Create account'}</Button>
        {step === 0 && <p className="small">Already have an address? <Link to="/login">Sign in</Link></p>}
      </form>
    </Shell>
  );
}

function Welcome({ recoveryKey, address, name, account }: { recoveryKey: string; address: string; name: string; account: string }) {
  useTitle('Your account is ready');
  const config = useConfig();
  const [saved, setSaved] = useState(false);
  const [nudge, setNudge] = useState(false);
  const open = (path?: string) => (saved ? location.assign(inAccount(account, path)) : setNudge(true));
  return (
    <Shell aside={<div className="auth-aside" aria-hidden="true"><Avatar address={address} name={name} size={132} /><p className="cut">{address}</p></div>}>
      <div className="stack">
        <div><h1>{address} is yours</h1><p className="muted">Save your recovery key before you go on. It lets you back in if you forget your password, and this is the only copy.</p></div>
        <SecretKey value={recoveryKey} label="Recovery key" />
        {config && !(config.outbound && config.inbound) && <Notice>You can write to other Tomex addresses straight away. Mail to and from other providers isn’t connected yet.</Notice>}
        <div className="field">
          <label className="check" style={{ fontWeight: 400 }}><input type="checkbox" checked={saved} onChange={(e) => { setSaved(e.target.checked); setNudge(false); }} /><span>I’ve saved my recovery key somewhere safe.</span></label>
          {nudge && <p className="error" role="alert">Save the key and tick the box to continue.</p>}
        </div>
        <Button kind="primary full" onClick={() => open('/account/security')}>Set up two-step sign-in</Button>
        <Button kind="full" onClick={() => open()}>Open my inbox</Button>
        <p className="small muted">Two-step sign-in is optional. We recommend it, because then a stolen password isn’t enough to read your mail.</p>
      </div>
    </Shell>
  );
}

export function Recover() {
  useTitle('Recover your account');
  const token = useLinkToken();
  const [way, setWay] = useState<'key' | 'email'>('key');
  const [f, setF] = useState({ address: '', recoveryKey: '', password: '' });
  const [sent, setSent] = useState<false | 'on' | 'delayed' | 'off'>(false);
  const [done, setDone] = useState<string | null>(null);
  const action = useAction();
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => { const { value } = e.target; setF((was) => ({ ...was, [k]: value })); action.clear(); };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    action.run(async () => {
      if (!token && way === 'email') return setSent((await post('/auth/recover/request', { address: f.address })).sending);
      const r = token ? await post('/auth/recover/token', { token, password: f.password }) : await post('/auth/recover/key', f);
      setDone(r.recoveryKey);
    });
  };
  const newPassword = <Field label="New password" type="password" value={f.password} onChange={set('password')} autoComplete="new-password" error={action.on('password')} hint="At least 10 characters." />;
  return (
    <Shell>
      {done ? (
        <div className="stack">
          <div><h1>Your password is changed</h1><p className="muted">Every device has been signed out. Your old recovery key no longer works, so save this new one.</p></div>
          <SecretKey value={done} label="New recovery key" />
          <Link className="btn primary full" to="/login">Sign in</Link>
        </div>
      ) : sent ? (
        <div className="stack">
          <h1>Check your recovery inbox</h1>
          <p>If that account has a confirmed recovery email, {sent === 'delayed' ? 'a link is waiting to be sent' : 'a link is on its way'}. It works once and expires 30 minutes after it’s sent.</p>
          {sent === 'delayed' && <Notice>Mail is running late at the moment. If nothing arrives within two hours, ask again. Your recovery key works right away.</Notice>}
          {sent === 'off' && <Notice>Tomex can’t reach other email providers yet, so a link only arrives if your recovery email is another Tomex address. Otherwise, use your recovery key.</Notice>}
          <Button onClick={() => { setSent(false); setWay('key'); }}>Use a recovery key instead</Button>
        </div>
      ) : (
        <form className="stack" onSubmit={submit} noValidate>
          <div><h1>{token ? 'Choose a new password' : 'Get back into your account'}</h1>{!token && <p className="muted">Use the recovery key you saved when you set it up, or a link sent to your recovery email.</p>}</div>
          {action.general('address', 'recoveryKey', 'password') && <Notice kind="bad">{action.general('address', 'recoveryKey', 'password')}</Notice>}
          {token ? newPassword : <>
            <div className="segmented" role="radiogroup" aria-label="Recovery method">
              {(['key', 'email'] as const).map((w) => <label key={w}><input type="radio" name="way" className="sr" checked={way === w} onChange={() => { setWay(w); action.clear(); }} /><span>{w === 'key' ? 'Recovery key' : 'Recovery email'}</span></label>)}
            </div>
            <Field label="Tomex address" value={f.address} onChange={set('address')} autoComplete="username" autoCapitalize="none" spellCheck={false} error={action.on('address')} />
            {way === 'key' && <><Field label="Recovery key" value={f.recoveryKey} onChange={set('recoveryKey')} autoComplete="off" autoCapitalize="characters" spellCheck={false} placeholder="XXXXX-XXXXX-XXXXX-XXXXX-XXXXX" error={action.on('recoveryKey')} />{newPassword}</>}
          </>}
          <Button type="submit" kind="primary full" busy={action.busy}>{token || way === 'key' ? 'Change password' : 'Send the link'}</Button>
          <Link to="/login">Back to sign in</Link>
        </form>
      )}
    </Shell>
  );
}

export function Verify() {
  useTitle('Confirm recovery email');
  const token = useLinkToken();
  const confirm = useMutation({ mutationFn: () => post('/auth/verify-recovery', { token }) });
  return (
    <Shell>
      <div className="stack">
        <h1>{confirm.isSuccess ? 'Recovery email confirmed' : 'Confirm your recovery email'}</h1>
        {confirm.isSuccess ? <><p>You can now use it to reset your password.</p><Link className="btn primary" to="/">Open Tomex</Link></>
          : <>{confirm.isError ? <Notice kind="bad">{confirm.error.message}</Notice> : <p>Confirming lets Tomex send password reset links to this inbox.</p>}
            <Button kind="primary" busy={confirm.isPending} onClick={() => confirm.mutate()}>Confirm this address</Button></>}
      </div>
    </Shell>
  );
}
