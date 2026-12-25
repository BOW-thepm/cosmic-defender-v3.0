import letterFont from '@fontsource-variable/schibsted-grotesk/files/schibsted-grotesk-latin-wght-normal.woff2?url';
import { useQuery } from '@tanstack/react-query';
import { Archive, ArrowLeft, Check, Clock, Ellipsis, Flag, Forward, Inbox, MailOpen, Paperclip, Reply, ReplyAll, ShieldAlert, ShieldCheck, ShieldQuestion, Star, Tag, Trash2, Undo2, UserRound, UsersRound, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { get, post, useMe, type Message, type Person } from '../api.ts';
import { bytes, fullDate, shortDate, who } from '../format.ts';
import { Avatar } from '../brand.tsx';
import { photoUrl } from '../account/switch.tsx';
import { isDark } from '../theme.ts';
import { Button, Dialog, IconButton, LoadError, Menu, Notice, Skeletons, useAction, useTitle, useToast } from '../ui.tsx';
import { LabelMenuItems } from './list.tsx';
import { FileCard, SCAN, useScans } from './files.tsx';
import { useAct, useStartDraft, type Action, type useBox } from './shared.ts';

/**
 * Message HTML is sanitised on the server, then shown in a frame that cannot run scripts, submit forms or
 * reach the network. Remote images are off until the reader asks.
 */
export function MessageBody({ html, images, title }: { html: string; images: boolean; title: string }) {
  const ref = useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = useState(120);
  // Designed mail brings its own colours, so it keeps a white page. Plain mail follows the theme.
  const designed = /<table|bgcolor|background/i.test(html);
  const dark = isDark() && !designed;
  const origin = location.origin;
  const doc = `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; font-src ${origin}; img-src ${origin}${images ? ' https: http:' : ''}; style-src 'unsafe-inline'"><base target="_blank">
<style>@font-face{font-family:'Schibsted Grotesk Variable';src:url(${new URL(letterFont, origin)}) format('woff2');font-weight:400 900}:root{color-scheme:${dark ? 'dark' : 'light'}}html{overflow-x:auto;overflow-y:hidden}body{margin:0;padding:${designed ? '12px' : '0 0 2px'};font:16px/1.6 'Schibsted Grotesk Variable',system-ui,sans-serif;color:${dark ? '#e5ecf6' : '#14213d'};background:${designed ? '#fff' : 'transparent'};overflow-wrap:anywhere}p{margin:0 0 1em}a{color:${dark ? '#9cbcf5' : '#1a56c4'}}img{max-width:100%;height:auto}blockquote{margin:0 0 1em;padding-left:14px;border-left:2px solid #9db0c6}pre{white-space:pre-wrap}table{max-width:100%}</style><body>${html}</body>`;
  useEffect(() => {
    const frame = ref.current!;
    let watch: ResizeObserver | undefined;
    const fit = () => { const b = frame.contentDocument?.body; if (b) setHeight(Math.ceil(b.getBoundingClientRect().height) + 4); };
    const loaded = () => { fit(); watch?.disconnect(); if (frame.contentDocument?.body) { watch = new ResizeObserver(fit); watch.observe(frame.contentDocument.body); } };
    frame.addEventListener('load', loaded);
    loaded();
    return () => { frame.removeEventListener('load', loaded); watch?.disconnect(); };
  }, [doc]);
  return <iframe ref={ref} className={`body-frame ${designed ? 'designed' : ''}`} title={title} sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox" srcDoc={doc} style={{ height }} />;
}

const people = (list: Person[], me: string) => list.map((p) => (p.address === me ? 'me' : who(p))).join(', ');
const STATUS: Record<string, [string, string, typeof Check]> = {
  delivered: ['Delivered', 'good', Check], accepted: ['Accepted by their provider', 'good', Check], queued: ['Sending', 'warn', Clock], deferred: ['Delayed, trying again', 'warn', Clock], held: ['Not sent', 'bad', X], bounced: ['Not delivered', 'bad', X],
};

function Deliveries({ m }: { m: Message }) {
  const { refresh } = useAct();
  const action = useAction();
  const bad = m.deliveries.some((d) => ['held', 'bounced'].includes(d.status));
  if (!m.deliveries.length) return null;
  return (
    <details className="deliveries" open={bad}>
      <summary>{bad ? 'Some recipients didn’t get this' : 'Delivery status'}</summary>
      <ul>{m.deliveries.map((d) => { const [label, tone, Icon] = STATUS[d.status]!; return <li key={d.recipient}><span className="cut">{d.recipient}</span><span className={`tag ${tone}`}><Icon size={13} aria-hidden />{label}</span>{['held', 'bounced', 'deferred'].includes(d.status) && d.detail && <p className="small muted">{d.detail}</p>}</li>; })}</ul>
      {m.deliveries.some((d) => d.status === 'held') && <Button kind="small" busy={action.busy} onClick={async () => { await action.run(() => post(`/mail/messages/${m.id}/retry`)); refresh(); }}>Try again</Button>}
      {action.error && <p className="small" role="alert" style={{ color: 'var(--danger)' }}>{action.error.message}</p>}
    </details>
  );
}

function AuthBadge({ m }: { m: Message }) {
  if (!m.auth) return null;
  // Older messages were filed before Tomex recorded which domain was proven.
  const ok = m.auth.verified === undefined ? m.auth.dmarc === 'pass' : m.auth.verified !== null;
  const bad = m.auth.dmarc === 'fail';
  const Icon = ok ? ShieldCheck : bad ? ShieldAlert : ShieldQuestion;
  return <p className="auth-line small"><Icon size={16} style={{ color: ok ? 'var(--ok)' : 'var(--danger)' }} aria-hidden />{ok ? `Confirmed as sent by ${m.from.address.split('@')[1]}` : bad ? 'This may not be from who it says. Be careful with links and requests.' : 'Tomex couldn’t confirm who sent this.'}</p>;
}

export function Report({ m, onClose }: { m: Message; onClose: () => void }) {
  const { act } = useAct();
  const toast = useToast();
  const action = useAction();
  const [reason, setReason] = useState('phishing');
  const [note, setNote] = useState('');
  const [share, setShare] = useState(false);
  return (
    <Dialog title="Report this message" onClose={onClose}>
      <fieldset className="stack tight" style={{ border: 0, padding: 0, margin: 0 }}>
        <legend className="sr">Reason</legend>
        {[['phishing', 'It’s trying to steal information'], ['spam', 'It’s unwanted advertising'], ['harassment', 'It’s threatening or abusive'], ['malware', 'It has a harmful file or link'], ['other', 'Something else']].map(([v, l]) => <label className="check" key={v}><input type="radio" name="reason" checked={reason === v} onChange={() => setReason(v!)} />{l}</label>)}
      </fieldset>
      <div className="field"><label htmlFor="r-note">Anything to add? (optional)</label><textarea id="r-note" className="input" maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} /></div>
      <label className="check"><input type="checkbox" checked={share} onChange={(e) => setShare(e.target.checked)} /><span>Include an excerpt of the message. Without it, Tomex sees only the sender and subject.</span></label>
      {action.error && <Notice kind="bad">{action.error.message}</Notice>}
      <div className="actions"><Button onClick={onClose}>Cancel</Button><Button kind="primary" busy={action.busy} onClick={async () => { if (await action.run(() => post(`/mail/messages/${m.id}/report`, { reason, note, shareExcerpt: share }))) { onClose(); if (['inbox', 'archive'].includes(m.folder)) act([m.id], 'spam'); toast('Reported. Thank you'); } }}>Send report</Button></div>
    </Dialog>
  );
}

export function Reader({ box, id, onMove }: { box: ReturnType<typeof useBox>; id: string; onMove: (action: Action) => void }) {
  const me = useMe();
  const { data: m, isPending, error, refetch } = useQuery({ queryKey: ['message', id], queryFn: () => get<Message>(`/mail/messages/${id}`) });
  const scans = useScans(id, m?.attachments ?? []);
  const { act, refresh } = useAct();
  const start = useStartDraft();
  const toast = useToast();
  const [images, setImages] = useState(false);
  const [details, setDetails] = useState(false);
  const [reporting, setReporting] = useState(false);
  const opened = useRef('');
  useTitle(m?.subject || box.name);
  useEffect(() => { setImages(false); setDetails(false); }, [id]);
  // Marked as read once on opening, so "Mark as unread" sticks.
  useEffect(() => { if (m && opened.current !== m.id) { opened.current = m.id; if (!m.isRead) act([m.id], 'read'); } }, [m]);

  if (isPending) return <div className="reader" style={{ padding: 32 }}><Skeletons rows={6} height={22} /></div>;
  if (error) return <div className="reader"><LoadError error={error} retry={() => refetch()} /></div>;
  const mine = m.from.address === me.address;
  const several = m.to.length + m.cc.length > 1;
  const files = scans.filter((a) => !a.inline || SCAN[a.scan].locked);
  const infected = scans.some((a) => a.scan === 'infected');
  const held = m.folder === 'outbox' && scans.some((a) => SCAN[a.scan].locked);
  const movable = ['inbox', 'archive'].includes(m.folder);
  const showImages = images || Boolean(me.prefs.loadImages);
  const earlier = m.thread.filter((t) => t.id !== m.id);
  const system = /^(security|hello|mailer-daemon)@/.test(m.from.address) && m.from.address.split('@')[1] === me.address.split('@')[1];
  const unsend = async () => { try { await post(`/mail/messages/${m.id}/unsend`); refresh(); box.close(); setTimeout(() => box.write(m.id)); } catch (e) { toast((e as Error).message); } };

  return (
    <article className="reader" aria-label={m.subject || 'Message'}>
      <div className="reader-bar" role="toolbar" aria-label="Message actions">
        <IconButton icon={ArrowLeft} label="Back to list" className="back" onClick={box.close} />
        {m.folder === 'inbox' && <IconButton icon={Archive} label="Archive" shortcut="E" onClick={() => onMove('archive')} />}
        {m.folder === 'archive' && <IconButton icon={Inbox} label="Move to Inbox" onClick={() => onMove('inbox')} />}
        {m.folder === 'trash' && <IconButton icon={Undo2} label="Restore" onClick={() => onMove('restore')} />}
        {m.folder === 'spam' && <IconButton icon={ShieldCheck} label="Not junk" onClick={() => onMove('not_spam')} />}
        {m.folder !== 'outbox' && <IconButton icon={Trash2} label={['trash', 'spam'].includes(m.folder) ? 'Delete for good' : 'Move to Trash'} shortcut="#" onClick={() => onMove(['trash', 'spam'].includes(m.folder) ? 'delete' : 'trash')} />}
        <Menu trigger={(p) => <IconButton icon={Tag} label="Label" {...p} />}><LabelMenuItems current={(l) => m.labels.includes(l)} onToggle={(l, on) => act([m.id], on ? 'label' : 'unlabel', l)} /></Menu>
        <span className="grow" />
        <IconButton icon={Flag} label={m.isImportant ? 'Not important' : 'Mark as important'} aria-pressed={m.isImportant} onClick={() => act([m.id], m.isImportant ? 'unimportant' : 'important')} />
        <IconButton icon={Star} label={m.isStarred ? 'Remove star' : 'Add star'} shortcut="S" aria-pressed={m.isStarred} edge="right" onClick={() => act([m.id], m.isStarred ? 'unstar' : 'star')} />
        <Menu align="right" trigger={(p) => <IconButton icon={Ellipsis} label="More" edge="right" {...p} />}>
          <button type="button" onClick={() => { act([m.id], 'unread'); box.close(); }}><MailOpen size={17} />Mark as unread</button>
          {movable && !mine && <button type="button" onClick={() => onMove('spam')}><ShieldAlert size={17} />Move to Junk</button>}
          {movable && !mine && <button type="button" onClick={() => act([m.id], m.category === 'social' ? 'primary' : 'social')}>{m.category === 'social' ? <><UserRound size={17} />Move to Primary</> : <><UsersRound size={17} />Move to Social</>}</button>}
          {!mine && !system && <button type="button" onClick={() => setReporting(true)}><Flag size={17} />Report abuse</button>}
          <button type="button" onClick={() => setDetails(!details)}><MailOpen size={17} />{details ? 'Hide details' : 'Show details'}</button>
        </Menu>
      </div>
      <div className="reader-scroll">
        <div className="letter">
          {m.folder === 'outbox' && <Notice><div className="row wrap"><span className="grow">{m.sendAt && new Date(m.sendAt).getTime() - Date.now() > 60_000 ? `Scheduled for ${fullDate(m.sendAt)}.` : held ? 'Waiting for the virus check. It leaves as soon as its files pass.' : 'Sending in a few seconds.'}</span><button type="button" className="link-btn" onClick={unsend}>Return to drafts</button></div></Notice>}
          {infected && !mine && <Notice kind="bad">A file was removed from this message because it contained a virus. Don’t reply or open links in it unless you’re sure who sent it.</Notice>}
          {m.folder === 'spam' && !infected && <Notice kind="bad">This is in Junk because it looks suspicious or you moved this sender’s mail here. Don’t open links unless you’re sure.</Notice>}
          <h1>{m.subject || '(no subject)'}</h1>
          <header className="letter-head">
            <Avatar address={m.from.address} name={who(m.from)} size={48} photo={mine ? photoUrl(me) : null} />
            <div className="grow">
              <p className="row wrap" style={{ columnGap: 8, rowGap: 0 }}><b>{who(m.from)}</b>{m.from.name && <span className="muted small">{m.from.address}</span>}</p>
              <button type="button" className="to-line cut" aria-expanded={details} onClick={() => setDetails(!details)}>to {people(m.to, me.address) || 'nobody'}{m.cc.length > 0 && `, cc ${people(m.cc, me.address)}`}</button>
            </div>
            <time className="small muted nowrap" dateTime={m.date} title={fullDate(m.date)}>{fullDate(m.date)}</time>
          </header>
          {details && (
            <dl className="details small">
              {([['From', [m.from]], ['To', m.to], ['Cc', m.cc], ['Bcc', m.bcc]] as [string, Person[]][]).filter(([, l]) => l.length).map(([l, list]) => <div key={l}><dt>{l}</dt><dd>{list.map((p) => (p.name ? `${p.name} <${p.address}>` : p.address)).join(', ')}</dd></div>)}
              <div><dt>Size</dt><dd>{bytes(m.sizeBytes)}</dd></div>
              {m.auth && <div><dt>Checks</dt><dd>SPF {m.auth.spf}, DKIM {m.auth.dkim}, DMARC {m.auth.dmarc}</dd></div>}
            </dl>
          )}
          <AuthBadge m={m} />
          {m.hasRemoteImages && !showImages && <Notice><div className="row wrap"><span className="grow">Images are blocked so the sender can’t see that you opened this.</span><button type="button" className="link-btn" onClick={() => setImages(true)}>Load images</button></div></Notice>}
          <MessageBody html={m.html} images={showImages} title={`Message from ${who(m.from)}`} />
          {files.length > 0 && (
            <section className="files" aria-label="Attachments">
              <h2 className="row"><Paperclip size={17} aria-hidden />{files.length === 1 ? '1 file' : `${files.length} files`}</h2>
              <ul>{files.map((a) => <li key={a.id}><FileCard file={a} incoming={!mine} /></li>)}</ul>
            </section>
          )}
          <Deliveries m={m} />
          {earlier.length > 0 && (
            <section className="thread" aria-label="Rest of this conversation">
              <h2>In this conversation</h2>
              <ul>{earlier.map((t) => <li key={t.id}><button type="button" onClick={() => box.open(t.id)}><Avatar address={t.from.address} name={who(t.from)} size={34} /><span className="grow"><span className="row"><b className="grow cut">{t.from.address === me.address ? 'Me' : who(t.from)}</b><time className="small muted">{shortDate(t.date)}</time></span><span className="small muted cut" style={{ display: 'block' }}>{t.preview}</span></span></button></li>)}</ul>
            </section>
          )}
          {m.folder !== 'outbox' && !system && (
            <div className="reply-bar">
              <Button kind="primary" onClick={() => start('reply', m.id)}><Reply size={18} />Reply</Button>
              {several && <Button onClick={() => start('reply_all', m.id)}><ReplyAll size={18} />Reply all</Button>}
              <Button onClick={() => start('forward', m.id)}><Forward size={18} />Forward</Button>
            </div>
          )}
        </div>
      </div>
      {reporting && <Report m={m} onClose={() => setReporting(false)} />}
    </article>
  );
}
