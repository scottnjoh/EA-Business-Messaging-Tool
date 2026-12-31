import { colorFromId as guestColor } from './avatar';
import { connectDirect } from './serverCalls';
import { ApiError, createServerApi } from './serverApi';
import type { GuestApi, GuestStatus, GuestVisit } from './types';

/**
 * Joining a call by link, without an account (server/src/guests.mjs). Asking to join gives
 * a pass for that one call. It is kept only in this browser tab, so that reloading the page
 * doesn't put you out of the call.
 */

const KEY = 'eameet.guest';
interface Pass { link: string; token: string; id: string; name: string }

interface StatusRow {
  call: string;
  state: GuestStatus['state'];
  started_at?: string;
  allow_screen_share?: boolean;
  people?: { id: string; name: string; color?: number; avatar_url?: string | null; guest?: boolean }[];
}

export function createServerGuests(apiUrl: string): GuestApi {
  const open = createServerApi(apiUrl, { token: '', user: { id: '', email: '', needsPassword: false } });

  const visit = (p: Pass): GuestVisit => {
    const api = createServerApi(apiUrl, { token: p.token, user: { id: p.id, email: '', needsPassword: false } });
    const status = () => api.get<StatusRow>('/status');
    return {
      id: p.id,
      name: p.name,
      async status() {
        const s = await status();
        return {
          state: s.state,
          startedAt: s.started_at ?? null,
          allowScreenShare: !!s.allow_screen_share,
          people: (s.people ?? []).map((x) => ({ id: x.id, fullName: x.name, color: x.color ?? guestColor(x.id), avatarUrl: x.avatar_url ?? null, guest: x.guest })),
        };
      },
      onChange: (cb) => api.live((e) => { if (e.k === 'db' || e.k === 'resync' || e.k === 'hello') cb(); }),
      connect: async () => connectDirect(api, (await status()).call, p.id),
      async reportProblem(r) {
        await api.post('/problem', r);
      },
      async leave() {
        sessionStorage.removeItem(KEY);
        await api.post('/leave').catch(() => {});
      },
    };
  };

  return {
    async look(token) {
      const r = await open.post<{ workspace: string; inviter: string; title: string | null; starts_at: string | null; duration_min: number | null; live: boolean }>('/look', { token }, { anonymous: true });
      return { workspace: r.workspace, inviter: r.inviter, live: r.live, meeting: r.title && r.starts_at ? { title: r.title, startsAt: r.starts_at, durationMin: r.duration_min ?? 0 } : null };
    },
    async ask(link, name) {
      const { token, id } = await open.post<{ token: string; id: string }>('/ask', { token: link, name }, { anonymous: true });
      const p: Pass = { link, token, id, name };
      sessionStorage.setItem(KEY, JSON.stringify(p));
      return visit(p);
    },
    resume(link) {
      try {
        const p = JSON.parse(sessionStorage.getItem(KEY) ?? 'null') as Pass | null;
        return p?.token && p.link === link ? visit(p) : null;
      } catch {
        return null;
      }
    },
  };
}

/** The link itself no longer works (as opposed to: no internet just now). */
export const linkIsDead = (e: unknown) => e instanceof ApiError && (e.status === 404 || e.status === 401);
