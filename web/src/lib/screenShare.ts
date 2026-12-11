/** Helpers for screen sharing (module 6), shared by the demo and LiveKit. */

/** Browsers don't say which window was picked, only what kind of thing it is. */
export function surfaceTitle(track: MediaStreamTrack | undefined): string {
  const surface = (track?.getSettings?.() as { displaySurface?: string } | undefined)?.displaySurface;
  return surface === 'monitor' ? 'Entire screen' : surface === 'window' ? 'A window' : surface === 'browser' ? 'A browser tab' : '';
}

/** True when the person closed the browser's "choose what to share" window. That's not an error. */
export function shareCancelled(e: unknown): boolean {
  const name = (e as { name?: string } | null)?.name;
  return name === 'NotAllowedError' || name === 'AbortError';
}

/** Phones and tablets can watch a shared screen but can't share their own from the browser. */
export function canShareScreen(): boolean {
  return typeof navigator !== 'undefined' && !!navigator.mediaDevices && 'getDisplayMedia' in navigator.mediaDevices;
}
