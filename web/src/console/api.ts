import { createClient } from '@supabase/supabase-js';
import { demoConsole } from '../lib/console';
import { DEMO_PASSWORD } from '../lib/demoBackend';

/**
 * Sign-in and server calls for the console website. It signs in to the same Supabase project
 * as EA Meet, but keeps its own session (its own web address), and only the platform owner
 * (profiles.role = 'admin') gets in. Without Supabase keys it runs in demo mode.
 */

export interface ConsoleUser {
  email: string;
  name: string;
}

export interface ConsoleApi {
  readonly mode: 'supabase' | 'demo';
  /** The signed-in owner, or null. Signs out anyone who isn't the owner. */
  current(): Promise<ConsoleUser | null>;
  signIn(email: string, password: string): Promise<ConsoleUser>;
  signOut(): Promise<void>;
  call(action: 'status' | 'promote' | 'rollback', body?: Record<string, unknown>): Promise<unknown>;
}

const NOT_OWNER = 'This account is not the platform owner. Only the owner can use the console.';

function supabaseApi(url: string, key: string): ConsoleApi {
  const sb = createClient(url, key, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false, storageKey: 'ea-meet-console-auth' },
  });
  const owner = async (): Promise<ConsoleUser | null> => {
    const { data } = await sb.auth.getSession();
    const user = data.session?.user;
    if (!user) return null;
    const { data: prof } = await sb.from('profiles').select('role, full_name').eq('id', user.id).maybeSingle<{ role: string; full_name: string }>();
    if (prof?.role !== 'admin') {
      await sb.auth.signOut();
      throw new Error(NOT_OWNER);
    }
    return { email: user.email ?? '', name: prof.full_name || user.email || 'Owner' };
  };
  return {
    mode: 'supabase',
    current: () => owner().catch(() => null),
    async signIn(email, password) {
      const { error } = await sb.auth.signInWithPassword({ email: email.trim(), password });
      if (error) throw new Error(/invalid/i.test(error.message) ? 'Wrong email or password.' : error.message);
      const me = await owner();
      if (!me) throw new Error('Could not sign in. Try again.');
      return me;
    },
    async signOut() {
      await sb.auth.signOut();
    },
    async call(action, body = {}) {
      const { data, error } = await sb.functions.invoke('console', { body: { ...body, action } });
      if (error) {
        const res = (error as { context?: Response }).context;
        if (!res) throw new Error('The console could not reach the server. Check ALLOWED_ORIGINS includes this address (docs/CONSOLE.md).');
        const msg = res.status === 404
          ? 'The console server function is not deployed yet (docs/CONSOLE.md).'
          : ((await res.json?.().catch(() => null)) as { error?: string } | null)?.error;
        throw new Error(msg ?? 'The console could not reach the server. Try again.');
      }
      return data;
    },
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

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const key = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;

export const consoleApi: ConsoleApi = url && key ? supabaseApi(url, key) : demoApi();
