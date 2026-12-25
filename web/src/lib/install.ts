/**
 * "Get the app": which install offer suits this device, and the browser's own
 * install prompt for phones (Android Chrome and Edge) when it offers one.
 */
import { useEffect, useState } from 'react';
import { DESKTOP_DOWNLOADS } from './config';

interface InstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

let deferred: InstallPromptEvent | null = null;
const subs = new Set<() => void>();
if (typeof window !== 'undefined') {
  // The browser fires this once, early; keep it so a button can show the prompt later.
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferred = e as InstallPromptEvent;
    subs.forEach((f) => f());
  });
  window.addEventListener('appinstalled', () => {
    deferred = null;
    subs.forEach((f) => f());
  });
}

export type Platform = 'windows' | 'mac' | 'ios' | 'android' | 'other';

export function detectPlatform(ua = navigator.userAgent, touchPoints = navigator.maxTouchPoints ?? 0): Platform {
  if (/android/i.test(ua)) return 'android';
  if (/iphone|ipad|ipod/i.test(ua) || (/macintosh/i.test(ua) && touchPoints > 1)) return 'ios';
  if (/windows/i.test(ua)) return 'windows';
  if (/macintosh|mac os x/i.test(ua)) return 'mac';
  return 'other';
}

/** Opened from a link inside another app (Facebook, LinkedIn…)? Those can't add anything to the home screen. */
export function inAppBrowser(ua = navigator.userAgent): boolean {
  return /FBAN|FBAV|FB_IAB|Instagram|LinkedInApp|MicroMessenger|WhatsApp|Snapchat|\bLine\/|; wv\)/i.test(ua);
}

/** Already running as an installed app (the desktop app, or added to the home screen)? */
export function runningAsApp(): boolean {
  if (typeof window === 'undefined') return false;
  if ('__TAURI_INTERNALS__' in window) return true;
  return window.matchMedia?.('(display-mode: standalone)').matches === true || (navigator as { standalone?: boolean }).standalone === true;
}

const DISMISS_KEY = 'parley.getapp.dismissedAt';
const DISMISS_DAYS = 30;

/** What the "Get the app" card should offer here, or null to show nothing. */
export function useInstallOffer() {
  const [, force] = useState(0);
  const [dismissedAt, setDismissedAt] = useState(() => Number(localStorage.getItem(DISMISS_KEY) ?? 0));
  useEffect(() => {
    const f = () => force((n) => n + 1);
    subs.add(f);
    return () => {
      subs.delete(f);
    };
  }, []);
  const platform = detectPlatform();
  const hidden = runningAsApp() || Date.now() - dismissedAt < DISMISS_DAYS * 864e5;
  const desktopUrl = platform === 'windows' ? DESKTOP_DOWNLOADS.windows : platform === 'mac' ? DESKTOP_DOWNLOADS.mac : '';
  return {
    platform,
    hidden,
    /** Direct download for this computer, if there is one. */
    desktopUrl,
    /** The browser can install the web app itself (Android, and Chrome/Edge on computers). */
    canPrompt: !!deferred,
    async prompt() {
      if (!deferred) return false;
      await deferred.prompt();
      const { outcome } = await deferred.userChoice;
      deferred = null;
      force((n) => n + 1);
      return outcome === 'accepted';
    },
    dismiss() {
      const now = Date.now();
      localStorage.setItem(DISMISS_KEY, String(now));
      setDismissedAt(now);
    },
  };
}
