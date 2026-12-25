import { AlertCircle, Check, Copy, Eye, EyeOff, Info, X, type LucideIcon } from 'lucide-react';
import { createContext, useCallback, useContext, useEffect, useId, useRef, useState, type ButtonHTMLAttributes, type CSSProperties, type InputHTMLAttributes, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useLocation, useNavigate } from 'react-router';
import { ApiError } from './api.ts';

export function Button({ busy, kind = '', className = '', ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { busy?: boolean; kind?: string }) {
  return <button type="button" {...rest} className={`btn ${kind} ${className}`} aria-busy={busy || undefined} onClick={busy ? (e) => e.preventDefault() : rest.onClick} />;
}
export function IconButton({ icon: Icon, label, shortcut, size = 19, edge, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { icon: LucideIcon; label: string; shortcut?: string; size?: number; edge?: 'right' }) {
  return <button type="button" {...rest} className={`icon-btn ${rest.className ?? ''}`} aria-label={label} data-tip={shortcut ? `${label} (${shortcut})` : label} data-edge={edge}><Icon size={size} strokeWidth={1.9} aria-hidden /></button>;
}

type FieldProps = InputHTMLAttributes<HTMLInputElement> & { label: string; hint?: ReactNode; error?: string | null; good?: string | null; suffix?: string };
export function Field({ label, hint, error, good, suffix, ...input }: FieldProps) {
  const id = useId();
  const [shown, setShown] = useState(false);
  const isPassword = input.type === 'password';
  const props = { ...input, id, type: isPassword && shown ? 'text' : input.type, 'aria-invalid': Boolean(error), 'aria-describedby': `${id}-note` };
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {suffix || isPassword ? (
        <div className="input affix" aria-invalid={Boolean(error)}>
          <input {...props} />
          {suffix && <span>{suffix}</span>}
          {isPassword && <IconButton icon={shown ? EyeOff : Eye} label={shown ? 'Hide password' : 'Show password'} edge="right" onClick={() => setShown(!shown)} />}
        </div>
      ) : <input className="input" {...props} />}
      <div id={`${id}-note`} aria-live="polite">
        {error ? <p className="error"><AlertCircle size={16} style={{ marginTop: 2 }} aria-hidden />{error}</p> : good ? <p className="good"><Check size={16} style={{ marginTop: 2 }} aria-hidden />{good}</p> : hint ? <div className="hint">{hint}</div> : null}
      </div>
    </div>
  );
}

export function Notice({ kind = '', children }: { kind?: '' | 'bad' | 'good'; children: ReactNode }) {
  const Icon = kind === 'bad' ? AlertCircle : kind === 'good' ? Check : Info;
  return <div className={`notice ${kind}`} role={kind === 'bad' ? 'alert' : undefined}><Icon size={18} aria-hidden /><div className="grow">{children}</div></div>;
}

/** Native dialog: the browser traps focus, handles Escape and restores focus on close. */
export function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => { const d = ref.current!; if (!d.open) d.showModal(); return () => d.close(); }, []);
  return (
    <dialog ref={ref} aria-labelledby={id} onCancel={(e) => { e.preventDefault(); onClose(); }} onMouseDown={(e) => { if (e.target === ref.current) onClose(); }}>
      <div className="stack" onMouseDown={(e) => e.stopPropagation()}>
        <div className="row"><h2 id={id} className="grow" style={{ margin: 0 }}>{title}</h2><IconButton icon={X} label="Close" edge="right" onClick={onClose} /></div>
        {children}
      </div>
    </dialog>
  );
}

/** A trigger plus a list of actions. Arrow keys move, Escape closes and returns focus. */
/** `float` puts the menu above the page, for buttons inside something that scrolls or clips. It closes when the page scrolls. */
export function Menu({ trigger, children, align = 'left', up, wide, float }: { trigger: (props: { onClick: () => void; 'aria-expanded': boolean; 'aria-haspopup': 'menu' }) => ReactNode; children: ReactNode; align?: 'left' | 'right'; up?: boolean; wide?: boolean; float?: boolean }) {
  const [open, setOpen] = useState(false);
  const [spot, setSpot] = useState<CSSProperties>({});
  const box = useRef<HTMLDivElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const close = useCallback((refocus = false) => { setOpen(false); if (refocus) box.current?.querySelector<HTMLElement>('button')?.focus({ preventScroll: true }); }, []);
  const toggle = () => {
    if (float && !open) {
      const b = box.current!.getBoundingClientRect(), below = innerHeight - b.bottom;
      setSpot({ position: 'fixed', right: Math.max(8, innerWidth - b.right), ...(below < 320 && b.top > below ? { bottom: innerHeight - b.top + 4 } : { top: b.bottom + 4 }) });
    }
    setOpen(!open);
  };
  useEffect(() => {
    if (!open) return;
    const items = () => [...(menu.current?.querySelectorAll<HTMLElement>('button, a') ?? [])];
    items()[0]?.focus({ preventScroll: true });
    const outside = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node) && !menu.current?.contains(e.target as Node)) close(); };
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.stopPropagation(); close(true); }
      if (e.key === 'Tab' && float) close(true);
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        const list = items(), i = list.indexOf(document.activeElement as HTMLElement);
        list[(i + (e.key === 'ArrowDown' ? 1 : -1) + list.length) % list.length]?.focus();
      }
    };
    const moved = (e: Event) => { if (float && !menu.current?.contains(e.target as Node)) close(); };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', key, true);
    addEventListener('scroll', moved, true); addEventListener('resize', moved);
    return () => { document.removeEventListener('pointerdown', outside); document.removeEventListener('keydown', key, true); removeEventListener('scroll', moved, true); removeEventListener('resize', moved); };
  }, [open, close, float]);
  const body = open && <div ref={menu} className={`menu ${wide ? 'wide' : ''}`} style={float ? spot : { [align]: 0, [up ? 'bottom' : 'top']: 'calc(100% + 6px)' }} onClick={() => close(true)}>{children}</div>;
  return (
    <div ref={box} style={{ position: 'relative' }}>
      {trigger({ onClick: toggle, 'aria-expanded': open, 'aria-haspopup': 'menu' })}
      {float ? body && createPortal(body, document.body) : body}
    </div>
  );
}

interface Toast { id: number; text: string; action?: { label: string; run: () => void } }
const ToastContext = createContext<(text: string, action?: Toast['action'], ms?: number) => void>(() => {});
export const useToast = () => useContext(ToastContext);
export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const next = useRef(0);
  const show = useCallback((text: string, action?: Toast['action'], ms = 6000) => {
    const id = next.current++;
    setToasts((t) => [...t.slice(-1), { id, text, action }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), ms);
  }, []);
  return (
    <ToastContext value={show}>
      {children}
      <div className="toasts" role="status">
        {toasts.map((t) => (
          <div className="toast" key={t.id} style={t.action ? undefined : { paddingRight: 18 }}>
            <span>{t.text}</span>
            {t.action && <button type="button" onClick={() => { t.action!.run(); setToasts((all) => all.filter((x) => x.id !== t.id)); }}>{t.action.label}</button>}
          </div>
        ))}
      </div>
    </ToastContext>
  );
}

export function Empty({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return <div className="empty"><h2>{title}</h2>{children && <p>{children}</p>}{action}</div>;
}
export function LoadError({ error, retry }: { error: unknown; retry: () => void }) {
  return <Empty title="This didn't load" action={<Button onClick={retry}>Try again</Button>}>{(error as Error).message}</Empty>;
}
export const Skeletons = ({ rows = 5, height = 44 }: { rows?: number; height?: number }) => (
  <div className="stack" role="status" aria-label="Loading">{Array.from({ length: rows }, (_, i) => <div key={i} className="skeleton" style={{ height }} />)}</div>
);
export function Meter({ value, max, label }: { value: number; max: number; label: string }) {
  const share = Math.min(1, max ? value / max : 0);
  return <div className={`meter ${share > 0.9 ? 'high' : ''}`} role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={max} aria-valuenow={value}><i style={{ width: `${share * 100}%` }} /></div>;
}
export function SecretKey({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="stack tight">
      <div className="key" aria-label={label}>{value.split(/(?<=-)/).map((part, i) => <span key={i}>{part}</span>)}</div>
      <Button kind="small" style={{ justifySelf: 'start' }} onClick={() => navigator.clipboard.writeText(value).then(() => setCopied(true), () => {})}>{copied ? <Check size={16} /> : <Copy size={16} />}{copied ? 'Copied' : 'Copy'}</Button>
    </div>
  );
}

/** Runs an action with busy and error state, routing server field errors back to their fields. */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ message: string; field?: string } | null>(null);
  const run = async (work: () => Promise<unknown>) => {
    setBusy(true); setError(null);
    try { await work(); return true; } catch (e) {
      setError({ message: (e as Error).message, field: e instanceof ApiError ? e.field : undefined });
      return false;
    } finally { setBusy(false); }
  };
  return { busy, error, run, clear: () => setError(null), on: (field: string) => (error?.field === field ? error.message : null), general: (...fields: string[]) => (error && !(error.field && fields.includes(error.field)) ? error.message : null) };
}

/** The secret from an emailed link. It sits after "#", so it was never sent to a server, and it leaves the address bar and history at once. */
export function useLinkToken(name = 'token'): string {
  const { hash, pathname } = useLocation();
  const navigate = useNavigate();
  const read = (h: string) => new URLSearchParams(h.slice(1)).get(name) ?? '';
  const [token, setToken] = useState(() => read(hash));
  useEffect(() => { const t = read(hash); if (t) { setToken(t); navigate(pathname, { replace: true }); } }, [hash]);
  return token;
}

export function useTitle(title: string) { useEffect(() => { document.title = `${title} | Tomex Mail`; }, [title]); }

/** For things shown only once, so going on takes a deliberate tick. */
export function Saved({ what, next, verb }: { what: string; next: () => void; verb: string }) {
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
