import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { Logo } from '../screens/Logo';
import { Qr } from '../ui/Qr';
import { PasswordHelp } from '../ui/PasswordHelp';
import { passwordProblem } from '../lib/passwordRules';
import { consoleApi, type ConsoleUser } from './api';

/**
 * Getting an administrator into the console, step by step: a password (chosen from an emailed
 * link when they have none, or forgot it), then two-step sign-in, which the console needs.
 * It opens from the sign-in page, from the email a new administrator gets (…/#/setup), and by
 * itself when someone signs in whose account has no two-step sign-in yet.
 */
export type SetupStart =
  | { at: 'welcome' }
  | { at: 'email' }
  | { at: 'link'; token: string }
  | { at: 'protect'; user: ConsoleUser; password?: string };

type Stage =
  | SetupStart
  | { at: 'sent'; email: string }
  | { at: 'code'; token: string }
  | { at: 'password'; user: ConsoleUser }
  | { at: 'scan'; user: ConsoleUser; secret: string; uri: string }
  | { at: 'codes'; user: ConsoleUser; codes: string[] };

/** Reads "#/setup" or "#/setup?token_hash=…" from the address. */
export function setupFromAddress(hash = window.location.hash): SetupStart | null {
  const m = /^#\/setup(?:\?(.*))?$/.exec(hash);
  if (!m) return null;
  const token = new URLSearchParams(m[1] ?? '').get('token_hash');
  return token ? { at: 'link', token } : { at: 'welcome' };
}

const STEP: Record<Stage['at'], 1 | 2 | 3> = { welcome: 1, email: 1, sent: 1, link: 1, code: 1, password: 1, protect: 2, scan: 2, codes: 3 };

export function Setup({ start, onDone, onSignIn }: { start: SetupStart; onDone(user: ConsoleUser): void; onSignIn(): void }) {
  const [stage, setStage] = useState<Stage>(start);
  const [value, setValue] = useState('');
  const [again, setAgain] = useState('');
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  /** The password just typed or chosen, kept for turning two-step sign-in on. Never stored. */
  const [known, setKnown] = useState(start.at === 'protect' ? start.password ?? '' : '');
  const go = (s: Stage) => { setStage(s); setValue(''); setAgain(''); setErr(null); };

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setErr(null);
    try {
      await work();
    } catch (x) {
      setErr((x as Error).message);
    } finally {
      setBusy(false);
    }
  };
  /** With two-step sign-in on already, there is nothing left to set up. */
  const afterPassword = async (user: ConsoleUser) => ((await consoleApi.twoStep()) ? onDone(user) : go({ at: 'protect', user }));
  const startScan = (user: ConsoleUser, password: string) => run(async () => {
    const key = await consoleApi.twoStepStart(password);
    go({ at: 'scan', user, ...key });
  });
  // The password is known already (just typed on the sign-in page): straight to the picture to scan.
  useEffect(() => {
    if (start.at === 'protect' && start.password) void startScan(start.user, start.password);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (stage.at === 'email') {
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(value.trim())) return setErr('Enter your work email.');
      return void run(async () => {
        await consoleApi.recover(value);
        go({ at: 'sent', email: value.trim() });
      });
    }
    if (stage.at === 'link') {
      return void run(async () => {
        const user = await consoleApi.openLink(stage.token);
        go(user ? { at: 'password', user } : { at: 'code', token: stage.token });
      });
    }
    if (stage.at === 'code') {
      if (!value.trim()) return setErr('Enter the code from your authenticator app.');
      return void run(async () => go({ at: 'password', user: await consoleApi.secondStep(value) }));
    }
    if (stage.at === 'password') {
      const problem = passwordProblem(value, { email: stage.user.email, name: stage.user.name });
      if (problem) return setErr(problem);
      if (value !== again) return setErr('The two passwords don’t match.');
      return void run(async () => {
        await consoleApi.setPassword(value);
        setKnown(value);
        await afterPassword(stage.user);
      });
    }
    if (stage.at === 'protect') {
      if (!(known || value)) return setErr('Enter your password.');
      setKnown(known || value);
      return void startScan(stage.user, known || value);
    }
    if (stage.at === 'scan') {
      if (!value.trim()) return setErr('Enter the 6-digit code your app shows.');
      return void run(async () => go({ at: 'codes', user: stage.user, codes: await consoleApi.twoStepOn(value) }));
    }
  };

  const steps = (
    <ol className="wiz-steps" aria-label="Steps">
      {['Password', 'Two-step', 'Done'].map((name, i) => (
        <li key={name} className={STEP[stage.at] === i + 1 ? 'on' : STEP[stage.at] > i + 1 ? 'done' : ''} aria-current={STEP[stage.at] === i + 1 ? 'step' : undefined}><span>{i + 1}</span>{name}</li>
      ))}
    </ol>
  );
  const card = (title: string, body: ReactNode, button?: string) => (
    <div className="con con-signin">
      <form className="con-card con-setup" onSubmit={submit} noValidate>
        <div className="con-brand"><Logo /><span>Console</span></div>
        {steps}
        <h1>{title}</h1>
        {body}
        {err ? <div className="con-note bad" role="alert">{err}</div> : null}
        {button ? <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? 'One moment…' : button}</button> : null}
        {stage.at !== 'codes' && stage.at !== 'scan' && stage.at !== 'password' ? <button type="button" className="btn btn-ghost" onClick={onSignIn}>Back to sign in</button> : null}
      </form>
    </div>
  );

  if (stage.at === 'welcome') {
    return card('Set up your access to the console', (
      <>
        <p className="con-muted">You were made an administrator of EA Meet. The console opens with your own EA Meet account, in three short steps:</p>
        <ol className="con-setup-list">
          <li><b>Your password.</b> The one you use in EA Meet. If you never chose one, or forgot it, we email you a link to choose it.</li>
          <li><b>Two-step sign-in.</b> A code from an app on your phone, after your password. The console needs it.</li>
          <li><b>Open the console.</b></li>
        </ol>
        <button type="button" className="btn btn-primary" onClick={onSignIn}>I know my EA Meet password</button>
        <button type="button" className="btn btn-ghost" onClick={() => go({ at: 'email' })}>I have no password, or I forgot it</button>
      </>
    ));
  }
  if (stage.at === 'email') {
    return card('Choose or reset your password', (
      <>
        <p className="con-muted">Enter the email address of your EA Meet account. We’ll send a link to choose a password. Nobody is ever sent a password by email.</p>
        <label className="con-label">Email
          <input className="con-input" type="email" autoComplete="username" autoFocus value={value} onChange={(e) => setValue(e.target.value)} />
        </label>
      </>
    ), 'Email me the link');
  }
  if (stage.at === 'sent') {
    return card('Check your email', (
      <>
        <p className="con-muted">If <b>{stage.email}</b> is an administrator’s account, a link is on its way. It works once, for one hour. Check your spam folder too.</p>
        <p className="con-muted">Open the link on this computer to continue here.</p>
        {consoleApi.mode === 'demo' ? <p className="con-muted">Demo mode: no email is sent. <button type="button" className="link" onClick={() => go({ at: 'link', token: 'demo' })}>Open the link</button></p> : null}
      </>
    ));
  }
  if (stage.at === 'link') {
    return card('Choose your password', <p className="con-muted">Press the button to continue. You’ll choose a new password next.</p>, 'Continue');
  }
  if (stage.at === 'code') {
    return card('Enter your code', (
      <>
        <p className="con-muted">This account already uses two-step sign-in. Type the 6-digit code from your authenticator app, or a recovery code.</p>
        <label className="con-label">Code
          <input className="con-input" autoComplete="one-time-code" autoFocus value={value} onChange={(e) => setValue(e.target.value)} />
        </label>
      </>
    ), 'Continue');
  }
  if (stage.at === 'password') {
    return card('Choose your password', (
      <>
        <p className="con-muted">For <b>{stage.user.email}</b>. It is the password of your EA Meet account: the app and the console use the same one. Your other devices will be signed out.</p>
        <label className="con-label">New password
          <input className="con-input" type={show ? 'text' : 'password'} autoComplete="new-password" autoFocus value={value} onChange={(e) => setValue(e.target.value)} />
        </label>
        <PasswordHelp pw={value} about={{ email: stage.user.email, name: stage.user.name }} />
        <label className="con-label">Type it again
          <input className="con-input" type={show ? 'text' : 'password'} autoComplete="new-password" value={again} onChange={(e) => setAgain(e.target.value)} />
        </label>
        <label className="con-check"><input type="checkbox" checked={show} onChange={(e) => setShow(e.target.checked)} /> Show what I type</label>
      </>
    ), 'Save password');
  }
  if (stage.at === 'protect') {
    return card('Turn on two-step sign-in', (
      <>
        <p className="con-muted">The console shows every client, price and payment, so it only opens for accounts with two-step sign-in: after your password, a code from an app on your phone. It takes two minutes.</p>
        {known ? null : (
          <label className="con-label">Your EA Meet password, to be sure it’s you
            <input className="con-input" type="password" autoComplete="current-password" autoFocus value={value} onChange={(e) => setValue(e.target.value)} />
          </label>
        )}
      </>
    ), 'Start');
  }
  if (stage.at === 'scan') {
    return card('Turn on two-step sign-in', (
      <div className="ts-scan">
        <ol>
          <li>On your phone, install an authenticator app if you have none. Google Authenticator and Microsoft Authenticator are free.</li>
          <li>In that app, add an account and scan this picture.</li>
          <li>Type the 6-digit code it shows below.</li>
        </ol>
        <Qr value={stage.uri} label="QR code for your authenticator app" />
        <p className="con-muted">Can’t scan? Type this key in the app:<code className="con-key">{stage.secret.replace(/(.{4})(?=.)/g, '$1 ')}</code></p>
        <label className="con-label">6-digit code
          <input className="con-input" inputMode="numeric" autoComplete="one-time-code" autoFocus value={value} onChange={(e) => setValue(e.target.value)} />
        </label>
        {consoleApi.mode === 'demo' ? <p className="con-muted">Demo mode: the code is 123456.</p> : null}
      </div>
    ), 'Turn on');
  }
  const list = stage.codes.join('\n');
  return card('You’re all set', (
    <>
      <div className="con-note ok" role="status">Two-step sign-in is on. From now on, signing in asks for your password, then a code from your phone.</div>
      <p className="con-muted"><b>Save these recovery codes now.</b> If you lose your phone, each one signs you in once. They won’t be shown again. Keep them somewhere safe that isn’t your phone.</p>
      <ul className="ts-codes" aria-label="Recovery codes">{stage.codes.map((c) => <li key={c}><code>{c}</code></li>)}</ul>
      <button type="button" className="btn btn-ghost" onClick={() => void navigator.clipboard.writeText(list).then(() => setCopied(true), () => {})}>{copied ? 'Copied' : 'Copy the codes'}</button>
      <button type="button" className="btn btn-primary" onClick={() => onDone(stage.user)}>I’ve saved them. Open the console</button>
    </>
  ));
}
