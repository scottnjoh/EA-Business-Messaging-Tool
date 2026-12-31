import { useState, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { backend } from '../lib/backend';
import { useAuth } from '../lib/auth';
import { appLinkFor, inDesktopApp } from '../lib/desktop';
import { detectPlatform } from '../lib/install';
import { validateEmail, validateName, validateNewPassword } from '../lib/validation';
import { Icon } from '../ui/Icon';
import { AuthLayout, Field, SecureNote } from './AuthLayout';
import { PasswordHelp, ShowHide } from '../ui/PasswordHelp';
import { TwoStepSettings } from './TwoStep';
import { LegalLine } from './site/Legal';

/** NEW SCREEN (not in the design): ask for a reset link. Same card as sign-in. */
export function ForgotPassword() {
  const [email, setEmail] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  /** Arrived from "First time here?": the same link, said in words for someone who has no password yet. */
  const first = useSearchParams()[0].has('first');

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
      <h2>{first ? 'Set your password' : 'Reset your password'}</h2>
      {sent ? (
        <>
          <p>If <b>{email.trim()}</b> has an EA Meet account, a reset link is on its way. It works for one hour.</p>
          <Link to="/login" className="btn btn-ghost btn-block"><Icon name="left" size={17} />Back to sign in</Link>
        </>
      ) : (
        <>
          <p>{first ? 'Enter your work email and we’ll send you a link to choose your password. It works whether or not you had one before.' : 'Enter your work email and we’ll send you a link to choose a new password.'}</p>
          <form onSubmit={submit} noValidate>
            <Field id="email" label="Work email" icon="mail" type="email" autoComplete="username" value={email} onChange={setEmail} error={err} autoFocus />
            <button className="btn btn-primary btn-block" type="submit" disabled={busy}>{busy ? 'Sending…' : first ? 'Send me the link' : 'Send reset link'}</button>
          </form>
          <div className="or">or</div>
          <Link to="/login" className="btn btn-ghost btn-block"><Icon name="left" size={17} />Back to sign in</Link>
        </>
      )}
      <SecureNote />
    </AuthLayout>
  );
}

/** Which step of setting up a new account this is. */
function Steps({ at }: { at: 1 | 2 }) {
  return (
    <ol className="wiz-steps" aria-label="Steps">
      <li className={at === 1 ? 'on' : 'done'} aria-current={at === 1 ? 'step' : undefined}><span>1</span>Your account</li>
      <li className={at === 2 ? 'on' : ''} aria-current={at === 2 ? 'step' : undefined}><span>2</span>Extra protection</li>
    </ol>
  );
}

/** The link is too old or was used: a new one, without waiting for an admin. */
function NewLink({ invite }: { invite: boolean }) {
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
      <h2>This link has expired</h2>
      {sent ? (
        <p>If <b>{email.trim()}</b> has an EA Meet account, a new link is on its way. It works for one hour. Check your spam folder too.</p>
      ) : (
        <>
          <p>Links work once and only for a limited time. {invite ? 'Enter the email address your invitation was sent to, and we’ll send you a new link.' : 'Enter your work email and we’ll send you a new one.'}</p>
          <form onSubmit={submit} noValidate>
            <Field id="email" label="Work email" icon="mail" type="email" autoComplete="username" value={email} onChange={setEmail} error={err} autoFocus />
            <button className="btn btn-primary btn-block" type="submit" disabled={busy}>{busy ? 'Sending…' : 'Send me a new link'}</button>
          </form>
        </>
      )}
      <div className="or">or</div>
      <Link to="/login" className="btn btn-ghost btn-block"><Icon name="left" size={17} />Back to sign in</Link>
      <SecureNote />
    </AuthLayout>
  );
}

/**
 * NEW SCREEN (not in the design): choose a password. Used two ways:
 * - "reset": after clicking a reset email link
 * - "invite": after clicking an invite email link; also asks for your name, then offers
 *   two-step sign-in. Someone who never chose a password and comes by a reset link gets this too.
 */
export function SetPassword({ mode: asked }: { mode: 'reset' | 'invite' }) {
  const { session, me, updateProfile } = useAuth();
  const nav = useNavigate();
  const [name, setName] = useState('');
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [show, setShow] = useState(false);
  const [errs, setErrs] = useState<{ name?: string | null; pw?: string | null; pw2?: string | null; form?: string | null }>({});
  const [busy, setBusy] = useState(false);
  /** A new account chose its password: the second step shows. */
  const [made, setMade] = useState(false);
  const [params] = useSearchParams();
  const tokenHash = params.get('token_hash');
  const [linkErr, setLinkErr] = useState<string | null>(null);
  const [first, setFirst] = useState(false);
  if (session?.needsPassword && !first) setFirst(true); // stays true once the password is chosen
  const mode = asked === 'invite' || first ? 'invite' : 'reset';

  // A link with a token_hash is only used when you press the button: email scanners
  // (Outlook, Gmail) open links before you do, which used to make them "expired".
  if (session === null && tokenHash && !linkErr) {
    const open = async () => {
      setBusy(true);
      try {
        await backend.openEmailLink(tokenHash, asked === 'invite' ? 'invite' : 'recovery');
      } catch {
        setLinkErr('expired');
      } finally {
        setBusy(false);
      }
    };
    return (
      <AuthLayout>
        <h2>{asked === 'invite' ? 'You’re invited 👋' : 'Reset your password'}</h2>
        <p>{asked === 'invite' ? 'Press the button to set up your account. You’ll choose your password next.' : 'Press the button to choose a new password.'}</p>
        <button type="button" className="btn btn-primary btn-block" onClick={() => void open()} disabled={busy}>
          {busy ? 'Opening…' : asked === 'invite' ? 'Set up my account' : 'Choose a new password'}
        </button>
        {/* On a Windows computer the same link can be finished in the desktop app instead. */}
        {!inDesktopApp() && detectPlatform() === 'windows' ? (
          <p className="hint" style={{ textAlign: 'center', marginTop: 12 }}>
            Have EA Meet for Windows? <a className="link" href={appLinkFor(asked === 'invite' ? '/accept-invite' : '/reset-password', tokenHash)}>Open this in the app</a>
          </p>
        ) : null}
        <SecureNote />
      </AuthLayout>
    );
  }

  if (session === null) return <NewLink invite={asked === 'invite'} />;

  if (made) {
    return (
      <AuthLayout>
        <Steps at={2} />
        <h2>Add extra protection</h2>
        <p>Your account is ready. With two-step sign-in, EA Meet also asks for a code from your phone, so someone who learns your password still can’t get in. It takes two minutes, and you can also do it later in Settings.</p>
        <div className="wiz-two"><TwoStepSettings /></div>
        <button type="button" className="btn btn-primary btn-block" onClick={() => nav('/app', { replace: true })}>Continue to EA Meet</button>
        <SecureNote />
      </AuthLayout>
    );
  }

  const about = { email: session?.email, name: name || me?.fullName };
  async function submit(e: FormEvent) {
    e.preventDefault();
    const next = {
      name: mode === 'invite' ? validateName(name || me?.fullName || '') : null,
      pw: validateNewPassword(pw, about),
      pw2: pw === pw2 ? null : 'Passwords don’t match.',
    };
    setErrs(next);
    if (next.name || next.pw || next.pw2) return;
    setBusy(true);
    try {
      await backend.setPassword(pw);
      if (mode === 'invite' && name.trim()) await updateProfile({ fullName: name.trim() });
      if (mode === 'invite') setMade(true);
      else nav('/app', { replace: true });
    } catch (err) {
      setErrs({ form: err instanceof Error ? err.message : 'Could not save. Try again.' });
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthLayout>
      {mode === 'invite' ? <Steps at={1} /> : null}
      <h2>{mode === 'invite' ? 'Join your team 👋' : 'Choose a new password'}</h2>
      <p>{mode === 'invite' ? 'Set your name and a password to finish setting up your account.' : 'Pick something you don’t use anywhere else. Your other devices will be signed out.'}</p>
      <form onSubmit={submit} noValidate>
        {mode === 'invite' ? (
          <Field id="name" label="Full name" icon="user" autoComplete="name" value={name || me?.fullName || ''} onChange={setName} error={errs.name} autoFocus />
        ) : null}
        <Field id="pw" label="New password" icon="lock" type={show ? 'text' : 'password'} autoComplete="new-password" value={pw} onChange={setPw} error={errs.pw} autoFocus={mode === 'reset'} trailing={<ShowHide shown={show} onToggle={() => setShow((x) => !x)} />} />
        <PasswordHelp pw={pw} about={about} />
        <Field id="pw2" label="Confirm password" icon="lock" type={show ? 'text' : 'password'} autoComplete="new-password" value={pw2} onChange={setPw2} error={errs.pw2} />
        {errs.form ? <p className="form-err" role="alert">{errs.form}</p> : null}
        <button className="btn btn-primary btn-block" type="submit" disabled={busy}>{busy ? 'Saving…' : mode === 'invite' ? 'Save and continue' : 'Save password'}</button>
      </form>
      {mode === 'invite' ? <LegalLine /> : null}
      <SecureNote />
    </AuthLayout>
  );
}
