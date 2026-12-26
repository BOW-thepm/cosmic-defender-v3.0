import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronRight, LoaderCircle, Plus } from 'lucide-react';
import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { api, ApiError, get, patiently, post, useConfig, type MailboxState } from '../api.ts';
import { Avatar } from '../brand.tsx';
import { fullDate } from '../format.ts';
import { cleanUsername, SLOW, useAvailability } from '../pages/auth.tsx';
import { accountKey, inAccount } from '../session.ts';
import { Button, Dialog, Field, LoadError, Notice, Skeletons, useAction, useToast } from '../ui.tsx';
import { Section } from './account.tsx';

interface Mailbox extends MailboxState { id: string; key: string; address: string; firstName: string; lastName: string; primary: boolean }

/** Makes a real mailbox. It opens only once it can send and receive. */
function AddDialog({ onClose }: { onClose: () => void }) {
  const config = useConfig();
  const [username, setUsername] = useState('');
  const a = useAction();
  const [slow, setSlow] = useState(false);
  const { result, checking } = useAvailability(username);
  const bad = username && result && !result.available ? result.message : null;
  return <Dialog title="Add mailbox" onClose={onClose}><form className="stack" noValidate onSubmit={(e) => { e.preventDefault(); if (!username || bad) return; a.run(async () => { const { key } = await patiently(() => post<{ key: string }>('/mailboxes', { username }), () => setSlow(true)); location.assign(inAccount(key)); }); }}>
    <p>Create another address with an inbox of its own. You’ll switch to it from the account menu, without another password.</p>
    <Field label="New email address" value={username} onChange={(e) => { setUsername(cleanUsername(e.target.value)); a.clear(); }} suffix={`@${config?.mailDomain ?? ''}`} maxLength={30} autoFocus autoComplete="off" autoCapitalize="none" spellCheck={false}
      error={bad ?? a.on('username')} good={result?.available ? result.message : null} hint={checking ? <span className="row"><LoaderCircle size={15} className="spin" /> Checking</span> : 'Letters and numbers.'} />
    {a.general('username') && <Notice kind="bad">{a.general('username')}</Notice>}
    {a.busy && slow && <Notice>{SLOW}</Notice>}
    <div className="actions"><Button onClick={onClose}>Cancel</Button><Button type="submit" kind="primary" busy={a.busy}>{a.busy ? 'Creating your mailbox' : 'Create mailbox'}</Button></div>
  </form></Dialog>;
}

export function Mailboxes() {
  const q = useQuery({ queryKey: ['mailboxes'], queryFn: () => get<Mailbox[]>('/mailboxes'), refetchInterval: 15_000 });
  const gone = useQuery({ queryKey: ['mailboxes', 'removed'], queryFn: () => get<string[]>('/mailboxes/removed') });
  const [params, setParams] = useSearchParams();
  const [remove, setRemove] = useState<Mailbox | null>(null);
  const client = useQueryClient();
  const toast = useToast();
  const mend = useAction(), back = useAction();
  const [on, setOn] = useState('');
  const slowly = () => toast('The mail server can take about 3 minutes. Keep this page open.');
  const reconnect = (b: Mailbox) => { setOn(b.id); mend.run(async () => {
    await patiently(() => post(`/mailboxes/${b.id}/reconnect`), slowly);
    for (const k of ['me', 'accounts', 'mailboxes']) client.invalidateQueries({ queryKey: [k] });
    toast(`${b.address} is connected`);
  }); };
  const bringBack = (address: string) => { setOn(address); back.run(async () => { const { key } = await patiently(() => post<{ key: string }>('/mailboxes', { username: address.split('@')[0] }), slowly); location.assign(inAccount(key)); }); };
  const state = (b: Mailbox) => b.status === 'sign_in' ? 'Disconnected' : b.status === 'unreachable' ? 'Can’t reach the mail server. Trying again' : b.importing ? 'Bringing in your mail' : b.syncedAt ? `Last checked ${fullDate(b.syncedAt)}` : 'Waiting for the first check';
  return (
    <>
      <Section title="Your mailboxes" about="Each one is separate: its own mail, labels, rules, signature and settings.">
        {q.isPending ? <Skeletons rows={3} /> : q.error ? <LoadError error={q.error} retry={q.refetch} /> : <ul className="rows">{q.data.map((b) => <li key={b.id} style={{ flexWrap: 'wrap' }}>
          <a className="account-link" style={{ flex: '1 1 270px', minWidth: 0 }} href={inAccount(b.key)} aria-label={`Open ${b.address}`}><Avatar address={b.address} name={b.firstName} size={40} /><span className="grow"><b className="cut">{b.address}</b>{b.primary && <span className="small muted" style={{ display: 'block' }}>You sign in with this address</span>}<span className={`small ${b.status === 'ok' ? 'muted' : ''}`} style={b.status === 'ok' ? undefined : { color: 'var(--danger)' }}>{state(b)}</span></span>{b.key === accountKey ? <span className="tag good">Open now</span> : <ChevronRight size={17} aria-hidden />}</a>
          <span className="row">{b.status !== 'ok' && <Button kind="small" busy={mend.busy && on === b.id} onClick={() => reconnect(b)} aria-label={`Reconnect ${b.address}`}>Reconnect</Button>}{!b.primary && <Button kind="small quiet" onClick={() => setRemove(b)} aria-label={`Remove ${b.address}`}>Remove</Button>}</span>
        </li>)}</ul>}
        {mend.error && <Notice kind="bad">{mend.error.message}</Notice>}
        <Button style={{ justifySelf: 'start' }} onClick={() => setParams({ add: '1' }, { replace: true })}><Plus size={17} aria-hidden />Add mailbox</Button>
      </Section>
      {Boolean(gone.data?.length) && <Section title="Removed mailboxes" about="Their mail is kept, and nobody else can take these addresses.">
        <ul className="rows">{gone.data!.map((address) => <li key={address}><b className="grow cut">{address}</b><Button kind="small" busy={back.busy && on === address} onClick={() => bringBack(address)} aria-label={`Add back ${address}`}>Add back</Button></li>)}</ul>
        {back.error && <Notice kind="bad">{back.error.message}</Notice>}
      </Section>}
      {params.has('add') && <AddDialog onClose={() => setParams({}, { replace: true })} />}
      {remove && <Remove box={remove} onClose={() => { setRemove(null); q.refetch(); gone.refetch(); }} />}
    </>
  );
}

function Remove({ box, onClose }: { box: Mailbox; onClose: () => void }) {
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
    <p>It leaves your account menu. Its labels, rules, signature and what you marked important are lost.</p>
    <p>Its messages are kept and new mail keeps arriving, so you can add it back later.</p>
    {onlyHere && <Notice kind="bad">{onlyHere} Open the mailbox and give it a minute to save, or remove it anyway.</Notice>}
    {a.error && <Notice kind="bad">{a.error.message}</Notice>}
    <div className="actions"><Button onClick={onClose}>Keep mailbox</Button><Button kind="danger" busy={a.busy} onClick={() => go(Boolean(onlyHere))}>{onlyHere ? 'Remove anyway' : 'Remove mailbox'}</Button></div>
  </Dialog>;
}
