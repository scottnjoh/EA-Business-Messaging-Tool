import { Fragment, useEffect, useMemo, useRef } from 'react';
import { useAuth } from '../../lib/auth';
import { useChat } from '../../lib/chat';
import { conversationTitle, dayLabel, dmPartner, plural, preview, seenBy, threadIndex } from '../../lib/chatRules';
import { statusLabel } from '../../lib/presence';
import type { Conversation, Message } from '../../lib/types';
import { Avatar } from '../../ui/Avatar';
import { Icon } from '../../ui/Icon';
import { Composer } from './Composer';
import { useFlash } from './MessageActions';
import { MessageItem } from './MessageItem';
import { WaitingHere } from './Later';
import { useIsAdmin } from './Groups';
import { useCalls } from '../../lib/calls';

/** Main chat column of the design's d-chat screen: top bar, pinned bar, messages, typing row, composer. */
export function ChatView({ c, detailsOpen, onToggleDetails }: { c: Conversation; detailsOpen: boolean; onToggleDetails(): void }) {
  const { me, people, presence } = useAuth();
  const chat = useChat();
  const { flash, node: flashNode } = useFlash();
  const list = useMemo(() => chat.messages[c.id] ?? [], [chat.messages, c.id]);
  const top = useMemo(() => list.filter((m) => !m.parentId), [list]);
  const threads = useMemo(() => threadIndex(list), [list]);
  const scroller = useRef<HTMLDivElement>(null);
  const meId = me?.id ?? '';
  const title = conversationTitle(c, meId, people);
  const partnerId = dmPartner(c, meId);
  const partner = people.find((p) => p.id === partnerId);
  const members = people.filter((p) => c.memberIds.includes(p.id));
  const typers = (chat.typing[c.id] ?? []).map((u) => people.find((p) => p.id === u)?.fullName.split(' ')[0]).filter(Boolean) as string[];
  const isAdmin = useIsAdmin(c);
  const locked = c.posting === 'admins' && !isAdmin;
  const isDm = c.kind === 'dm';
  const pinned = c.pinnedMessageId ? list.find((m) => m.id === c.pinnedMessageId && !m.deletedAt) : undefined;

  // Your newest top-level message gets the read receipt.
  const lastMine = [...top].reverse().find((m) => m.authorId === meId && !m.deletedAt);
  const seen = lastMine ? seenBy(c, lastMine).map((u) => people.find((p) => p.id === u)).filter((p): p is NonNullable<typeof p> => !!p) : [];

  // Stick to the bottom as messages arrive, unless jumping to a search result.
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    if (chat.focusMessageId) {
      document.getElementById(`msg-${chat.focusMessageId}`)?.scrollIntoView({ block: 'center' });
      return;
    }
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 160;
    if (nearBottom || list.length === 0 || list[list.length - 1]?.authorId === meId) el.scrollTop = el.scrollHeight;
  }, [list, chat.focusMessageId, meId]);

  useEffect(() => {
    const el = scroller.current;
    if (el && !chat.focusMessageId) el.scrollTop = el.scrollHeight;
  }, [c.id, chat.focusMessageId]);

  return (
    <main className="main" aria-label={c.kind === 'channel' ? `#${title}` : c.kind === 'group' ? title : `Chat with ${title}`}>
      <div className="top">
        <div>
          <h2>
            {c.kind === 'channel' ? <Icon name={c.isPrivate ? 'lock' : 'hash'} size={20} /> : c.kind === 'group' ? <Icon name="users" size={20} /> : partner ? <Avatar person={partner} size={26} status={presence[partner.id] ?? 'offline'} /> : null}
            {title}
          </h2>
          <div className="sub">
            {!isDm ? `${c.kind === 'group' ? (c.isPrivate ? 'Private group · ' : 'Public group · ') : ''}${c.topic ? `${c.topic.split('.')[0]} · ` : ''}${plural(members.length, 'member')}` : partner ? `${statusLabel(presence[partner.id] ?? 'offline')}${partner.title ? ` · ${partner.title}` : ''}` : ''}
          </div>
        </div>
        <div className="sp" />
        {!isDm ? (
          <div className="stack" aria-hidden="true">
            {members.slice(0, 4).map((p) => <Avatar key={p.id} person={p} size={28} />)}
            {members.length > 4 ? <span className="av more" style={{ width: 28, height: 28 }}>+{members.length - 4}</span> : null}
          </div>
        ) : null}
        {c.allowCalls ? <CallButton c={c} isDm={isDm} /> : null}
        {c.allowScreenShare && c.allowCalls ? <ShareButton c={c} /> : null}

        {c.allowFiles ? <button type="button" className="icon-btn" onClick={() => { if (!detailsOpen) onToggleDetails(); }} aria-label="Shared files" title="Shared files"><Icon name="folder" /></button> : null}
        <button type="button" className={`icon-btn ${detailsOpen ? 'on' : ''}`} onClick={onToggleDetails} aria-label={isDm ? 'Profile' : c.kind === 'group' ? 'Group details' : 'Channel details'} aria-pressed={detailsOpen}><Icon name="more" /></button>
      </div>
      {pinned ? (
        <button type="button" className="pinned" onClick={() => chat.open(c.id, pinned.id)}>
          <Icon name="pin" /><span><b>Pinned:</b> {preview(pinned.body)}</span>
        </button>
      ) : null}
      <div className="msgs" ref={scroller} role="log" aria-live="polite" aria-relevant="additions">
        {top.length === 0 ? (
          <div className="empty chat-empty">
            <span className="empty-ic"><Icon name={c.kind === 'channel' ? 'hash' : c.kind === 'group' ? 'users' : 'msg'} size={30} /></span>
            <h3>{c.kind === 'channel' ? `This is the start of #${title}` : c.kind === 'group' ? `This is the start of ${title}` : `This is the start of your chat with ${title}`}</h3>
            <p>{c.topic ?? 'Say hello 👋'}</p>
          </div>
        ) : (
          top.map((m: Message, i) => {
            const day = dayLabel(m.createdAt);
            const showDay = i === 0 || dayLabel(top[i - 1].createdAt) !== day;
            return (
              <Fragment key={m.id}>
                {showDay ? <div className="day"><span>{day}</span></div> : null}
                <MessageItem m={m} replies={threads.get(m.id)} highlight={chat.focusMessageId === m.id} seenBy={m.id === lastMine?.id ? seen : []} />
              </Fragment>
            );
          })
        )}
      </div>
      <div className="typing-row" aria-live="polite">
        {typers.length ? (
          <>
            <span className="typing"><i /><i /><i /></span>
            <b style={{ color: 'var(--brown)' }}>{typers.join(', ')}</b> {typers.length > 1 ? 'are' : 'is'} typing…
          </>
        ) : null}
      </div>
      <WaitingHere conversationId={c.id} />
      {locked ? (
        <p className="composer-locked" role="note"><Icon name="lock" size={16} />Only admins can post here. You can still react and reply in threads.</p>
      ) : (
        <Composer key={c.id} conversationId={c.id} draftOf={c.id} allowFiles={c.allowFiles} placeholder={`Message ${c.kind === 'channel' ? `#${title}` : title}`} onSend={(t, ids) => chat.send(t, null, ids)} onTyping={chat.notifyTyping} onDone={flash} />
      )}
      {flashNode}
    </main>
  );
}

/** "Call" in a DM, "Start huddle" in a channel or group, or "Join huddle" while one is live. */
function CallButton({ c, isDm }: { c: Conversation; isDm: boolean }) {
  const calls = useCalls();
  const live = calls.liveIn(c.id);
  const inIt = !!live && calls.current?.callId === live.id;
  const n = live?.participants.filter((p) => p.state === 'joined').length ?? 0;
  const label = inIt ? 'Open call' : live ? `Join ${isDm ? 'call' : 'huddle'} · ${n}` : isDm ? 'Call' : 'Start huddle';
  return (
    <button type="button" className={`btn btn-primary ${live && !inIt ? 'btn-live' : ''}`} onClick={() => void (live ? calls.join(live.id) : calls.start(c.id))}>
      <Icon name="phone" size={16} />{label}
    </button>
  );
}

/** Screen sharing happens in a call: in one here, share; otherwise open the call first. */
function ShareButton({ c }: { c: Conversation }) {
  const calls = useCalls();
  const inCallHere = calls.current?.conversationId === c.id;
  const label = inCallHere ? (calls.sharing ? 'Stop sharing your screen' : 'Share your screen') : 'Share your screen (starts a call)';
  return (
    <button type="button" className={`icon-btn ${calls.sharing && inCallHere ? 'on' : ''}`} aria-label={label} title={label}
      onClick={() => void (inCallHere ? calls.toggleShare() : calls.start(c.id))}>
      <Icon name="share" />
    </button>
  );
}
