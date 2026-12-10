import { createDemoBackend } from './demoBackend';
import { createSupabaseBackend } from './supabaseBackend';
import type { Backend } from './types';

/**
 * Picks the backend once at start-up.
 * With VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY set (see .env.example) the real
 * Supabase backend is used; without them the app runs in demo mode in the browser.
 */
const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const key = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;

export const backend: Backend = url && key ? createSupabaseBackend(url, key) : createDemoBackend();
