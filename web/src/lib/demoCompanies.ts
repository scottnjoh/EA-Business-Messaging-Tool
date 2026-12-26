import { DEMO_PLANS, placesFor, priceFor, vatOn } from './plans';
import type { Billing, CompaniesApi, CompanyState, Order, Plan, PlatformSettings, Workspace } from './types';

/**
 * Companies, plans and orders for the in-browser preview. The rules mirror the server's
 * (server/db/migrations/0015_companies.sql); like the rest of the preview, never for real data.
 */

export interface DemoCompany {
  id: string;
  name: string;
  country: string;
  size: string;
  house: boolean;
  planId: string | null;
  seats: number | null;
  trialEndsAt: string | null;
  paidUntil: string | null;
  suspended: boolean;
  domain: string | null;
  createdBy: string | null;
  createdAt: string;
  orders: Order[];
  billing?: Billing;
}
interface Store {
  settings: PlatformSettings;
  plans: Plan[];
  companies: DemoCompany[];
}

const KEY = 'eameet.demo.companies.v2';
export const HOUSE_ID = 'co-house';
const PUBLIC_MAIL = /^(gmail|yahoo|hotmail|outlook|live|icloud|proton|protonmail|aol|gmx)\./;

const seed = (houseName: string): Store => ({
  settings: { signupOpen: true, trialDays: 15, trialPeople: 25, trialGb: 1, currency: 'USD', paymentInstructions: '', contactEmail: '' },
  plans: DEMO_PLANS(),
  companies: [{ id: HOUSE_ID, name: houseName, country: '', size: '', house: true, planId: null, seats: null, trialEndsAt: null, paidUntil: null, suspended: false, domain: null, createdBy: null, createdAt: '2026-01-05T09:00:00Z', orders: [] }],
});

/** What this part needs from the rest of the preview. */
export interface DemoHost {
  houseName: string;
  me(): { id: string; email: string; owner: boolean } | null;
  signUp(email: string, code: string): Promise<void>;
  /** Workspaces of a company, with their people. */
  workspacesOf(companyId: string): { id: string; members: Record<string, 'admin' | 'member'> }[];
  companyOf(workspaceId: string): string;
  addWorkspace(name: string, companyId: string): Promise<string>;
  addMe(workspaceId: string): Promise<void>;
  emailOf(userId: string | null): string | null;
  wait(): Promise<unknown>;
}

export function createDemoCompanies(host: DemoHost) {
  const load = (): Store => {
    try {
      return (JSON.parse(localStorage.getItem(KEY) ?? 'null') as Store | null) ?? seed(host.houseName);
    } catch {
      return seed(host.houseName);
    }
  };
  /** Changes the saved data and returns what the change returns. */
  const change = <T>(f: (s: Store) => T): T => {
    const s = load();
    const out = f(s);
    localStorage.setItem(KEY, JSON.stringify(s));
    return out;
  };
  const after = (iso: string | null) => !!iso && new Date(iso).getTime() > Date.now();
  const inDays = (n: number, from: string | null = null) => new Date((after(from) ? new Date(from!).getTime() : Date.now()) + n * 864e5).toISOString();
  const stateOf = (c: DemoCompany): CompanyState =>
    c.house ? 'active' : c.suspended ? 'suspended' : after(c.paidUntil) ? 'active' : after(c.trialEndsAt) ? 'trial' : 'ended';
  const peopleIn = (id: string) => new Set(host.workspacesOf(id).flatMap((w) => Object.keys(w.members)));
  const planOf = (s: Store, c: DemoCompany) => s.plans.find((p) => p.id === c.planId) ?? null;
  const limitOf = (s: Store, c: DemoCompany) => (c.house ? null : after(c.paidUntil) ? c.seats : Math.min(planOf(s, c)?.maxPeople ?? Infinity, s.settings.trialPeople));
  const storageOf = (s: Store, c: DemoCompany) => (c.house || after(c.paidUntil) ? null : s.settings.trialGb);
  const invoicing = (s: Store) => { const x = s.settings.seller; return !!(x?.name && x.niu && (x.mtn || x.orange || x.bank)); };
  const must = <T>(v: T | undefined | null, message = 'Not found'): T => {
    if (v === undefined || v === null) throw new Error(message);
    return v;
  };
  const mine = (s: Store, workspaceId: string): DemoCompany => {
    const c = must(s.companies.find((x) => x.id === host.companyOf(workspaceId)));
    if (!host.workspacesOf(c.id).some((w) => w.members[host.me()?.id ?? ''] === 'admin')) throw new Error('Only company admins can do that');
    return c;
  };
  const ownerOnly = () => {
    if (!host.me()?.owner) throw new Error('Only the platform owner can do that');
  };
  const myDomain = () => {
    const d = host.me()?.email.split('@')[1] ?? '';
    return d && !PUBLIC_MAIL.test(d) ? d : null;
  };
  const joinableNow = () => load().companies.filter((c) => c.domain && c.domain === myDomain() && !c.suspended && !peopleIn(c.id).has(host.me()!.id));

  const api: CompaniesApi = {
    async site() {
      const s = load();
      return { signupOpen: s.settings.signupOpen, trialDays: s.settings.trialDays, trialPeople: s.settings.trialPeople, trialGb: s.settings.trialGb, currency: s.settings.currency, contactEmail: s.settings.contactEmail, unlimitedFiles: true, vatRate: s.settings.vatRate ?? 0, plans: s.plans.filter((p) => p.listed) };
    },
    async sendSignUpCode() {
      await host.wait();
    },
    verifySignUpCode: (email, code) => host.signUp(email, code),
    async create(c) {
      await host.wait();
      const name = c.name.trim();
      if (name.length < 2 || name.length > 60) throw new Error('Enter your company’s name (2 to 60 characters).');
      const id = `co-${Math.random().toString(36).slice(2, 10)}`;
      change((s) => s.companies.push({ ...c, id, name, house: false, planId: c.plan, seats: null, trialEndsAt: inDays(s.settings.trialDays), paidUntil: null, suspended: false, domain: null, createdBy: host.me()!.id, createdAt: new Date().toISOString(), orders: [] }));
      return host.addWorkspace(name, id);
    },
    async joinable() {
      return joinableNow().map(({ id, name }) => ({ id, name }));
    },
    async join(companyId) {
      if (!joinableNow().some((c) => c.id === companyId)) throw new Error('You can’t join that company by yourself. Ask its admin to invite you.');
      const ws = host.workspacesOf(companyId)[0].id;
      await host.addMe(ws);
      return ws;
    },
    async lookInvite() {
      throw new Error('The preview has no email invitations.');
    },
    async acceptInvite() {
      throw new Error('The preview has no email invitations.');
    },
    async overview(workspaceId) {
      const s = load();
      const c = mine(s, workspaceId);
      return {
        id: c.id, name: c.name, house: c.house, state: stateOf(c), planId: c.planId, trialEndsAt: c.trialEndsAt, paidUntil: c.paidUntil,
        people: peopleIn(c.id).size, peopleLimit: limitOf(s, c), storageUsed: 0, storageGb: storageOf(s, c),
        domain: c.domain, myDomain: myDomain(), paymentInstructions: s.settings.paymentInstructions, contactEmail: s.settings.contactEmail,
        billing: c.billing ?? {}, vatRate: s.settings.vatRate ?? 0, invoicing: invoicing(s), orders: c.orders,
      };
    },
    async setDomainJoin(workspaceId, allow) {
      await host.wait();
      change((s) => {
        mine(s, workspaceId).domain = allow ? must(myDomain(), 'Sign in with your company email address to use this. Addresses like Gmail are open to anyone.') : null;
      });
    },
    async order(workspaceId, o) {
      await host.wait();
      return change((s) => {
        const c = mine(s, workspaceId);
        if (![1, 3, 6, 12].includes(o.months)) throw new Error('Choose 1, 3, 6 or 12 months.');
        const p = must(s.plans.find((x) => x.id === o.plan), 'Choose a plan.');
        const places = placesFor(p, must(o.people, 'Enter how many people will use EA Meet.'));
        if (places < peopleIn(c.id).size) throw new Error(`You already have ${peopleIn(c.id).size} people. Order at least that many.`);
        if (p.maxPeople !== null && places > p.maxPeople) throw new Error(`${p.name} covers up to ${p.maxPeople} people. Choose a bigger plan.`);
        const amount = priceFor(p, places, o.months);
        if (amount === null) throw new Error(`The price for ${p.name} isn’t set yet. Contact EA Meet for a quote.`);
        if (c.orders.some((x) => x.status === 'open' && x.clientReference)) throw new Error('We are checking your last payment. You can order again when that is done.');
        if (o.billing) c.billing = o.billing;
        for (const x of c.orders) if (x.status === 'open') x.status = 'cancelled';
        const n = 1001 + s.companies.reduce((sum, x) => sum + x.orders.length, 0);
        const order: Order = {
          id: `or-${n}`, number: `EAM-${n}`, plan: p.name, people: places, months: o.months, unitPrice: amount / o.months, currency: s.settings.currency,
          amount, vatRate: s.settings.vatRate ?? 0, vat: vatOn(amount, s.settings.vatRate, s.settings.currency), total: amount + vatOn(amount, s.settings.vatRate, s.settings.currency),
          seller: invoicing(s) ? s.settings.seller : null, buyer: { name: c.name, country: c.country, ...c.billing }, invoiceNumber: null, clientReference: null, clientPaidFrom: null, clientSaidAt: null, status: 'open', reference: null, createdAt: new Date().toISOString(), paidAt: null, paidUntil: null,
        };
        c.orders.unshift(order);
        return order;
      });
    },
    async reportPayment(workspaceId, orderId, reference, paidFrom) {
      await host.wait();
      return change((s) => {
        const o = must(mine(s, workspaceId).orders.find((x) => x.id === orderId && x.status === 'open'), 'That order is not waiting for payment');
        const ref = reference.replace(/\s+/g, '').toUpperCase();
        if (!/^[A-Z0-9][A-Z0-9./_-]{3,59}$/.test(ref)) throw new Error('Enter the reference exactly as it is in the message about your payment.');
        if (s.companies.some((x) => x.orders.some((y) => y.id !== orderId && y.status !== 'cancelled' && (y.clientReference === ref || y.reference === ref)))) throw new Error('This reference was already used for another order. Check it, or contact us.');
        return Object.assign(o, { clientReference: ref, clientPaidFrom: paidFrom.trim() || null, clientSaidAt: new Date().toISOString() });
      });
    },
    async cancelOrder(workspaceId, orderId) {
      change((s) => {
        must(mine(s, workspaceId).orders.find((o) => o.id === orderId && o.status === 'open'), 'That order can’t be cancelled').status = 'cancelled';
      });
    },
    async platform() {
      ownerOnly();
      const s = load();
      return {
        settings: s.settings,
        plans: s.plans,
        companies: s.companies.map((c) => ({
          id: c.id, name: c.name, country: c.country || null, size: c.size || null, house: c.house, state: stateOf(c), plan: planOf(s, c)?.name ?? null,
          people: peopleIn(c.id).size, peopleLimit: limitOf(s, c), storageUsed: 0, trialEndsAt: c.trialEndsAt, paidUntil: c.paidUntil, createdAt: c.createdAt,
          contact: host.emailOf(c.createdBy), orders: c.orders.filter((o) => o.status !== 'cancelled'),
        })),
      };
    },
    async savePlan(plan) {
      ownerOnly();
      change((s) => Object.assign(must(s.plans.find((p) => p.id === plan.id)), plan));
    },
    async saveSettings(settings) {
      ownerOnly();
      change((s) => { s.settings = { ...settings, currency: settings.currency.trim().toUpperCase() }; });
    },
    async companyAction(companyId, action) {
      ownerOnly();
      change((s) => {
        const c = must(s.companies.find((x) => x.id === companyId && !x.house));
        c.suspended = action === 'pause';
      });
    },
    async markPaid(orderId, reference) {
      ownerOnly();
      change((s) => {
        const c = must(s.companies.find((x) => x.orders.some((o) => o.id === orderId)));
        const o = must(c.orders.find((x) => x.id === orderId && x.status === 'open'), 'That order is not waiting for payment');
        c.planId = s.plans.find((p) => p.name === o.plan)?.id ?? c.planId;
        c.seats = o.people;
        c.paidUntil = inDays(o.months * 30, c.paidUntil);
        Object.assign(o, { status: 'paid', paidAt: new Date().toISOString(), paidUntil: c.paidUntil, reference: reference.trim() || o.clientReference || null,
          invoiceNumber: o.seller ? `EA-${new Date().getFullYear()}-${String(1 + s.companies.reduce((k, x) => k + x.orders.filter((y) => y.invoiceNumber).length, 0)).padStart(4, '0')}` : null });
      });
    },
  };

  return {
    api,
    /** Refuses when the company can't take one more person. */
    checkRoom(workspaceId: string) {
      const s = load();
      const c = must(s.companies.find((x) => x.id === host.companyOf(workspaceId)));
      const top = limitOf(s, c);
      if (stateOf(c) === 'ended') throw new Error('The plan has ended. A company admin can choose one under Company and billing.');
      if (top !== null && peopleIn(c.id).size >= top) throw new Error(`Your plan covers ${top} people. A company admin can add more under Company and billing.`);
    },
    /** The company part of a workspace, for the "trial ends" notice. */
    summary(companyId: string): Workspace['company'] {
      const s = load();
      const c = s.companies.find((x) => x.id === companyId);
      return c ? { house: c.house, state: stateOf(c), trialEndsAt: c.trialEndsAt, storageGb: storageOf(s, c) } : undefined;
    },
  };
}
