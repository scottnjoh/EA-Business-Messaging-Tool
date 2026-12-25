import { BrandMark } from '../BrandMark';
import { useEffect, useState, type ReactNode } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../../lib/auth';
import { backend } from '../../lib/backend';
import type { SiteInfo } from '../../lib/types';
import { Icon } from '../../ui/Icon';
import { LanguageButton } from '../../ui/LanguageButton';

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

const SECTIONS = [['features', 'Features'], ['start', 'How it works']] as const;

export function SiteLayout({ children }: { children: ReactNode }) {
  const { session } = useAuth();
  const nav = useNavigate();
  const at = useLocation();
  const [menu, setMenu] = useState(false);
  const go = (id: string) => {
    setMenu(false);
    const el = document.getElementById(id);
    if (el) el.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    else nav('/home', { state: { section: id } });
  };
  // A new page starts at its top.
  useEffect(() => {
    setMenu(false);
    const id = (at.state as { section?: string } | null)?.section;
    const el = id ? document.getElementById(id) : null;
    if (el) el.scrollIntoView();
    else document.querySelector('.site')?.scrollTo?.(0, 0);
  }, [at]);
  return (
    <div className="site">
      <header className="site-top">
        <div className="site-in">
          <Link to="/home" className="site-brand" aria-label="EA Meet home"><BrandMark />EA Meet</Link>
          <Link to="/download" className="btn btn-ghost btn-sm site-get">Get the app</Link>
          <button type="button" className="site-burger" aria-expanded={menu} aria-controls="site-nav" aria-label={menu ? 'Close menu' : 'Open menu'} onClick={() => setMenu(!menu)}><Icon name={menu ? 'x' : 'list'} size={20} /></button>
          <nav id="site-nav" className={menu ? 'open' : ''} aria-label="Main">
            {SECTIONS.map(([id, label]) => <button key={id} type="button" onClick={() => go(id)}>{label}</button>)}
            <Link to="/pricing" aria-current={at.pathname === '/pricing' ? 'page' : undefined}>Pricing</Link>
            <Link to="/download" aria-current={at.pathname === '/download' ? 'page' : undefined}>Get the app</Link>
            <span className="site-gap" />
            <LanguageButton />
            {session ? (
              <Link to="/" className="btn btn-primary btn-sm">Open EA Meet</Link>
            ) : (
              <>
                <Link to="/login">Sign in</Link>
                <Link to="/signup" className="btn btn-primary btn-sm">Register your company</Link>
              </>
            )}
          </nav>
        </div>
      </header>
      <main>{children}</main>
      <SiteFooter onSection={go} />
    </div>
  );
}

function SiteFooter({ onSection }: { onSection(id: string): void }) {
  const site = useSite();
  const contact = site && site !== 'error' ? site.contactEmail : '';
  return (
    <footer className="site-foot">
      <div className="site-in">
        <div className="site-cols">
          <div>
            <h2>Product</h2>
            {SECTIONS.map(([id, label]) => <button key={id} type="button" onClick={() => onSection(id)}>{label}</button>)}
            <Link to="/pricing">Pricing</Link>
            <Link to="/download">Get the app</Link>
          </div>
          <div>
            <h2>Business</h2>
            <Link to="/signup">Register your company</Link>
            <Link to="/company">Company and billing</Link>
          </div>
          <div>
            <h2>Account</h2>
            <Link to="/login">Sign in</Link>
            <Link to="/forgot-password">Forgot password</Link>
          </div>
          {contact ? (
            <div>
              <h2>Contact</h2>
              <a href={`mailto:${contact}`}>{contact}</a>
            </div>
          ) : null}
        </div>
        <p>© {new Date().getFullYear()} EA Meet</p>
      </div>
    </footer>
  );
}
