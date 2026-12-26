import { money, plural } from './format';
import type { Plan } from './types';

/**
 * Plans are server sizes: a place on the shared server for up to so many people, at one price
 * a month for the whole company. The largest one is a server of the client's own, by agreement.
 */

export const planPeople = (p: Plan) => (p.maxPeople === null ? 'Any number of people' : `Up to ${plural(p.maxPeople, 'person', 'people')}`);
export const planServer = (p: Plan) => (p.server === 'own' ? 'Your own server' : 'Shared server');
export const planPrice = (p: Plan, currency: string) => (p.priceMonth === null ? 'Ask for a price' : p.priceMonth === 0 ? 'Free' : `${money(p.priceMonth, currency)} a month`);

export const fits = (p: Plan, people: number) => p.maxPeople === null || p.maxPeople >= people;
/** The smallest size that so many people fit in. */
export const fitPlan = (plans: Plan[], people: number): Plan | undefined =>
  plans.filter((p) => fits(p, people)).sort((a, b) => (a.maxPeople ?? Infinity) - (b.maxPeople ?? Infinity))[0];

/** Where the owner could start, in FCFA (XAF) a month for the whole company, before VAT. Only ever filled in when they press the button. */
export const SUGGESTED_XAF: Record<string, number> = { micro: 5000, starter: 9000, team: 20000, business: 37500, 'business-plus': 70000 };

/** The sizes in the in-browser preview: the same as a new server starts with. */
export const DEMO_PLANS = (): Plan[] => [
  { id: 'micro', name: 'Micro', summary: 'For a very small team.', priceMonth: null, maxPeople: 5, storageGb: 1, server: 'shared', listed: true },
  { id: 'starter', name: 'Starter', summary: 'For a small team getting organised.', priceMonth: null, maxPeople: 10, storageGb: 2, server: 'shared', listed: true },
  { id: 'team', name: 'Team', summary: 'For a growing team.', priceMonth: null, maxPeople: 25, storageGb: 5, server: 'shared', listed: true },
  { id: 'business', name: 'Business', summary: 'For a company with several teams.', priceMonth: null, maxPeople: 50, storageGb: 10, server: 'shared', listed: true },
  { id: 'business-plus', name: 'Business Plus', summary: 'For a larger company with many teams.', priceMonth: null, maxPeople: 100, storageGb: 25, server: 'shared', listed: true },
  { id: 'enterprise', name: 'Enterprise', summary: 'More than 100 people, on a server of your own. We agree the details with you.', priceMonth: null, maxPeople: null, storageGb: 50, server: 'own', listed: true },
];
