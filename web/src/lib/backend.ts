import { createDemoBackend } from './demoBackend';
import { createServerBackend } from './serverBackend';
import type { Backend } from './types';

/**
 * Picks the backend once at start-up.
 * With VITE_API_URL set (see .env.example) the app talks to the EA Meet server at that
 * address ("/" means the same address the app itself is served from). Without it the app
 * runs in demo mode in the browser, with made-up people and nothing saved anywhere else.
 */
// Written this way so that a build for a real server leaves the made-up people out.
export const backend: Backend = import.meta.env.VITE_API_URL
  ? createServerBackend(import.meta.env.VITE_API_URL === '/' ? '' : (import.meta.env.VITE_API_URL as string).trim())
  : createDemoBackend();
