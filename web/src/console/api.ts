import { demoConsole } from '../lib/console';
import { DEMO_PASSWORD } from '../lib/demoBackend';

/**
 * Sign-in and server calls for the console website. It signs in to the same EA Meet server
 * as the app, but keeps its own sign-in (its own web address), and only the platform owner
 * (profiles.role = 'admin') gets in. Without a server address it runs in demo mode.
 */

export interface ConsoleUser {
  email: string;
  name: string;
}

export interface ConsoleApi {
  readonly mode: 'server' | 'demo';
  /** The signed-in owner, or null. Signs out anyone who isn't the owner. */
  current(): Promise<ConsoleUser | null>;
  signIn(email: string, password: string): Promise<ConsoleUser>;
  signOut(): Promise<void>;
  call(action: 'status' | 'promote' | 'rollback', body?: Record<string, unknown>): Promise<unknown>;
}

const NOT_OWNER = 'This account is not the platform owner. Only the owner can use the console.';
const UNREACHABLE = 'The console could not reach the server. Check the server is running and that its CONSOLE_URL setting is this address (docs/CONSOLE.md).';

function serverApi(apiUrl: string): ConsoleApi {
  const base = `${(apiUrl === '/' ? window.location.origin : apiUrl).replace(/\/+$/, '')}/api`;
  const KEY = 'ea-meet-console-auth';
  const token = () => localStorage.getItem(KEY);

  async function request<T>(path: string, body?: unknown, auth = true): Promise<T> {
    let res: Response;
    try {
      res = await fetch(base + path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(auth && token() ? { Authorization: `Bearer ${token()}` } : {}) },
        body: JSON.stringify(body ?? {}),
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

  return {
    mode: 'server',
    current: () => owner().catch(() => null),
    async signIn(email, password) {
      const s = await request<{ token: string }>('/auth/sign-in', { email: email.trim(), password }, false);
      localStorage.setItem(KEY, s.token);
      const me = await owner();
      if (!me) throw new Error('Could not sign in. Try again.');
      return me;
    },
    async signOut() {
      await request('/auth/sign-out').catch(() => {});
      localStorage.removeItem(KEY);
    },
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
      sessionStorage.setItem(K, '1');
      return OWNER;
    },
    async signOut() {
      sessionStorage.removeItem(K);
    },
    call: demoConsole,
  };
}

const url = (import.meta.env.VITE_API_URL as string | undefined)?.trim();

export const consoleApi: ConsoleApi = url ? serverApi(url) : demoApi();
