import { useCallback, useEffect, useState, type FormEvent } from 'react';
import type { ClientDetail, ConsoleClient, ConsoleOverview } from '../lib/consoleClients';
import { formatBytes } from '../lib/files';
import { day, errText, money, plural } from '../lib/format';
import { TERMS, due, placesFor, priceFor, vatOn } from '../lib/plans';
import type { Order, Plan } from '../lib/types';
import { InvoicePaper } from '../screens/InvoicePaper';
import { Icon } from '../ui/Icon';
import { clientsApi } from './api';
import { Activity } from './Charts';
import type { Go, Run } from './Console';

/** Is it on? (Says nothing about paying: see PayText.) */
export function OnTag({ c }: { c: ConsoleClient }) {
  return c.state === 'suspended' ? <span className="st st-suspended">Deactivated</span> : <span className="st st-active">Active</span>;
}

/** Where a client stands with paying, in words. */
export function payText(c: ConsoleClient): { text: string; bad: boolean } {
  if (c.house) return { text: 'Runs EA Meet', bad: false };
  const d = c.endsAt ? day(c.endsAt) : '';
  if (c.payment === 'paid') return { text: `Paid until ${d}`, bad: false };
  if (c.payment === 'trial') return { text: `Free trial until ${d}`, bad: false };
  return c.payment === 'overdue' ? { text: `Unpaid since ${d}`, bad: true } : { text: `Trial over since ${d}`, bad: true };
}
const lastUsed = (d: string | null) => (d ? day(d) : 'Not in 30 days');

/** Turning a client off or on, with a question first. */
function useSwitch(run: Run) {
  return (c: ConsoleClient) => {
    if (c.state === 'suspended') {
      const unpaid = c.payment === 'overdue' || c.payment === 'trial_over';
      if (!unpaid || window.confirm(`${c.name} has not paid. Activate it anyway?`)) void run(() => clientsApi.act(c.id, 'resume'), `${c.name} is active again. Its admin got an email.`);
    } else if (window.confirm(`Deactivate ${c.name}? Its people can still read, but not send messages, call or share files. Nothing is deleted.`)) {
      void run(() => clientsApi.act(c.id, 'pause'), `${c.name} is deactivated. Its admin got an email.`);
    }
  };
}

const FILTERS: [string, string, (c: ConsoleClient) => boolean][] = [
  ['all', 'All', () => true],
  ['paid', 'Paid', (c) => c.payment === 'paid'],
  ['trial', 'Free trial', (c) => c.payment === 'trial'],
  ['unpaid', 'Unpaid', (c) => c.payment === 'overdue' || c.payment === 'trial_over'],
  ['off', 'Deactivated', (c) => c.state === 'suspended'],
];

export function ClientsPage({ o, run, go }: { o: ConsoleOverview; run: Run; go: Go }) {
  const [f, setF] = useState('all');
  const [q, setQ] = useState('');
  const flip = useSwitch(run);
  const clients = o.clients.filter((c) => !c.house);
  const term = q.trim().toLowerCase();
  const shown = clients.filter(FILTERS.find((x) => x[0] === f)![2]).filter((c) => !term || [c.name, c.contact, c.contactName, c.country].some((x) => x?.toLowerCase().includes(term)));
  return (
    <>
      <div className="con-title"><h1>Clients</h1><button type="button" className="btn btn-primary" onClick={() => go('new')}><Icon name="plus" size={16} />New client</button></div>
      <div className="con-filter">
        <div role="group" aria-label="Show">
          {FILTERS.map(([id, label, test]) => <button key={id} type="button" className={f === id ? 'on' : ''} aria-pressed={f === id} onClick={() => setF(id)}>{label} <span>{clients.filter(test).length}</span></button>)}
        </div>
        <input className="con-input" type="search" aria-label="Search clients" placeholder="Search clients" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      <section className="panel" aria-label="Client list">
        {shown.length ? (
          <div className="tbl"><table>
            <thead><tr><th>Client</th><th>Status</th><th>Payment</th><th className="num">People</th><th className="num">Active, 7 days</th><th className="num">Messages, 30 days</th><th>Last used</th><th><span className="sr-only">Actions</span></th></tr></thead>
            <tbody>{shown.map((c) => {
              const pay = payText(c);
              return (
                <tr key={c.id}>
                  <td><button type="button" className="con-linkbtn" onClick={() => go('client', c.id)}>{c.name}</button><small>{c.contactName ?? c.contact}</small></td>
                  <td><OnTag c={c} /></td>
                  <td className={pay.bad ? 'con-bad' : ''}>{pay.text}{c.openOrder ? <small>{c.openOrder.clientReference ? `Says it has paid ${c.openOrder.number}` : `Order ${c.openOrder.number} waiting`}</small> : null}</td>
                  <td className="num">{c.people}{c.peopleLimit === null ? '' : ` of ${c.peopleLimit}`}</td>
                  <td className="num">{c.active7}</td>
                  <td className="num">{c.messages30.toLocaleString('en')}</td>
                  <td>{lastUsed(c.lastDay)}</td>
                  <td className="acts"><button type="button" className="btn btn-ghost btn-sm" aria-label={`${c.state === 'suspended' ? 'Activate' : 'Deactivate'} ${c.name}`} onClick={() => flip(c)}>{c.state === 'suspended' ? 'Activate' : 'Deactivate'}</button></td>
                </tr>
              );
            })}</tbody>
          </table></div>
        ) : <p className="set-p">{clients.length ? 'No client matches.' : 'No clients yet. Bring the first one on board with “New client”, or let companies register on the website.'}</p>}
      </section>
    </>
  );
}

const SETUP: [keyof ConsoleClient['setup'], string][] = [
  ['adminIn', 'The admin has signed in'], ['invited', 'Colleagues are invited'], ['teamIn', 'A colleague has signed in'], ['message', 'First message sent'], ['call', 'First call made'], ['paid', 'First payment received'],
];

export function ClientPage({ c, o, run, go }: { c: ConsoleClient; o: ConsoleOverview; run: Run; go: Go }) {
  const [d, setD] = useState<ClientDetail | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [paying, setPaying] = useState(false);
  const flip = useSwitch(run);
  const load = useCallback(() => { clientsApi.client(c.id).then(setD, (e) => setErr(errText(e))); }, [c.id]);
  useEffect(load, [load, c]); // "c" is new after every change, so the lists here follow
  const pay = payText(c);
  const left = SETUP.filter(([k]) => !c.setup[k]).length;
  return (
    <>
      <button type="button" className="con-back" onClick={() => go('clients')}><Icon name="left" size={15} />All clients</button>
      <div className="con-title">
        <div><h1>{c.name}</h1><p className="con-sub">{[c.contactName, c.contact, c.country, c.size ? `${c.size} people` : null, `with EA Meet since ${day(c.createdAt)}`].filter(Boolean).join(', ')}</p></div>
        <div className="con-btns">
          <button type="button" className={`btn ${c.state === 'suspended' ? 'btn-primary' : 'btn-ghost'}`} onClick={() => flip(c)}>{c.state === 'suspended' ? 'Activate' : 'Deactivate'}</button>
        </div>
      </div>
      {err ? <div className="con-note bad" role="alert">{err}</div> : null}

      <div className="con-two">
        <section className="panel" aria-label="Plan and payment">
          <h2>Plan and payment</h2>
          <p className="plan-now"><b>{c.plan ?? 'No plan'}</b><OnTag c={c} /></p>
          <p className={pay.bad ? 'con-bad' : 'set-p'}>{pay.text}.{c.state === 'suspended' ? (c.pauseReason === 'unpaid' ? ' Deactivated because it hasn’t paid: it starts again when you record a payment.' : ' Deactivated by you: a payment alone does not start it again.') : ''}</p>
          <div className="usage"><span>People</span><b>{c.people}{c.peopleLimit === null ? '' : ` of ${c.peopleLimit}`}</b></div>
          <div className="usage"><span>Files</span><b>{formatBytes(c.storageUsed)}{c.storageGb === null ? ', no limit' : ` of ${c.storageGb} GB`}</b></div>
          {typeof d?.bucket === 'string' ? <div className="usage"><span>Own bucket at Wasabi</span><b>{d.bucket || 'Made with the first file'}</b></div> : null}
          {d && !c.house && c.payment !== 'paid' ? <TrialPlaces key={String(d.trialPeople)} c={c} own={d.trialPeople ?? null} usual={o.settings.trialPeople} run={run} /> : null}
          {c.openOrder ? <OpenOrder o={c.openOrder} name={c.name} run={run} /> : null}
          {paying ? <PaymentForm c={c} plans={o.plans} currency={o.settings.currency} vatRate={o.settings.vatRate} run={run} onClose={() => setPaying(false)} /> : (
            <div className="set-btns">
              <button type="button" className="btn btn-primary btn-sm" onClick={() => setPaying(true)}>Record a payment</button>
            </div>
          )}
        </section>
        <section className="panel" aria-label="Getting started">
          <h2>Getting started</h2>
          <p className="set-p">{left ? `${SETUP.length - left} of ${SETUP.length} steps done.` : 'All steps are done.'}</p>
          <ul className="con-steps">{SETUP.map(([k, t]) => <li key={k} className={c.setup[k] ? 'done' : ''}><Icon name={c.setup[k] ? 'check' : 'clock'} size={15} /><span>{t}</span><span className="sr-only">{c.setup[k] ? ' (done)' : ' (not yet)'}</span></li>)}</ul>
        </section>
      </div>

      {d ? (
        <>
          <section className="panel" aria-label="Activity"><h2>Activity in the last 30 days</h2><Activity days={d.days} /></section>
          <section className="panel" aria-label="People">
            <h2>People, {d.people.length}</h2>
            <div className="tbl"><table>
              <thead><tr><th>Name</th><th>Email</th><th>Role</th><th>Last used</th><th><span className="sr-only">Actions</span></th></tr></thead>
              <tbody>{d.people.map((p) => (
                <tr key={p.id}><td><b>{p.name}</b></td><td>{p.email}</td><td>{p.admin ? 'Admin' : 'Member'}</td><td>{!p.joined ? 'Invited, not signed in yet' : p.lastDay ? day(p.lastDay) : 'Not lately'}</td>
                  <td className="acts">{!p.joined ? <button type="button" className="btn btn-ghost btn-sm" onClick={() => void run(() => clientsApi.resend(c.id, p.id), `A new invitation is on its way to ${p.email}.`)}>Send invitation again</button> : null}</td></tr>
              ))}</tbody>
            </table></div>
          </section>
          <div className="con-two">
            <section className="panel" aria-label="Orders and payments"><h2>Orders and payments</h2>{d.orders.length ? <OrderList list={d.orders} /> : <p className="set-p">None yet.</p>}</section>
            <Notes c={c} run={run} />
          </div>
        </>
      ) : !err ? <p role="status">Loading…</p> : null}
    </>
  );
}

/** How many people one client may have during its free trial. */
function TrialPlaces({ c, own, usual, run }: { c: ConsoleClient; own: number | null; usual: number; run: Run }) {
  const [n, setN] = useState(String(own ?? usual));
  const [err, setErr] = useState<string | null>(null);
  const save = (people: number | null) => void run(() => clientsApi.places(c.id, people), `${c.name} can have ${plural(people ?? usual, 'person', 'people')} in its free trial.`);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const p = Number(n);
    if (!Number.isInteger(p) || p < 1) return setErr('Enter a whole number, at least 1.');
    setErr(null);
    save(p === usual ? null : p);
  };
  return (
    <form className="of con-places" onSubmit={submit} noValidate>
      <div className="of-r last">
        <label>People allowed in the free trial<input inputMode="numeric" value={n} onChange={(e) => setN(e.target.value)} /></label>
        <button type="submit" className="btn btn-ghost btn-sm">Save</button>
        {own !== null ? <button type="button" className="con-linkbtn" onClick={() => save(null)}>Back to the usual {usual}</button> : null}
      </div>
      <p className="set-p">{c.people > Number(n) && Number(n) > 0 ? `${plural(c.people, 'person', 'people')} already there: nobody is removed, but nobody new can join.` : 'Only for this client. A payment replaces it with the places paid for.'}</p>
      {err ? <p className="form-err" role="alert">{err}</p> : null}
    </form>
  );
}

function OrderList({ list }: { list: Order[] }) {
  const [shown, setShown] = useState<string | null>(null);
  const inv = list.find((x) => x.id === shown);
  const say = { open: 'Waiting for payment', paid: 'Paid', cancelled: 'Cancelled' };
  return (
    <>
    <div className="tbl"><table>
      <thead><tr><th>Order</th><th>For</th><th className="num">Amount</th><th>Status</th></tr></thead>
      <tbody>{list.map((x) => (
        <tr key={x.id}><td>{x.seller && x.status !== 'cancelled' ? <button type="button" className="con-linkbtn" aria-expanded={x.id === shown} onClick={() => setShown(x.id === shown ? null : x.id)}>{x.invoiceNumber ?? x.number}</button> : <b>{x.number}</b>}<small>{day(x.createdAt)}</small></td><td>{x.plan}<small>{plural(x.people, 'person', 'people')}, {plural(x.months, 'month')}</small></td><td className="num">{money(due(x), x.currency)}</td>
          <td>{say[x.status]}<small>{[x.reference, x.paidUntil ? `until ${day(x.paidUntil)}` : null].filter(Boolean).join(', ')}</small></td></tr>
      ))}</tbody>
    </table></div>
    {inv ? <><InvoicePaper o={inv} /><button type="button" className="btn btn-ghost btn-sm no-print" onClick={() => window.print()}>Print or save as PDF</button></> : null}
    </>
  );
}

/** An order the client placed: press the button when the money is there. */
export function OpenOrder({ o, name, run }: { o: Order; name: string; run: Run }) {
  const [ref, setRef] = useState(o.clientReference ?? '');
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (window.confirm(`Has ${money(due(o), o.currency)} from ${name} really arrived? Their plan starts now.`)) void run(() => clientsApi.paid(o.id, ref), `${name} is paid. They got ${o.seller ? 'the final invoice' : 'a receipt'} by email.`);
  };
  const missing = () => {
    if (window.confirm(`Tell ${name} that you can’t find the payment ${o.clientReference}? They get an email and can enter the reference again.`)) void run(() => clientsApi.notFound(o.id), `${name} was asked to check the reference.`);
  };
  return (
    <form className="set-row wait" onSubmit={submit}>
      <span><b>{name}: {money(due(o), o.currency)}</b><small>{o.number}, {o.plan}, {plural(o.people, 'person', 'people')}, {plural(o.months, 'month')}, ordered {day(o.createdAt)}</small>{o.clientReference ? <small className="says">Says it has paid{o.clientPaidFrom ? ` from ${o.clientPaidFrom}` : ''}. Reference: <b>{o.clientReference}</b></small> : null}</span>
      <input className="mini" aria-label={`Payment reference for ${o.number}`} placeholder="Payment reference" maxLength={120} value={ref} onChange={(e) => setRef(e.target.value)} />
      <button type="submit" className="btn btn-primary btn-sm">Payment received</button>
      {o.clientReference ? <button type="button" className="btn btn-ghost btn-sm" onClick={missing}>Not found</button> : null}
    </form>
  );
}

/** The amount in words a person would check: what the numbers mean, or what is wrong with them. */
export function readPayment(f: { people: string; months: string; amount: string }, atLeast: number, plan: Plan | undefined): string | { people: number; months: number; amount: number } {
  // A plan with one fixed price opens all its places; the others need the number of people.
  const asked = Number(f.people);
  const fixed = plan && !plan.minPeople && plan.maxPeople !== null;
  const [people, months, amount] = [fixed ? plan.maxPeople! : plan && asked >= 1 ? placesFor({ ...plan, maxPeople: null }, asked) : asked, Number(f.months), Number(f.amount.replace(/[\s,]/g, ''))];
  if (!Number.isInteger(people) || people < 1) return 'Enter how many people they paid for.';
  if (people < atLeast) return `They have ${plural(atLeast, 'person', 'people')} already. ${fixed ? `${plan.name} is for up to ${plan.maxPeople}: choose a bigger plan.` : 'Enter at least that many.'}`;
  if (plan?.maxPeople && people > plan.maxPeople) return `${plan.name} is for up to ${plan.maxPeople} people: choose a bigger plan.`;
  if (f.amount.trim() === '' || !(amount >= 0)) return 'Enter the amount received as a number.';
  return { people, months, amount };
}

export function PaymentFields({ f, set, plans, currency, vatRate = 0, pickSize = true }: { pickSize?: boolean; vatRate?: number; f: { plan: string; people: string; months: string; amount: string; reference: string }; set(x: Partial<typeof f>): void; plans: Plan[]; currency: string }) {
  const plan = plans.find((p) => p.id === f.plan);
  const [n, m] = [Number(f.people), Number(f.months)];
  const net = plan && (n >= 1 || !plan.minPeople) ? priceFor(plan, n, m) : null;
  return (
    <><div className="of-r">
      {pickSize ? <label>Plan<select value={f.plan} onChange={(e) => set({ plan: e.target.value })}>{plans.map((p) => <option key={p.id} value={p.id}>{p.name} ({p.maxPeople ? `up to ${p.maxPeople}` : 'no limit'})</option>)}</select></label> : null}
      {plan && (plan.maxPeople === null || plan.minPeople) ? <label>People<input inputMode="numeric" value={f.people} onChange={(e) => set({ people: e.target.value })} /></label> : null}
      <label>For<select value={f.months} onChange={(e) => set({ months: e.target.value })}>{TERMS.map((m) => <option key={m} value={m}>{plural(m, 'month')}</option>)}</select></label>
      <label>Amount received ({currency})<input inputMode="decimal" value={f.amount} onChange={(e) => set({ amount: e.target.value })} /></label>
      <label>Payment reference<input maxLength={120} placeholder="Optional" value={f.reference} onChange={(e) => set({ reference: e.target.value })} /></label>
    </div>
    {net !== null ? <p className="set-p">{`At today’s prices this is ${money(net + vatOn(net, vatRate, currency), currency)}${vatRate ? ', with VAT' : ''}.`}</p> : null}</>
  );
}

function PaymentForm({ c, plans, currency, vatRate, run, onClose }: { c: ConsoleClient; plans: Plan[]; currency: string; vatRate?: number; run: Run; onClose(): void }) {
  const [f, setF] = useState({ plan: c.planId ?? plans[0]?.id ?? '', people: c.payment === 'paid' ? String(Math.max(c.people, c.peopleLimit ?? 1)) : '', months: '1', amount: '', reference: '' });
  const [err, setErr] = useState<string | null>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const p = readPayment(f, c.people, plans.find((x) => x.id === f.plan));
    if (typeof p === 'string') return setErr(p);
    setErr(null);
    if (await run(() => clientsApi.payment(c.id, { ...p, plan: f.plan, reference: f.reference }), `Payment recorded. ${c.name} got a receipt by email.`)) onClose();
  };
  return (
    <form className="of con-payf" onSubmit={(e) => void submit(e)} noValidate aria-label="Record a payment">
      <PaymentFields f={f} set={(x) => { setErr(null); setF({ ...f, ...x }); }} plans={plans} currency={currency} vatRate={vatRate} />
      {err ? <p className="form-err" role="alert">{err}</p> : null}
      <div className="set-btns"><button type="submit" className="btn btn-primary btn-sm">Save payment</button><button type="button" className="btn btn-ghost btn-sm" onClick={onClose}>Cancel</button></div>
    </form>
  );
}

function Notes({ c, run }: { c: ConsoleClient; run: Run }) {
  const [t, setT] = useState(c.notes);
  return (
    <section className="panel" aria-label="Your notes">
      <h2>Your notes</h2>
      <form className="of" onSubmit={(e) => { e.preventDefault(); void run(() => clientsApi.notes(c.id, t), 'Notes saved.'); }}>
        <textarea className="area" rows={5} maxLength={2000} aria-label={`Notes about ${c.name}`} placeholder="Only you see these" value={t} onChange={(e) => setT(e.target.value)} />
        <button type="submit" className="btn btn-ghost btn-sm" disabled={t === c.notes}>Save notes</button>
      </form>
    </section>
  );
}
