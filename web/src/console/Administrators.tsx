import { useCallback, useEffect, useState, type FormEvent } from 'react';
import type { AdministratorsReport, ConsolePerson } from '../lib/consoleClients';
import { day, errText } from '../lib/format';
import { clientsApi } from './api';
import type { Run } from './Console';

const what = { added: 'was added', removed: 'was removed', left: 'left the company' };

/** Who may open this console. Only colleagues can, and each needs two-step sign-in. */
export function AdministratorsPage({ run }: { run: Run }) {
  const [r, setR] = useState<AdministratorsReport | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const load = useCallback(() => clientsApi.administrators().then((x) => { setR(x); setErr(null); }, (e) => setErr(errText(e))), []);
  useEffect(() => { void load(); }, [load]);
  if (!r) return err ? <div className="con-note bad" role="alert">{err}</div> : <p role="status">Loading…</p>;

  const admins = r.people.filter((p) => p.admin);
  const me = admins.find((p) => p.id === r.me);
  const change = async (p: ConsolePerson, add: boolean, password: string) => {
    const ok = await run(() => (add ? clientsApi.addAdministrator(p.id, password) : clientsApi.removeAdministrator(p.id, password)),
      add ? `${p.name || p.email} is an administrator now. They get an email with the steps to set up their access (password and two-step sign-in), and the other administrators are told.` : `${p.name || p.email} can’t open the console any more. An email goes to all administrators.`);
    if (ok) { setRemoving(null); await load(); }
    return ok;
  };
  return (
    <>
      <div className="con-title"><div><h1>Administrators</h1><p className="con-sub">The people who may open this console. They see every client, and can change prices, record payments and deactivate clients, just like you.</p></div></div>
      {err ? <div className="con-note bad" role="alert">{err}</div> : null}
      <section className="panel" aria-label="Who has access">
        <h2>Who has access, {admins.length}</h2>
        <div className="tbl con-admins"><table>
          <thead><tr><th>Name</th><th>Two-step sign-in</th><th><span className="sr-only">Actions</span></th></tr></thead>
          <tbody>{admins.map((p) => (
            <tr key={p.id}><td><b>{p.name || p.email}</b>{p.id === r.me ? ' (you)' : ''}<small>{p.email}</small></td>
              <td className={p.twoStep ? '' : 'con-bad'}>{p.twoStep ? 'On' : admins.length > 1 ? 'Off: can’t open the console yet' : 'Off'}</td>
              <td className="acts">{p.id === r.me ? null : <button type="button" className="btn btn-ghost btn-sm" aria-label={`Remove ${p.name || p.email}`} aria-expanded={removing === p.id} onClick={() => setRemoving(removing === p.id ? null : p.id)}>Remove</button>}</td></tr>
          ))}</tbody>
        </table></div>
        {admins.filter((p) => p.id === removing).map((p) => (
          <Confirm key={p.id} text={`Remove ${p.name || p.email}? They lose access to this console at once. Their EA Meet account and messages stay.`} button="Yes, remove" onSubmit={(pw) => change(p, false, pw)} onCancel={() => setRemoving(null)} />
        ))}
      </section>
      <section className="panel" aria-label="Add an administrator">
        <h2>Add an administrator</h2>
        {me?.twoStep ? <Add people={r.people.filter((p) => !p.admin)} onAdd={(p, pw) => change(p, true, pw)} />
          : <p className="set-p">First turn on two-step sign-in for your own account: in EA Meet, open Settings, then Privacy and security. Then come back to this page.</p>}
      </section>
      {r.changes.length ? (
        <section className="panel" aria-label="Changes">
          <h2>Changes</h2>
          <div className="tbl"><table>
            <thead><tr><th>When</th><th>What</th><th>By</th></tr></thead>
            <tbody>{r.changes.map((c) => <tr key={`${c.at}${c.email}`}><td>{day(c.at)}</td><td>{c.name || c.email} {what[c.what]}<small>{c.email}</small></td><td>{c.byName ?? ''}</td></tr>)}</tbody>
          </table></div>
        </section>
      ) : null}
    </>
  );
}

function Add({ people, onAdd }: { people: ConsolePerson[]; onAdd(p: ConsolePerson, password: string): Promise<boolean> }) {
  const [id, setId] = useState('');
  const ready = people.filter((p) => p.joined);
  const p = ready.find((x) => x.id === id);
  if (!ready.length) return <p className="set-p">None of your colleagues can be added yet. In EA Meet, invite the person to your own company’s workspace. They appear here once they have signed in.</p>;
  return (
    <div className="of">
      <label>Colleague
        <select value={id} onChange={(e) => setId(e.target.value)}>
          <option value="">Choose a person</option>
          {ready.map((x) => <option key={x.id} value={x.id}>{x.name ? `${x.name}, ${x.email}` : x.email}</option>)}
        </select>
      </label>
      <p className="set-p">Only people in your own company are listed, never a client’s. Someone missing? Invite them in EA Meet first.</p>
      {p ? <Confirm key={p.id} text={`${p.name || p.email} will see every client and can change prices and payments.${p.twoStep ? '' : ' They get an email with a guided setup: password, then two-step sign-in.'}`} button="Add administrator" onSubmit={(pw) => onAdd(p, pw)} onCancel={() => setId('')} /> : null}
    </div>
  );
}

/** Asks for the administrator's own password, in case someone else sits at their computer. */
function Confirm({ text, button, onSubmit, onCancel }: { text: string; button: string; onSubmit(password: string): Promise<boolean>; onCancel(): void }) {
  const [pw, setPw] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!pw || busy) return;
    setBusy(true);
    if (!(await onSubmit(pw))) { setPw(''); setBusy(false); }
  };
  return (
    <form className="of con-places" onSubmit={(e) => void submit(e)}>
      <p className="set-p">{text}</p>
      <div className="of-r last">
        <label>Your own password<input type="password" autoComplete="current-password" value={pw} onChange={(e) => setPw(e.target.value)} /></label>
        <button type="submit" className="btn btn-primary btn-sm" disabled={!pw || busy}>{busy ? 'One moment…' : button}</button>
        <button type="button" className="btn btn-ghost btn-sm" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}
