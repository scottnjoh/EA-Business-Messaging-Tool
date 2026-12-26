import { BrandMark } from './BrandMark';
import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '../lib/auth';
import { backend } from '../lib/backend';
import { formatBytes } from '../lib/files';
import { day, decimal, errText, money, plural } from '../lib/format';
import type { Billing, CompanyOverview, CompanyState, Order } from '../lib/types';
import { Icon } from '../ui/Icon';
import { HowToPay, ReportPayment } from './InvoicePaper';
import { InvitePeople } from './InvitePeople';
import { DomainJoin } from './site/SignUp';
import { due, placesFor, priceFor, vatOn, yearSaves } from '../lib/plans';
import { SizePicker, sizeFor } from './SizePicker';
import { useSite, useTitle } from './site/SiteLayout';

/** The plain frame of the two management pages (Company and billing, Platform). */
export function ManageLayout({ title, sub, children }: { title: string; sub?: ReactNode; children: ReactNode }) {
  useTitle(`${title} · EA Meet`);
  return (
    <div className="site manage">
      <header className="site-top"><div className="site-in">
        <Link to="/app" className="site-brand" aria-label="Open EA Meet"><BrandMark />EA Meet</Link>
        <Link to="/app" className="btn btn-ghost btn-sm" style={{ marginLeft: 'auto' }}><Icon name="left" size={15} />Back to EA Meet</Link>
      </div></header>
      <main className="site-in"><h1>{title}</h1>{sub ? <p className="manage-sub">{sub}</p> : null}{children}</main>
    </div>
  );
}

export function Panel({ title, children, className = '' }: { title: string; children: ReactNode; className?: string }) {
  return <section className={`panel ${className}`} aria-label={title}><h2>{title}</h2>{children}</section>;
}

export function StateTag({ state }: { state: CompanyState }) {
  const label = { active: 'Active', trial: 'Free trial', ended: 'Plan ended', suspended: 'Paused' }[state];
  return <span className={`st st-${state}`}>{label}</span>;
}

/** For a company's admins: the plan, paying for it, colleagues and the email domain. */
export function CompanyPage() {
  const { workspace, workspaces, me } = useAuth();
  const ws = workspace?.myRole === 'admin' ? workspace : (workspaces?.find((w) => w.myRole === 'admin') ?? null);
  const [c, setC] = useState<CompanyOverview | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const load = useCallback(() => {
    if (ws) backend.companies.overview(ws.id).then(setC, (e) => setErr(errText(e)));
  }, [ws]);
  useEffect(load, [load]);

  if (workspaces && !ws) {
    return <ManageLayout title="Company and billing"><Panel title="For admins"><p className="set-p">Only your company’s admins can see its plan and orders. {workspaces.length ? 'Ask one of them.' : <Link className="link" to="/signup">Register your company</Link>}</p></Panel></ManageLayout>;
  }
  if (!ws || !c) return <ManageLayout title="Company and billing">{err ? <p className="form-err" role="alert">{err}</p> : <p role="status">Loading…</p>}</ManageLayout>;
  const open = c.orders.find((o) => o.status === 'open');

  return (
    <ManageLayout title={c.name} sub="Company and billing">
      <div className="manage-g">
        <Panel title="Plan">
          {c.house ? (
            <>
              <p className="set-p">This company runs EA Meet, so it has no plan, limits or bills.</p>
              {me?.owner ? <Link to="/platform" className="btn btn-primary btn-sm">Open the Platform page</Link> : null}
            </>
          ) : <PlanStatus c={c} />}
        </Panel>
        {!c.house ? (
          <Panel title={open ? 'Waiting for your payment' : c.state === 'active' ? 'Renew or change' : 'Choose your plan'}>
            {open ? <OpenOrder o={open} c={c} wsId={ws.id} onChange={load} /> : <OrderForm c={c} wsId={ws.id} onDone={load} />}
          </Panel>
        ) : null}
        <Panel title="Add colleagues">
          <InvitePeople workspaceId={ws.id} onDone={load} />
          <DomainJoin workspaceId={ws.id} onChange={load} />
        </Panel>
        {!c.house ? <Panel title="Orders" className="wide">{c.orders.length ? <Orders list={c.orders} /> : <p className="set-p">No orders yet.</p>}</Panel> : null}
      </div>
    </ManageLayout>
  );
}

function PlanStatus({ c }: { c: CompanyOverview }) {
  const site = useSite();
  const plan = site && site !== 'error' ? site.plans.find((p) => p.id === c.planId)?.name : null;
  return (
    <>
      <p className="plan-now"><b>{plan ?? c.planId}</b> <StateTag state={c.state} /></p>
      <p className="set-p">
        {c.state === 'trial' && c.trialEndsAt ? `Your free trial ends on ${day(c.trialEndsAt)}.`
          : c.state === 'active' && c.paidUntil ? `Paid until ${day(c.paidUntil)}.`
            : c.state === 'ended' ? 'You can still read and send messages. To add people and files again, choose a plan.'
              : `Your account is paused: you can read, but not send.${c.contactEmail ? ` Write to ${c.contactEmail}.` : ''}`}
      </p>
      <Meter label="People" value={c.people} max={c.peopleLimit} text={c.peopleLimit === null ? `${c.people}` : `${c.people} of ${c.peopleLimit}`} />
      <Meter label="Files" value={c.storageUsed} max={c.storageGb === null ? null : c.storageGb * 1024 ** 3} text={c.storageGb === null ? `${formatBytes(c.storageUsed)}, no limit` : `${formatBytes(c.storageUsed)} of ${c.storageGb} GB`} />
    </>
  );
}

function Meter({ label, value, max, text }: { label: string; value: number; max: number | null; text: string }) {
  return (
    <div className="usage"><span>{label}</span><b>{text}</b>{max ? <i aria-hidden="true"><i style={{ width: `${Math.min(100, (value / max) * 100)}%` }} /></i> : null}</div>
  );
}

function OrderForm({ c, wsId, onDone }: { c: CompanyOverview; wsId: string; onDone(): void }) {
  const site = useSite();
  const info = site && site !== 'error' ? site : null;
  const plans = info?.plans ?? [];
  const [planId, setPlanId] = useState(c.planId ?? '');
  const nav = useNavigate();
  const [asked] = useSearchParams(); // the number from the registration
  // Renewing starts from the number they paid for last, so that nobody loses places without noticing.
  const [people, setPeople] = useState(String(Math.max(c.people, Number(asked.get('people')) || (c.orders.find((o) => o.status === 'paid')?.people ?? 0))));
  const [bill, setBill] = useState<Billing>({ name: c.billing?.name ?? c.name, address: c.billing?.address ?? '', niu: c.billing?.niu ?? '', rccm: c.billing?.rccm ?? '' });
  const [months, setMonths] = useState(12);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const n = Number(people);
  const valid = Number.isInteger(n) && n > 0;
  const plan = sizeFor(plans, Math.max(valid ? n : 1, c.people), planId) ?? plans[0];
  if (!plan || !info) return <p role="status">Loading…</p>;
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!valid) return setErr('Enter how many people will use EA Meet.');
    if (n < c.people) return setErr(`You already have ${c.people} people.`);
    setBusy(true);
    setErr(null);
    try {
      const o = await backend.companies.order(wsId, { plan: plan.id, people: n, months, ...(c.invoicing ? { billing: bill } : {}) });
      if (o.seller) nav(`/invoice/${o.id}`);
      else onDone();
    } catch (x) {
      setErr(errText(x));
      setBusy(false);
    }
  };
  const places = placesFor(plan, valid ? n : 1);
  const month = priceFor(plan, places);
  const net = month === null ? null : months === 12 ? priceFor(plan, places, true)! : month * months;
  const vat = net === null ? 0 : vatOn(net, info.vatRate, info.currency);
  const field = (k: keyof Billing) => ({ value: bill[k] ?? '', onChange: (e: { target: { value: string } }) => setBill({ ...bill, [k]: e.target.value }) });
  return (
    <form onSubmit={submit} noValidate className="of">
      <div className="of-r">
        <label>How many people?<input type="number" min={1} max={100000} value={people} onChange={(e) => { setPeople(e.target.value); setErr(null); }} /></label>
        <label>Pay for<select value={months} onChange={(e) => setMonths(Number(e.target.value))}>{[1, 3, 6].map((m) => <option key={m} value={m}>{plural(m, 'month')}</option>)}<option value={12}>{yearSaves(plan) ? `1 year, ${yearSaves(plan)}% cheaper` : '1 year'}</option></select></label>
      </div>
      <SizePicker plans={plans} people={Math.max(valid ? n : 1, c.people)} value={plan.id} currency={info.currency} unlimited={info.unlimitedFiles} name="of-plan" yearly={months === 12} onPick={(id) => { setPlanId(id); setErr(null); }} />
      {net === null || month === null ? (
        <p className="set-p">{info.contactEmail ? <>Write to <a className="link" href={`mailto:${info.contactEmail}`}>{info.contactEmail}</a> for the price of {plan.name}.</> : `The price of ${plan.name} isn’t published yet. Your trial works meanwhile.`}</p>
      ) : (
        <>
          {plan.basePeople && n < plan.basePeople ? <p className="set-p">{`The price covers up to ${plan.basePeople} people.`}</p> : null}
          {c.invoicing ? (
            <fieldset className="bill">
              <legend>On the invoice</legend>
              <div className="of-r">
                <label>Company’s legal name<input maxLength={300} autoComplete="organization" {...field('name')} /></label>
                <label>Address<input maxLength={300} autoComplete="street-address" {...field('address')} /></label>
                <label>Taxpayer number, NIU (optional)<input maxLength={60} autoComplete="off" {...field('niu')} /></label>
                <label>Trade register, RCCM (optional)<input maxLength={60} autoComplete="off" {...field('rccm')} /></label>
              </div>
            </fieldset>
          ) : null}
          <dl className="of-sum">
            <div><dt>{months === 12 ? `${plural(places, 'person', 'people')}, 1 year` : `${plural(places, 'person', 'people')}: ${money(month, info.currency)} × ${plural(months, 'month')}`}</dt><dd>{money(net, info.currency)}</dd></div>
            {vat ? <div><dt>{`VAT ${decimal(info.vatRate!)}%`}</dt><dd>{money(vat, info.currency)}</dd></div> : null}
            <div className="of-due"><dt>To pay</dt><dd>{money(net + vat, info.currency)}</dd></div>
          </dl>
          {months === 12 && month * 12 > net ? <p className="set-p">You save {money(month * 12 - net, info.currency)} compared with twelve monthly payments.</p> : null}
          {err ? <p className="form-err" role="alert">{err}</p> : null}
          <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? 'One moment…' : c.invoicing ? 'Get my invoice' : 'Place order'}</button>
          <p className="hint" style={{ margin: '10px 0 0' }}>You see how to pay next, by mobile money or bank. Nothing is charged automatically.</p>
        </>
      )}
    </form>
  );
}

function OpenOrder({ o, c, wsId, onChange }: { o: Order; c: CompanyOverview; wsId: string; onChange(): void }) {
  const [err, setErr] = useState<string | null>(null);
  const cancel = async () => {
    if (!window.confirm(`Cancel order ${o.number}?`)) return;
    try {
      await backend.companies.cancelOrder(wsId, o.id);
      onChange();
    } catch (x) {
      setErr(errText(x));
    }
  };
  return (
    <>
      <p className="of-total"><span>Order {o.number}: {o.plan}, {plural(o.people, 'person', 'people')}, {plural(o.months, 'month')}</span><b>{money(due(o), o.currency)}</b></p>
      {o.seller ? (
        <>
          <p className="set-p">{o.clientReference ? 'We are checking your payment. You get an email when your plan starts.' : 'Your invoice is ready. Pay it, then enter the reference of the payment there.'}</p>
          <Link to={`/invoice/${o.id}`} className="btn btn-primary btn-sm" style={{ margin: '12px 8px 0 0' }}>Open the invoice</Link>
        </>
      ) : (
        <>
          <h3>How to pay</h3>
          <HowToPay o={o} text={c.paymentInstructions} />
          <h3>When you have paid</h3>
          <ReportPayment key={o.clientReference} o={o} onSend={async (ref, from) => { await backend.companies.reportPayment(wsId, o.id, ref, from); onChange(); }} />
        </>
      )}
      {err ? <p className="form-err" role="alert">{err}</p> : null}
      {o.clientReference ? null : <button type="button" className="btn btn-ghost btn-sm" style={{ marginTop: 12 }} onClick={() => void cancel()}>Cancel this order</button>}
    </>
  );
}

function Orders({ list }: { list: Order[] }) {
  const status = { open: 'Waiting for payment', paid: 'Paid', cancelled: 'Cancelled' };
  return (
    <div className="tbl"><table>
      <thead><tr><th>Order</th><th>Date</th><th>For</th><th className="num">Amount</th><th>Status</th></tr></thead>
      <tbody>{list.map((o) => (
        <tr key={o.id}><td>{o.seller && o.status !== 'cancelled' ? <Link className="link" to={`/invoice/${o.id}`}>{o.invoiceNumber ?? o.number}</Link> : o.number}</td><td>{day(o.createdAt)}</td><td>{o.plan}, {plural(o.people, 'person', 'people')}, {plural(o.months, 'month')}</td><td className="num">{money(due(o), o.currency)}</td>
          <td>{status[o.status]}{o.paidUntil ? ` (until ${day(o.paidUntil)})` : ''}</td></tr>
      ))}</tbody>
    </table></div>
  );
}

/** In the sidebar, for admins: the trial is running out, or the plan has ended. Everyone sees a pause. */
export function PlanNotice() {
  const { workspace } = useAuth();
  const [now] = useState(() => Date.now());
  const c = workspace?.company;
  if (!workspace || !c || c.house || c.state === 'active') return null;
  if (workspace.myRole !== 'admin' && c.state !== 'suspended') return null;
  const left = c.trialEndsAt ? Math.max(1, Math.ceil((new Date(c.trialEndsAt).getTime() - now) / 864e5)) : 0;
  return (
    <section className="getapp" aria-label="Your plan">
      <div className="getapp-t">{c.state === 'trial' ? `Free trial: ${plural(left, 'day')} left` : c.state === 'ended' ? 'Your plan has ended' : 'Your account is paused'}</div>
      <small>{c.state === 'trial' ? 'Choose a plan any time to keep going.' : c.state === 'ended' ? 'Nobody can add people or files until you choose a plan.' : 'You can read messages, but not send them.'}</small>
      {workspace.myRole === 'admin' ? <Link to="/company" className="getapp-btn">Company and billing</Link> : null}
    </section>
  );
}
