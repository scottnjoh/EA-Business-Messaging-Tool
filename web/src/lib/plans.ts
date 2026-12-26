import { money, plural } from './format';
import type { Plan } from './types';

/**
 * Plans are server sizes: a place on the shared server for up to so many people, at one price
 * a month for the whole company. The largest one is a server of the client's own, by agreement.
 */

export const planPeople = (p: Plan) => (p.maxPeople === null ? 'Any number of people' : `Up to ${plural(p.maxPeople, 'person', 'people')}`);
export const planServer = (p: Plan) => (p.server === 'own' ? 'Your own server' : 'Shared server');
export const planPrice = (p: Plan, currency: string) => (p.priceMonth === null ? 'Ask for a price' : p.priceMonth === 0 ? 'Free' : `${money(p.priceMonth, currency)} a month`);

/** What a year paid at once costs: never more than twelve months. */
export const yearPrice = (p: Plan) => (p.priceMonth === null ? null : Math.min(p.priceYear ?? Infinity, p.priceMonth * 12));
/** How much cheaper a year is than twelve months, in whole percent, rounded down. */
export const yearSaves = (p: Plan) => (p.priceMonth ? Math.floor((1 - yearPrice(p)! / (p.priceMonth * 12)) * 100 + 1e-9) : 0);
/** The same for all sizes together: what is true for every one of them. */
export const allYearSave = (plans: Plan[]) => { const l = plans.filter((p) => p.priceMonth); return l.length ? Math.min(...l.map(yearSaves)) : 0; };
export const planYear = (p: Plan, currency: string) => (p.priceMonth ? `${money(yearPrice(p)!, currency)} a year` : planPrice(p, currency));

export const fits = (p: Plan, people: number) => p.maxPeople === null || p.maxPeople >= people;
/** The smallest size that so many people fit in. */
export const fitPlan = (plans: Plan[], people: number): Plan | undefined =>
  plans.filter((p) => fits(p, people)).sort((a, b) => (a.maxPeople ?? Infinity) - (b.maxPeople ?? Infinity))[0];

/**
 * Where the owner could start, in FCFA (XAF) for the whole company, before VAT: [a month, a year].
 * Chosen in December 2026 to be 25% (monthly) and 30% (yearly) under USD 4 per person at 613 FCFA.
 * Only ever filled in when they press the button.
 */
export const SUGGESTED_XAF: Record<string, [month: number, year: number]> = {
  micro: [9150, 103_000], starter: [18_300, 206_000], team: [45_900, 515_000], business: [91_900, 1_030_000], 'business-plus': [183_500, 2_060_000],
};

/** The sizes in the in-browser preview: the same as a new server starts with. */
export const DEMO_PLANS = (): Plan[] => [
  { id: 'micro', name: 'Micro', summary: 'For a very small team.', priceMonth: null, maxPeople: 5, storageGb: 1, server: 'shared', listed: true },
  { id: 'starter', name: 'Starter', summary: 'For a small team getting organised.', priceMonth: null, maxPeople: 10, storageGb: 2, server: 'shared', listed: true },
  { id: 'team', name: 'Team', summary: 'For a growing team.', priceMonth: null, maxPeople: 25, storageGb: 5, server: 'shared', listed: true },
  { id: 'business', name: 'Business', summary: 'For a company with several teams.', priceMonth: null, maxPeople: 50, storageGb: 10, server: 'shared', listed: true },
  { id: 'business-plus', name: 'Business Plus', summary: 'For a larger company with many teams.', priceMonth: null, maxPeople: 100, storageGb: 25, server: 'shared', listed: true },
  { id: 'enterprise', name: 'Enterprise', summary: 'More than 100 people, on a server of your own. We agree the details with you.', priceMonth: null, maxPeople: null, storageGb: 50, server: 'own', listed: true },
];
