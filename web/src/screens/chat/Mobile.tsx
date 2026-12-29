import { readDraft, useDraftChats, writeDraft } from '../../lib/drafts';
import { Fragment, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { useAuth } from '../../lib/auth';
import { useChat } from '../../lib/chat';
import { QUICK_EMOJI, messagePreview, conversationTitle, plural, dayLabel, dmPartner, listTime, seenBy, threadIndex, timeLabel } from '../../lib/chatRules';
import { statusLabel } from '../../lib/presence';
import type { Conversation, Message } from '../../lib/types';
import { Avatar } from '../../ui/Avatar';
import { Icon } from '../../ui/Icon';
import { RichText } from '../../ui/RichText';
import { ConversationAdmin, useIsAdmin } from './Groups';
import { Attachments, UploadList, useUploads } from './Files';
import { RemindModal, SavedButton, SendLaterModal } from './Later';
import { ForwardModal, useFlash, useMessageActions } from './MessageActions';
import { useCalls } from '../../lib/calls';
import { MobileGetApp } from '../GetApp';
import { WorkspaceButton } from '../Workspaces';

type Filter = 'all' | 'unread' | 'groups' | 'channels' | 'dms';

/** The design's mobile Chats list (m-home). */
export function MobileHome({ onOpen, onOpenMessage, onPerson, onProfile, onSearch, onNewGroup, onBrowse, onSettings, unread }: {
  /** Opens Settings at the workspace section. */
  onSettings(): void;
  onNewGroup(): void;
  onBrowse(): void;
  onOpen(id: string): void;
  onOpenMessage(id: string, messageId: string): void;
  onPerson(uid: string): void;
  onProfile(): void;
  onSearch(): void;
  unread(c: Conversation): number;
}) {
  const { me, people, presence, myStatus } = useAuth();
  const chat = useChat();
  const [filter, setFilter] = useState<Filter>('all');
  const meId = me?.id ?? '';
  const drafts = useDraftChats(meId);
  const last = (c: Conversation) => {
    const l = (chat.messages[c.id] ?? []).filter((m) => !m.parentId);
    return l[l.length - 1];
  };
  const rows = chat.conversations
    .filter((c) => (filter === 'unread' ? unread(c) > 0 : filter === 'channels' ? c.kind === 'channel' : filter === 'groups' ? c.kind === 'group' : filter === 'dms' ? c.kind === 'dm' : true))
    .sort((a, b) => (last(b)?.createdAt ?? '').localeCompare(last(a)?.createdAt ?? ''));
  const withoutDm = people.filter((p) => p.id !== meId && !chat.conversations.some((c) => c.kind === 'dm' && dmPartner(c, meId) === p.id));
  const unreadTotal = chat.conversations.filter((c) => unread(c) > 0).length;

  if (!me) return null;
  return (
    <>
      <div className="mh2">
        <WorkspaceButton onSettings={onSettings} />
        <h1>Chats</h1>
        <SavedButton onOpenMessage={onOpenMessage} />
        <button type="button" className="round" onClick={onSearch} aria-label="Search"><Icon name="search" /></button>
        <button type="button" className="round acc" onClick={onNewGroup} aria-label="New group"><Icon name="edit" /></button>
        <button type="button" className="round mh2-me" onClick={onProfile} aria-label="Your profile"><Avatar person={me} size={38} status={myStatus} /></button>
      </div>
      <MobileGetApp />
      <div className="fchips" role="tablist" aria-label="Filter chats">
        {([['all', 'All'], ['unread', `Unread${unreadTotal ? ` · ${unreadTotal}` : ''}`], ['groups', 'Groups'], ['channels', 'Channels'], ['dms', 'People']] as const).map(([k, l]) => (
          <button key={k} type="button" role="tab" aria-selected={filter === k} className={filter === k ? 'on' : ''} onClick={() => setFilter(k)}>{l}</button>
        ))}
      </div>
      <div className="clist mob-list">
        {rows.map((c) => {
          const m = last(c);
          const n = unread(c);
          const typers = chat.typing[c.id] ?? [];
          const partner = people.find((p) => p.id === dmPartner(c, meId));
          const author = m ? people.find((p) => p.id === m.authorId) : null;
          return (
            <button key={c.id} type="button" className="crow" onClick={() => onOpen(c.id)}>
              {partner ? (
                <Avatar person={partner} size={52} status={presence[partner.id] ?? 'offline'} />
              ) : (
                <span className="av sq chan-av" style={{ width: 52, height: 52 }} aria-hidden="true"><Icon name={c.kind === 'group' ? 'users' : c.isPrivate ? 'lock' : 'hash'} size={22} /></span>
              )}
              <div className="tx">
                <b>{c.kind === 'channel' ? '#' : ''}{conversationTitle(c, meId, people)}{c.isPrivate && c.kind === 'channel' ? <Icon name="lock" /> : null}</b>
                {typers.length ? (
                  <p className="ty"><span className="typing"><i /><i /><i /></span>{people.find((p) => p.id === typers[0])?.fullName.split(' ')[0]} is typing…</p>
                ) : drafts.has(c.id) && readDraft(meId, c.id) ? (
                  <p className="draft"><b>Draft:</b> {readDraft(meId, c.id).replace(/\s+/g, ' ').slice(0, 80)}</p>
                ) : drafts.has(c.id) ? (
                  <p className="draft"><b>Draft</b> in a thread</p>
                ) : (
                  <p className={n ? 'bold' : ''}>
                    {m ? `${m.authorId === meId ? 'You' : c.kind !== 'dm' ? author?.fullName.split(' ')[0] : ''}${m.authorId === meId || c.kind !== 'dm' ? ': ' : ''}${m.deletedAt ? 'Message deleted' : messagePreview(m)}` : 'No messages yet'}
                  </p>
                )}
              </div>
              <div className="meta">
                <span style={n ? { color: 'var(--accent-deep)', fontWeight: 700 } : undefined}>{m ? listTime(m.createdAt) : ''}</span>
                {n ? <span className="badge">{n}</span> : <span style={{ height: 18 }} />}
              </div>
            </button>
          );
        })}
        {(filter === 'all' || filter === 'dms') && withoutDm.length ? <div className="mob-sect">Start a chat</div> : null}
        {(filter === 'all' || filter === 'dms')
          ? withoutDm.map((p) => (
              <button key={p.id} type="button" className="crow" onClick={() => onPerson(p.id)}>
                <Avatar person={p} size={52} status={presence[p.id] ?? 'offline'} />
                <div className="tx"><b>{p.fullName}</b><p>{statusLabel(presence[p.id] ?? 'offline')}{p.title ? ` · ${p.title}` : ''}</p></div>
              </button>
            ))
          : null}
        {rows.length === 0 && filter === 'unread' ? <p className="muted pad">You’re all caught up ✨</p> : null}
        {filter === 'all' || filter === 'groups' || filter === 'channels' ? (
          <button type="button" className="crow mob-browse" onClick={onBrowse}>
            <span className="av sq chan-av" style={{ width: 52, height: 52 }} aria-hidden="true"><Icon name="plus" size={22} /></span>
            <div className="tx"><b>Browse channels and groups</b><p>Join public ones or start a new group</p></div>
          </button>
        ) : null}
      </div>
    </>
  );
}

/** The design's mobile chat screen (m-chat): bubbles, tap a bubble for actions. */
export function MobileChat({ c, onBack, onProfile }: { c: Conversation; onBack(): void; onProfile(uid: string): void }) {
  const { me, people, presence } = useAuth();
  const chat = useChat();
  const meId = me?.id ?? '';
  const all = useMemo(() => chat.messages[c.id] ?? [], [chat.messages, c.id]);
  const threads = useMemo(() => threadIndex(all), [all]);
  const [threadOf, setThreadNow] = useState<string | null>(null);
  const [info, setInfo] = useState(false);
  const up = useUploads(c.allowFiles ? c.id : null);
  const picker = useRef<HTMLInputElement>(null);
  const isAdmin = useIsAdmin(c);
  const shown = threadOf ? all.filter((m) => m.id === threadOf || m.parentId === threadOf) : all.filter((m) => !m.parentId);
  const [selected, setSelected] = useState<string | null>(null);
  const [editing, setEditing] = useState<Message | null>(null);
  const [forwarding, setForwarding] = useState<Message | null>(null);
  const [reminding, setReminding] = useState<Message | null>(null);
  const [timing, setTiming] = useState(false);
  const { flash, node: flashNode } = useFlash();
  // What is typed is kept as the draft of this chat, or of the open thread (lib/drafts.ts).
  const placeOf = (thread: string | null) => (thread ? `${c.id}#${thread}` : c.id);
  const [text, setTextNow] = useState(() => readDraft(meId, c.id));
  /** `keep`: false while editing a sent message, which is no draft. */
  const setText = (t: string, keep = true) => {
    setTextNow(t);
    if (keep) writeDraft(meId, placeOf(threadOf), t);
  };
  /** Opening or leaving a thread: its own draft comes into the box. */
  const setThreadOf = (thread: string | null) => {
    setThreadNow(thread);
    setEditing(null);
    setTextNow(readDraft(meId, placeOf(thread)));
  };
  const scroller = useRef<HTMLDivElement>(null);
  const ta = useRef<HTMLTextAreaElement>(null);
  const partner = people.find((p) => p.id === dmPartner(c, meId));
  const members = people.filter((p) => c.memberIds.includes(p.id));
  const online = members.filter((p) => (presence[p.id] ?? 'offline') === 'online').length;
  const typers = chat.typing[c.id] ?? [];
  const lastMine = [...shown].reverse().find((m) => m.authorId === meId && !m.deletedAt);
  const names = people.map((p) => p.fullName);

  useEffect(() => {
    const el = scroller.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [shown.length, typers.length, threadOf]);

  // The box grows with what is in it, up to about five lines: a draft you come back to shows whole.
  useEffect(() => {
    const el = ta.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 124)}px`;
  }, [text]);

  // Bring the message menu into view when it opens under a message near the bottom.
  useEffect(() => {
    if (selected) scroller.current?.querySelector('.msheet')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [selected]);

  const files = editing || threadOf ? [] : up.readyIds;
  const canSend = (!!text.trim() || files.length > 0) && !up.busy;
  async function submit() {
    if (!canSend) return;
    try {
      if (editing) await chat.edit(editing.id, text);
      else await chat.send(text, threadOf, files);
      if (files.length) up.clear();
      // After an edit, the draft that was waiting comes back; after a message, the box is empty.
      if (editing) setText(readDraft(meId, placeOf(threadOf)), false);
      else setText('');
      setEditing(null);
    } catch {
      /* error toast shown; keep the text */
    }
  }
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void submit();
    }
  };

  // NEW: mobile group / channel info, with the same member and admin tools as desktop.
  if (info && c.kind !== 'dm') {
    return (
      <div className="mob-info">
        <div className="navbar">
          <button type="button" onClick={() => setInfo(false)}><Icon name="left" size={22} />Back</button>
          <b>{c.kind === 'group' ? 'Group info' : 'Channel info'}</b>
          <span style={{ width: 52 }} />
        </div>
        <div className="mob-scroll"><ConversationAdmin c={c} onClose={() => setInfo(false)} /></div>
      </div>
    );
  }
  const locked = c.posting === 'admins' && !isAdmin && !threadOf && !editing;

  return (
    <>
      <div className="chead">
        <button type="button" className="back" onClick={() => (threadOf ? setThreadOf(null) : onBack())} aria-label={threadOf ? 'Back to chat' : 'Back to chats'}><Icon name="left" size={26} /></button>
        {partner ? (
          <button type="button" className="chead-who" onClick={() => onProfile(partner.id)}><Avatar person={partner} size={42} radius={14} status={presence[partner.id] ?? 'offline'} /></button>
        ) : (
          <button type="button" className="chead-who" onClick={() => setInfo(true)} aria-label={c.kind === 'group' ? 'Group info' : 'Channel info'}>
            <span className="av chan-av" style={{ width: 42, height: 42, borderRadius: 14 }} aria-hidden="true"><Icon name={c.kind === 'group' ? 'users' : c.isPrivate ? 'lock' : 'hash'} size={20} /></span>
          </button>
        )}
        <div>
          <b>{threadOf ? 'Thread' : `${c.kind === 'channel' ? '#' : ''}${conversationTitle(c, meId, people)}`}</b>
          <small>{partner ? `● ${statusLabel(presence[partner.id] ?? 'offline')}` : `● ${online} online · ${plural(members.length, 'member')}`}</small>
        </div>
        <div className="sp" />
        {c.allowCalls && !threadOf ? <MobileCallButton c={c} /> : null}
      </div>
      <div className="mmsgs" ref={scroller} role="log" aria-live="polite">
        {shown.map((m, i) => {
          const mine = m.authorId === meId;
          const a = people.find((p) => p.id === m.authorId);
          const day = dayLabel(m.createdAt);
          const showDay = i === 0 || dayLabel(shown[i - 1].createdAt) !== day;
          const reacts = Object.entries(m.reactions).filter(([, u]) => u.length);
          const replies = !threadOf ? threads.get(m.id) : undefined;
          const read = mine && m.id === lastMine?.id && seenBy(c, m).length > 0;
          const bubble = (
            <button type="button" className={`bub ${mine ? 'out' : 'in'} ${selected === m.id ? 'sel' : ''} ${m.deletedAt ? 'gone' : ''}`} onClick={() => setSelected(selected === m.id ? null : m.id)} aria-expanded={selected === m.id}>
              {!mine && c.kind !== 'dm' ? <span className="nm">{a?.fullName.split(' ')[0]}</span> : null}
              {m.deletedAt ? <i>This message was deleted.</i> : <RichText text={m.body} names={names} />}
              <time dateTime={m.createdAt}>{m.editedAt && !m.deletedAt ? 'edited · ' : ''}{timeLabel(m.createdAt)}{mine ? (read ? ' ✓✓' : ' ✓') : ''}</time>
              {reacts.length ? <span className="mreact">{reacts.map(([e, u]) => `${e} ${u.length}`).join('  ')}</span> : null}
            </button>
          );
          return (
            <Fragment key={m.id}>
              {showDay ? <div className="day" style={{ margin: '4px 0' }}><span>{day}</span></div> : null}
              {mine ? bubble : <div className="inrow2">{a ? <Avatar person={a} size={28} /> : null}{bubble}</div>}
              {m.files.length && !m.deletedAt ? <div className={`matt ${mine ? 'out' : ''}`}><Attachments files={m.files} mobile /></div> : null}
              {replies?.length ? (
                <button type="button" className={`mthread ${mine ? 'out' : ''}`} onClick={() => setThreadOf(m.id)}>{replies.length} {replies.length === 1 ? 'reply' : 'replies'} ›</button>
              ) : null}
              {selected === m.id && !m.deletedAt ? (
                <div className={`msheet ${mine ? 'out' : ''}`} role="toolbar" aria-label="Message actions">
                  {QUICK_EMOJI.slice(0, 6).map((e) => (
                    <button key={e} type="button" onClick={() => { void chat.react(m.id, e); setSelected(null); }} aria-label={`React ${e}`}>{e}</button>
                  ))}
                  {!threadOf ? <button type="button" onClick={() => { setThreadOf(m.id); setSelected(null); }} aria-label="Reply in thread"><Icon name="reply" size={16} /></button> : null}
                  <MobileMessageMenu m={m} c={c} onEdit={() => { setEditing(m); setText(m.body, false); setSelected(null); ta.current?.focus(); }} onForward={() => { setForwarding(m); setSelected(null); }} onRemind={() => { setReminding(m); setSelected(null); }} onDone={(t) => { flash(t); setSelected(null); }} />
                </div>
              ) : null}
            </Fragment>
          );
        })}
        {typers.length ? (
          <div className="inrow2">
            {(() => { const t = people.find((p) => p.id === typers[0]); return t ? <Avatar person={t} size={28} /> : null; })()}
            <div className="bub in" style={{ padding: '12px 14px' }} aria-label="typing"><span className="typing"><i /><i /><i /></span></div>
          </div>
        ) : null}
      </div>
      {forwarding ? <ForwardModal m={forwarding} onClose={() => setForwarding(null)} onDone={flash} /> : null}
      {reminding ? <RemindModal m={reminding} onClose={() => setReminding(null)} onDone={flash} /> : null}
      {timing ? <SendLaterModal conversationId={c.id} body={text} onClose={() => setTiming(false)} onDone={(t) => { setTiming(false); setText(''); flash(t); }} /> : null}
      {flashNode}
      {editing ? <div className="mob-editing">Editing message <button type="button" className="link" onClick={() => { setEditing(null); setText(readDraft(meId, placeOf(threadOf)), false); }}>Cancel</button></div> : null}
      {up.uploads.length ? <div className="mob-ups"><UploadList uploads={up.uploads} onRemove={up.remove} /></div> : null}
      {locked ? <p className="composer-locked" role="note"><Icon name="lock" size={16} />Only admins can post here.</p> : <div className="mcomp">
        <button type="button" className="round" disabled={!c.allowFiles || !!editing || !!threadOf} onClick={() => picker.current?.click()} aria-label="Attach files" style={{ width: 40, height: 40 }}><Icon name="plus" /></button>
        <input ref={picker} type="file" multiple hidden onChange={(e) => { if (e.target.files) up.add(e.target.files); e.target.value = ''; }} />
        <label className="in">
          <span className="sr-only">Message</span>
          <textarea ref={ta} rows={1} value={text} placeholder={threadOf ? 'Reply in thread…' : 'Message…'} onChange={(e) => { setText(e.target.value, !editing); chat.notifyTyping(); }} onKeyDown={onKey} />
        </label>
        {text.trim() && !editing && !threadOf && !up.uploads.length ? <button type="button" className="round" style={{ width: 40, height: 40 }} onClick={() => setTiming(true)} aria-label="Send later"><Icon name="clock" /></button> : null}
        <button type="button" className="round acc" onClick={() => void submit()} disabled={!canSend} aria-label={editing ? 'Save edit' : 'Send'}><Icon name={editing ? 'check' : 'send'} /></button>
      </div>}
    </>
  );
}

/** Phone button in the chat header: call, or join the huddle that's live here. */
function MobileCallButton({ c }: { c: Conversation }) {
  const calls = useCalls();
  const live = calls.liveIn(c.id);
  const label = live ? (calls.current?.callId === live.id ? 'Open call' : 'Join the live call') : c.kind === 'dm' ? 'Call' : 'Start huddle';
  return (
    <button type="button" className={`icon-btn ${live ? 'live' : ''}`} onClick={() => void (live ? calls.join(live.id) : calls.start(c.id))} aria-label={label}>
      <Icon name="phone" />
    </button>
  );
}

/** NEW: the message menu on phones (copy, copy link, forward, edit, delete), under the emoji row. */
function MobileMessageMenu({ m, c, onEdit, onForward, onRemind, onDone }: { m: Message; c: Conversation; onEdit(): void; onForward(): void; onRemind(): void; onDone(msg: string): void }) {
  const chat = useChat();
  const actions = useMessageActions(m, c, {
    onEdit,
    onForward,
    onRemind,
    onDone,
    onDelete: () => {
      if (window.confirm('Delete this message for everyone?')) void chat.remove(m.id).then(() => onDone('Message deleted'));
    },
  });
  return (
    <div className="msheet-list" role="menu">
      {actions.map((a) => (
        <button key={a.id} type="button" role="menuitem" className={a.danger ? 'danger' : ''} onClick={a.run}><Icon name={a.icon} size={16} />{a.label}</button>
      ))}
    </div>
  );
}
