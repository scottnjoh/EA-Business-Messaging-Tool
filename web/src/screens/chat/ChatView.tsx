import { Fragment, useEffect, useMemo, useRef } from 'react';
import { useAuth } from '../../lib/auth';
import { useChat } from '../../lib/chat';
import { conversationTitle, dayLabel, dmPartner, plural, preview, seenBy, threadIndex } from '../../lib/chatRules';
import { statusLabel } from '../../lib/presence';
import type { Conversation, Message } from '../../lib/types';
import { Avatar } from '../../ui/Avatar';
import { Icon } from '../../ui/Icon';
import { Composer } from './Composer';
import { MessageItem } from './MessageItem';

/** Main chat column of the design's d-chat screen: top bar, pinned bar, messages, typing row, composer. */
export function ChatView({ c, detailsOpen, onToggleDetails }: { c: Conversation; detailsOpen: boolean; onToggleDetails(): void }) {
  const { me, people, presence } = useAuth();
  const chat = useChat();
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
    <main className="main" aria-label={c.kind === 'channel' ? `#${title}` : `Chat with ${title}`}>
      <div className="top">
        <div>
          <h2>
            {c.kind === 'channel' ? <Icon name={c.isPrivate ? 'lock' : 'hash'} size={20} /> : partner ? <Avatar person={partner} size={26} status={presence[partner.id] ?? 'offline'} /> : null}
            {title}
          </h2>
          <div className="sub">
            {c.kind === 'channel' ? `${c.topic ? `${c.topic.split('.')[0]} · ` : ''}${plural(members.length, 'member')}` : partner ? `${statusLabel(presence[partner.id] ?? 'offline')}${partner.title ? ` · ${partner.title}` : ''}` : ''}
          </div>
        </div>
        <div className="sp" />
        {c.kind === 'channel' ? (
          <div className="stack" aria-hidden="true">
            {members.slice(0, 4).map((p) => <Avatar key={p.id} person={p} size={28} />)}
            {members.length > 4 ? <span className="av more" style={{ width: 28, height: 28 }}>+{members.length - 4}</span> : null}
          </div>
        ) : null}
        <button type="button" className="btn btn-primary" disabled title="Audio calls arrive in module 5"><Icon name="phone" size={16} />{c.kind === 'channel' ? 'Start huddle' : 'Call'}</button>
        <button type="button" className="icon-btn" disabled aria-label="Share screen (module 6)" title="Screen sharing arrives in module 6"><Icon name="share" /></button>
        <button type="button" className="icon-btn" disabled aria-label="Files (module 4)" title="Files arrive in module 4"><Icon name="folder" /></button>
        <button type="button" className={`icon-btn ${detailsOpen ? 'on' : ''}`} onClick={onToggleDetails} aria-label={c.kind === 'channel' ? 'Channel details' : 'Profile'} aria-pressed={detailsOpen}><Icon name="more" /></button>
      </div>
      {pinned ? (
        <button type="button" className="pinned" onClick={() => chat.open(c.id, pinned.id)}>
          <Icon name="pin" /><span><b>Pinned:</b> {preview(pinned.body)}</span>
        </button>
      ) : null}
      <div className="msgs" ref={scroller} role="log" aria-live="polite" aria-relevant="additions">
        {top.length === 0 ? (
          <div className="empty chat-empty">
            <span className="empty-ic"><Icon name={c.kind === 'channel' ? 'hash' : 'msg'} size={30} /></span>
            <h3>{c.kind === 'channel' ? `This is the start of #${title}` : `This is the start of your chat with ${title}`}</h3>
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
      <Composer key={c.id} placeholder={`Message ${c.kind === 'channel' ? `#${title}` : title}`} onSend={(t) => chat.send(t)} onTyping={chat.notifyTyping} />
    </main>
  );
}
