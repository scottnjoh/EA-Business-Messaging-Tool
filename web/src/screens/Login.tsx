import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { backend } from '../lib/backend';
import { inDesktopApp } from '../lib/desktop';
import { DEMO_PASSWORD, DEMO_SIGN_IN_CODE } from '../lib/demoBackend';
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
  const [linkSent, setLinkSent] = useState(false);

  /** "Email me a sign-in link": no password needed. */
  async function sendLink() {
    const eErr = validateEmail(email);
    setEmailErr(eErr);
    setFormErr(null);
    if (eErr) return;
    setBusy(true);
    try {
      await backend.sendSignInLink(email, remember);
      setLinkSent(true);
    } catch (err) {
      setFormErr(err instanceof Error ? err.message : 'Could not send the email. Try again.');
    } finally {
      setBusy(false);
    }
  }

  if (linkSent) return <CheckEmail email={email.trim()} remember={remember} onBack={() => setLinkSent(false)} />;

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
      <h2>Sign in</h2>
      <p>Use your password, or a link we email you.</p>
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
      <div className="or">or</div>
      <button type="button" className="btn btn-ghost btn-block" onClick={() => void sendLink()} disabled={busy}>
        <Icon name="mail" size={17} />Email me a sign-in link
      </button>
      <p className="hint" style={{ textAlign: 'center', margin: '14px 0 0' }}>Never chose a password? <Link className="link" to="/forgot-password?first">Set your password</Link></p>
      <p className="hint" style={{ textAlign: 'center', margin: '6px 0 0' }}>New to EA Meet? <Link className="link" to="/signup">Register your company</Link></p>
      <SecureNote />
      {backend.mode === 'demo' ? (
        <p className="demo-hint">
          <b>Preview mode.</b> Sign in as <code>scotty@acme.com</code> with password <code>{DEMO_PASSWORD}</code>. Try amara@, kofi@ or priya@acme.com in another tab to see live status.
        </p>
      ) : null}
    </AuthLayout>
  );
}

/** NEW SCREEN (not in the design): after "Email me a sign-in link". The code is for the desktop app. */
function CheckEmail({ email, remember, onBack }: { email: string; remember: boolean; onBack(): void }) {
  const [code, setCode] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [resent, setResent] = useState(false);

  async function verify(e: FormEvent) {
    e.preventDefault();
    if (!/^\d{6}$/.test(code.trim())) return setErr('Enter the 6-digit code from the email.');
    setBusy(true);
    setErr(null);
    try {
      await backend.verifySignInCode(email, code);
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : 'That code didn’t work.');
    } finally {
      setBusy(false);
    }
  }
  async function resend() {
    try {
      await backend.sendSignInLink(email, remember);
      setResent(true);
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : 'Could not send the email.');
    }
  }

  return (
    <AuthLayout>
      <h2>Check your email ✉️</h2>
      {inDesktopApp() ? (
        <p>If <b>{email}</b> has an EA Meet account, an email is on its way. Open the link in it on this computer, or type the 6-digit code from it below. It works once, for one hour.</p>
      ) : (
        <p>If <b>{email}</b> has an EA Meet account, a sign-in link is on its way. Open it on this device to sign in. It works once, for one hour.</p>
      )}
      <form onSubmit={verify} noValidate>
        <Field id="code" label="Or enter the 6-digit code from the email" icon="lock" type="text" autoComplete="one-time-code" value={code} onChange={(v) => setCode(v.replace(/\D/g, '').slice(0, 6))} error={err} inputMode="numeric" />
        <button className="btn btn-primary btn-block" type="submit" disabled={busy}>{busy ? 'Signing in…' : 'Sign in with code'}</button>
      </form>
      <div className="or">or</div>
      <button type="button" className="btn btn-ghost btn-block" onClick={onBack}><Icon name="left" size={17} />Use my password instead</button>
      <p className="hint" style={{ textAlign: 'center', marginTop: 12 }}>
        {resent ? 'Sent again. Check your spam folder too.' : <>No email? <button type="button" className="link" onClick={() => void resend()}>Send it again</button></>}
      </p>
      {backend.mode === 'demo' ? (
        <p className="demo-hint"><b>Preview mode.</b> No email is sent. Use the code <code>{DEMO_SIGN_IN_CODE}</code>.</p>
      ) : null}
      <SecureNote />
    </AuthLayout>
  );
}
