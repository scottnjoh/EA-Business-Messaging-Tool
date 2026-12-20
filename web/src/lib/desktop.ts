/**
 * Small bits of glue for when EA Meet runs inside the desktop app (Tauri).
 * The web app itself is unchanged; these only switch on inside the app window.
 */
type TauriInternals = { invoke(cmd: string, args?: Record<string, unknown>): Promise<unknown> };

export function inDesktopApp(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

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
