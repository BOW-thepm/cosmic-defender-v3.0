import { useQuery } from '@tanstack/react-query';
import { Check, LoaderCircle, UsersRound, X } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router';
import { get, useConfig } from '../api.ts';
import { Logo, Avatar } from '../brand.tsx';
import { useTitle } from '../ui.tsx';

export interface Availability { available: boolean; reason?: string; message: string; suggestions: string[] }

/** Live availability, asked 300ms after typing stops. */
export function useAvailability(username: string) {
  const [asked, setAsked] = useState(username);
  useEffect(() => { const t = setTimeout(() => setAsked(username), 300); return () => clearTimeout(t); }, [username]);
  const enabled = asked.length > 0;
  const { data, isFetching } = useQuery({ queryKey: ['username', asked], queryFn: () => get<Availability>(`/auth/username?u=${encodeURIComponent(asked)}`), enabled, staleTime: 10_000 });
  const current = asked === username && enabled ? data : undefined;
  return { result: current, checking: username.length > 0 && (asked !== username || (isFetching && !data)) };
}
export const cleanUsername = (v: string) => v.toLowerCase().replace(/@.*$/, '').replace(/\s/g, '');

export function PublicHeader() {
  return (
    <header className="pub-head">
      <Link to="/" aria-label="Tomex home" style={{ textDecoration: 'none' }}><Logo size={34} /></Link>
      <nav className="row"><Link className="btn quiet" to="/login">Sign in</Link><Link className="btn primary" to="/register">Create account</Link></nav>
    </header>
  );
}
export function PublicFooter() {
  return (
    <footer className="pub-foot">
      <Logo size={24} />
      <nav className="row wrap" style={{ gap: 20 }}><Link to="/terms">Terms</Link><Link to="/privacy">Privacy</Link><Link to="/recover">Recover an account</Link></nav>
    </footer>
  );
}

/** A drawing of the inbox, with invented senders. */
function Preview({ address }: { address: string }) {
  const rows: [string, string, string, string, boolean, boolean][] = [
    ['Sarah Lindqvist', 'Saturday at the lake', 'The cabin is free after all. Could you bring the small stove?', '09:41', true, false],
    ['Northline Rail', 'Your booking to Edinburgh', 'Sunday 12 January. Coach C, seat 41, by the window.', '08:15', true, false],
    ['Kite Club', 'Three new photos from Sunday', 'Mei and two others shared photos with the group.', '07:52', false, true],
    ['Ruth Johnson', 'Photographs of your grandfather', 'I found the box we talked about. There are eleven.', 'Mon', false, false],
  ];
  return (
    <div className="preview-box" aria-hidden="true">
      <div className="preview-top"><Logo size={22} /><span className="cut">{address}</span><Avatar address={address} name={address} size={30} /></div>
      <div className="cats"><span className="on">All</span><span>Primary</span><span>Social</span></div>
      {rows.map(([from, subject, text, at, unread, social]) => (
        <div key={from} className={`preview-row ${unread ? 'unread' : ''}`}>
          <Avatar address={from} name={from} size={36} />
          <div><p><b className="grow cut">{from}</b><time>{at}</time></p><p className="cut subject">{subject}</p><p className="cut small muted">{text}</p>{social && <span className="tag"><UsersRound size={13} />Social</span>}</div>
        </div>
      ))}
    </div>
  );
}

export function Landing() {
  useTitle('Email');
  const config = useConfig();
  const navigate = useNavigate();
  const [name, setName] = useState('');
  const { result, checking } = useAvailability(name);
  const domain = config?.mailDomain ?? 'tomex.com';
  const submit = (e: FormEvent) => { e.preventDefault(); navigate(name ? `/register?u=${encodeURIComponent(name)}` : '/register'); };

  return (
    <div className="landing">
      <PublicHeader />
      <main>
        <section className="hero">
          <div className="hero-copy">
            <h1>Your own email address, in a minute.</h1>
            <p>Tomex is an independent email service. Choose an address, set a password, and start writing. Make another account whenever you need one.</p>
            <form onSubmit={submit}>
              <label htmlFor="claim">Choose your address</label>
              <div className="claim">
                <input id="claim" value={name} onChange={(e) => setName(cleanUsername(e.target.value))} placeholder="your.name" maxLength={30} autoComplete="off" autoCapitalize="none" spellCheck={false} aria-describedby="claim-note" />
                <span>@{domain}</span>
                <button type="submit" className="btn primary">Create account</button>
              </div>
              <div id="claim-note" className="claim-note" aria-live="polite">
                {checking ? <><LoaderCircle size={17} className="spin" /> Checking</> : result ? (
                  <><span className={result.available ? 'yes' : 'no'}>{result.available ? <Check size={17} /> : <X size={17} />} {result.message}</span>
                    {result.suggestions.map((s) => <button key={s} type="button" className="link-btn" onClick={() => setName(s)}>{s}</button>)}</>
                ) : 'Type a name to see if it’s free.'}
              </div>
            </form>
          </div>
          <Preview address={`${name || 'your.name'}@${domain}`} />
        </section>

        <section className="habits">
          <h2>What your mailbox does for you</h2>
          <div className="habit-grid">
            <article className="habit wide">
              <h3>Change your mind before it leaves</h3>
              <p>Every message waits ten seconds before it goes. Undo brings it straight back to your drafts, exactly as you left it.</p>
              <div className="demo-toast"><span>Sending in 7 seconds</span><b>Undo</b></div>
            </article>
            <article className="habit">
              <h3>See what happened to it</h3>
              <p>Each recipient has their own status. If something wasn’t delivered, Tomex says so and tells you why.</p>
              <ul className="demo-list"><li><Check size={16} /> sarah@{domain} <b>Delivered</b></li><li className="no"><X size={16} /> old.friend@{domain} <b>No such address</b></li></ul>
            </article>
            <article className="habit">
              <h3>Keep accounts apart</h3>
              <p>One for home, one for a project. Each has its own password, mailbox and settings, and you can switch between them.</p>
              <ul className="demo-accounts">{['ruth.home', 'ruth.studio'].map((n) => <li key={n}><Avatar address={`${n}@${domain}`} name={n} size={30} />{n}@{domain}</li>)}</ul>
            </article>
            <article className="habit wide">
              <h3>Images wait for your say-so</h3>
              <p>Pictures in email can tell the sender when and where you opened it. Tomex holds them back until you ask, one message at a time or always.</p>
              <div className="demo-block"><span>Images are blocked so the sender can’t see that you opened this.</span><b>Load images</b></div>
            </article>
          </div>
        </section>

        {config && !(config.outbound && config.inbound) && (
          <section className="today">
            <h2>Where Tomex is today</h2>
            <p>Mail between Tomex addresses works now. Sending to and receiving from other providers is still being connected. Until it is, a message to an outside address is kept and clearly marked as not sent.</p>
          </section>
        )}
      </main>
      <PublicFooter />
    </div>
  );
}
