/**
 * Your settings on this device (Settings screen). Kept in localStorage, because most of
 * them are about this computer or phone: its microphone, its speakers, its alerts.
 */
import { useSyncExternalStore } from 'react';

export type NotifyLevel = 'all' | 'mentions' | 'none';
export type TextSize = 'normal' | 'large' | 'larger';

export interface Prefs {
  /** Desktop alerts: every message, only DMs and @mentions, or none. */
  notify: NotifyLevel;
  /** Message sound and ringtone. */
  sounds: boolean;
  /** Sounds during a call: picked up, someone joins or leaves, a guest waits, hung up… */
  callSounds: boolean;
  /** Chosen microphone and speaker (device ids); empty = the system default. */
  micId: string;
  /** Camera for video calls ('' = the browser's default). */
  camId: string;
  speakerId: string;
  /** Blur what is behind you on camera. */
  blur: boolean;
  /** Start every call with your microphone off. */
  joinMuted: boolean;
  /** The small floating call window opens by itself when you leave EA Meet during a call. */
  miniCall: boolean;
  textSize: TextSize;
  reduceMotion: boolean;
  /** Enter sends (Shift+Enter for a new line); off = Ctrl/⌘+Enter sends. */
  enterSends: boolean;
}

export const DEFAULT_PREFS: Prefs = {
  notify: 'mentions', sounds: true, callSounds: true, micId: '', camId: '', speakerId: '', blur: false, joinMuted: false, miniCall: true, textSize: 'normal', reduceMotion: false, enterSends: true,
};

const KEY = 'parley.prefs.v1';
const subs = new Set<() => void>();
let cache: Prefs | null = null;

export function getPrefs(): Prefs {
  if (cache) return cache;
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Prefs>;
    // Whoever had turned the other sounds off gets no new ones.
    cache = { ...DEFAULT_PREFS, callSounds: saved.sounds ?? true, ...saved };
  } catch {
    cache = { ...DEFAULT_PREFS };
  }
  return cache;
}

export function setPrefs(patch: Partial<Prefs>): void {
  cache = { ...getPrefs(), ...patch };
  localStorage.setItem(KEY, JSON.stringify(cache));
  applyPrefs();
  subs.forEach((f) => f());
}

/** For tests. */
export function resetPrefs(): void {
  cache = null;
  localStorage.removeItem(KEY);
  applyPrefs();
  subs.forEach((f) => f());
}

export function usePrefs(): Prefs {
  return useSyncExternalStore(
    (f) => {
      subs.add(f);
      return () => {
        subs.delete(f);
      };
    },
    getPrefs,
    getPrefs,
  );
}

const ZOOM: Record<TextSize, string> = { normal: '1', large: '1.1', larger: '1.2' };

/** Text size and reduced motion apply to the whole page. */
export function applyPrefs(): void {
  if (typeof document === 'undefined') return;
  const p = getPrefs();
  const root = document.documentElement;
  root.style.setProperty('--app-zoom', ZOOM[p.textSize]);
  root.classList.toggle('reduce-motion', p.reduceMotion);
}

if (typeof window !== 'undefined') {
  // Another tab changed a setting.
  window.addEventListener('storage', (e) => {
    if (e.key !== KEY) return;
    cache = null;
    applyPrefs();
    subs.forEach((f) => f());
  });
}
