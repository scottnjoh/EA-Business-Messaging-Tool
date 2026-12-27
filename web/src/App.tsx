import { lazy, Suspense, useEffect, type ComponentType, type ReactNode } from 'react';
import { HashRouter, Navigate, Route, Routes, useNavigate } from 'react-router-dom';
import { AuthProvider, useAuth } from './lib/auth';
import { takePendingRoute } from './lib/authRedirect';
import { runningAsApp } from './lib/install';
import { DesktopSiteNotice } from './screens/DesktopSiteNotice';
import { Login } from './screens/Login';
import { ForgotPassword, SetPassword } from './screens/PasswordScreens';
import { SecondStep, useSecondStep } from './screens/TwoStep';
import { Join, pendingInvite } from './screens/Join';
import { Home } from './screens/site/Home';
import { Download } from './screens/site/Download';
import { Pricing } from './screens/site/Pricing';
import { SignUp } from './screens/site/SignUp';

/**
 * Downloaded only when it is opened, so that the website doesn't wait for the whole app. After
 * an update, an open page can ask for a file that is gone: starting the page again gets the new one.
 */
function later<P extends object>(load: () => Promise<ComponentType<P>>) {
  return lazy(() => load().then((c) => {
    sessionStorage.removeItem('eameet.reloaded');
    return { default: c };
  }, () => {
    if (sessionStorage.getItem('eameet.reloaded') || !navigator.onLine) {
      sessionStorage.removeItem('eameet.reloaded');
      return { default: NotLoaded as ComponentType<P> };
    }
    sessionStorage.setItem('eameet.reloaded', '1');
    window.location.reload();
    return new Promise<never>(() => {});
  }));
}
function NotLoaded() {
  return (
    <div className="boot" role="alert">
      <p>This page didn’t load. Check your internet connection and try again.</p>
      <button type="button" className="btn btn-primary" onClick={() => window.location.reload()}>Try again</button>
    </div>
  );
}
const loadWorkspace = () => import('./screens/InWorkspace').then((m) => m.InWorkspace);
const InWorkspace = later(loadWorkspace);
const CompanyPage = later(() => import('./screens/Company').then((m) => m.CompanyPage));
const InvoicePage = later(() => import('./screens/Invoice').then((m) => m.InvoicePage));
const PlatformPage = later(() => import('./screens/Platform').then((m) => m.PlatformPage));
const GuestPage = later(() => import('./screens/calls/GuestPage').then((m) => m.GuestPage));
const LegalPage = later(() => import('./screens/site/Legal').then((m) => m.LegalPage));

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
        {secondStep ? <SecondStep /> : <Suspense fallback={<Loading />}><Routes>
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
          <Route path="/security" element={<LegalPage which="security" />} />
          <Route path="/join" element={<Ready><Join /></Ready>} />
          <Route path="/call/:token" element={<GuestPage />} />
          <Route path="/company" element={<SignedIn><CompanyPage /></SignedIn>} />
          <Route path="/invoice/:id" element={<SignedIn><InvoicePage /></SignedIn>} />
          <Route path="/platform" element={<SignedIn><PlatformPage /></SignedIn>} />
          <Route path="/app" element={<SignedIn><InWorkspace /></SignedIn>} />
          <Route path="/" element={<Front />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes></Suspense>}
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
 * The address on its own is always the public website, also when you're signed in: its
 * "Open EA Meet" button leads to the app at /app. The desktop and phone apps skip the website.
 */
function Front() {
  return runningAsApp() ? <Navigate to="/app" replace /> : <Home />;
}

function SignedIn({ children }: { children: ReactNode }) {
  const { session } = useAuth();
  if (session === undefined) return <Loading />;
  if (!session) return <Navigate to="/login" replace />;
  // Invited people choose their password (typed twice) before anything else opens.
  return session.needsPassword ? <Navigate to="/accept-invite" replace /> : <>{children}</>;
}

function SignedOut({ children }: { children: ReactNode }) {
  const { session } = useAuth();
  // Someone is about to sign in: fetch the app meanwhile.
  useEffect(() => { loadWorkspace().catch(() => {}); }, []);
  if (session === undefined) return <Loading />;
  if (!session) return <>{children}</>;
  // Signed in to answer an invitation? Back to it.
  const invite = pendingInvite();
  return <Navigate to={invite ? `/join?token=${encodeURIComponent(invite)}` : '/app'} replace />;
}
