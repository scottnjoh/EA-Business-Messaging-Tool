import { demoConsole } from '../lib/console';
import { demoClientAction, type AdministratorsReport, type ClientDetail, type ConsoleOverview, type ConsoleSettings, type Instance, type NewClient, type Onboarded } from '../lib/consoleClients';
import type { AgentsReport } from '../lib/consoleAgents';
import { camel, planRow } from '../lib/serverCompanies';
import type { Plan, PlatformSettings, Seller } from '../lib/types';
import { DEMO_PASSWORD, DEMO_SIGN_IN_CODE } from '../lib/demoBackend';
import { passwordProblem } from '../lib/passwordRules';

/**
 * Sign-in and server calls for the console website. It signs in to the same EA Meet server
 * as the app, but keeps its own sign-in (its own web address), and only administrators
 * (profiles.role = 'admin') get in. Without a server address it runs in demo mode.
 */

export interface ConsoleUser {
  email: string;
  name: string;
}

export interface ConsoleApi {
  readonly mode: 'server' | 'demo';
  /** The signed-in administrator, or null. Signs out anyone else. */
  current(): Promise<ConsoleUser | null>;
  /** Answers null when the account uses two-step sign-in: `secondStep` finishes it. */
  signIn(email: string, password: string): Promise<ConsoleUser | null>;
  secondStep(code: string): Promise<ConsoleUser>;
  signOut(): Promise<void>;
  /** Emails a link to choose a password (console/Setup.tsx). Says nothing about whether the address has an account. */
  recover(email: string): Promise<void>;
  /** The link from that email. Answers null when the account uses two-step sign-in: `secondStep` finishes it. */
  openLink(token: string): Promise<ConsoleUser | null>;
  /** A new password, for someone who has just come in by an emailed link. */
  setPassword(password: string): Promise<void>;
  /** Is two-step sign-in on for the signed-in administrator? The console stays closed without it. */
  twoStep(): Promise<boolean>;
  twoStepStart(password: string): Promise<{ secret: string; uri: string }>;
  /** Turns it on; answers the recovery codes, shown once. */
  twoStepOn(code: string): Promise<string[]>;
  /** One of the server's console actions (server/src/console.mjs and clients.mjs). */
  call(action: string, body?: Record<string, unknown>): Promise<unknown>;
}

const NOT_OWNER = 'This account is not an administrator of EA Meet, so it can’t open the console.';
const UNREACHABLE = 'The console could not reach the server. Check the server is running and that its CONSOLE_URL setting is this address (docs/CONSOLE.md).';

function serverApi(apiUrl: string): ConsoleApi {
  const base = `${(apiUrl === '/' ? window.location.origin : apiUrl).replace(/\/+$/, '')}/api`;
  const KEY = 'ea-meet-console-auth';
  const token = () => localStorage.getItem(KEY);

  async function request<T>(path: string, body?: unknown, auth = true, method: 'POST' | 'GET' = 'POST'): Promise<T> {
    let res: Response;
    try {
      res = await fetch(base + path, {
        method,
        headers: { 'Content-Type': 'application/json', ...(auth && token() ? { Authorization: `Bearer ${token()}` } : {}) },
        ...(method === 'POST' ? { body: JSON.stringify(body ?? {}) } : {}),
      });
    } catch {
      throw new Error(UNREACHABLE);
    }
    const data = (await res.json().catch(() => null)) as (T & { error?: string }) | null;
    if (!res.ok) {
      if (res.status === 401 && auth) localStorage.removeItem(KEY);
      // Promote and roll back answer with the failed release next to the error.
      throw new Error(data?.error ?? 'The console could not reach the server. Try again.');
    }
    return data as T;
  }

  const owner = async (): Promise<ConsoleUser | null> => {
    if (!token()) return null;
    const prof = await request<{ role: string; full_name: string; email: string } | null>('/rpc/my_profile');
    if (prof?.role !== 'admin') {
      await request('/auth/sign-out').catch(() => {});
      localStorage.removeItem(KEY);
      throw new Error(NOT_OWNER);
    }
    return { email: prof.email, name: prof.full_name || prof.email || 'Owner' };
  };

  let ticket = '';
  const enter = async (t: string): Promise<ConsoleUser> => {
    localStorage.setItem(KEY, t);
    const me = await owner();
    if (!me) throw new Error('Could not sign in. Try again.');
    return me;
  };

  return {
    mode: 'server',
    current: () => owner().catch(() => null),
    async signIn(email, password) {
      const s = await request<{ token: string } | { twoStep: string }>('/auth/sign-in', { email: email.trim(), password, twoStep: true }, false);
      if ('token' in s) return enter(s.token);
      ticket = s.twoStep;
      return null;
    },
    secondStep: async (code) => enter((await request<{ token: string }>('/auth/second-step', { ticket, code: code.trim() }, false)).token),
    async signOut() {
      await request('/auth/sign-out').catch(() => {});
      localStorage.removeItem(KEY);
    },
    recover: async (email) => { await request('/auth/recover', { email: email.trim(), console: true }, false); },
    async openLink(tokenHash) {
      const s = await request<{ token: string } | { twoStep: string }>('/auth/open-link', { token: tokenHash, type: 'recovery', twoStep: true }, false);
      if ('token' in s) return enter(s.token);
      ticket = s.twoStep;
      return null;
    },
    setPassword: async (password) => { await request('/auth/password', { password }); },
    twoStep: async () => (await request<{ on: boolean }>('/auth/two-step', undefined, true, 'GET')).on,
    twoStepStart: (password) => request('/auth/two-step/start', { password }),
    twoStepOn: async (code) => (await request<{ codes: string[] }>('/auth/two-step/on', { code: code.trim() })).codes,
    call: (action, body = {}) => request('/console', { ...body, action }),
  };
}

function demoApi(): ConsoleApi {
  const K = 'ea-meet-console-demo';
  const OWNER: ConsoleUser = { email: 'scotty@acme.com', name: 'Scotty N.' };
  return {
    mode: 'demo',
    current: async () => (sessionStorage.getItem(K) ? OWNER : null),
    async signIn(email, password) {
      if (password !== DEMO_PASSWORD) throw new Error('Wrong email or password.');
      if (email.trim().toLowerCase() !== OWNER.email) throw new Error(NOT_OWNER);
      if (localStorage.getItem('ea-meet-demo.two-step.u-sn')) return null;
      sessionStorage.setItem(K, '1');
      return OWNER;
    },
    async secondStep(code) {
      if (code.trim() !== DEMO_SIGN_IN_CODE) throw new Error('That code is wrong. Use the newest one your app shows.');
      sessionStorage.setItem(K, '1');
      return OWNER;
    },
    async signOut() {
      sessionStorage.removeItem(K);
    },
    // Demo mode: the link from the email is any token, and an account that comes in by it has no two-step sign-in yet.
    recover: async () => {},
    async openLink() {
      sessionStorage.setItem(K, 'link');
      return OWNER;
    },
    async setPassword(password) {
      const problem = passwordProblem(password, OWNER);
      if (problem) throw new Error(problem);
    },
    twoStep: async () => sessionStorage.getItem(K) !== 'link',
    async twoStepStart(password) {
      if (!password) throw new Error('That is not your password.');
      return { secret: 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP', uri: 'otpauth://totp/EA%20Meet:scotty%40acme.com?secret=JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP&issuer=EA%20Meet' };
    },
    async twoStepOn(code) {
      if (code.trim() !== DEMO_SIGN_IN_CODE) throw new Error('That code is wrong. Use the newest one your app shows, and check that your phone’s clock is right.');
      sessionStorage.setItem(K, '1');
      return ['K7QM2XPA4T', 'R3WZ9LNB6H', 'D5VC8JYE2M', 'P9TG4KSU7Q', 'H2NX6BRA3W', 'M8LE5ZDV9C', 'Y4JS7QTK2P', 'B6UA3WHN8R', 'T9CP2MXE5L', 'W3KD8VJQ6Z'];
    },
    call: (action, body = {}) => (action === 'status' || action === 'promote' || action === 'rollback' ? demoConsole(action, body) : demoClientAction(action, body)),
  };
}

const url = (import.meta.env.VITE_API_URL as string | undefined)?.trim();

export const consoleApi: ConsoleApi = url ? serverApi(url) : demoApi();

const ask = async <T>(action: string, body?: Record<string, unknown>) => camel<T>(await consoleApi.call(action, body));

/** Clients, payments and the online versions. */
export const clientsApi = {
  overview: () => ask<ConsoleOverview>('overview'),
  instances: async () => (await ask<{ instances: Instance[] }>('instances')).instances,
  /** What the automatic helpers did: one client, or everyone. */
  agents: (id?: string) => ask<AgentsReport>('agents', id ? { id } : {}),
  reportDone: (id: string, done: boolean) => ask('reportDone', { id, done }),
  client: (id: string) => ask<ClientDetail>('client', { id }),
  onboard: (c: NewClient) => ask<Onboarded>('onboard', { ...c }),
  resend: (id: string, userId: string) => ask('resend', { id, userId }),
  /** pause = deactivate, resume = activate. */
  act: (id: string, what: 'pause' | 'resume') => ask('company', { id, do: what }),
  payment: (id: string, p: { plan: string; people?: number; months: number; amount: number; reference: string }) => ask('payment', { id, ...p }),
  notFound: (orderId: string) => ask('notfound', { orderId }),
  /** Who sells, as printed on invoices, and the VAT rate in percent. */
  seller: (x: Seller, vatRate: number) => ask('seller', { seller: { name: x.name, address: x.address, rccm: x.rccm, niu: x.niu, phone: x.phone, email: x.email, mtn: x.mtn, mtn_name: x.mtnName, orange: x.orange, orange_name: x.orangeName, bank: x.bank }, vatRate }),
  paid: (orderId: string, reference: string) => ask('paid', { orderId, reference }),
  notes: (id: string, notes: string) => ask('notes', { id, notes }),
  /** Places in this client's free trial; null = the usual number. */
  places: (id: string, people: number | null) => ask('places', { id, people }),
  /** Who may open the console, and the colleagues who could be added. */
  administrators: () => ask<AdministratorsReport>('administrators'),
  addAdministrator: (userId: string, password: string) => ask('admin_add', { userId, password }),
  removeAdministrator: (userId: string, password: string) => ask('admin_remove', { userId, password }),
  rule: (on: boolean, days: number) => ask('rule', { on, days }),
  savePlan: (p: Plan) => ask('plan', { plan: planRow(p) }),
  saveSettings: (s: PlatformSettings | ConsoleSettings) => ask('settings', {
    settings: { signup_open: s.signupOpen, trial_days: s.trialDays, trial_people: s.trialPeople, trial_gb: s.trialGb, currency: s.currency, payment_instructions: s.paymentInstructions, contact_email: s.contactEmail, server_people: s.serverPeople, server_gb: s.serverGb },
  }),
};
