import { money, plural } from './format';
import type { Order, Plan } from './types';

/**
 * One plan whose price follows the number of people: so much for the first few, then so much for
 * each extra person. Larger companies get a server of their own, by agreement.
 */

/** The places that go with so many people: never fewer than the price covers. */
export const placesFor = (p: Plan, people: number) => (p.basePeople ? Math.max(people, p.basePeople) : p.maxPeople ?? people);
/** The price before VAT for so many people, for a month or for a year paid at once (never more than twelve months). */
export function priceFor(p: Plan, people: number, yearly = false): number | null {
  if (p.priceMonth === null) return null;
  const extra = p.basePeople ? Math.max(0, people - p.basePeople) : 0;
  const month = p.priceMonth + extra * (p.extraMonth ?? 0);
  if (!yearly) return month;
  return p.priceYear == null ? month * 12 : Math.min(p.priceYear + extra * (p.extraYear ?? (p.extraMonth ?? 0) * 12), month * 12);
}
/** VAT on an amount; the CFA franc has no cents. */
export const vatOn = (amount: number, rate = 0, currency = 'XAF') => { const f = currency === 'XAF' ? 1 : 100; return Math.round((amount * rate * f) / 100) / f; };
/** What there is to pay for an order, with VAT. */
export const due = (o: Order) => o.total ?? o.amount;

export const planPeople = (p: Plan) => (p.maxPeople === null ? 'Any number of people' : `Up to ${plural(p.maxPeople, 'person', 'people')}`);
export const planServer = (p: Plan) => (p.server === 'own' ? 'Your own server' : 'Shared server');
export const planFiles = (p: Plan, unlimited?: boolean) => (unlimited ? 'unlimited storage for files' : `${p.storageGb} GB for files`);
/** For so many people: "FCFA 19,000 a month". */
export const planPrice = (p: Plan, currency: string, people = 1, yearly = false) => {
  const n = priceFor(p, people, yearly);
  return n === null ? 'Ask for a price' : n === 0 ? 'Free' : yearly ? `${money(n, currency)} a year` : `${money(n, currency)} a month`;
};
/** How much cheaper a year is than twelve months, in whole percent, rounded down: true for any number of people. */
export const yearSaves = (p: Plan) => {
  if (!p.priceMonth) return 0;
  const less = (year: number, month: number) => Math.floor((1 - Math.min(year, month * 12) / (month * 12)) * 100 + 1e-9);
  const base = less(p.priceYear ?? Infinity, p.priceMonth);
  return p.basePeople && p.extraMonth ? Math.min(base, less(p.extraYear ?? Infinity, p.extraMonth)) : base;
};
/** The same for all plans together: what is true for every one of them. */
export const allYearSave = (plans: Plan[]) => { const l = plans.filter((p) => p.priceMonth); return l.length ? Math.min(...l.map(yearSaves)) : 0; };

export const fits = (p: Plan, people: number) => p.maxPeople === null || p.maxPeople >= people;
/** The smallest size that so many people fit in. */
export const fitPlan = (plans: Plan[], people: number): Plan | undefined =>
  plans.filter((p) => fits(p, people)).sort((a, b) => (a.maxPeople ?? Infinity) - (b.maxPeople ?? Infinity))[0];

/**
 * Where the owner could start, in FCFA (XAF), before VAT. Chosen in December 2026: a team of 4 costs
 * less than with the big tools, and two such teams pay for the server. A year is 11.25 months.
 * Only ever filled in when they press the button.
 */
export const SUGGESTED_XAF: Record<string, Pick<Plan, 'priceMonth' | 'priceYear' | 'extraMonth' | 'extraYear'>> = {
  company: { priceMonth: 7000, priceYear: 78_750, extraMonth: 2000, extraYear: 22_500 },
};

/** The plans in the in-browser preview: the same as a new server starts with. */
export const DEMO_PLANS = (): Plan[] => [
  { id: 'company', name: 'Company', summary: 'For companies of up to 100 people. The price follows the number of people.', priceMonth: null, basePeople: 4, extraMonth: null, extraYear: null, maxPeople: 100, storageGb: 25, server: 'shared', listed: true },
  { id: 'enterprise', name: 'Enterprise', summary: 'More than 100 people, on a server of your own. We agree the details with you.', priceMonth: null, maxPeople: null, storageGb: 50, server: 'own', listed: true },
];
