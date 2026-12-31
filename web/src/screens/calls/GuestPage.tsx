import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router-dom';
import { backend } from '../../lib/backend';
import { useCallSounds } from '../../lib/callSounds';
import { callClock, mediaControls, useNow } from '../../lib/calls';
import { plural } from '../../lib/chatRules';
import { errText } from '../../lib/format';
import { meetingWhen } from '../../lib/meetings';
import { getPrefs } from '../../lib/prefs';
import { reportProblem } from '../../lib/problems';
import { linkIsDead } from '../../lib/serverGuests';
import { allowSounds, play } from '../../lib/sounds';
import type { CallPerson, GuestLook, GuestStatus, GuestVisit, MediaSession, MediaState } from '../../lib/types';
import { Icon } from '../../ui/Icon';
import { AuthLayout, Field } from '../AuthLayout';
import { ReportProblem } from '../ReportProblem';
import { LegalLine } from '../site/Legal';
import { CallNotices, CallTiles, HandsUp, MediaButtons, PeopleRow, QUALITY, ReportButton, SharedScreen } from './CallParts';
import { FloatButton, FloatingCall } from './FloatingCall';

/** Joining a call by link, without an account: type a name, wait to be let in, and talk. */

const OVER: Record<string, [string, string]> = {
  refused: ['You weren’t let in', 'Someone in the call didn’t accept your request. If that’s a mistake, contact the person who invited you.'],
  removed: ['You were removed from the call', 'Someone in the call removed you.'],
  ended: ['The call has ended', 'Thank you for joining. You can close this page.'],
  left: ['You left the call', 'You can close this page, or ask to join again.'],
};

export function GuestPage() {
  const { token = '' } = useParams();
  // A different link opened in the same tab starts afresh.
  return <Visit key={token} token={token} />;
}

function Visit({ token }: { token: string }) {
  const [visit, setVisit] = useState<GuestVisit | null>(() => backend.guests.resume(token));
  const [status, setStatus] = useState<GuestStatus | null>(null);
  const state = status?.state ?? 'waiting';

  useEffect(allowSounds, []);
  const wasIn = useRef(false);
  useEffect(() => {
    if (wasIn.current && state !== 'in' && getPrefs().callSounds) play('hangup', { inCall: true });
    wasIn.current = state === 'in';
  }, [state]);

  // Follow what happens to the request, and to the call.
  useEffect(() => {
    if (!visit) return;
    let on = true;
    const check = () => visit.status().then((s) => on && setStatus(s), (e) => {
      // The pass no longer works: the call it was for is long over.
      if (on && linkIsDead(e)) { setVisit(null); setStatus(null); }
    });
    void check();
    const off = visit.onChange(() => void check());
    const t = window.setInterval(() => void check(), 15_000);
    return () => { on = false; off(); window.clearInterval(t); };
  }, [visit]);

  const leave = async () => {
    setStatus((s) => (s ? { ...s, state: 'left' } : null));
    await visit?.leave();
  };
  const again = () => { void visit?.leave(); setVisit(null); setStatus(null); };

  if (!visit) return <AskToJoin token={token} onAsked={setVisit} />;
  const report = <ReportProblem send={(r) => visit.reportProblem(r)} />;
  if (state === 'in') return <><GuestCall visit={visit} status={status!} onLeave={() => void leave()} />{report}</>;
  if (state === 'waiting') {
    return (
      <AuthLayout>
        <h2>Asking to join…</h2>
        <p role="status">The people in the call can see that <b>{visit.name}</b> is waiting. You’ll go in as soon as someone lets you in, so keep this page open.</p>
        <p className="guest-wait"><span className="wave" aria-hidden="true"><i /><i /><i /><i /><i /></span>Waiting</p>
        <button type="button" className="btn btn-ghost btn-block" onClick={again}>Cancel</button>
      </AuthLayout>
    );
  }
  const [title, text] = OVER[state];
  return (
    <AuthLayout>
      <h2>{title}</h2>
      <p role="status">{text}</p>
      {state === 'left' ? <button type="button" className="btn btn-primary btn-block" onClick={again}>Join again</button> : null}
      <button type="button" className="btn btn-ghost btn-block" style={{ marginTop: 10 }} onClick={() => reportProblem({ topic: 'call' })}>Report a problem</button>
      <Link to="/home" className="btn btn-ghost btn-block" style={{ marginTop: 10 }}>What is EA Meet?</Link>
      {report}
    </AuthLayout>
  );
}

function AskToJoin({ token, onAsked }: { token: string; onAsked(v: GuestVisit): void }) {
  const [look, setLook] = useState<GuestLook | null>(null);
  const [dead, setDead] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const check = useCallback(() => backend.guests.look(token).then((l) => { setLook(l); setDead(null); }, (e) => {
    setLook((l) => { if (!l || linkIsDead(e)) setDead(errText(e)); return linkIsDead(e) ? null : l; });
  }), [token]);
  useEffect(() => {
    void check();
    const t = window.setInterval(() => void check(), 10_000);
    return () => window.clearInterval(t);
  }, [check]);

  const ask = async (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return setErr('Type your name first.');
    setBusy(true);
    setErr(null);
    try {
      onAsked(await backend.guests.ask(token, name.trim()));
    } catch (x) {
      setErr(errText(x));
      setBusy(false);
      void check();
    }
  };

  if (!look) {
    return (
      <AuthLayout>
        <h2>{dead ? 'This link can’t be used' : 'Opening the call…'}</h2>
        {dead ? <p className="form-err" role="alert">{dead}</p> : null}
        <Link to="/app" className="btn btn-ghost btn-block" style={{ marginTop: 10 }}>Open EA Meet</Link>
      </AuthLayout>
    );
  }
  return (
    <AuthLayout>
      <h2>{look.meeting ? look.meeting.title : 'Join the call'}</h2>
      <p>{look.inviter} from {look.workspace} invites you to {look.meeting ? <>a meeting: <b>{meetingWhen(look.meeting.startsAt)}</b>.</> : 'a call.'} You don’t need an account.</p>
      <form onSubmit={(e) => void ask(e)}>
        <Field id="guest-name" label="Your name" icon="user" value={name} onChange={setName} autoComplete="name" autoFocus error={err} />
        <button type="submit" className="btn btn-primary btn-block" disabled={busy || !look.live}>{look.live ? 'Ask to join' : 'Not started yet'}</button>
      </form>
      {look.live ? <p className="hint">Someone in the call will let you in. Your browser then asks to use your microphone.</p>
        : <p className="hint" role="status">The call hasn’t started. Keep this page open: the button works as soon as it does.</p>}
      <LegalLine />
      <p className="hint guest-note">Already have an account with {look.workspace}? <Link to="/app">Open EA Meet</Link> and join from there.</p>
    </AuthLayout>
  );
}

function GuestCall({ visit, status, onLeave }: { visit: GuestVisit; status: GuestStatus; onLeave(): void }) {
  const session = useRef<MediaSession | null>(null);
  const [media, setMedia] = useState<MediaState | null>(null);
  const [muted, setMuted] = useState(false);
  const [speaker, setSpeaker] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const [tries, setTries] = useState(0);
  const now = useNow();

  useEffect(() => {
    let on = true;
    // Started a moment later, so that a screen shown and dropped at once never connects:
    // its hanging up would take the next connection out of the call too.
    const t = window.setTimeout(() => void visit.connect().then((s) => {
      if (!on) return s.disconnect();
      session.current = s;
      setMedia(s.state());
      s.onChange((m) => on && setMedia(m));
    }, (e) => on && setErr(errText(e))));
    return () => {
      on = false;
      window.clearTimeout(t);
      session.current?.disconnect();
      session.current = null;
    };
  }, [visit, tries]);

  useCallSounds({ callId: visit.id, meId: visit.id, media, muted, speaker, calling: false });

  // Someone who just left is still on screen for a moment: keep their name.
  const known = useRef(new Map<string, CallPerson>());
  status.people.forEach((p) => known.current.set(p.id, p));
  const person = (id: string) => known.current.get(id);
  const on = mediaControls({ session, media, me: visit.id, muted, setMuted, speaker, setSpeaker, fail: (e) => setErr(errText(e)) });
  const tiles = (media?.participants ?? []).map((p) => (p.userId === visit.id ? { ...p, muted } : p)).sort((a, b) => Number(a.userId === visit.id) - Number(b.userId === visit.id));
  const hands = tiles.filter((t) => t.hand).sort((a, b) => a.hand! - b.hand!).map((t) => t.userId);
  const quality = media?.quality ?? 'connecting';
  const clock = <span className="chip rec" role="timer" aria-label="Call length">{status.startedAt ? callClock(status.startedAt, now) : '0:00'}</span>;
  return (
    <div className="guest-call">
      <FloatingCall on={on} tiles={tiles} meId={visit.id} person={person} title="EA Meet call" startedAt={status.startedAt} onEnd={onLeave} />
      <main className="stage" aria-label="Call">
        {media?.screen ? (
          <>
            <PeopleRow tiles={tiles} meId={visit.id} person={person} hands={hands} presenter={media.screen.userId}>{clock}<ReportButton on={on} /><FloatButton /></PeopleRow>
            <SharedScreen on={on} meId={visit.id} people={[...known.current.values()]} />
          </>
        ) : (
          <>
            <div className="stage-h">
              <div>
                <h3>EA Meet call</h3>
                <small>{tiles.some((t) => t.video) ? 'Video call' : 'Audio call'} · {plural(tiles.length, 'person')} in the call</small>
              </div>
              {clock}
              <span className={`chip q-${quality}`} role="status">{QUALITY[quality]}</span>
              <div style={{ flex: 1 }} />
              <ReportButton on={on} />
              <FloatButton />
            </div>
            {media?.micError ? <p className="call-warn" role="alert"><Icon name="micoff" size={15} />{media.micError}</p> : null}
            <CallNotices on={on} nameOf={(id) => person(id)?.fullName} />
            {err ? (
              <p className="call-warn" role="alert"><span>{err}</span>
                {media ? <button type="button" className="link-btn" onClick={() => setErr(null)}>OK</button>
                  : <button type="button" className="link-btn" onClick={() => { setErr(null); setTries(tries + 1); }}>Try again</button>}
              </p>
            ) : null}
            <CallTiles on={on} tiles={tiles} meId={visit.id} person={person} hands={hands} roleOf={(t) => (t.userId === visit.id ? 'You' : person(t.userId)?.guest ? 'Guest' : '')} />
          </>
        )}
        <HandsUp tiles={tiles} hands={hands} name={(id) => (id === visit.id ? 'You' : (person(id)?.fullName ?? 'Someone'))} />
        <div className="controls" role="toolbar" aria-label="Call controls">
          <MediaButtons on={on} canShare={status.allowScreenShare} />
          <button type="button" className="cb end" onClick={onLeave}><span><Icon name="phoneoff" /></span>Leave</button>
        </div>
      </main>
    </div>
  );
}
