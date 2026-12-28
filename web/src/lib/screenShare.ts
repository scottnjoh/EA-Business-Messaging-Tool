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

/** Phone and tablet browsers (Android and iPhone/iPad) can't share their screen, even where they pretend to. */
export function isPhoneBrowser(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent;
  return /Android|iPhone|iPad|iPod|Mobile/i.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
}

/** Phones and tablets can watch a shared screen but can't share their own from the browser. */
export function canShareScreen(): boolean {
  return typeof navigator !== 'undefined' && !!navigator.mediaDevices && 'getDisplayMedia' in navigator.mediaDevices && !isPhoneBrowser();
}

const supports = (name: string) => !!(navigator.mediaDevices?.getSupportedConstraints?.() as Record<string, boolean> | undefined)?.[name];

/** Sharing the computer's sound with the screen: Chrome, Edge and the Windows app can, Firefox and Safari can't. */
export function canShareSound(): boolean {
  return canShareScreen() && supports('suppressLocalAudioPlayback');
}

/**
 * What to ask the browser for. Without sound, nothing the computer plays is shared.
 * The call's own voices are left out of the sound, or everyone would hear themselves; where the
 * browser can't leave them out, it only offers the sound of one browser tab.
 */
export function shareOptions(sound: boolean): DisplayMediaStreamOptions {
  // A bigger picture than this is too heavy for many phones to watch.
  const video = { frameRate: 15, width: { max: 1920 }, height: { max: 1080 } };
  if (!sound) return { video, audio: false };
  const own = supports('restrictOwnAudio');
  // Music and films, not a voice: nothing may be filtered out of it.
  const audio = { echoCancellation: false, noiseSuppression: false, autoGainControl: false, ...(own ? { restrictOwnAudio: true } : {}) };
  return { video, audio, systemAudio: own ? 'include' : 'exclude', selfBrowserSurface: 'exclude' } as DisplayMediaStreamOptions;
}

export const NO_SOUND_MESSAGE = 'Your screen is shared, but without sound. Press “Include sound” again and tick “Also share audio” in the window that opens.';

export const PHONE_SHARE_MESSAGE =
  'Phone browsers can’t share your screen: Android and iPhone only allow it in installed apps. Share from a computer instead. You can still watch when others share.';
