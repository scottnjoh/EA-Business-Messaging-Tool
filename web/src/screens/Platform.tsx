import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { backend } from '../lib/backend';
import { formatBytes } from '../lib/files';
import { day, errText, money, plural } from '../lib/format';
import type { Order, Plan, PlatformCompany, PlatformOverview, PlatformSettings } from '../lib/types';
import { ManageLayout, Panel, StateTag } from './Company';

/** For the platform owner only: client companies, their orders, prices and how to pay. */
export function PlatformPage() {
  const [d, setD] = useState<PlatformOverview | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [say, setSay] = useState('');
  const load = useCallback(() => backend.companies.platform().then(setD, (e) => setErr(errText(e))), []);
  useEffect(() => { void load(); }, [load]);
  /** Does something, says what happened, and shows the new numbers. */
  const run = async (f: () => Promise<void>, done: string) => {
    setErr(null);
    setSay('');
    try {
      await f();
      setSay(done);
      await load();
    } catch (e) {
      setErr(errText(e));
    }
  };
  if (!d) return <ManageLayout title="Platform">{err ? <p className="form-err" role="alert">{err}</p> : <p role="status">Loading…</p>}</ManageLayout>;
  const waiting = d.companies.flatMap((c) => c.orders.filter((o) => o.status === 'open').map((o) => ({ c, o })));
  const clients = d.companies.filter((c) => !c.house);
  const unpriced = d.plans.filter((p) => p.listed && p.priceMonth === null).length;

  return (
    <ManageLayout title="Platform" sub="Only you can open this page. You see each company’s numbers and orders, never its messages or files.">
      {err ? <p className="form-err" role="alert">{err}</p> : null}
      {say ? <p className="set-ok" role="status">{say}</p> : null}
      <div className="manage-g">
        <Panel title={`Waiting for payment · ${waiting.length}`} className="wide">
          {waiting.length ? waiting.map(({ c, o }) => <Waiting key={o.id} c={c} o={o} onPaid={(ref) => run(() => backend.companies.markPaid(o.id, ref), `${c.name} is paid. They got an email.`)} />)
            : <p className="set-p">No orders are waiting.</p>}
        </Panel>
        <Panel title={`Companies · ${clients.length}`} className="wide">
          {clients.length ? (
            <div className="tbl"><table>
              <thead><tr><th>Company</th><th>Plan</th><th>People</th><th>Files</th><th>Until</th><th><span className="sr-only">Actions</span></th></tr></thead>
              <tbody>{clients.map((c) => <CompanyRow key={c.id} c={c} run={run} />)}</tbody>
            </table></div>
          ) : <p className="set-p">No client companies yet. They register themselves from the home page.</p>}
        </Panel>
        <Panel title="Plans and prices" className="wide">
          {unpriced ? <p className="set-p">{plural(unpriced, 'plan')} without a price {unpriced === 1 ? 'shows' : 'show'} “Ask for a price”, and companies can’t order {unpriced === 1 ? 'it' : 'them'} yet.</p> : null}
          {d.plans.map((p) => <PlanForm key={p.id} plan={p} currency={d.settings.currency} onSave={(x) => run(() => backend.companies.savePlan(x), `${x.name} saved.`)} />)}
        </Panel>
        <Panel title="Payments and registration" className="wide">
          <SettingsForm settings={d.settings} onSave={(s) => run(() => backend.companies.saveSettings(s), 'Settings saved.')} />
        </Panel>
      </div>
    </ManageLayout>
  );
}

function Waiting({ c, o, onPaid }: { c: PlatformCompany; o: Order; onPaid(reference: string): Promise<void> }) {
  const [ref, setRef] = useState('');
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (window.confirm(`Has ${money(o.amount, o.currency)} from ${c.name} really arrived? Their plan starts now.`)) void onPaid(ref);
  };
  return (
    <form className="set-row wait" onSubmit={submit}>
      <span><b>{c.name}: {money(o.amount, o.currency)}</b><small>{o.number}, {o.plan}, {plural(o.people, 'person', 'people')}, {plural(o.months, 'month')}, ordered {day(o.createdAt)}{c.contact ? `, ${c.contact}` : ''}</small></span>
      <input className="mini" aria-label={`Payment reference for ${o.number}`} placeholder="Payment reference" maxLength={120} value={ref} onChange={(e) => setRef(e.target.value)} />
      <button type="submit" className="btn btn-primary btn-sm">Payment received</button>
    </form>
  );
}

function CompanyRow({ c, run }: { c: PlatformCompany; run(f: () => Promise<void>, done: string): Promise<void> }) {
  const act = (action: 'pause' | 'resume' | 'extend_trial', done: string, ask?: string) => () => {
    if (!ask || window.confirm(ask)) void run(() => backend.companies.companyAction(c.id, action), done);
  };
  const until = c.state === 'active' ? c.paidUntil : c.trialEndsAt;
  return (
    <tr>
      <td><b>{c.name}</b><small>{[c.contact, c.country, c.size ? `${c.size} people` : null].filter(Boolean).join(', ')}</small></td>
      <td>{c.plan}<br /><StateTag state={c.state} /></td>
      <td>{c.people}{c.peopleLimit === null ? '' : ` of ${c.peopleLimit}`}</td>
      <td>{formatBytes(c.storageUsed)}</td>
      <td>{until ? day(until) : ''}</td>
      <td className="acts">
        {c.state === 'trial' || c.state === 'ended' ? <button type="button" className="btn btn-ghost btn-sm" onClick={act('extend_trial', `${c.name} has 14 more days.`)}>Add 14 days</button> : null}
        {c.state === 'suspended' ? <button type="button" className="btn btn-ghost btn-sm" onClick={act('resume', `${c.name} can use EA Meet again.`)}>Resume</button>
          : <button type="button" className="btn btn-ghost btn-sm" onClick={act('pause', `${c.name} is paused.`, `Pause ${c.name}? Its people can read, but not send messages, call or share files.`)}>Pause</button>}
      </td>
    </tr>
  );
}

function PlanForm({ plan, currency, onSave }: { plan: Plan; currency: string; onSave(p: Plan): Promise<void> }) {
  const [f, setF] = useState({ name: plan.name, summary: plan.summary, price: plan.priceMonth === null ? '' : String(plan.priceMonth), people: plan.maxPeople === null ? '' : String(plan.maxPeople), storage: String(plan.storageGb), listed: plan.listed !== false });
  const [err, setErr] = useState<string | null>(null);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => { setErr(null); setF({ ...f, [k]: e.target.value }); };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const price = f.price.trim() === '' ? null : Number(f.price);
    const people = f.people.trim() === '' ? null : Number(f.people);
    const storage = Number(f.storage);
    if (!f.name.trim()) return setErr('Give the plan a name.');
    if (price !== null && !(price >= 0)) return setErr('Enter the price as a number, or leave it empty.');
    if (people !== null && !(Number.isInteger(people) && people > 0)) return setErr('Enter the most people as a whole number, or leave it empty for no limit.');
    if (!(Number.isInteger(storage) && storage > 0)) return setErr('Enter the storage in whole GB.');
    void onSave({ id: plan.id, name: f.name.trim(), summary: f.summary.trim(), priceMonth: price, maxPeople: people, storageGb: storage, listed: f.listed });
  };
  return (
    <form className="of planf" onSubmit={submit} noValidate aria-label={`${plan.name} plan`}>
      <div className="of-r">
        <label>Name<input value={f.name} maxLength={40} onChange={set('name')} /></label>
        <label>Price per person, per month ({currency})<input inputMode="decimal" placeholder="Not set" value={f.price} onChange={set('price')} /></label>
        <label>Most people<input inputMode="numeric" placeholder="No limit" value={f.people} onChange={set('people')} /></label>
        <label>Files (GB)<input inputMode="numeric" value={f.storage} onChange={set('storage')} /></label>
      </div>
      <div className="of-r last">
        <label className="grow">Description<input value={f.summary} maxLength={160} onChange={set('summary')} /></label>
        <label className="ck"><input type="checkbox" checked={f.listed} onChange={(e) => setF({ ...f, listed: e.target.checked })} />Show on the website</label>
        <button type="submit" className="btn btn-primary btn-sm">Save {plan.name}</button>
      </div>
      {err ? <p className="form-err" role="alert">{err}</p> : null}
    </form>
  );
}

function SettingsForm({ settings, onSave }: { settings: PlatformSettings; onSave(s: PlatformSettings): Promise<void> }) {
  const [s, setS] = useState(settings);
  const [trial, setTrial] = useState({ days: String(settings.trialDays), people: String(settings.trialPeople), gb: String(settings.trialGb) });
  const [err, setErr] = useState<string | null>(null);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const [days, people, gb] = [Number(trial.days), Number(trial.people), Number(trial.gb)];
    if (!/^[a-z]{3}$/i.test(s.currency.trim())) return setErr('Enter the currency as three letters, for example USD or XAF.');
    if (!(Number.isInteger(days) && days >= 0 && days <= 365)) return setErr('Enter the trial in days, 0 to 365.');
    if (!(Number.isInteger(people) && people > 0) || !(Number.isInteger(gb) && gb > 0)) return setErr('Enter the trial’s people and GB as whole numbers.');
    setErr(null);
    void onSave({ ...s, trialDays: days, trialPeople: people, trialGb: gb });
  };
  return (
    <form className="of" onSubmit={submit} noValidate>
      <div className="of-r">
        <label>Currency<input value={s.currency} maxLength={3} onChange={(e) => setS({ ...s, currency: e.target.value.toUpperCase() })} /></label>
        <label>Free trial, days<input inputMode="numeric" value={trial.days} onChange={(e) => setTrial({ ...trial, days: e.target.value })} /></label>
        <label>Free trial, most people<input inputMode="numeric" value={trial.people} onChange={(e) => setTrial({ ...trial, people: e.target.value })} /></label>
        <label>Free trial, files (GB)<input inputMode="numeric" value={trial.gb} onChange={(e) => setTrial({ ...trial, gb: e.target.value })} /></label>
        <label className="wide-f">Contact email on the website<input type="email" value={s.contactEmail} onChange={(e) => setS({ ...s, contactEmail: e.target.value })} /></label>
      </div>
      <label>How to pay (companies see this on their order and in the email)
        <textarea className="area" rows={5} maxLength={2000} placeholder="Bank transfer to… or Mobile Money to…" value={s.paymentInstructions} onChange={(e) => setS({ ...s, paymentInstructions: e.target.value })} />
      </label>
      <label className="ck"><input type="checkbox" checked={s.signupOpen} onChange={(e) => setS({ ...s, signupOpen: e.target.checked })} />New companies can register</label>
      {err ? <p className="form-err" role="alert">{err}</p> : null}
      <button type="submit" className="btn btn-primary btn-sm">Save settings</button>
    </form>
  );
}
