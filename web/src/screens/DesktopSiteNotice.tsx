import { useState } from 'react';

/**
 * Phones whose browser has "Desktop site" on ignore the page's phone settings and draw
 * the computer layout, squeezed and cut off. The app can't switch that off itself, so
 * it says where the setting is.
 */
export function isPhoneInDesktopMode(): boolean {
  if (typeof window === 'undefined') return false;
  const touch = window.matchMedia?.('(pointer: coarse)').matches === true;
  const small = Math.min(window.screen.width, window.screen.height) <= 600;
  return touch && small && window.innerWidth > 760 && window.innerHeight > 500;
}

export function DesktopSiteNotice() {
  const [hidden, setHidden] = useState(() => !isPhoneInDesktopMode());
  if (hidden) return null;
  return (
    <div className="desk-site-note" role="alert">
      <b>Your browser is showing the computer version.</b>
      <span>Tap the browser's ⋮ menu and untick <b>Desktop site</b> to get the phone layout.</span>
      <button type="button" onClick={() => setHidden(true)} aria-label="Dismiss">✕</button>
    </div>
  );
}
