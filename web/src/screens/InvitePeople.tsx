import { useState, type FormEvent } from 'react';
import { backend } from '../lib/backend';
import { errText, plural } from '../lib/format';
import { validateEmail } from '../lib/validation';
import { Icon } from '../ui/Icon';

const MAX = 50;

/** Paste many email addresses and invite them all at once. */
export function InvitePeople({ workspaceId, onDone }: { workspaceId: string; onDone?(): void }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(0);
  const [done, setDone] = useState(0);
  const [failed, setFailed] = useState<{ email: string; why: string }[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const list = [...new Set(text.split(/[\s,;<>]+/).filter((x) => x.includes('@')).map((x) => x.toLowerCase()))];

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!list.length) return setErr('Enter at least one email address.');
    if (list.length > MAX) return setErr(`Invite up to ${MAX} people at a time.`);
    setErr(null);
    setDone(0);
    setFailed([]);
    const bad: { email: string; why: string }[] = [];
    let ok = 0;
    // One after the other, so the server checks the plan's limit for each.
    for (const [i, email] of list.entries()) {
      setBusy(i + 1);
      const wrong = validateEmail(email);
      try {
        if (wrong) throw new Error(wrong);
        await backend.invite(workspaceId, email);
        ok += 1;
      } catch (x) {
        bad.push({ email, why: errText(x) });
      }
    }
    setBusy(0);
    setDone(ok);
    setFailed(bad);
    setText(bad.map((b) => b.email).join('\n'));
    onDone?.();
  }

  return (
    <form onSubmit={submit} noValidate>
      <label className="flabel" htmlFor="invite-many">Your colleagues’ email addresses</label>
      <textarea id="invite-many" className="area" rows={4} placeholder={'amara@company.com\nkofi@company.com'} value={text} onChange={(e) => { setText(e.target.value); setErr(null); }} aria-describedby="invite-many-hint" />
      <p className="hint" id="invite-many-hint">One per line, or separated by commas. Each person gets an email and sets their own password.</p>
      {err ? <p className="form-err" role="alert">{err}</p> : null}
      {done ? <p className="set-ok" role="status">{plural(done, 'colleague')} invited.</p> : null}
      {failed.length ? (
        <div className="form-err" role="alert">Not invited:<ul>{failed.map((f) => <li key={f.email}>{f.email}: {f.why}</li>)}</ul></div>
      ) : null}
      <button type="submit" className="btn btn-primary" disabled={busy > 0}><Icon name="userplus" size={16} />{busy ? `Inviting ${busy} of ${list.length}…` : list.length > 1 ? `Invite ${list.length} people` : 'Invite'}</button>
    </form>
  );
}
