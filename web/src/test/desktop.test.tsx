import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { appInFront, appLinkFor, checkForUpdate, DESKTOP_AUTH_REDIRECT, inDesktopApp, parseAppLink, saveWithDialog, setUnreadBadge, showDesktopAlert, startDesktop } from '../lib/desktop';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.resetModules();
  localStorage.clear();
});

describe('eameet:// links (desktop app)', () => {
  it('reads a sign-in link', () => {
    expect(parseAppLink('eameet://auth-callback#access_token=a.b.c&refresh_token=r&type=recovery')).toEqual({
      kind: 'session',
      fragment: 'access_token=a.b.c&refresh_token=r&type=recovery',
    });
    // Windows and some browsers add a "/" after the host.
    expect(parseAppLink('eameet://auth-callback/#access_token=a&type=invite')?.kind).toBe('session');
    expect(parseAppLink('EAMEET://AUTH-CALLBACK#error=access_denied&error_description=expired')?.kind).toBe('session');
  });

  it('opens the invite and reset screens from a token link', () => {
    expect(parseAppLink('eameet://auth-callback#/accept-invite?token_hash=abc123&type=invite')).toEqual({ kind: 'route', route: '/accept-invite?token_hash=abc123&type=invite' });
    expect(parseAppLink('eameet://auth-callback?token_hash=abc%2B1&type=recovery')).toEqual({ kind: 'route', route: '/reset-password?token_hash=abc%2B1' });
    expect(parseAppLink(appLinkFor('/accept-invite', 'h+1/2'))).toEqual({ kind: 'route', route: '/accept-invite?token_hash=h%2B1%2F2' });
    expect(appLinkFor('/reset-password', 'x').startsWith(DESKTOP_AUTH_REDIRECT)).toBe(true);
  });

  it('ignores anything else', () => {
    expect(parseAppLink('eameet://auth-callback')).toBeNull();
    expect(parseAppLink('eameet://auth-callback#/settings')).toBeNull();
    expect(parseAppLink('eameet://auth-callback#/accept-invitexyz')).toBeNull();
    expect(parseAppLink('eameet://something-else#access_token=a')).toBeNull();
    expect(parseAppLink('https://example.com/#access_token=a')).toBeNull();
    expect(parseAppLink('eameet://auth-callback?token_hash=abc&type=signup')).toBeNull();
  });
});

describe('in a browser, the desktop helpers stay out of the way', () => {
  it('reports "not the desktop app" and does nothing', async () => {
    expect(inDesktopApp()).toBe(false);
    expect(appInFront()).toBe(true);
    expect(showDesktopAlert('Hi', 'there')).toBe(false);
    expect(await saveWithDialog('blob:x', 'a.pdf')).toBe(false);
    expect(() => {
      setUnreadBadge(3);
      startDesktop();
    }).not.toThrow();
    await expect(checkForUpdate(true)).resolves.toBeUndefined();
  });
});

describe('"Get EA Meet for Windows" and GitHub Releases', () => {
  async function card(release: unknown, status = 200) {
    vi.stubEnv('VITE_DESKTOP_RELEASES_REPO', 'acme/ea-meet');
    vi.stubGlobal('navigator', { ...navigator, userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)', maxTouchPoints: 0 });
    const fetchMock = vi.fn(async () => new Response(JSON.stringify(release), { status }));
    vi.stubGlobal('fetch', fetchMock);
    const { GetAppCard } = await import('../screens/GetApp');
    render(<MemoryRouter><GetAppCard /></MemoryRouter>);
    return fetchMock;
  }

  it('links to the latest release once one is published', async () => {
    const fetchMock = await card({ tag_name: 'desktop-v0.2.0', assets: [{ name: 'latest.json' }, { name: 'EA-Meet-Windows-Setup.exe' }] });
    const link = await screen.findByRole('link', { name: /download for windows/i });
    expect(link.getAttribute('href')).toBe('https://github.com/acme/ea-meet/releases/latest/download/EA-Meet-Windows-Setup.exe');
    expect(fetchMock).toHaveBeenCalledWith('https://api.github.com/repos/acme/ea-meet/releases/latest', expect.anything());
  });

  it('is offered as the last step of registering a company', async () => {
    await card({ assets: [{ name: 'EA-Meet-Windows-Setup.exe' }] });
    cleanup();
    const { DownloadStep } = await import('../screens/GetApp');
    render(<DownloadStep />);
    expect(await screen.findByRole('link', { name: 'Download EA Meet for Windows' })).toBeTruthy();
  });

  it('says "coming soon" while there is no public release', async () => {
    await card({ message: 'Not Found' }, 404);
    await waitFor(() => expect(screen.getByText(/desktop app coming soon/i)).toBeTruthy());
    expect(screen.queryByRole('link', { name: /download for windows/i })).toBeNull();
  });
});

describe('the open download page', () => {
  async function page(userAgent: string, status = 200) {
    vi.resetModules();
    vi.stubEnv('VITE_DESKTOP_RELEASES_REPO', 'acme/ea-meet');
    vi.stubGlobal('navigator', { ...navigator, userAgent, maxTouchPoints: 5 });
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ assets: [{ name: 'EA-Meet-Windows-Setup.exe' }] }), { status })));
    vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
    const { App } = await import('../App');
    window.location.hash = '#/download';
    render(<App />);
    expect(await screen.findByRole('heading', { name: 'Get EA Meet' })).toBeInTheDocument();
    return screen.getAllByRole('article').map((a) => a.getAttribute('aria-label'));
  }
  const WINDOWS = 'https://github.com/acme/ea-meet/releases/latest/download/EA-Meet-Windows-Setup.exe';

  it('starts with the phone on a phone, without signing in, and still has the Windows download', async () => {
    expect(await page('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Safari/604.1')).toEqual(['EA Meet on this iPhone or iPad', 'EA Meet for Windows']);
    expect(screen.getByText('Add to Home Screen')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Download for Windows' })).toHaveAttribute('href', WINDOWS);
  });

  it('installs with one tap where Android allows it', async () => {
    await page('Mozilla/5.0 (Linux; Android 15; Pixel 9) Chrome/140 Mobile');
    expect(screen.getByText('Install app')).toBeInTheDocument();
    const prompt = vi.fn(async () => {});
    act(() => void window.dispatchEvent(Object.assign(new Event('beforeinstallprompt'), { prompt, userChoice: Promise.resolve({ outcome: 'accepted' }) })));
    const install = await screen.findByRole('button', { name: 'Install EA Meet' });
    await act(async () => install.click());
    expect(prompt).toHaveBeenCalled();
  });

  it('keeps the download when GitHub is too busy to say whether it is there', async () => {
    expect(await page('Mozilla/5.0 (Windows NT 10.0; Win64; x64)', 403)).toEqual(['EA Meet for Windows', 'EA Meet on your phone']);
    await waitFor(() => expect(fetch).toHaveBeenCalled());
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(screen.getByRole('link', { name: 'Download for Windows' })).toHaveAttribute('href', WINDOWS);
    expect(screen.getByRole('img', { name: /QR code/ })).toBeInTheDocument();
  });

  it('notices links opened inside another app', async () => {
    const { inAppBrowser } = await import('../lib/install');
    expect(inAppBrowser('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) [FBAN/FBIOS;FBAV/480]')).toBe(true);
    expect(inAppBrowser('Mozilla/5.0 (Linux; Android 15; Pixel 9; wv) Chrome/140')).toBe(true);
    expect(inAppBrowser('Mozilla/5.0 (Linux; Android 15; Pixel 9) Chrome/140 Mobile Safari/537.36')).toBe(false);
  });
});

describe('the desktop app updates itself', () => {
  const install = vi.fn(async () => {});
  const calls: string[] = [];
  beforeEach(() => {
    vi.resetModules();
    install.mockClear();
    calls.length = 0;
    Object.assign(window, { __TAURI_INTERNALS__: {} });
    vi.doMock('@tauri-apps/plugin-updater', () => ({ check: async () => ({ version: '0.3.9', downloadAndInstall: install }) }));
    vi.doMock('@tauri-apps/api/core', () => ({ invoke: async (cmd: string) => void calls.push(cmd) }));
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
  });
  afterEach(() => {
    vi.restoreAllMocks();
    document.body.innerHTML = '';
    delete (window as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
  });
  const MIN = 60_000;

  it('after two minutes out of sight, and not again for an hour if that failed', async () => {
    const d = await import('../lib/desktop');
    await d.checkForUpdate();
    await d.updateWhenIdle(MIN);
    await d.updateWhenIdle(2 * MIN);
    expect(install).not.toHaveBeenCalled();
    install.mockRejectedValueOnce(new Error('offline'));
    await d.updateWhenIdle(3 * MIN);
    expect(install).toHaveBeenCalledTimes(1);
    expect(calls).toEqual(['restart_quietly']);
    await d.updateWhenIdle(10 * MIN);
    expect(install).toHaveBeenCalledTimes(1);
    await d.updateWhenIdle(64 * MIN);
    expect(install).toHaveBeenCalledTimes(2);
  });

  it('never while it is in front, during a call, or with something half-written', async () => {
    const d = await import('../lib/desktop');
    await d.checkForUpdate();
    const tryFor = async (from: number) => { for (let m = from; m < from + 5; m++) await d.updateWhenIdle(m * MIN); };
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
    await tryFor(1);
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    d.setInCall(true);
    await tryFor(10);
    d.setInCall(false);
    document.body.innerHTML = '<textarea>Dear all</textarea>';
    await tryFor(20);
    expect(install).not.toHaveBeenCalled();
    document.body.innerHTML = '';
    await tryFor(30);
    expect(install).toHaveBeenCalledTimes(1);
  });
});
