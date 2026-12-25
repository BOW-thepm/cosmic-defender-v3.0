import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronRight, Plus } from 'lucide-react';
import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { api, ApiError, get, post, signOut, useConfig, useMe, type MailboxState } from '../api.ts';
import { Avatar } from '../brand.tsx';
import { fullDate, isEmail } from '../format.ts';
import { Shell } from '../pages/auth.tsx';
import { accountKey, inAccount } from '../session.ts';
import { Button, Dialog, Field, LoadError, Notice, Skeletons, useAction, useTitle, useToast } from '../ui.tsx';
import { Section } from './account.tsx';

interface Mailbox extends MailboxState { id: string; key: string; address: string; firstName: string; lastName: string }

/** What has to exist at the provider first. Tomex can't make or see any of it. */
function Before({ provider }: { provider: string }) {
  return <details><summary>Where do I find these?</summary><ol className="how small" style={{ marginTop: 10 }}>
    <li>The mailbox itself is created on {provider}’s website, under Users.</li>
    <li>There, open the mailbox’s password settings and create an app password. Leave only IMAP and SMTP ticked.</li>
    <li>{provider} shows the app password once. Copy it and paste it here.</li>
  </ol></details>;
}

function AddForm({ onCancel }: { onCancel?: () => void }) {
  const provider = useConfig()?.personal?.provider ?? '';
  const me = useMe();
  const [f, setF] = useState({ address: '', appPassword: '', firstName: me.firstName, lastName: me.lastName });
  const [touched, setTouched] = useState(false);
  const a = useAction();
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => { const { value } = e.target; setF((was) => ({ ...was, [k]: value })); if (k === 'address') setTouched(false); a.clear(); };
  const wrong = touched && !isEmail(f.address.trim().toLowerCase()) ? 'Enter the whole address, like name@example.com.' : null;
  const submit = () => {
    setTouched(true);
    if (!isEmail(f.address.trim().toLowerCase())) return;
    a.run(async () => { const { key } = await post<{ key: string }>('/mailboxes', f); location.assign(inAccount(key)); });
  };
  return (
    <form className="stack" noValidate onSubmit={(e) => { e.preventDefault(); submit(); }}>
      <Field label="Email address" type="email" value={f.address} onChange={set('address')} onBlur={() => setTouched(Boolean(f.address))} autoFocus autoComplete="off" autoCapitalize="none" spellCheck={false} error={wrong ?? a.on('address')} />
      <Field label="App password" type="password" value={f.appPassword} onChange={set('appPassword')} autoComplete="off" spellCheck={false} error={a.on('appPassword')} hint={`Made for this mailbox at ${provider}. Not the password you use on its website. Tomex encrypts it and never shows it again.`} />
      <div className="two"><Field label="First name" value={f.firstName} onChange={set('firstName')} autoComplete="off" maxLength={60} error={a.on('firstName')} /><Field label="Last name" value={f.lastName} onChange={set('lastName')} autoComplete="off" maxLength={60} error={a.on('lastName')} /></div>
      <p className="small muted">People see this name when you write from this address.</p>
      <Before provider={provider} />
      {a.general('address', 'appPassword', 'firstName', 'lastName') && <Notice kind="bad">{a.general('address', 'appPassword', 'firstName', 'lastName')}</Notice>}
      <div className="actions">{onCancel && <Button onClick={onCancel}>Cancel</Button>}<Button type="submit" kind={onCancel ? 'primary' : 'primary full'} busy={a.busy}>{a.busy ? 'Connecting' : 'Add mailbox'}</Button></div>
    </form>
  );
}

/** Signed in, with nothing connected yet. */
export function FirstMailbox() {
  useTitle('Add your first mailbox');
  const provider = useConfig()?.personal?.provider;
  return <Shell><div className="stack">
    <div><h1>Add your first mailbox</h1><p className="muted">Connect a {provider} mailbox once. After that, your Tomex password opens it, and you can add more and switch between them.</p></div>
    <AddForm />
    <button type="button" className="link-btn" style={{ justifySelf: 'center' }} onClick={() => signOut()}>Sign out</button>
  </div></Shell>;
}

export function Mailboxes() {
  const provider = useConfig()?.personal?.provider ?? '';
  const q = useQuery({ queryKey: ['mailboxes'], queryFn: () => get<Mailbox[]>('/mailboxes'), refetchInterval: 15_000 });
  const [params, setParams] = useSearchParams();
  const [mend, setMend] = useState<Mailbox | null>(null);
  const [remove, setRemove] = useState<Mailbox | null>(null);
  const adding = params.has('add');
  const state = (b: Mailbox) => b.status === 'sign_in' ? 'Needs a new app password' : b.status === 'unreachable' ? `Can’t reach ${provider}. Trying again` : b.importing ? 'Bringing in your mail' : b.syncedAt ? `Last checked ${fullDate(b.syncedAt)}` : 'Waiting for the first check';
  return (
    <>
      <Section title="Connected mailboxes" about="Each one is separate: its own mail, labels, rules, signature and settings.">
        {q.isPending ? <Skeletons rows={3} /> : q.error ? <LoadError error={q.error} retry={q.refetch} /> : <ul className="rows">{q.data.map((b) => <li key={b.id} style={{ flexWrap: 'wrap' }}>
          <a className="account-link" style={{ flex: '1 1 270px', minWidth: 0 }} href={inAccount(b.key)} aria-label={`Open ${b.address}`}><Avatar address={b.address} name={b.firstName} size={40} /><span className="grow"><b className="cut">{b.address}</b><span className={`small ${b.status === 'ok' ? 'muted' : ''}`} style={b.status === 'ok' ? undefined : { color: 'var(--danger)' }}>{state(b)}</span></span>{b.key === accountKey ? <span className="tag good">Open now</span> : <ChevronRight size={17} aria-hidden />}</a>
          <span className="row"><Button kind="small" onClick={() => setMend(b)} aria-label={`Reconnect ${b.address}`}>Reconnect</Button><Button kind="small quiet" onClick={() => setRemove(b)} aria-label={`Remove ${b.address}`}>Remove</Button></span>
        </li>)}</ul>}
        <Button style={{ justifySelf: 'start' }} onClick={() => setParams({ add: '1' }, { replace: true })}><Plus size={17} aria-hidden />Add mailbox</Button>
      </Section>
      <Section title="Creating and deleting addresses" about={`${provider} holds the mailboxes. Tomex connects to them.`}>
        <p>Adding or removing a mailbox here only connects or disconnects it. To create a brand-new address, or to delete one for good, use {provider}’s own website.</p>
      </Section>
      {adding && <Dialog title="Add mailbox" onClose={() => setParams({}, { replace: true })}><AddForm onCancel={() => setParams({}, { replace: true })} /></Dialog>}
      {mend && <Reconnect box={mend} provider={provider} onClose={() => { setMend(null); q.refetch(); }} />}
      {remove && <Remove box={remove} provider={provider} onClose={() => { setRemove(null); q.refetch(); }} />}
    </>
  );
}

function Reconnect({ box, provider, onClose }: { box: Mailbox; provider: string; onClose: () => void }) {
  const [appPassword, setPassword] = useState('');
  const client = useQueryClient();
  const toast = useToast();
  const a = useAction();
  return <Dialog title={`Reconnect ${box.address}`} onClose={onClose}><form className="stack" onSubmit={(e) => { e.preventDefault(); a.run(async () => { await post(`/mailboxes/${box.id}/reconnect`, appPassword.trim() ? { appPassword } : {}); client.invalidateQueries({ queryKey: ['me'] }); client.invalidateQueries({ queryKey: ['accounts'] }); toast(`${box.address} is connected`); onClose(); }); }}>
    {box.status === 'sign_in' && <p>{provider} no longer accepts the app password Tomex has. It may have been deleted or changed there. Create a new one and paste it here.</p>}
    <Field label={box.status === 'sign_in' ? 'New app password' : 'New app password (optional)'} type="password" autoFocus value={appPassword} onChange={(e) => { setPassword(e.target.value); a.clear(); }} autoComplete="off" error={a.on('appPassword')} hint="Leave it empty to try the saved one again." />
    <Before provider={provider} />
    {a.general('appPassword') && <Notice kind="bad">{a.general('appPassword')}</Notice>}
    <div className="actions"><Button onClick={onClose}>Cancel</Button><Button type="submit" kind="primary" busy={a.busy}>Reconnect</Button></div>
  </form></Dialog>;
}

function Remove({ box, provider, onClose }: { box: Mailbox; provider: string; onClose: () => void }) {
  const client = useQueryClient();
  const toast = useToast();
  const a = useAction();
  const [onlyHere, setOnlyHere] = useState('');
  const go = (anyway: boolean) => a.run(async () => {
    try { await api('DELETE', `/mailboxes/${box.id}${anyway ? '?anyway=1' : ''}`); } catch (e) {
      if (e instanceof ApiError && e.code === 'only_here') return setOnlyHere(e.message);
      throw e;
    }
    if (box.key === accountKey) return location.assign('/'); // this page belongs to the mailbox that has just gone
    client.invalidateQueries({ queryKey: ['accounts'] });
    toast(`${box.address} removed`);
    onClose();
  });
  return <Dialog title={`Remove ${box.address}?`} onClose={onClose}>
    <p>Tomex forgets the app password and its copy of this mailbox. Labels, rules, the signature and what you marked important here are lost.</p>
    <p>The mailbox and its messages stay at {provider}, and new mail keeps arriving there.</p>
    {onlyHere && <Notice kind="bad">{onlyHere} Open the mailbox and give Tomex a minute to save, or remove it anyway.</Notice>}
    {a.error && <Notice kind="bad">{a.error.message}</Notice>}
    <div className="actions"><Button onClick={onClose}>Keep mailbox</Button><Button kind="danger" busy={a.busy} onClick={() => go(Boolean(onlyHere))}>{onlyHere ? 'Remove anyway' : 'Remove mailbox'}</Button></div>
  </Dialog>;
}
