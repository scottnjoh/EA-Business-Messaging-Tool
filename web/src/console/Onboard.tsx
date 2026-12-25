import { useEffect, useRef, useState, type FormEvent } from 'react';
import { channelName, type ConsoleOverview, type NewClient, type Onboarded } from '../lib/consoleClients';
import { day, errText, money, plural } from '../lib/format';
import { Icon } from '../ui/Icon';
import { clientsApi } from './api';
import { PaymentFields, readPayment } from './Clients';
import type { Go } from './Console';

const STEPS = ['Company', 'Plan', 'People', 'Channels', 'Check'];
const SIZES = ['1-10', '11-50', '51-200', '201-500', 'More than 500'];
const IDEAS = ['sales', 'projects', 'finance', 'support', 'human-resources'];
const MAX_COLLEAGUES = 20;
const isEmail = (s: string) => /^[^\s@<>"',;]+@[^\s@<>"',;]+\.[^\s@<>"',;]{2,}$/.test(s);

/** Brings a new client on board: five short steps, then everything is made in one go and the invitations go out. */
export function OnboardPage({ o, go, onDone }: { o: ConsoleOverview; go: Go; onDone(): Promise<void> }) {
  const [step, setStep] = useState(0);
  const [f, setF] = useState({ name: '', country: '', size: SIZES[0], paid: false, trialDays: String(o.settings.trialDays), plan: o.plans[0]?.id ?? '', people: '', months: '1', amount: '', reference: '', adminName: '', adminEmail: '', colleagues: '', channels: [] as string[], own: '' });
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [made, setMade] = useState<Onboarded | null>(null);
  const head = useRef<HTMLHeadingElement>(null);
  const first = useRef(true);
  useEffect(() => {
    if (first.current) first.current = false;
    else head.current?.focus();
  }, [step, made]);
  const set = (x: Partial<typeof f>) => { setErr(null); setF((v) => ({ ...v, ...x })); };

  const plan = o.plans.find((p) => p.id === f.plan);
  const colleagues = [...new Set(f.colleagues.split(/[\s,;<>]+/).filter(Boolean).map((x) => x.toLowerCase()))].filter((x) => x !== f.adminEmail.trim().toLowerCase());
  const total = 1 + colleagues.length;
  const room = f.paid ? Number(f.people) || null : Math.min(plan?.maxPeople ?? Infinity, o.settings.trialPeople);
  const payment = f.paid ? readPayment(f, 1, plan) : null;

  /** What is wrong with a step, or null. */
  const problem = (s: number): string | null => {
    if (s === 0) {
      const name = f.name.trim();
      if (name.length < 2) return 'Enter the company’s name.';
      if (/:\/\/|www\.|[<>@/\\]/i.test(name)) return 'Use the company’s name only, without a web address.';
      if (o.clients.some((c) => c.name.toLowerCase() === name.toLowerCase())) return `There is already a client called ${name}.`;
    }
    if (s === 1) {
      if (!plan) return 'Choose a plan.';
      if (typeof payment === 'string') return payment;
      const d = Number(f.trialDays);
      if (!f.paid && !(f.trialDays.trim() !== '' && Number.isInteger(d) && d >= 1 && d <= 365)) return 'Enter the free trial in days, 1 to 365.';
    }
    if (s === 2) {
      if (!f.adminName.trim()) return 'Enter the admin’s name.';
      if (!isEmail(f.adminEmail.trim())) return 'Enter the admin’s email address.';
      const bad = colleagues.find((e) => !isEmail(e));
      if (bad) return `“${bad}” is not an email address.`;
      if (colleagues.length > MAX_COLLEAGUES) return `Add up to ${MAX_COLLEAGUES} colleagues here. The admin can invite the rest.`;
      if (room && total > room) return `That is ${plural(total, 'person', 'people')}, and ${f.paid ? 'they paid for' : 'the free trial covers'} ${room}.`;
    }
    return null;
  };
  const next = async (e: FormEvent) => {
    e.preventDefault();
    const wrong = problem(step);
    if (wrong) return setErr(wrong);
    if (step < STEPS.length - 1) return setStep(step + 1);
    const n: NewClient = {
      name: f.name.trim(), country: f.country.trim(), size: f.size === 'More than 500' ? '500+' : f.size, plan: f.plan,
      ...(payment && typeof payment !== 'string' ? { payment: { ...payment, reference: f.reference.trim() } } : { trialDays: Number(f.trialDays) }),
      admin: { name: f.adminName.trim(), email: f.adminEmail.trim() }, colleagues, channels: f.channels,
    };
    setBusy(true);
    try {
      setMade(await clientsApi.onboard(n));
      await onDone();
    } catch (x) {
      setErr(errText(x));
    } finally {
      setBusy(false);
    }
  };

  if (made) {
    const failed = made.emails.filter((m) => !m.sent);
    return (
      <section className="con-wiz panel" aria-label="Client is ready">
        <h1 ref={head} tabIndex={-1}>{made.name} is ready</h1>
        <p className="set-p">{failed.length ? 'The client is set up, but not every email went out:' : 'The invitations are on their way:'}</p>
        <ul className="con-steps">{made.emails.map((m) => <li key={m.email} className={m.sent ? 'done' : 'bad'}><Icon name={m.sent ? 'check' : 'alert'} size={15} /><span>{m.email}{m.sent ? '' : ': not sent'}</span></li>)}</ul>
        {failed.length ? <p className="set-p">You can send an invitation again from the client’s page.</p> : null}
        <h2>What happens now</h2>
        <ol className="con-now"><li>Each person opens the email and chooses a password.</li><li>They use EA Meet in the browser, or download the Windows app from Settings.</li><li>The client’s page shows who has signed in and which first steps are done.</li></ol>
        <div className="set-btns"><button type="button" className="btn btn-primary" onClick={() => go('client', made.companyId)}>Open {made.name}</button><button type="button" className="btn btn-ghost" onClick={() => go('clients')}>All clients</button></div>
      </section>
    );
  }
  const pick = (c: string) => set({ channels: f.channels.includes(c) ? f.channels.filter((x) => x !== c) : [...f.channels, c] });
  const addOwn = () => { const c = channelName(f.own); if (c && c !== 'general' && !f.channels.includes(c) && f.channels.length < 9) set({ channels: [...f.channels, c], own: '' }); else set({ own: '' }); };
  return (
    <>
      <button type="button" className="con-back" onClick={() => go('clients')}><Icon name="left" size={15} />All clients</button>
      <form className="con-wiz panel" onSubmit={(e) => void next(e)} noValidate aria-label="New client">
        <ol className="su-steps">{STEPS.map((s, i) => <li key={s} className={i < step ? 'done' : i === step ? 'on' : ''} aria-current={i === step ? 'step' : undefined}><span aria-hidden="true">{i < step ? <Icon name="check" size={13} /> : i + 1}</span>{s}</li>)}</ol>
        <h1 ref={head} tabIndex={-1}>{['Which company is it?', 'What do they start with?', 'Who should get in?', 'Which channels do they need?', 'Is everything right?'][step]}</h1>
        <div className="of">
          {step === 0 ? <>
            <label>Company name<input autoFocus maxLength={60} value={f.name} onChange={(e) => set({ name: e.target.value })} /></label>
            <div className="of-r">
              <label>Country<input maxLength={60} autoComplete="off" value={f.country} onChange={(e) => set({ country: e.target.value })} /></label>
              <label>People working there<select value={f.size} onChange={(e) => set({ size: e.target.value })}>{SIZES.map((s) => <option key={s}>{s}</option>)}</select></label>
            </div>
          </> : null}
          {step === 1 ? <>
            <label className="ck"><input type="radio" name="how" checked={!f.paid} onChange={() => set({ paid: false })} />A free trial</label>
            <label className="ck"><input type="radio" name="how" checked={f.paid} onChange={() => set({ paid: true })} />They have already paid</label>
            {f.paid ? <PaymentFields f={f} set={set} plans={o.plans} currency={o.settings.currency} /> : (
              <div className="of-r">
                <label>Plan after the trial<select value={f.plan} onChange={(e) => set({ plan: e.target.value })}>{o.plans.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
                <label>Free trial, days<input inputMode="numeric" value={f.trialDays} onChange={(e) => set({ trialDays: e.target.value })} /></label>
              </div>
            )}
            {plan ? <p className="set-p">{plan.name}: {plan.maxPeople ? `up to ${plan.maxPeople} people` : 'no limit on people'}, {plan.storageGb} GB for files. {f.paid ? '' : `A free trial covers up to ${room} people.`}</p> : null}
          </> : null}
          {step === 2 ? <>
            <div className="of-r">
              <label>Admin’s name<input maxLength={80} autoComplete="off" value={f.adminName} onChange={(e) => set({ adminName: e.target.value })} /></label>
              <label>Admin’s email<input type="email" autoComplete="off" value={f.adminEmail} onChange={(e) => set({ adminEmail: e.target.value })} /></label>
            </div>
            <p className="set-p">The admin runs the client’s workspace: adding people, channels and paying. You don’t become a member and can’t see its messages.</p>
            <label>Colleagues’ email addresses (optional)<textarea className="area" rows={4} placeholder="One per line, or separated by commas" value={f.colleagues} onChange={(e) => set({ colleagues: e.target.value })} /></label>
          </> : null}
          {step === 3 ? <>
            <p className="set-p">Everyone starts with #general. Add others that suit them, or leave that to the admin.</p>
            <div className="con-chips" role="group" aria-label="Channels">
              {[...new Set([...IDEAS, ...f.channels])].map((c) => <button key={c} type="button" aria-pressed={f.channels.includes(c)} className={f.channels.includes(c) ? 'on' : ''} onClick={() => pick(c)}>{f.channels.includes(c) ? <Icon name="check" size={14} /> : null}#{c}</button>)}
            </div>
            <div className="of-r last"><label className="grow">Another channel<input maxLength={80} value={f.own} onChange={(e) => set({ own: e.target.value })} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addOwn(); } }} /></label><button type="button" className="btn btn-ghost btn-sm" onClick={addOwn}>Add channel</button></div>
          </> : null}
          {step === 4 ? (
            <dl className="con-dl wide">
              <dt>Company</dt><dd>{[f.name.trim(), f.country.trim(), `${f.size} people`].filter(Boolean).join(', ')}</dd>
              <dt>Plan</dt><dd>{plan?.name}, {payment && typeof payment !== 'string' ? `paid ${money(payment.amount, o.settings.currency)} for ${plural(payment.people, 'person', 'people')}, ${plural(payment.months, 'month')}` : `free trial until ${day(new Date(Date.now() + Number(f.trialDays) * 864e5).toISOString())}`}</dd>
              <dt>Admin</dt><dd>{f.adminName.trim()}, {f.adminEmail.trim()}</dd>
              <dt>Colleagues</dt><dd>{colleagues.length ? colleagues.join(', ') : 'None yet'}</dd>
              <dt>Channels</dt><dd>{['general', ...f.channels].map((c) => `#${c}`).join(', ')}</dd>
            </dl>
          ) : null}
        </div>
        {err ? <p className="form-err" role="alert">{err}</p> : null}
        <div className="con-actions">
          {step ? <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => { setErr(null); setStep(step - 1); }}>Back</button> : <span />}
          <button type="submit" className="btn btn-primary" disabled={busy}>{step < 4 ? 'Next' : busy ? 'Setting up…' : `Create and send ${plural(total, 'invitation')}`}</button>
        </div>
      </form>
    </>
  );
}
