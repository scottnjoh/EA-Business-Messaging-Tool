import { useState } from 'react';
import { useAuth } from '../../lib/auth';
import { useChat } from '../../lib/chat';
import { QUICK_EMOJI, relative, timeLabel } from '../../lib/chatRules';
import type { Message, Profile } from '../../lib/types';
import { Avatar } from '../../ui/Avatar';
import { Icon } from '../../ui/Icon';
import { RichText } from '../../ui/RichText';
import { Attachments } from './Files';
import { Composer } from './Composer';
import { RemindModal } from './Later';
import { ForwardModal, MoreMenu, useFlash, useMessageActions } from './MessageActions';

/** One message in the design's ".msg" style, with hover actions (react, reply, edit, delete). */
export function MessageItem({
  m,
  replies = [],
  inThread = false,
  highlight = false,
  seenBy = [],
}: {
  m: Message;
  replies?: Message[];
  inThread?: boolean;
  highlight?: boolean;
  /** People who have read up to this message (shown under your latest message). */
  seenBy?: Profile[];
}) {
  const { me, people } = useAuth();
  const chat = useChat();
  const [editing, setEditing] = useState(false);
  const [picker, setPicker] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [forwarding, setForwarding] = useState(false);
  const [reminding, setReminding] = useState(false);
  const { flash, node: flashNode } = useFlash();
  const author = people.find((p) => p.id === m.authorId);
  const mine = m.authorId === me?.id;
  const names = people.map((p) => p.fullName);
  const deleted = !!m.deletedAt;
  const reactions = Object.entries(m.reactions).filter(([, us]) => us.length > 0);

  const fallback = { fullName: 'Former member', color: 6, avatarUrl: null };
  const conv = chat.conversations.find((c) => c.id === m.conversationId);
  const actions = useMessageActions(m, conv, {
    onEdit: mine ? () => setEditing(true) : undefined,
    onDelete: () => setConfirmDelete(true),
    onForward: () => setForwarding(true),
    onRemind: () => setReminding(true),
    onDone: flash,
  });

  return (
    <article className={`msg ${mine ? 'mine' : 'theirs'} ${highlight ? 'hl' : ''} ${deleted ? 'deleted' : ''}`} id={`msg-${m.id}`} aria-label={`${author?.fullName ?? 'Someone'} at ${timeLabel(m.createdAt)}`}>
      <Avatar person={author ?? fallback} size={38} radius={12} />
      <div className="mbody">
        <div className="who">
          <b>{author?.fullName ?? fallback.fullName}</b>
          {author?.title && !inThread ? <em>{author.title}</em> : null}
          <span><time dateTime={m.createdAt}>{timeLabel(m.createdAt)}</time>{m.editedAt && !deleted ? ' · edited' : ''}</span>
        </div>
        {deleted ? (
          <p className="gone"><Icon name="x" size={13} /> This message was deleted.</p>
        ) : editing ? (
          <div className="edit-box">
            <Composer
              compact
              autoFocus
              initial={m.body}
              placeholder="Edit message"
              submitLabel="Save edit"
              onCancel={() => setEditing(false)}
              onSend={async (t) => {
                await chat.edit(m.id, t);
                setEditing(false);
              }}
            />
          </div>
        ) : m.body ? (
          <p><RichText text={m.body} names={names} /></p>
        ) : null}
        {!deleted ? <Attachments files={m.files} /> : null}
        {reactions.length && !deleted ? (
          <div className="react">
            {reactions.map(([emoji, users]) => {
              const who = users.map((u) => people.find((p) => p.id === u)?.fullName.split(' ')[0] ?? 'Someone').join(', ');
              const on = !!me && users.includes(me.id);
              return (
                <button key={emoji} type="button" className={on ? 'mine' : ''} onClick={() => void chat.react(m.id, emoji)} aria-pressed={on} title={who} aria-label={`${emoji} ${users.length}, from ${who}`}>
                  {emoji} {users.length}
                </button>
              );
            })}
            <button type="button" onClick={() => setPicker((p) => !p)} aria-label="Add reaction"><Icon name="smile" size={13} /></button>
          </div>
        ) : null}
        {!inThread && replies.length ? (
          <button type="button" className="thread" onClick={() => chat.openThread(m.id)}>
            <span className="stack">
              {[...new Set(replies.map((r) => r.authorId))].slice(0, 3).map((uid) => {
                const p = people.find((x) => x.id === uid);
                return p ? <Avatar key={uid} person={p} size={20} radius={6} /> : null;
              })}
            </span>
            {replies.length} {replies.length === 1 ? 'reply' : 'replies'} <span>Last reply {relative(replies[replies.length - 1].createdAt)}</span>
          </button>
        ) : null}
        {seenBy.length ? (
          <div className="seen" aria-label={`Seen by ${seenBy.map((p) => p.fullName).join(', ')}`}>
            <Icon name="check" size={12} /><Icon name="check" size={12} /> Seen{seenBy.length > 1 || !inThread ? ` by ${seenBy.length === 1 ? seenBy[0].fullName.split(' ')[0] : seenBy.length}` : ''}
          </div>
        ) : null}
        {picker ? (
          <div className="emoji-pop inline" role="menu" aria-label="Pick a reaction">
            {QUICK_EMOJI.map((em) => (
              <button key={em} type="button" role="menuitem" onClick={() => { void chat.react(m.id, em); setPicker(false); }}>{em}</button>
            ))}
          </div>
        ) : null}
        {confirmDelete ? (
          <div className="confirm" role="alertdialog" aria-label="Delete message?">
            Delete this message for everyone?
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setConfirmDelete(false)}>Cancel</button>
            <button type="button" className="btn btn-danger btn-sm" onClick={() => { void chat.remove(m.id); setConfirmDelete(false); }}>Delete</button>
          </div>
        ) : null}
        {/* On the bubble's top corner, so it's next to the message it acts on. */}
        {!deleted && !editing ? (
          <div className="mactions" role="toolbar" aria-label="Message actions">
            <button type="button" className="icon-btn" onClick={() => setPicker((p) => !p)} aria-label="Add reaction" title="React"><Icon name="smile" size={16} /></button>
            {!inThread ? <button type="button" className="icon-btn" onClick={() => chat.openThread(m.id)} aria-label="Reply in thread" title="Reply in thread"><Icon name="reply" size={16} /></button> : null}
            <MoreMenu actions={actions} />
          </div>
        ) : null}
      </div>
      {forwarding ? <ForwardModal m={m} onClose={() => setForwarding(false)} onDone={flash} /> : null}
      {reminding ? <RemindModal m={m} onClose={() => setReminding(false)} onDone={flash} /> : null}
      {flashNode}
    </article>
  );
}
