import { Link } from 'react-router-dom';
import { money, plural } from '../../lib/format';
import type { Plan, SiteInfo } from '../../lib/types';
import { Icon } from '../../ui/Icon';
import { SiteLayout, useSite, useTitle } from './SiteLayout';

const INCLUDED = ['Channels, groups and direct messages', 'Audio and video calls, screen sharing', 'Meetings and call notes', 'File sharing with previews'];

export const planPeople = (p: Plan) => (p.maxPeople === null ? 'Any number of people' : `Up to ${plural(p.maxPeople, 'person', 'people')}`);

export function PlanCards({ site }: { site: SiteInfo | null | 'error' }) {
  if (site === 'error') return <p className="set-p">The plans can’t be shown right now. Reload the page to try again.</p>;
  if (!site) return <p className="set-p" role="status">Loading plans…</p>;
  return (
    <div className="plans">
      {site.plans.map((p) => (
        <article key={p.id} aria-label={`${p.name} plan`}>
          <h3>{p.name}</h3>
          <p className="plan-s">{p.summary}</p>
          <p className="plan-p">
            {p.priceMonth === null ? <b>Ask for a price</b> : p.priceMonth === 0 ? <b>Free</b> : <><b>{money(p.priceMonth, site.currency)}</b> per person, per month</>}
          </p>
          <ul className="ticks">
            <li><Icon name="check" size={16} />{planPeople(p)}</li>
            <li><Icon name="check" size={16} />{p.storageGb} GB for files</li>
            {INCLUDED.map((x) => <li key={x}><Icon name="check" size={16} />{x}</li>)}
          </ul>
          {site.signupOpen ? (
            <Link to={`/signup?plan=${p.id}`} className="btn btn-primary btn-block">{site.trialDays ? `Try ${p.name} free` : `Choose ${p.name}`}</Link>
          ) : site.contactEmail ? <a className="btn btn-ghost btn-block" href={`mailto:${site.contactEmail}`}>Contact us</a> : null}
        </article>
      ))}
    </div>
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
          <p>Every plan has every feature. They differ in how many people you can add and how much you can store.</p>
          <PlanCards site={site} />
        </div>
      </section>
      <section className="band alt">
        <div className="site-in faq">
          <h2>How paying works</h2>
          <dl>
            {info?.trialDays ? <><dt>What happens during the trial?</dt><dd>You have {info.trialDays} days with every feature, for up to {info.trialPeople} people and {info.trialGb} GB of files. You don’t give any payment details to start.</dd></> : null}
            <dt>How do we pay?</dt><dd>An admin places an order under Company and billing. We email you the order with how to pay, and your plan starts when the payment has arrived.</dd>
            <dt>What if a plan ends?</dt><dd>Nothing is deleted. Your team can still read and send messages, but nobody can add people or new files until a plan is active.</dd>
            <dt>Can we change plans?</dt><dd>Yes. Order the plan and the number of people you need; it takes over when it’s paid.</dd>
          </dl>
        </div>
      </section>
    </SiteLayout>
  );
}
