import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { useAuth } from '../../lib/auth';
import { useChat } from '../../lib/chat';
import { useLater } from '../../lib/later';
import { conversationTitle } from '../../lib/chatRules';
import type { Conversation, Message } from '../../lib/types';
import { Icon } from '../../ui/Icon';
import type { IconName } from '../../ui/iconPaths';

/** The first web link in a message, if any. */
export function firstLink(text: string): string | null {
  const m = /\bhttps?:\/\/[^\s<>()]+[^\s<>().,;:!?'"]/i.exec(text);
  return m ? m[0] : null;
}

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Older phone browsers: fall back to a hidden text box.
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.append(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  }
}

export type MessageAction = { id: string; label: string; icon: IconName; danger?: boolean; run(): void };

/**
 * NEW (asked for): the message "⋯" menu items: copy message, copy link (when there is one),
 * forward, save for later, remind me, edit (yours), delete (yours, or anyone's if you're an admin of the group or channel).
 */
export function useMessageActions(m: Message, c: Conversation | undefined, opts: { onEdit?(): void; onDelete(): void; onForward(): void; onRemind(): void; onDone?(msg: string): void }) {
  const { me } = useAuth();
  const later = useLater();
  const mine = m.authorId === me?.id;
  const admin = !!c && !!me && c.kind !== 'dm' && (c.roles[me.id] === 'admin' || me.role === 'admin');
  const link = firstLink(m.body);
  const list: MessageAction[] = [];
  if (m.body) list.push({ id: 'copy', label: 'Copy message', icon: 'copy', run: () => void copyText(m.body).then((ok) => opts.onDone?.(ok ? 'Message copied' : 'Couldn’t copy')) });
  if (link) list.push({ id: 'link', label: 'Copy link', icon: 'link', run: () => void copyText(link).then((ok) => opts.onDone?.(ok ? 'Link copied' : 'Couldn’t copy')) });
  list.push({ id: 'forward', label: 'Forward', icon: 'forward', run: opts.onForward });
  const kept = later.saved.find((x) => x.message.id === m.id);
  if (kept) list.push({ id: 'unsave', label: 'Remove from saved', icon: 'bookmark', run: () => void later.unsave(m.id).then((ok) => ok && opts.onDone?.('Removed from saved')) });
  else list.push({ id: 'save', label: 'Save for later', icon: 'bookmark', run: () => void later.save(m.id, null).then((ok) => ok && opts.onDone?.('Saved')) });
  list.push({ id: 'remind', label: kept?.remindAt ? 'Change reminder' : 'Remind me', icon: 'clock', run: opts.onRemind });
  if (mine && opts.onEdit && m.body) list.push({ id: 'edit', label: 'Edit', icon: 'pen', run: opts.onEdit });
  if (mine || admin) list.push({ id: 'delete', label: mine ? 'Delete' : 'Delete (admin)', icon: 'trash', danger: true, run: opts.onDelete });
  return list;
}

/** Desktop: the "⋯" button and its drop-down. */
export function MoreMenu({ actions }: { actions: MessageAction[] }) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<CSSProperties>({});
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    // The menu is placed on the screen, so it closes when the chat scrolls under it.
    const gone = () => setOpen(false);
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', esc);
    window.addEventListener('resize', gone);
    document.addEventListener('scroll', gone, true);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', esc);
      window.removeEventListener('resize', gone);
      document.removeEventListener('scroll', gone, true);
    };
  }, [open]);
  /** Next to the button, on screen (so the chat's edges never cut it off), opening upwards near the bottom. */
  const place = (b: DOMRect): CSSProperties => {
    const h = 42 * actions.length + 10;
    const w = 200;
    const up = window.innerHeight - b.bottom < h + 12 && b.top > h + 12;
    const vertical: CSSProperties = up ? { top: 'auto', bottom: window.innerHeight - b.top + 6 } : { top: b.bottom + 6, bottom: 'auto' };
    const horizontal: CSSProperties = b.right - w < 8 ? { left: b.left, right: 'auto' } : { left: 'auto', right: window.innerWidth - b.right };
    return { position: 'fixed', ...vertical, ...horizontal };
  };
  return (
    <div className="more-wrap" ref={box}>
      <button type="button" className="icon-btn" onClick={(e) => {
        setPos(place(e.currentTarget.getBoundingClientRect()));
        setOpen((o) => !o);
      }} aria-haspopup="menu" aria-expanded={open} aria-label="More actions" title="More"><Icon name="more" size={16} /></button>
      {open ? (
        <div className="more-menu" role="menu" style={pos}>
          {actions.map((a) => (
            <button key={a.id} type="button" role="menuitem" className={a.danger ? 'danger' : ''} onClick={() => { setOpen(false); a.run(); }}>
              <Icon name={a.icon} size={15} />{a.label}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

/** Pick a chat to forward a message to. The text is sent; files stay in the original chat. */
export function ForwardModal({ m, onClose, onDone }: { m: Message; onClose(): void; onDone?(msg: string): void }) {
  const chat = useChat();
  const { me, people } = useAuth();
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => input.current?.focus(), []);
  const meId = me?.id ?? '';
  const author = people.find((p) => p.id === m.authorId)?.fullName ?? 'someone';
  const list = useMemo(
    () => chat.conversations
      .map((c) => ({ c, title: `${c.kind === 'channel' ? '#' : ''}${conversationTitle(c, meId, people)}` }))
      .filter(({ title }) => title.toLowerCase().includes(q.trim().toLowerCase()))
      .sort((a, b) => a.title.localeCompare(b.title)),
    [chat.conversations, q, meId, people],
  );
  const files = m.files.map((f) => f.name);
  const body = [`↪ Forwarded from ${author}`, m.body, files.length ? `📎 ${files.join(', ')} (open the original chat for the file)` : ''].filter(Boolean).join('\n');

  async function send(c: Conversation) {
    setBusy(c.id);
    try {
      await chat.send(body, null, [], c.id);
      onDone?.('Forwarded');
      onClose();
    } catch {
      setBusy(null); // error toast shown
    }
  }

  return (
    <div className="overlay" role="presentation" onMouseDown={(e) => e.target === e.currentTarget && onClose()} onKeyDown={(e) => e.key === 'Escape' && onClose()}>
      <div className="modal fwd-modal" role="dialog" aria-modal="true" aria-label="Forward message">
        <div className="fwd-head"><b>Forward to…</b><button type="button" className="icon-btn" onClick={onClose} aria-label="Close"><Icon name="x" /></button></div>
        <label className="search-in"><Icon name="search" size={16} /><input ref={input} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search chats" aria-label="Search chats" /></label>
        <div className="fwd-list">
          {list.map(({ c, title }) => (
            <button key={c.id} type="button" className="np-item" disabled={!!busy} onClick={() => void send(c)}>
              <span className="fwd-ic"><Icon name={c.kind === 'dm' ? 'user' : c.kind === 'group' ? 'users' : 'hash'} size={16} /></span>
              <span className="hmain"><b>{title}</b></span>
              {busy === c.id ? <small>Sending…</small> : <Icon name="send" size={15} />}
            </button>
          ))}
          {!list.length ? <p className="muted pad">No chats match.</p> : null}
        </div>
      </div>
    </div>
  );
}

/** A short note at the bottom of the screen ("Link copied"). */
export function useFlash() {
  const [msg, setMsg] = useState<string | null>(null);
  useEffect(() => {
    if (!msg) return;
    const t = setTimeout(() => setMsg(null), 1800);
    return () => clearTimeout(t);
  }, [msg]);
  const node = msg ? <div className="flash" role="status">{msg}</div> : null;
  return { flash: setMsg, node };
}
