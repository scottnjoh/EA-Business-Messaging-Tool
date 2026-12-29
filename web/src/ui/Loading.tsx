import { useEffect, useState, type ReactNode } from 'react';
import { runningAsApp } from '../lib/install';
import { inDesktopApp } from '../lib/desktop';

/**
 * EA Meet's logo, moving: the E (the three bars lying) swings left, then right, then stands up
 * as the M. It is the M of the logo turned a quarter, so plain turning is all it takes
 * (styles: app.css, ".logo-load"). People who asked their device for less motion see the M still.
 */
export function MovingLogo({ once = false }: { once?: boolean }) {
  return (
    <svg className={`logo-load${once ? ' once' : ''}`} viewBox="-6.5 -7.5 47 47" aria-hidden="true" focusable="false">
      <g><rect width="7" height="32" rx="1" /><rect x="13.5" width="7" height="21" rx="1" /><rect x="27" width="7" height="32" rx="1" /></g>
    </svg>
  );
}

/** A whole screen that waits: the moving logo, with what is loading under it. */
export function Loading({ children = 'Loading…' }: { children?: ReactNode }) {
  return <div className="boot" role="status"><MovingLogo /><span>{children}</span></div>;
}

const SHOWN = 'eameet.opened';
const LASTS = 1900; // one play of the animation, then it fades

/**
 * Opening EA Meet from a phone's home screen: the logo plays once over the app while the app
 * loads underneath. Once per opening, never in a browser tab or in the Windows app.
 */
export function Opening() {
  const [on, setOn] = useState(() => {
    try {
      return runningAsApp() && !inDesktopApp() && !sessionStorage.getItem(SHOWN) && !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    } catch {
      return false;
    }
  });
  useEffect(() => {
    if (!on) return;
    try { sessionStorage.setItem(SHOWN, '1'); } catch { /* private mode: it just plays again */ }
    const t = window.setTimeout(() => setOn(false), LASTS);
    return () => window.clearTimeout(t);
  }, [on]);
  return on ? <div className="opening" aria-hidden="true"><MovingLogo once /></div> : null;
}
