import { useEffect, useRef } from 'react';
import { useAuth } from '../lib/auth';
import { callClock, useCalls, useNow } from '../lib/calls';
import { useChat } from '../lib/chat';
import { conversationTitle, listTime, messagePreview, plural, unreadCount } from '../lib/chatRules';
import { formatBytes } from '../lib/files';
import { durationLabel, meetingEnd, meetingIsOn, useMeetings } from '../lib/meetings';
import { useNotificationFeed, type FeedItem } from '../lib/notify';
import type { Conversation } from '../lib/types';
import { Avatar } from '../ui/Avatar';
import { Icon } from '../ui/Icon';
import { FileIcon } from './chat/Files';
import { locale } from '../lib/i18n';

function greeting(h: number) {
  return h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';
}

/** NEW SCREEN (Home in the design's rail had no screen): today at a glance. */
export function HomePage({ onOpenConversation, onTab, onNewGroup, onStartCall, onSchedule }: {
  onOpenConversation(id: string): void;
  onTab(t: 'calls' | 'files' | 'meet'): void;
  onNewGroup(): void;
  onStartCall(): void;
  onSchedule(): void;
}) {
  const { me, people } = useAuth();
  const chat = useChat();
  const calls = useCalls();
  const { meetings } = useMeetings();
  const now = useNow(30_000);
  const meId = me?.id ?? '';
  const title = (c: Conversation) => (c.kind === 'channel' ? '#' : '') + conversationTitle(c, meId, people);
  const conv = (id: string) => chat.conversations.find((c) => c.id === id);

  const today = new Date(now);
  const endOfDay = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1).getTime();
  const upNext = meetings.filter((m) => !m.cancelledAt && meetingEnd(m) > now && new Date(m.startsAt).getTime() < endOfDay);
  const unread = chat.conversations
    .map((c) => ({ c, n: unreadCount(c, chat.messages[c.id], meId), last: (chat.messages[c.id] ?? []).filter((m) => !m.deletedAt && !m.parentId).at(-1) }))
    .filter((x) => x.n > 0)
    .sort((a, b) => (b.last?.createdAt ?? '').localeCompare(a.last?.createdAt ?? ''));
  const live = calls.calls.filter((c) => !c.endedAt);
  const missed = calls.calls.filter((c) => c.participants.some((p) => p.userId === meId && p.state === 'missed')).slice(0, 4);
  const files = Object.values(chat.messages).flat().filter((m) => !m.deletedAt).flatMap((m) => m.files).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 5);
  const totalUnread = unread.reduce((s, x) => s + x.n, 0);

  const join = (conversationId: string) => {
    const c = calls.liveIn(conversationId);
    void (c ? calls.join(c.id) : calls.start(conversationId));
  };

  return (
    <main className="main home-page">
      <div className="top">
        <div>
          <h2><Icon name="home" size={20} />{greeting(today.getHours())}, {me?.fullName.split(' ')[0]}</h2>
          <div className="sub">
            {today.toLocaleDateString(locale, { weekday: 'long', day: 'numeric', month: 'long' })} · {totalUnread ? `${plural(totalUnread, 'unread message')}` : 'All caught up'} · {upNext.length ? plural(upNext.length, 'meeting') + ' left today' : 'No more meetings today'}
          </div>
        </div>
        <div className="sp" />
        <button type="button" className="btn btn-ghost" onClick={onNewGroup}><Icon name="plus" size={16} />New group</button>
        <button type="button" className="btn btn-ghost" onClick={onSchedule}><Icon name="cal" size={16} />Schedule</button>
        <button type="button" className="btn btn-primary" onClick={onStartCall}><Icon name="phone" size={16} />Start call</button>
      </div>
      <div className="home-grid">
        {live.length ? (
          <section className="hcard hlive" aria-label="Live now">
            <h4>Live now</h4>
            {live.map((c) => {
              const cv = conv(c.conversationId);
              const on = c.participants.filter((p) => p.state === 'joined');
              const inIt = calls.current?.callId === c.id;
              return (
                <div className="hrow" key={c.id}>
                  <span className="hic live"><Icon name="phone" size={16} /></span>
                  <span className="hmain"><b>{cv ? title(cv) : 'Call'}</b><small>{plural(on.length, 'person')} · {callClock(c.startedAt, now)}</small></span>
                  <button type="button" className="btn btn-primary btn-sm" onClick={() => void calls.join(c.id)}>{inIt ? 'Open' : 'Join'}</button>
                </div>
              );
            })}
          </section>
        ) : null}

        <section className="hcard" aria-label="Up next">
          <h4>Up next today<button type="button" className="link-btn" onClick={() => onTab('meet')}>All meetings</button></h4>
          {upNext.length ? upNext.slice(0, 4).map((m) => {
            const on = meetingIsOn(m, now);
            const cv = conv(m.conversationId);
            return (
              <div className={`hrow ${on ? 'on' : ''}`} key={m.id}>
                <span className="htime">{new Date(m.startsAt).toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit' })}</span>
                <span className="hmain"><b>{m.title}</b><small>{durationLabel(m.durationMin)}{cv ? ` · ${title(cv)}` : ''}</small></span>
                {on ? <button type="button" className="btn btn-primary btn-sm" onClick={() => join(m.conversationId)}>Join</button> : null}
              </div>
            );
          }) : <p className="hempty">Nothing else on the calendar today. <button type="button" className="link-btn" onClick={onSchedule}>Schedule a meeting</button></p>}
        </section>

        <section className="hcard" aria-label="Unread">
          <h4>Unread</h4>
          {unread.length ? unread.slice(0, 6).map(({ c, n, last }) => {
            const author = last ? people.find((p) => p.id === last.authorId) : null;
            return (
              <button type="button" className="hrow hbtn" key={c.id} onClick={() => onOpenConversation(c.id)}>
                {c.kind === 'dm' && author ? <Avatar person={author} size={30} /> : <span className="hic"><Icon name={c.kind === 'group' ? 'users' : c.isPrivate ? 'lock' : 'hash'} size={15} /></span>}
                <span className="hmain"><b>{title(c)}</b><small>{last ? `${author && c.kind !== 'dm' ? `${author.fullName.split(' ')[0]}: ` : ''}${messagePreview(last)}` : ''}</small></span>
                <span className="hside">{last ? listTime(last.createdAt) : ''}<span className="badge">{n}</span></span>
              </button>
            );
          }) : <p className="hempty">You’re all caught up. 🎉</p>}
        </section>

        <section className="hcard" aria-label="Missed calls">
          <h4>Missed calls<button type="button" className="link-btn" onClick={() => onTab('calls')}>Call history</button></h4>
          {missed.length ? missed.map((c) => {
            const who = people.find((p) => p.id === c.startedBy);
            const cv = conv(c.conversationId);
            return (
              <div className="hrow" key={c.id}>
                {who ? <Avatar person={who} size={30} /> : null}
                <span className="hmain"><b>{who?.fullName ?? 'Someone'}</b><small>{cv ? title(cv) : ''} · {listTime(c.startedAt)}</small></span>
                {cv?.allowCalls ? <button type="button" className="icon-btn" onClick={() => void calls.start(c.conversationId)} aria-label={`Call back ${who?.fullName ?? ''}`}><Icon name="phone" /></button> : null}
              </div>
            );
          }) : <p className="hempty">No missed calls.</p>}
        </section>

        <section className="hcard" aria-label="Recent files">
          <h4>Recent files<button type="button" className="link-btn" onClick={() => onTab('files')}>All files</button></h4>
          {files.length ? files.map((f) => {
            const cv = conv(f.conversationId);
            return (
              <button type="button" className="hrow hbtn" key={f.id} onClick={() => onOpenConversation(f.conversationId)}>
                <FileIcon f={f} />
                <span className="hmain"><b>{f.name}</b><small>{formatBytes(f.size)}{cv ? ` · ${title(cv)}` : ''}</small></span>
              </button>
            );
          }) : <p className="hempty">No files shared yet.</p>}
        </section>
      </div>
    </main>
  );
}

const KIND_ICON = { mention: 'at', missed: 'phoneoff', meeting: 'cal', reminder: 'bookmark' } as const;

/** NEW: the rail's bell. Mentions, missed calls and meetings about to start. */
export function NotificationsPopover({ onClose, onOpenConversation, onTab }: { onClose(): void; onOpenConversation(id: string, messageId?: string): void; onTab(t: 'meet'): void }) {
  const feed = useNotificationFeed();
  const { people } = useAuth();
  const ref = useRef<HTMLDivElement>(null);
  const seenBefore = useRef(feed.seenAt);
  useEffect(() => {
    feed.markSeen();
    ref.current?.querySelector<HTMLElement>('button')?.focus();
    const onDoc = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node) && !(e.target as Element).closest?.('.bell-btn')) onClose();
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('mousedown', onDoc);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDoc);
      document.removeEventListener('keydown', onKey);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const open = (i: FeedItem) => {
    onClose();
    if (i.kind === 'meeting') onTab('meet');
    else onOpenConversation(i.conversationId, i.messageId);
  };
  return (
    <div className="notif-pop" role="dialog" aria-label="Notifications" ref={ref}>
      <div className="np-h"><b>Notifications</b><button type="button" className="icon-btn" onClick={onClose} aria-label="Close notifications"><Icon name="x" size={16} /></button></div>
      <div className="np-list">
        {feed.items.length ? feed.items.slice(0, 30).map((i) => {
          const who = i.personId ? people.find((p) => p.id === i.personId) : null;
          return (
            <button type="button" key={i.id} className={`np-item ${i.at > seenBefore.current ? 'new' : ''}`} onClick={() => open(i)}>
              {who ? <Avatar person={who} size={32} /> : <span className="hic"><Icon name={KIND_ICON[i.kind]} size={15} /></span>}
              <span className="hmain"><b>{i.title}</b><small>{i.body}</small></span>
              <span className="np-t">{i.kind === 'meeting' ? <Icon name="cal" size={14} /> : listTime(i.at)}</span>
            </button>
          );
        }) : <p className="hempty" style={{ padding: 16 }}>Nothing new. Mentions, missed calls, reminders and meetings about to start show here.</p>}
      </div>
    </div>
  );
}
