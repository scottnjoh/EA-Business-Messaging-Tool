import { useEffect, type ReactNode } from 'react';
import { HashRouter, Navigate, Route, Routes, useNavigate } from 'react-router-dom';
import { AuthProvider, useAuth } from './lib/auth';
import { ChatProvider } from './lib/chat';
import { CallsProvider } from './lib/calls';
import { MeetingsProvider } from './lib/meetings';
import { takePendingRoute } from './lib/authRedirect';
import { AppShell } from './screens/AppShell';
import { Login } from './screens/Login';
import { ForgotPassword, SetPassword } from './screens/PasswordScreens';

/**
 * Routes. A hash router is used so the app works on any static host with no
 * rewrite rules, and so links stay valid in previews.
 */
export function App() {
  return (
    <AuthProvider>
      <HashRouter>
        <PendingRoute />
        <Routes>
          <Route path="/login" element={<SignedOut><Login /></SignedOut>} />
          <Route path="/forgot-password" element={<ForgotPassword />} />
          <Route path="/reset-password" element={<Ready><SetPassword mode="reset" /></Ready>} />
          <Route path="/accept-invite" element={<Ready><SetPassword mode="invite" /></Ready>} />
          <Route path="/" element={<SignedIn><ChatProvider><CallsProvider><MeetingsProvider><AppShell /></MeetingsProvider></CallsProvider></ChatProvider></SignedIn>} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </HashRouter>
    </AuthProvider>
  );
}

/** After an email link, jump to the screen it was for. */
function PendingRoute() {
  const nav = useNavigate();
  useEffect(() => {
    const r = takePendingRoute();
    if (r) nav(r, { replace: true });
  }, [nav]);
  return null;
}

function Loading() {
  return <div className="boot" role="status">Loading…</div>;
}

function Ready({ children }: { children: ReactNode }) {
  return useAuth().session === undefined ? <Loading /> : <>{children}</>;
}

function SignedIn({ children }: { children: ReactNode }) {
  const { session } = useAuth();
  if (session === undefined) return <Loading />;
  return session ? <>{children}</> : <Navigate to="/login" replace />;
}

function SignedOut({ children }: { children: ReactNode }) {
  const { session } = useAuth();
  if (session === undefined) return <Loading />;
  return session ? <Navigate to="/" replace /> : <>{children}</>;
}
