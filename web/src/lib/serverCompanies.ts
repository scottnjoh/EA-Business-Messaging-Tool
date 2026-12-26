import type { ServerApi } from './serverApi';
import type { SignInAnswer } from './twoStep';
import type { CompaniesApi, CompanyOverview, Order, Plan, PlatformOverview, SiteInfo } from './types';

/** Companies, plans and orders on the EA Meet server (server/src/companies.mjs and migration 0015). */

/** The server answers with names_like_this; the app uses namesLikeThis. */
export function camel<T>(v: unknown): T {
  if (Array.isArray(v)) return v.map((x) => camel(x)) as T;
  if (v === null || typeof v !== 'object') return v as T;
  return Object.fromEntries(Object.entries(v).map(([k, x]) => [k.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase()), camel(x)])) as T;
}

export const planRow = (p: Plan) => ({
  id: p.id, name: p.name, summary: p.summary, price_month: p.priceMonth, price_year: p.priceYear ?? null, base_people: p.basePeople ?? null,
  extra_month: p.extraMonth ?? null, extra_year: p.extraYear ?? null, max_people: p.maxPeople, storage_gb: p.storageGb, listed: p.listed ?? true,
});

export function createServerCompanies(api: ServerApi, accept: (a: SignInAnswer) => void): CompaniesApi {
  return {
    async site() {
      return camel<SiteInfo>(await api.get('/site'));
    },
    async sendSignUpCode(email) {
      await api.post('/signup/code', { email: email.trim() }, { anonymous: true });
    },
    async verifySignUpCode(email, code) {
      api.setRemember(true);
      accept(await api.post<SignInAnswer>('/signup/verify', { email: email.trim(), code: code.trim(), twoStep: true }, { anonymous: true }));
    },
    create: (c) => api.rpc<string>('create_company', { company_name: c.name, country: c.country, size: c.size, plan: c.plan }),
    joinable: () => api.rpc<{ id: string; name: string }[]>('joinable_companies'),
    join: (companyId) => api.rpc<string>('join_company', { co: companyId }),
    lookInvite: (token) => api.post<{ workspace: string; inviter: string | null }>('/invite/look', { token }),
    async acceptInvite(token) {
      return (await api.post<{ workspaceId: string }>('/invite/accept', { token })).workspaceId;
    },
    async overview(ws) {
      return camel<CompanyOverview>(await api.rpc('company_overview', { ws }));
    },
    async setDomainJoin(ws, allow) {
      await api.rpc('set_domain_join', { ws, allow });
    },
    async order(workspaceId, o) {
      return camel<Order>(await api.post('/billing/order', { workspaceId, ...o }));
    },
    async reportPayment(workspaceId, orderId, reference, paidFrom) {
      return camel<Order>(await api.post('/billing/reference', { workspaceId, orderId, reference, paidFrom }));
    },
    async cancelOrder(ws, orderId) {
      await api.rpc('cancel_order', { ws, order_id: orderId });
    },
    async platform() {
      return camel<PlatformOverview>(await api.rpc('platform_overview'));
    },
    async savePlan(p) {
      await api.rpc('platform_save_plan', { plan: planRow(p) });
    },
    async saveSettings(s) {
      await api.rpc('platform_save_settings', {
        settings: { signup_open: s.signupOpen, trial_days: s.trialDays, trial_people: s.trialPeople, trial_gb: s.trialGb, currency: s.currency, payment_instructions: s.paymentInstructions, contact_email: s.contactEmail, server_people: s.serverPeople, server_gb: s.serverGb },
      });
    },
    async companyAction(companyId, action) {
      await api.rpc('platform_company_action', { co: companyId, action });
    },
    async markPaid(orderId, reference) {
      await api.post('/billing/paid', { orderId, reference });
    },
  };
}
