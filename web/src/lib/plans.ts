import { money, plural } from './format';
import type { Order, Plan } from './types';

/**
 * One price per person a month, for at least so many people, lower for a longer commitment. Companies too large for the shared server get
 * one of their own, by agreement.
 */

/** The places that go with so many people: never fewer than the least that is paid for. */
export const placesFor = (p: Plan, people: number) => (p.minPeople ? Math.max(people, p.minPeople) : p.maxPeople ?? people);
/** The fewest people a client pays for. */
export const fewest = (plans: Plan[]) => plans.find((p) => p.minPeople)?.minPeople ?? 1;
/** How many months a client can pay for at once: the longer, the lower the price a month. */
export const TERMS = [1, 3, 6, 12] as const;
export const termName = (months: number) => (months === 12 ? plural(1, 'year') : plural(months, 'month'));
/** The price before VAT of one month, per person, when so many months are paid at once. */
export const eachFor = (p: Plan, months: number): number | null => p.prices?.[months] ?? null;
/** What so many people pay for so many months. */
export function priceFor(p: Plan, people: number, months: number): number | null {
  const each = eachFor(p, months);
  return each === null ? null : each * months * (p.minPeople ? Math.max(people, p.minPeople) : 1);
}
/** VAT on an amount; the CFA franc has no cents. */
export const vatOn = (amount: number, rate = 0, currency = 'XAF') => { const f = currency === 'XAF' ? 1 : 100; return Math.round((amount * rate * f) / 100) / f; };
/** What there is to pay for an order, with VAT. */
export const due = (o: Order) => o.total ?? o.amount;

export const planPeople = (p: Plan) => (p.maxPeople === null ? 'Any number of people' : `Up to ${plural(p.maxPeople, 'person', 'people')}`);
export const planServer = (p: Plan) => (p.server === 'own' ? 'Your own server' : 'Shared server');
export const planFiles = (p: Plan, unlimited?: boolean) => (unlimited ? 'unlimited storage for files' : `${p.storageGb} GB for files`);
/** The lowest price a month for so many people: "from FCFA 20,800 a month". */
export const planPrice = (p: Plan, currency: string, people = 1) => {
  const year = priceFor(p, people, 12);
  return year === null ? 'Ask for a price' : year === 0 ? 'Free' : `from ${money(year / 12, currency)} a month`;
};
/** How much cheaper a month is with a longer commitment than month by month, in whole percent, rounded down. */
export const saves = (p: Plan, months: number) => (p.prices?.[1] ? Math.floor((1 - eachFor(p, months)! / p.prices[1]) * 100 + 1e-9) : 0);

export const fits = (p: Plan, people: number) => p.maxPeople === null || p.maxPeople >= people;
/** The smallest size that so many people fit in. */
export const fitPlan = (plans: Plan[], people: number): Plan | undefined =>
  plans.filter((p) => fits(p, people)).sort((a, b) => (a.maxPeople ?? Infinity) - (b.maxPeople ?? Infinity))[0];

/**
 * Where the owner could start, in FCFA (XAF). Chosen in December 2026: 10, 12, 14 and 15% below what
 * the best-known tool costs per person a month (2,452), rounded down. At least 4 people; two teams
 * of 4 pay for the server. Only ever filled in when they press the button.
 */
export const SUGGESTED_XAF: Record<string, Pick<Plan, 'prices'>> = {
  company: { prices: { 1: 2200, 3: 2150, 6: 2100, 12: 2080 } },
};

/** The plans in the in-browser preview: the same as a new server starts with. */
export const DEMO_PLANS = (): Plan[] => [
  { id: 'company', name: 'Company', summary: 'For companies of up to 100 people. The price follows the number of people.', prices: null, minPeople: 4, maxPeople: 100, storageGb: 25, server: 'shared', listed: true },
  { id: 'enterprise', name: 'Enterprise', summary: 'More than 100 people, on a server of your own. We agree the details with you.', prices: null, maxPeople: null, storageGb: 50, server: 'own', listed: true },
];
