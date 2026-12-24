import { useMutation } from '@tanstack/react-query';
import { ArrowLeft, LoaderCircle } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { meQuery, post, queryClient, useConfig } from '../api.ts';
import { isEmail } from '../format.ts';
import { Logo, Stamp } from '../stamp.tsx';
import { Button, Field, Notice, SecretKey, useAction, useTitle } from '../ui.tsx';
import { cleanUsername, useAvailability } from './landing.tsx';

export function Shell({ children, aside }: { children: ReactNode; aside?: ReactNode }) {
  return (
    <div className="auth">
      <header><Link to="/" aria-label="Tomex home" style={{ textDecoration: 'none' }}><Logo size={32} /></Link></header>
      <main className={aside ? 'with-aside' : ''}><div className="auth-card">{children}</div>{aside}</main>
    </div>
  );
}

/** Waits for the new account to load, so the guard on the next page never sees the old signed-out answer. */
export const signedIn = () => queryClient.fetchQuery({ ...meQuery, staleTime: 0 });

export function Login() {
  useTitle('Sign in');
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const [address, setAddress] = useState(params.get('u') ?? '');
  const [password, setPassword] = useState('');
  const [ticket, setTicket] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const action = useAction();
  const next = params.get('next');
  const open = useConfig()?.publicService;
  const done = async (r: { step: string; ticket?: string }) => {
    if (r.step === 'code') return setTicket(r.ticket!);
    await signedIn();
    navigate(next?.startsWith('/') && !next.startsWith('//') ? next : '/mail/inbox', { replace: true });
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    action.run(async () => done(ticket ? await post('/auth/login/code', { ticket, code }) : await post('/auth/login', { address, password })));
  };
  return (
    <Shell>
      <form className="stack" onSubmit={submit} noValidate>
        {ticket ? (
          <>
            <div><h1>Enter your code</h1><p className="muted">Open your authenticator app and type the 6-digit code for Tomex. A backup code works too.</p></div>
            <Field label="Code" value={code} onChange={(e) => setCode(e.target.value)} autoFocus autoComplete="one-time-code" error={action.error?.message} />
            <Button type="submit" kind="primary full" busy={action.busy}>Sign in</Button>
            <button type="button" className="link-btn" onClick={() => { setTicket(null); setCode(''); action.clear(); }}>Use a different account</button>
          </>
        ) : (
          <>
            <h1>Sign in to Tomex</h1>
            {action.general('address', 'password') && <Notice kind="bad">{action.general('address', 'password')}</Notice>}
            <Field label="Tomex address" value={address} onChange={(e) => setAddress(e.target.value)} autoFocus autoComplete="username" autoCapitalize="none" spellCheck={false} error={action.on('address')} hint="You can leave out the part after @." />
            <Field label="Password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" error={action.on('password')} />
            <Button type="submit" kind="primary full" busy={action.busy}>Sign in</Button>
            <div className="row wrap" style={{ justifyContent: 'space-between' }}><Link to="/recover">Forgot your password?</Link>{open && <Link to="/register">Create an account</Link>}</div>
            {open === false && <p className="small muted">Mailboxes are created by your Tomex administrator. New here? Open the link they sent you.</p>}
          </>
        )}
      </form>
    </Shell>
  );
}

const STEPS = ['Name', 'Address', 'Password', 'Recovery'];

export function strength(p: string) {
  if (!p) return null;
  if (p.length < 10) return { label: `${10 - p.length} more to go`, value: p.length / 25 };
  const variety = new Set(p).size;
  return p.length >= 16 && variety > 8 ? { label: 'Strong', value: 1 } : p.length >= 12 && variety > 7 ? { label: 'Good', value: 0.75 } : { label: 'Acceptable. Longer is stronger', value: 0.5 };
}

export function Register() {
  useTitle('Create your account');
  const [params] = useSearchParams();
  const config = useConfig();
  const [step, setStep] = useState(0);
  const [f, setF] = useState({ firstName: '', lastName: '', username: cleanUsername(params.get('u') ?? ''), password: '', confirm: '', recoveryEmail: '', recoveryPhone: '', acceptTerms: false });
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [created, setCreated] = useState<{ recoveryKey: string; address: string } | null>(null);
  const action = useAction();
  const { result, checking } = useAvailability(f.username);
  const heading = useRef<HTMLHeadingElement>(null);
  const moved = useRef(false);
  useEffect(() => { if (moved.current) (heading.current?.parentElement?.parentElement?.querySelector<HTMLElement>('input') ?? heading.current)?.focus(); moved.current = true; }, [step]);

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
    recoveryPhone: !f.recoveryPhone || /^\+[1-9][\d ()-]{6,20}$/.test(f.recoveryPhone) ? null : 'Start with the country code, like +234 801 234 5678.',
    acceptTerms: f.acceptTerms ? null : 'Accept the terms and privacy policy to continue.',
  };
  const fields = [['firstName', 'lastName'], ['username'], ['password', 'confirm'], ['recoveryEmail', 'recoveryPhone', 'acceptTerms']];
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
        setCreated(await post('/auth/register', { ...f, confirm: undefined }));
      } catch (e2: any) {
        const back = fields.findIndex((s) => s.includes(e2.field));
        if (back >= 0) setStep(back);
        throw e2;
      }
    });
  };

  if (created) return <Welcome {...created} name={f.firstName} />;
  const meter = strength(f.password);
  return (
    <Shell aside={<div className="auth-aside" aria-hidden="true"><Stamp address={`${f.username || 'you'}@${domain}`} name={f.username || f.firstName || 'you'} size={220} /><p className="cut">{f.username || 'your.name'}@{domain}</p></div>}>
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
          <div><h1 ref={heading} tabIndex={-1}>A way back in</h1><p className="muted">Both are optional. You’ll also get a recovery key on the next screen.</p></div>
          <Field label="Recovery email (optional)" type="email" value={f.recoveryEmail} onChange={set('recoveryEmail')} onBlur={blur('recoveryEmail')} error={err('recoveryEmail')} autoComplete="email"
            hint={config && !config.outbound ? 'We can’t email outside addresses yet, so confirming it will have to wait. Your recovery key works today.' : 'We’ll send a link to confirm it.'} />
          <Field label="Recovery phone (optional)" type="tel" value={f.recoveryPhone} onChange={set('recoveryPhone')} onBlur={blur('recoveryPhone')} error={err('recoveryPhone')} autoComplete="tel" hint="Saved for later. Recovery by text message isn’t available yet." />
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

function Welcome({ recoveryKey, address, name }: { recoveryKey: string; address: string; name: string }) {
  useTitle('Your account is ready');
  const config = useConfig();
  const navigate = useNavigate();
  const [saved, setSaved] = useState(false);
  const [nudge, setNudge] = useState(false);
  const open = async () => { if (!saved) return setNudge(true); await signedIn(); navigate('/mail/inbox', { replace: true }); };
  return (
    <Shell aside={<div className="auth-aside arrived" aria-hidden="true"><Stamp address={address} name={name} size={220} /><p className="cut">{address}</p></div>}>
      <div className="stack">
        <div><h1>{address} is yours</h1><p className="muted">Save your recovery key before you go on. It’s the only copy, and it lets you back in if you forget your password.</p></div>
        <SecretKey value={recoveryKey} label="Recovery key" />
        {config && !(config.outbound && config.inbound) && <Notice>You can write to other Tomex addresses straight away. Mail to and from other providers isn’t connected yet.</Notice>}
        <div className="field">
          <label className="check" style={{ fontWeight: 400 }}><input type="checkbox" checked={saved} onChange={(e) => { setSaved(e.target.checked); setNudge(false); }} /><span>I’ve saved my recovery key somewhere safe.</span></label>
          {nudge && <p className="error" role="alert">Save the key and tick the box to continue.</p>}
        </div>
        <Button kind="primary full" onClick={open}>Open my inbox</Button>
      </div>
    </Shell>
  );
}

export function Recover() {
  useTitle('Recover your account');
  const [params] = useSearchParams();
  const token = params.get('token');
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
  const [params] = useSearchParams();
  const confirm = useMutation({ mutationFn: () => post('/auth/verify-recovery', { token: params.get('token') ?? '' }), onSuccess: signedIn });
  return (
    <Shell>
      <div className="stack">
        <h1>{confirm.isSuccess ? 'Recovery email confirmed' : 'Confirm your recovery email'}</h1>
        {confirm.isSuccess ? <><p>You can now use it to reset your password.</p><Link className="btn primary" to="/mail/inbox">Open Tomex</Link></>
          : <>{confirm.isError ? <Notice kind="bad">{confirm.error.message}</Notice> : <p>Confirming lets Tomex send password reset links to this inbox.</p>}
            <Button kind="primary" busy={confirm.isPending} onClick={() => confirm.mutate()}>Confirm this address</Button></>}
      </div>
    </Shell>
  );
}
