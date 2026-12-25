import qrcode from 'qrcode-generator';
import { useState } from 'react';
import { post, useConfig, useMe } from '../api.ts';
import { fullDate, plural } from '../format.ts';
import { Button, Dialog, Field, Notice, Saved, SecretKey, useAction, useToast } from '../ui.tsx';
import { PasswordGate, Section, useRefreshMe } from './account.tsx';

const Codes = ({ codes, onDone }: { codes: string[]; onDone: () => void }) => (
  <div className="stack"><p>These backup codes get you in without your phone. Each works once, and they won’t be shown again.</p><SecretKey label="Backup codes" value={codes.join('  ')} /><Saved what="my backup codes" verb="Done" next={onDone} /></div>
);

/** The QR code, the code that proves it was scanned, and the backup codes. */
function Enrol({ start, onDone, onCancel }: { start: { secret: string; uri: string }; onDone: () => void; onCancel: () => void }) {
  const [code, setCode] = useState('');
  const [codes, setCodes] = useState<string[] | null>(null);
  const a = useAction();
  if (codes) return <Codes codes={codes} onDone={onDone} />;
  const q = qrcode(0, 'M'); q.addData(start.uri); q.make();
  return (
    <form className="stack" onSubmit={(e) => { e.preventDefault(); a.run(async () => setCodes((await post('/account/two-step/enable', { code })).backupCodes)); }}>
      <img src={q.createDataURL(5, 8)} alt="QR code for your authenticator app" width={210} height={210} style={{ justifySelf: 'center', borderRadius: 10, imageRendering: 'pixelated' }} />
      <details><summary>Can’t scan it?</summary><p className="small" style={{ margin: '8px 0' }}>Type this key into the app instead:</p><div className="key" style={{ fontSize: 14 }}>{start.secret}</div></details>
      <Field label="Code from the app" value={code} onChange={(e) => { setCode(e.target.value); a.clear(); }} inputMode="numeric" autoComplete="one-time-code" maxLength={7} error={a.error?.message} />
      <div className="actions"><Button onClick={onCancel}>Cancel</Button><Button type="submit" kind="primary" busy={a.busy}>Turn on</Button></div>
    </form>
  );
}

/** A password alone can't change two-step sign-in, so these ask for a code as well. */
function CodeGate({ title, about, verb, onClose, run }: { title: string; about: string; verb: string; onClose: () => void; run: (body: { currentPassword: string; code: string }) => Promise<unknown> }) {
  const [f, setF] = useState({ currentPassword: '', code: '' });
  const a = useAction();
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => { const { value } = e.target; setF((was) => ({ ...was, [k]: value })); a.clear(); };
  return <Dialog title={title} onClose={onClose}><form className="stack" onSubmit={(e) => { e.preventDefault(); a.run(() => run(f)); }}>
    <p>{about}</p>
    <Field label="Your password" type="password" autoFocus value={f.currentPassword} onChange={set('currentPassword')} autoComplete="current-password" error={a.on('currentPassword')} />
    <Field label="Code from your app" value={f.code} onChange={set('code')} autoComplete="one-time-code" error={a.on('code')} hint="A backup code works too." />
    {a.general('currentPassword', 'code') && <Notice kind="bad">{a.general('currentPassword', 'code')}</Notice>}
    <div className="actions"><Button onClick={onClose}>Cancel</Button><Button type="submit" kind="primary" busy={a.busy}>{verb}</Button></div>
  </form></Dialog>;
}

export function TwoStep() {
  const me = useMe();
  const personal = Boolean(useConfig()?.personal);
  const refresh = useRefreshMe();
  const toast = useToast();
  const keep = useAction();
  const [gate, setGate] = useState<'on' | 'off' | 'codes' | null>(null);
  const [start, setStart] = useState<{ secret: string; uri: string } | null>(null);
  const [codes, setCodes] = useState<string[] | null>(null);
  const finish = () => { setStart(null); setCodes(null); refresh(); };
  return (
    <Section title="Two-step sign-in" about="A code from your phone as well as your password. It’s optional, and the best protection your account can have.">
      {me.twoStepOffAt && <Notice kind="bad"><p><b>This will be turned off on {fullDate(me.twoStepOffAt)}, because someone asked.</b> They had your password and recovery key. If it wasn’t you, stop it, then change both.</p>
        <Button kind="small" style={{ marginTop: 8 }} busy={keep.busy} onClick={() => keep.run(async () => { await post('/account/two-step/keep'); await refresh(); toast('Two-step sign-in stays on'); })}>Keep two-step sign-in on</Button></Notice>}
      <div className="row wrap"><span className={`tag ${me.twoStep ? 'good' : 'warn'}`}>{me.twoStep ? 'On' : 'Off'}</span>{me.twoStep && <span className="small muted">{plural(me.backupCodesLeft, 'backup code')} left</span>}</div>
      {!me.twoStep && <p>Without it, anyone who learns your password can read your mail and reset your accounts elsewhere. You’ll need an authenticator app, such as the one in your phone’s password manager.</p>}
      {me.twoStep && me.backupCodesLeft <= 3 && <Notice>{me.backupCodesLeft ? 'You’re running low on backup codes.' : 'You have no backup codes left.'} Get new ones, so losing your phone doesn’t lock you out.</Notice>}
      {me.twoStep && !me.recoveryEmailVerified && <Notice>If you lose both your phone and your backup codes, you can’t get back in, {personal ? 'even with your recovery key. Keep the backup codes somewhere other than your phone.' : 'because this account has no confirmed recovery email.'}</Notice>}
      <div className="row wrap">{me.twoStep ? <><Button onClick={() => setGate('codes')}>Get new backup codes</Button><Button kind="quiet" onClick={() => setGate('off')}>Turn off</Button></> : <Button kind="primary" onClick={() => setGate('on')}>Turn on</Button>}</div>
      {me.twoStep && <p className="small muted">Moving to a new phone? Turn it off with a code from the old one, then turn it on again.</p>}
      {gate === 'on' && <PasswordGate title="Turn on two-step sign-in" about="Have your authenticator app ready." verb="Continue" onClose={() => setGate(null)} run={async (currentPassword) => { setStart(await post('/account/two-step/begin', { currentPassword })); setGate(null); }} />}
      {gate === 'off' && <CodeGate title="Turn off two-step sign-in?" about="Your account will be protected by your password alone." verb="Turn off" onClose={() => setGate(null)} run={async (body) => { await post('/account/two-step/disable', body); await refresh(); setGate(null); toast('Two-step sign-in is off'); }} />}
      {gate === 'codes' && <CodeGate title="Get new backup codes" about="Your old codes stop working straight away." verb="Replace codes" onClose={() => setGate(null)} run={async (body) => { setCodes((await post('/account/two-step/codes', body)).backupCodes); setGate(null); }} />}
      {start && <Dialog title="Scan this with your authenticator app" onClose={finish}><Enrol start={start} onCancel={() => setStart(null)} onDone={finish} /></Dialog>}
      {codes && <Dialog title="Your new backup codes" onClose={finish}><Codes codes={codes} onDone={finish} /></Dialog>}
    </Section>
  );
}
