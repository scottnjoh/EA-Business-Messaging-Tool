import { useEffect, useMemo, useRef, useState } from 'react';
import { useAuth } from '../../lib/auth';
import { useChat } from '../../lib/chat';
import { conversationTitle, listTime, preview, threadIndex } from '../../lib/chatRules';
import { presenceRank } from '../../lib/presence';
import type { Conversation, SearchHit } from '../../lib/types';
import { Avatar } from '../../ui/Avatar';
import { Icon } from '../../ui/Icon';
import { Composer } from './Composer';
import { MessageItem } from './MessageItem';

/** NEW: thread panel, in the design's right-panel style. */
export function ThreadPanel({ c }: { c: Conversation }) {
  const chat = useChat();
  const { people, me } = useAuth();
  const list = chat.messages[c.id] ?? [];
  const parent = list.find((m) => m.id === chat.threadId);
  const replies = useMemo(() => threadIndex(list).get(chat.threadId ?? '') ?? [], [list, chat.threadId]);
  if (!parent) return null;
  return (
    <aside className="right thread-panel" aria-label="Thread">
      <div className="rh">
        <span>Thread <small className="rh-sub">#{conversationTitle(c, me?.id ?? '', people)}</small></span>
        <button type="button" className="icon-btn" onClick={() => chat.openThread(null)} aria-label="Close thread"><Icon name="x" /></button>
      </div>
      <div className="thread-scroll">
        <MessageItem m={parent} inThread />
        <div className="day"><span>{replies.length} {replies.length === 1 ? 'reply' : 'replies'}</span></div>
        {replies.map((r) => <MessageItem key={r.id} m={r} inThread />)}
      </div>
      <Composer compact autoFocus placeholder="Reply in thread…" onSend={(t) => chat.send(t, parent.id)} onTyping={chat.notifyTyping} />
    </aside>
  );
}

/** Channel details, as the design's right panel (About, Online now). */
export function DetailsPanel({ c, onClose }: { c: Conversation; onClose(): void }) {
  const { people, presence } = useAuth();
  const members = people
    .filter((p) => c.memberIds.includes(p.id))
    .sort((a, b) => presenceRank(presence[a.id] ?? 'offline') - presenceRank(presence[b.id] ?? 'offline'));
  const online = members.filter((p) => (presence[p.id] ?? 'offline') !== 'offline');
  return (
    <aside className="right" aria-label="Channel details">
      <div className="rh">Channel details<button type="button" className="icon-btn" onClick={onClose} aria-label="Close details"><Icon name="x" /></button></div>
      <div className="pp-scroll">
        <div className="rsec"><h5>About</h5><p className="about">{c.topic || 'No description yet.'}</p></div>
        <div className="rsec">
          <h5>Online now · {online.length}</h5>
          {online.map((p) => (
            <div className="mem" key={p.id}>
              <Avatar person={p} size={30} status={presence[p.id] ?? 'offline'} />
              <div><b>{p.fullName}</b><small>{p.department ?? p.title ?? ''}</small></div>
            </div>
          ))}
        </div>
        <div className="rsec">
          <h5>Members · {members.length}</h5>
          {members.filter((p) => !online.includes(p)).map((p) => (
            <div className="mem" key={p.id}>
              <Avatar person={p} size={30} status="offline" />
              <div><b>{p.fullName}</b><small>{p.department ?? p.title ?? ''}</small></div>
            </div>
          ))}
        </div>
        <div className="rsec"><h5>Shared files</h5><p className="about muted">File sharing arrives in module 4.</p></div>
      </div>
    </aside>
  );
}

/** NEW: search overlay (opened from "Search everything" or Ctrl/⌘+K), in the design's modal style. */
export function SearchOverlay({ onClose }: { onClose(): void }) {
  const chat = useChat();
  const { people, me } = useAuth();
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<SearchHit[] | null>(null);
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => input.current?.focus(), []);
  useEffect(() => {
    const t = window.setTimeout(async () => {
      if (q.trim().length < 2) return setHits(null);
      setBusy(true);
      setHits(await chat.search(q));
      setBusy(false);
    }, 250);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q]);

  const convs = Object.fromEntries(chat.conversations.map((c) => [c.id, c]));
  const peopleHits = q.trim().length >= 2 ? people.filter((p) => p.id !== me?.id && p.fullName.toLowerCase().includes(q.trim().toLowerCase())) : [];

  return (
    <div className="overlay" role="presentation" onMouseDown={(e) => e.target === e.currentTarget && onClose()} onKeyDown={(e) => e.key === 'Escape' && onClose()}>
      <div className="modal search-modal" role="dialog" aria-modal="true" aria-label="Search">
        <div className="search-in">
          <Icon name="search" size={18} />
          <input ref={input} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search messages and people" aria-label="Search messages and people" />
          <kbd>Esc</kbd>
        </div>
        <div className="search-res">
          {q.trim().length < 2 ? <p className="muted pad">Type at least 2 letters.</p> : null}
          {peopleHits.length ? <h5>People</h5> : null}
          {peopleHits.map((p) => (
            <button key={p.id} type="button" className="sres" onClick={() => { void chat.openDm(p.id); onClose(); }}>
              <Avatar person={p} size={30} /><div><b>{p.fullName}</b><small>{[p.title, p.department].filter(Boolean).join(' · ')}</small></div>
            </button>
          ))}
          {hits && hits.length ? <h5>Messages</h5> : null}
          {hits?.map(({ message: m, conversationId }) => {
            const c = convs[conversationId];
            const a = people.find((p) => p.id === m.authorId);
            if (!c) return null;
            return (
              <button key={m.id} type="button" className="sres" onClick={() => { chat.open(c.id, m.parentId ?? m.id); if (m.parentId) chat.openThread(m.parentId); onClose(); }}>
                {a ? <Avatar person={a} size={30} /> : null}
                <div>
                  <b>{a?.fullName ?? 'Someone'} <span className="muted">in {c.kind === 'channel' ? '#' : ''}{conversationTitle(c, me?.id ?? '', people)} · {listTime(m.createdAt)}</span></b>
                  <small>{preview(m.body)}</small>
                </div>
              </button>
            );
          })}
          {q.trim().length >= 2 && !busy && hits && !hits.length && !peopleHits.length ? <p className="muted pad">No results for “{q.trim()}”.</p> : null}
        </div>
      </div>
    </div>
  );
}
