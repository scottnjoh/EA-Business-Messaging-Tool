import { DEMO_WORKSPACE_ID, createDemoChat } from './demoChat';
import { createDemoCalls, createDemoGuests } from './demoCalls';
import { createDemoLater } from './demoLater';
import { createDemoMeetings } from './demoMeetings';
import { createDemoCompanies, HOUSE_ID } from './demoCompanies';
import { waitingRoom } from './twoStep';
import type { TwoStepApi, Backend, ChatApi, PresenceMap, PresenceStatus, Profile, ProfileUpdate, Session, Workspace } from './types';
import { WORKSPACE } from './config';

/**
 * In-browser demo backend. Used when VITE_API_URL is not set, so the app
 * can be previewed with no server. Data lives in localStorage; presence is
 * shared between your open tabs with BroadcastChannel, and the other demo
 * people have the statuses shown in the design.
 *
 * Never use this for real data: passwords here are a fixed demo value.
 */

export const DEMO_PASSWORD = 'eameet-demo1';
/** The preview's pretend emailed sign-in code. */
export const DEMO_SIGN_IN_CODE = '123456';

const SEED: Profile[] = [
  p('u-sn', 'scotty@acme.com', 'Scotty N.', 'Product lead', 'Product', 0, 'admin'),
  p('u-ao', 'amara@acme.com', 'Amara Okafor', 'Design lead', 'Design', 1),
  p('u-dm', 'daniel@acme.com', 'Daniel Mensah', 'Finance manager', 'Finance', 2),
  p('u-lf', 'lea@acme.com', 'Léa Fontaine', 'Brand designer', 'Design', 3),
  p('u-ka', 'kofi@acme.com', 'Kofi Asante', 'Engineering lead', 'Engineering', 4),
  p('u-pn', 'priya@acme.com', 'Priya Nair', 'Customer success', 'Client Success', 5),
];

/** Statuses of the other demo people, as drawn in the design's sidebar. */
const DEMO_PRESENCE: PresenceMap = { 'u-ao': 'online', 'u-dm': 'online', 'u-lf': 'away', 'u-ka': 'online' };

function p(id: string, email: string, fullName: string, title: string, department: string, color: number, role: Profile['role'] = 'member'): Profile {
  return { id, email, fullName, title, department, color, role, avatarUrl: null, statusText: null };
}

const K_PROFILES = 'parley.demo.profiles';
const K_WORKSPACES = 'parley.demo.workspaces.v1';

/** A demo workspace and its people (userId -> role). profiles.role 'admin' means owner. */
interface DemoWorkspace {
  id: string;
  name: string;
  logoUrl: string | null;
  members: Record<string, Profile['role']>;
  /** Missing: the company that runs EA Meet. */
  companyId?: string;
}
const SEED_WORKSPACES: DemoWorkspace[] = [
  { id: DEMO_WORKSPACE_ID, name: WORKSPACE, logoUrl: null, members: Object.fromEntries(SEED.map((x) => [x.id, x.role])) },
];
const K_SESSION = 'parley.demo.session';

function load<T>(storage: Storage, key: string, fallback: T): T {
  try {
    const raw = storage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

const wait = (ms = 250) => new Promise((r) => setTimeout(r, ms));

export function createDemoBackend(): Backend {
  // One chat per person, shared by chat and calls (sharing a call note posts a message).
  const chats = new Map<string, ChatApi>();
  /** workspaceId null: every workspace of yours (calls and meetings). */
  const chatFor = (userId: string, workspaceId: string | null = null) => {
    const key = `${userId}:${workspaceId}`;
    let c = chats.get(key);
    if (!c) {
      c = createDemoChat(userId, workspaceId, {
        isAdmin: () => !!workspaceId && workspaces().find((w) => w.id === workspaceId)?.members[userId] === 'admin',
        memberIds: () => Object.keys(workspaces().find((w) => w.id === workspaceId)?.members ?? {}),
      });
      chats.set(key, c);
    }
    return c;
  };
  const workspaces = (): DemoWorkspace[] => load(localStorage, K_WORKSPACES, SEED_WORKSPACES);
  const saveWorkspaces = (list: DemoWorkspace[]) => localStorage.setItem(K_WORKSPACES, JSON.stringify(list));
  const me = () => readSession()?.userId ?? '';
  /** The workspace, if you're one of its admins. */
  const adminOf = (workspaceId: string) => {
    const list = workspaces();
    const w = list.find((x) => x.id === workspaceId);
    if (!w || w.members[me()] !== 'admin') throw new Error('Only workspace admins can do that');
    return { list, w };
  };
  // Two-step sign-in, pretending: every authenticator code is DEMO_SIGN_IN_CODE.
  const twoStepKey = (userId: string) => `ea-meet-demo.two-step.${userId}`;
  const recovery = (userId: string): string[] | null => load(localStorage, twoStepKey(userId), null);
  const room = waitingRoom<{ s: Session; store: Storage }>();
  const plain = (code: string) => code.toUpperCase().replace(/[^A-Z0-9]/g, '');
  const spendCode = (userId: string, code: string) => {
    const left = recovery(userId) ?? [];
    if (plain(code) === DEMO_SIGN_IN_CODE) return;
    if (!left.some((c) => plain(c) === plain(code))) throw new Error('That code is wrong. Use the newest one your app shows.');
    localStorage.setItem(twoStepKey(userId), JSON.stringify(left.filter((c) => plain(c) !== plain(code))));
  };
  /** The first step is done: in, or on to the code. */
  const enter = (s: Session, store: Storage = localStorage) => {
    if (recovery(s.userId)) return room.set({ s, store });
    store.setItem(K_SESSION, JSON.stringify(s));
    emit();
  };
  const twoStep: TwoStepApi = {
    waiting: () => room.get() !== null,
    onWaiting: room.on,
    async finish(code) {
      await wait();
      const held = room.get();
      if (!held) throw new Error('That took too long. Cancel, then sign in again.');
      spendCode(held.s.userId, code);
      held.store.setItem(K_SESSION, JSON.stringify(held.s));
      emit();
      room.set(null);
    },
    cancel: () => room.set(null),
    async status() {
      const left = recovery(me());
      return { on: !!left, codesLeft: left?.length ?? 0 };
    },
    async start(password) {
      await wait();
      if (password !== DEMO_PASSWORD) throw new Error('That is not your password.');
      const secret = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
      return { secret, uri: `otpauth://totp/EA%20Meet:${encodeURIComponent(readSession()?.email ?? '')}?secret=${secret}&issuer=EA%20Meet` };
    },
    async turnOn(code) {
      await wait();
      if (plain(code) !== DEMO_SIGN_IN_CODE) throw new Error('That code is wrong. Use the newest one your app shows, and check that your phone’s clock is right.');
      const codes = Array.from({ length: 10 }, (_, i) => `DEMO${'ABCDEFGHIJ'[i]}-CODE${'ABCDEFGHIJ'[i]}`);
      localStorage.setItem(twoStepKey(me()), JSON.stringify(codes));
      return codes;
    },
    async turnOff(code) {
      await wait();
      spendCode(me(), code);
      localStorage.removeItem(twoStepKey(me()));
    },
  };
  const listeners = new Set<(s: Session | null) => void>();
  const profiles = (): Profile[] => load(localStorage, K_PROFILES, SEED);
  const saveProfiles = (list: Profile[]) => localStorage.setItem(K_PROFILES, JSON.stringify(list));
  const readSession = (): Session | null => load(localStorage, K_SESSION, null) ?? load(sessionStorage, K_SESSION, null);
  const emit = () => listeners.forEach((l) => l(readSession()));

  /** Adds a workspace with you as its admin and a #general channel. */
  const addWorkspace = async (name: string, companyId: string): Promise<Workspace> => {
    const w: DemoWorkspace = { id: `w-${Math.random().toString(36).slice(2, 10)}`, name, logoUrl: null, members: { [me()]: 'admin' }, companyId };
    saveWorkspaces([...workspaces(), w]);
    await chatFor(me(), w.id).createChannel('general', false, 'Announcements and chat for everyone here.');
    return { id: w.id, name, logoUrl: null, myRole: 'admin' };
  };
  const companyOf = (workspaceId: string) => workspaces().find((w) => w.id === workspaceId)?.companyId ?? HOUSE_ID;

  const companies = createDemoCompanies({
    houseName: WORKSPACE,
    me: () => {
      const x = profiles().find((y) => y.id === me());
      return x ? { id: x.id, email: x.email, owner: x.role === 'admin' } : null;
    },
    async signUp(email, code) {
      await wait();
      if (code.trim() !== DEMO_SIGN_IN_CODE) throw new Error('That code is wrong or has expired. Ask for a new one.');
      const list = profiles();
      const e = email.trim().toLowerCase();
      let user = list.find((x) => x.email === e);
      const isNew = !user;
      if (!user) {
        user = p(`u-${Math.random().toString(36).slice(2, 8)}`, e, e.split('@')[0], '', '', list.length % 6);
        saveProfiles([...list, user]);
      }
      enter({ userId: user.id, email: e, ...(isNew ? { needsPassword: true } : {}) });
    },
    workspacesOf: (companyId) => workspaces().filter((w) => (w.companyId ?? HOUSE_ID) === companyId),
    companyOf,
    addWorkspace: async (name, companyId) => (await addWorkspace(name, companyId)).id,
    async addMe(workspaceId) {
      const list = workspaces();
      const w = list.find((x) => x.id === workspaceId)!;
      const admin = Object.keys(w.members).find((id) => w.members[id] === 'admin')!;
      w.members[me()] = 'member';
      saveWorkspaces(list);
      const chat = chatFor(admin, workspaceId);
      for (const c of await chat.listConversations()) if (c.kind === 'channel' && !c.isPrivate) await chat.addMembers(c.id, [me()]).catch(() => {});
    },
    emailOf: (id) => profiles().find((x) => x.id === id)?.email ?? null,
    wait,
  });

  return {
    mode: 'demo',
    companies: companies.api,
    twoStep,
    alerts: {
      key: async () => {
        throw new Error('Preview mode can’t send phone alerts.');
      },
      on: async () => {},
      off: async () => {},
    },
    async getSession() {
      return readSession();
    },
    onAuthChange(cb) {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    async signIn(email, password, remember) {
      await wait();
      const user = profiles().find((x) => x.email.toLowerCase() === email.trim().toLowerCase());
      // Same message for unknown email and wrong password, so we never reveal who has an account.
      if (!user || password !== DEMO_PASSWORD) throw new Error('Wrong email or password.');
      enter({ userId: user.id, email: user.email }, remember ? localStorage : sessionStorage);
    },
    async sendSignInLink() {
      // The preview sends no email; the "check your email" screen offers a pretend link.
      await wait();
    },
    async verifySignInCode(email, code) {
      await wait();
      const user = profiles().find((x) => x.email.toLowerCase() === email.trim().toLowerCase());
      if (!user || code.trim() !== DEMO_SIGN_IN_CODE) throw new Error('That code is wrong or has expired. Ask for a new email.');
      enter({ userId: user.id, email: user.email });
    },
    async signOut() {
      localStorage.removeItem(K_SESSION);
      sessionStorage.removeItem(K_SESSION);
      emit();
    },
    async requestPasswordReset() {
      await wait();
    },
    async openEmailLink() {
      await wait();
      throw new Error('The demo has no email links.');
    },
    async setPassword(_password, current) {
      await wait();
      const s = readSession();
      if (current !== undefined && current !== DEMO_PASSWORD) throw new Error('That is not your password.');
      if (!s?.needsPassword) return;
      localStorage.setItem(K_SESSION, JSON.stringify({ userId: s.userId, email: s.email }));
      emit();
    },
    async listProfiles(workspaceId) {
      const w = workspaces().find((x) => x.id === workspaceId);
      if (!w || !w.members[me()]) return [];
      return profiles()
        .filter((x) => w.members[x.id])
        .map((x) => ({ ...x, owner: x.role === 'admin', role: w.members[x.id] }));
    },
    async myProfile(userId) {
      const x = profiles().find((y) => y.id === userId);
      return x ? { ...x, owner: x.role === 'admin' } : null;
    },
    async listWorkspaces() {
      return workspaces()
        .filter((w) => w.members[me()])
        .map<Workspace>((w) => ({ id: w.id, name: w.name, logoUrl: w.logoUrl, myRole: w.members[me()], company: companies.summary(w.companyId ?? HOUSE_ID) }));
    },
    async createWorkspace(name, beside) {
      await wait();
      const companyId = beside ? companyOf(beside) : HOUSE_ID;
      if (companyId === HOUSE_ID && profiles().find((x) => x.id === me())?.role !== 'admin') throw new Error('Only the owner can create workspaces');
      if (beside) adminOf(beside);
      const n = name.trim();
      if (!n || n.length > 60) throw new Error('Workspace names are 1 to 60 characters.');
      return addWorkspace(n, companyId);
    },
    async updateWorkspace(workspaceId, patch) {
      await wait();
      const { list, w } = adminOf(workspaceId);
      if (patch.name !== undefined && patch.name.trim()) w.name = patch.name.trim().slice(0, 60);
      if (patch.logoUrl !== undefined) w.logoUrl = patch.logoUrl || null;
      saveWorkspaces(list);
    },
    async uploadWorkspaceLogo(workspaceId, file) {
      adminOf(workspaceId);
      return await new Promise<string>((resolve, reject) => {
        const r = new FileReader();
        r.onload = () => resolve(String(r.result));
        r.onerror = () => reject(new Error('Could not read that image.'));
        r.readAsDataURL(file);
      });
    },
    async removeFromWorkspace(workspaceId, userId) {
      await wait();
      const { list, w } = adminOf(workspaceId);
      if (userId === me()) throw new Error('You can’t remove yourself');
      if (w.members[userId] === 'admin' && Object.values(w.members).filter((r) => r === 'admin').length <= 1) {
        throw new Error('The workspace needs at least one admin');
      }
      delete w.members[userId];
      saveWorkspaces(list);
    },
    async updateMyProfile(userId, patch: ProfileUpdate) {
      const list = profiles();
      const i = list.findIndex((x) => x.id === userId);
      if (i < 0) throw new Error('Profile not found.');
      list[i] = { ...list[i], ...patch };
      saveProfiles(list);
      return list[i];
    },
    async uploadAvatar(_userId, file) {
      return await new Promise<string>((resolve, reject) => {
        const r = new FileReader();
        r.onload = () => resolve(String(r.result));
        r.onerror = () => reject(new Error('Could not read that image.'));
        r.readAsDataURL(file);
      });
    },
    joinPresence(userId, status, onChange) {
      // Each tab announces itself; the map merges the demo people with live tabs.
      const tabs = new Map<string, { userId: string; status: PresenceStatus }>();
      const tabId = Math.random().toString(36).slice(2);
      const bc = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('parley-presence') : null;
      let mine = status;

      const publish = () => {
        const map: PresenceMap = { ...DEMO_PRESENCE };
        const rank = { online: 0, away: 1, offline: 2 } as const;
        for (const t of [...tabs.values(), { userId, status: mine }]) {
          // If the same person has several tabs, the most active status wins.
          const cur = map[t.userId];
          if (!cur || rank[t.status] < rank[cur]) map[t.userId] = t.status;
        }
        onChange(map);
      };
      const announce = (type: 'hello' | 'state') => bc?.postMessage({ type, tabId, userId, status: mine });

      if (bc) {
        bc.onmessage = (e: MessageEvent) => {
          const m = e.data as { type: string; tabId: string; userId: string; status: PresenceStatus };
          if (m.type === 'bye') tabs.delete(m.tabId);
          else tabs.set(m.tabId, { userId: m.userId, status: m.status });
          if (m.type === 'hello') announce('state');
          publish();
        };
      }
      announce('hello');
      publish();

      return {
        setStatus(s) {
          mine = s;
          announce('state');
          publish();
        },
        leave() {
          bc?.postMessage({ type: 'bye', tabId });
          bc?.close();
        },
      };
    },
    chat(userId, workspaceId) {
      return chatFor(userId, workspaceId);
    },
    calls(userId) {
      // Daniel rings you 40 seconds after sign-in in the preview (not in tests).
      return createDemoCalls(userId, chatFor(userId), { incomingAfterMs: import.meta.env.MODE === 'test' ? 0 : 40_000 });
    },
    /** The preview has nobody to send it to. */
    async reportProblem() { await wait(); },
    guests: createDemoGuests(),
    meetings(userId) {
      return createDemoMeetings(userId, chatFor(userId));
    },
    later(userId) {
      return createDemoLater(userId, chatFor(userId));
    },
    async signOutEverywhere() {
      // Every tab shares localStorage here, so signing out signs out everywhere.
      localStorage.removeItem(K_SESSION);
      sessionStorage.removeItem(K_SESSION);
      emit();
    },
    async setWorkspaceRole(workspaceId, userId, role) {
      await wait();
      const { list, w } = adminOf(workspaceId);
      if (!w.members[userId]) throw new Error('That person isn’t in this workspace');
      if (role === 'member' && w.members[userId] === 'admin' && Object.values(w.members).filter((r) => r === 'admin').length <= 1) {
        throw new Error('The workspace needs at least one admin');
      }
      w.members[userId] = role;
      saveWorkspaces(list);
    },
    async invite(workspaceId, email) {
      await wait();
      const { list, w } = adminOf(workspaceId);
      const person = profiles().find((x) => x.email.toLowerCase() === email.trim().toLowerCase());
      if (person && w.members[person.id]) throw new Error('That person is already in this workspace');
      companies.checkRoom(workspaceId);
      // The preview sends no email. People with another company would be asked first.
      if (!person || (companyOf(workspaceId) !== HOUSE_ID && !workspaces().some((x) => x.companyId === w.companyId && x.members[person.id]))) return 'invited';
      w.members[person.id] = 'member';
      saveWorkspaces(list);
      // Like the database: new members join the workspace's public channels.
      const chat = chatFor(me(), workspaceId);
      for (const c of await chat.listConversations()) {
        if (c.kind === 'channel' && !c.isPrivate) await chat.addMembers(c.id, [person.id]).catch(() => {});
      }
      return 'added';
    },
  };
}
