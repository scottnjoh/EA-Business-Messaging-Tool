import type { CompanyState, Order, Plan, PlatformSettings } from './types';
import type { Lane } from './console';
import { DEMO_PLANS, placesFor } from './plans';
import { demoAgents } from './consoleAgents';
import { camel } from './serverCompanies';
import { DEMO_PASSWORD } from './demoBackend';

/**
 * What the console knows about clients (server/src/clients.mjs): names, numbers and orders,
 * never messages or files.
 */

/** paid: up to date. overdue: paid before, not now. trialOver: never paid, and the trial ended. */
export type PaymentState = 'paid' | 'trial' | 'overdue' | 'trial_over';

export interface ConsoleClient {
  id: string;
  name: string;
  country: string | null;
  size: string | null;
  /** The company that runs EA Meet. */
  house: boolean;
  notes: string;
  createdAt: string;
  state: CompanyState;
  payment: PaymentState;
  /** Why it is deactivated: by hand, or because it didn't pay. */
  pauseReason: 'manual' | 'unpaid' | null;
  /** When the trial or what they paid for ends, or ended. */
  endsAt: string | null;
  graceUntil: string | null;
  planId: string | null;
  plan: string | null;
  people: number;
  peopleLimit: number | null;
  storageUsed: number;
  storageGb: number | null;
  contact: string | null;
  contactName: string | null;
  /** The last day someone there used EA Meet (in the last 30 days). */
  lastDay: string | null;
  active7: number;
  active30: number;
  messages7: number;
  messages30: number;
  calls30: number;
  minutes30: number;
  openOrder: Order | null;
  setup: { adminIn: boolean; invited: boolean; teamIn: boolean; message: boolean; call: boolean; paid: boolean };
}

export interface Day { day: string; people: number; messages: number; calls: number }

export interface ServerState {
  memory: { total: number; free: number };
  disk: { total: number; free: number } | null;
  /** Where shared files are kept when not on this server (docs/FILES.md): waiting = sent over an hour ago and still not there. */
  bucket?: { name: string; bytes: number; waiting: number; buckets: number } | null;
  database: number;
  load: number;
  cpus: number;
  startedAt: string;
  lastBackup: string | null;
  mail: string;
  relay: boolean;
  connections: number;
  people: number;
  calls: number;
}

export type ConsoleSettings = PlatformSettings & { autoPause: boolean; graceDays: number };

export interface ConsoleOverview {
  clients: ConsoleClient[];
  days: Day[];
  settings: ConsoleSettings;
  plans: Plan[];
  system: ServerState;
  /** What the shared server has room for, the places promised to clients, and the people who are really there. */
  room: { people: number; gb: number; peopleGiven: number; peopleUsed: number; gbGiven: number };
  /** Whether the owner looking at this uses two-step sign-in. */
  myTwoStep?: boolean;
  /** Problems people reported that nobody has dealt with yet. */
  reports?: number;
}

/** An online version of EA Meet, as it answered just now. up = null: it has no address yet. */
export interface Instance {
  lane: Lane;
  name: string;
  url: string | null;
  up: boolean | null;
  ms?: number;
  commit?: string | null;
  branch?: string | null;
  people?: number;
  calls?: number;
  startedAt?: string | null;
}

export interface ClientDetail {
  people: { id: string; name: string; email: string; admin: boolean; joined: boolean; lastDay: string | null }[];
  orders: Order[];
  days: Day[];
  /** Where this client's files are kept at Wasabi. Empty until its first file; null without Wasabi. */
  bucket?: string | null;
  /** Places in its free trial, when it isn't the usual number. */
  trialPeople?: number | null;
}

/** Someone in the house company; admin = may open the console. */
export interface ConsolePerson { id: string; name: string; email: string; admin: boolean; twoStep: boolean; joined: boolean }

export interface AdministratorsReport {
  /** The administrator who is looking. */
  me: string;
  people: ConsolePerson[];
  changes: { at: string; what: 'added' | 'removed' | 'left'; name: string; email: string; byName: string | null }[];
}

export interface NewClient {
  name: string;
  country: string;
  size: string;
  plan: string;
  trialDays?: number;
  payment?: { people?: number; months: number; amount: number; reference: string };
  admin: { name: string; email: string };
  colleagues: string[];
  channels: string[];
}

export interface Onboarded { companyId: string; name: string; emails: { email: string; sent: boolean }[] }

const DAY = 864e5;
const daysTo = (iso: string, now: number) => Math.ceil((new Date(iso).getTime() - now) / DAY);
const inDays = (n: number) => (n <= 0 ? 'today' : n === 1 ? 'tomorrow' : `in ${n} days`);

export interface Attention { id: string; text: string; level: 'high' | 'normal'; clientId?: string; page?: 'environments' | 'plans' | 'agents' }

/** What the owner should look at, most urgent first. */
export function attention(o: ConsoleOverview, instances: Instance[] | null, now = Date.now()): Attention[] {
  const out: Attention[] = [];
  const add = (level: Attention['level'], id: string, text: string, to: Pick<Attention, 'clientId' | 'page'> = {}) => out.push({ level, id, text, ...to });
  for (const i of instances ?? []) if (i.up === false) add('high', `down-${i.lane}`, `${i.name} does not answer.`, { page: 'environments' });
  const { disk, memory, lastBackup, mail } = o.system;
  if (disk && disk.free / disk.total < 0.2) add('high', 'disk', `The server’s disk is ${Math.round((1 - disk.free / disk.total) * 100)}% full.`);
  if (memory.free / memory.total < 0.08) add('high', 'memory', 'The server is short of memory.');
  if (o.system.bucket?.waiting) add('high', 'bucket', `${o.system.bucket.waiting} shared ${o.system.bucket.waiting === 1 ? 'file is' : 'files are'} not at Wasabi yet. Check the storage key.`);
  if (lastBackup && now - new Date(lastBackup).getTime() > 1.5 * DAY) add('high', 'backup', `The last backup is from ${new Date(lastBackup).toLocaleDateString('en-GB', { day: 'numeric', month: 'long' })}. There should be one every night.`);
  // Files at Wasabi take no room here. Promised places cost nothing until people come, so only real people make it full.
  const { people, peopleGiven, peopleUsed, gb, gbGiven } = o.room;
  const full = Math.max(peopleUsed / people, o.system.bucket ? 0 : gbGiven / gb);
  if (full >= 0.8) add(full >= 1 ? 'high' : 'normal', 'room', full >= 1 ? 'The shared server is full. Make it bigger before you add clients.' : `The shared server is ${Math.round(full * 100)}% full. Plan a bigger one.`, { page: 'plans' });
  else if (peopleGiven > people) add('normal', 'room', `The server is not full: ${peopleUsed} of ${people} places are used. But clients were promised ${peopleGiven}. Give free trials fewer places, or raise the room for people.`, { page: 'plans' });
  if (o.myTwoStep === false) add('high', 'two-step', 'Turn on two-step sign-in for your own account: in EA Meet, open Settings, then Privacy and security. This console opens every client.');
  if (o.reports) add('high', 'reports', `${o.reports === 1 ? 'Someone reported a problem' : `${o.reports} people reported a problem`}. Read ${o.reports === 1 ? 'it' : 'them'} under Agents.`, { page: 'agents' });
  if (mail === 'none') add('high', 'mail', 'Email is not set up, so nobody can be invited.');
  for (const c of o.clients) {
    if (c.house) continue;
    const to = { clientId: c.id };
    if (c.openOrder?.clientReference) add('high', `order-${c.id}`, `${c.name} says it has paid ${c.openOrder.number}. Reference: ${c.openOrder.clientReference}.`, to);
    else if (c.openOrder) add('normal', `order-${c.id}`, `${c.name} has an order that isn’t paid yet: ${c.openOrder.number}.`, to);
    if (c.state === 'suspended') {
      if (c.pauseReason === 'unpaid') add('normal', `off-${c.id}`, `${c.name} is deactivated because it hasn’t paid.`, to);
      continue;
    }
    if (c.payment === 'overdue') add('high', `due-${c.id}`, `${c.name} has not renewed its plan.`, to);
    else if (c.payment === 'trial_over') add('high', `due-${c.id}`, `${c.name}’s free trial is over and it has no plan.`, to);
    else if (c.endsAt && daysTo(c.endsAt, now) <= 7) add('normal', `soon-${c.id}`, `${c.name}’s ${c.payment === 'trial' ? 'free trial' : 'plan'} ends ${inDays(daysTo(c.endsAt, now))}.`, to);
    const age = (now - new Date(c.createdAt).getTime()) / DAY;
    if (!c.setup.adminIn) { if (age > 2) add('normal', `in-${c.id}`, `Nobody at ${c.name} has signed in yet.`, to); }
    else if (age > 14 && (!c.lastDay || now - new Date(c.lastDay).getTime() > 14 * DAY)) add('normal', `quiet-${c.id}`, `Nobody at ${c.name} has used EA Meet for two weeks.`, to);
    if (c.peopleLimit && c.people >= c.peopleLimit) add('normal', `full-${c.id}`, `${c.name} has reached its ${c.peopleLimit} people.`, to);
    if (c.storageGb && c.storageUsed > c.storageGb * 1024 ** 3 * 0.9) add('normal', `files-${c.id}`, `${c.name} has nearly used its ${c.storageGb} GB for files.`, to);
  }
  return out.sort((a, b) => Number(b.level === 'high') - Number(a.level === 'high'));
}

/** "Sales Team" as a channel name: "sales-team". */
export const channelName = (s: string) => s.trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9_-]+/g, '-').replace(/^[-_]+|[-_]+$/g, '').slice(0, 80);

// ---------- Demo mode ----------

const at = (d: number) => new Date(Date.now() + d * DAY).toISOString();
const dayAt = (d: number) => at(d).slice(0, 10);
const allDone = { adminIn: true, invited: true, teamIn: true, message: true, call: true, paid: true };
const base = (id: string, name: string, x: Partial<ConsoleClient>): ConsoleClient => ({
  id, name, country: 'Cameroon', size: '11-50', house: false, notes: '', createdAt: at(-60), state: 'active', payment: 'paid', pauseReason: null, endsAt: at(120), graceUntil: null,
  planId: 'company', plan: 'Company', people: 14, peopleLimit: 20, storageUsed: 1.4e9, storageGb: null, contact: `admin@${id}.example`, contactName: 'Company admin', lastDay: dayAt(0),
  active7: 11, active30: 13, messages7: 420, messages30: 1730, calls30: 38, minutes30: 910, openOrder: null, setup: { ...allDone }, ...x,
});
const demoOrder = (n: number, x: Partial<Order>): Order => ({ id: `o${n}`, number: `EA-${1000 + n}`, plan: 'Company', people: 20, months: 3, unitPrice: 43000, currency: 'XAF', amount: 129000, status: 'paid', reference: 'Bank transfer', createdAt: at(-20), paidAt: at(-19), paidUntil: at(70), ...x });

function seed() {
  const clients: ConsoleClient[] = [
    base('house', 'Acme Advisory', { house: true, planId: null, plan: null, peopleLimit: null, storageGb: null, endsAt: null, people: 6, active7: 6, active30: 6, contact: 'scotty@acme.com', contactName: 'Scotty N.' }),
    base('kribi', 'Kribi Logistics', { contactName: 'Paul Essomba', people: 18 }),
    base('mbalmayo', 'Mbalmayo Clinic', { contactName: 'Dr Ruth Ngo', size: '51-200', people: 41, peopleLimit: 45, active7: 33, active30: 39, messages7: 960, messages30: 3900, calls30: 71, minutes30: 1480, endsAt: at(5) }),
    base('savane', 'Savane Foods', { contactName: 'Ibrahim Sali', state: 'ended', payment: 'overdue', endsAt: at(-4), people: 9, active7: 6, active30: 8, messages7: 80, messages30: 510, calls30: 9, minutes30: 120 }),
    base('atlas', 'Atlas Studio', { contactName: 'Lea Mbarga', size: '1-10', createdAt: at(-9), state: 'trial', payment: 'trial', endsAt: at(21), people: 4, peopleLimit: 10, storageGb: 1, storageUsed: 6e7, active7: 3, active30: 3, messages7: 46, messages30: 46, calls30: 0, minutes30: 0,
      openOrder: demoOrder(7, { plan: 'Company', people: 10, months: 3, amount: 64500, unitPrice: 21500, clientReference: 'MP261226.0912.A48213', clientPaidFrom: '677 00 00 00', clientSaidAt: at(-0.1), status: 'open', reference: null, paidAt: null, paidUntil: null, createdAt: at(-1) }), setup: { ...allDone, call: false, paid: false } }),
    base('douala', 'Douala Print', { contactName: 'Eric Fotso', state: 'suspended', payment: 'overdue', pauseReason: 'unpaid', endsAt: at(-18), people: 7, active7: 0, active30: 4, messages7: 0, messages30: 60, calls30: 1, minutes30: 12, lastDay: dayAt(-11) }),
  ];
  return {
    clients,
    settings: { signupOpen: true, trialDays: 15, trialPeople: 25, trialGb: 1, currency: 'XAF', paymentInstructions: '', contactEmail: '', autoPause: true, graceDays: 7, serverPeople: 250, serverGb: 80 } as ConsoleSettings,
    plans: DEMO_PLANS(),
    orders: { kribi: [demoOrder(3, {})], mbalmayo: [demoOrder(2, { people: 45, months: 6, amount: 567000, unitPrice: 94500, paidUntil: at(5) })], savane: [demoOrder(1, { paidUntil: at(-4) })] } as Record<string, Order[]>,
    invited: {} as Record<string, string[]>,
    places: {} as Record<string, number | null>,
    team: [
      { id: 'scotty', name: 'Scotty N.', email: 'scotty@acme.com', admin: true, twoStep: true, joined: true },
      { id: 'amara', name: 'Amara Diallo', email: 'amara@acme.com', admin: false, twoStep: false, joined: true },
      { id: 'nadia', name: 'Nadia Fouda', email: 'nadia@acme.com', admin: false, twoStep: true, joined: true },
      { id: 'joel', name: 'Joel Tabi', email: 'joel@acme.com', admin: false, twoStep: false, joined: false },
    ] as ConsolePerson[],
    teamChanges: [] as AdministratorsReport['changes'],
  };
}
let store = seed();
export const resetDemoClients = () => { store = seed(); };

/** A month of made-up but steady numbers: busy weekdays, quiet weekends. */
const demoDays = (scale: number): Day[] => Array.from({ length: 30 }, (_, i) => {
  const day = dayAt(i - 29);
  const weekend = [0, 6].includes(new Date(day).getUTCDay());
  const wave = (weekend ? 0.18 : 0.8) + ((i * 37) % 11) / 40 + i / 120;
  return { day, people: Math.round(scale * wave), messages: Math.round(scale * 5.2 * wave), calls: Math.round(scale * 0.14 * wave) };
});

export async function demoClientAction(action: string, b: Record<string, unknown>): Promise<unknown> {
  await new Promise((r) => setTimeout(r, 120));
  const c = store.clients.find((x) => x.id === b.id);
  const need = () => { if (!c || (c.house && action !== 'client' && action !== 'notes')) throw new Error('This company runs EA Meet and can’t be changed here'); return c; };
  const plan = (id: unknown) => { const p = store.plans.find((x) => x.id === id); if (!p) throw new Error('Choose a plan.'); return p; };
  const activate = (x: ConsoleClient, o: Order) => {
    const from = x.payment === 'paid' && x.endsAt ? new Date(x.endsAt).getTime() : Date.now();
    const until = new Date(from + o.months * 30.4 * DAY).toISOString();
    const paid: Order = { ...o, status: 'paid', paidAt: at(0), paidUntil: until };
    Object.assign(x, { payment: 'paid', endsAt: until, openOrder: null, peopleLimit: o.people, plan: o.plan, state: x.pauseReason === 'manual' ? 'suspended' : 'active', pauseReason: x.pauseReason === 'manual' ? 'manual' : null });
    x.setup.paid = true;
    store.orders[x.id] = [paid, ...(store.orders[x.id] ?? [])];
    return { order: paid };
  };
  switch (action) {
    case 'overview':
      return structuredClone({
        clients: store.clients, settings: store.settings, plans: store.plans, days: demoDays(70), myTwoStep: true, reports: 1,
        room: store.clients.filter((x) => x.state === 'active' || x.state === 'trial').reduce(
          (r, x) => ({ ...r, peopleGiven: r.peopleGiven + (x.peopleLimit ?? x.people), peopleUsed: r.peopleUsed + x.people, gbGiven: r.gbGiven + (x.storageGb ?? 0) }),
          { people: store.settings.serverPeople ?? 50, gb: store.settings.serverGb ?? 30, peopleGiven: 0, peopleUsed: 0, gbGiven: 0 }),
        system: { memory: { total: 2.1e9, free: 9e8 }, disk: { total: 5.5e10, free: 3.9e10 }, database: 6.2e7, load: 0.2, cpus: 1, startedAt: at(-3), lastBackup: at(-0.4), bucket: { name: 'ea-meet', bytes: 6.2e9, waiting: 0, buckets: 7 }, mail: 'mailersend', relay: true, connections: 23, people: 19, calls: 2 },
      });
    case 'administrators': return structuredClone({ me: 'scotty', people: store.team, changes: store.teamChanges }) satisfies AdministratorsReport;
    case 'admin_add':
    case 'admin_remove': {
      if (b.password !== DEMO_PASSWORD) throw new Error('That is not your password.');
      const p = store.team.find((x) => x.id === b.userId);
      if (!p) throw new Error('Choose a person.');
      p.admin = action === 'admin_add';
      store.teamChanges.unshift({ at: at(0), what: p.admin ? 'added' : 'removed', name: p.name, email: p.email, byName: 'Scotty N.' });
      return { ok: true };
    }
    case 'agents': return demoAgents(b.id as string | undefined);
    case 'reportDone': return { ok: true };
    case 'instances':
      return { instances: [
        { lane: 'dev', name: 'Development', url: null, up: null },
        { lane: 'staging', name: 'Staging', url: 'https://staging.example.com', up: true, ms: 84, commit: 'a'.repeat(40), branch: 'staging', people: 1, calls: 0, startedAt: at(-1) },
        { lane: 'main', name: 'Production', url: 'https://meet.example.com', up: true, ms: 71, commit: 'b'.repeat(40), branch: 'main', people: 19, calls: 2, startedAt: at(-3) }] };
    case 'client': {
      if (!c) throw new Error('That company no longer exists.');
      const invited = store.invited[c.id] ?? [];
      const people = Array.from({ length: Math.max(1, c.people - invited.length) }, (_, i) => ({ id: `${c.id}-${i}`, name: i ? `Colleague ${i}` : c.contactName ?? 'Admin', email: i ? `person${i}@${c.id}.example` : c.contact ?? '', admin: i === 0, joined: c.setup.adminIn, lastDay: c.setup.adminIn && c.lastDay ? new Date(new Date(c.lastDay).getTime() - (i % 9) * DAY).toISOString().slice(0, 10) : null }));
      return structuredClone({ trialPeople: store.places[c.id] ?? null, bucket: `ea-meet-${c.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-1f2e3d4c`, people: [...people, ...invited.map((e) => ({ id: e, name: e.split('@')[0], email: e, admin: false, joined: false, lastDay: null }))], orders: [...(c.openOrder ? [c.openOrder] : []), ...(store.orders[c.id] ?? [])], days: demoDays(c.active30).map((d) => (c.lastDay && d.day <= c.lastDay ? d : { ...d, people: 0, messages: 0, calls: 0 })) });
    }
    case 'onboard': {
      const n = b as unknown as NewClient;
      if (store.clients.some((x) => x.name.toLowerCase() === n.name.trim().toLowerCase())) throw new Error(`There is already a company called ${n.name.trim()}.`);
      const p = plan(n.plan);
      const id = `c${store.clients.length + 1}`;
      const made = base(id, n.name.trim(), { country: n.country, size: n.size, createdAt: at(0), planId: p.id, plan: p.name, state: 'trial', payment: 'trial', endsAt: at(n.trialDays ?? 0), people: 1 + n.colleagues.length, peopleLimit: Math.min(p.maxPeople ?? Infinity, store.settings.trialPeople), storageUsed: 0, storageGb: 1, contact: n.admin.email, contactName: n.admin.name,
        lastDay: null, active7: 0, active30: 0, messages7: 0, messages30: 0, calls30: 0, minutes30: 0, setup: { adminIn: false, invited: n.colleagues.length > 0, teamIn: false, message: false, call: false, paid: false } });
      store.clients.splice(1, 0, made);
      store.invited[id] = n.colleagues;
      if (n.payment) activate(made, demoOrder(20 + store.clients.length, { plan: p.name, ...n.payment, people: placesFor(p, n.payment.people ?? 1), unitPrice: 0, status: 'open' }));
      return { companyId: id, name: made.name, emails: [n.admin.email, ...n.colleagues].map((email) => ({ email, sent: true })) } satisfies Onboarded;
    }
    case 'company': {
      const x = need();
      if (b.do === 'pause') Object.assign(x, { state: 'suspended', pauseReason: 'manual' });
      if (b.do === 'resume') Object.assign(x, { state: x.payment === 'paid' ? 'active' : x.payment === 'trial' ? 'trial' : 'ended', pauseReason: null });
      return { ok: true };
    }
    case 'payment':
      return activate(need(), demoOrder(40 + Math.floor(Math.random() * 900), { plan: plan(b.plan).name, people: placesFor(plan(b.plan), b.people as number), months: b.months as number, amount: b.amount as number, reference: b.reference as string, status: 'open' }));
    case 'paid': {
      const x = store.clients.find((y) => y.openOrder?.id === b.orderId);
      if (!x) throw new Error('That order is not waiting for payment');
      return activate(x, { ...x.openOrder!, reference: (b.reference as string) || x.openOrder!.clientReference || null });
    }
    case 'notfound': {
      const x = store.clients.find((y) => y.openOrder?.id === b.orderId && y.openOrder?.clientReference);
      if (!x) throw new Error('That order is not waiting for payment');
      x.openOrder = { ...x.openOrder!, clientReference: null, clientPaidFrom: null, clientSaidAt: null };
      return { order: x.openOrder };
    }
    case 'seller': Object.assign(store.settings, { seller: camel(b.seller), vatRate: b.vatRate }); return { ok: true };
    case 'notes': if (c) c.notes = String(b.notes); return { ok: true };
    case 'places': { const x = need(); store.places[x.id] = b.people as number | null; x.peopleLimit = (b.people as number | null) ?? store.settings.trialPeople; return { ok: true }; }
    case 'resend': return { ok: true };
    case 'rule': Object.assign(store.settings, { autoPause: b.on, graceDays: b.days }); return { ok: true };
    case 'plan': { const p = b.plan as Record<string, unknown>; Object.assign(plan(p.id), { name: p.name, summary: p.summary, prices: p.prices, minPeople: p.min_people, maxPeople: p.max_people, storageGb: p.storage_gb, listed: p.listed }); return { ok: true }; }
    case 'settings': { const s = b.settings as Record<string, unknown>; Object.assign(store.settings, { signupOpen: s.signup_open, trialDays: s.trial_days, trialPeople: s.trial_people, trialGb: s.trial_gb, currency: s.currency, paymentInstructions: s.payment_instructions, contactEmail: s.contact_email, serverPeople: s.server_people, serverGb: s.server_gb }); return { ok: true }; }
    default: throw new Error('Unknown action');
  }
}
