import { useEffect, useMemo, useRef, useState } from 'react';
import { backend } from '../lib/backend';
import { useAuth } from '../lib/auth';
import { WORKSPACE } from '../lib/config';
import { presenceRank, statusLabel } from '../lib/presence';
import type { PresenceStatus, Profile } from '../lib/types';
import { Avatar } from '../ui/Avatar';
import { Icon } from '../ui/Icon';
import type { IconName } from '../ui/iconPaths';
import { ProfilePanel } from './ProfilePanel';

type Tab = 'chat' | 'calls' | 'files' | 'meet' | 'me';

/** Which module will fill each area that is still empty. */
const COMING: Record<Exclude<Tab, 'me'>, { icon: IconName; title: string; body: string }> = {
  chat: { icon: 'msg', title: 'Chat arrives next', body: 'Direct messages and channels come in module 2. For now you can see who’s online and edit your profile.' },
  calls: { icon: 'phone', title: 'Audio calls', body: 'One-to-one and group audio calls come in module 5.' },
  files: { icon: 'folder', title: 'Files', body: 'Upload, preview and share files comes in module 4.' },
  meet: { icon: 'cal', title: 'Meetings', body: 'Scheduled meetings build on calls (modules 5 and 6).' },
};

/** Signed-in app: the design's desktop layout (rail + brown sidebar + main), and its mobile layout under 760px. */
export function AppShell() {
  const { me, people, presence, myStatus } = useAuth();
  const [tab, setTab] = useState<Tab>('chat');
  const [openId, setOpenId] = useState<string | null>(null);

  const statusOf = (p: Profile): PresenceStatus => (p.id === me?.id ? myStatus : (presence[p.id] ?? 'offline'));
  const others = useMemo(
    () =>
      people
        .filter((p) => p.id !== me?.id)
        .sort((a, b) => presenceRank(presence[a.id] ?? 'offline') - presenceRank(presence[b.id] ?? 'offline') || a.fullName.localeCompare(b.fullName)),
    [people, me, presence],
  );
  const onlineCount = people.filter((p) => statusOf(p) === 'online').length;
  const awayCount = people.filter((p) => statusOf(p) === 'away').length;
  const open = people.find((p) => p.id === openId) ?? null;

  if (!me) return <div className="boot" role="status">Loading your workspace…</div>;

  return (
    <>
      {/* ---------- Desktop ---------- */}
      <div className="d-app desk-only">
        <Rail tab={tab} setTab={setTab} />
        <aside className="side" aria-label="Workspace navigation">
          <div className="side-h">
            <div>
              <b>{WORKSPACE}</b>
              <small>Parley workspace · {people.length} members</small>
            </div>
          </div>
          <div className="search" aria-disabled="true" title="Search arrives with chat (module 2)">
            <Icon name="search" size={16} />Search everything<kbd>⌘K</kbd>
          </div>
          <div className="quick">
            <button type="button" disabled title="Groups arrive in module 3"><Icon name="plus" />New group</button>
            <button type="button" disabled title="Calls arrive in module 5"><Icon name="phone" />Start call</button>
          </div>
          <div className="scroll">
            <nav className="sec" aria-label="Channels">
              <h6>Channels</h6>
              <p className="side-empty">No channels yet. They arrive with chat.</p>
            </nav>
            <nav className="sec" aria-label="Groups">
              <h6>Groups</h6>
              <p className="side-empty">No groups yet.</p>
            </nav>
            <nav className="sec" aria-label="Direct messages">
              <h6>Direct messages</h6>
              {others.map((p) => (
                <button key={p.id} type="button" className={`ch ${openId === p.id ? 'on' : ''}`} onClick={() => setOpenId(p.id)} aria-label={`${p.fullName}, ${statusLabel(statusOf(p))}`}>
                  <Avatar person={p} size={22} status={statusOf(p)} />
                  {p.fullName}
                </button>
              ))}
            </nav>
          </div>
          <MeCard me={me} status={myStatus} onProfile={() => setOpenId(me.id)} />
        </aside>
        <main className="main">
          <div className="top">
            <div>
              <h2><Icon name={tab === 'chat' ? 'home' : COMING[tab as Exclude<Tab, 'me'>]?.icon ?? 'home'} size={20} />{tab === 'chat' ? 'Home' : COMING[tab as Exclude<Tab, 'me'>].title}</h2>
              <div className="sub">{onlineCount} online · {awayCount} away · {people.length} members</div>
            </div>
            <div className="sp" />
            <div className="stack" aria-hidden="true">
              {people.filter((p) => statusOf(p) === 'online').slice(0, 5).map((p) => <Avatar key={p.id} person={p} size={28} />)}
            </div>
          </div>
          <Empty tab={tab === 'me' ? 'chat' : tab} name={me.fullName} />
        </main>
        {open ? <ProfilePanel key={open.id} person={open} onClose={() => setOpenId(null)} /> : null}
      </div>

      {/* ---------- Mobile (design's m-home pattern) ---------- */}
      <div className="m mob-only">
        {tab === 'me' || open ? (
          <div className="mob-profile">
            <ProfilePanel key={(open ?? me).id} person={open ?? me} onClose={() => { setOpenId(null); if (tab === 'me') setTab('chat'); }} />
            {!open ? <MobileStatus status={myStatus} /> : null}
          </div>
        ) : tab === 'chat' ? (
          <>
            <div className="mh2"><h1>Chats</h1><button type="button" className="round" onClick={() => setTab('me')} aria-label="Your profile"><Avatar person={me} size={38} status={myStatus} /></button></div>
            <div className="msearch" aria-disabled="true"><Icon name="search" size={17} /> Search</div>
            <div className="fchips"><span className="on">People · {others.length}</span><span>Online · {onlineCount}</span></div>
            <div className="clist mob-list">
              {others.map((p) => (
                <button key={p.id} type="button" className="crow" onClick={() => setOpenId(p.id)}>
                  <Avatar person={p} size={52} status={statusOf(p)} />
                  <div className="tx"><b>{p.fullName}</b><p>{p.statusText || [p.title, p.department].filter(Boolean).join(' · ')}</p></div>
                  <div className="meta"><span>{statusLabel(statusOf(p))}</span></div>
                </button>
              ))}
            </div>
          </>
        ) : (
          <Empty tab={tab} name={me.fullName} />
        )}
        <nav className="tabbar" aria-label="Sections">
          {([['msg', 'Chats', 'chat'], ['phone', 'Calls', 'calls'], ['folder', 'Files', 'files'], ['cal', 'Meetings', 'meet'], ['user', 'Profile', 'me']] as const).map(([i, l, k]) => (
            <button key={k} type="button" className={tab === k ? 'on' : ''} onClick={() => { setOpenId(null); setTab(k); }} aria-current={tab === k ? 'page' : undefined}>
              <Icon name={i} />{l}
            </button>
          ))}
        </nav>
      </div>
    </>
  );
}

function Rail({ tab, setTab }: { tab: Tab; setTab(t: Tab): void }) {
  const items: [IconName, string, Tab][] = [['home', 'Home', 'chat'], ['phone', 'Calls', 'calls'], ['folder', 'Files', 'files'], ['cal', 'Meetings', 'meet']];
  return (
    <nav className="rail" aria-label="Main">
      <div className="logo" aria-hidden="true">P</div>
      {items.map(([i, l, k]) => (
        <button key={k} type="button" className={tab === k ? 'on' : ''} onClick={() => setTab(k)} aria-current={tab === k ? 'page' : undefined}>
          <Icon name={i} />{l}
        </button>
      ))}
      <div className="sp" />
      <button type="button" disabled aria-label="Notifications (coming soon)"><Icon name="bell" /></button>
    </nav>
  );
}

/** Your card at the bottom of the sidebar, with the status menu. */
function MeCard({ me, status, onProfile }: { me: Profile; status: PresenceStatus; onProfile(): void }) {
  const { statusChoice, setStatusChoice } = useAuth();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', onDoc);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onDoc); document.removeEventListener('keydown', onKey); };
  }, [open]);

  const pick = (fn: () => void) => () => { fn(); setOpen(false); };

  return (
    <div className="me" ref={ref}>
      <Avatar person={me} size={34} status={status} />
      <div>
        <b>{me.fullName}</b>
        <small>{status === 'online' ? '🟢' : '🟠'} {statusLabel(status)}{me.statusText ? ` · ${me.statusText}` : ''}</small>
      </div>
      <button type="button" className="me-more" aria-haspopup="menu" aria-expanded={open} aria-label="Status and account menu" onClick={() => setOpen((o) => !o)}>
        <Icon name="more" />
      </button>
      {open ? (
        <div className="menu" role="menu">
          <button role="menuitemradio" aria-checked={statusChoice === 'auto'} onClick={pick(() => setStatusChoice('auto'))}>
            <i className="mdot online" />Active<small>Goes away after 5 min idle</small>{statusChoice === 'auto' ? <Icon name="check" size={15} /> : null}
          </button>
          <button role="menuitemradio" aria-checked={statusChoice === 'away'} onClick={pick(() => setStatusChoice('away'))}>
            <i className="mdot away" />Away{statusChoice === 'away' ? <Icon name="check" size={15} /> : null}
          </button>
          <hr />
          <button role="menuitem" onClick={pick(onProfile)}><Icon name="user" size={16} />Profile</button>
          <button role="menuitem" onClick={pick(() => void backend.signOut())}><Icon name="left" size={16} />Sign out</button>
        </div>
      ) : null}
    </div>
  );
}

function MobileStatus({ status }: { status: PresenceStatus }) {
  const { statusChoice, setStatusChoice } = useAuth();
  return (
    <div className="rsec mob-status">
      <h5>Status · {statusLabel(status)}</h5>
      <div className="seg">
        <button type="button" className={statusChoice === 'auto' ? 'on' : ''} onClick={() => setStatusChoice('auto')}><i className="mdot online" />Active</button>
        <button type="button" className={statusChoice === 'away' ? 'on' : ''} onClick={() => setStatusChoice('away')}><i className="mdot away" />Away</button>
      </div>
      <button type="button" className="btn btn-ghost btn-block" style={{ marginTop: 12 }} onClick={() => void backend.signOut()}>Sign out</button>
    </div>
  );
}

/** NEW: empty state in the design's style, for areas later modules fill. */
function Empty({ tab, name }: { tab: Exclude<Tab, 'me'>; name: string }) {
  const c = COMING[tab];
  return (
    <section className="empty" aria-live="polite">
      <span className="empty-ic"><Icon name={c.icon} size={30} /></span>
      {tab === 'chat' ? <h3>Welcome, {name.split(' ')[0]} 👋</h3> : <h3>{c.title}</h3>}
      <p>{c.body}</p>
    </section>
  );
}
