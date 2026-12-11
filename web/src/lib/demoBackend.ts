import { createDemoChat } from './demoChat';
import { createDemoCalls } from './demoCalls';
import { createDemoMeetings } from './demoMeetings';
import type { Backend, ChatApi, PresenceMap, PresenceStatus, Profile, ProfileUpdate, Session } from './types';

/**
 * In-browser demo backend. Used when VITE_SUPABASE_URL is not set, so the app
 * can be previewed with no server. Data lives in localStorage; presence is
 * shared between your open tabs with BroadcastChannel, and the other demo
 * people have the statuses shown in the design.
 *
 * Never use this for real data: passwords here are a fixed demo value.
 */

export const DEMO_PASSWORD = 'parley-demo1';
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
  const chatFor = (userId: string) => {
    let c = chats.get(userId);
    if (!c) {
      c = createDemoChat(userId, () => profiles().find((x) => x.id === userId)?.role === 'admin');
      chats.set(userId, c);
    }
    return c;
  };
  const listeners = new Set<(s: Session | null) => void>();
  const profiles = (): Profile[] => load(localStorage, K_PROFILES, SEED);
  const saveProfiles = (list: Profile[]) => localStorage.setItem(K_PROFILES, JSON.stringify(list));
  const readSession = (): Session | null => load(localStorage, K_SESSION, null) ?? load(sessionStorage, K_SESSION, null);
  const emit = () => listeners.forEach((l) => l(readSession()));

  return {
    mode: 'demo',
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
      const s: Session = { userId: user.id, email: user.email };
      (remember ? localStorage : sessionStorage).setItem(K_SESSION, JSON.stringify(s));
      emit();
    },
    async sendSignInLink() {
      // The preview sends no email; the "check your email" screen offers a pretend link.
      await wait();
    },
    async verifySignInCode(email, code) {
      await wait();
      const user = profiles().find((x) => x.email.toLowerCase() === email.trim().toLowerCase());
      if (!user || code.trim() !== DEMO_SIGN_IN_CODE) throw new Error('That code is wrong or has expired. Ask for a new email.');
      localStorage.setItem(K_SESSION, JSON.stringify({ userId: user.id, email: user.email }));
      emit();
    },
    async signOut() {
      localStorage.removeItem(K_SESSION);
      sessionStorage.removeItem(K_SESSION);
      emit();
    },
    async requestPasswordReset() {
      await wait();
    },
    async setPassword() {
      await wait();
    },
    async listProfiles() {
      return profiles();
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
    chat(userId) {
      return chatFor(userId);
    },
    calls(userId) {
      // Daniel rings you 40 seconds after sign-in in the preview (not in tests).
      return createDemoCalls(userId, chatFor(userId), { incomingAfterMs: import.meta.env.MODE === 'test' ? 0 : 40_000 });
    },
    meetings(userId) {
      return createDemoMeetings(userId, chatFor(userId));
    },
    async signOutEverywhere() {
      // Every tab shares localStorage here, so signing out signs out everywhere.
      localStorage.removeItem(K_SESSION);
      sessionStorage.removeItem(K_SESSION);
      emit();
    },
    async setWorkspaceRole(userId, role) {
      await wait();
      const session = readSession();
      const list = profiles();
      if (list.find((x) => x.id === session?.userId)?.role !== 'admin') throw new Error('Only workspace admins can change roles');
      const i = list.findIndex((x) => x.id === userId);
      if (i < 0) throw new Error('Person not found');
      if (role === 'member' && list[i].role === 'admin' && list.filter((x) => x.role === 'admin').length <= 1) {
        throw new Error('The workspace needs at least one admin');
      }
      list[i] = { ...list[i], role };
      saveProfiles(list);
    },
    async invite(email) {
      await wait();
      const session = readSession();
      if (profiles().find((x) => x.id === session?.userId)?.role !== 'admin') throw new Error('Only workspace admins can invite people');
      if (profiles().some((x) => x.email.toLowerCase() === email.trim().toLowerCase())) throw new Error('That person is already in the workspace');
      // The preview sends no email.
    },
  };
}
