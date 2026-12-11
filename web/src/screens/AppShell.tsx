import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { backend } from '../lib/backend';
import { useAuth } from '../lib/auth';
import { WORKSPACE } from '../lib/config';
import { presenceRank, statusLabel } from '../lib/presence';
import type { Conversation, PresenceStatus, Profile } from '../lib/types';
import { useChat } from '../lib/chat';
import { dmPartner, plural, unreadCount } from '../lib/chatRules';
import { ChatView } from './chat/ChatView';
import { DetailsPanel, SearchOverlay, ThreadPanel } from './chat/Panels';
import { MobileChat, MobileHome } from './chat/Mobile';
import { BrowseModal, CreateGroupModal, MobileNewGroup } from './chat/Groups';
import { FilesPage, MobileFiles } from './chat/Files';
import { useCalls } from '../lib/calls';
import { CallStage, CallsPage, IncomingCall, LiveBar, MobileCall, MobileCalls, MobileReturnBar, StartCallModal } from './calls/Calls';
import { Avatar } from '../ui/Avatar';
import { Icon } from '../ui/Icon';
import type { IconName } from '../ui/iconPaths';
import { ProfilePanel } from './ProfilePanel';
import { GetAppCard } from './GetApp';

type Tab = 'chat' | 'calls' | 'files' | 'meet' | 'me';

/** Which module will fill each area that is still empty. */
const COMING: Record<Exclude<Tab, 'me'>, { icon: IconName; title: string; body: string }> = {
  chat: { icon: 'msg', title: 'Chat', body: 'Pick a channel or a person on the left to start chatting.' },
  calls: { icon: 'phone', title: 'Audio calls', body: 'Your calls.' },
  files: { icon: 'folder', title: 'Files', body: 'Upload, preview and share files comes in module 4.' },
  meet: { icon: 'cal', title: 'Meetings', body: 'Scheduled meetings build on calls (modules 5 and 6).' },
};

/** Signed-in app: the design's desktop layout (rail + brown sidebar + main), and its mobile layout under 760px. */
export function AppShell() {
  const { me, people, presence, myStatus } = useAuth();
  const chat = useChat();
  const [tab, setTab] = useState<Tab>('chat');
  const [profileId, setProfileId] = useState<string | null>(null);
  const [detailsOpen, setDetailsOpen] = useState(() => window.innerWidth >= 1280);
  const [searchOpen, setSearchOpen] = useState(false);
  const [modal, setModal] = useState<'group' | 'browse' | 'call' | null>(null);
  const calls = useCalls();
  const [callPanel, setCallPanel] = useState<'chat' | 'notes' | null>(null);
  const [mobileNewGroup, setMobileNewGroup] = useState(false);
  const meId = me?.id ?? '';

  const statusOf = (p: Profile): PresenceStatus => (p.id === meId ? myStatus : (presence[p.id] ?? 'offline'));
  const others = useMemo(
    () =>
      people
        .filter((p) => p.id !== meId)
        .sort((a, b) => presenceRank(presence[a.id] ?? 'offline') - presenceRank(presence[b.id] ?? 'offline') || a.fullName.localeCompare(b.fullName)),
    [people, meId, presence],
  );
  const channels = chat.conversations.filter((c) => c.kind === 'channel').sort((a, b) => a.name.localeCompare(b.name));
  const groups = chat.conversations.filter((c) => c.kind === 'group').sort((a, b) => a.name.localeCompare(b.name));
  const dmWith = (uid: string) => chat.conversations.find((c) => c.kind === 'dm' && dmPartner(c, meId) === uid);
  const unread = (c: Conversation) => (c.id === chat.activeId ? 0 : unreadCount(c, chat.messages[c.id], meId));
  const active = chat.conversations.find((c) => c.id === chat.activeId) ?? null;
  const profile = people.find((p) => p.id === profileId) ?? null;
  const totalUnread = chat.conversations.reduce((n, c) => n + unread(c), 0);

  // Open a channel by default on desktop once chat has loaded.
  useEffect(() => {
    if (chat.ready && !chat.activeId && window.innerWidth > 760) {
      const first = channels.find((c) => unread(c) > 0) ?? channels.find((c) => c.name === 'general') ?? channels[0];
      if (first) chat.open(first.id);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chat.ready]);

  // Starting or joining a call shows the call screen.
  useEffect(() => {
    if (calls.showSeq) {
      setProfileId(null);
      setTab('calls');
    }
  }, [calls.showSeq]);

  // Ctrl/Cmd+K opens search.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchOpen(true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  if (!me) return <div className="boot" role="status">Loading your workspace…</div>;

  const openConversation = (id: string) => {
    setTab('chat');
    setProfileId(null);
    chat.open(id);
  };
  const openPerson = (uid: string) => {
    setTab('chat');
    setProfileId(null);
    const c = dmWith(uid);
    if (c) chat.open(c.id);
    else void chat.openDm(uid);
  };

  // Right-hand panel: profile > thread > channel details.
  let right: ReactNode = null;
  if (profile) right = <ProfilePanel key={profile.id} person={profile} onClose={() => setProfileId(null)} onMessage={profile.id === meId ? undefined : () => openPerson(profile.id)} />;
  else if (active && chat.threadId) right = <ThreadPanel c={active} />;
  else if (active && detailsOpen && tab === 'chat') {
    const partner = dmPartner(active, meId);
    const p = partner ? people.find((x) => x.id === partner) : null;
    right = p ? <ProfilePanel key={p.id} person={p} onClose={() => setDetailsOpen(false)} /> : <DetailsPanel c={active} onClose={() => setDetailsOpen(false)} />;
  }

  return (
    <>
      {calls.incoming ? <IncomingCall call={calls.incoming} onOpenConversation={openConversation} /> : null}
      {calls.error ? (
        <div className="toast" role="alert">
          {calls.error}
          <button type="button" className="icon-btn" onClick={calls.clearError} aria-label="Dismiss"><Icon name="x" size={16} /></button>
        </div>
      ) : null}
      {modal === 'call' ? <StartCallModal onClose={() => setModal(null)} /> : null}
      {chat.error ? (
        <div className="toast" role="alert">
          {chat.error}
          <button type="button" className="icon-btn" onClick={chat.clearError} aria-label="Dismiss"><Icon name="x" size={16} /></button>
        </div>
      ) : null}
      {searchOpen ? <SearchOverlay onClose={() => setSearchOpen(false)} /> : null}
      {modal === 'group' ? <CreateGroupModal onClose={() => setModal(null)} /> : null}
      {modal === 'browse' ? <BrowseModal onClose={() => setModal(null)} onNewGroup={() => { if (window.innerWidth <= 760) { setModal(null); setMobileNewGroup(true); } else setModal('group'); }} /> : null}

      {/* ---------- Desktop ---------- */}
      <div className="d-app desk-only">
        <Rail tab={tab} setTab={setTab} unread={totalUnread} />
        <aside className="side" aria-label="Workspace navigation">
          <div className="side-h">
            <div>
              <b>{WORKSPACE}</b>
              <small>Parley workspace · {plural(people.length, 'member')}</small>
            </div>
          </div>
          <button type="button" className="search" onClick={() => setSearchOpen(true)}>
            <Icon name="search" size={16} />Search everything<kbd>Ctrl K</kbd>
          </button>
          <div className="quick">
            <button type="button" onClick={() => setModal('group')}><Icon name="plus" />New group</button>
            <button type="button" onClick={() => setModal('call')}><Icon name="phone" />Start call</button>
          </div>
          <LiveBar onOpen={() => { setProfileId(null); setTab('calls'); }} />
          <div className="scroll">
            <nav className="sec" aria-label="Channels">
              <h6>Channels<button type="button" className="h6-add" onClick={() => setModal('browse')} aria-label="Browse or create channels"><Icon name="plus" /></button></h6>
              {channels.length ? channels.map((c) => {
                const n = unread(c);
                return (
                  <button key={c.id} type="button" className={`ch ${chat.activeId === c.id && tab === 'chat' ? 'on' : ''} ${n ? 'unread' : ''}`} onClick={() => openConversation(c.id)} aria-label={`${c.name}${c.isPrivate ? ', private' : ''}${n ? `, ${n} unread` : ''}`}>
                    <Icon name={c.isPrivate ? 'lock' : 'hash'} />{c.name}{n ? <span className="badge">{n}</span> : null}
                  </button>
                );
              }) : <p className="side-empty">{chat.ready ? 'No channels yet.' : 'Loading…'}</p>}
            </nav>
            <nav className="sec" aria-label="Groups">
              <h6>Groups<button type="button" className="h6-add" onClick={() => setModal('group')} aria-label="New group"><Icon name="plus" /></button></h6>
              {groups.length ? groups.map((c) => {
                const n = unread(c);
                return (
                  <button key={c.id} type="button" className={`ch ${chat.activeId === c.id && tab === 'chat' ? 'on' : ''} ${n ? 'unread' : ''}`} onClick={() => openConversation(c.id)} aria-label={`${c.name}, group${c.isPrivate ? ', private' : ''}${n ? `, ${n} unread` : ''}`}>
                    <Icon name="users" />{c.name}{n ? <span className="badge">{n}</span> : null}
                  </button>
                );
              }) : <p className="side-empty">{chat.ready ? 'No groups yet. Make one with “New group”.' : 'Loading…'}</p>}
            </nav>
            <nav className="sec" aria-label="Direct messages">
              <h6>Direct messages<button type="button" className="h6-add" onClick={() => setSearchOpen(true)} aria-label="Find a person"><Icon name="plus" /></button></h6>
              {others.map((p) => {
                const c = dmWith(p.id);
                const n = c ? unread(c) : 0;
                const on = !!c && chat.activeId === c.id && tab === 'chat';
                return (
                  <button key={p.id} type="button" className={`ch ${on ? 'on' : ''} ${n ? 'unread' : ''}`} onClick={() => openPerson(p.id)} aria-label={`${p.fullName}, ${statusLabel(statusOf(p))}${n ? `, ${n} unread` : ''}`}>
                    <Avatar person={p} size={22} status={statusOf(p)} />
                    {p.fullName}
                    {n ? <span className="badge">{n}</span> : null}
                  </button>
                );
              })}
            </nav>
          </div>
          {calls.current ? null : <GetAppCard />}
          <MeCard me={me} status={myStatus} onProfile={() => setProfileId(me.id)} />
        </aside>
        {tab === 'calls' && calls.current ? (
          <CallStage panel={callPanel} setPanel={setCallPanel} onMinimise={() => { setTab('chat'); chat.open(calls.current!.conversationId); }} />
        ) : tab === 'calls' ? (
          <CallsPage onStart={() => setModal('call')} />
        ) : tab === 'files' ? (
          <FilesPage onOpenConversation={openConversation} />
        ) : tab === 'chat' && active ? (
          <ChatView c={active} detailsOpen={detailsOpen && !chat.threadId} onToggleDetails={() => { chat.openThread(null); setProfileId(null); setDetailsOpen((o) => !o); }} />
        ) : (
          <main className="main">
            <div className="top">
              <div>
                <h2><Icon name={COMING[tab === 'me' ? 'chat' : tab].icon} size={20} />{COMING[tab === 'me' ? 'chat' : tab].title}</h2>
                <div className="sub">{people.filter((p) => statusOf(p) === 'online').length} online · {plural(people.length, 'member')}</div>
              </div>
            </div>
            <Empty tab={tab === 'me' ? 'chat' : tab} name={me.fullName} />
          </main>
        )}
        {tab === 'files' || tab === 'calls' ? null : right}
      </div>

      {/* ---------- Mobile (design's m-home / m-chat) ---------- */}
      <div className="m mob-only">
        {tab === 'calls' && calls.current && !profile ? (
          <MobileCall onMinimise={() => { setTab('chat'); chat.open(calls.current!.conversationId); }} />
        ) : mobileNewGroup ? (
          <MobileNewGroup onCancel={() => setMobileNewGroup(false)} />
        ) : profile || tab === 'me' ? (
          <div className="mob-profile">
            <ProfilePanel key={(profile ?? me).id} person={profile ?? me} onClose={() => { setProfileId(null); if (tab === 'me') setTab('chat'); }} onMessage={profile && profile.id !== meId ? () => openPerson(profile.id) : undefined} />
            {!profile ? <MobileStatus status={myStatus} /> : null}
          </div>
        ) : tab === 'chat' && active ? (
          <MobileChat c={active} onBack={() => chat.open(null)} onProfile={(uid) => setProfileId(uid)} />
        ) : tab === 'files' ? (
          <MobileFiles />
        ) : tab === 'calls' ? (
          <MobileCalls onStart={() => setModal('call')} />
        ) : tab === 'chat' ? (
          <MobileHome onNewGroup={() => setMobileNewGroup(true)} onBrowse={() => setModal('browse')} onOpen={openConversation} onPerson={openPerson} onProfile={() => setTab('me')} onSearch={() => setSearchOpen(true)} unread={unread} />
        ) : (
          <Empty tab={tab} name={me.fullName} />
        )}
        {calls.current && tab !== 'calls' ? <MobileReturnBar onOpen={() => { setProfileId(null); setTab('calls'); }} /> : null}
        {!(tab === 'chat' && active && !profile) && !mobileNewGroup && !(tab === 'calls' && calls.current) ? (
          <nav className="tabbar" aria-label="Sections">
            {([['msg', 'Chats', 'chat'], ['phone', 'Calls', 'calls'], ['folder', 'Files', 'files'], ['cal', 'Meetings', 'meet'], ['user', 'Profile', 'me']] as const).map(([i, l, k]) => (
              <button key={k} type="button" className={tab === k ? 'on' : ''} onClick={() => { setProfileId(null); setTab(k); }} aria-current={tab === k ? 'page' : undefined}>
                <Icon name={i} />{l}
                {k === 'chat' && totalUnread ? <span className="badge">{totalUnread}</span> : null}
              </button>
            ))}
          </nav>
        ) : null}
      </div>
    </>
  );
}

function Rail({ tab, setTab, unread }: { tab: Tab; setTab(t: Tab): void; unread: number }) {
  // Same items as the design's rail. Home and Chat both open chat until a Home dashboard exists.
  const items: [IconName, string, Tab, string][] = [['home', 'Home', 'chat', 'home'], ['msg', 'Chat', 'chat', 'chat'], ['phone', 'Calls', 'calls', 'calls'], ['folder', 'Files', 'files', 'files'], ['cal', 'Meetings', 'meet', 'meet']];
  return (
    <nav className="rail" aria-label="Main">
      <div className="logo" aria-hidden="true">P</div>
      {items.map(([i, l, k, id]) => (
        <button key={id} type="button" className={tab === k && id !== 'home' ? 'on' : ''} onClick={() => setTab(k)} aria-current={tab === k && id !== 'home' ? 'page' : undefined}>
          <Icon name={i} />{l}
          {id === 'chat' && unread ? <span className="badge">{unread}</span> : null}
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
      {tab === 'chat' ? <h3>Hi {name.split(' ')[0]} 👋</h3> : <h3>{c.title}</h3>}
      <p>{c.body}</p>
    </section>
  );
}
