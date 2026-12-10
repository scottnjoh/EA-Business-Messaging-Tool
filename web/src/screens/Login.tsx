import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { backend } from '../lib/backend';
import { DEMO_PASSWORD } from '../lib/demoBackend';
import { WORKSPACE } from '../lib/config';
import { validateEmail } from '../lib/validation';
import { Icon } from '../ui/Icon';
import { AuthLayout, Field, SecureNote } from './AuthLayout';

/** Sign-in screen, matching the design's d-login. */
export function Login() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [show, setShow] = useState(false);
  const [remember, setRemember] = useState(true);
  const [busy, setBusy] = useState(false);
  const [emailErr, setEmailErr] = useState<string | null>(null);
  const [formErr, setFormErr] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const eErr = validateEmail(email);
    setEmailErr(eErr);
    setFormErr(null);
    if (eErr) return;
    if (!password) return setFormErr('Enter your password.');
    setBusy(true);
    try {
      await backend.signIn(email, password, remember);
    } catch (err) {
      setFormErr(err instanceof Error ? err.message : 'Could not sign in. Try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthLayout>
      <h2>Welcome back 👋</h2>
      <p>Sign in to your {WORKSPACE.split(' ')[0]} workspace</p>
      <form onSubmit={submit} noValidate>
        <Field id="email" label="Work email" icon="mail" type="email" autoComplete="username" value={email} onChange={setEmail} error={emailErr} autoFocus />
        <Field
          id="password"
          label="Password"
          icon="lock"
          type={show ? 'text' : 'password'}
          autoComplete="current-password"
          value={password}
          onChange={setPassword}
          trailing={
            <button type="button" className="eye" onClick={() => setShow((s) => !s)} aria-label={show ? 'Hide password' : 'Show password'} aria-pressed={show}>
              <Icon name="eye" size={17} />
            </button>
          }
        />
        <div className="login-row">
          <label className="remember">
            <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} className="sr-only" />
            <span className={`cbx ${remember ? 'on' : ''}`} style={{ margin: 0 }} aria-hidden="true">{remember ? <Icon name="check" /> : null}</span>
            Keep me signed in
          </label>
          <Link to="/forgot-password" className="link">Forgot password?</Link>
        </div>
        {formErr ? <p className="form-err" role="alert">{formErr}</p> : null}
        <button className="btn btn-primary btn-block" type="submit" disabled={busy}>
          {busy ? 'Signing in…' : 'Sign in'}
        </button>
      </form>
      <SecureNote />
      {backend.mode === 'demo' ? (
        <p className="demo-hint">
          <b>Preview mode.</b> Sign in as <code>scotty@acme.com</code> with password <code>{DEMO_PASSWORD}</code>. Try amara@, kofi@ or priya@acme.com in another tab to see live status.
        </p>
      ) : null}
    </AuthLayout>
  );
}
