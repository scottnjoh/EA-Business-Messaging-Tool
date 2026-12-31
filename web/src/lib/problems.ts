import { useSyncExternalStore } from 'react';
import { lastCall } from './callLine';
import { inDesktopApp } from './desktop';
import { lang } from './i18n';
import type { ProblemTopic } from './types';

/**
 * "Report a problem" can be opened from many places (a call, Settings, the user manual). The
 * window itself is screens/ReportProblem.tsx, once per page.
 */
export interface ProblemStart {
  topic?: ProblemTopic;
  /** The connection details of the call going on right now. */
  call?: string;
}

let open: ProblemStart | null = null;
let badCall = false;
const subs = new Set<() => void>();
const tell = () => subs.forEach((f) => f());
const follow = (f: () => void) => { subs.add(f); return () => subs.delete(f); };

export const reportProblem = (start: ProblemStart = {}) => { open = start; tell(); };
export const closeProblem = () => { open = null; tell(); };
export const useProblem = () => useSyncExternalStore(follow, () => open);

/** A call that just ended didn't go well, so the app offers to report it. The same rule as the console's Agents page. */
export function noteCall(r: { seconds: number; failed: number; cut: number; rough: number }) {
  badCall = r.failed > 0 || r.cut >= 5 || (r.rough >= 10 && r.rough * 10 >= r.seconds);
  tell();
}
export const forgetBadCall = () => { badCall = false; tell(); };
export const useBadCall = () => useSyncExternalStore(follow, () => badCall);

/** What helps to find the cause: this device and the last call. No names, no messages. */
export function technicalDetails(call?: string): string {
  const n = navigator as Navigator & { connection?: { effectiveType?: string } };
  const scripts = document.querySelector<HTMLScriptElement>('script[type="module"][src]')?.src.split('/').pop() ?? '';
  return [
    `${new Date().toISOString().slice(0, 16)}Z · ${inDesktopApp() ? 'Windows app' : 'browser'} · ${lang}`,
    n.userAgent.replace(/^Mozilla\/5\.0 /, ''),
    `screen ${window.innerWidth}x${window.innerHeight} · ${n.onLine ? 'online' : 'offline'}${n.connection?.effectiveType ? ` (${n.connection.effectiveType})` : ''} · alerts ${typeof Notification === 'undefined' ? 'not available' : Notification.permission}`,
    scripts && `version ${scripts}`,
    call ? `\nThis call:\n${call}` : lastCall() ? `\nLast call on this device:\n${lastCall()}` : '',
  ].filter(Boolean).join('\n');
}
