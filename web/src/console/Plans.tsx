import { useState, type FormEvent } from 'react';
import { SUGGESTED_XAF } from '../lib/plans';
import type { ConsoleOverview } from '../lib/consoleClients';
import { money, plural } from '../lib/format';
import { PlanForm, SettingsForm } from '../screens/PlatformForms';
import { clientsApi } from './api';
import { OpenOrder } from './Clients';
import type { Run } from './Console';

/** Orders waiting for money, what happens to clients that don't pay, prices, and how to pay. */
export function PlansPage({ o, run }: { o: ConsoleOverview; run: Run }) {
  const waiting = o.clients.filter((c) => c.openOrder);
  const save = (f: () => Promise<unknown>, done: string) => run(f, done).then(() => undefined);
  const unpriced = o.plans.filter((p) => p.listed && p.priceMonth === null).length;
  return (
    <>
      <div className="con-title"><h1>Plans and payments</h1></div>
      <section className="panel" aria-label="Waiting for payment"><h2>Waiting for payment</h2>
        {waiting.length ? waiting.map((c) => <OpenOrder key={c.id} o={c.openOrder!} name={c.name} run={run} />) : <p className="set-p">No orders are waiting.</p>}
      </section>
      <Rule on={o.settings.autoPause} days={o.settings.graceDays} run={run} />
      <Room o={o} run={run} />
      <section className="panel" aria-label="Server sizes and prices"><h2>Server sizes and prices</h2>
        <p className="set-p">Each size is one price for the whole company, with the server in it. A year paid at once can be cheaper. Clients get the size that fits their number of people.</p>
        {unpriced ? <p className="set-p">{plural(unpriced, 'size')} without a price {unpriced === 1 ? 'shows' : 'show'} “Ask for a price” on the website.</p> : null}
        <Suggested o={o} run={run} />
        {o.plans.map((p) => <PlanForm key={`${p.id}-${p.priceMonth}-${p.priceYear}`} plan={p} currency={o.settings.currency} onSave={(x) => save(() => clientsApi.savePlan(x), `${x.name} saved.`)} />)}
      </section>
      <section className="panel" aria-label="Payments and registration"><h2>Payments and registration</h2>
        <SettingsForm settings={o.settings} onSave={(s) => save(() => clientsApi.saveSettings(s), 'Settings saved.')} />
      </section>
    </>
  );
}

function Rule({ on, days, run }: { on: boolean; days: number; run: Run }) {
  const [auto, setAuto] = useState(on);
  const [n, setN] = useState(String(days));
  const [err, setErr] = useState<string | null>(null);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const d = Number(n);
    if (n.trim() === '' || !Number.isInteger(d) || d < 0 || d > 90) return setErr('Enter 0 to 90 days.');
    setErr(null);
    void run(() => clientsApi.rule(auto, d), auto ? `Saved. Clients that don’t pay are deactivated ${d ? `after ${plural(d, 'day')}` : 'straight away'}.` : 'Saved. Clients are only deactivated by you.');
  };
  return (
    <section className="panel" aria-label="Clients that don’t pay"><h2>Clients that don’t pay</h2>
      <form className="of" onSubmit={submit} noValidate>
        <label className="ck"><input type="checkbox" checked={auto} onChange={(e) => setAuto(e.target.checked)} />Deactivate them automatically</label>
        <label className="con-short">Days after the plan or trial ended<input inputMode="numeric" disabled={!auto} value={n} onChange={(e) => setN(e.target.value)} /></label>
        <p className="set-p">Their admin gets an email a week before the end, and again when they are deactivated. Their people can still read, and nothing is deleted. Recording a payment activates them again at once.</p>
        {err ? <p className="form-err" role="alert">{err}</p> : null}
        <button type="submit" className="btn btn-primary btn-sm">Save</button>
      </form>
    </section>
  );
}

/** What the shared server has room for, and how much of it clients were given. */
function Room({ o, run }: { o: ConsoleOverview; run: Run }) {
  const r = o.room;
  const [people, setPeople] = useState(String(r.people));
  const [gb, setGb] = useState(String(r.gb));
  const [err, setErr] = useState<string | null>(null);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const [p, g] = [Number(people), Number(gb)];
    if (!Number.isInteger(p) || p < 1 || !Number.isInteger(g) || g < 1) return setErr('Enter whole numbers.');
    setErr(null);
    void run(() => clientsApi.saveSettings({ ...o.settings, serverPeople: p, serverGb: g }), 'Shared server saved.');
  };
  return (
    <section className="panel" aria-label="Shared server"><h2>Shared server</h2>
      <Given label="Places given out" given={r.peopleGiven} of={r.people} unit="people" />
      <Given label="File space given out" given={r.gbGiven} of={r.gb} unit="GB" />
      <form className="of con-room" onSubmit={submit} noValidate>
        <div className="of-r last">
          <label>Room for people<input inputMode="numeric" value={people} onChange={(e) => setPeople(e.target.value)} /></label>
          <label>Room for files (GB)<input inputMode="numeric" value={gb} onChange={(e) => setGb(e.target.value)} /></label>
          <button type="submit" className="btn btn-primary btn-sm">Save</button>
        </div>
        <p className="set-p">Change these after you make the server bigger at Vultr. The console warns you from 80%.</p>
        {err ? <p className="form-err" role="alert">{err}</p> : null}
      </form>
    </section>
  );
}

export function Given({ label, given, of, unit }: { label: string; given: number; of: number; unit: string }) {
  return <div className="usage"><span>{label}</span><b>{given} of {of} {unit}</b><i aria-hidden="true"><i style={{ width: `${Math.min(100, (given / of) * 100)}%` }} /></i></div>;
}

/** Starting prices, shown until any price is set. Nothing is saved before the button is pressed. */
function Suggested({ o, run }: { o: ConsoleOverview; run: Run }) {
  const list = o.plans.filter((p) => p.id in SUGGESTED_XAF);
  if (!list.length || o.plans.some((p) => p.priceMonth !== null)) return null;
  const save = async () => {
    await clientsApi.saveSettings({ ...o.settings, currency: 'XAF' }); // first, so no price ever shows in another currency
    for (const p of list) await clientsApi.savePlan({ ...p, priceMonth: SUGGESTED_XAF[p.id][0], priceYear: SUGGESTED_XAF[p.id][1] });
  };
  return (
    <div className="set-row con-sugg">
      <span><b>Suggested starting prices</b><small>{list.map((p) => `${p.name}: ${money(SUGGESTED_XAF[p.id][0], 'XAF')} a month or ${money(SUGGESTED_XAF[p.id][1], 'XAF')} a year`).join('. ')}. Before VAT.</small></span>
      <button type="button" className="btn btn-ghost btn-sm" onClick={() => { if (window.confirm('Show these prices on the website now, in FCFA? You can change them any time.')) void run(save, 'Prices saved. They are on the website now.'); }}>Use these prices</button>
    </div>
  );
}
