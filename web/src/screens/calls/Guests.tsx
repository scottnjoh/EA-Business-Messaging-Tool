import { useState } from 'react';
import { appUrl } from '../../lib/appUrl';
import { colorFromId } from '../../lib/avatar';
import { useCalls } from '../../lib/calls';
import { errText } from '../../lib/format';
import type { CallGuest, CallPerson, GuestTarget } from '../../lib/types';
import { Avatar } from '../../ui/Avatar';
import { Icon } from '../../ui/Icon';

/** What members see of guests: people who join a call by link, without an account. */

export const guestPerson = (g: CallGuest): CallPerson => ({ id: g.id, fullName: g.name, color: colorFromId(g.id), avatarUrl: null, guest: true });

/** With the optional LiveKit service, calls don't go through the connection guests use. */
const NO_GUESTS = import.meta.env.VITE_CALL_MEDIA === 'livekit';

/** Makes and copies the link that lets someone without an account ask to join. */
export function GuestLink({ target }: { target: GuestTarget }) {
  const calls = useCalls();
  const [link, setLink] = useState('');
  const [copied, setCopied] = useState(false);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  if (NO_GUESTS) return null;

  const copy = async () => {
    setErr('');
    setBusy(true);
    try {
      const url = link || `${appUrl()}#/call/${await calls.guestLink(target)}`;
      setLink(url);
      // If the browser refuses, the link is there to copy by hand.
      await navigator.clipboard?.writeText(url).then(() => setCopied(true), () => {});
    } catch (e) {
      setErr(errText(e));
    }
    setBusy(false);
  };
  const stop = async () => {
    if (!window.confirm('Stop this link? Nobody new can use it. Guests who are already in the call stay.')) return;
    await calls.stopGuestLink(target);
    setLink('');
    setCopied(false);
  };
  return (
    <div className="glink">
      <h5><Icon name="globe" size={14} />Guest link</h5>
      <p className="hint">For people without an EA Meet account. {'callId' in target ? 'It works until this call ends.' : 'It works from an hour before the meeting.'} They wait until someone in the call lets them in, and they can’t see your chats or files.</p>
      {link ? <input className="glink-url" readOnly value={link} aria-label="Guest link" onFocus={(e) => e.target.select()} /> : null}
      <div className="glink-a">
        <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => void copy()}><Icon name={copied ? 'check' : 'copy'} size={14} />{copied ? 'Copied' : 'Copy guest link'}</button>
        {link ? <button type="button" className="link-btn" onClick={() => void stop()}>Stop this link</button> : null}
      </div>
      <span className="sr-only" role="status">{copied ? 'Guest link copied.' : ''}</span>
      {err ? <p className="form-err" role="alert">{err}</p> : null}
    </div>
  );
}

/** Next to "Guest" on their tile. */
export function RemoveGuest({ guest }: { guest: CallPerson }) {
  const calls = useCalls();
  return (
    <>
      {' · '}
      <button type="button" className="link-btn guest-x" aria-label={`Remove ${guest.fullName} from the call`}
        onClick={() => { if (window.confirm(`Remove ${guest.fullName} from the call?`)) void calls.removeGuest(guest.id); }}>Remove</button>
    </>
  );
}

/** Guests waiting to be let in to the call you're in, wherever you are in the app. */
export function GuestRequests() {
  const calls = useCalls();
  const [busy, setBusy] = useState<string | null>(null);
  const waiting = calls.currentCall?.guests?.filter((g) => g.state === 'waiting') ?? [];
  if (!waiting.length) return null;
  const answer = async (g: CallGuest, letIn: boolean) => {
    setBusy(g.id);
    await calls.answerGuest(g.id, letIn);
    setBusy(null);
  };
  return (
    <section className="ringcard guest-ask" role="alert" aria-label="Guests waiting to join">
      {waiting.map((g) => (
        <div className="guest-ask-r" key={g.id}>
          <Avatar person={guestPerson(g)} size={40} />
          <div className="guest-ask-n"><b>{g.name}</b><small>Guest · wants to join the call</small></div>
          <button type="button" className="btn btn-ghost btn-sm" disabled={busy === g.id} aria-label={`Refuse ${g.name}`} onClick={() => void answer(g, false)}>Refuse</button>
          <button type="button" className="btn btn-ok btn-sm" disabled={busy === g.id} aria-label={`Let ${g.name} in`} onClick={() => void answer(g, true)}>Let in</button>
        </div>
      ))}
      <small className="guest-ask-note">Guests type their own name. Let in only people you’re expecting.</small>
    </section>
  );
}
