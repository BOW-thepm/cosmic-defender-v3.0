import { useQuery, useQueryClient } from '@tanstack/react-query';
import qrcode from 'qrcode-generator';
import { useState, type FormEvent } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router';
import { ApiError, meQuery, post, signOut } from '../api.ts';
import { Button, Field, LoadError, Notice, SecretKey, useAction, useTitle } from '../ui.tsx';
import { Shell, signedIn, strength } from './auth.tsx';

/** Shown once, so going on takes a deliberate tick. */
function Saved({ what, next, verb }: { what: string; next: () => void; verb: string }) {
  const [saved, setSaved] = useState(false);
  const [nudge, setNudge] = useState(false);
  return <>
    <div className="field">
      <label className="check" style={{ fontWeight: 400 }}><input type="checkbox" checked={saved} onChange={(e) => { setSaved(e.target.checked); setNudge(false); }} /><span>I’ve saved {what} somewhere safe.</span></label>
      {nudge && <p className="error" role="alert">Save {what} and tick the box to continue.</p>}
    </div>
    <Button kind="primary full" onClick={() => (saved ? next() : setNudge(true))}>{verb}</Button>
  </>;
}

/** Where an administrator's link leads. The holder chooses the password here, and nobody else ever sees it. */
export function Setup() {
  useTitle('Set up your mailbox');
  const [params] = useSearchParams();
  const token = params.get('token') ?? '';
  const navigate = useNavigate();
  const q = useQuery({ queryKey: ['setup', token], retry: false, staleTime: Infinity, queryFn: () => post<{ address: string; username: string; twoStepKept: boolean }>('/auth/setup/check', { token }) });
  const [f, setF] = useState({ password: '', confirm: '' });
  const [touched, setTouched] = useState(false);
  const [done, setDone] = useState<{ address: string; recoveryKey: string; signedIn: boolean } | null>(null);
  const a = useAction();
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => { const { value } = e.target; setF((was) => ({ ...was, [k]: value })); a.clear(); };
  const meter = strength(f.password), differ = f.confirm !== f.password;
  const submit = (e: FormEvent) => { e.preventDefault(); setTouched(true); if (differ) return; a.run(async () => setDone(await post('/auth/setup', { token, password: f.password }))); };
  if (done) return (
    <Shell><div className="stack">
      <div><h1>Save your recovery key</h1><p className="muted">It lets you back in if you forget your password. This is the only copy, and nobody at your company has it.</p></div>
      <SecretKey value={done.recoveryKey} label="Recovery key" />
      <Saved what="my recovery key" verb={done.signedIn ? 'Set up two-step sign-in' : 'Sign in'} next={async () => { if (done.signedIn) await signedIn(); navigate(done.signedIn ? '/two-step' : `/login?u=${encodeURIComponent(done.address)}`, { replace: true }); }} />
    </div></Shell>
  );
  if (q.isPending) return <Shell><p role="status">Checking your link</p></Shell>;
  if (q.error) return <Shell><div className="stack"><h1>This link doesn’t work</h1><Notice kind="bad">{q.error.message}</Notice><Link to="/login">Go to sign in</Link></div></Shell>;
  return (
    <Shell><form className="stack" onSubmit={submit} noValidate>
      <div><h1>Set up {q.data.address}</h1><p className="muted">Choose a password only you know. A few unrelated words are easier to remember and harder to guess.</p></div>
      <input type="text" name="username" autoComplete="username" value={q.data.address} readOnly hidden />
      <Field label="Password" type="password" value={f.password} onChange={set('password')} autoComplete="new-password" autoFocus maxLength={200} error={a.on('password')}
        hint={meter ? <><div className="meter"><i style={{ width: `${meter.value * 100}%` }} /></div><span>{meter.label}</span></> : 'At least 10 characters.'} />
      <Field label="Type it again" type="password" value={f.confirm} onChange={set('confirm')} autoComplete="new-password" maxLength={200} error={touched && differ ? 'These passwords don’t match.' : null} />
      {a.general('password') && <Notice kind="bad">{a.general('password')}</Notice>}
      <Button type="submit" kind="primary full" busy={a.busy}>Save password</Button>
      <p className="small muted">{q.data.twoStepKept ? 'Then sign in with this password and a code from the authenticator app you already use.' : 'Next, you’ll connect an authenticator app on your phone.'}</p>
    </form></Shell>
  );
}

/** The QR code, the code that proves it was scanned, and the backup codes. Used here and under Account. */
export function EnrolTwoStep({ start, onDone, onCancel }: { start: { secret: string; uri: string }; onDone: () => void; onCancel?: () => void }) {
  const [code, setCode] = useState('');
  const [codes, setCodes] = useState<string[] | null>(null);
  const a = useAction();
  if (codes) return <div className="stack"><p>These backup codes get you in without your phone. Each works once, and they won’t be shown again.</p><SecretKey label="Backup codes" value={codes.join('  ')} /><Saved what="my backup codes" verb="Continue" next={onDone} /></div>;
  const q = qrcode(0, 'M'); q.addData(start.uri); q.make();
  return (
    <form className="stack" onSubmit={(e) => { e.preventDefault(); a.run(async () => setCodes((await post('/account/two-step/enable', { code })).backupCodes)); }}>
      <img src={q.createDataURL(5, 8)} alt="QR code for your authenticator app" width={210} height={210} style={{ justifySelf: 'center', borderRadius: 10, imageRendering: 'pixelated' }} />
      <details><summary>Can’t scan it?</summary><p className="small" style={{ margin: '8px 0' }}>Type this key into the app instead:</p><div className="key" style={{ fontSize: 14 }}>{start.secret}</div></details>
      <Field label="Code from the app" value={code} onChange={(e) => { setCode(e.target.value); a.clear(); }} inputMode="numeric" autoComplete="one-time-code" maxLength={7} error={a.error?.message} />
      <div className="actions">{onCancel && <Button onClick={onCancel}>Cancel</Button>}<Button type="submit" kind="primary" busy={a.busy}>Turn on</Button></div>
    </form>
  );
}

/** Mail stays closed until this is finished. */
export function TwoStepSetup() {
  useTitle('Set up two-step sign-in');
  const { data: me, isPending, error, refetch } = useQuery(meQuery);
  const client = useQueryClient();
  const navigate = useNavigate();
  const [start, setStart] = useState<{ secret: string; uri: string } | null>(null);
  const [password, setPassword] = useState<string | null>(null);
  const a = useAction();
  if (isPending) return null;
  if (error) return <div className="center"><LoadError error={error} retry={() => refetch()} /></div>;
  if (!me) return <Navigate to="/login" replace />;
  if (!me.twoStepNeeded && !start) return <Navigate to="/mail/inbox" replace />;
  const begin = (e: FormEvent) => { e.preventDefault(); a.run(async () => {
    try { setStart(await post('/account/two-step/begin', password === null ? {} : { currentPassword: password })); } catch (err) {
      // It has been a while since they signed in, so the password is needed again.
      if (password === null && (err as ApiError).code === 'bad_password') return setPassword('');
      throw err;
    }
  }); };
  return (
    <Shell><div className="stack">
      <div><h1>{start ? 'Scan this with your app' : 'Add a second step'}</h1>{!start && <p className="muted">Every Tomex mailbox asks for a code from your phone as well as your password. Your mail opens once this is set up.</p>}</div>
      {start ? <EnrolTwoStep start={start} onDone={async () => { await client.fetchQuery({ ...meQuery, staleTime: 0 }); navigate('/mail/inbox', { replace: true }); }} /> : (
        <form className="stack" onSubmit={begin}>
          <p>You’ll need an authenticator app, such as the one built into your phone’s password manager, 1Password, or Google Authenticator.</p>
          {password !== null && <Field label="Your password" type="password" autoFocus value={password} onChange={(e) => { setPassword(e.target.value); a.clear(); }} autoComplete="current-password" error={a.error?.message} />}
          {password === null && a.error && <Notice kind="bad">{a.error.message}</Notice>}
          <Button type="submit" kind="primary full" busy={a.busy}>I have an app ready</Button>
          <button type="button" className="link-btn" onClick={signOut}>Sign out and do this later</button>
        </form>
      )}
    </div></Shell>
  );
}
