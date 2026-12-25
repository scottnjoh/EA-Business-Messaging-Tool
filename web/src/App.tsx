import { useEffect, useState, type ReactNode } from 'react';
import { HashRouter, Navigate, Route, Routes, useNavigate } from 'react-router-dom';
import { AuthProvider, useAuth } from './lib/auth';
import { ChatProvider } from './lib/chat';
import { CallsProvider } from './lib/calls';
import { MeetingsProvider } from './lib/meetings';
import { LaterProvider } from './lib/later';
import { takePendingRoute } from './lib/authRedirect';
import { runningAsApp } from './lib/install';
import { DesktopSiteNotice } from './screens/DesktopSiteNotice';
import { AppShell } from './screens/AppShell';
import { Login } from './screens/Login';
import { ForgotPassword, SetPassword } from './screens/PasswordScreens';
import { SecondStep, useSecondStep } from './screens/TwoStep';
import { NoWorkspace } from './screens/Workspaces';
import { CompanyPage } from './screens/Company';
import { Join, pendingInvite } from './screens/Join';
import { GuestPage } from './screens/calls/GuestPage';
import { PlatformPage } from './screens/Platform';
import { Home } from './screens/site/Home';
import { Download } from './screens/site/Download';
import { Pricing } from './screens/site/Pricing';
import { SignUp } from './screens/site/SignUp';
import { LegalPage } from './screens/site/Legal';

/**
 * Routes. A hash router is used so the app works on any static host with no
 * rewrite rules, and so links stay valid in previews.
 */
export function App() {
  const secondStep = useSecondStep();
  return (
    <AuthProvider>
      <HashRouter>
        <PendingRoute />
        <DesktopSiteNotice />
        {secondStep ? <SecondStep /> : <Routes>
          <Route path="/login" element={<SignedOut><Login /></SignedOut>} />
          <Route path="/forgot-password" element={<ForgotPassword />} />
          <Route path="/reset-password" element={<Ready><SetPassword mode="reset" /></Ready>} />
          <Route path="/accept-invite" element={<Ready><SetPassword mode="invite" /></Ready>} />
          <Route path="/home" element={<Home />} />
          <Route path="/pricing" element={<Pricing />} />
          <Route path="/download" element={<Download />} />
          <Route path="/signup" element={<SignUp />} />
          <Route path="/terms" element={<LegalPage which="terms" />} />
          <Route path="/privacy" element={<LegalPage which="privacy" />} />
          <Route path="/join" element={<Ready><Join /></Ready>} />
          <Route path="/call/:token" element={<GuestPage />} />
          <Route path="/company" element={<SignedIn><CompanyPage /></SignedIn>} />
          <Route path="/platform" element={<SignedIn><PlatformPage /></SignedIn>} />
          <Route path="/" element={<Front />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>}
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

/**
 * The address on its own: the app when you're signed in, the public home page when you're
 * not. The desktop and phone apps skip the website, and signing out goes to the sign-in screen.
 */
function Front() {
  const { session } = useAuth();
  const [wasIn, setWasIn] = useState(false);
  useEffect(() => { if (session) setWasIn(true); }, [session]);
  if (session === null && !wasIn && !runningAsApp()) return <Home />;
  return <SignedIn><InWorkspace /></SignedIn>;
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
          <LaterProvider>
            <AppShell />
          </LaterProvider>
        </MeetingsProvider>
      </CallsProvider>
    </ChatProvider>
  );
}

function SignedOut({ children }: { children: ReactNode }) {
  const { session } = useAuth();
  if (session === undefined) return <Loading />;
  if (!session) return <>{children}</>;
  // Signed in to answer an invitation? Back to it.
  const invite = pendingInvite();
  return <Navigate to={invite ? `/join?token=${encodeURIComponent(invite)}` : '/'} replace />;
}
