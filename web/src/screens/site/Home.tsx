import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useAuth } from '../../lib/auth';
import { money } from '../../lib/format';
import { lang, locale } from '../../lib/i18n';
import type { Plan } from '../../lib/types';
import { Icon } from '../../ui/Icon';
import type { IconName } from '../../ui/iconPaths';
import { BrandMark } from '../BrandMark';
import { SiteLayout, useContact, useSite, useTitle } from './SiteLayout';

/**
 * The public home page. It is laid out the way people know from the big office tools: the
 * product and a picture of it, three things it does, every feature by subject, the sizes, and
 * where to go next. The words, colours and pictures are EA Meet's own (docs/COMPANIES.md).
 */
export function Home() {
  useTitle('EA Meet: chat, calls and files for your company');
  const site = useSite();
  const contact = useContact();
  const { session } = useAuth();
  const info = site && site !== 'error' ? site : null;
  return (
    <SiteLayout>
      <section className="hero">
        <div className="site-in">
          <div>
            <span className="hero-i"><BrandMark /></span>
            <h1>EA Meet</h1>
            <p className="lead">Chat, meet and share files with your whole company. Your clients join a call from a link.</p>
            <div className="hero-b">
              {session ? <Link to="/app" className="btn btn-primary">Open EA Meet</Link> : <Link to="/signup" className="btn btn-primary">Try for free</Link>}
              {!session && info?.trialDays ? <span>{`${info.trialDays} days free for up to ${info.trialPeople} people. No payment details.`}</span> : null}
            </div>
          </div>
          <CallPicture />
        </div>
      </section>

      <section className="ask" data-part="contact">
        <div className="site-in">
          <span className="ask-i"><Icon name="msg" size={22} /></span>
          <div><h2>Ask Elite Advisors</h2><p>The people who built EA Meet answer your questions, in French or English.</p></div>
          <a className="btn btn-line" href={`mailto:${contact}`}>{contact}</a>
        </div>
      </section>

      <section className="part glow">
        <div className="site-in">
          <Head over="What it does">See what your team can do with EA Meet</Head>
          <div className="cards">
            <Card img="client" alt="A client smiling at a video call on his phone" title="Clients join from a link" to="/home" part="calls">Send the link on WhatsApp or by email. Your client opens it in any browser, without an account and with nothing to install.</Card>
            <Card img={`talk-${lang}`} alt="A conversation about one client in EA Meet, with the contract and the quote" title="One place for each client" to="/home" part="chat">The messages, the contract and the quote stay together. Whoever takes over the client finds everything there.</Card>
            <Card img={`phone-${lang}`} alt="Two phones with the list of chats and one conversation in EA Meet" title="On the computer and the phone" to="/download">The same conversations on Windows, on any phone and in the browser. Calls ring wherever you are.</Card>
          </div>
        </div>
      </section>

      <Features />

      <section className="part glow" data-part="plans">
        <div className="site-in">
          <Head over="Plans">Find the right size for your company</Head>
          <div className="wide-c">
            <div>
              <h3>For small and medium companies</h3>
              <p>One price for the whole company, by the number of people. Every feature is in every plan, and you pay by bank or mobile money.</p>
              <Link to="/pricing" className="btn btn-primary">See plans and prices</Link>
            </div>
            <img src="./site/team.webp" alt="" width="800" height="600" loading="lazy" />
          </div>
          {site === 'error' ? <p>The plans can’t be shown right now. Reload the page to try again.</p>
            : !info ? <p role="status">Loading plans…</p>
              : <div className="cards of-plans">{info.plans.map((p) => <PlanCard key={p.id} plan={p} currency={info.currency} />)}</div>}
        </div>
      </section>

      <section className="part next">
        <div className="site-in">
          <Head over="Get started">Take the next step with EA Meet</Head>
          <div className="cards">
            <Step icon="users" title="Register your company" to="/signup" go="Try for free">Create the workspace, invite your team and send the first message in a few minutes.</Step>
            <Step icon="download" title="Get the app" to="/download" go="Download">For Windows, Android and iPhone. On any other computer, EA Meet works in the browser.</Step>
            <Step icon="lock" title="Already with us?" to="/login" go="Sign in">Use the same email and password on every device.</Step>
          </div>
          <p className="made">Pictures: made-up people and figures.</p>
        </div>
      </section>
    </SiteLayout>
  );
}

function Head({ over, children }: { over: string; children: ReactNode }) {
  return <header className="part-h"><p>{over}</p><h2>{children}</h2></header>;
}

function Go({ children }: { children: ReactNode }) {
  return <span className="go"><i><Icon name="right" size={16} /></i>{children}</span>;
}

/** One link for the whole card. `part` leads to a place on this page. */
function Card({ img, alt, title, to, part, children }: { img: string; alt: string; title: string; to: string; part?: string; children: ReactNode }) {
  return (
    <Link to={to} state={part ? { part } : undefined} className="card">
      <img src={`./site/${img}.webp`} alt={alt} width="800" height="600" loading="lazy" />
      <h3>{title}</h3>
      <p>{children}</p>
      <Go>Learn more</Go>
    </Link>
  );
}

function Step({ icon, title, to, go, children }: { icon: IconName; title: string; to: string; go: string; children: ReactNode }) {
  return <Link to={to} className="card"><span className="card-i"><Icon name={icon} size={20} /></span><h3>{title}</h3><p>{children}</p><Go>{go}</Go></Link>;
}

function PlanCard({ plan: p, currency }: { plan: Plan; currency: string }) {
  const own = p.server === 'own';
  return (
    <Link to="/pricing" className="card">
      <span className="card-i"><Icon name="users" size={20} /></span>
      <h3>{p.name}</h3>
      <p>{own ? 'More people, on a server of your own.' : p.maxPeople === null ? `For any number of people, with ${p.storageGb} GB for files.` : `For up to ${p.maxPeople} people, with ${p.storageGb} GB for files.`}</p>
      {p.priceMonth ? <p className="card-p"><b>{money(p.priceMonth, currency)}</b> a month</p> : null}
      <Go>Learn more</Go>
    </Link>
  );
}

type Tab = { id: string; name: string; img: string; alt: string; items: [string, string][] };
const TABS: Tab[] = [
  {
    id: 'chat', name: 'Chat', img: 'chat', alt: 'A channel in EA Meet, with messages and files',
    items: [
      ['A channel for every subject', 'One place for each client, project or department. Whoever you add finds the whole conversation.'],
      ['Groups and direct messages', 'Write to one person or to a few. Reply, react, edit and pin, as you do on your phone today.'],
      ['Find it again', 'Search every message and file. Save a message for later, or ask for a reminder.'],
      ['Send it at the right time', 'Write the message tonight and let it leave on Monday at 8.'],
    ],
  },
  {
    id: 'calls', name: 'Calls and meetings', img: 'meetings', alt: 'The meetings page in EA Meet, with today’s meetings and a calendar',
    items: [
      ['Clients join from a link', 'No account and nothing to install. You let them in, and they see that one call only.'],
      ['Show your screen', 'Share the whole screen, or just one window so that the rest stays private.'],
      ['Keep the notes', 'Write them during the call and find them later in your call history.'],
      ['Meetings that repeat', 'Plan a meeting once, for every week or every month, and add it to your calendar.'],
    ],
  },
  {
    id: 'files', name: 'Files', img: 'files', alt: 'The files page in EA Meet, with who shared each file and where',
    items: [
      ['Open without downloading', 'PDF, Word, Excel and pictures open inside EA Meet.'],
      ['Everything in one list', 'Each file shared in a chat or a call, with who sent it and where.'],
      ['It stays with the company', 'When someone leaves, their messages and files stay with your team.'],
    ],
  },
  {
    id: 'security', name: 'Security', img: 'security', alt: 'The privacy and security settings in EA Meet, with two-step sign-in',
    items: [
      ['Only the people you invite', 'Your workspace is separate. Nobody from another company can see into it.'],
      ['Two-step sign-in', 'A code from the phone as well as the password. A stolen password is not enough.'],
      ['Admins stay in control', 'Add and remove people, and choose who else is an admin.'],
    ],
  },
];

/** Every feature by subject: tabs, a list that opens one line at a time, and a picture of the real app. */
function Features() {
  const [tab, setTab] = useState(TABS[0]);
  const [open, setOpen] = useState(0);
  const wanted = (useLocation().state as { part?: string } | null)?.part;
  const row = useRef<HTMLDivElement>(null);
  const choose = (t: Tab) => { setTab(t); setOpen(0); };
  useEffect(() => {
    const t = TABS.find((x) => x.id === wanted);
    if (t) choose(t);
  }, [wanted]);
  const onKey = (e: React.KeyboardEvent) => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
    if (!step) return;
    const next = (TABS.indexOf(tab) + step + TABS.length) % TABS.length;
    choose(TABS[next]);
    (row.current?.children[next] as HTMLElement | undefined)?.focus();
  };
  return (
    <section className="part" data-part="features chat calls files security">
      <div className="site-in">
        <Head over="Features">Simple, complete, private</Head>
        <div className="tabs" role="tablist" aria-label="Features" ref={row} onKeyDown={onKey}>
          {TABS.map((t) => <button key={t.id} type="button" role="tab" id={`tab-${t.id}`} aria-selected={t === tab} aria-controls="tab-panel" tabIndex={t === tab ? 0 : -1} onClick={() => choose(t)}>{t.name}</button>)}
        </div>
        <div className="feat" role="tabpanel" id="tab-panel" aria-labelledby={`tab-${tab.id}`}>
          <div>
            {tab.items.map(([title, text], i) => (
              <div key={title} className={i === open ? 'fold on' : 'fold'}>
                <h3><button type="button" aria-expanded={i === open} onClick={() => setOpen(i === open ? -1 : i)}>{title}<Icon name="down" size={18} /></button></h3>
                {i === open ? <p>{text}</p> : null}
              </div>
            ))}
          </div>
          <img key={tab.img} src={`./site/${tab.img}-${lang}.webp`} alt={tab.alt} width="1360" height="820" loading="lazy" />
        </div>
      </div>
    </section>
  );
}

const UNPAID: [string, number, number][] = [['A', 1_250_000, 0], ['B', 480_000, 2_100_000], ['C', 760_000, 310_000], ['D', 2_040_000, 0]];

/** A call, drawn in the page so that it is there at once and stays sharp at every size. */
function CallPicture() {
  const n = (x: number) => x.toLocaleString(locale).replace(/\s/g, '\u00a0');
  return (
    <div className="pic" role="img" aria-label="A call in EA Meet: three colleagues and a client look at a table of unpaid invoices. Another guest asks to join.">
      <div className="pic-in" aria-hidden="true">
        <div className="pic-back" />
        <div className="pic-msg"><p>Good morning Mr Etoa, here is the link for our review:</p><u>meet.cm-ea.com/#/call/h7Kq…</u><small>09:58</small></div>
        <div className="pic-win">
          <div className="pic-bar"><b>Monthly review</b><span>12:04</span><i><Icon name="mic" /></i><i><Icon name="video" /></i><i><Icon name="share" /></i><i className="off"><Icon name="phoneoff" /></i></div>
          <div className="pic-faces">{['Nadège', 'Paul', 'Aïcha', 'Mr Etoa'].map((name, i) => <figure key={name}><img src={`./site/call-${i + 1}.webp`} alt="" width="360" height="270" /><figcaption>{name}</figcaption></figure>)}</div>
          <div className="pic-sheet">
            <b>Unpaid invoices</b>
            <table><tbody>
              <tr><th>Client</th><th>0–30 days</th><th>60+</th></tr>
              {UNPAID.map(([c, a, b]) => <tr key={c} className={b > 1e6 ? 'late' : undefined}><td>{`Client ${c}`}</td><td>{n(a)}</td><td>{n(b)}</td></tr>)}
            </tbody></table>
          </div>
        </div>
        <div className="pic-ask"><p><b>Mrs Ngono</b> asks to join.</p><span>Let in</span></div>
      </div>
    </div>
  );
}
