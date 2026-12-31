import { createServerApi, ApiError, type ServerSession } from './serverApi';
import { createServerChat } from './serverChat';
import { createServerCalls } from './serverCalls';
import { createServerGuests } from './serverGuests';
import { createServerLater } from './serverLater';
import { createServerMeetings } from './serverMeetings';
import { createServerTwoStep, type SignInAnswer } from './twoStep';
import { createServerCompanies } from './serverCompanies';
import { detectPlatform } from './install';
import type { Backend, PresenceMap, PresenceStatus, Profile, ProfileUpdate, Session, Workspace, CompanyState } from './types';

/**
 * EA Meet's own server (the server/ folder of this project) as the backend: accounts,
 * chat, calls, files and live updates. `apiUrl` is the server's address, for example
 * https://meet.example.com; an empty string means "the same address this page came from".
 */

/** Row shape of public.profiles (snake_case, as stored). */
interface ProfileRow {
  id: string;
  email: string;
  full_name: string;
  title: string | null;
  department: string | null;
  avatar_url: string | null;
  color: number;
  status_text: string | null;
  role: 'member' | 'admin';
  /** Their role in the workspace being listed. */
  ws_role?: 'member' | 'admin';
}

const toProfile = (r: ProfileRow): Profile => ({
  id: r.id,
  email: r.email,
  fullName: r.full_name,
  title: r.title,
  department: r.department,
  avatarUrl: r.avatar_url,
  color: r.color,
  statusText: r.status_text,
  role: r.role,
  owner: r.role === 'admin',
});

interface WorkspaceRow { role: 'member' | 'admin'; workspaces: { id: string; name: string; logo_url: string | null }; company?: { house: boolean; state: CompanyState; trial_ends_at: string | null; storage_gb: number | null } }
const toWorkspace = (r: WorkspaceRow): Workspace => ({
  id: r.workspaces.id, name: r.workspaces.name, logoUrl: r.workspaces.logo_url, myRole: r.role,
  company: r.company ? { house: r.company.house, state: r.company.state, trialEndsAt: r.company.trial_ends_at, storageGb: r.company.storage_gb } : undefined,
});

const toRow = (u: ProfileUpdate): Partial<ProfileRow> => {
  const r: Partial<ProfileRow> = {};
  if (u.fullName !== undefined) r.full_name = u.fullName.trim();
  if (u.title !== undefined) r.title = u.title?.trim() || null;
  if (u.department !== undefined) r.department = u.department?.trim() || null;
  if (u.statusText !== undefined) r.status_text = u.statusText?.trim() || null;
  if (u.avatarUrl !== undefined) r.avatar_url = u.avatarUrl;
  if (u.color !== undefined) r.color = u.color;
  return r;
};

const toSession = (s: ServerSession | null): Session | null => (s ? { userId: s.user.id, email: s.user.email, needsPassword: s.user.needsPassword } : null);

export function createServerBackend(apiUrl: string): Backend {
  const api = createServerApi(apiUrl || window.location.origin);
  const { twoStep, accept } = createServerTwoStep(api);

  // A sign-in link from an email arrives as "#access_token=<one-time pass>&type=magiclink".
  // Swap the pass for a sign-in once, and take it out of the address bar straight away.
  const fromLink = (async () => {
    const h = window.location.hash;
    const fragment = h.slice(h.lastIndexOf('#') + 1);
    if (!/(^|&)access_token=/.test(fragment)) return;
    const token = new URLSearchParams(fragment).get('access_token');
    history.replaceState(null, '', window.location.pathname + window.location.search + '#/app');
    if (!token) return;
    try {
      accept(await api.post<SignInAnswer>('/auth/open-link', { token, type: 'signin', twoStep: true }, { anonymous: true }));
    } catch {
      /* used or expired: the sign-in screen shows, where a new email can be asked for */
    }
  })();

  // Check a saved sign-in with the server once at start (it may have been ended from another device).
  const checked = fromLink.then(async () => {
    if (!api.session()) return;
    try {
      const { user } = await api.get<{ user: ServerSession['user'] }>('/auth/session');
      const s = api.session();
      if (s) api.setSession({ ...s, user });
    } catch {
      /* signed out (handled by the request itself), or offline: keep what we have */
    }
  });

  return {
    mode: 'server',
    companies: createServerCompanies(api, accept),
    twoStep,
    alerts: {
      key: async () => (await api.get<{ key: string }>('/push/key')).key,
      async on(sub) {
        await api.post('/push/on', sub);
      },
      async off() {
        await api.post('/push/off');
      },
    },
    async getSession() {
      await checked;
      return toSession(api.session());
    },
    onAuthChange(cb) {
      return api.onAuthChange((s) => cb(toSession(s)));
    },
    async signIn(email, password, remember) {
      api.setRemember(remember);
      accept(await api.post<SignInAnswer>('/auth/sign-in', { email: email.trim(), password, twoStep: true }, { anonymous: true }));
    },
    async signOut() {
      await api.post('/auth/sign-out').catch(() => {});
      api.setSession(null);
    },
    async sendSignInLink(email, remember) {
      api.setRemember(remember);
      // Signing in never makes accounts: unknown emails get nothing, and the answer is the same either way.
      try {
        await api.post('/auth/email-link', { email: email.trim() }, { anonymous: true });
      } catch (e) {
        // Only rate limits and "can't reach the server" are shown; anything else would reveal whether the email has an account.
        if (e instanceof ApiError && (e.status === 429 || e.status === 0)) throw e;
      }
    },
    async verifySignInCode(email, code) {
      try {
        accept(await api.post<SignInAnswer>('/auth/verify-code', { email: email.trim(), code: code.trim(), twoStep: true }, { anonymous: true }));
      } catch (e) {
        throw new Error(e instanceof ApiError && e.status === 0 ? e.message : 'That code is wrong or has expired. Ask for a new email.');
      }
    },
    async requestPasswordReset(email) {
      // Errors are swallowed on purpose: the screen says the same thing either way.
      await api.post('/auth/recover', { email: email.trim() }, { anonymous: true }).catch(() => {});
    },
    async openEmailLink(token, type) {
      accept(await api.post<SignInAnswer>('/auth/open-link', { token, type, twoStep: true }, { anonymous: true }));
    },
    async setPassword(password, current) {
      await api.post('/auth/password', { password, current });
      const s = api.session();
      if (s) api.setSession({ ...s, user: { ...s.user, needsPassword: false } });
    },
    async listProfiles(workspaceId) {
      // Everyone in the workspace, with their role there (profiles.role means "owner").
      const rows = await api.rpc<ProfileRow[]>('list_profiles', { ws: workspaceId });
      return rows.map((r) => ({ ...toProfile(r), role: r.ws_role ?? 'member' })).sort((a, b) => a.fullName.localeCompare(b.fullName));
    },
    async myProfile() {
      const row = await api.rpc<ProfileRow | null>('my_profile');
      return row ? toProfile(row) : null;
    },
    async listWorkspaces() {
      if (!api.session()) return [];
      return (await api.rpc<WorkspaceRow[]>('list_workspaces')).map(toWorkspace).sort((a, b) => a.name.localeCompare(b.name));
    },
    async createWorkspace(name, beside) {
      const id = await api.rpc<string>('create_workspace', { ws_name: name.trim(), beside: beside ?? null });
      return { id, name: name.trim(), logoUrl: null, myRole: 'admin' };
    },
    async updateWorkspace(workspaceId, patch) {
      await api.rpc('update_workspace', { ws: workspaceId, new_name: patch.name ?? null, new_logo_url: patch.logoUrl ?? null });
    },
    async uploadWorkspaceLogo(workspaceId, file) {
      // The server accepts this only from the workspace's admins, and only real pictures.
      return (await api.upload<{ url: string }>('POST', `/workspaces/${workspaceId}/logo`, file)).url;
    },
    async removeFromWorkspace(workspaceId, userId) {
      await api.rpc('remove_workspace_member', { ws: workspaceId, member: userId });
    },
    async updateMyProfile(_userId, patch) {
      return toProfile(await api.rpc<ProfileRow>('update_my_profile', { patch: toRow(patch) }));
    },
    async uploadAvatar(_userId, file) {
      return (await api.upload<{ url: string }>('POST', '/avatars', file)).url;
    },
    joinPresence(userId, status, onChange) {
      // Every open app keeps one live connection; the server tells the people you share a
      // workspace with whether you're online or away. No connection means offline.
      let mine: PresenceStatus = status;
      let map: PresenceMap = {};
      // A phone with EA Meet in the background gets phone alerts instead (server/src/alerts.mjs).
      const phone = ['ios', 'android'].includes(detectPlatform());
      const hidden = () => phone && document.visibilityState === 'hidden';
      const tell = () => {
        const cid = api.currentConnectionId();
        if (cid && mine !== 'offline') void api.post('/realtime/presence', { cid, status: mine, ...(phone ? { hidden: hidden() } : {}) }).catch(() => {});
      };
      const off = api.live((e) => {
        if (e.k === 'hello') {
          map = { ...e.presence, [userId]: mine };
          onChange(map);
          if (mine !== 'online' || hidden()) tell();
        } else if (e.k === 'presence') {
          map = { ...map };
          if (e.status === 'offline') delete map[e.userId];
          else map[e.userId] = e.status;
          onChange(map);
        } else if (e.k === 'down') {
          // Not connected: we can't know who is online. Show only yourself until we're back.
          map = { [userId]: mine };
          onChange(map);
        }
      });
      if (phone) document.addEventListener('visibilitychange', tell);
      return {
        setStatus(s) {
          mine = s;
          tell();
        },
        leave() {
          document.removeEventListener('visibilitychange', tell);
          off();
        },
      };
    },
    chat(userId, workspaceId) {
      return createServerChat(api, userId, workspaceId);
    },
    calls(userId) {
      return createServerCalls(api, userId);
    },
    async reportProblem(r, workspaceId) {
      await api.post('/problem', { ...r, workspaceId });
    },
    guests: createServerGuests(apiUrl || window.location.origin),
    meetings() {
      return createServerMeetings(api);
    },
    later() {
      return createServerLater(api);
    },
    async signOutEverywhere() {
      await api.post('/auth/sign-out-everywhere');
      api.setSession(null);
    },
    async setWorkspaceRole(workspaceId, userId, role) {
      await api.rpc('set_workspace_role', { ws: workspaceId, member: userId, new_role: role });
    },
    async invite(workspaceId, email) {
      // Colleagues already in the company are simply added.
      const added = await api.rpc<boolean>('add_workspace_member', { ws: workspaceId, member_email: email.trim() });
      if (added) return 'added';
      // Everyone else gets an invite by email.
      try {
        await api.post('/invite', { email: email.trim(), workspaceId });
      } catch (e) {
        throw new Error(e instanceof ApiError && e.message ? e.message : 'Could not send the invite. Try again.');
      }
      return 'invited';
    },
  };
}
