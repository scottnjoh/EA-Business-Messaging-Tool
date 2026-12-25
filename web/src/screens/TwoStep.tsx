import { useEffect, useState, useSyncExternalStore, type FormEvent } from 'react';
import { backend } from '../lib/backend';
import { DEMO_SIGN_IN_CODE } from '../lib/demoBackend';
import { saveText } from '../lib/desktop';
import { qrPath } from '../lib/qr';
import { Icon } from '../ui/Icon';
import { AuthLayout, Field, SecureNote } from './AuthLayout';

const text = (e: unknown) => (e instanceof Error ? e.message : 'Something went wrong. Try again.');

/** Is a sign-in waiting for its code? Then that screen shows, whichever way it began. */
export function useSecondStep(): boolean {
  return useSyncExternalStore(backend.twoStep.onWaiting, backend.twoStep.waiting);
}

/** After the password (or emailed link): the code from the authenticator app. */
export function SecondStep() {
  const [code, setCode] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!code.trim()) return setErr('Enter the code from your authenticator app.');
    setBusy(true);
    setErr(null);
    try {
      await backend.twoStep.finish(code);
    } catch (e2) {
      setErr(text(e2));
      setBusy(false);
    }
  };
  return (
    <AuthLayout>
      <h2>Enter your code 🔐</h2>
      <p>Open the authenticator app on your phone and type the 6-digit code for EA Meet.</p>
      <form onSubmit={submit} noValidate>
        <Field id="second-code" label="Code" icon="lock" autoComplete="one-time-code" value={code} onChange={setCode} error={err} autoFocus />
        <button className="btn btn-primary btn-block" type="submit" disabled={busy}>{busy ? 'Checking…' : 'Sign in'}</button>
      </form>
      <p className="hint" style={{ margin: '14px 0' }}>Don’t have your phone? Type one of your recovery codes instead. If you lost those too, ask the person who runs EA Meet.</p>
      <button type="button" className="btn btn-ghost btn-block" onClick={() => backend.twoStep.cancel()}><Icon name="left" size={17} />Cancel</button>
      {backend.mode === 'demo' ? <p className="demo-hint"><b>Preview mode.</b> The code is <code>{DEMO_SIGN_IN_CODE}</code>.</p> : null}
      <SecureNote />
    </AuthLayout>
  );
}

function Qr({ value }: { value: string }) {
  let pic: { size: number; d: string } | null = null;
  try {
    pic = qrPath(value);
  } catch {
    /* a very long email address: the key can still be typed */
  }
  return pic ? <svg className="ts-qr" viewBox={`0 0 ${pic.size} ${pic.size}`} role="img" aria-label="QR code for your authenticator app" shapeRendering="crispEdges"><path d={pic.d} /></svg> : null;
}

type Stage = { at: 'rest' } | { at: 'password' } | { at: 'scan'; secret: string; uri: string } | { at: 'codes'; codes: string[] } | { at: 'off' };

/** Settings → Privacy and security: turn two-step sign-in on or off. */
export function TwoStepSettings() {
  const [state, setState] = useState<{ on: boolean; codesLeft: number } | null>(null);
  const [stage, setStage] = useState<Stage>({ at: 'rest' });
  const [value, setValue] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const refresh = () => backend.twoStep.status().then(setState, (e) => setErr(text(e)));
  useEffect(() => { void refresh(); }, []);

  const go = (s: Stage) => { setStage(s); setValue(''); setErr(null); };
  const act = async (e: FormEvent) => {
    e.preventDefault();
    if (!value.trim()) return;
    setBusy(true);
    setErr(null);
    try {
      if (stage.at === 'password') go({ at: 'scan', ...(await backend.twoStep.start(value)) });
      else if (stage.at === 'scan') go({ at: 'codes', codes: await backend.twoStep.turnOn(value) });
      else if (stage.at === 'off') {
        await backend.twoStep.turnOff(value);
        go({ at: 'rest' });
      }
      await refresh();
    } catch (e2) {
      setErr(text(e2));
    } finally {
      setBusy(false);
    }
  };
  const form = (label: string, button: string, o: { password?: boolean; danger?: boolean } = {}) => (
    <form onSubmit={act} noValidate className="set-form">
      <Field id="two-step-value" label={label} icon="lock" type={o.password ? 'password' : 'text'} autoComplete={o.password ? 'current-password' : 'one-time-code'} value={value} onChange={setValue} error={err} autoFocus />
      <div className="set-acts">
        <button type="submit" className={`btn btn-sm ${o.danger ? 'btn-danger' : 'btn-primary'}`} disabled={busy || !value.trim()}>{busy ? 'Checking…' : button}</button>
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => go({ at: 'rest' })}>Cancel</button>
      </div>
    </form>
  );

  if (!state) return err ? <p className="form-err" role="alert">{err}</p> : <p className="set-p" role="status">Loading…</p>;
  if (stage.at === 'password') return form('Your EA Meet password, to be sure it’s you', 'Continue', { password: true });
  if (stage.at === 'scan') {
    return (
      <div className="ts-scan">
        <ol>
          <li>On your phone, install an authenticator app if you have none. Google Authenticator and Microsoft Authenticator are free.</li>
          <li>In that app, add an account and scan this picture.</li>
          <li>Type the 6-digit code it shows below.</li>
        </ol>
        <Qr value={stage.uri} />
        <p className="set-p">Can’t scan? Type this key in the app: <code>{stage.secret.replace(/(.{4})(?=.)/g, '$1 ')}</code></p>
        {form('6-digit code', 'Turn on')}
        {backend.mode === 'demo' ? <p className="demo-hint"><b>Preview mode.</b> The code is <code>{DEMO_SIGN_IN_CODE}</code>.</p> : null}
      </div>
    );
  }
  if (stage.at === 'codes') {
    const list = stage.codes.join('\n');
    return (
      <div>
        <p className="set-ok" role="status">Two-step sign-in is on.</p>
        <p className="set-p"><b>Save these recovery codes now.</b> If you lose your phone, each one signs you in once. They won’t be shown again. Keep them somewhere safe that isn’t your phone.</p>
        <ul className="ts-codes" aria-label="Recovery codes">{stage.codes.map((c) => <li key={c}><code>{c}</code></li>)}</ul>
        <div className="set-acts">
          <button type="button" className="btn btn-primary btn-sm" onClick={() => void saveText(`EA Meet recovery codes\nEach code signs you in once, instead of the code from your phone.\n\n${list}\n`, 'EA Meet recovery codes.txt', 'text/plain')}><Icon name="download" size={15} />Save as a file</button>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => void navigator.clipboard.writeText(list).then(() => setCopied(true), () => {})}>{copied ? 'Copied' : 'Copy'}</button>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => go({ at: 'rest' })}>I’ve saved them</button>
        </div>
      </div>
    );
  }
  if (stage.at === 'off') return form('A code from your authenticator app, or a recovery code', 'Turn off', { danger: true });
  return (
    <div className="set-acts">
      {state.on ? (
        <>
          <span className="set-p"><b>On.</b> {state.codesLeft} recovery code{state.codesLeft === 1 ? '' : 's'} left.{state.codesLeft < 3 ? ' To get new ones, turn it off and on again.' : ''}</span>
          <button type="button" className="btn btn-ghost btn-sm danger-text" onClick={() => go({ at: 'off' })}>Turn off</button>
        </>
      ) : (
        <>
          <span className="set-p"><b>Off.</b></span>
          <button type="button" className="btn btn-primary btn-sm" onClick={() => go({ at: 'password' })}>Turn on</button>
        </>
      )}
    </div>
  );
}
