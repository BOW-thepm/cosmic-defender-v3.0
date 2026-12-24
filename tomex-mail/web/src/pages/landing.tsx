import { useQuery } from '@tanstack/react-query';
import { Check, LoaderCircle, X } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router';
import { get, useConfig } from '../api.ts';
import { bytes } from '../format.ts';
import { Logo, Stamp } from '../stamp.tsx';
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

export function Landing() {
  useTitle('Personal email');
  const config = useConfig();
  const navigate = useNavigate();
  const [name, setName] = useState('');
  const { result, checking } = useAvailability(name);
  const domain = config?.mailDomain ?? 'tomex.com';
  const shown = name || 'your.name';
  const submit = (e: FormEvent) => { e.preventDefault(); navigate(name ? `/register?u=${encodeURIComponent(name)}` : '/register'); };

  return (
    <div className="landing">
      <PublicHeader />
      <main>
        <section className="hero">
          <div className="hero-copy">
            <h1>An address with your name on it.</h1>
            <p>Tomex is independent personal email. Pick an address, write to people, and keep your correspondence in order.</p>
            <form onSubmit={submit}>
              <label htmlFor="claim">Choose your address</label>
              <div className="claim">
                <input id="claim" value={name} onChange={(e) => setName(cleanUsername(e.target.value))} placeholder="your.name" maxLength={30} autoComplete="off" autoCapitalize="none" spellCheck={false} aria-describedby="claim-note" />
                <span>@{domain}</span>
                <button type="submit" className="btn primary">Claim it</button>
              </div>
              <div id="claim-note" className="claim-note" aria-live="polite">
                {checking ? <><LoaderCircle size={17} className="spin" /> Checking</> : result ? (
                  <><span className={result.available ? 'yes' : 'no'}>{result.available ? <Check size={17} /> : <X size={17} />} {result.message}</span>
                    {result.suggestions.map((s) => <button key={s} type="button" className="link-btn" onClick={() => setName(s)}>{s}</button>)}</>
                ) : 'Type a name to see if it’s free.'}
              </div>
            </form>
          </div>
          <div className="envelope" aria-hidden="true">
            <div className="envelope-in">
              <div className="envelope-stamp"><Stamp address={`${shown}@${domain}`} name={shown} size={132} /></div>
              <svg className={`postmark ${result?.available ? 'on' : ''}`} viewBox="0 0 210 110" fill="none" stroke="currentColor" strokeWidth="2.500">
                <circle cx="54" cy="55" r="46" /><circle cx="54" cy="55" r="31" />
                <path id="pm" d="M54 94a39 39 0 1 1 .1 0" stroke="none" />
                <text fill="currentColor" stroke="none" fontSize="12.500" fontWeight="700" letterSpacing="2.500"><textPath href="#pm" startOffset="12">Tomex Mail  Tomex Mail</textPath></text>
                <text x="54" y="60" textAnchor="middle" fill="currentColor" stroke="none" fontSize="15" fontWeight="800">yours</text>
                <path d="M104 30q13-9 26 0t26 0 26 0 26 0M104 47q13-9 26 0t26 0 26 0 26 0M104 64q13-9 26 0t26 0 26 0 26 0M104 81q13-9 26 0t26 0 26 0 26 0" />
              </svg>
              <p className="envelope-to"><span>{shown}</span><span>@{domain}</span></p>
            </div>
          </div>
        </section>

        <section className="habits">
          <h2>Built around how you handle letters</h2>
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
              <h3>Know a sender at a glance</h3>
              <p>Every address gets its own stamp. The same sender always looks the same, so a stranger using a familiar name stands out.</p>
              <div className="demo-stamps">{['sarah', 'david', 'mei', 'kwame', 'ruth'].map((n) => <Stamp key={n} address={`${n}@${domain}`} name={n} size={58} />)}</div>
            </article>
            <article className="habit wide">
              <h3>Images wait for your say-so</h3>
              <p>Pictures in email can tell the sender when and where you opened it. Tomex holds them back until you ask, one message at a time or always.</p>
              <div className="demo-block"><span>Images are blocked so the sender can’t see that you opened this.</span><b>Load images</b></div>
            </article>
          </div>
        </section>

        <section className="plans" id="plans">
          <h2>Two plans, one address</h2>
          <div className="plan-table" role="table" aria-label="Plans">
            <div role="row"><span role="columnheader" className="sr">Feature</span><b role="columnheader">Free</b><b role="columnheader">Premium</b></div>
            {(config?.plans.length ? [
              ['Storage', ...config.plans.map((p) => bytes(p.storage_bytes))],
              ['Recipients a day', ...config.plans.map((p) => p.daily_send_limit.toLocaleString())],
              ['Labels', ...config.plans.map((p) => String(p.max_labels))],
              ['Sorting rules', ...config.plans.map((p) => String(p.max_rules))],
              ['Undo send', 'Yes', 'Yes'], ['Two-step sign-in', 'Yes', 'Yes'],
              ['Send later', ...config.plans.map((p) => (p.schedule_send ? 'Yes' : 'No'))],
              ['Accent colours', ...config.plans.map((p) => (p.custom_accent ? 'Yes' : 'No'))],
              ['Priority support', ...config.plans.map((p) => (p.priority_support ? 'Yes' : 'No'))],
            ] : []).map(([label, ...v]) => <div role="row" key={label}><span role="rowheader">{label}</span>{v.map((x, i) => <span role="cell" key={i} className={x === 'No' ? 'muted' : ''}>{x}</span>)}</div>)}
          </div>
          <p className="muted">Premium isn’t on sale yet. Start on Free and your address and mail stay put when it opens.</p>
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
