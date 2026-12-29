/**
 * Tells people that a newer EA Meet is there, and what changed in it. Each change people can
 * notice gets a line in src/whatsNew.json (docs/UPDATES.md); changes without one don't bother
 * anybody, and simply arrive the next time EA Meet is opened.
 */
import { useEffect, useState } from 'react';
import mine from '../whatsNew.json';
import { hasUnsentText, inDesktopApp, installUpdate, useDesktopUpdate } from './desktop';
import { lang, tr } from './i18n';

export interface Release { n: number; date: string; en: string[]; fr: string[] }

const SEEN = 'eameet.whatsNew';
const MINE = mine[0].n;
const EVERY_MS = 10 * 60_000;
const MAX_LINES = 4;

/** Reads the list another version of EA Meet sent. Anything unexpected counts as nothing new. */
export function readReleases(x: unknown): Release[] {
  if (!Array.isArray(x)) return [];
  const lines = (l: unknown) => Array.isArray(l) && l.every((t) => typeof t === 'string');
  return x.filter((r): r is Release => !!r && Number.isInteger((r as Release).n) && lines((r as Release).en) && lines((r as Release).fr)).sort((a, b) => b.n - a.n);
}

/** What changed after version `n`, newest first, in the person's language. */
export function changesSince(n: number, all: Release[]): string[] {
  return all.filter((r) => r.n > n).flatMap((r) => r[lang]).slice(0, MAX_LINES);
}

function lastSeen(): number {
  const n = Number(localStorage.getItem(SEEN));
  if (n) return n;
  // The first time here: nothing is "new", except to someone who used EA Meet before it kept count.
  return Object.keys(localStorage).some((k) => k.startsWith('parley.notif.seen.') || k === 'parley.prefs.v1') ? 0 : MINE;
}
const markSeen = (n: number) => localStorage.setItem(SEEN, String(n));

export interface News {
  /** ready: a newer version can be fetched. updated: this is the newer version, just say what changed. */
  kind: 'ready' | 'updated';
  lines: string[];
  busy: boolean;
  percent?: number;
  error?: string;
  /** Gets the newer version. You stay signed in. */
  update(): void;
  close(): void;
}

export function useWhatsNew(): News | null {
  const [seen, setSeen] = useState(lastSeen);
  const [found, setFound] = useState<Release[]>([]);
  const [later, setLater] = useState(0);
  const desktop = useDesktopUpdate();

  useEffect(() => { if (!localStorage.getItem(SEEN) && seen) markSeen(seen); }, [seen]);

  // Browsers and phones: look at the address EA Meet came from. The Windows app hears about it from its updater.
  useEffect(() => {
    if (inDesktopApp()) return;
    let last = Date.now();
    const look = () => {
      if (document.visibilityState !== 'visible' || Date.now() - last < EVERY_MS) return;
      last = Date.now();
      fetch('./whats-new.json', { cache: 'no-store' }).then((r) => (r.ok ? r.json() : [])).then((x) => setFound(readReleases(x)), () => {});
    };
    const t = window.setInterval(look, 60_000);
    document.addEventListener('visibilitychange', look);
    return () => { window.clearInterval(t); document.removeEventListener('visibilitychange', look); };
  }, []);

  const offered = inDesktopApp() ? (desktop.version ? readReleases(desktop.changes) : []) : found;
  const newest = offered[0]?.n ?? 0;
  if (newest > MINE && newest > later) {
    const lines = changesSince(MINE, offered);
    if (lines.length) {
      return {
        kind: 'ready', lines, busy: desktop.status === 'installing', percent: desktop.percent, error: desktop.status === 'error' ? desktop.message : undefined,
        update() {
          if (hasUnsentText() && !window.confirm(tr('You have started a message or a form. It will be lost. Update now?'))) return;
          // They have just read what changed: don't tell them again afterwards.
          markSeen(newest);
          if (inDesktopApp()) void installUpdate();
          else window.location.reload();
        },
        close: () => setLater(newest),
      };
    }
  }
  const lines = changesSince(seen, readReleases(mine));
  if (!lines.length) return null;
  const close = () => { markSeen(MINE); setSeen(MINE); };
  return { kind: 'updated', lines, busy: false, update: close, close };
}
