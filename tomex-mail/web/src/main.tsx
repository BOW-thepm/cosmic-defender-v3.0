import '@fontsource-variable/schibsted-grotesk';
import './styles/base.css';
import './styles/pages.css';
import './styles/mail.css';
import './theme.ts';
import { QueryClientProvider, useQuery } from '@tanstack/react-query';
import { lazy, StrictMode, Suspense, useEffect, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Link, Navigate, Route, Routes, useLocation } from 'react-router';
import { configQuery, meQuery, queryClient } from './api.ts';
import { Landing } from './pages/landing.tsx';
import { Login, Recover, Register, Verify } from './pages/auth.tsx';
import { Privacy, Terms } from './pages/legal.tsx';
import { Setup, TwoStepSetup } from './pages/setup.tsx';
import { applyLook } from './theme.ts';
import { Empty, LoadError, ToastProvider } from './ui.tsx';

// Visitors to the public pages don't download the mail app, and members never download the control panel.
const MailApp = lazy(() => import('./mail/app.tsx').then((m) => ({ default: m.MailApp })));
const Account = lazy(() => import('./account/account.tsx').then((m) => ({ default: m.Account })));
const Admin = lazy(() => import('./admin/admin.tsx'));

function Private({ children }: { children: ReactNode }) {
  const { data: me, isPending, error, refetch } = useQuery(meQuery);
  const location = useLocation();
  useEffect(() => { if (me) applyLook({ theme: me.prefs.theme ?? 'system', accent: me.plan.customAccent ? me.prefs.accent ?? 'tomex' : 'tomex' }); }, [me]);
  if (isPending) return null;
  if (error) return <div className="center"><LoadError error={error} retry={() => refetch()} /></div>;
  if (!me) return <Navigate to={`/login?next=${encodeURIComponent(location.pathname + location.search)}`} replace />;
  if (me.twoStepNeeded) return <Navigate to="/two-step" replace />;
  return <Suspense>{children}</Suspense>;
}
/** Pages that exist only when Tomex runs as a public service. A company installation goes to sign-in instead. */
function PublicOnly({ children }: { children: ReactNode }) {
  const { data, isPending, error, refetch } = useQuery(configQuery);
  if (isPending) return null;
  if (!data) return <div className="center"><LoadError error={error} retry={() => refetch()} /></div>;
  return data.publicService ? children : <Navigate to="/login" replace />;
}
/** Signed-in people who open a public entry page go straight to their mail. */
function Entry({ children }: { children: ReactNode }) {
  const { data: me, isPending } = useQuery(meQuery);
  if (isPending) return null;
  return me ? <Navigate to="/mail/inbox" replace /> : children;
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <BrowserRouter>
          <Routes>
            <Route path="/" element={<Entry><PublicOnly><Landing /></PublicOnly></Entry>} />
            <Route path="/register" element={<PublicOnly><Register /></PublicOnly>} />
            <Route path="/login" element={<Login />} />
            <Route path="/setup" element={<Setup />} />
            <Route path="/two-step" element={<TwoStepSetup />} />
            <Route path="/recover" element={<Recover />} />
            <Route path="/verify" element={<Verify />} />
            <Route path="/terms" element={<PublicOnly><Terms /></PublicOnly>} />
            <Route path="/privacy" element={<PublicOnly><Privacy /></PublicOnly>} />
            <Route path="/mail" element={<Navigate to="/mail/inbox" replace />} />
            <Route path="/mail/:box/:id?" element={<Private><MailApp /></Private>} />
            <Route path="/account/:section?" element={<Private><Account /></Private>} />
            <Route path="/admin/:section?/:id?" element={<Private><Admin /></Private>} />
            <Route path="*" element={<div className="center"><Empty title="This page doesn’t exist" action={<Link className="btn" to="/">Go to Tomex</Link>}>The address may have been mistyped, or the page has moved.</Empty></div>} />
          </Routes>
        </BrowserRouter>
      </ToastProvider>
    </QueryClientProvider>
  </StrictMode>,
);
