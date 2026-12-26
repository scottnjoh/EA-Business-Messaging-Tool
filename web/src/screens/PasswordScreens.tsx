import { useState, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { backend } from '../lib/backend';
import { useAuth } from '../lib/auth';
import { appLinkFor, inDesktopApp } from '../lib/desktop';
import { detectPlatform } from '../lib/install';
import { validateEmail, validateName, validateNewPassword } from '../lib/validation';
import { Icon } from '../ui/Icon';
import { AuthLayout, Field, SecureNote } from './AuthLayout';
import { LegalLine } from './site/Legal';

/** NEW SCREEN (not in the design): ask for a reset link. Same card as sign-in. */
export function ForgotPassword() {
  const [email, setEmail] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const v = validateEmail(email);
    setErr(v);
    if (v) return;
    setBusy(true);
    await backend.requestPasswordReset(email);
    setBusy(false);
    setSent(true);
  }

  return (
    <AuthLayout>
      <h2>Reset your password</h2>
      {sent ? (
        <>
          <p>If <b>{email.trim()}</b> has an EA Meet account, a reset link is on its way. It works for one hour.</p>
          <Link to="/login" className="btn btn-ghost btn-block"><Icon name="left" size={17} />Back to sign in</Link>
        </>
      ) : (
        <>
          <p>Enter your work email and we’ll send you a link to choose a new password.</p>
          <form onSubmit={submit} noValidate>
            <Field id="email" label="Work email" icon="mail" type="email" autoComplete="username" value={email} onChange={setEmail} error={err} autoFocus />
            <button className="btn btn-primary btn-block" type="submit" disabled={busy}>{busy ? 'Sending…' : 'Send reset link'}</button>
          </form>
          <div className="or">or</div>
          <Link to="/login" className="btn btn-ghost btn-block"><Icon name="left" size={17} />Back to sign in</Link>
        </>
      )}
      <SecureNote />
    </AuthLayout>
  );
}

/**
 * NEW SCREEN (not in the design): choose a password. Used two ways:
 * - "reset": after clicking a reset email link
 * - "invite": after clicking an invite email link; also asks for your name
 */
export function SetPassword({ mode }: { mode: 'reset' | 'invite' }) {
  const { session, me, updateProfile } = useAuth();
  const nav = useNavigate();
  const [name, setName] = useState('');
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [errs, setErrs] = useState<{ name?: string | null; pw?: string | null; pw2?: string | null; form?: string | null }>({});
  const [busy, setBusy] = useState(false);
  const [params] = useSearchParams();
  const tokenHash = params.get('token_hash');
  const [linkErr, setLinkErr] = useState<string | null>(null);

  // A link with a token_hash is only used when you press the button: email scanners
  // (Outlook, Gmail) open links before you do, which used to make them "expired".
  if (session === null && tokenHash && !linkErr) {
    const open = async () => {
      setBusy(true);
      try {
        await backend.openEmailLink(tokenHash, mode === 'invite' ? 'invite' : 'recovery');
      } catch {
        setLinkErr('expired');
      } finally {
        setBusy(false);
      }
    };
    return (
      <AuthLayout>
        <h2>{mode === 'invite' ? 'You’re invited 👋' : 'Reset your password'}</h2>
        <p>{mode === 'invite' ? 'Press the button to set up your account. You’ll choose your password next.' : 'Press the button to choose a new password.'}</p>
        <button type="button" className="btn btn-primary btn-block" onClick={() => void open()} disabled={busy}>
          {busy ? 'Opening…' : mode === 'invite' ? 'Set up my account' : 'Choose a new password'}
        </button>
        {/* On a Windows computer the same link can be finished in the desktop app instead. */}
        {!inDesktopApp() && detectPlatform() === 'windows' ? (
          <p className="hint" style={{ textAlign: 'center', marginTop: 12 }}>
            Have EA Meet for Windows? <a className="link" href={appLinkFor(mode === 'invite' ? '/accept-invite' : '/reset-password', tokenHash)}>Open this in the app</a>
          </p>
        ) : null}
        <SecureNote />
      </AuthLayout>
    );
  }

  if (session === null) {
    return (
      <AuthLayout>
        <h2>This link has expired</h2>
        <p>Links work once and only for a limited time. {mode === 'invite' ? 'Ask your admin to send a new invite.' : 'Request a new reset link.'}</p>
        <Link to={mode === 'invite' ? '/login' : '/forgot-password'} className="btn btn-primary btn-block">
          {mode === 'invite' ? 'Go to sign in' : 'Request a new link'}
        </Link>
      </AuthLayout>
    );
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    const next = {
      name: mode === 'invite' ? validateName(name || me?.fullName || '') : null,
      pw: validateNewPassword(pw),
      pw2: pw === pw2 ? null : 'Passwords don’t match.',
    };
    setErrs(next);
    if (next.name || next.pw || next.pw2) return;
    setBusy(true);
    try {
      await backend.setPassword(pw);
      if (mode === 'invite' && name.trim()) await updateProfile({ fullName: name.trim() });
      nav('/app', { replace: true });
    } catch (err) {
      setErrs({ form: err instanceof Error ? err.message : 'Could not save. Try again.' });
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthLayout>
      <h2>{mode === 'invite' ? 'Join your team 👋' : 'Choose a new password'}</h2>
      <p>{mode === 'invite' ? 'Set your name and a password to finish setting up your account.' : 'Pick something you don’t use anywhere else.'}</p>
      <form onSubmit={submit} noValidate>
        {mode === 'invite' ? (
          <Field id="name" label="Full name" icon="user" autoComplete="name" value={name || me?.fullName || ''} onChange={setName} error={errs.name} autoFocus />
        ) : null}
        <Field id="pw" label="New password" icon="lock" type="password" autoComplete="new-password" value={pw} onChange={setPw} error={errs.pw} autoFocus={mode === 'reset'} />
        <Field id="pw2" label="Confirm password" icon="lock" type="password" autoComplete="new-password" value={pw2} onChange={setPw2} error={errs.pw2} />
        <p className="hint">At least 6 characters, with a capital letter, a small letter and a number.</p>
        {errs.form ? <p className="form-err" role="alert">{errs.form}</p> : null}
        <button className="btn btn-primary btn-block" type="submit" disabled={busy}>{busy ? 'Saving…' : mode === 'invite' ? 'Finish and sign in' : 'Save password'}</button>
      </form>
      {mode === 'invite' ? <LegalLine /> : null}
      <SecureNote />
    </AuthLayout>
  );
}
