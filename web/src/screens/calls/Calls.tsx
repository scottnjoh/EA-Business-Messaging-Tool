import { getPrefs } from '../../lib/prefs';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useAuth } from '../../lib/auth';
import { useChat } from '../../lib/chat';
import { callClock, callLength, useCalls, useNow } from '../../lib/calls';
import { conversationTitle, dayLabel, plural, timeLabel } from '../../lib/chatRules';
import type { Call, CallNote, ConnectionQuality, Conversation, LiveParticipant, Profile, ScreenShare } from '../../lib/types';
import { Avatar } from '../../ui/Avatar';
import { Icon } from '../../ui/Icon';
import { RichText } from '../../ui/RichText';
import { Composer } from '../chat/Composer';
import { Modal, PeoplePicker } from '../chat/Groups';
import { canShareScreen } from '../../lib/screenShare';
import { REACTIONS } from '../../lib/p2pCalls';

/** The design's sound-wave marker next to whoever is speaking. */
export function Wave() {
  return <span className="wave" aria-hidden="true"><i /><i /><i /><i /><i /></span>;
}

const QUALITY: Record<ConnectionQuality, string> = {
  connecting: 'Connecting…',
  excellent: 'Excellent connection',
  good: 'Good connection',
  poor: 'Poor connection',
  lost: 'Reconnecting…',
};

/** "#product-launch huddle", "Q1 Launch Squad huddle" or the other person's name. */
export function callTitle(c: Conversation | undefined, meId: string, people: Profile[]): string {
  if (!c) return 'Call';
  const t = conversationTitle(c, meId, people);
  return c.kind === 'dm' ? t : `${c.kind === 'channel' ? '#' : ''}${t} huddle`;
}

/** Everything one call screen needs: the call, its conversation, and who's on it. */
function useCallView() {
  const calls = useCalls();
  const chat = useChat();
  const { people, me } = useAuth();
  const meId = me?.id ?? '';
  const call = calls.currentCall;
  const conv = chat.conversations.find((c) => c.id === calls.current?.conversationId);
  const person = (id: string) => people.find((p) => p.id === id);
  // Connected people come from the audio connection; until it's up, from the database.
  const live: LiveParticipant[] = calls.media?.participants ?? (call?.participants.filter((p) => p.state === 'joined').map((p) => ({ userId: p.userId, speaking: false, muted: false })) ?? []);
  const tiles = [
    ...live.map((p) => ({ ...p, ringing: false, muted: p.userId === meId ? calls.muted : p.muted })),
    ...(call?.participants.filter((p) => p.state === 'ringing' && !live.some((l) => l.userId === p.userId)).map((p) => ({ userId: p.userId, speaking: false, muted: false, video: null, link: undefined, hand: null, reaction: null, ringing: true })) ?? []),
  ].sort((a, b) => (a.userId === meId ? 1 : 0) - (b.userId === meId ? 1 : 0));
  const speaker = tiles.find((t) => t.speaking && t.userId !== meId);
  // Raised hands in the order they went up.
  const hands = tiles.filter((t) => t.hand).sort((a, b) => a.hand! - b.hand!).map((t) => t.userId);
  return { calls, chat, meId, call, conv, person, tiles, speaker, hands, title: callTitle(conv, meId, people), people };
}

type Panel = 'chat' | 'notes' | null;

/** A raised hand (numbered when several are up) and a passing reaction, on someone's tile. */
function Signs({ id, hands, reaction }: { id: string; hands: string[]; reaction?: string | null }) {
  const n = hands.indexOf(id);
  return (
    <>
      {n >= 0 ? <span className="hand" aria-hidden="true">✋{hands.length > 1 ? <i>{n + 1}</i> : null}</span> : null}
      {reaction ? <span className="call-react" aria-hidden="true">{reaction}</span> : null}
    </>
  );
}

/** Says raised hands and reactions to screen readers, and lists the hands when screens are shared. */
function HandsUp({ tiles, hands, name }: { tiles: { userId: string; reaction?: string | null }[]; hands: string[]; name(id: string): string }) {
  const reacting = tiles.filter((t) => t.reaction);
  return (
    <p className={`hands ${hands.length ? '' : 'sr-only'}`} role="status">
      {hands.length ? <>✋ {hands.map(name).join(', ')}</> : null}
      <span className="sr-only">{hands.length ? ` ${hands.length === 1 ? 'has a hand' : 'have their hands'} up. ` : ''}{reacting.map((t) => `${name(t.userId)} reacted ${t.reaction}`).join('. ')}</span>
    </p>
  );
}

/** Raise your hand, or send a quick reaction. */
function HandAndReact({ phone = false }: { phone?: boolean }) {
  const calls = useCalls();
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: Event) => { if (e instanceof KeyboardEvent ? e.key === 'Escape' : !box.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('pointerdown', away);
    document.addEventListener('keydown', away);
    return () => { document.removeEventListener('pointerdown', away); document.removeEventListener('keydown', away); };
  }, [open]);
  const handText = calls.hand ? 'Lower hand' : 'Raise hand';
  return (
    <>
      <button type="button" className={phone ? '' : `cb ${calls.hand ? 'act' : ''}`} onClick={calls.toggleHand} aria-pressed={calls.hand} disabled={!calls.media} aria-label={phone ? handText : undefined}>
        <span className={phone && calls.hand ? 'act' : ''}><Icon name="hand" /></span>{phone ? null : handText}
      </button>
      <div className="react-w" ref={box}>
        {open ? (
          <div className="react-pop" role="group" aria-label="Reactions">
            {REACTIONS.map((e) => <button key={e} type="button" aria-label={`React with ${e}`} onClick={() => { calls.react(e); setOpen(false); }}>{e}</button>)}
          </div>
        ) : null}
        <button type="button" className={phone ? '' : 'cb'} onClick={() => setOpen(!open)} aria-expanded={open} disabled={!calls.media} aria-label={phone ? 'React' : undefined}>
          <span><Icon name="smile" /></span>{phone ? null : 'React'}
        </button>
      </div>
    </>
  );
}

/** The design's call screen (d-call): header, participant tiles and the control bar, with chat or notes on the right. */
export function CallStage({ panel, setPanel, onMinimise }: { panel: Panel; setPanel(p: Panel): void; onMinimise(): void }) {
  const { calls, meId, call, conv, person, tiles, hands, title } = useCallView();
  const nameOf = (id: string) => (id === meId ? 'You' : (person(id)?.fullName ?? 'Someone'));
  const now = useNow();
  const [adding, setAdding] = useState(false);
  if (!calls.current) return null;
  const quality = calls.connecting ? 'connecting' : (calls.media?.quality ?? 'connecting');
  const screen = calls.media?.screen ?? null;
  const cols = tiles.length <= 1 ? 1 : tiles.length <= 4 ? 2 : 3;

  return (
    <>
      <main className="stage" aria-label={`Call: ${title}`}>
        <span className="blob" style={{ width: 420, height: 420, background: '#D9594C', left: -120, top: -160 }} />
        <span className="blob" style={{ width: 360, height: 360, background: '#E8877C', right: -100, bottom: -140, opacity: 0.25 }} />
        {screen ? (
          <>
            {/* The design's screen-share view (d-share): people as a row, the shared screen below. */}
            <div className="ptiles" role="list" aria-label="People in the call">
              {tiles.filter((t) => !t.ringing).map((t) => {
                const p = person(t.userId);
                const presenting = screen.userId === t.userId;
                return (
                  <div key={t.userId} role="listitem" className={`ptile ${t.speaking ? 'speaking' : ''}`} aria-label={`${p?.fullName ?? 'Someone'}${t.userId === meId ? ' (you)' : ''}${presenting ? ', presenting' : ''}${t.muted ? ', muted' : ''}`}>
                    {p ? <Avatar person={p} size={30} /> : null}
                    {t.userId === meId ? 'You' : (p?.fullName.split(' ')[0] ?? '')}
                    {presenting ? <small className="ptile-pres">Presenting</small> : null}
                    {t.speaking ? <Wave /> : null}
                    {t.muted ? <Icon name="micoff" /> : null}
                    <Signs id={t.userId} hands={hands} reaction={t.reaction} />
                  </div>
                );
              })}
              <div style={{ flex: 1 }} />
              <span className="chip rec" role="timer" aria-label="Call length">{call ? callClock(call.startedAt, now) : '0:00'}</span>
              <button type="button" className="chip chip-btn" onClick={onMinimise} aria-label="Back to chat (stay in the call)"><Icon name="msg" size={13} /></button>
            </div>
            <SharedScreen />
          </>
        ) : (
          <>
          <div className="stage-h">
            <div>
              <h3>{title}</h3>
              <small>{tiles.some((t) => t.video) ? 'Video call' : 'Audio call'} · {plural(tiles.filter((t) => !t.ringing).length, 'person')} in the call</small>
            </div>
            <span className="chip rec" role="timer" aria-label="Call length">{call ? callClock(call.startedAt, now) : '0:00'}</span>
            <span className="chip" title="Audio, video and screens are encrypted between the browsers in the call"><Icon name="shield" size={13} /> Encrypted</span>
            <span className={`chip q-${quality}`} role="status">{QUALITY[quality]}</span>
            <div style={{ flex: 1 }} />
            <button type="button" className="chip chip-btn" onClick={onMinimise} aria-label="Back to chat (stay in the call)"><Icon name="msg" size={13} /> Back to chat</button>
          </div>
          {calls.media?.micError ? <p className="call-warn" role="alert"><Icon name="micoff" size={15} />{calls.media.micError}</p> : null}
          <CallNotices />
          <div className="tiles" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }} role="list" aria-label="People in the call">
            {tiles.map((t) => {
              const p = person(t.userId);
              const isMe = t.userId === meId;
              const name = p?.fullName ?? 'Someone';
              return (
                <div key={t.userId} role="listitem" className={`tile ${t.speaking ? 'speaking' : ''} ${t.ringing ? 'ringing' : ''}`} aria-label={`${name}${isMe ? ' (you)' : ''}${t.ringing ? ', ringing' : ''}${t.muted ? ', muted' : ''}${t.speaking ? ', speaking' : ''}${t.hand ? ', hand up' : ''}`}>
                  <Signs id={t.userId} hands={hands} reaction={t.reaction} />
                  {t.video ? <CamVideo stream={t.video} mirror={isMe} label={`${name}’s camera`} /> : null}
                  {t.muted ? <span className="muted"><Icon name="micoff" /></span> : null}
                  {p && !t.video ? <Avatar person={p} size={92} /> : null}
                  <div className="nm">{name}{t.speaking ? <Wave /> : null}</div>
                  <div className="role">{t.ringing ? 'Ringing…' : t.link === 'connecting' ? 'Connecting…' : t.link === 'failed' ? 'Can’t connect' : t.speaking ? 'Speaking…' : isMe ? 'You' : (p?.department ?? p?.title ?? '')}</div>
                </div>
              );
            })}
          </div>
          </>
        )}
        <HandsUp tiles={tiles} hands={hands} name={nameOf} />
        <CallControls panel={panel} setPanel={setPanel} onAdd={() => setAdding(true)} canAdd={conv?.kind !== 'dm'} canShare={!!conv?.allowScreenShare} />
      </main>
      {panel === 'chat' && conv ? <CallChat c={conv} onClose={() => setPanel(null)} count={tiles.filter((t) => !t.ringing).length} /> : null}
      {panel === 'notes' && call ? <NotesPanel call={call} onClose={() => setPanel(null)} /> : null}
      {adding && conv && call ? <AddPeople c={conv} call={call} onClose={() => setAdding(false)} /> : null}
    </>
  );
}

function CallControls({ panel, setPanel, onAdd, canAdd, canShare }: { panel: Panel; setPanel(p: Panel): void; onAdd(): void; canAdd: boolean; canShare: boolean }) {
  const calls = useCalls();
  const toggle = (p: Panel) => setPanel(panel === p ? null : p);
  return (
    <div className="controls" role="toolbar" aria-label="Call controls">
      <button type="button" className={`cb ${calls.muted ? 'off' : ''}`} onClick={calls.toggleMute} aria-pressed={calls.muted}>
        <span><Icon name={calls.muted ? 'micoff' : 'mic'} /></span>{calls.muted ? 'Unmute' : 'Mute'}
      </button>
      <button type="button" className={`cb ${calls.cameraOn ? 'act' : ''}`} onClick={() => void calls.toggleCamera()} aria-pressed={calls.cameraOn} disabled={!calls.media}>
        <span><Icon name={calls.cameraOn ? 'video' : 'videooff'} /></span>{calls.cameraOn ? 'Stop video' : 'Start video'}
      </button>
      <button type="button" className={`cb ${calls.speaker ? '' : 'off'}`} onClick={calls.toggleSpeaker} aria-pressed={!calls.speaker}>
        <span><Icon name="vol" /></span>{calls.speaker ? 'Speaker' : 'Speaker off'}
      </button>
      {canShare ? (
        <button type="button" className={`cb ${calls.sharing ? 'act' : ''}`} onClick={() => void calls.toggleShare()} aria-pressed={calls.sharing}
          disabled={!calls.media || !canShareScreen()} title={canShareScreen() ? undefined : 'This browser can’t share screens'}>
          <span><Icon name="share" /></span>{calls.sharing ? 'Stop sharing' : 'Share screen'}
        </button>
      ) : null}
      <HandAndReact />
      <button type="button" className="cb" onClick={onAdd} disabled={!canAdd} title={canAdd ? undefined : 'To call more people, start the call from a group'}>
        <span><Icon name="userplus" /></span>Add people
      </button>
      <button type="button" className={`cb ${panel === 'notes' ? 'act' : ''}`} onClick={() => toggle('notes')} aria-pressed={panel === 'notes'}>
        <span><Icon name="edit" /></span>Notes
      </button>
      <button type="button" className={`cb ${panel === 'chat' ? 'act' : ''}`} onClick={() => toggle('chat')} aria-pressed={panel === 'chat'}>
        <span><Icon name="msg" /></span>Chat
      </button>
      <button type="button" className="cb end" onClick={() => void calls.leave()}>
        <span><Icon name="phoneoff" /></span>End call
      </button>
    </div>
  );
}

/** The design's "Call chat" panel: the call's conversation, so nothing said here is lost. */
function CallChat({ c, onClose, count }: { c: Conversation; onClose(): void; count: number }) {
  const chat = useChat();
  const { people } = useAuth();
  const list = (chat.messages[c.id] ?? []).filter((m) => !m.parentId && !m.deletedAt).slice(-40);
  const end = useRef<HTMLDivElement>(null);
  // Keep the newest message in view.
  useEffect(() => {
    const box = end.current?.parentElement;
    if (box) box.scrollTop = box.scrollHeight;
  }, [list.length]);
  const names = people.map((p) => p.fullName.split(' ')[0]);
  return (
    <aside className="right dark-right call-side" aria-label="Call chat">
      <div className="rh">
        Call chat
        <span className="rh-meta"><Icon name="users" size={14} /> {count} in call</span>
        <button type="button" className="icon-btn" onClick={onClose} aria-label="Close call chat"><Icon name="x" /></button>
      </div>
      <div className="rsec call-scroll" role="log" aria-live="polite">
        {list.length ? list.map((m) => {
          const p = people.find((x) => x.id === m.authorId);
          return (
            <div key={m.id} className="cmsg cmsg-row">
              {p ? <Avatar person={p} size={28} /> : null}
              <div>
                <b>{p?.fullName ?? 'Someone'}</b><span>{timeLabel(m.createdAt)}</span>
                {m.body ? <div className="cbody"><RichText text={m.body} names={names} /></div> : null}
                {m.files.length ? <p className="cfiles"><Icon name="clip" size={13} /> {m.files.map((f) => f.name).join(', ')}</p> : null}
              </div>
            </div>
          );
        }) : <p className="muted">Messages you send here go to {c.kind === 'channel' ? `#${c.name}` : conversationTitle(c, '', people)} too.</p>}
        <div ref={end} />
      </div>
      <div className="call-compose">
        <Composer key={c.id} conversationId={c.id} allowFiles={c.allowFiles} placeholder="Message the call…" onSend={(t, ids) => chat.send(t, null, ids, c.id)} onTyping={() => {}} />
      </div>
    </aside>
  );
}

/** NEW: the Notes panel. Each note autosaves, is stamped with its time, and is private until you share it. */
export function NotesPanel({ call, onClose, readOnly = false }: { call: Call; onClose?(): void; readOnly?: boolean }) {
  const calls = useCalls();
  const [notes, setNotes] = useState<(CallNote | { draft: string; createdAt: string })[] | null>(null);

  useEffect(() => {
    let live = true;
    void calls.listNotes(call.id).then((list) => {
      if (!live) return;
      setNotes(list.length || readOnly ? list : [{ draft: 'd0', createdAt: new Date().toISOString() }]);
    }, () => live && setNotes([]));
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [call.id]);

  const add = () => setNotes((n) => [...(n ?? []), { draft: `d${Date.now()}`, createdAt: new Date().toISOString() }]);
  const body = (
    <>
      <p className="notes-private"><Icon name="lock" size={13} /> Only you can see your notes. Share one to post it in the call chat.</p>
      {notes === null ? <p className="muted">Loading…</p> : null}
      {notes?.length === 0 ? <p className="muted">{readOnly ? 'You didn’t take notes on this call.' : 'No notes yet.'}</p> : null}
      {notes?.map((n) => (
        <NoteCard
          key={'id' in n ? n.id : n.draft}
          call={call}
          note={'id' in n ? n : null}
          createdAt={n.createdAt}
          readOnly={readOnly}
          onDeleted={() => setNotes((all) => (all ?? []).filter((x) => x !== n))}
        />
      ))}
    </>
  );
  if (readOnly) return <div className="notes-list">{body}</div>;
  return (
    <aside className="right dark-right call-side" aria-label="Call notes">
      <div className="rh">
        Notes
        <span className="rh-meta"><Icon name="lock" size={13} /> Private</span>
        {onClose ? <button type="button" className="icon-btn" onClick={onClose} aria-label="Close notes"><Icon name="x" /></button> : null}
      </div>
      <div className="rsec call-scroll">{body}</div>
      <div className="notes-foot">
        <button type="button" className="btn btn-ghost btn-block" onClick={add}><Icon name="plus" size={16} />New note</button>
      </div>
    </aside>
  );
}

/** Saves still on their way, so "your notes from the call" can wait for them. */
const pendingSaves = new Set<Promise<unknown>>();
export async function notesSaved() {
  await Promise.all([...pendingSaves]);
}

/** One note. Saves itself 0.7 s after you stop typing, and when the call or panel closes. */
function NoteCard({ call, note, createdAt, readOnly, onDeleted }: { call: Call; note: CallNote | null; createdAt: string; readOnly: boolean; onDeleted(): void }) {
  const calls = useCalls();
  const [text, setText] = useState(note?.body ?? '');
  const [saved, setSaved] = useState<CallNote | null>(note);
  const [status, setStatus] = useState<'idle' | 'saving' | 'saved' | 'error'>(note ? 'saved' : 'idle');
  const [shared, setShared] = useState(!!note?.sharedMessageId);
  /** The latest saved copy, read by the autosave timer (kept in step by save()). */
  const savedRef = useRef(note);
  const pending = useRef<Promise<CallNote | null> | null>(null);

  const save = async (value: string): Promise<CallNote | null> => {
    if (!value.trim() && !savedRef.current) return null;
    if (savedRef.current && savedRef.current.body === value) return savedRef.current;
    setStatus('saving');
    try {
      const n = await calls.saveNote(call.id, savedRef.current?.id ?? null, value);
      savedRef.current = n;
      setSaved(n);
      setStatus('saved');
      return n;
    } catch {
      setStatus('error');
      return null;
    }
  };

  useEffect(() => {
    if (readOnly || text === (savedRef.current?.body ?? '')) return;
    const t = window.setTimeout(() => { pending.current = save(text); }, 700);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text]);
  // Closing the panel or ending the call mustn't lose what you just typed.
  const textRef = useRef(text);
  textRef.current = text;
  useEffect(() => () => {
    if (readOnly || textRef.current === (savedRef.current?.body ?? '')) return;
    const p = save(textRef.current);
    pendingSaves.add(p);
    void p.finally(() => pendingSaves.delete(p));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const share = async () => {
    await pending.current;
    const n = await save(text);
    if (n && (await calls.shareNote(n.id))) setShared(true);
  };
  const remove = async () => {
    if (savedRef.current) await calls.deleteNote(savedRef.current.id);
    onDeleted();
  };

  const at = saved?.createdAt ?? createdAt;
  const into = callClock(call.startedAt, Date.parse(at));
  return (
    <div className="note">
      <div className="note-h">
        <time dateTime={at}>{timeLabel(at)}</time>
        <span>{into} into the call</span>
        {!readOnly ? <span className={`note-st ${status}`} aria-live="polite">{status === 'saving' ? 'Saving…' : status === 'saved' ? 'Saved' : status === 'error' ? 'Not saved' : ''}</span> : null}
      </div>
      {readOnly ? (
        <p className="note-ro">{text}</p>
      ) : (
        <textarea value={text} onChange={(e) => setText(e.target.value)} maxLength={4000} rows={4} placeholder="Type a note… it saves as you go" aria-label={`Note from ${timeLabel(at)}`} />
      )}
      <div className="note-a">
        {shared ? <span className="note-shared"><Icon name="check" size={13} /> Shared to chat</span> : null}
        {!readOnly || !shared ? (
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => void share()} disabled={!text.trim()}>
            <Icon name="send" size={14} />{shared ? 'Share again' : 'Share to call chat'}
          </button>
        ) : null}
        {!readOnly ? <button type="button" className="icon-btn" onClick={() => void remove()} aria-label="Delete note"><Icon name="x" size={16} /></button> : null}
      </div>
    </div>
  );
}

/** NEW: "Add people" rings members of the conversation who aren't on the call. */
function AddPeople({ c, call, onClose }: { c: Conversation; call: Call; onClose(): void }) {
  const calls = useCalls();
  const [chosen, setChosen] = useState<string[]>([]);
  const busy = call.participants.filter((p) => p.state === 'joined' || p.state === 'ringing').map((p) => p.userId);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!chosen.length) return;
    await calls.ring(chosen);
    onClose();
  };
  return (
    <Modal label="Add people to the call" onClose={onClose}>
      <div className="mh">
        <span className="gi"><Icon name="userplus" size={24} /></span>
        <div><h3>Add people to the call</h3><p>They get a ring and can join straight away.</p></div>
        <button type="button" className="icon-btn" style={{ marginLeft: 'auto' }} onClick={onClose} aria-label="Close"><Icon name="x" /></button>
      </div>
      <form onSubmit={submit}>
        <div className="mb">
          <PeoplePicker chosen={chosen} setChosen={setChosen} only={c.memberIds} exclude={busy} label="People" />
          <p className="hint" style={{ margin: 0 }}>Only members of {c.kind === 'channel' ? `#${c.name}` : c.name} can join this call.</p>
        </div>
        <div className="mf">
          <button type="button" className="btn btn-ghost" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn btn-primary" disabled={!chosen.length}><Icon name="phone" size={16} />Ring {chosen.length || ''}</button>
        </div>
      </form>
    </Modal>
  );
}

/** NEW: "Start call" from the sidebar: pick a person, channel or group. */
export function StartCallModal({ onClose }: { onClose(): void }) {
  const chat = useChat();
  const calls = useCalls();
  const { people, me, presence } = useAuth();
  const meId = me?.id ?? '';
  const [q, setQ] = useState('');
  const term = q.trim().toLowerCase();
  const rooms = chat.conversations.filter((c) => c.kind !== 'dm' && c.allowCalls && (!term || c.name.toLowerCase().includes(term)));
  const others = people.filter((p) => p.id !== meId && (!term || p.fullName.toLowerCase().includes(term)));
  const callPerson = async (uid: string) => {
    onClose();
    let c = chat.conversations.find((x) => x.kind === 'dm' && x.memberIds.includes(uid));
    if (!c) {
      await chat.openDm(uid);
      return; // the DM opens; press Call there
    }
    await calls.start(c.id);
  };
  return (
    <Modal label="Start a call" onClose={onClose}>
      <div className="mh">
        <span className="gi"><Icon name="phone" size={24} /></span>
        <div><h3>Start a call</h3><p>Call a person, or start a huddle anyone in the channel or group can join.</p></div>
        <button type="button" className="icon-btn" style={{ marginLeft: 'auto' }} onClick={onClose} aria-label="Close"><Icon name="x" /></button>
      </div>
      <div className="mb">
        <div className="inp"><Icon name="search" size={16} /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search people, channels and groups" aria-label="Search" /></div>
        <div className="browse-list start-list">
          {others.map((p) => (
            <button type="button" className="brow" key={p.id} onClick={() => void callPerson(p.id)}>
              <Avatar person={p} size={36} status={presence[p.id] ?? 'offline'} />
              <div><b>{p.fullName}</b><small>{p.title ?? p.department ?? ''}</small></div>
              <Icon name="phone" size={16} />
            </button>
          ))}
          {rooms.map((c) => (
            <button type="button" className="brow" key={c.id} onClick={() => { onClose(); void calls.start(c.id); }}>
              <span className="av sq chan-av" aria-hidden="true"><Icon name={c.kind === 'group' ? 'users' : c.isPrivate ? 'lock' : 'hash'} size={18} /></span>
              <div><b>{c.kind === 'channel' ? '#' : ''}{c.name}</b><small>Huddle · {plural(c.memberIds.length, 'member')}</small></div>
              <Icon name="phone" size={16} />
            </button>
          ))}
          {!others.length && !rooms.length ? <p className="muted pad">Nothing matches “{q}”.</p> : null}
        </div>
      </div>
    </Modal>
  );
}

/** Plays a soft two-tone ring while mounted (silently does nothing if the browser blocks sound). */
function useRingtone() {
  useEffect(() => {
    if (!getPrefs().sounds) return; // Settings -> Notifications -> Sounds
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    let ctx: AudioContext | null = null;
    try {
      ctx = new AC();
    } catch {
      return;
    }
    const beep = () => {
      if (!ctx) return;
      [0, 0.45].forEach((offset, i) => {
        const o = ctx!.createOscillator();
        const g = ctx!.createGain();
        o.frequency.value = i ? 660 : 880;
        g.gain.setValueAtTime(0.0001, ctx!.currentTime + offset);
        g.gain.exponentialRampToValueAtTime(0.12, ctx!.currentTime + offset + 0.05);
        g.gain.exponentialRampToValueAtTime(0.0001, ctx!.currentTime + offset + 0.4);
        o.connect(g).connect(ctx!.destination);
        o.start(ctx!.currentTime + offset);
        o.stop(ctx!.currentTime + offset + 0.42);
      });
    };
    beep();
    const t = window.setInterval(beep, 2200);
    return () => {
      window.clearInterval(t);
      void ctx?.close();
    };
  }, []);
}

/** Incoming call: a card on desktop (NEW) and the design's full-screen m-incoming on phones. */
export function IncomingCall({ call, onOpenConversation }: { call: Call; onOpenConversation(id: string): void }) {
  const calls = useCalls();
  const chat = useChat();
  const { people, me } = useAuth();
  useRingtone();
  const caller = people.find((p) => p.id === (call.participants.find((p) => p.userId === me?.id)?.invitedBy ?? call.startedBy));
  const conv = chat.conversations.find((c) => c.id === call.conversationId);
  const where = conv && conv.kind !== 'dm' ? callTitle(conv, me?.id ?? '', people) : null;
  const reply = async (text: string) => {
    await calls.decline(call.id);
    await chat.send(text, null, [], call.conversationId);
  };
  const message = async () => {
    await calls.decline(call.id);
    onOpenConversation(call.conversationId);
  };
  const name = caller?.fullName ?? 'Someone';
  const quick = (
    <div className="qr">
      <button type="button" onClick={() => void reply('Can’t talk now.')}>Can’t talk now</button>
      <button type="button" onClick={() => void reply('I’ll call you back in 5 minutes.')}>Call you in 5 min</button>
      <button type="button" onClick={() => void message()}><Icon name="msg" size={14} /> Message</button>
    </div>
  );
  return (
    <div className="incoming" role="alertdialog" aria-modal="false" aria-label={`Incoming call from ${name}`}>
      {/* Desktop card */}
      <div className="ringcard desk-only">
        <div className="ringcard-h">
          <div className="bigav bigav-sm"><i />{caller ? <Avatar person={caller} size={64} /> : null}</div>
          <div>
            <b>{name}</b>
            <small>{where ? `Calling ${where}` : 'Incoming audio call…'}</small>
          </div>
        </div>
        {quick}
        <div className="ringcard-a">
          <button type="button" className="btn btn-danger" onClick={() => void calls.decline(call.id)}><Icon name="phoneoff" size={16} />Decline</button>
          <button type="button" className="btn btn-ok" onClick={() => void calls.join(call.id)}><Icon name="phone" size={16} />Accept</button>
        </div>
      </div>
      {/* Phone: the design's m-incoming screen */}
      <div className="m mcall mob-only mincoming">
        <div style={{ textAlign: 'center', marginTop: 40 }}><span className="chip"><Icon name="shield" size={13} /> Encrypted audio call</span></div>
        <div style={{ marginTop: 60 }}><div className="bigav"><i />{caller ? <Avatar person={caller} size={150} /> : null}</div></div>
        <div className="cname">
          <h2>{name}</h2>
          <p>{where ? `Calling ${where}…` : 'Incoming audio call…'}</p>
          {caller?.department ? <p style={{ fontSize: 13, color: '#9AA0AB', marginTop: 4 }}>{caller.department}</p> : null}
        </div>
        <div style={{ flex: 1 }} />
        <div style={{ marginBottom: 34 }}>{quick}</div>
        <div className="ans">
          <button type="button" className="no" onClick={() => void calls.decline(call.id)}><span><Icon name="phoneoff" /></span>Decline</button>
          <button type="button" className="yes" onClick={() => void calls.join(call.id)}><span><Icon name="phone" /></span>Accept</button>
        </div>
      </div>
    </div>
  );
}

/** The design's "Live in #product-launch" bar in the sidebar, while you're in a call. */
export function LiveBar({ onOpen }: { onOpen(): void }) {
  const { calls, call, title, tiles } = useCallView();
  const now = useNow();
  if (!calls.current) return null;
  return (
    <div className="livebar">
      <button type="button" className="t livebar-open" onClick={onOpen}><Wave /> Live in {title.replace(/ huddle$/, '')}</button>
      <small>{tiles.some((t) => t.video) ? 'Video' : 'Audio'} call · {plural(tiles.filter((t) => !t.ringing).length, 'person')} · {call ? callClock(call.startedAt, now) : '0:00'}</small>
      <div className="row">
        <button type="button" onClick={calls.toggleMute} aria-pressed={calls.muted}><Icon name={calls.muted ? 'micoff' : 'mic'} />{calls.muted ? 'Unmute' : 'Mute'}</button>
        <button type="button" onClick={onOpen}><Icon name="phone" />Open</button>
        <button type="button" className="end" onClick={() => void calls.leave()} aria-label="End call"><Icon name="phoneoff" /></button>
      </div>
    </div>
  );
}

/** "Clear history": asks first, as it removes every finished call from your list. */
async function clearAll(calls: ReturnType<typeof useCalls>) {
  if (window.confirm('Clear your call history? This removes every finished call from your list. Other people keep theirs.')) await calls.clearHistory();
}

/** Who a finished call was with, and how it went for you. */
function callSummary(c: Call, meId: string) {
  const mine = c.participants.find((p) => p.userId === meId);
  const missed = mine?.state === 'missed' || mine?.state === 'declined';
  const outgoing = c.startedBy === meId;
  const joined = c.participants.filter((p) => p.joinedAt);
  return { missed, outgoing, joined, label: missed ? (mine?.state === 'declined' ? 'Declined' : 'Missed') : outgoing ? 'Outgoing' : 'Incoming' };
}

function useCallList() {
  const calls = useCalls();
  const chat = useChat();
  const { people, me } = useAuth();
  const meId = me?.id ?? '';
  const live = calls.calls.filter((c) => !c.endedAt && c.participants.some((p) => p.state === 'joined'));
  const past = calls.calls.filter((c) => c.endedAt);
  const conv = (id: string) => chat.conversations.find((c) => c.id === id);
  const person = (id: string) => people.find((p) => p.id === id);
  return { calls, meId, live, past, conv, person, people, title: (c: Call) => callTitle(conv(c.conversationId), meId, people) };
}

/** NEW: the Calls page (history), in the style of the Files page. */
export function CallsPage({ onStart }: { onStart(): void }) {
  const { calls, meId, live, past, conv, person, title } = useCallList();
  const now = useNow();
  const [sel, setSel] = useState<string | null>(null);
  const [filter, setFilter] = useState<'all' | 'missed'>('all');
  const rows = past.filter((c) => filter === 'all' || callSummary(c, meId).missed);
  const selected = past.find((c) => c.id === sel) ?? null;
  return (
    <>
      <main className="main calls-page">
        <div className="top">
          <div>
            <h2><Icon name="phone" size={20} />Calls</h2>
            <div className="sub">Audio and video calls in your channels, groups and direct messages</div>
          </div>
          <div className="sp" />
          <button type="button" className="btn btn-primary" onClick={onStart}><Icon name="phone" size={16} />Start call</button>
        </div>
        <div className="calls-scroll">
          {live.length ? (
            <section className="live-now" aria-label="Live now">
              <h4>Live now</h4>
              <div className="live-cards">
                {live.map((c) => {
                  const inIt = calls.current?.callId === c.id;
                  const on = c.participants.filter((p) => p.state === 'joined');
                  return (
                    <div className="live-card" key={c.id}>
                      <div className="lc-h"><Wave /><b>{title(c)}</b><span className="chip rec">{callClock(c.startedAt, now)}</span></div>
                      <div className="stack" aria-label={on.map((p) => person(p.userId)?.fullName).join(', ')}>
                        {on.slice(0, 5).map((p) => { const x = person(p.userId); return x ? <Avatar key={p.userId} person={x} size={30} /> : null; })}
                      </div>
                      <small>{plural(on.length, 'person')} talking</small>
                      <button type="button" className="btn btn-primary btn-sm" onClick={() => void calls.join(c.id)}>{inIt ? 'Open call' : 'Join'}</button>
                    </div>
                  );
                })}
              </div>
            </section>
          ) : null}
          <div className="ftabs" role="tablist" aria-label="Filter calls">
            <a role="tab" aria-selected={filter === 'all'} className={filter === 'all' ? 'on' : ''} onClick={() => setFilter('all')} tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && setFilter('all')}>All calls</a>
            <a role="tab" aria-selected={filter === 'missed'} className={filter === 'missed' ? 'on' : ''} onClick={() => setFilter('missed')} tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && setFilter('missed')}>Missed</a>
            <span style={{ flex: 1 }} />
            {past.length ? <button type="button" className="btn btn-ghost btn-sm" onClick={() => void clearAll(calls)}><Icon name="trash" size={14} />Clear history</button> : null}
          </div>
          <div className="ftable">
            <table>
              <thead><tr><th>Call</th><th>People</th><th>When</th><th>Length</th><th aria-label="Actions" /></tr></thead>
              <tbody>
                {rows.length ? rows.map((c) => {
                  const s = callSummary(c, meId);
                  return (
                    <tr key={c.id} className={sel === c.id ? 'sel' : ''} onClick={() => setSel(c.id)}>
                      <td>
                        <button type="button" className={`call-name ${s.missed ? 'missed' : ''}`} onClick={() => setSel(c.id)} aria-label={`${title(c)}, ${s.label}`}>
                          <span className="call-ic"><Icon name={s.missed ? 'phoneoff' : 'phone'} size={15} /></span>
                          <span><b>{title(c)}</b><small>{s.label}</small></span>
                        </button>
                      </td>
                      <td><div className="stack">{s.joined.slice(0, 4).map((p) => { const x = person(p.userId); return x ? <Avatar key={p.userId} person={x} size={24} /> : null; })}</div></td>
                      <td>{dayLabel(c.startedAt)}, {timeLabel(c.startedAt)}</td>
                      <td>{s.missed || !c.endedAt ? '—' : callLength(c.startedAt, c.endedAt)}</td>
                      <td className="call-acts">
                        {conv(c.conversationId)?.allowCalls ? (
                          <button type="button" className="icon-btn" onClick={(e) => { e.stopPropagation(); void calls.start(c.conversationId); }} aria-label={`Call ${title(c)} again`}><Icon name="phone" /></button>
                        ) : null}
                        <button type="button" className="icon-btn" onClick={(e) => { e.stopPropagation(); if (sel === c.id) setSel(null); void calls.hideCalls([c.id]); }} aria-label={`Delete ${title(c)} from call history`}><Icon name="trash" size={16} /></button>
                      </td>
                    </tr>
                  );
                }) : (
                  <tr><td colSpan={5} className="muted">{filter === 'missed' ? 'No missed calls.' : 'No calls yet. Start one from a chat with the phone button.'}</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </main>
      {selected ? <CallDetails c={selected} onClose={() => setSel(null)} /> : null}
    </>
  );
}

/** NEW: after a call, your notes from it (only when you took some). They stay in the call's details on the Calls page. */
export function CallEndedNotes({ onSeeCalls }: { onSeeCalls(): void }) {
  const calls = useCalls();
  const chat = useChat();
  const { people, me } = useAuth();
  const call = calls.ended;
  const [has, setHas] = useState<boolean | null>(null);
  useEffect(() => {
    if (!call) return;
    let live = true;
    setHas(null);
    void notesSaved()
      .then(() => calls.listNotes(call.id))
      .then((list) => { if (!live) return; if (list.length) setHas(true); else calls.clearEnded(); }, () => live && calls.clearEnded());
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [call?.id]);
  if (!call || !has) return null;
  const title = callTitle(chat.conversations.find((c) => c.id === call.conversationId), me?.id ?? '', people);
  return (
    <Modal label="Your notes from the call" onClose={calls.clearEnded}>
      <div className="mh">
        <span className="gi"><Icon name="edit" size={22} /></span>
        <div><h3>Your notes from the call</h3><p>{title} · {dayLabel(call.startedAt)}, {timeLabel(call.startedAt)}. You’ll also find them on the Calls page.</p></div>
        <button type="button" className="icon-btn" style={{ marginLeft: 'auto' }} onClick={calls.clearEnded} aria-label="Close"><Icon name="x" /></button>
      </div>
      <div className="mb ended-notes"><NotesPanel key={call.id} call={call} readOnly /></div>
      <div className="mf">
        <button type="button" className="btn btn-ghost" onClick={() => { calls.clearEnded(); onSeeCalls(); }}>Open Calls</button>
        <button type="button" className="btn btn-primary" onClick={calls.clearEnded}>Done</button>
      </div>
    </Modal>
  );
}

/** NEW: details of a finished call: who took part and your notes. */
function CallDetails({ c, onClose }: { c: Call; onClose(): void }) {
  const { calls, meId, person, title } = useCallList();
  const s = callSummary(c, meId);
  const states: Record<string, string> = { left: 'Joined', joined: 'Joined', declined: 'Declined', missed: 'Missed', ringing: 'Missed' };
  return (
    <aside className="right" aria-label="Call details">
      <div className="rh">Call details <button type="button" className="icon-btn" onClick={onClose} aria-label="Close details"><Icon name="x" /></button></div>
      <div className="rsec">
        <h5>{title(c)}</h5>
        <p className="muted" style={{ fontSize: 13 }}>{s.label} · {dayLabel(c.startedAt)}, {timeLabel(c.startedAt)}{c.endedAt && !s.missed ? ` · ${callLength(c.startedAt, c.endedAt)}` : ''}</p>
      </div>
      <div className="rsec">
        <h5>People · {c.participants.length}</h5>
        {c.participants.map((p) => {
          const x = person(p.userId);
          return x ? (
            <div className="mem" key={p.userId}>
              <Avatar person={x} size={30} />
              <div><b>{x.fullName}{p.userId === meId ? ' (you)' : ''}</b><small>{states[p.state]}{p.joinedAt && p.leftAt ? ` · ${callLength(p.joinedAt, p.leftAt)}` : ''}</small></div>
            </div>
          ) : null;
        })}
      </div>
      <div className="rsec" style={{ flex: 1, overflow: 'auto' }}>
        <h5>Your notes</h5>
        <NotesPanel key={c.id} call={c} readOnly />
      </div>
      <div className="notes-foot">
        <button type="button" className="btn btn-ghost btn-block" onClick={() => { onClose(); void calls.hideCalls([c.id]); }}><Icon name="trash" size={16} />Delete from call history</button>
      </div>
    </aside>
  );
}

/** NEW: the Calls tab on phones. */
export function MobileCalls({ onStart }: { onStart(): void }) {
  const { calls, meId, live, past, person, title } = useCallList();
  const now = useNow();
  const [open, setOpen] = useState<string | null>(null);
  return (
    <div className="mob-calls">
      <div className="mh2"><h1>Calls</h1><button type="button" className="round acc" onClick={onStart} aria-label="Start call"><Icon name="phone" /></button></div>
      {live.map((c) => (
        <button type="button" key={c.id} className="mup live-row" onClick={() => void calls.join(c.id)}>
          <Wave /><b>{title(c)}</b><span className="chip rec">{callClock(c.startedAt, now)}</span>
          <span className="btn btn-primary btn-sm">{calls.current?.callId === c.id ? 'Open' : 'Join'}</span>
        </button>
      ))}
      <div className="sect sect-row">Recent{past.length ? <button type="button" className="link-btn" onClick={() => void clearAll(calls)}>Clear history</button> : null}</div>
      <div className="flist">
        {past.length ? past.map((c) => {
          const s = callSummary(c, meId);
          const other = s.joined.find((p) => p.userId !== meId) ?? c.participants.find((p) => p.userId !== meId);
          const x = other ? person(other.userId) : undefined;
          return (
            <div key={c.id}>
              <button type="button" className={`frow call-row ${s.missed ? 'missed' : ''}`} onClick={() => setOpen(open === c.id ? null : c.id)} aria-expanded={open === c.id}>
                {x ? <Avatar person={x} size={40} /> : null}
                <div><b>{title(c)}</b><small>{s.label} · {dayLabel(c.startedAt)}, {timeLabel(c.startedAt)}{c.endedAt && !s.missed ? ` · ${callLength(c.startedAt, c.endedAt)}` : ''}</small></div>
                <span className="icon-btn" role="presentation" onClick={(e) => { e.stopPropagation(); void calls.start(c.conversationId); }} aria-label={`Call ${title(c)} again`}><Icon name="phone" /></span>
              </button>
              {open === c.id ? (
                <div className="mob-notes">
                  <NotesPanel call={c} readOnly />
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => { setOpen(null); void calls.hideCalls([c.id]); }}><Icon name="trash" size={14} />Delete from call history</button>
                </div>
              ) : null}
            </div>
          );
        }) : <p className="muted pad">No calls yet.</p>}
      </div>
    </div>
  );
}

/** The design's phone call screen (m-call). Notes and chat open over it. */
export function MobileCall({ onMinimise }: { onMinimise(): void }) {
  const { calls, meId, call, conv, person, tiles, speaker, hands, title } = useCallView();
  const now = useNow();
  const [sheet, setSheet] = useState<Panel>(null);
  const [adding, setAdding] = useState(false);
  const count = tiles.filter((t) => !t.ringing).length;
  if (!calls.current) return null;
  if (sheet && call && conv) {
    return (
      <div className="m mob-sheet">
        <div className="mob-sheet-h">
          <button type="button" className="icon-btn" onClick={() => setSheet(null)} aria-label="Back to the call"><Icon name="left" size={22} /></button>
          <b>{sheet === 'notes' ? 'Notes' : 'Call chat'}</b>
          <span className="chip rec">{callClock(call.startedAt, now)}</span>
        </div>
        {sheet === 'notes' ? <NotesPanel call={call} /> : <CallChat c={conv} count={count} onClose={() => setSheet(null)} />}
      </div>
    );
  }
  return (
    <div className="m mcall mob-call" aria-label={`Call: ${title}`}>
      <div className="mcall-h">
        <button type="button" onClick={onMinimise} aria-label="Minimise call"><Icon name="down" size={26} /></button>
        <div style={{ flex: 1 }}>
          <b>{title.replace(/ huddle$/, '')}</b>
          <div className="mcall-sub">{tiles.some((t) => t.video) ? 'Video' : 'Audio'} {conv?.kind === 'dm' ? 'call' : 'huddle'} · {plural(count, 'person')} · {QUALITY[calls.connecting ? 'connecting' : (calls.media?.quality ?? 'connecting')]}</div>
        </div>
        <button type="button" className="round mcall-chat" onClick={() => setSheet('chat')} aria-label="Call chat"><Icon name="msg" /></button>
        <span className="chip rec">{call ? callClock(call.startedAt, now) : '0:00'}</span>
      </div>
      {calls.media?.micError ? <p className="call-warn" role="alert">{calls.media.micError}</p> : null}
      <CallNotices />
      {calls.media?.screen ? (
        <>
          {/* The design's m-screen: the shared screen, then people as a row. */}
          <div className="mshared"><SharedScreen compact /></div>
          <div className="zoom"><span><Icon name="search" size={14} /> Pinch to zoom</span></div>
          <div className="mptiles" role="list" aria-label="People in the call">
            {tiles.filter((t) => !t.ringing).map((t) => {
              const p = person(t.userId);
              return (
                <div key={t.userId} role="listitem" className={`ptile ${t.speaking ? 'speaking' : ''}`} aria-label={`${p?.fullName ?? 'Someone'}${t.muted ? ', muted' : ''}`}>
                  {p ? <Avatar person={p} size={26} /> : null}{t.speaking ? <Wave /> : null}{t.muted ? <Icon name="micoff" /> : null}
                  <Signs id={t.userId} hands={hands} reaction={t.reaction} />
                </div>
              );
            })}
          </div>
        </>
      ) : (
      <div className="mtiles" role="list" aria-label="People in the call">
        {tiles.map((t) => {
          const p = person(t.userId);
          return (
            <div key={t.userId} role="listitem" className={`mtile ${t.speaking ? 'speaking' : ''} ${t.ringing ? 'ringing' : ''}`} aria-label={`${p?.fullName ?? 'Someone'}${t.ringing ? ', ringing' : ''}${t.muted ? ', muted' : ''}${t.hand ? ', hand up' : ''}`}>
              <Signs id={t.userId} hands={hands} reaction={t.reaction} />
              {t.video ? <CamVideo stream={t.video} mirror={t.userId === meId} label={`${p?.fullName ?? 'Someone'}’s camera`} /> : null}
              {t.muted ? <span className="muted"><Icon name="micoff" /></span> : null}
              {p && !t.video ? <Avatar person={p} size={72} /> : null}
              <b>{t.userId === meId ? 'You' : (p?.fullName.split(' ')[0] ?? '')}{t.speaking ? <Wave /> : null}</b>
              {t.ringing ? <small>Ringing…</small> : t.link === 'connecting' ? <small>Connecting…</small> : t.link === 'failed' ? <small>Can’t connect</small> : null}
            </div>
          );
        })}
      </div>
      )}
      <div className="mspeak" aria-live="polite">{speaker ? <><Wave /> <b>{person(speaker.userId)?.fullName.split(' ')[0]}</b> is speaking</> : ' '}</div>
      <div className="mctrl" role="toolbar" aria-label="Call controls">
        <button type="button" onClick={calls.toggleMute} aria-pressed={calls.muted} aria-label={calls.muted ? 'Unmute' : 'Mute'}><span className={calls.muted ? 'act' : ''}><Icon name={calls.muted ? 'micoff' : 'mic'} /></span></button>
        <button type="button" onClick={() => void calls.toggleCamera()} aria-pressed={calls.cameraOn} disabled={!calls.media} aria-label={calls.cameraOn ? 'Stop video' : 'Start video'}><span className={calls.cameraOn ? 'act' : ''}><Icon name={calls.cameraOn ? 'video' : 'videooff'} /></span></button>
        {conv?.allowScreenShare ? <button type="button" onClick={() => void calls.toggleShare()} aria-pressed={calls.sharing} disabled={!calls.media} aria-label={calls.sharing ? 'Stop sharing' : 'Share screen'}><span className={calls.sharing ? 'act' : ''}><Icon name="share" /></span></button> : null}
        <HandAndReact phone />
        <button type="button" onClick={calls.toggleSpeaker} aria-pressed={calls.speaker} aria-label={calls.speaker ? 'Speaker on' : 'Speaker off'}><span className={calls.speaker ? 'act' : ''}><Icon name="vol" /></span></button>
        <button type="button" onClick={() => setAdding(true)} disabled={conv?.kind === 'dm'} aria-label="Add people"><span><Icon name="userplus" /></span></button>
        <button type="button" onClick={() => setSheet('notes')} aria-label="Notes"><span><Icon name="edit" /></span></button>
        <button type="button" onClick={() => void calls.leave()} aria-label="End call"><span className="end"><Icon name="phoneoff" /></span></button>
      </div>
      {adding && conv && call ? <AddPeople c={conv} call={call} onClose={() => setAdding(false)} /> : null}
    </div>
  );
}

/** A "Return to call" bar on phones when the call is minimised. */
export function MobileReturnBar({ onOpen }: { onOpen(): void }) {
  const { calls, call, title } = useCallView();
  const now = useNow();
  if (!calls.current) return null;
  return (
    <button type="button" className="mob-return" onClick={onOpen}>
      <Wave /> <b>{title.replace(/ huddle$/, '')}</b> · {call ? callClock(call.startedAt, now) : '0:00'}<span>Return to call</span>
    </button>
  );
}

/** Problems with the call's sound, said plainly. */
function CallNotices() {
  const calls = useCalls();
  const m = calls.media;
  return (
    <>
      {m?.soundBlocked ? <p className="call-warn" role="alert"><Icon name="vol" size={15} />Your browser paused the sound. Tap or click anywhere to hear the call.</p> : null}
      {m?.linkError ? (
        <p className="call-warn" role="alert">
          <Icon name="phoneoff" size={15} />
          <span>{m.linkError}</span>
          <CopyDetails />
        </p>
      ) : null}
    </>
  );
}

/** Copies the call's connection details, for troubleshooting. */
function CopyDetails() {
  const calls = useCalls();
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className="link-btn"
      onClick={() => {
        const text = calls.details();
        console.info('[call details]\n' + text);
        void navigator.clipboard?.writeText(text).then(() => setDone(true), () => window.prompt('Copy these call details:', text));
      }}
    >
      {done ? 'Copied ✓' : 'Copy call details'}
    </button>
  );
}

/** Someone's camera, filling their tile. Your own is mirrored, like a mirror. */
function CamVideo({ stream, mirror, label }: { stream: MediaStream; mirror: boolean; label: string }) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.srcObject = stream;
  }, [stream]);
  return <video ref={ref} className={`cam-video ${mirror ? 'mirror' : ''}`} autoPlay playsInline muted aria-label={label} />;
}

/** Plays a shared screen. */
function ScreenVideo({ stream, label }: { stream: MediaStream; label: string }) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.srcObject = stream;
  }, [stream]);
  return <video ref={ref} className="screen-video" autoPlay playsInline muted aria-label={label} />;
}

/** The design's sample "Launch Dashboard", shown when the demo's simulated presenter shares. */
function DemoDashboard() {
  const kpis: [string, string, string][] = [['Sign-ups', '12,480', '▲ 18.2%'], ['Activation', '62%', '▲ 4.1%'], ['Pipeline', '$1.84M', '▲ 9.7%'], ['NPS', '71', '▲ 6 pts']];
  const bars = [38, 52, 46, 61, 58, 72, 80, 94];
  return (
    <div className="demo-screen" role="img" aria-label="Launch Dashboard: sign-ups, activation, pipeline and NPS">
      <div className="bar"><i style={{ background: '#D9594C' }} /><i style={{ background: '#E9A23B' }} /><i style={{ background: '#7A9E7E' }} /><span className="url">analytics.acme.internal/launch/q1</span></div>
      <div className="dash">
        <div className="kpis">{kpis.map(([a, b, c]) => <div className="kpi" key={a}><small>{a}</small><b>{b}</b><em>{c}</em></div>)}</div>
        <div className="chart">
          <h4>Weekly sign-ups <span>Last 8 weeks</span></h4>
          <div className="bars">{bars.map((h, i) => <div key={i} className={i > 5 ? 'a' : ''} style={{ height: `${h}%` }} />)}</div>
          <div className="xl">{bars.map((_, i) => <span key={i}>W{i + 1}</span>)}</div>
        </div>
        <div className="chart">
          <h4>Activation by region</h4>
          <div className="donut" />
          <div className="legend">
            <span><i style={{ background: '#D9594C' }} />West Africa</span><span><i style={{ background: '#2B2F36' }} />Europe</span>
            <span><i style={{ background: '#E9A23B' }} />Americas</span><span><i style={{ background: '#E6E4DF' }} />Other</span>
          </div>
          <div className="regions">{([['Lagos', 82], ['Paris', 64], ['Accra', 58]] as const).map(([n, v]) => <div key={n}><span>{n}</span><b>{v}%</b><div className="prog"><i style={{ width: `${v}%` }} /></div></div>)}</div>
        </div>
      </div>
    </div>
  );
}

/** Who is sharing, as the design's presenter pill says it. */
function shareLabel(screen: ScreenShare, meId: string, people: Profile[]): string {
  if (screen.userId === meId) return `You’re sharing${screen.title ? ` · ${screen.title}` : ' your screen'}`;
  const first = people.find((p) => p.id === screen.userId)?.fullName.split(' ')[0] ?? 'Someone';
  return `${first} is sharing ${screen.title ? `“${screen.title}”` : 'their screen'}`;
}

/** The shared screen with the design's presenter pill. Full screen on request. */
function SharedScreen({ compact = false }: { compact?: boolean }) {
  const calls = useCalls();
  const { people, me } = useAuth();
  const box = useRef<HTMLDivElement>(null);
  const screen = calls.media?.screen;
  if (!screen) return null;
  const label = shareLabel(screen, me?.id ?? '', people);
  const full = () => {
    const el = box.current;
    if (!el) return;
    if (document.fullscreenElement) void document.exitFullscreen();
    else void el.requestFullscreen?.().catch(() => {});
  };
  return (
    <div className={`shared ${compact ? 'shared-compact' : ''}`} ref={box} aria-label={label} role="region">
      <div className="presenter">
        <Icon name="monitor" size={16} /> {label}
        {screen.userId === me?.id ? (
          <button type="button" onClick={() => void calls.toggleShare()}>Stop sharing</button>
        ) : (
          <button type="button" onClick={full} aria-label="Full screen"><Icon name="max" size={14} /></button>
        )}
      </div>
      {screen.stream ? <ScreenVideo stream={screen.stream} label={label} /> : <DemoDashboard />}
    </div>
  );
}
