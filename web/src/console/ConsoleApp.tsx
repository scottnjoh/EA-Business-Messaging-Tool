import { Logo } from '../screens/Logo';
import { useEffect, useState, type FormEvent } from 'react';
import { consoleApi, type ConsoleUser } from './api';
import { ConsolePage } from './Console';
import { Loading } from '../ui/Loading';
import { Setup, setupFromAddress, type SetupStart } from './Setup';

/** The console website: its own sign-in page (administrators only), the guided setup, then the console. */
export function ConsoleApp() {
  const [user, setUser] = useState<ConsoleUser | null | undefined>(undefined);
  const [setup, setSetup] = useState<SetupStart | null>(setupFromAddress);
  useEffect(() => {
    if (setup) return; // the setup signs in by itself
    void consoleApi.current().then(async (u) => {
      // Signed in from before, without two-step sign-in: the console would refuse every page.
      if (u && !(await consoleApi.twoStep().catch(() => true))) setSetup({ at: 'protect', user: u });
      setUser(u);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const leaveSetup = (u: ConsoleUser | null) => {
    if (window.location.hash.startsWith('#/setup')) window.history.replaceState(null, '', window.location.pathname);
    setSetup(null);
    setUser(u);
  };
  if (setup) return <Setup start={setup} onDone={leaveSetup} onSignIn={() => { void consoleApi.signOut().then(() => leaveSetup(null)); }} />;
  if (user === undefined) return <Loading />;
  if (!user) return <ConsoleSignIn onIn={setUser} onSetup={setSetup} />;
  return <ConsolePage user={user} onSignOut={() => { void consoleApi.signOut().then(() => setUser(null)); }} />;
}

function ConsoleSignIn({ onIn, onSetup }: { onIn(u: ConsoleUser): void; onSetup(s: SetupStart): void }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  /** null until the password was right for an account with two-step sign-in. */
  const [code, setCode] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (code === '') {
      setErr('Enter the code from your authenticator app.');
      return;
    }
    if (!email.trim() || !password) {
      setErr('Enter your email and password.');
      return;
    }
    setBusy(true);
    setErr(null);
    try {
      const user = code === null ? await consoleApi.signIn(email, password) : await consoleApi.secondStep(code);
      // The password was right, but the account has no two-step sign-in yet: the setup turns it on.
      if (user && code === null && !(await consoleApi.twoStep())) return onSetup({ at: 'protect', user, password });
      if (user) return onIn(user);
      setCode('');
      setBusy(false);
    } catch (x) {
      setErr((x as Error).message);
      setBusy(false);
    }
  };
  return (
    <div className="con con-signin">
      <form className="con-card" onSubmit={(e) => void submit(e)} noValidate>
        <div className="con-brand"><Logo /><span>Console</span></div>
        <h1>Sign in to the console</h1>
        {code !== null ? (
          <>
            <p className="con-muted">Open your authenticator app and type the 6-digit code for EA Meet. A recovery code works too.</p>
            <label className="con-label" htmlFor="con-code">Code</label>
            <input id="con-code" className="con-input" autoComplete="one-time-code" autoFocus value={code} onChange={(e) => setCode(e.target.value)} />
          </>
        ) : <>
        <p className="con-muted">For administrators of EA Meet only. Use your EA Meet email and password.</p>
        <label className="con-label">Email
          <input className="con-input" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} />
        </label>
        <label className="con-label">Password
          <input className="con-input" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
        </label>
        </>}
        {err ? <div className="con-note bad" role="alert">{err}</div> : null}
        <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
        {code !== null ? <button type="button" className="btn btn-ghost" onClick={() => { setCode(null); setPassword(''); setErr(null); }}>Cancel</button> : (
          <p className="con-muted con-links">
            <button type="button" className="link" onClick={() => onSetup({ at: 'email' })}>Forgot your password?</button>
            <button type="button" className="link" onClick={() => onSetup({ at: 'welcome' })}>New administrator? Set up your access</button>
          </p>
        )}
        {consoleApi.mode === 'demo' ? <p className="con-muted">Demo mode: scotty@acme.com, password eameet-demo1.</p> : null}
      </form>
    </div>
  );
}
