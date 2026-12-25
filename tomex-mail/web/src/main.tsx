import '@fontsource-variable/inter';
import './styles/base.css';
import './styles/pages.css';
import './styles/mail.css';
import './theme.ts';
import { QueryClientProvider, useQuery } from '@tanstack/react-query';
import { lazy, StrictMode, Suspense, useEffect, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router';
import { accountsQuery, ApiError, configQuery, meQuery, queryClient } from './api.ts';
import { Login, Recover, Register, TwoStepKeep, TwoStepOff, Verify } from './pages/auth.tsx';
import { accountBase, accountKey, inAccount } from './session.ts';
import { applyLook } from './theme.ts';
import { Empty, LoadError, ToastProvider } from './ui.tsx';

// Someone signing in doesn't wait for the mail app to download.
const MailApp = lazy(() => import('./mail/app.tsx').then((m) => ({ default: m.MailApp })));
const Account = lazy(() => import('./account/account.tsx').then((m) => ({ default: m.Account })));

/** Leaves this page for good, so nothing loaded here is still in memory there. */
function Leave({ to }: { to: string }) { useEffect(() => location.replace(to), [to]); return null; }

function Private({ children }: { children: ReactNode }) {
  const { data: me, isPending, error, refetch } = useQuery(meQuery);
  const at = useLocation();
  useEffect(() => { if (me) applyLook({ theme: me.prefs.theme ?? 'system', accent: me.prefs.accent ?? 'tomex' }); }, [me]);
  if (isPending) return null;
  // Removed in another tab, perhaps: carry on with one that is still connected.
  if (error instanceof ApiError && error.code === 'no_such_mailbox') return <Leave to="/" />;
  if (error) return <div className="center"><LoadError error={error} retry={() => refetch()} /></div>;
  if (!me) return <Leave to={`/login?next=${encodeURIComponent(inAccount(accountKey, at.pathname + at.search))}`} />;
  return <Suspense>{children}</Suspense>;
}
/** An address that doesn't say which account: the one used last on this browser, or sign-in. */
function LastUsed({ children }: { children?: ReactNode }) {
  const { data, isPending } = useQuery(accountsQuery);
  const at = useLocation();
  if (isPending) return null;
  if (data?.[0]) return <Leave to={inAccount(data[0].key, ['/', '/login', '/register'].includes(at.pathname) ? undefined : at.pathname + at.search)} />;
  return children ?? <Navigate to="/login" replace />;
}
const Lost = () => <div className="center"><Empty title="This page doesn’t exist" action={<a className="btn" href="/">Go to Tomex</a>}>The address may have been mistyped, or the page has moved.</Empty></div>;

/** Where one sign-in opens every mailbox, someone who is signed in goes to their mail. Elsewhere these pages also add another account. */
function Door({ children }: { children: ReactNode }) {
  const { data, isPending } = useQuery(configQuery);
  if (isPending) return null;
  return data?.personal ? <LastUsed>{children}</LastUsed> : children;
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <BrowserRouter basename={accountBase}>
          <Routes>
            {accountKey ? <>
              <Route path="/" element={<Navigate to="/mail/inbox" replace />} />
              <Route path="/mail" element={<Navigate to="/mail/inbox" replace />} />
              <Route path="/mail/:box/:id?" element={<Private><MailApp /></Private>} />
              <Route path="/account/:section?" element={<Private><Account /></Private>} />
            </> : <>
              <Route path="/" element={<LastUsed><Login /></LastUsed>} />
              <Route path="/register" element={<Door><Register /></Door>} />
              <Route path="/login" element={<Door><Login /></Door>} />
              <Route path="/recover" element={<Recover />} />
              <Route path="/verify" element={<Verify />} />
              <Route path="/two-step-off" element={<TwoStepOff />} />
              <Route path="/two-step-keep" element={<TwoStepKeep />} />
              <Route path="/mail/*" element={<LastUsed />} />
              <Route path="/account/*" element={<LastUsed />} />
            </>}
            <Route path="*" element={<Lost />} />
          </Routes>
        </BrowserRouter>
      </ToastProvider>
    </QueryClientProvider>
  </StrictMode>,
);
