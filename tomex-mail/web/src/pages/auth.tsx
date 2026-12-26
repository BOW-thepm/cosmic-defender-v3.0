import { useMutation, useQuery } from '@tanstack/react-query';
import { ChevronRight, LoaderCircle } from 'lucide-react';
import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router';
import { accountsQuery, api, type ApiError, patiently, post, useConfig } from '../api.ts';
import { fullDate } from '../format.ts';
import { inAccount } from '../session.ts';
import { startWork, takeWork } from '../work.ts';
import { Logo, Avatar } from '../brand.tsx';
import { Button, Field, Notice, Saved, SecretKey, useAction, useLinkToken, useTitle } from '../ui.tsx';

interface Availability { available: boolean; reason?: string; message: string; suggestions: string[] }

/** Live availability, asked 300ms after typing stops. */
export function useAvailability(username: string, invite = '') {
  const [asked, setAsked] = useState(username);
  useEffect(() => { const t = setTimeout(() => setAsked(username), 300); return () => clearTimeout(t); }, [username]);
  const enabled = asked.length > 0;
  const { data, isFetching } = useQuery({ queryKey: ['username', asked], queryFn: () => api<Availability>('GET', `/auth/username?u=${encodeURIComponent(asked)}`, undefined, invite ? { headers: { 'x-tomex-invite': invite } } : {}), enabled, staleTime: 10_000 });
  const current = asked === username && enabled ? data : undefined;
  return { result: current, checking: username.length > 0 && (asked !== username || (isFetching && !data)) };
}
export const cleanUsername = (v: string) => v.toLowerCase().replace(/@.*$/, '').replace(/\s/g, '');

export function Shell({ children }: { children: ReactNode }) {
  return (
    <div className="auth">
      <header><Link to="/" aria-label="Tomex home" style={{ textDecoration: 'none' }}><Logo size={32} /></Link></header>
      <main><div className="auth-card">{children}</div></main>
    </div>
  );
}

/** The other accounts signed in on this browser, each a full page load away. */
export function AccountsHere({ except }: { except?: string }) {
  const { data } = useQuery(accountsQuery);
  return <>{data?.filter((a) => a.key !== except).map((a) => (
    <a key={a.key} className="account-link" href={inAccount(a.key)}><Avatar address={a.address} name={a.firstName} size={36} /><span className="grow"><b className="cut">{a.firstName} {a.lastName}</b><span className="small muted cut">{a.address}</span>{a.status === 'sign_in' && <span className="small" style={{ color: 'var(--danger)' }}>Disconnected</span>}</span><ChevronRight size={17} aria-hidden /></a>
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
            <Field label="Email address" value={address} onChange={(e) => { setAddress(e.target.value); action.clear(); }} autoFocus autoComplete="username" autoCapitalize="none" spellCheck={false} error={action.on('address')} />
            <Field label="Password" type="password" value={password} onChange={(e) => { setPassword(e.target.value); action.clear(); }} autoComplete="current-password" error={action.on('password')} />
            <Button type="submit" kind="primary full" busy={action.busy}>Sign in</Button>
            <div className="row wrap" style={{ justifyContent: 'space-between' }}><Link to="/recover">Forgot password?</Link><Link to="/register">Create account</Link></div>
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

export function strength(p: string) {
  if (!p) return null;
  if (p.length < 10) return { label: `${10 - p.length} more to go`, value: p.length / 25 };
  const variety = new Set(p).size;
  return p.length >= 16 && variety > 8 ? { label: 'Strong', value: 1 } : p.length >= 12 && variety > 7 ? { label: 'Good', value: 0.75 } : { label: 'Acceptable. Longer is stronger', value: 0.5 };
}

export const SLOW = 'Your mailbox is made. The mail server can take about 3 minutes to open it, so keep this page open.';

/** One form, and one page after it. The account exists only once its mailbox does, so there is nothing to confirm or wait for afterwards. */
export function Register() {
  useTitle('Create your account');
  const [params] = useSearchParams();
  const config = useConfig();
  const invite = useLinkToken('invite');
  const [f, setF] = useState({ username: cleanUsername(params.get('u') ?? ''), password: '', confirm: '' });
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [made, setMade] = useState<{ recoveryKey: string; address: string; key: string } | null>(null);
  const a = useAction();
  const [slow, setSlow] = useState(false);
  const { result, checking } = useAvailability(f.username, invite);
  const invited = useQuery({ queryKey: ['invitation', invite], queryFn: () => post('/auth/invitation', { invite }), enabled: Boolean(config?.inviteOnly && invite), staleTime: Infinity, retry: false });
  useEffect(() => { startWork(); }, []);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => {
    // Functional updates: password managers fill several fields before the next render.
    const value = k === 'username' ? cleanUsername(e.target.value) : e.target.value;
    setF((was) => ({ ...was, [k]: value })); setTouched((was) => ({ ...was, [k]: false })); a.clear();
  };
  const blur = (k: keyof typeof f) => () => setTouched((t) => ({ ...t, [k]: Boolean(f[k]) || t[k]! }));
  const problems: Record<keyof typeof f, string | null> = {
    username: !f.username ? 'Choose an address.' : result && !result.available ? result.message : null,
    password: f.password.length < 10 ? 'Use at least 10 characters.' : f.username && f.password.toLowerCase().includes(f.username) ? 'Leave your address out of your password.' : null,
    confirm: f.confirm === f.password ? null : 'These passwords don’t match.',
  };
  const err = (k: keyof typeof f) => (touched[k] ? problems[k] : null) ?? a.on(k);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setTouched({ username: true, password: true, confirm: true });
    const first = (Object.keys(problems) as (keyof typeof f)[]).find((k) => problems[k]);
    if (first) return document.querySelector<HTMLInputElement>(`input[name="${first === 'username' ? 'address' : first}"]`)?.focus();
    setSlow(false);
    a.run(async () => setMade(await patiently(async () => post('/auth/register', { username: f.username, password: f.password, invite, work: await takeWork() }), () => setSlow(true))));
  };

  if (made) return <Shell><div className="stack">
    <div><h1>{made.address} is ready</h1><p className="muted">Save this recovery key before you go on. It’s the way back in if you forget your password, and this is the only copy.</p></div>
    <SecretKey value={made.recoveryKey} label="Recovery key" />
    {config && !(config.outbound && config.inbound) && <Notice>You can write to other Tomex addresses straight away. Mail to and from other providers isn’t connected yet.</Notice>}
    <Saved what="the recovery key" verb="Open my inbox" next={() => location.assign(inAccount(made.key))} />
  </div></Shell>;
  const closed = config && (!config.registrationOpen ? ['New accounts are paused', 'Tomex isn’t opening new accounts at the moment. Existing accounts work as usual.']
    : config.inviteOnly && !invite ? ['You need an invitation', 'New Tomex accounts are by invitation for now. Open the link you were given to create yours.']
    : config.inviteOnly && invited.error ? [(invited.error as ApiError).code === 'invite_needed' ? 'This invitation no longer works' : 'Your invitation couldn’t be checked', invited.error.message] : null);
  if (!config || (config.inviteOnly && invite && invited.isPending)) return null;
  if (closed) return <Shell><div className="stack"><h1>{closed[0]}</h1><p>{closed[1]}</p><Link className="btn full" to="/login">Sign in</Link></div></Shell>;
  const meter = strength(f.password);
  return <Shell><form className="stack" onSubmit={submit} noValidate>
    <h1>Create your account</h1>
    <Field label="New email address" name="address" value={f.username} onChange={set('username')} onBlur={blur('username')} suffix={`@${config?.mailDomain ?? ''}`} maxLength={30} autoFocus autoComplete="username" autoCapitalize="none" spellCheck={false}
      error={f.username && result && !result.available ? result.message : err('username')} good={result?.available ? result.message : null}
      hint={checking ? <span className="row"><LoaderCircle size={15} className="spin" /> Checking</span> : config?.personal ? 'Letters and numbers.' : 'Letters, numbers, dots, hyphens and underscores.'} />
    {Boolean(result?.suggestions.length) && <div className="row wrap">{result!.suggestions.map((s) => <Button key={s} kind="small" onClick={() => { setF((was) => ({ ...was, username: s })); a.clear(); }}>{s}</Button>)}</div>}
    <Field label="Password" name="password" type="password" value={f.password} onChange={set('password')} onBlur={blur('password')} error={err('password')} autoComplete="new-password" maxLength={200}
      hint={meter ? <><div className="meter"><i style={{ width: `${meter.value * 100}%` }} /></div><span>{meter.label}</span></> : 'At least 10 characters.'} />
    <Field label="Confirm password" name="confirm" type="password" value={f.confirm} onChange={set('confirm')} onBlur={blur('confirm')} error={err('confirm')} good={f.confirm && !problems.confirm && !problems.password ? 'Passwords match.' : null} autoComplete="new-password" maxLength={200} />
    {a.general('username', 'password', 'confirm') && <Notice kind="bad">{a.general('username', 'password', 'confirm')}</Notice>}
    {a.busy && slow && <Notice>{SLOW}</Notice>}
    <Button type="submit" kind="primary full" busy={a.busy}>{a.busy ? 'Creating your mailbox' : 'Create account'}</Button>
    <p className="small">Already have an account? <Link to="/login">Sign in</Link></p>
  </form></Shell>;
}

export function Recover() {
  useTitle('Recover your account');
  const token = useLinkToken();
  const personal = Boolean(useConfig()?.personal);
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
          <div><h1>{token ? 'Choose a new password' : 'Get back into your account'}</h1>{!token && <p className="muted">{personal ? 'Use the recovery key you saved when you created it.' : 'Use the recovery key you saved when you created it, or a link sent to your recovery email.'}</p>}</div>
          {action.general('address', 'recoveryKey', 'password') && <Notice kind="bad">{action.general('address', 'recoveryKey', 'password')}</Notice>}
          {token ? newPassword : <>
            {!personal && <div className="segmented" role="radiogroup" aria-label="Recovery method">
              {(['key', 'email'] as const).map((w) => <label key={w}><input type="radio" name="way" className="sr" checked={way === w} onChange={() => { setWay(w); action.clear(); }} /><span>{w === 'key' ? 'Recovery key' : 'Recovery email'}</span></label>)}
            </div>}
            <Field label="Email address" value={f.address} onChange={set('address')} autoComplete="username" autoCapitalize="none" spellCheck={false} error={action.on('address')} />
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
