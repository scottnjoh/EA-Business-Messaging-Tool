import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '../lib/auth';
import { backend } from '../lib/backend';
import { errText } from '../lib/format';
import { AuthLayout } from './AuthLayout';

const KEY = 'eameet.join';
/** An invitation opened while signed out: come back to it after signing in. */
export const pendingInvite = () => sessionStorage.getItem(KEY);

/** An emailed invitation to another company's workspace, for someone who already has an account. */
export function Join() {
  const { session, refreshWorkspaces, switchWorkspace } = useAuth();
  const nav = useNavigate();
  const token = useSearchParams()[0].get('token') ?? '';
  const [inv, setInv] = useState<{ workspace: string; inviter: string | null } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!session) return;
    sessionStorage.removeItem(KEY);
    backend.companies.lookInvite(token).then(setInv, (e) => setErr(errText(e)));
  }, [session, token]);

  if (!session) {
    return (
      <AuthLayout>
        <h2>You’re invited</h2>
        <p>Sign in with the email address this invitation was sent to. You’ll see who invited you next.</p>
        <Link to="/login" className="btn btn-primary btn-block" onClick={() => sessionStorage.setItem(KEY, token)}>Sign in</Link>
      </AuthLayout>
    );
  }
  const accept = async () => {
    setBusy(true);
    try {
      const id = await backend.companies.acceptInvite(token);
      await refreshWorkspaces();
      switchWorkspace(id);
      nav('/app', { replace: true });
    } catch (e) {
      setErr(errText(e));
      setBusy(false);
    }
  };
  return (
    <AuthLayout>
      <h2>{inv ? `Join ${inv.workspace}?` : err ? 'This invitation can’t be used' : 'Opening the invitation…'}</h2>
      {inv ? <p>{inv.inviter ?? 'An admin'} invited you. If you join, its members can see your name, email address and profile picture. Your other workspaces stay separate.</p> : null}
      {err ? <p className="form-err" role="alert">{err}</p> : null}
      {inv && !err ? <button type="button" className="btn btn-primary btn-block" disabled={busy} onClick={() => void accept()}>{busy ? 'Joining…' : `Join ${inv.workspace}`}</button> : null}
      <Link to="/app" className="btn btn-ghost btn-block" style={{ marginTop: 10 }}>{inv && !err ? 'Not now' : 'Open EA Meet'}</Link>
    </AuthLayout>
  );
}
