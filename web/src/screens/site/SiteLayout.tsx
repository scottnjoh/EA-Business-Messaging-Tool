import { BrandMark } from '../BrandMark';
import { useEffect, useState, type ReactNode } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useAuth } from '../../lib/auth';
import { backend } from '../../lib/backend';
import { CONTACT_EMAIL } from '../../lib/config';
import { legalVisible } from '../../legal/visible';
import type { SiteInfo } from '../../lib/types';
import { Icon } from '../../ui/Icon';
import { LanguageSwitch } from '../../ui/LanguageButton';

/**
 * NEW (not in the design): the public website around the app. One top bar and one footer,
 * shared by the home page, pricing, registration and the company pages.
 */

let cached: SiteInfo | null = null;
/** Plans, prices and whether companies can register; null while loading, 'error' if unreachable. */
export function useSite(): SiteInfo | null | 'error' {
  const [site, setSite] = useState<SiteInfo | null | 'error'>(cached);
  useEffect(() => {
    let live = true;
    backend.companies.site().then((s) => { cached = s; if (live) setSite(s); }, () => live && setSite((x) => x ?? 'error'));
    return () => { live = false; };
  }, []);
  return site;
}

export function useTitle(title: string) {
  useEffect(() => {
    const before = document.title;
    document.title = title;
    return () => { document.title = before; };
  }, [title]);
}

/** Where clients can write: the address set on the Platform page, else the company's own. */
export function useContact(): string {
  const site = useSite();
  return (site && site !== 'error' && site.contactEmail) || CONTACT_EMAIL;
}

export function SiteLayout({ children }: { children: ReactNode }) {
  const { session } = useAuth();
  const at = useLocation();
  const [menu, setMenu] = useState(false);
  // A new page starts at its top.
  useEffect(() => {
    setMenu(false);
    document.querySelector('.site')?.scrollTo?.(0, 0);
  }, [at]);
  return (
    <div className="site">
      <header className="site-top">
        <div className="site-in">
          <Link to="/home" className="site-brand" aria-label="EA Meet home"><BrandMark />EA Meet <small>by Elite Advisors</small></Link>
          <nav id="site-nav" className={menu ? 'open' : ''} aria-label="Main">
            <Link to="/pricing" aria-current={at.pathname === '/pricing' ? 'page' : undefined}>Prices</Link>
            <Link to="/download" aria-current={at.pathname === '/download' ? 'page' : undefined}>Get the app</Link>
            {session ? <Link to="/app" className="btn btn-primary">Open EA Meet</Link> : (
              <>
                <Link to="/login">Sign in</Link>
                <Link to="/signup" className="btn btn-primary">Register your company</Link>
              </>
            )}
          </nav>
          <Link to="/download" className="site-get">Install</Link>
          <LanguageSwitch />
          <button type="button" className="site-burger" aria-expanded={menu} aria-controls="site-nav" aria-label={menu ? 'Close menu' : 'Open menu'} onClick={() => setMenu(!menu)}><Icon name={menu ? 'x' : 'list'} size={22} /></button>
        </div>
      </header>
      <main>{children}</main>
      <SiteFooter />
    </div>
  );
}

function SiteFooter() {
  const contact = useContact();
  return (
    <footer className="site-foot">
      <div className="site-in">
        <span>© {new Date().getFullYear()} Elite Advisors, Douala</span>
        <Link to="/pricing">Prices</Link>
        <Link to="/download">Get the app</Link>
        <Link to="/signup">Register your company</Link>
        <Link to="/login">Sign in</Link>
        <Link to="/company">Company and billing</Link>
        {legalVisible() ? <><Link to="/terms">Terms</Link><Link to="/privacy">Privacy</Link></> : null}
        <a href={`mailto:${contact}`}>{contact}</a>
      </div>
    </footer>
  );
}
