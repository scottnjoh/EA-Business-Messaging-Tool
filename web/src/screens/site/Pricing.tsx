import { useState } from 'react';
import { Link } from 'react-router-dom';
import { money } from '../../lib/format';
import { allYearSave, yearPrice } from '../../lib/plans';
import type { Plan, SiteInfo } from '../../lib/types';
import { SiteLayout, useContact, useSite, useTitle } from './SiteLayout';

/** Every size in one table. The price column, and paying monthly or yearly, appear once the owner has set a price. */
function Sizes({ site, names }: { site: SiteInfo | null | 'error'; names?: boolean }) {
  const contact = useContact();
  const [yearly, setYearly] = useState(false);
  if (site === 'error') return <p>The plans can’t be shown right now. Reload the page to try again.</p>;
  if (!site) return <p role="status">Loading plans…</p>;
  const priced = site.plans.some((p) => p.priceMonth !== null);
  const saves = allYearSave(site.plans);
  const largest = Math.max(0, ...site.plans.filter((p) => p.server !== 'own').map((p) => p.maxPeople ?? 0));
  const people = (p: Plan) => (p.maxPeople !== null ? `Up to ${p.maxPeople}` : largest ? `More than ${largest}` : 'Any number');
  const price = (p: Plan) => (p.priceMonth === null ? 'On request' : p.priceMonth === 0 ? 'Free' : money(yearly ? yearPrice(p)! : p.priceMonth, site.currency));
  return (
    <>
      {priced ? (
        <div className="pay-sw" role="group" aria-label="How you pay">
          <button type="button" aria-pressed={!yearly} onClick={() => setYearly(false)}>Monthly</button>
          <button type="button" aria-pressed={yearly} onClick={() => setYearly(true)}>{saves ? `Yearly, ${saves}% cheaper` : 'Yearly'}</button>
        </div>
      ) : null}
      <table className="sizes-t">
        <thead><tr>{names ? <th scope="col" className="wide-only">Plan</th> : null}<th scope="col">People</th><th scope="col">Room for files</th>{priced ? <th scope="col">{yearly ? 'Price a year' : 'Price a month'}</th> : null}<th scope="col" className="wide-only">Server</th></tr></thead>
        <tbody>
          {site.plans.map((p) => (
            <tr key={p.id}>
              {names ? <td className="wide-only">{p.name}</td> : null}
              <th scope="row">{people(p)}</th>
              <td>{p.server === 'own' ? 'Agreed with you' : `${p.storageGb} GB`}</td>
              {priced ? <td>{price(p)}</td> : null}
              <td className="wide-only">{p.server === 'own' ? 'Your own' : 'Shared, your space is private'}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {priced ? <p>You order under Company and billing, and we email you how to pay, by bank or mobile money. If a plan ends, nothing is deleted.</p>
        : <p><a className="site-a" href={`mailto:${contact}`}>Write to us</a> with the size you need, and we send you the price and how to pay, by bank or mobile money. If a plan ends, nothing is deleted.</p>}
    </>
  );
}

/** The sizes, next to who makes EA Meet and where to reach them. */
export function SizesAndMaker({ site, title, names }: { site: SiteInfo | null | 'error'; title: string; names?: boolean }) {
  const contact = useContact();
  return (
    <section className={names ? 'sizes-b named' : 'sizes-b'}>
      <div>
        <h2>{title}</h2>
        <Sizes site={site} names={names} />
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
          <p className="lead">Choose by the number of people. The server and every feature are in the price.</p>
        </div>
        <SizesAndMaker site={site} title="One price for the whole company" names />
        <section className="after">
          <h2>How paying works</h2>
          <dl>
            {info?.trialDays ? <div><dt>What happens during the trial?</dt><dd>You have {info.trialDays} days with every feature, for up to {info.trialPeople} people and {info.trialGb} GB of files. You don’t give any payment details to start.</dd></div> : null}
            <div><dt>What is a shared server?</dt><dd>Your company gets its own space, with places for your people and room for your files, on a server we run for several companies. Nobody outside your company can see what is in it. For more than 100 people we set up a server of your own.</dd></div>
            <div><dt>How do we pay?</dt><dd>By the month or by the year. An admin places an order under Company and billing. We email you the order with how to pay, and your plan starts when the payment has arrived.</dd></div>
            <div><dt>What if a plan ends?</dt><dd>Nothing is deleted. Your team can still read and send messages, but nobody can add people or new files until a plan is active.</dd></div>
            <div><dt>Can we change plans?</dt><dd>Yes. Order the next size when your team grows; it takes over when it’s paid.</dd></div>
          </dl>
        </section>
      </div>
    </SiteLayout>
  );
}
