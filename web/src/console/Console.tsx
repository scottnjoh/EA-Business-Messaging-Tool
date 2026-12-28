import { useCallback, useEffect, useRef, useState } from 'react';
import type { ConsoleOverview, Instance } from '../lib/consoleClients';
import { errText } from '../lib/format';
import { BrandMark } from '../screens/BrandMark';
import { clientsApi, type ConsoleUser } from './api';
import { AdministratorsPage } from './Administrators';
import { AgentsPage } from './Agents';
import { ClientPage, ClientsPage } from './Clients';
import { EnvironmentsPage } from './Environments';
import { OnboardPage } from './Onboard';
import { OverviewPage } from './Overview';
import { PlansPage } from './Plans';

/**
 * The platform console (administrators only): its own website, separate from the app. Clients and their
 * payments, how much EA Meet is used, bringing new clients on board, and the three versions
 * (Development, Staging, Production).
 */

type Page = 'overview' | 'agents' | 'clients' | 'client' | 'new' | 'environments' | 'plans' | 'administrators';
export type Go = (page: Page, id?: string) => void;
/** Does something, says what happened and shows the new numbers. True when it worked. */
export type Run = (f: () => Promise<unknown>, done: string) => Promise<boolean>;

const NAV: [Page, string][] = [['overview', 'Overview'], ['clients', 'Clients'], ['agents', 'Agents'], ['environments', 'Environments'], ['plans', 'Plans and payments'], ['administrators', 'Administrators']];
const PAGES: Page[] = ['overview', 'agents', 'clients', 'client', 'new', 'environments', 'plans', 'administrators'];

/** The page is in the address (#/clients), so Back and bookmarks work. */
function usePage(): [Page, string | undefined, Go] {
  const read = () => {
    const [p, id] = window.location.hash.replace(/^#\/?/, '').split('/');
    return { page: PAGES.includes(p as Page) ? (p as Page) : 'overview', id };
  };
  const [at, setAt] = useState<{ page: Page; id?: string }>(read);
  useEffect(() => {
    const on = () => setAt(read());
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  const go = useCallback<Go>((page, id) => {
    window.location.hash = `#/${page}${id ? `/${id}` : ''}`;
    setAt({ page, id });
  }, []);
  return [at.page, at.id, go];
}

export function ConsolePage({ user, onSignOut }: { user: ConsoleUser; onSignOut(): void }) {
  const [page, id, go] = usePage();
  const [o, setO] = useState<ConsoleOverview | null>(null);
  const [instances, setInstances] = useState<Instance[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const box = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    setLoading(true);
    clientsApi.instances().then(setInstances, () => setInstances([]));
    try {
      setO(await clientsApi.overview());
      setError(null);
    } catch (e) {
      setError(errText(e));
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => {
    void load();
    // Fresh numbers every minute, while someone is looking.
    const t = setInterval(() => { if (!document.hidden) void load(); }, 60_000);
    return () => clearInterval(t);
  }, [load]);
  useEffect(() => {
    setNotice(null);
    box.current?.scrollTo?.(0, 0);
  }, [page, id]);

  const run: Run = async (f, done) => {
    setNotice(null);
    try {
      await f();
    } catch (e) {
      setError(errText(e));
      return false;
    }
    await load();
    setNotice(done);
    return true;
  };

  const client = page === 'client' ? o?.clients.find((c) => c.id === id) : undefined;
  return (
    <div className="con" ref={box}>
      <header className="con-bar">
        <div className="con-in">
          <span className="con-brand"><BrandMark /><span>EA Meet Console</span></span>
          <nav aria-label="Console">
            {NAV.map(([p, label]) => <a key={p} href={`#/${p}`} aria-current={page === p || (p === 'clients' && (page === 'client' || page === 'new')) ? 'page' : undefined}>{label}</a>)}
          </nav>
          <div className="con-who">
            <span className="con-muted" title={user.email}>{user.name}</span>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => void load()} disabled={loading}>{loading ? 'Refreshing…' : 'Refresh'}</button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={onSignOut}>Sign out</button>
          </div>
        </div>
      </header>
      <main className="con-in con-main">
        {error ? <div className="con-note bad" role="alert">{error}</div> : null}
        {notice ? <div className="con-note ok" role="status">{notice}</div> : null}
        {page === 'environments' ? <EnvironmentsPage instances={instances} onRefresh={() => void load()} />
          : !o ? (error ? null : <p role="status">Loading…</p>)
            : page === 'overview' ? <OverviewPage o={o} instances={instances} go={go} />
              : page === 'agents' ? <AgentsPage o={o} instances={instances} id={id} go={go} onRefresh={load} />
              : page === 'clients' ? <ClientsPage o={o} run={run} go={go} />
                : page === 'new' ? <OnboardPage o={o} go={go} onDone={load} />
                  : page === 'plans' ? <PlansPage o={o} run={run} />
                  : page === 'administrators' ? <AdministratorsPage run={run} />
                    : client ? <ClientPage key={client.id} c={client} o={o} run={run} go={go} />
                      : <div className="con-note">That client is not here any more. <a href="#/clients">All clients</a></div>}
      </main>
    </div>
  );
}
