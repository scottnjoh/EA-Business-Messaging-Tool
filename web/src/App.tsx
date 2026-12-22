import { useEffect, type ReactNode } from 'react';
import { HashRouter, Navigate, Route, Routes, useNavigate } from 'react-router-dom';
import { AuthProvider, useAuth } from './lib/auth';
import { ChatProvider } from './lib/chat';
import { CallsProvider } from './lib/calls';
import { MeetingsProvider } from './lib/meetings';
import { takePendingRoute } from './lib/authRedirect';
import { DesktopSiteNotice } from './screens/DesktopSiteNotice';
import { AppShell } from './screens/AppShell';
import { Login } from './screens/Login';
import { ForgotPassword, SetPassword } from './screens/PasswordScreens';
import { NoWorkspace } from './screens/Workspaces';
import { ConsolePage } from './screens/Console';

/**
 * Routes. A hash router is used so the app works on any static host with no
 * rewrite rules, and so links stay valid in previews.
 */
export function App() {
  return (
    <AuthProvider>
      <HashRouter>
        <PendingRoute />
        <DesktopSiteNotice />
        <Routes>
          <Route path="/login" element={<SignedOut><Login /></SignedOut>} />
          <Route path="/forgot-password" element={<ForgotPassword />} />
          <Route path="/reset-password" element={<Ready><SetPassword mode="reset" /></Ready>} />
          <Route path="/accept-invite" element={<Ready><SetPassword mode="invite" /></Ready>} />
          <Route path="/console" element={<SignedIn><ConsolePage /></SignedIn>} />
          <Route path="/" element={<SignedIn><InWorkspace /></SignedIn>} />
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
  if (!session) return <Navigate to="/login" replace />;
  // Invited people choose their password (typed twice) before anything else opens.
  return session.needsPassword ? <Navigate to="/accept-invite" replace /> : <>{children}</>;
}

/** Everything inside a workspace starts afresh when you switch workspaces (the key). */
function InWorkspace() {
  const { workspaces, workspace } = useAuth();
  if (workspaces === undefined) return <Loading />;
  if (!workspace) return <NoWorkspace />;
  return (
    <ChatProvider key={workspace.id}>
      <CallsProvider>
        <MeetingsProvider>
          <AppShell />
        </MeetingsProvider>
      </CallsProvider>
    </ChatProvider>
  );
}

function SignedOut({ children }: { children: ReactNode }) {
  const { session } = useAuth();
  if (session === undefined) return <Loading />;
  return session ? <Navigate to="/" replace /> : <>{children}</>;
}
