import { Link } from 'react-router-dom';
import { money } from '../../lib/format';
import { planPeople, planServer } from '../../lib/plans';
import type { Plan, SiteInfo } from '../../lib/types';
import { Icon } from '../../ui/Icon';
import { SiteLayout, useSite, useTitle } from './SiteLayout';
import { said } from '../../lib/i18n';

const INCLUDED = ['Channels, groups and direct messages', 'Audio and video calls, screen sharing', 'Meetings and call notes', 'File sharing with previews'];

export function PlanCards({ site }: { site: SiteInfo | null | 'error' }) {
  if (site === 'error') return <p className="set-p">The plans can’t be shown right now. Reload the page to try again.</p>;
  if (!site) return <p className="set-p" role="status">Loading plans…</p>;
  const price = (p: Plan) => (p.priceMonth === null ? <b>Ask for a price</b> : p.priceMonth === 0 ? <b>Free</b> : <><b>{money(p.priceMonth, site.currency)}</b> a month for the whole company</>);
  const contact = site.contactEmail ? <a className="btn btn-ghost btn-block" href={`mailto:${site.contactEmail}`}>Contact us</a> : null;
  return (
    <>
      <div className="plans">
        {site.plans.map((p) => (p.server === 'own' ? (
          <article key={p.id} className="own" aria-label={`${p.name} plan`}>
            <div><h3>{p.name}</h3><p className="plan-s">{said(p.summary)}</p></div>
            {p.priceMonth === null && contact ? contact : <p className="plan-p">{price(p)}</p>}
          </article>
        ) : (
          <article key={p.id} aria-label={`${p.name} plan`}>
            <h3>{p.name}</h3>
            <p className="plan-s">{said(p.summary)}</p>
            <p className="plan-p">{price(p)}</p>
            <ul className="ticks">
              <li><Icon name="check" size={16} />{planPeople(p)}</li>
              <li><Icon name="check" size={16} />{p.storageGb} GB for files</li>
              <li><Icon name="check" size={16} />{planServer(p)} included</li>
            </ul>
            {site.signupOpen ? <Link to={`/signup?plan=${p.id}`} className="btn btn-primary btn-block">{site.trialDays ? `Try ${p.name} free` : `Choose ${p.name}`}</Link> : contact}
          </article>
        )))}
      </div>
      <div className="plan-all"><b>In every size</b><ul className="ticks">{INCLUDED.map((x) => <li key={x}><Icon name="check" size={16} />{x}</li>)}</ul></div>
    </>
  );
}

export function Pricing() {
  useTitle('Plans and pricing · EA Meet');
  const site = useSite();
  const info = site && site !== 'error' ? site : null;
  return (
    <SiteLayout>
      <section className="band page-h">
        <div className="site-in">
          <h1>Plans and pricing</h1>
          <p>Choose by the number of people. The server and every feature are in the price.</p>
          <PlanCards site={site} />
        </div>
      </section>
      <section className="band alt">
        <div className="site-in faq">
          <h2>How paying works</h2>
          <dl>
            {info?.trialDays ? <><dt>What happens during the trial?</dt><dd>You have {info.trialDays} days with every feature, for up to {info.trialPeople} people and {info.trialGb} GB of files. You don’t give any payment details to start.</dd></> : null}
            <dt>What is a shared server?</dt><dd>Your company gets its own space, with places for your people and room for your files, on a server we run for several companies. Nobody outside your company can see what is in it. For more than 100 people we set up a server of your own.</dd>
            <dt>How do we pay?</dt><dd>An admin places an order under Company and billing. We email you the order with how to pay, and your plan starts when the payment has arrived.</dd>
            <dt>What if a plan ends?</dt><dd>Nothing is deleted. Your team can still read and send messages, but nobody can add people or new files until a plan is active.</dd>
            <dt>Can we change plans?</dt><dd>Yes. Order the next size when your team grows; it takes over when it’s paid.</dd>
          </dl>
        </div>
      </section>
    </SiteLayout>
  );
}
