/**
 * The app's language: English or French (docs/LANGUAGES.md).
 *
 * The screens are written in plain English. While building, i18n/plugin.mjs turns each of
 * their texts into a look-up here, so nobody has to write look-ups by hand. The French is in
 * src/i18n/fr.json and is only downloaded when French is chosen.
 */
import { createElement, Fragment, type ReactNode } from 'react';

export type Lang = 'en' | 'fr';
export const LANGUAGES: { id: Lang; name: string }[] = [{ id: 'en', name: 'English' }, { id: 'fr', name: 'Français' }];

const KEY = 'eameet.lang';

/** What the person chose on this device, else their browser's language. The owner's console is English only. */
function startLanguage(): Lang {
  const drawing = (globalThis as { __EA_MEET_DRAW__?: Lang }).__EA_MEET_DRAW__; // prerender.mjs, while building
  if (drawing) return drawing;
  if (typeof document === 'undefined' || document.documentElement.dataset.only === 'en') return 'en';
  try {
    const chosen = localStorage.getItem(KEY);
    if (chosen === 'en' || chosen === 'fr') return chosen;
  } catch {
    /* storage is blocked: go by the browser */
  }
  return /^fr\b/i.test(navigator.language ?? '') ? 'fr' : 'en';
}

export const lang: Lang = startLanguage();

/** Changing language starts the page again: texts made when it loaded change too. */
export function setLanguage(next: Lang): void {
  if (next === lang) return;
  localStorage.setItem(KEY, next);
  window.location.reload();
}

interface Dictionary { screens: Record<string, string>; server: Record<string, string> }
/** French puts a space that never breaks the line before : ; ? ! » and after «. */
export const frenchSpaces = (s: string) => s.replace(/ ([;?!])/g, '\u202f$1').replace(/ ([:»])/g, '\u00a0$1').replace(/« /g, '«\u00a0');

const dict: Dictionary | null = lang === 'fr' ? ((await import('../i18n/fr.json')).default as unknown as Dictionary) : null;
if (dict && typeof document !== 'undefined') document.documentElement.lang = 'fr';

const parts = new Map<string, (string | number)[]>();
/** "Hello {0}!" → ['Hello ', 0, '!'], in the chosen language. */
function split(key: string): (string | number)[] {
  let p = parts.get(key);
  if (!p) {
    const text = dict ? frenchSpaces(dict.screens[key] ?? dict.server[key] ?? key) : key;
    p = text.split(/\{(\d+)\}/).map((x, i) => (i % 2 ? Number(x) : x)).filter((x) => x !== '');
    parts.set(key, p);
  }
  return p;
}

/** A text, with its values in place of {0}, {1}… Written by i18n/plugin.mjs. */
export function t(key: string, values: unknown[] = []): string {
  return split(key).map((x) => (typeof x === 'number' ? String(values[x]) : x)).join('');
}

/** The same for a text in a screen, whose values can be links, bold words and so on. */
export function tx(key: string, values: ReactNode[] = []): ReactNode {
  const out = split(key).map((x) => (typeof x === 'number' ? values[x] : x));
  if (out.every((x) => x === null || typeof x !== 'object')) return out.filter((x) => x !== null && x !== undefined && typeof x !== 'boolean').join('');
  return createElement(Fragment, null, ...out);
}

/** "1 member", "3 members". French counts 0 as one. */
export function count(n: number, one: string, many: string): string {
  const fr = dict?.screens[`#${one}|${many}`] ?? dict?.screens[`#${one}`];
  if (!fr) return `${n} ${n === 1 ? one : many}`;
  const [single, several] = fr.split('|');
  return `${n} ${Math.abs(n) < 2 ? single : several}`;
}

/** A word that the finder can't see is a text: marks it as one. */
export const tr = (key: string) => t(key);

let patterns: [RegExp, string][] | null = null;
/** A message from the server, which always writes English. Unknown ones stay as they are. */
export function said(message: string): string {
  if (!dict || !message) return message;
  if (dict.screens[message] || dict.server[message]) return t(message);
  patterns ??= Object.keys(dict.server).filter((k) => /\{\d\}/.test(k))
    .map((k) => [new RegExp(`^${k.replace(/[.*+?^$()|[\]\\]/g, '\\$&').replace(/\{\d\}/g, '(.+)')}$`), k]);
  for (const [re, key] of patterns) {
    const m = re.exec(message);
    if (m) return t(key, m.slice(1));
  }
  return message;
}

/** For dates and times. In English, your browser's own way if it is an English one. */
export const locale: string | undefined = lang === 'fr' ? 'fr' : /^en\b/i.test(globalThis.navigator?.language ?? 'en') ? undefined : 'en-GB';
/** 1.5 or 1,5 */
export const decimal = (n: number) => (lang === 'fr' ? n.toFixed(1).replace('.', ',') : n.toFixed(1));
