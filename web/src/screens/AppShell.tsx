import { useDraftChats } from '../lib/drafts';
import { Loading } from '../ui/Loading';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { backend } from '../lib/backend';
import { useAuth } from '../lib/auth';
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
import { CallEndedNotes, CallOnTop, CallSounds, CallStage, CallsPage, IncomingCall, LiveBar, MobileCall, MobileCalls, MobileReturnBar, StartCallModal } from './calls/Calls';
import { Avatar } from '../ui/Avatar';
import { Icon } from '../ui/Icon';
import type { IconName } from '../ui/iconPaths';
import { ProfilePanel } from './ProfilePanel';
import { GetAppCard } from './GetApp';
import { WhatsNew } from './WhatsNew';
import { BadCall, ReportProblem } from './ReportProblem';
import { ManualPage } from './Manual';
import { RecordingSaves } from './calls/RecordingSaves';
import { reportProblem, useBadCall } from '../lib/problems';
import { PlanNotice } from './Company';
import { SavedRow } from './chat/Later';
import { HomePage, NotificationsPopover } from './Home';
import { MeetingsPage, MobileMeetings, ScheduleModal } from './Meetings';
import { SettingsPage, type SettingsSection } from './Settings';
import { WorkspaceButton } from './Workspaces';
import { isPhoneLayout } from '../lib/phoneLayout';
import { useMeetings } from '../lib/meetings';
import { GuestRequests } from './calls/Guests';
import { AlertsWatcher, useNotificationFeed } from '../lib/notify';
import { setUnreadBadge } from '../lib/desktop';
import { usePhoneAlerts } from '../lib/phoneAlerts';

type Tab = 'home' | 'chat' | 'calls' | 'files' | 'meet' | 'settings' | 'me' | 'help';


/** Signed-in app: the design's desktop layout (rail + brown sidebar + main), and its mobile layout under 760px. */
export function AppShell() {
  const { me, people, presence, myStatus, workspace } = useAuth();
  const chat = useChat();
  const [tab, setTab] = useState<Tab>('chat');
  const [profileId, setProfileId] = useState<string | null>(null);
  const [detailsOpen, setDetailsOpen] = useState(() => window.innerWidth >= 1280);
  const [searchOpen, setSearchOpen] = useState(false);
  const [modal, setModal] = useState<'group' | 'browse' | 'call' | 'schedule' | null>(null);
  const [bellOpen, setBellOpen] = useState(false);
  const [mobileSettings, setMobileSettings] = useState(false);
  /** Which Settings section to open (bumped to reopen it). */
  const [settingsAt, setSettingsAt] = useState<{ section: SettingsSection; n: number }>({ section: 'profile', n: 0 });
  const meetings = useMeetings();
  const calls = useCalls();
  const [callPanel, setCallPanel] = useState<'chat' | 'notes' | null>(null);
  const [mobileNewGroup, setMobileNewGroup] = useState(false);
  const badCall = useBadCall();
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
  // Like the pen next to a chat in Teams: something typed there is waiting to be sent (lib/drafts.ts).
  const drafts = useDraftChats(meId);
  const draftMark = (id: string) => (drafts.has(id) && !(chat.activeId === id && tab === 'chat') ? <span className="ch-draft" title="Draft: you started a message here"><Icon name="edit" size={13} /><span className="sr-only">, draft</span></span> : null);

  // Open a channel by default on desktop once chat has loaded.
  useEffect(() => {
    if (chat.ready && !chat.activeId && !isPhoneLayout()) {
      const first = channels.find((c) => unread(c) > 0) ?? channels.find((c) => c.name === 'general') ?? channels[0];
      if (first) chat.open(first.id);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chat.ready]);

  // Phone alerts: a tapped one opens its chat.
  usePhoneAlerts({
    ready: chat.ready,
    has: (id) => chat.conversations.some((c) => c.id === id),
    open: (id) => {
      setTab('chat');
      setProfileId(null);
      chat.open(id);
    },
  });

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

  // Unread count in the browser tab's title; in the desktop app, on the tray icon and taskbar button.
  useEffect(() => {
    document.title = totalUnread ? `(${totalUnread}) EA Meet` : 'EA Meet';
    setUnreadBadge(totalUnread);
  }, [totalUnread]);

  if (!me) return <Loading>Loading your workspace…</Loading>;

  const openConversation = (id: string) => {
    setTab('chat');
    setProfileId(null);
    chat.open(id);
  };
  const openAt = (id: string, messageId?: string) => {
    setTab('chat');
    setProfileId(null);
    chat.open(id, messageId ?? null);
  };
  /** Profile's Call button: finds or makes the DM, then calls. */
  const callPerson = async (uid: string) => {
    try {
      const c = dmWith(uid) ?? (await backend.chat(meId, workspace?.id ?? '').openDm(uid));
      await calls.start(c.id);
    } catch {
      /* calls shows its own error */
    }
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
  if (profile) right = <ProfilePanel key={profile.id} person={profile} onClose={() => setProfileId(null)} onMessage={profile.id === meId ? undefined : () => openPerson(profile.id)} onCall={profile.id === meId ? undefined : () => void callPerson(profile.id)} />;
  else if (active && chat.threadId) right = <ThreadPanel c={active} />;
  else if (active && detailsOpen && tab === 'chat') {
    const partner = dmPartner(active, meId);
    const p = partner ? people.find((x) => x.id === partner) : null;
    right = p ? <ProfilePanel key={p.id} person={p} onClose={() => setDetailsOpen(false)} onMessage={() => openPerson(p.id)} onCall={() => void callPerson(p.id)} /> : <DetailsPanel c={active} onClose={() => setDetailsOpen(false)} />;
  }

  return (
    <>
      {calls.incoming ? <IncomingCall call={calls.incoming} onOpenConversation={openConversation} /> : null}
      <CallSounds />
      {calls.recordings.length ? <RecordingSaves /> : calls.current || calls.incoming ? null : badCall ? <BadCall /> : <WhatsNew />}
      <ReportProblem send={(r) => backend.reportProblem(r, workspace?.id)} />
      <GuestRequests />
      <CallOnTop onOpen={() => { setProfileId(null); setTab('calls'); }} />
      <CallEndedNotes onSeeCalls={() => setTab('calls')} />
      {calls.error ? (
        <div className="toast" role="alert">
          {calls.error}
          <button type="button" className="icon-btn" onClick={calls.clearError} aria-label="Dismiss"><Icon name="x" size={16} /></button>
        </div>
      ) : null}
      <AlertsWatcher onOpenConversation={openAt} />
      {modal === 'call' ? <StartCallModal onClose={() => setModal(null)} /> : null}
      {modal === 'schedule' ? <ScheduleModal meeting={null} onClose={() => setModal(null)} /> : null}
      {meetings.error && modal !== 'schedule' ? (
        <div className="toast" role="alert">
          {meetings.error}
          <button type="button" className="icon-btn" onClick={meetings.clearError} aria-label="Dismiss"><Icon name="x" size={16} /></button>
        </div>
      ) : null}
      {chat.error ? (
        <div className="toast" role="alert">
          {chat.error}
          <button type="button" className="icon-btn" onClick={chat.clearError} aria-label="Dismiss"><Icon name="x" size={16} /></button>
        </div>
      ) : null}
      {searchOpen ? <SearchOverlay onClose={() => setSearchOpen(false)} /> : null}
      {modal === 'group' ? <CreateGroupModal onClose={() => setModal(null)} /> : null}
      {modal === 'browse' ? <BrowseModal onClose={() => setModal(null)} onNewGroup={() => { if (isPhoneLayout()) { setModal(null); setMobileNewGroup(true); } else setModal('group'); }} /> : null}

      {/* ---------- Desktop ---------- */}
      <div className="d-app desk-only">
        <Rail tab={tab} setTab={(t) => { setProfileId(null); setTab(t); }} unread={totalUnread} bellOpen={bellOpen} setBellOpen={setBellOpen}
          onWorkspaceSettings={() => { setProfileId(null); setSettingsAt((s) => ({ section: 'workspace', n: s.n + 1 })); setTab('settings'); }} />
        {bellOpen ? <NotificationsPopover onClose={() => setBellOpen(false)} onOpenConversation={openAt} onTab={(t) => setTab(t)} /> : null}
        <aside className="side" aria-label="Workspace navigation">
          <div className="side-h">
            <div>
              <b>{workspace?.name}</b>
              <small>{workspace?.myRole === 'admin' ? 'Admin' : 'Workspace'} · {plural(people.length, 'member')}</small>
            </div>
          </div>
          <button type="button" className="search" onClick={() => setSearchOpen(true)}>
            <Icon name="search" size={16} />Search everything<kbd>Ctrl K</kbd>
          </button>
          <div className="quick">
            <button type="button" onClick={() => setModal('group')}><Icon name="plus" />New group</button>
            <button type="button" onClick={() => setModal('call')}><Icon name="phone" />Start call</button>
          </div>
          <SavedRow onOpenMessage={openAt} />
          <LiveBar onOpen={() => { setProfileId(null); setTab('calls'); }} />
          <div className="scroll">
            <nav className="sec" aria-label="Channels">
              <h6>Channels<button type="button" className="h6-add" onClick={() => setModal('browse')} aria-label="Browse or create channels"><Icon name="plus" /></button></h6>
              {channels.length ? channels.map((c) => {
                const n = unread(c);
                return (
                  <button key={c.id} type="button" className={`ch ${chat.activeId === c.id && tab === 'chat' ? 'on' : ''} ${n ? 'unread' : ''}`} onClick={() => openConversation(c.id)} aria-label={`${c.name}${c.isPrivate ? ', private' : ''}${n ? `, ${n} unread` : ''}`}>
                    <Icon name={c.isPrivate ? 'lock' : 'hash'} />{c.name}{draftMark(c.id)}{n ? <span className="badge">{n}</span> : null}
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
                    <Icon name="users" />{c.name}{draftMark(c.id)}{n ? <span className="badge">{n}</span> : null}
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
                    {c ? draftMark(c.id) : null}
                    {n ? <span className="badge">{n}</span> : null}
                  </button>
                );
              })}
            </nav>
          </div>
          {calls.current ? null : <><PlanNotice /><GetAppCard /></>}
          <MeCard me={me} status={myStatus} onProfile={() => setProfileId(me.id)} onSettings={() => { setProfileId(null); setTab('settings'); }} />
        </aside>
        {tab === 'calls' && calls.current ? (
          <CallStage panel={callPanel} setPanel={setCallPanel} onMinimise={() => { setTab('chat'); chat.open(calls.current!.conversationId); }} />
        ) : tab === 'calls' ? (
          <CallsPage onStart={() => setModal('call')} />
        ) : tab === 'files' ? (
          <FilesPage onOpenConversation={openConversation} />
        ) : tab === 'meet' ? (
          <MeetingsPage onStartInstant={() => setModal('call')} onOpenConversation={openConversation} />
        ) : tab === 'settings' ? (
          <SettingsPage key={settingsAt.n} initial={settingsAt.section} onManual={() => setTab('help')} />
        ) : tab === 'help' ? (
          <ManualPage />
        ) : tab === 'home' ? (
          <HomePage onOpenConversation={openConversation} onTab={setTab} onNewGroup={() => setModal('group')} onStartCall={() => setModal('call')} onSchedule={() => setModal('schedule')} />
        ) : tab === 'chat' && active ? (
          <ChatView c={active} detailsOpen={detailsOpen && !chat.threadId} onToggleDetails={() => { chat.openThread(null); setProfileId(null); setDetailsOpen((o) => !o); }} />
        ) : (
          <main className="main">
            <div className="top">
              <div>
                <h2><Icon name="msg" size={20} />Chat</h2>
                <div className="sub">{people.filter((p) => statusOf(p) === 'online').length} online · {plural(people.length, 'member')}</div>
              </div>
            </div>
            <Empty name={me.fullName} />
          </main>
        )}
        {tab === 'chat' || tab === 'home' || tab === 'me' ? right : null}
      </div>

      {/* ---------- Mobile (design's m-home / m-chat) ---------- */}
      <div className="m mob-only">
        {tab === 'calls' && calls.current && !profile ? (
          <MobileCall onMinimise={() => { setTab('chat'); chat.open(calls.current!.conversationId); }} />
        ) : tab === 'help' && !profile ? (
          <ManualPage mobile onBack={() => setTab('me')} />
        ) : mobileNewGroup ? (
          <MobileNewGroup onCancel={() => setMobileNewGroup(false)} />
        ) : tab === 'me' && mobileSettings && !profile ? (
          <SettingsPage key={settingsAt.n} mobile initial={settingsAt.n ? settingsAt.section : undefined} onBack={() => setMobileSettings(false)} onManual={() => setTab('help')} />
        ) : profile || tab === 'me' ? (
          <div className="mob-profile">
            <ProfilePanel key={(profile ?? me).id} person={profile ?? me} onClose={() => { setProfileId(null); if (tab === 'me') setTab('chat'); }}
              onMessage={profile && profile.id !== meId ? () => openPerson(profile.id) : undefined}
              onCall={profile && profile.id !== meId ? () => void callPerson(profile.id) : undefined} />
            {!profile ? <MobileStatus status={myStatus} onSettings={() => setMobileSettings(true)} onManual={() => setTab('help')} /> : null}
          </div>
        ) : tab === 'chat' && active ? (
          <MobileChat key={active.id} c={active} onBack={() => chat.open(null)} onProfile={(uid) => setProfileId(uid)} />
        ) : tab === 'files' ? (
          <MobileFiles />
        ) : tab === 'calls' ? (
          <MobileCalls onStart={() => setModal('call')} />
        ) : tab === 'meet' ? (
          <MobileMeetings onStartInstant={() => setModal('call')} onOpenConversation={openConversation} />
        ) : tab === 'chat' ? (
          <MobileHome onOpenMessage={openAt} onNewGroup={() => setMobileNewGroup(true)} onBrowse={() => setModal('browse')} onOpen={openConversation} onPerson={openPerson} onProfile={() => setTab('me')} onSearch={() => setSearchOpen(true)} onSettings={() => { setSettingsAt((x) => ({ section: 'workspace', n: x.n + 1 })); setMobileSettings(true); setTab('me'); }} unread={unread} />
        ) : (
          <Empty name={me.fullName} />
        )}
        {calls.current && tab !== 'calls' ? <MobileReturnBar onOpen={() => { setProfileId(null); setTab('calls'); }} /> : null}
        {!(tab === 'chat' && active && !profile) && !mobileNewGroup && !(tab === 'calls' && calls.current) ? (
          <nav className="tabbar" aria-label="Sections">
            {([['msg', 'Chats', 'chat'], ['phone', 'Calls', 'calls'], ['folder', 'Files', 'files'], ['cal', 'Meetings', 'meet'], ['user', 'Profile', 'me']] as const).map(([i, l, k]) => (
              <button key={k} type="button" className={tab === k ? 'on' : ''} onClick={() => { setProfileId(null); setMobileSettings(false); setTab(k); }} aria-current={tab === k ? 'page' : undefined}>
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

function Rail({ tab, setTab, unread, bellOpen, setBellOpen, onWorkspaceSettings }: { tab: Tab; setTab(t: Tab): void; unread: number; bellOpen: boolean; setBellOpen(o: boolean): void; onWorkspaceSettings(): void }) {
  const feed = useNotificationFeed();
  const items: [IconName, string, Tab][] = [['home', 'Home', 'home'], ['msg', 'Chat', 'chat'], ['phone', 'Calls', 'calls'], ['folder', 'Files', 'files'], ['cal', 'Meetings', 'meet']];
  return (
    <nav className="rail" aria-label="Main">
      <WorkspaceButton onSettings={onWorkspaceSettings} />
      {items.map(([i, l, k]) => (
        <button key={k} type="button" className={tab === k ? 'on' : ''} onClick={() => setTab(k)} aria-current={tab === k ? 'page' : undefined}>
          <Icon name={i} />{l}
          {k === 'chat' && unread ? <span className="badge">{unread}</span> : null}
        </button>
      ))}
      <div className="sp" />
      <button type="button" className={`bell-btn ${bellOpen ? 'on' : ''}`} onClick={() => setBellOpen(!bellOpen)} aria-expanded={bellOpen} aria-label={`Notifications${feed.unseen ? `, ${feed.unseen} new` : ''}`}>
        <Icon name="bell" />{feed.unseen ? <span className="badge">{feed.unseen}</span> : null}
      </button>
      <button type="button" className={tab === 'help' ? 'on' : ''} onClick={() => setTab('help')} aria-current={tab === 'help' ? 'page' : undefined} aria-label="User manual and help" title="User manual and help">
        <Icon name="help" />
      </button>
      <button type="button" className={tab === 'settings' ? 'on' : ''} onClick={() => setTab('settings')} aria-current={tab === 'settings' ? 'page' : undefined} aria-label="Settings" title="Settings">
        <Icon name="settings" />
      </button>
    </nav>
  );
}

/** Your card at the bottom of the sidebar, with the status menu. */
function MeCard({ me, status, onProfile, onSettings }: { me: Profile; status: PresenceStatus; onProfile(): void; onSettings(): void }) {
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
          <button role="menuitem" onClick={pick(onSettings)}><Icon name="settings" size={16} />Settings</button>
          <button role="menuitem" onClick={pick(() => void backend.signOut())}><Icon name="left" size={16} />Sign out</button>
        </div>
      ) : null}
    </div>
  );
}

function MobileStatus({ status, onSettings, onManual }: { status: PresenceStatus; onSettings(): void; onManual(): void }) {
  const { statusChoice, setStatusChoice } = useAuth();
  return (
    <div className="rsec mob-status">
      <h5>Status · {statusLabel(status)}</h5>
      <div className="seg">
        <button type="button" className={statusChoice === 'auto' ? 'on' : ''} onClick={() => setStatusChoice('auto')}><i className="mdot online" />Active</button>
        <button type="button" className={statusChoice === 'away' ? 'on' : ''} onClick={() => setStatusChoice('away')}><i className="mdot away" />Away</button>
      </div>
      <button type="button" className="btn btn-ghost btn-block" style={{ marginTop: 12 }} onClick={onSettings}><Icon name="settings" size={16} />Settings</button>
      <button type="button" className="btn btn-ghost btn-block" style={{ marginTop: 8 }} onClick={onManual}><Icon name="help" size={16} />User manual</button>
      <button type="button" className="btn btn-ghost btn-block" style={{ marginTop: 8 }} onClick={() => reportProblem()}><Icon name="alert" size={16} />Report a problem</button>
      <button type="button" className="btn btn-ghost btn-block" style={{ marginTop: 8 }} onClick={() => void backend.signOut()}>Sign out</button>
    </div>
  );
}

/** NEW: shown in Chat before a conversation is picked. */
function Empty({ name }: { name: string }) {
  return (
    <section className="empty" aria-live="polite">
      <span className="empty-ic"><Icon name="msg" size={30} /></span>
      <h3>Hi {name.split(' ')[0]} 👋</h3>
      <p>Pick a channel or a person on the left to start chatting.</p>
    </section>
  );
}
