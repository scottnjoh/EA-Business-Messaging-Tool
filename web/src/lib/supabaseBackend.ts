import { inDesktopApp } from './desktop';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { createSupabaseChat } from './supabaseChat';
import { createSupabaseCalls } from './supabaseCalls';
import { createSupabaseMeetings } from './supabaseMeetings';
import type { Backend, PresenceMap, PresenceStatus, Profile, ProfileUpdate, Session, Workspace } from './types';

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

interface WorkspaceRow { role: 'member' | 'admin'; workspaces: { id: string; name: string; logo_url: string | null } }
const toWorkspace = (r: WorkspaceRow): Workspace => ({ id: r.workspaces.id, name: r.workspaces.name, logoUrl: r.workspaces.logo_url, myRole: r.role });

/** Safe image extension for an upload. */
const imageExt = (file: File) => (file.type === 'image/png' ? 'png' : file.type === 'image/webp' ? 'webp' : 'jpg');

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

/** Where "Keep me signed in" is off, the session lives only until the tab closes. */
const REMEMBER_KEY = 'parley.remember';
const rememberStorage = {
  getItem: (k: string) => (localStorage.getItem(REMEMBER_KEY) === '0' ? sessionStorage : localStorage).getItem(k),
  setItem: (k: string, v: string) => (localStorage.getItem(REMEMBER_KEY) === '0' ? sessionStorage : localStorage).setItem(k, v),
  removeItem: (k: string) => {
    localStorage.removeItem(k);
    sessionStorage.removeItem(k);
  },
};

const PROFILE_COLUMNS = 'id,email,full_name,title,department,avatar_url,color,status_text,role';

export function createSupabaseBackend(url: string, anonKey: string): Backend {
  // Supabase Auth: bcrypt-hashed passwords, short-lived JWT access tokens
  // and rotating refresh tokens (auto-refreshed by the client).
  // Invite links whose return address already had a "#" arrive as "#/accept-invite#access_token=...".
  // Keep only the part after the last "#", so the sign-in in the link is read (not lost as "expired").
  if (typeof window !== 'undefined') {
    const h = window.location.hash;
    const last = h.lastIndexOf('#');
    if (last > 0 && /access_token=|error=/.test(h.slice(last))) {
      history.replaceState(null, '', window.location.pathname + window.location.search + h.slice(last));
    }
  }
  const sb: SupabaseClient = createClient(url, anonKey, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, storage: rememberStorage },
    // Keep the live connection's heartbeat in a worker: browsers slow down timers in hidden
    // tabs (for example while you share another window), which used to drop you from calls.
    realtime: { worker: typeof Worker !== 'undefined' },
  });

  // An invited person who hasn't set a password yet (password_set is saved by setPassword).
  const toSession = (s: { user: { id: string; email?: string; invited_at?: string; user_metadata?: Record<string, unknown> } } | null): Session | null =>
    s ? { userId: s.user.id, email: s.user.email ?? '', needsPassword: !!s.user.invited_at && !s.user.user_metadata?.password_set } : null;

  // Email links must open the hosted web app. Inside the desktop app the page address
  // (tauri.localhost) means nothing to a browser, so use VITE_PUBLIC_URL there.
  const publicUrl = (import.meta.env.VITE_PUBLIC_URL as string | undefined) || '';
  const redirect = (route: string) =>
    inDesktopApp() && publicUrl ? `${publicUrl.replace(/\/$/, '')}/#${route}` : `${window.location.origin}${window.location.pathname}#${route}`;

  return {
    mode: 'supabase',
    async platformConsole(action, body = {}) {
      const { data, error } = await sb.functions.invoke('console', { body: { ...body, action } });
      if (error) {
        const res = (error as { context?: Response }).context;
        const msg = res?.status === 404
          ? 'The console server function is not deployed yet (docs/CONSOLE.md).'
          : ((await res?.json?.().catch(() => null)) as { error?: string } | null)?.error;
        throw new Error(msg ?? 'The console could not reach the server. Try again.');
      }
      return data;
    },
    async getSession() {
      const { data } = await sb.auth.getSession();
      return toSession(data.session);
    },
    onAuthChange(cb) {
      const { data } = sb.auth.onAuthStateChange((_e, s) => cb(toSession(s)));
      return () => data.subscription.unsubscribe();
    },
    async signIn(email, password, remember) {
      localStorage.setItem(REMEMBER_KEY, remember ? '1' : '0');
      const { error } = await sb.auth.signInWithPassword({ email: email.trim(), password });
      if (error) throw new Error(error.status === 400 ? 'Wrong email or password.' : error.message);
    },
    async signOut() {
      await sb.auth.signOut();
    },
    async sendSignInLink(email, remember) {
      localStorage.setItem(REMEMBER_KEY, remember ? '1' : '0');
      // shouldCreateUser: false keeps EA Meet invite-only: unknown emails get nothing.
      const { error } = await sb.auth.signInWithOtp({ email: email.trim(), options: { shouldCreateUser: false, emailRedirectTo: redirect('/') } });
      // Only rate limits are shown; anything else would reveal whether the email has an account.
      if (error?.status === 429) throw new Error('Too many sign-in emails. Wait a minute and try again.');
    },
    async verifySignInCode(email, code) {
      const { error } = await sb.auth.verifyOtp({ email: email.trim(), token: code.trim(), type: 'email' });
      if (error) throw new Error('That code is wrong or has expired. Ask for a new email.');
    },
    async requestPasswordReset(email) {
      // Errors are swallowed on purpose: the screen says the same thing either way.
      await sb.auth.resetPasswordForEmail(email.trim(), { redirectTo: redirect('/reset-password') });
    },
    async openEmailLink(tokenHash, type) {
      const { error } = await sb.auth.verifyOtp({ token_hash: tokenHash, type });
      if (error) throw new Error(error.message);
    },
    async setPassword(password) {
      const { error } = await sb.auth.updateUser({ password, data: { password_set: true } });
      if (error) throw new Error(error.message);
    },
    async listProfiles(workspaceId) {
      // Everyone in the workspace, with their role there (profiles.role means "owner").
      const { data, error } = await sb
        .from('workspace_members')
        .select(`role,profiles(${PROFILE_COLUMNS})`)
        .eq('workspace_id', workspaceId)
        .returns<{ role: 'member' | 'admin'; profiles: ProfileRow }[]>();
      if (error) throw new Error(error.message);
      return data
        .map((r) => ({ ...toProfile(r.profiles), role: r.role }))
        .sort((a, b) => a.fullName.localeCompare(b.fullName));
    },
    async myProfile(userId) {
      const { data } = await sb.from('profiles').select(PROFILE_COLUMNS).eq('id', userId).maybeSingle<ProfileRow>();
      return data ? toProfile(data) : null;
    },
    async listWorkspaces() {
      const { data: s } = await sb.auth.getSession();
      if (!s.session) return [];
      const { data, error } = await sb
        .from('workspace_members')
        .select('role,workspaces(id,name,logo_url)')
        .eq('user_id', s.session.user.id)
        .returns<WorkspaceRow[]>();
      if (error) throw new Error(error.message);
      return data.map(toWorkspace).sort((a, b) => a.name.localeCompare(b.name));
    },
    async createWorkspace(name) {
      const { data, error } = await sb.rpc('create_workspace', { ws_name: name.trim() });
      if (error) throw new Error(error.message);
      return { id: data as string, name: name.trim(), logoUrl: null, myRole: 'admin' };
    },
    async updateWorkspace(workspaceId, patch) {
      const { error } = await sb.rpc('update_workspace', { ws: workspaceId, new_name: patch.name ?? null, new_logo_url: patch.logoUrl ?? null });
      if (error) throw new Error(error.message);
    },
    async uploadWorkspaceLogo(workspaceId, file) {
      // Storage rules allow this folder only for the workspace's admins.
      const path = `workspaces/${workspaceId}/logo-${Date.now()}.${imageExt(file)}`;
      const { error } = await sb.storage.from('avatars').upload(path, file, { contentType: file.type, upsert: false });
      if (error) throw new Error(error.message);
      return sb.storage.from('avatars').getPublicUrl(path).data.publicUrl;
    },
    async removeFromWorkspace(workspaceId, userId) {
      const { error } = await sb.rpc('remove_workspace_member', { ws: workspaceId, member: userId });
      if (error) throw new Error(error.message);
    },
    async updateMyProfile(userId, patch) {
      const { data, error } = await sb.from('profiles').update(toRow(patch)).eq('id', userId).select(PROFILE_COLUMNS).single();
      if (error) throw new Error(error.message);
      return toProfile(data as ProfileRow);
    },
    async uploadAvatar(userId, file) {
      // Storage policy only allows writes inside the folder named after your own user id.
      const path = `${userId}/avatar-${Date.now()}.${imageExt(file)}`;
      const { error } = await sb.storage.from('avatars').upload(path, file, { contentType: file.type, upsert: false });
      if (error) throw new Error(error.message);
      return sb.storage.from('avatars').getPublicUrl(path).data.publicUrl;
    },
    joinPresence(userId, status, onChange) {
      // Supabase Realtime Presence: every signed-in tab tracks itself on one channel.
      // Anyone not tracked is offline; if a person has several tabs, the most active wins.
      const ch = sb.channel('presence:workspace', { config: { presence: { key: userId } } });
      const rank = { online: 0, away: 1, offline: 2 } as const;
      ch.on('presence', { event: 'sync' }, () => {
        const state = ch.presenceState<{ status: PresenceStatus }>();
        const map: PresenceMap = {};
        for (const [uid, metas] of Object.entries(state)) {
          map[uid] = metas.reduce<PresenceStatus>((best, m) => (rank[m.status] < rank[best] ? m.status : best), 'offline');
        }
        onChange(map);
      });
      ch.subscribe((s) => {
        if (s === 'SUBSCRIBED') void ch.track({ status });
      });
      return {
        setStatus(s) {
          void ch.track({ status: s });
        },
        leave() {
          void ch.untrack();
          void sb.removeChannel(ch);
        },
      };
    },
    chat(userId, workspaceId) {
      return createSupabaseChat(sb, userId, workspaceId);
    },
    calls(userId) {
      return createSupabaseCalls(sb, userId);
    },
    meetings(userId) {
      return createSupabaseMeetings(sb, userId);
    },
    async signOutEverywhere() {
      await sb.auth.signOut({ scope: 'global' });
    },
    async setWorkspaceRole(workspaceId, userId, role) {
      const { error } = await sb.rpc('set_workspace_role', { ws: workspaceId, member: userId, new_role: role });
      if (error) throw new Error(error.message);
    },
    async invite(workspaceId, email) {
      // People who already have an account are simply added.
      const { data: added, error: addError } = await sb.rpc('add_workspace_member', { ws: workspaceId, member_email: email.trim() });
      if (addError) throw new Error(addError.message);
      if (added) return 'added';
      // Everyone else gets an email invite from the "invite" Edge Function.
      const { data, error } = await sb.functions.invoke('invite', { body: { email: email.trim(), workspaceId } });
      if (error) {
        // The function explains itself in the response body (e.g. "already in the workspace").
        const body = await (error as { context?: Response }).context?.json?.().catch(() => null);
        throw new Error((body as { error?: string } | null)?.error ?? 'Could not send the invite. Try again.');
      }
      if (!(data as { ok?: boolean })?.ok) throw new Error('Could not send the invite. Try again.');
      return 'invited';
    },
  };
}
