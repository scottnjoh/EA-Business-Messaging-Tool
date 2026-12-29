import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../../lib/auth';
import { backend } from '../../lib/backend';
import { DEMO_SIGN_IN_CODE } from '../../lib/demoBackend';
import { errText, plural } from '../../lib/format';
import { fewest, fitPlan, placesFor, planPrice } from '../../lib/plans';
import { validateEmail, validateName, validateNewPassword } from '../../lib/validation';
import { PasswordHelp, ShowHide } from '../../ui/PasswordHelp';
import { PeopleStepper } from '../../ui/PeopleStepper';
import { Icon } from '../../ui/Icon';
import { Field } from '../AuthLayout';
import { DownloadStep } from '../GetApp';
import { InvitePeople } from '../InvitePeople';
import { LegalLine } from './Legal';
import { SiteLayout, useContact, useSite, useTitle } from './SiteLayout';

const STEPS = ['Your email', 'Your account', 'Your company', 'Your team'];

/** Registering a company: confirm your email, choose a password, name the company, invite people. */
export function SignUp() {
  useTitle('Register your company · EA Meet');
  const { session } = useAuth();
  const site = useSite();
  const contact = useContact();
  const [created, setCreated] = useState<Made | null>(null);

  const stage = created ? 3 : !session ? 0 : session.needsPassword ? 1 : 2;
  useEffect(() => { document.querySelector('.site')?.scrollTo?.(0, 0); }, [stage]); // each step starts at its top

  let step = 0;
  let body: ReactNode;
  if (session === undefined || site === null) body = <p role="status">Loading…</p>;
  else if (created) { step = 3; body = <TeamStep ws={created} />; }
  else if (!session && site !== 'error' && !site.signupOpen) {
    body = (
      <>
        <h1>New companies can’t register right now</h1>
        <p>Write to <a className="link" href={`mailto:${contact}`}>{contact}</a> and we’ll help you.</p>
        <Link to="/login" className="btn btn-ghost">Go to sign in</Link>
      </>
    );
  } else if (!session) body = <EmailStep />;
  else if (session.needsPassword) { step = 1; body = <AccountStep />; }
  else { step = 2; body = <CompanyStep onCreated={setCreated} />; }

  return (
    <SiteLayout>
      <section className="band alt su">
        <div className="site-in">
          <ol className="su-steps" aria-label="Steps">
            {STEPS.map((s, i) => <li key={s} className={i < step ? 'done' : i === step ? 'on' : ''} aria-current={i === step ? 'step' : undefined}><span aria-hidden="true">{i < step ? <Icon name="check" size={13} /> : i + 1}</span>{s}</li>)}
          </ol>
          <div className="su-card">{body}</div>
        </div>
      </section>
    </SiteLayout>
  );
}

function EmailStep() {
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState(false);
  const [code, setCode] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');

  const send = async () => {
    const wrong = validateEmail(email);
    setErr(wrong);
    if (wrong) return;
    setBusy(true);
    try {
      await backend.companies.sendSignUpCode(email);
      setNote(sent ? 'Sent again. Check your spam folder too.' : '');
      setSent(true);
    } catch (x) {
      setErr(errText(x));
    } finally {
      setBusy(false);
    }
  };
  const verify = async (e: FormEvent) => {
    e.preventDefault();
    if (!/^\d{6}$/.test(code)) return setErr('Enter the 6-digit code from the email.');
    setBusy(true);
    setErr(null);
    try {
      await backend.companies.verifySignUpCode(email, code);
    } catch (x) {
      setErr(errText(x));
      setBusy(false);
    }
  };

  if (sent) {
    return (
      <>
        <h1>Check your email</h1>
        <p>We sent a 6-digit code to <b>{email.trim()}</b>. It works for 30 minutes.</p>
        <form onSubmit={verify} noValidate>
          <Field id="su-code" label="Code" icon="lock" value={code} onChange={(v) => { setCode(v.replace(/\D/g, '').slice(0, 6)); setErr(null); }} autoComplete="one-time-code" inputMode="numeric" error={err} autoFocus />
          <button type="submit" className="btn btn-primary btn-block" disabled={busy}>{busy ? 'Checking…' : 'Continue'}</button>
        </form>
        <p className="hint su-hint" role="status">
          {note || <>No email? <button type="button" className="link" onClick={() => void send()}>Send it again</button> or <button type="button" className="link" onClick={() => { setSent(false); setErr(null); setCode(''); }}>use another address</button></>}
        </p>
        {backend.mode === 'demo' ? <p className="demo-hint"><b>Preview mode.</b> No email is sent. Use the code <code>{DEMO_SIGN_IN_CODE}</code>.</p> : null}
      </>
    );
  }
  return (
    <>
      <h1>Register your company</h1>
      <p>Start with your work email. If your company already uses EA Meet, we’ll show you how to join it.</p>
      <form onSubmit={(e) => { e.preventDefault(); void send(); }} noValidate>
        <Field id="su-email" label="Work email" icon="mail" type="email" autoComplete="email" inputMode="email" value={email} onChange={(v) => { setEmail(v); setErr(null); }} error={err} autoFocus />
        <button type="submit" className="btn btn-primary btn-block" disabled={busy}>{busy ? 'Sending…' : 'Email me a code'}</button>
      </form>
      <p className="hint su-hint">Already have an account? <Link className="link" to="/login">Sign in</Link></p>
      <LegalLine />
    </>
  );
}

function AccountStep() {
  const { updateProfile, session } = useAuth();
  const [name, setName] = useState('');
  const [show, setShow] = useState(false);
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [errs, setErrs] = useState<{ name?: string | null; pw?: string | null; pw2?: string | null; form?: string }>({});
  const [busy, setBusy] = useState(false);
  const about = { email: session?.email, name };
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const next = { name: validateName(name), pw: validateNewPassword(pw, about), pw2: pw === pw2 ? null : 'Passwords don’t match.' };
    setErrs(next);
    if (next.name || next.pw || next.pw2) return;
    setBusy(true);
    try {
      await updateProfile({ fullName: name.trim() }); // first: choosing the password moves on to the next step
      await backend.setPassword(pw);
    } catch (x) {
      setErrs({ form: errText(x) });
      setBusy(false);
    }
  };
  return (
    <>
      <h1>Create your account</h1>
      <p>You’ll sign in with your email address and this password.</p>
      <form onSubmit={submit} noValidate>
        <Field id="su-name" label="Full name" icon="user" autoComplete="name" value={name} onChange={setName} error={errs.name} autoFocus />
        <Field id="su-pw" label="Password" icon="lock" type={show ? 'text' : 'password'} autoComplete="new-password" value={pw} onChange={setPw} error={errs.pw} trailing={<ShowHide shown={show} onToggle={() => setShow((x) => !x)} />} />
        <PasswordHelp pw={pw} about={about} />
        <Field id="su-pw2" label="Confirm password" icon="lock" type={show ? 'text' : 'password'} autoComplete="new-password" value={pw2} onChange={setPw2} error={errs.pw2} />
        {errs.form ? <p className="form-err" role="alert">{errs.form}</p> : null}
        <button type="submit" className="btn btn-primary btn-block" disabled={busy}>{busy ? 'Saving…' : 'Continue'}</button>
      </form>
    </>
  );
}

interface Made { id: string; name: string; plan: string; people: number }
function CompanyStep({ onCreated }: { onCreated(ws: Made): void }) {
  const { refreshWorkspaces, switchWorkspace } = useAuth();
  const nav = useNavigate();
  const site = useSite();
  const plans = site && site !== 'error' ? site.plans : [];
  const currency = site && site !== 'error' ? site.currency : 'USD';
  const least = fewest(plans);
  const trialDays = site && site !== 'error' ? site.trialDays : 0;
  const [found, setFound] = useState<{ id: string; name: string }[]>([]);
  const [name, setName] = useState('');
  const [country, setCountry] = useState('');
  const [asked, setSize] = useState<string | null>(null);
  const size = asked ?? String(least); // starts at the fewest people
  const people = Number(size) || 1;
  const fit = fitPlan(plans, people);
  const plan = fit?.id ?? '';
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { void backend.companies.joinable().then(setFound, () => {}); }, []);

  const run = async (f: () => Promise<void>) => {
    setBusy(true);
    setErr(null);
    try {
      await f();
    } catch (x) {
      setErr(errText(x));
      setBusy(false);
    }
  };
  const open = async (id: string) => { await refreshWorkspaces(); switchWorkspace(id); };
  const join = (id: string) => run(async () => { await open(await backend.companies.join(id)); nav('/app'); });
  const create = (e: FormEvent) => {
    e.preventDefault();
    if (name.trim().length < 2) return setErr('Enter your company’s name.');
    if (!Number.isInteger(Number(size)) || Number(size) < 1) return setErr('Enter how many people will use EA Meet.');
    if (!plan) return setErr('That is more people than we can take here. Contact us and we’ll set up a server for you.');
    void run(async () => {
      const id = await backend.companies.create({ name: name.trim(), country: country.trim(), size: String(Number(size)), plan });
      await open(id);
      onCreated({ id, name: name.trim(), plan, people });
    });
  };

  return (
    <>
      {found.length ? (
        <div className="su-found">
          <h1>Your company is already here</h1>
          <p>People with your email address can join:</p>
          {found.map((c) => (
            <div className="set-row" key={c.id}><span><b>{c.name}</b></span><button type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={() => void join(c.id)}>Join {c.name}</button></div>
          ))}
          <h2>Or register another company</h2>
        </div>
      ) : <><h1>Tell us about your company</h1><p>You’ll be its first admin. You can add more admins later.</p></>}
      <form onSubmit={create} noValidate>
        <Field id="su-co" label="Company name" icon="home" autoComplete="organization" value={name} onChange={(v) => { setName(v.slice(0, 60)); setErr(null); }} />
        <Field id="su-country" label="Country" icon="globe" autoComplete="country-name" value={country} onChange={(v) => setCountry(v.slice(0, 60))} />
        <div className="field">
          <label htmlFor="su-size">How many people will use EA Meet?</label>
          <PeopleStepper id="su-size" min={least} value={size} onChange={(v) => { setSize(v); setErr(null); }} />
          {fit?.prices ? <p className="hint" role="status">{`After the trial: ${planPrice(fit, currency, people)}.`}</p> : null}
        </div>
        {fit?.server === 'own' ? <p className="hint">Your trial runs on the shared server. We contact you about setting up your own.</p> : null}
        {trialDays ? <p className="hint">Your {trialDays}-day free trial starts now, for up to {site && site !== 'error' ? site.trialPeople : 0} people. You pay nothing now, and your quote comes next.</p> : null}
        {err ? <p className="form-err" role="alert">{err}</p> : null}
        <button type="submit" className="btn btn-primary btn-block" disabled={busy || !plans.length}>{busy ? 'One moment…' : 'Create company'}</button>
      </form>
    </>
  );
}

function TeamStep({ ws }: { ws: Made }) {
  const site = useSite();
  const info = site && site !== 'error' ? site : null;
  const plan = info?.plans.find((p) => p.id === ws.plan);
  return (
    <>
      <h1>{ws.name} is ready</h1>
      <p>Invite your colleagues now, or do it later under Company and billing.</p>
      {info && plan && plan.prices ? (
        <div className="quote">
          <h2>Your quote</h2>
          <p><b>{planPrice(plan, info.currency, ws.people)}</b><span>{`for ${plural(placesFor(plan, ws.people), 'person', 'people')}${info.unlimitedFiles ? ', with unlimited storage' : ''}`}{info.vatRate ? <> (before VAT)</> : null}</span></p>
          <Link className="btn btn-ghost btn-sm" to={`/company?people=${ws.people}`}>Get the invoice</Link>
          <small>You can also do this later: the free trial is running now.</small>
        </div>
      ) : null}
      <InvitePeople workspaceId={ws.id} />
      <DomainJoin workspaceId={ws.id} />
      <DownloadStep />
      <Link to="/app" className="btn btn-dark btn-block" style={{ marginTop: 18 }}>Open EA Meet</Link>
    </>
  );
}

/** Lets everyone with the admin's own company email domain join without an invitation. */
export function DomainJoin({ workspaceId, onChange }: { workspaceId: string; onChange?(): void }) {
  const [info, setInfo] = useState<{ domain: string | null; mine: string | null } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    void backend.companies.overview(workspaceId).then((c) => live && setInfo({ domain: c.domain, mine: c.myDomain }), () => {});
    return () => { live = false; };
  }, [workspaceId]);
  if (!info) return null;
  if (!info.domain && !info.mine) {
    return <p className="hint">If you sign in with your company’s own email address instead of a public one like Gmail, colleagues with that address can join without an invitation.</p>;
  }
  const on = !!info.domain;
  const set = async (allow: boolean) => {
    setBusy(true);
    setErr(null);
    try {
      await backend.companies.setDomainJoin(workspaceId, allow);
      setInfo({ ...info, domain: allow ? info.mine : null });
      onChange?.();
    } catch (x) {
      setErr(errText(x));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="dj">
      <label className="dj-l">
        <input type="checkbox" checked={on} disabled={busy} onChange={(e) => void set(e.target.checked)} />
        <span><b>Let anyone with an @{info.domain ?? info.mine} address join</b><small>They confirm their address by email first. People you remove can’t come back by themselves.</small></span>
      </label>
      {err ? <p className="form-err" role="alert">{err}</p> : null}
    </div>
  );
}
