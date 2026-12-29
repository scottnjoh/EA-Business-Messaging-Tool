/**
 * The one place that knows whether EA Meet is running in a browser or inside the desktop
 * app (Tauri, see desktop/). Screens call these helpers and stay the same on both; in a
 * browser every helper either does nothing or says "not handled", so the web app behaves
 * exactly as before. The desktop-only code is loaded on demand, so browsers never download it.
 */
import { useEffect, useSyncExternalStore } from 'react';
import { lang } from './i18n';

type TauriInternals = { invoke(cmd: string, args?: Record<string, unknown>): Promise<unknown> };

export function inDesktopApp(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

/** Talks to the desktop shell (desktop/src-tauri/src/main.rs). */
async function shell<T = void>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<T>(cmd, args);
}

/** Desktop extras are best effort: a failed badge or alert must never break chat or a call. */
const quiet = (p: Promise<unknown>) => void p.catch(() => {});

/** Links to other websites open in the person's normal browser, not inside the app window. */
export function routeExternalLinks(): void {
  if (!inDesktopApp()) return;
  const tauri = (window as unknown as { __TAURI_INTERNALS__: TauriInternals }).__TAURI_INTERNALS__;
  document.addEventListener('click', (e) => {
    const a = (e.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null;
    if (!a || a.hasAttribute('download')) return;
    const url = new URL(a.href, location.href);
    if (url.origin === location.origin || !/^https?:$/.test(url.protocol)) return;
    e.preventDefault();
    void tauri.invoke('plugin:opener|open_url', { url: url.href });
  });
}

// ---------------------------------------------------------------- Is EA Meet in front?

let windowFocused = true;
const frontSubs = new Set<(front: boolean) => void>();

function setFocused(f: boolean) {
  if (f === windowFocused) return;
  windowFocused = f;
  frontSubs.forEach((s) => s(f));
}

/** Desktop app: says when its window comes to the front, or no longer is (also minimised or in the tray). */
export function onFrontChange(f: (front: boolean) => void): () => void {
  frontSubs.add(f);
  if (!windowFocused) f(false);
  return () => frontSubs.delete(f);
}

/**
 * Is the person looking at EA Meet right now? A browser tab counts while it's visible.
 * The desktop app counts only while its window is the active one: minimised, behind
 * another window or tucked away in the tray all mean "show a Windows alert instead".
 */
export function appInFront(): boolean {
  if (typeof document === 'undefined') return true;
  return document.visibilityState === 'visible' && (!inDesktopApp() || windowFocused);
}

async function trackFocus() {
  const { getCurrentWindow } = await import('@tauri-apps/api/window');
  const win = getCurrentWindow();
  const ask = () => quiet(win.isFocused().then(setFocused));
  ask();
  await win.onFocusChanged(({ payload }) => setFocused(payload));
  window.addEventListener('focus', ask);
  window.addEventListener('blur', ask);
  document.addEventListener('visibilitychange', ask);
}

/** Opens or closes the small call window that stays on top of other programs. */
export function callWindow(open: boolean): void {
  if (!inDesktopApp()) return;
  shell(open ? 'show_call_window' : 'hide_call_window').then(
    () => { if (open) smallWindow = 'opened'; },
    (e: unknown) => { if (open) smallWindow = `failed: ${String(e instanceof Error ? e.message : e).slice(0, 120)}`; },
  );
}

let smallWindow = '-';
/** For the call details: which EA Meet this is, and whether its small call window opened when asked. */
export function appNote(): string {
  if (!inDesktopApp()) return `browser, installed ${String(typeof window !== 'undefined' && window.matchMedia?.('(display-mode: standalone)').matches === true)}`;
  return `Windows app ${appVersion.value ?? '?'}, small window ${smallWindow}, in front ${String(windowFocused)}`;
}

/** Brings the EA Meet window to the front. */
export function showEaMeet(): void {
  if (inDesktopApp()) quiet(shell('show_window'));
}

// ---------------------------------------------------------------- Windows alerts

const alertClicks = new Map<number, () => void>();
let alertSeq = Math.floor(Date.now() / 1000) % 1_000_000;
let alertsReady: Promise<typeof import('@tauri-apps/plugin-notification')> | null = null;

function alerts() {
  alertsReady ??= import('@tauri-apps/plugin-notification').then(async (n) => {
    // Clicking an alert brings EA Meet forward and opens what it was about.
    await n.onAction((action) => {
      const id = (action as { notification?: { id?: number } | null }).notification?.id;
      quiet(shell('show_window'));
      if (id === undefined) return;
      alertClicks.get(id)?.();
      alertClicks.delete(id);
    });
    return n;
  });
  return alertsReady;
}

/**
 * Shows a Windows alert from the desktop app. Returns false in a browser, where the caller
 * uses the browser's own alerts as before.
 */
export function showDesktopAlert(title: string, body: string, onClick?: () => void): boolean {
  if (!inDesktopApp()) return false;
  quiet(
    alerts().then((n) => {
      const id = ++alertSeq;
      if (onClick) {
        alertClicks.set(id, onClick);
        // Old alerts sit in Windows' notification centre; don't keep their clicks for ever.
        if (alertClicks.size > 50) alertClicks.delete(alertClicks.keys().next().value!);
      }
      n.sendNotification({ id, title, body });
    }),
  );
  return true;
}

/** Unread count on the tray icon and the taskbar button. Nothing to do in a browser (the tab title shows it). */
export function setUnreadBadge(count: number): void {
  if (inDesktopApp()) quiet(shell('set_unread', { count: Math.max(0, Math.min(count, 9999)) }));
}

/** Someone is calling: bring the window back from the tray and flash its taskbar button. */
export function incomingCallAttention(): void {
  if (inDesktopApp()) quiet(shell('call_attention'));
}

// ---------------------------------------------------------------- Downloads

/**
 * Desktop app: ask where to save with the Windows Save dialog, then write the file there.
 * Returns true when that's done (or the person pressed Cancel), false when the caller
 * should download the browser's way.
 */
export async function saveWithDialog(url: string, name: string): Promise<boolean> {
  if (!inDesktopApp()) return false;
  try {
    const res = await fetch(url);
    return res.ok && (await saveBytes(new Uint8Array(await res.arrayBuffer()), name));
  } catch {
    return false;
  }
}

async function saveBytes(bytes: Uint8Array, name: string): Promise<boolean> {
  if (!inDesktopApp()) return false;
  try {
    const { invoke } = await import('@tauri-apps/api/core');
    await invoke<string | null>('save_file', bytes, { headers: { 'x-file-name': encodeURIComponent(name) } });
    return true;
  } catch {
    return false;
  }
}

/** Saves a file the app made itself (a calendar file, recovery codes). */
export async function saveText(text: string, name: string, mime: string): Promise<void> {
  if (await saveBytes(new TextEncoder().encode(text), name)) return;
  const url = URL.createObjectURL(new Blob([text], { type: mime }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

// ---------------------------------------------------------------- eameet:// links

/** The address that opens the desktop app from a web page or an email. */
export const DESKTOP_AUTH_REDIRECT = 'eameet://auth-callback';

/** The in-app screens an eameet:// link may open. */
const LINK_ROUTES = ['/accept-invite', '/reset-password'];

export type AppLink =
  /** A sign-in link: it carries a one-time pass (or an error). */
  | { kind: 'session'; fragment: string }
  /** Open this screen; it uses up the one-time token when the person presses its button. */
  | { kind: 'route'; route: string };

/**
 * Reads an eameet:// link. Understood forms:
 *   eameet://auth-callback#access_token=...&type=magiclink    (a sign-in link)
 *   eameet://auth-callback#/accept-invite?token_hash=...      ("Open in the EA Meet app" on the web page,
 *   eameet://auth-callback?token_hash=...&type=invite
 * Anything else is ignored (the app just comes to the front).
 */
export function parseAppLink(link: string): AppLink | null {
  const m = /^eameet:\/\/auth-callback\/?(\?[^#]*)?(?:#(.*))?$/i.exec(link.trim());
  if (!m) return null;
  const query = new URLSearchParams(m[1] ?? '');
  const fragment = (m[2] ?? '').slice((m[2] ?? '').lastIndexOf('#') + 1);
  if (/(^|&)(access_token|error)=/.test(fragment)) return { kind: 'session', fragment };
  if (LINK_ROUTES.some((r) => fragment === r || fragment.startsWith(`${r}?`))) return { kind: 'route', route: fragment };
  const hash = query.get('token_hash');
  const type = query.get('type');
  if (hash && (type === 'invite' || type === 'recovery')) {
    return { kind: 'route', route: `${type === 'invite' ? '/accept-invite' : '/reset-password'}?token_hash=${encodeURIComponent(hash)}` };
  }
  return null;
}

/** The link a web page offers so an invite or reset can be finished in the desktop app instead. */
export function appLinkFor(route: '/accept-invite' | '/reset-password', tokenHash: string): string {
  return `${DESKTOP_AUTH_REDIRECT}#${route}?token_hash=${encodeURIComponent(tokenHash)}`;
}

const HANDLED_LINK = 'eameet.link.handled';

/**
 * `atStart`: the link EA Meet was opened with (the app wasn't running). Later links arrive
 * while it's already open.
 */
function openAppLink(link: string, atStart = false) {
  // The link the app was started with is still reported after a reload; use it once.
  if (atStart && sessionStorage.getItem(HANDLED_LINK) === link) return;
  sessionStorage.setItem(HANDLED_LINK, link);
  const target = parseAppLink(link);
  if (!target) return;
  if (target.kind === 'route' && !atStart) {
    window.location.hash = `#${target.route}`;
    return;
  }
  // Start again with the link in the address, exactly as a browser arrives from the email,
  // so the same code reads it (authRedirect.ts, the backend and the router). A
  // signed-in link always needs this; at start-up it also keeps the sign-in screen from
  // opening first.
  window.location.replace(`${window.location.pathname}${window.location.search}#${target.kind === 'route' ? target.route : target.fragment}`);
  window.location.reload();
}

async function watchLinks() {
  const links = await import('@tauri-apps/plugin-deep-link');
  await links.onOpenUrl((urls) => urls.forEach((u) => openAppLink(u)));
  (await links.getCurrent())?.forEach((u) => openAppLink(u, true));
}

// ---------------------------------------------------------------- Staying in the tray

const TRAY_NOTICE = 'eameet.trayNoticeShown';

async function watchTray() {
  const { listen } = await import('@tauri-apps/api/event');
  // The first time the window is closed, say that EA Meet is still there.
  await listen('desktop://hidden-to-tray', () => {
    if (localStorage.getItem(TRAY_NOTICE)) return;
    localStorage.setItem(TRAY_NOTICE, '1');
    showDesktopAlert('EA Meet is still running', 'Calls and messages keep arriving. To close it, right-click its icon near the clock and choose Quit EA Meet.');
  });
}

/** Called once at start-up (main.tsx). Does nothing in a browser. */
export function startDesktop(): void {
  if (!inDesktopApp()) return;
  quiet(trackFocus());
  callWindow(false); // left over when the page was loaded again during a call
  quiet(import('@tauri-apps/api/app').then(async (a) => appVersion.set(await a.getVersion())));
  quiet(watchLinks());
  quiet(watchTray());
  quiet(shell('set_language', { lang })); // the tray menu and the Save window
  quiet(alerts());
  // Look for a new version shortly after opening, then every half hour, and install it by
  // itself once nobody is using EA Meet.
  window.setTimeout(() => void checkForUpdate(), 20_000);
  window.setInterval(() => void checkForUpdate(), 30 * 60_000);
  window.setInterval(() => void updateWhenIdle(), 30_000);
}

// ---------------------------------------------------------------- Start with Windows

/** "Start EA Meet when I sign in to Windows". `on` is null until known (and always null in a browser). */
export function useAutostart(): { on: boolean | null; set(on: boolean): Promise<void> } {
  const state = useStore(autostart);
  useEffect(() => {
    if (!inDesktopApp() || autostart.value !== null) return;
    quiet(import('@tauri-apps/plugin-autostart').then(async (a) => autostart.set(await a.isEnabled())));
  }, []);
  return {
    on: state,
    async set(on) {
      const a = await import('@tauri-apps/plugin-autostart');
      await (on ? a.enable() : a.disable());
      autostart.set(await a.isEnabled());
    },
  };
}

// ---------------------------------------------------------------- Updates

export interface UpdateState {
  /** idle: not checked yet. current: nothing newer. ready: a newer version can be installed. */
  status: 'idle' | 'checking' | 'current' | 'ready' | 'installing' | 'error';
  /** The newer version, when there is one. */
  version?: string;
  /** What changed, as the release says it (whatsNew.ts reads it). */
  changes?: unknown;
  /** Download progress while installing, 0 to 100, when the size is known. */
  percent?: number;
  message?: string;
}

type Update = NonNullable<Awaited<ReturnType<typeof import('@tauri-apps/plugin-updater').check>>>;
let pendingUpdate: Update | null = null;

function readNotes(notes?: string): unknown {
  try {
    return JSON.parse(notes ?? '');
  } catch {
    return undefined; // releases made before 29 December 2026 only say their name
  }
}

/** Asks GitHub Releases whether there's a newer EA Meet. `manual` shows errors (Settings button). */
export async function checkForUpdate(manual = false): Promise<void> {
  if (!inDesktopApp()) return;
  const now = updateState.value.status;
  if (now === 'checking' || now === 'installing' || (now === 'ready' && !manual)) return;
  if (manual) updateState.set({ status: 'checking' });
  try {
    const { check } = await import('@tauri-apps/plugin-updater');
    pendingUpdate = await check({ timeout: 30_000 });
    updateState.set(pendingUpdate ? { status: 'ready', version: pendingUpdate.version, changes: readNotes(pendingUpdate.body) } : { status: 'current' });
  } catch {
    // Offline, or no release published yet: only worth mentioning when the person asked.
    if (manual) updateState.set({ status: 'error', message: 'Couldn’t check for updates just now. Try again in a little while.' });
  }
}

/**
 * Downloads the new version and installs it. Windows closes EA Meet, shows a short
 * progress window and opens EA Meet again; the person stays signed in.
 */
export async function installUpdate(): Promise<void> {
  const update = pendingUpdate;
  if (!update) return;
  const about = { version: update.version, changes: updateState.value.changes };
  updateState.set({ status: 'installing', ...about });
  let total = 0;
  let got = 0;
  try {
    await update.downloadAndInstall((e) => {
      if (e.event === 'Started') total = e.data.contentLength ?? 0;
      else if (e.event === 'Progress') {
        got += e.data.chunkLength;
        if (total) updateState.set({ status: 'installing', ...about, percent: Math.min(100, Math.round((got / total) * 100)) });
      }
    });
  } catch {
    updateState.set({ status: 'error', ...about, message: 'The update couldn’t be installed. Try again in a moment.' });
  }
}

let inCall = false;
let awaySince: number | null = null;
let autoTriedAt = 0;
const AWAY_MS = 2 * 60_000;
const RETRY_MS = 3600_000;

/** The calls code says when a call is on or ringing: EA Meet never updates itself then. */
export function setInCall(on: boolean): void {
  inCall = on;
}

/** A message, note or form somebody has started and not sent yet. */
export function hasUnsentText(): boolean {
  return [...document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('textarea, input:not([type=checkbox]):not([type=radio]):not([type=range]):not([type=file])')].some((f) => f.value.trim() !== '');
}

/**
 * Runs every half minute in the desktop app. Installs a waiting update once EA Meet has
 * not been in front for two minutes, with no call and nothing half-written. The restarted
 * app stays in the tray if that's where it was.
 */
export async function updateWhenIdle(now = Date.now()): Promise<void> {
  if (appInFront() || inCall || hasUnsentText()) {
    awaySince = null;
    return;
  }
  awaySince ??= now;
  const { status, version } = updateState.value;
  if (!version || (status !== 'ready' && status !== 'error')) return;
  if (now - awaySince < AWAY_MS || (autoTriedAt && now - autoTriedAt < RETRY_MS)) return;
  autoTriedAt = now;
  await shell('restart_quietly').catch(() => {});
  await installUpdate();
}

export function useDesktopUpdate(): UpdateState {
  return useStore(updateState);
}

/** The installed desktop version (for Settings), or null in a browser. */
export function useDesktopVersion(): string | null {
  const v = useStore(appVersion);
  useEffect(() => {
    if (!inDesktopApp() || appVersion.value) return;
    quiet(import('@tauri-apps/api/app').then(async (a) => appVersion.set(await a.getVersion())));
  }, []);
  return v;
}

// ---------------------------------------------------------------- Tiny shared state

interface Store<T> { value: T; set(v: T): void; subscribe(f: () => void): () => void }

function store<T>(initial: T): Store<T> {
  const subs = new Set<() => void>();
  const s: Store<T> = {
    value: initial,
    set(v) {
      s.value = v;
      subs.forEach((f) => f());
    },
    subscribe(f) {
      subs.add(f);
      return () => subs.delete(f);
    },
  };
  return s;
}

function useStore<T>(s: Store<T>): T {
  return useSyncExternalStore(s.subscribe, () => s.value);
}

const autostart = store<boolean | null>(null);
const appVersion = store<string | null>(null);
const updateState = store<UpdateState>({ status: 'idle' });
