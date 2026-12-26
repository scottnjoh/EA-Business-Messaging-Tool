/** Workspace display name, shown on sign-in and in the sidebar header. */
export const WORKSPACE: string = (import.meta.env.VITE_WORKSPACE_NAME as string | undefined) || 'Acme Advisory';

/** Where clients can write until the owner sets another address on the Platform page. */
export const CONTACT_EMAIL = 'contact@cm-ea.com';

/**
 * The GitHub repository ("owner/name") whose Releases hold the desktop installers
 * (see desktop/README.md). Its releases must be public for people to download them.
 */
export const DESKTOP_RELEASES_REPO: string = (import.meta.env.VITE_DESKTOP_RELEASES_REPO as string | undefined) || '';

/** The installer's file name in every release, so one link always gives the latest version. */
export const WINDOWS_INSTALLER = 'EA-Meet-Windows-Setup.exe';

/**
 * Where "Get EA Meet for Windows" downloads from: the latest GitHub release, unless
 * VITE_DOWNLOAD_WINDOWS says otherwise. With neither set, a file served by the web app
 * itself (web/public/downloads/).
 */
export const DESKTOP_DOWNLOADS = {
  windows:
    (import.meta.env.VITE_DOWNLOAD_WINDOWS as string | undefined) ||
    (DESKTOP_RELEASES_REPO ? `https://github.com/${DESKTOP_RELEASES_REPO}/releases/latest/download/${WINDOWS_INSTALLER}` : `./downloads/${WINDOWS_INSTALLER}`),
  mac: (import.meta.env.VITE_DOWNLOAD_MAC as string | undefined) || '',
};
