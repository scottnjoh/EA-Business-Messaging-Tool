import { BrandMark } from '../screens/BrandMark';
import { useEffect, useState, type FormEvent } from 'react';
import { consoleApi, type ConsoleUser } from './api';
import { ConsolePage } from './Console';

/** The console website: its own sign-in page (owner only), then the console. */
export function ConsoleApp() {
  const [user, setUser] = useState<ConsoleUser | null | undefined>(undefined);
  useEffect(() => {
    void consoleApi.current().then(setUser);
  }, []);
  if (user === undefined) return <div className="boot" role="status">Loading…</div>;
  if (!user) return <ConsoleSignIn onIn={setUser} />;
  return <ConsolePage user={user} onSignOut={() => { void consoleApi.signOut().then(() => setUser(null)); }} />;
}

function ConsoleSignIn({ onIn }: { onIn(u: ConsoleUser): void }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!email.trim() || !password) {
      setErr('Enter your email and password.');
      return;
    }
    setBusy(true);
    setErr(null);
    try {
      onIn(await consoleApi.signIn(email, password));
    } catch (x) {
      setErr((x as Error).message);
      setBusy(false);
    }
  };
  return (
    <div className="con con-signin">
      <form className="con-card" onSubmit={(e) => void submit(e)} noValidate>
        <div className="con-brand"><BrandMark /><span>EA Meet Console</span></div>
        <h1>Sign in to the console</h1>
        <p className="con-muted">For the platform owner only. Use your EA Meet email and password.</p>
        <label className="con-label">Email
          <input className="con-input" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} />
        </label>
        <label className="con-label">Password
          <input className="con-input" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
        </label>
        {err ? <div className="con-note bad" role="alert">{err}</div> : null}
        <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
        {consoleApi.mode === 'demo' ? <p className="con-muted">Demo mode: scotty@acme.com, password eameet-demo1.</p> : null}
      </form>
    </div>
  );
}
