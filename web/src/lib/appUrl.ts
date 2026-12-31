import { inDesktopApp } from './desktop';

/** The web address of EA Meet, for links that leave the app (the desktop app has none of its own). */
export function appUrl(): string {
  const server = (import.meta.env.VITE_API_URL as string | undefined)?.trim() ?? '';
  return inDesktopApp() && /^https?:/.test(server) ? `${server.replace(/\/+$/, '')}/` : `${window.location.origin}${window.location.pathname}`;
}
