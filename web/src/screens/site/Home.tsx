import { Link } from 'react-router-dom';
import { useAuth } from '../../lib/auth';
import { locale } from '../../lib/i18n';
import { SizesAndMaker } from './Pricing';
import { SiteLayout, useSite, useTitle } from './SiteLayout';

/** The public home page: one situation every client knows, a customer who has to be in the call. */
export function Home() {
  useTitle('EA Meet: chat, calls and files for your company');
  const site = useSite();
  const { session } = useAuth();
  const info = site && site !== 'error' ? site : null;
  return (
    <SiteLayout>
      <div className="site-in home">
        <section className="opening">
          <div>
            <h1>Send a link. Your client is in the call.</h1>
            <p className="lead">No account, nothing to install. EA Meet is chat, calls and files for your company, and your clients can join a call from any browser.</p>
            <div className="opening-b">
              {session ? <Link to="/app" className="btn btn-primary">Open EA Meet</Link> : <Link to="/signup" className="btn btn-primary">Register your company</Link>}
              {!session && info?.trialDays ? <span>{`${info.trialDays} days free for up to ${info.trialPeople} people. No payment details.`}</span> : null}
            </div>
          </div>
          <div className="bubble" aria-hidden="true">
            Good morning Mr Etoa, here is the link for our review of November:<br />
            <u>meet.cm-ea.com/#/call/h7Kq…</u>
            <small>09:58</small>
          </div>
        </section>
        <ExampleCall />

        <section className="after">
          <h2>When the call ends, the work is still there</h2>
          <dl>
            <div><dt>The notes</dt><dd>Written during the call and kept with it in your call history.</dd></div>
            <div><dt>The file</dt><dd>In the conversation and in Files. PDF, Word and Excel open without downloading.</dd></div>
            <div><dt>The next call</dt><dd>Plan it once and let it repeat every month.</dd></div>
            <div><dt>The guest</dt><dd>Saw that one call. Nothing else in your company.</dd></div>
          </dl>
        </section>
        <SizesAndMaker site={site} title="One price for the whole company" />
      </div>
    </SiteLayout>
  );
}

/** What is unpaid, by age, for five made-up clients. The columns add up, also on a phone, where the last client is left out. */
const UNPAID: [string, number, number, number][] = [
  ['A', 1_250_000, 0, 0],
  ['B', 480_000, 900_000, 2_100_000],
  ['C', 760_000, 310_000, 0],
  ['D', 2_040_000, 0, 0],
  ['E', 615_000, 0, 0],
];

/** A picture of a call, drawn in the page so that it stays readable at every size. */
function ExampleCall() {
  const n = (x: number) => x.toLocaleString(locale).replace(/\s/g, '\u00a0');
  const sum = (i: 1 | 2 | 3) => n(UNPAID.reduce((s, r) => s + r[i], 0));
  return (
    <figure className="demo">
      <div className="demo-call" role="img" aria-label="A call in EA Meet: Nadège is sharing a table of unpaid invoices with Aïcha, and a guest, Mr Etoa, asks to join.">
        <div className="demo-sheet">
          <b>Unpaid invoices, end of November</b>
          <small>Nadège is sharing one window</small>
          <table>
            <tbody>
              <tr><th>Client</th><th className="wide-only">0–30 days</th><th>31–60</th><th>60+</th></tr>
              {UNPAID.map(([name, a, b, c]) => (
                <tr key={name} className={c ? 'late' : name === 'E' ? 'wide-only' : undefined}><td>{`Client ${name}`}</td><td className="wide-only">{n(a)}</td><td>{n(b)}</td><td>{n(c)}</td></tr>
              ))}
              <tr className="sum"><td>Total</td><td className="wide-only">{sum(1)}</td><td>{sum(2)}</td><td>{sum(3)}</td></tr>
            </tbody>
          </table>
        </div>
        <div className="demo-people">
          <div className="demo-p"><i>NM</i>Nadège M.</div>
          <div className="demo-p"><i>AB</i>Aïcha B.</div>
          <div className="demo-ask"><p><b>Mr Etoa</b> (guest) asks to join.</p><span className="btn btn-primary">Let in</span><span className="demo-no">Refuse</span></div>
        </div>
      </div>
      <figcaption>Example with made-up people and figures.</figcaption>
    </figure>
  );
}
