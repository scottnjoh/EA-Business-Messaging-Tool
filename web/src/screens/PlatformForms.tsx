import { useState, type FormEvent } from 'react';
import type { Plan, PlatformSettings } from '../lib/types';

/** Prices, trial and payment details: on the Platform page in the app, and in the console. */

export function PlanForm({ plan, currency, onSave }: { plan: Plan; currency: string; onSave(p: Plan): Promise<void> }) {
  const [f, setF] = useState({ name: plan.name, summary: plan.summary, price: plan.priceMonth === null ? '' : String(plan.priceMonth), year: plan.priceYear == null ? '' : String(plan.priceYear), people: plan.maxPeople === null ? '' : String(plan.maxPeople), storage: String(plan.storageGb), listed: plan.listed !== false });
  const [err, setErr] = useState<string | null>(null);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => { setErr(null); setF({ ...f, [k]: e.target.value }); };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const price = f.price.trim() === '' ? null : Number(f.price);
    const year = f.year.trim() === '' ? null : Number(f.year);
    const people = f.people.trim() === '' ? null : Number(f.people);
    const storage = Number(f.storage);
    if (!f.name.trim()) return setErr('Give the plan a name.');
    if (price !== null && !(price >= 0)) return setErr('Enter the price as a number, or leave it empty.');
    if (year !== null && !(year >= 0)) return setErr('Enter the price a year as a number, or leave it empty.');
    if (year !== null && price === null) return setErr('Enter the price a month too.');
    if (year !== null && price !== null && year > price * 12) return setErr('A year can’t cost more than twelve months.');
    if (people !== null && !(Number.isInteger(people) && people > 0)) return setErr('Enter the most people as a whole number, or leave it empty for no limit.');
    if (!(Number.isInteger(storage) && storage > 0)) return setErr('Enter the storage in whole GB.');
    void onSave({ ...plan, id: plan.id, name: f.name.trim(), summary: f.summary.trim(), priceMonth: price, priceYear: year, maxPeople: people, storageGb: storage, listed: f.listed });
  };
  return (
    <form className="of planf" onSubmit={submit} noValidate aria-label={`${plan.name} plan`}>
      <div className="of-r">
        <label>Name<input value={f.name} maxLength={40} onChange={set('name')} /></label>
        <label>Price a month, whole company ({currency})<input inputMode="decimal" placeholder="Not set" value={f.price} onChange={set('price')} /></label>
        <label>Price a year, paid at once ({currency})<input inputMode="decimal" placeholder="12 × the month" value={f.year} onChange={set('year')} /></label>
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

export function SettingsForm({ settings, onSave }: { settings: PlatformSettings; onSave(s: PlatformSettings): Promise<void> }) {
  const [s, setS] = useState(settings);
  const [trial, setTrial] = useState({ days: String(settings.trialDays), people: String(settings.trialPeople), gb: String(settings.trialGb) });
  const [err, setErr] = useState<string | null>(null);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const [days, people, gb] = [Number(trial.days), Number(trial.people), Number(trial.gb)];
    if (!/^[a-z]{3}$/i.test(s.currency.trim())) return setErr('Enter the currency as three letters, for example USD or XAF.');
    if (!(Number.isInteger(days) && days >= 0 && days <= 15)) return setErr('Enter the trial in days, 0 to 15.');
    if (!(Number.isInteger(people) && people > 0) || !(Number.isInteger(gb) && gb > 0)) return setErr('Enter the trial’s people and GB as whole numbers.');
    setErr(null);
    void onSave({ ...s, trialDays: days, trialPeople: people, trialGb: gb });
  };
  return (
    <form className="of" onSubmit={submit} noValidate>
      <div className="of-r">
        <label>Currency<input value={s.currency} maxLength={3} onChange={(e) => setS({ ...s, currency: e.target.value.toUpperCase() })} /></label>
        <label>Free trial, days (15 at most)<input inputMode="numeric" value={trial.days} onChange={(e) => setTrial({ ...trial, days: e.target.value })} /></label>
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
