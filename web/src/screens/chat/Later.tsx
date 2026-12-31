import { useMemo, useState, type FormEvent } from 'react';
import { useAuth } from '../../lib/auth';
import { useChat } from '../../lib/chat';
import { conversationTitle, messagePreview, plural, preview } from '../../lib/chatRules';
import { useNow } from '../../lib/calls';
import { useLater } from '../../lib/later';
import { meetingWhen } from '../../lib/meetings';
import type { Message, ScheduledMessage } from '../../lib/types';
import { dateInput, quickTimes, timeInput } from '../../lib/when';
import { Icon } from '../../ui/Icon';
import { Modal } from './Groups';

/** NEW (asked for): send a message later, save a message, and get reminded about it. */

/** Pick a time: a few quick choices, or any date and time. */
function PickTime({ title, note, action, onPick, onClose, extra }: {
  title: string; note: string; action: string; extra?: React.ReactNode; onClose(): void;
  /** Resolves to an error to show, or null when it worked. */
  onPick(at: Date): Promise<string | null>;
}) {
  const quick = useMemo(() => quickTimes(), []);
  const [date, setDate] = useState(dateInput(quick[0].at));
  const [time, setTime] = useState(timeInput(quick[0].at));
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const pick = async (at: Date) => {
    if (Number.isNaN(at.getTime())) return setErr('Pick a date and time.');
    if (at.getTime() <= Date.now()) return setErr('Pick a time in the future.');
    setBusy(true);
    setErr(await onPick(at));
    setBusy(false);
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void pick(new Date(`${date}T${time}`));
  };
  return (
    <Modal label={title} onClose={onClose} className="when-modal">
      <form onSubmit={submit} noValidate>
        <div className="fwd-head"><b>{title}</b><button type="button" className="icon-btn" onClick={onClose} aria-label="Close"><Icon name="x" /></button></div>
        <p className="when-note">{note}</p>
        <div className="when-quick">
          {quick.map((q) => (
            <button key={q.label} type="button" disabled={busy} onClick={() => void pick(q.at)}><b>{q.label}</b><small>{meetingWhen(q.at.toISOString())}</small></button>
          ))}
        </div>
        <div className="field-row">
          <div className="field"><label className="flabel" htmlFor="when-date">Or on</label><div className="inp"><input id="when-date" type="date" value={date} min={dateInput(new Date())} onChange={(e) => { setDate(e.target.value); setErr(null); }} /></div></div>
          <div className="field"><label className="flabel" htmlFor="when-time">At</label><div className="inp"><input id="when-time" type="time" value={time} onChange={(e) => { setTime(e.target.value); setErr(null); }} /></div></div>
        </div>
        {err ? <p className="form-err" role="alert">{err}</p> : null}
        <div className="when-foot">{extra}<button type="submit" className="btn btn-primary" disabled={busy}>{action}</button></div>
      </form>
    </Modal>
  );
}

export function SendLaterModal({ conversationId, body, onClose, onDone }: { conversationId: string; body: string; onClose(): void; onDone(msg: string): void }) {
  const later = useLater();
  return (
    <PickTime title="Send later" note={`“${preview(body)}”`} action="Schedule message" onClose={onClose}
      onPick={async (at) => {
        const problem = await later.sendLater(conversationId, body, at);
        if (!problem) onDone(`Will be sent ${meetingWhen(at.toISOString())}`);
        return problem;
      }} />
  );
}

export function RemindModal({ m, onClose, onDone }: { m: Message; onClose(): void; onDone(msg: string): void }) {
  const later = useLater();
  const has = later.saved.find((x) => x.message.id === m.id)?.remindAt;
  const set = async (at: Date | null, said: string) => {
    if (!(await later.save(m.id, at))) return later.error ?? 'That didn’t work. Try again.';
    onDone(said);
    onClose();
    return null;
  };
  return (
    <PickTime title="Remind me" note={`About “${messagePreview(m)}”. Only you see this.`} action="Set reminder" onClose={onClose}
      extra={has ? <button type="button" className="btn btn-ghost" onClick={() => void set(null, 'Reminder removed')}>Remove reminder</button> : null}
      onPick={(at) => set(at, `Reminder set for ${meetingWhen(at.toISOString())}`)} />
  );
}

/** Above the message box: what you have waiting to be sent in this chat. */
export function WaitingHere({ conversationId }: { conversationId: string }) {
  const [open, setOpen] = useState(false);
  const list = useLater().scheduled.filter((x) => x.conversationId === conversationId);
  if (!list.length) return null;
  const failed = list.some((x) => x.error);
  return (
    <>
      <button type="button" className={`waiting ${failed ? 'bad' : ''}`} onClick={() => setOpen(true)}>
        <Icon name={failed ? 'alert' : 'clock'} size={14} />
        {failed ? 'A message could not be sent' : list.length === 1 ? `Message waiting: ${meetingWhen(list[0].sendAt)}` : `${list.length} messages waiting`}
      </button>
      {open ? <SavedModal first="scheduled" onClose={() => setOpen(false)} /> : null}
    </>
  );
}

function useDue() {
  const now = useNow(30_000);
  const { saved, scheduled } = useLater();
  return { due: saved.filter((x) => x.remindAt && new Date(x.remindAt).getTime() <= now).length, waiting: scheduled.length, saved: saved.length };
}

/** Desktop: the "Saved and scheduled" line in the sidebar. */
export function SavedRow({ onOpenMessage }: { onOpenMessage(conversationId: string, messageId: string): void }) {
  const [open, setOpen] = useState(false);
  const { due } = useDue();
  return (
    <>
      <button type="button" className="ch saved-row" onClick={() => setOpen(true)} aria-label={`Saved and scheduled messages${due ? `, ${plural(due, 'reminder')}` : ''}`}>
        <Icon name="bookmark" />Saved and scheduled{due ? <span className="badge">{due}</span> : null}
      </button>
      {open ? <SavedModal onClose={() => setOpen(false)} onOpenMessage={onOpenMessage} /> : null}
    </>
  );
}

/** Phones: the same, as a round button at the top of the chats. */
export function SavedButton({ onOpenMessage }: { onOpenMessage(conversationId: string, messageId: string): void }) {
  const [open, setOpen] = useState(false);
  const { due } = useDue();
  return (
    <>
      <button type="button" className="round saved-round" onClick={() => setOpen(true)} aria-label={`Saved and scheduled messages${due ? `, ${plural(due, 'reminder')}` : ''}`}><Icon name="bookmark" />{due ? <span className="badge">{due}</span> : null}</button>
      {open ? <SavedModal onClose={() => setOpen(false)} onOpenMessage={onOpenMessage} /> : null}
    </>
  );
}

function SavedModal({ first = 'saved', onClose, onOpenMessage }: { first?: 'saved' | 'scheduled'; onClose(): void; onOpenMessage?(conversationId: string, messageId: string): void }) {
  const later = useLater();
  const chat = useChat();
  const { me, people } = useAuth();
  const now = useNow(30_000);
  const [tab, setTab] = useState(first);
  const [reminding, setReminding] = useState<Message | null>(null);
  const meId = me?.id ?? '';
  const where = (id: string) => {
    const c = chat.conversations.find((x) => x.id === id);
    return c ? (c.kind === 'channel' ? '#' : '') + conversationTitle(c, meId, people) : '';
  };
  const who = (id: string) => (id === meId ? 'You' : people.find((p) => p.id === id)?.fullName ?? 'Former member');
  const go = (cid: string, mid: string) => {
    onClose();
    if (onOpenMessage) onOpenMessage(cid, mid);
    else chat.open(cid, mid);
  };
  const again = async (x: ScheduledMessage) => {
    // Posts it now; the waiting copy goes only once that worked.
    try {
      await chat.send(x.body, null, [], x.conversationId);
      await later.cancelScheduled(x.id);
    } catch {
      /* the chat shows why */
    }
  };
  if (reminding) return <RemindModal m={reminding} onClose={() => setReminding(null)} onDone={() => {}} />;
  return (
    <Modal label="Saved and scheduled" onClose={onClose} className="fwd-modal saved-modal">
      <div className="fwd-head"><b>Saved and scheduled</b><button type="button" className="icon-btn" onClick={onClose} aria-label="Close"><Icon name="x" /></button></div>
      <div className="saved-tabs" role="tablist">
        <button type="button" role="tab" aria-selected={tab === 'saved'} className={tab === 'saved' ? 'on' : ''} onClick={() => setTab('saved')}>Saved{later.saved.length ? ` · ${later.saved.length}` : ''}</button>
        <button type="button" role="tab" aria-selected={tab === 'scheduled'} className={tab === 'scheduled' ? 'on' : ''} onClick={() => setTab('scheduled')}>Sending later{later.scheduled.length ? ` · ${later.scheduled.length}` : ''}</button>
      </div>
      {later.error ? <p className="form-err" role="alert">{later.error}</p> : null}
      <div className="saved-list">
        {tab === 'saved' ? later.saved.map(({ message: m, remindAt }) => {
          const due = !!remindAt && new Date(remindAt).getTime() <= now;
          return (
            <div className="saved-item" key={m.id}>
              <button type="button" className="saved-open" onClick={() => go(m.conversationId, m.id)}>
                <small>{who(m.authorId)} · {where(m.conversationId)}</small>
                <span>{messagePreview(m)}</span>
                {remindAt ? <small className={due ? 'due' : ''}><Icon name="clock" size={12} /> {due ? 'Reminder: ' : 'Reminds you '}{meetingWhen(remindAt)}</small> : null}
              </button>
              <button type="button" className="icon-btn" onClick={() => setReminding(m)} aria-label={remindAt ? 'Change reminder' : 'Remind me'} title={remindAt ? 'Change reminder' : 'Remind me'}><Icon name="clock" size={16} /></button>
              <button type="button" className="icon-btn" onClick={() => void later.unsave(m.id)} aria-label="Remove from saved" title="Remove from saved"><Icon name="check" size={16} /></button>
            </div>
          );
        }) : later.scheduled.map((x) => (
          <div className="saved-item" key={x.id}>
            <div className="saved-open">
              <small>To {where(x.conversationId)} · {x.error ? 'not sent' : meetingWhen(x.sendAt)}</small>
              <span>{preview(x.body)}</span>
              {x.error ? <small className="due">{x.error}</small> : null}
            </div>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => void again(x)}>{x.error ? 'Try again' : 'Send now'}</button>
            <button type="button" className="icon-btn" onClick={() => void later.cancelScheduled(x.id)} aria-label="Delete this waiting message" title="Delete"><Icon name="trash" size={16} /></button>
          </div>
        ))}
        {tab === 'saved' && !later.saved.length ? <p className="muted pad">Nothing saved yet. Open a message’s menu and choose “Save for later” or “Remind me”.</p> : null}
        {tab === 'scheduled' && !later.scheduled.length ? <p className="muted pad">Nothing waiting. Write a message, then press the clock next to Send.</p> : null}
      </div>
    </Modal>
  );
}
