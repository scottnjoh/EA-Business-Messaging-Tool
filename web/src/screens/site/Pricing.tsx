import { useState } from 'react';
import { Link } from 'react-router-dom';
import { decimal, money } from '../../lib/format';
import { priceFor, yearSaves } from '../../lib/plans';
import type { Plan, SiteInfo } from '../../lib/types';
import { Icon } from '../../ui/Icon';
import { SiteLayout, useContact, useSite, useTitle } from './SiteLayout';

/** Some numbers of people to compare, from what the price covers to the most the plan takes. */
const examples = (p: Plan) => [p.basePeople!, 10, 25, 50, p.maxPeople ?? 100].filter((n, i, l) => n >= p.basePeople! && n <= (p.maxPeople ?? Infinity) && l.indexOf(n) === i);

/** The price for the visitor's own number of people. Prices appear once the owner has set them. */
function Prices({ site }: { site: SiteInfo | null | 'error' }) {
  const contact = useContact();
  const [yearly, setYearly] = useState(false);
  const [people, setPeople] = useState('10');
  if (site === 'error') return <p>The plans can’t be shown right now. Reload the page to try again.</p>;
  if (!site) return <p role="status">Loading plans…</p>;
  const { currency } = site;
  const main = site.plans.find((p) => p.server !== 'own');
  const most = main?.maxPeople ?? null;
  const saves = main ? yearSaves(main) : 0;
  const n = Math.max(0, Math.floor(Number(people)) || 0);
  const mine = main && n && (most === null || n <= most) ? priceFor(main, n, yearly) : null;
  const included = [
    ...(site.unlimitedFiles ? ['Unlimited storage for your files'] : main ? [`${main.storageGb} GB for your files`] : []),
    'Chat, channels, calls, meetings and screen sharing', 'Clients join calls from a link, without an account', 'Apps for Windows, Android and iPhone',
  ];
  return (
    <>
      {main && main.priceMonth !== null ? (
        <>
          <p className="price-l"><b>{money(yearly ? priceFor(main, 1, true)! : main.priceMonth, currency)}</b> <span>{main.basePeople ? (yearly ? `a year for up to ${main.basePeople} people` : `a month for up to ${main.basePeople} people`) : yearly ? 'a year' : 'a month'}</span></p>
          {main.basePeople ? <p className="price-x">{yearly ? `Then ${money(priceFor(main, main.basePeople + 1, true)! - priceFor(main, 1, true)!, currency)} a year for each extra person.` : `Then ${money(main.extraMonth ?? 0, currency)} a month for each extra person.`}</p> : null}
          <div className="pay-sw" role="group" aria-label="How you pay">
            <button type="button" aria-pressed={!yearly} onClick={() => setYearly(false)}>Monthly</button>
            <button type="button" aria-pressed={yearly} onClick={() => setYearly(true)}>{saves ? `Yearly, ${saves}% cheaper` : 'Yearly'}</button>
          </div>
          {main.basePeople ? (
            <div className="calc">
              <label htmlFor="calc-n">How many people?</label>
              <input id="calc-n" inputMode="numeric" value={people} onChange={(e) => setPeople(e.target.value.replace(/\D/g, '').slice(0, 5))} />
              <output htmlFor="calc-n">{mine !== null ? <><b>{money(mine, currency)}</b> {yearly ? 'a year' : 'a month'}</> : n ? <a className="site-a" href={`mailto:${contact}`}>Ask us for a price</a> : null}</output>
              <p>{examples(main).map((x) => <button key={x} type="button" aria-pressed={x === n} onClick={() => setPeople(String(x))}>{x}</button>)}</p>
            </div>
          ) : null}
        </>
      ) : <p className="price-x"><a className="site-a" href={`mailto:${contact}`}>Write to us</a> with your number of people, and we send you the price and how to pay, by bank or mobile money.</p>}
      <ul className="incl">{included.map((x, i) => <li key={x} className={i === 0 && site.unlimitedFiles ? 'on' : undefined}><Icon name="check" size={18} />{x}</li>)}</ul>
      {most ? <p>{`More than ${most} people? You get a server of your own, at a price we agree with you.`}</p> : null}
      {site.vatRate ? <p>{`Prices are before VAT (${decimal(site.vatRate)}%).`}</p> : null}
    </>
  );
}

/** The price, next to who makes EA Meet and where to reach them. */
function PriceAndMaker({ site }: { site: SiteInfo | null | 'error' }) {
  const contact = useContact();
  return (
    <section className="sizes-b named">
      <div>
        <h2>One price for the whole company</h2>
        <Prices site={site} />
        <Link to="/signup" className="btn btn-primary">Register your company</Link>
      </div>
      <div className="maker">
        <h2>Made and run by Elite Advisors</h2>
        <p>Finance software and advisory, in Douala. The people who built EA Meet answer your questions, in French or English.</p>
        <p><a className="site-a" href={`mailto:${contact}`}>{contact}</a></p>
      </div>
    </section>
  );
}

export function Pricing() {
  useTitle('Prices · EA Meet');
  const site = useSite();
  const info = site && site !== 'error' ? site : null;
  return (
    <SiteLayout>
      <div className="site-in home">
        <div className="page-h">
          <h1>Prices</h1>
          <p className="lead">You pay for the number of people. Every feature is in the price.</p>
        </div>
        <PriceAndMaker site={site} />
        <section className="after">
          <h2>How paying works</h2>
          <dl>
            {info?.trialDays ? <div><dt>What happens during the trial?</dt><dd>You have {info.trialDays} days with every feature, for up to {info.trialPeople} people and {info.trialGb} GB of files. You don’t give any payment details to start.</dd></div> : null}
            <div><dt>What is a shared server?</dt><dd>Your company gets its own space, on a server we run for several companies. Nobody outside your company can see what is in it. For more than 100 people we set up a server of your own.</dd></div>
            {info?.unlimitedFiles ? <div><dt>Is storage really unlimited?</dt><dd>Yes, with a paid plan: there is no limit on how many files your company keeps in EA Meet, and no extra charge. One file can be up to 25 MB. It is meant for your team’s own work, not as a backup for other computers or systems.</dd></div> : null}
            {info?.unlimitedFiles ? <div><dt>Are our files kept apart?</dt><dd>Yes. Each company’s files are kept in a storage space of its own, separate from every other company’s.</dd></div> : null}
            <div><dt>How do we pay?</dt><dd>By the month or by the year, by mobile money or bank. An admin chooses the number of people under Company and billing and gets the invoice at once. You pay it and enter the reference of the payment. Your plan starts when we have found the money.</dd></div>
            <div><dt>What if a plan ends?</dt><dd>Nothing is deleted. Your team can still read and send messages, but nobody can add people or new files until a plan is active.</dd></div>
            <div><dt>Can we add people later?</dt><dd>Yes. When your team grows, order more people. What you already paid is counted at the new price, so you lose nothing.</dd></div>
          </dl>
        </section>
      </div>
    </SiteLayout>
  );
}
