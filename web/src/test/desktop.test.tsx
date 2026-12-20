import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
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
  it('reads the signed-in link Supabase redirects to', () => {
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

  it('says "coming soon" while there is no public release', async () => {
    await card({ message: 'Not Found' }, 404);
    await waitFor(() => expect(screen.getByText(/desktop app coming soon/i)).toBeTruthy());
    expect(screen.queryByRole('link', { name: /download for windows/i })).toBeNull();
  });
});
