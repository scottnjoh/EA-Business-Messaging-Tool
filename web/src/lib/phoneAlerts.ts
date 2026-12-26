/**
 * Phone alerts: messages and calls reach the phone's lock screen even when EA Meet is
 * closed. The phone's own browser receives them (web/public/sw.js); on iPhone that only
 * works once EA Meet is on the home screen. Computers have their own alerts already.
 */
import { useEffect, useState } from 'react';
import { backend } from './backend';
import { useAuth } from './auth';
import { detectPlatform, runningAsApp } from './install';
import { inDesktopApp } from './desktop';
import { getPrefs, usePrefs } from './prefs';

const ON_KEY = 'ea-meet.phone-alerts';

export type AlertSupport = 'ok' | 'add-to-home-first' | 'not-a-phone' | 'unsupported';

export function alertSupport(): AlertSupport {
  const platform = detectPlatform();
  if (inDesktopApp() || (platform !== 'ios' && platform !== 'android')) return 'not-a-phone';
  if (platform === 'ios' && !runningAsApp()) return 'add-to-home-first';
  return 'serviceWorker' in navigator && 'PushManager' in window && typeof Notification !== 'undefined' ? 'ok' : 'unsupported';
}
export const alertsOn = () => localStorage.getItem(ON_KEY) === '1' && typeof Notification !== 'undefined' && Notification.permission === 'granted';

const bytes = (b64url: string) => Uint8Array.from(atob(b64url.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

/** Tells the server where this phone is, with the alert level from Settings. */
async function register(): Promise<void> {
  const reg = await navigator.serviceWorker.register('./sw.js');
  await navigator.serviceWorker.ready;
  const key = bytes(await backend.alerts.key());
  let sub = await reg.pushManager.getSubscription();
  const old = sub?.options.applicationServerKey;
  if (sub && old && String(new Uint8Array(old)) !== String(key)) {
    await sub.unsubscribe(); // made for a server with another key
    sub = null;
  }
  sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
  const { endpoint, keys } = sub.toJSON();
  await backend.alerts.on({ endpoint: endpoint!, keys: { p256dh: keys!.p256dh, auth: keys!.auth }, level: getPrefs().notify });
}

export async function turnAlertsOn(): Promise<void> {
  // The phone asks its question here; it must follow a tap.
  if ((await Notification.requestPermission()) !== 'granted') throw new Error('Your phone is blocking alerts from EA Meet. Allow notifications for EA Meet in your phone’s settings, then try again.');
  await register();
  localStorage.setItem(ON_KEY, '1');
}
export async function turnAlertsOff(): Promise<void> {
  localStorage.removeItem(ON_KEY);
  await backend.alerts.off();
  const reg = await navigator.serviceWorker.getRegistration();
  await (await reg?.pushManager.getSubscription())?.unsubscribe();
}

// ---------------------------------------------------------------- Opening the chat an alert was about

export interface ChatTarget { ws: string; conv: string }
let target: ChatTarget | null = null;
const waiting = new Set<() => void>();

/** "#/app?ws=...&chat=..." is how a tapped alert opens EA Meet when it was closed ("#/?ws=..." from an older copy of sw.js). */
export function chatFromHash(hash: string): ChatTarget | null {
  const q = new URLSearchParams(/^#\/(?:app)?\?(.*)$/.exec(hash)?.[1] ?? '');
  const ws = q.get('ws');
  const conv = q.get('chat');
  return ws && conv ? { ws, conv } : null;
}
if (typeof window !== 'undefined') {
  target = chatFromHash(window.location.hash);
  if (target) history.replaceState(null, '', `${window.location.pathname}${window.location.search}#/app`);
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker?.addEventListener?.('message', (e: MessageEvent<{ openChat?: ChatTarget }>) => {
      if (e.data?.openChat?.conv) openFromAlert(e.data.openChat);
    });
  }
}
export function openFromAlert(t: ChatTarget): void {
  target = t;
  waiting.forEach((f) => f());
}

/** In the app: keeps this phone's alerts up to date, and opens the chat of a tapped alert. */
export function usePhoneAlerts(o: { ready: boolean; has(conv: string): boolean; open(conv: string): void }) {
  const { workspace, workspaces, switchWorkspace } = useAuth();
  const { notify } = usePrefs();
  useEffect(() => {
    if (alertSupport() === 'ok' && alertsOn()) void register().catch(() => {}); // offline: next time
  }, [notify]);

  const [n, bump] = useState(0);
  useEffect(() => {
    const f = () => bump((x) => x + 1);
    waiting.add(f);
    return () => void waiting.delete(f);
  }, []);
  const { ready, has, open } = o;
  useEffect(() => {
    if (!target || !ready || !workspace) return;
    if (target.ws !== workspace.id && workspaces?.some((w) => w.id === target!.ws)) return switchWorkspace(target.ws); // starts afresh there, then opens it
    const { conv } = target;
    target = null;
    if (has(conv)) open(conv);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [n, ready, workspace?.id, workspaces]);
}
