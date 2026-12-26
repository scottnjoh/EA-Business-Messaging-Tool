/**
 * A sign-in link from an email comes back as
 *   https://app/#access_token=<one-time pass>&type=magiclink
 * The backend swaps the pass for a sign-in itself (serverBackend.ts). Here we only
 * remember which screen to show, and point the hash router at it.
 * (Invite and password-reset links open their own screen: #/accept-invite?token_hash=...)
 */
export function consumeAuthRedirect(loc: Pick<Location, 'hash'> = window.location): string | null {
  // Older invite links point at "#/accept-invite", so the tokens come after a second "#".
  const h = loc.hash.slice(loc.hash.lastIndexOf('#') + 1);
  if (!h.includes('access_token=') && !h.includes('error=')) return null;
  const params = new URLSearchParams(h);
  const type = params.get('type');
  const route = params.get('error') ? '/login' : type === 'invite' ? '/accept-invite' : type === 'recovery' ? '/reset-password' : '/app';
  sessionStorage.setItem('parley.pendingRoute', route);
  return route;
}

/** Route saved by consumeAuthRedirect, read once. */
export function takePendingRoute(): string | null {
  const r = sessionStorage.getItem('parley.pendingRoute');
  sessionStorage.removeItem('parley.pendingRoute');
  return r;
}
