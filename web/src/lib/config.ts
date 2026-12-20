/** Workspace display name, shown on sign-in and in the sidebar header. */
export const WORKSPACE: string = (import.meta.env.VITE_WORKSPACE_NAME as string | undefined) || 'Acme Advisory';

/**
 * Where the desktop installers are served from (see desktop/README.md). Relative paths are
 * served by the web app itself, e.g. Cloudflare Pages serving web/public/downloads/.
 */
export const DESKTOP_DOWNLOADS = {
  windows: (import.meta.env.VITE_DOWNLOAD_WINDOWS as string | undefined) || './downloads/EA-Meet-Windows-Setup.exe',
  mac: (import.meta.env.VITE_DOWNLOAD_MAC as string | undefined) || '',
};
