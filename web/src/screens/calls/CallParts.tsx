import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { MediaControls } from '../../lib/calls';
import { REACTIONS } from '../../lib/p2pCalls';
import { canBlur } from '../../lib/camera';
import { usePrefs } from '../../lib/prefs';
import { lastCall } from '../../lib/callLine';
import { iphoneApp } from '../../lib/phoneCall';
import { reportProblem } from '../../lib/problems';
import { canShareScreen } from '../../lib/screenShare';
import type { CallPerson, ConnectionQuality, LiveParticipant, ScreenShare } from '../../lib/types';
import { Avatar } from '../../ui/Avatar';
import { Icon } from '../../ui/Icon';
import { Modal } from '../chat/Groups';

/** The pieces of a call screen that members (Calls.tsx) and guests (GuestCall.tsx) share. */

/** The design's sound-wave marker next to whoever is speaking. */
export function Wave() {
  return <span className="wave" aria-hidden="true"><i /><i /><i /><i /><i /></span>;
}

export const QUALITY: Record<ConnectionQuality, string> = {
  connecting: 'Connecting…',
  excellent: 'Excellent connection',
  good: 'Good connection',
  poor: 'Poor connection',
  lost: 'Reconnecting…',
};

/** A raised hand (numbered when several are up) and a passing reaction, on someone's tile. */
export function Signs({ id, hands, reaction }: { id: string; hands: string[]; reaction?: string | null }) {
  const n = hands.indexOf(id);
  return (
    <>
      {n >= 0 ? <span className="hand" aria-hidden="true">✋{hands.length > 1 ? <i>{n + 1}</i> : null}</span> : null}
      {reaction ? <span className="call-react" aria-hidden="true">{reaction}</span> : null}
    </>
  );
}

/** Says raised hands and reactions to screen readers, and lists the hands when screens are shared. */
export function HandsUp({ tiles, hands, name }: { tiles: { userId: string; reaction?: string | null }[]; hands: string[]; name(id: string): string }) {
  const reacting = tiles.filter((t) => t.reaction);
  return (
    <p className={`hands ${hands.length ? '' : 'sr-only'}`} role="status">
      {hands.length ? <>✋ {hands.map(name).join(', ')}</> : null}
      <span className="sr-only">{hands.length ? ` ${hands.length === 1 ? 'has a hand' : 'have their hands'} up. ` : ''}{reacting.map((t) => `${name(t.userId)} reacted ${t.reaction}`).join('. ')}</span>
    </p>
  );
}

/** Raise your hand, or send a quick reaction. */
export function HandAndReact({ on: calls, phone = false }: { on: MediaControls; phone?: boolean }) {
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

/** Problems with the call's sound, said plainly. */
export function CallNotices({ on, nameOf }: { on: MediaControls; nameOf?(id: string): string | undefined }) {
  const m = on.media;
  const others = (on.recordingBy ?? []).map((id) => nameOf?.(id) ?? 'Someone');
  return (
    <>
      {on.recording ? (
        <p className="call-warn rec" role="status">
          <span className="rec-dot" aria-hidden="true" />
          <span>You are recording this call (sound only). Everyone in the call is told.</span>
          <button type="button" className="link-btn" onClick={on.toggleRecording}>Stop recording</button>
        </p>
      ) : others.length ? (
        <p className="call-warn rec" role="status">
          <span className="rec-dot" aria-hidden="true" />
          <span><b>{others.join(', ')}</b> {others.length > 1 ? 'are recording this call (sound only).' : 'is recording this call (sound only).'}</span>
        </p>
      ) : null}
      {m?.soundBlocked ? <p className="call-warn" role="alert"><Icon name="vol" size={15} />Your browser paused the sound. Tap or click anywhere to hear the call.</p> : null}
      {m?.linkError ? (
        <p className="call-warn" role="alert">
          <Icon name="phoneoff" size={15} />
          <span>{m.linkError}</span>
          <ReportCall details={on.details} />
        </p>
      ) : m?.quality === 'poor' || m?.videoPaused ? (
        <p className="call-warn slow" role="status">
          <Icon name="vol" size={15} />
          <span>{m.videoPaused ? 'The connection is slow. Video is paused to keep the sound clear, and comes back by itself.' : 'The connection is slow. If the sound breaks up, turn off the cameras or move closer to the Wi-Fi.'}</span>
          <ReportCall details={on.details} />
        </p>
      ) : null}
    </>
  );
}

/** In Settings: the last call on this device, to find out afterwards why it was bad. */
export function LastCallDetails() {
  const text = lastCall();
  if (!text) return null;
  return <p className="hint"><span>Was your last call bad?</span> <button type="button" className="link-btn" onClick={() => reportProblem({ topic: 'call' })}>Report a problem</button> <CopyDetails details={() => text} /></p>;
}

/** Always at hand in a call: EA Meet can't notice everything, such as a microphone nobody hears. */
export function ReportButton({ on }: { on: MediaControls }) {
  return <button type="button" className="chip chip-btn" onClick={() => reportProblem({ topic: 'call', call: on.details() })} aria-label="Report a problem" title="Report a problem"><Icon name="alert" size={13} /></button>;
}

/**
 * An iPhone turns off the microphone of an app on its home screen while another app is in
 * front. Nothing can be done about it from here, so the person is told once they are back.
 */
export function WasInBackground() {
  const [show, setShow] = useState(false);
  useEffect(() => {
    if (!iphoneApp()) return;
    let left = 0;
    const f = () => {
      if (document.hidden) left = Date.now();
      else if (left && Date.now() - left > 3000) setShow(true);
    };
    document.addEventListener('visibilitychange', f);
    return () => document.removeEventListener('visibilitychange', f);
  }, []);
  if (!show) return null;
  return (
    <p className="call-warn slow" role="status">
      <span>While EA Meet was in the background, the others couldn’t hear you: an iPhone turns off the microphone of an app on the home screen. To use other apps during a call, open EA Meet in Safari.</span>
      <button type="button" className="link-btn" onClick={() => setShow(false)}>OK</button>
    </p>
  );
}

/** Record the call's sound, or stop. Asks first, because everyone in the call is recorded. */
export function RecordButton({ on, phone = false }: { on: MediaControls; phone?: boolean }) {
  const [asking, setAsking] = useState(false);
  if (!on.canRecord) return null;
  const press = () => (on.recording ? on.toggleRecording() : setAsking(true));
  const label = on.recording ? 'Stop recording' : 'Record this call';
  return (
    <>
      {phone
        ? <button type="button" className={`round mcall-chat ${on.recording ? 'is-rec' : ''}`} onClick={press} aria-label={label} aria-pressed={!!on.recording}><Icon name={on.recording ? 'stop' : 'rec'} /></button>
        : <button type="button" className={`chip chip-btn rec-btn ${on.recording ? 'is-rec' : ''}`} onClick={press} aria-pressed={!!on.recording} aria-label={label} title={label}><Icon name={on.recording ? 'stop' : 'rec'} size={13} /> {on.recording ? 'Stop' : 'Record'}</button>}
      {asking ? createPortal(
        <Modal label="Record this call?" onClose={() => setAsking(false)} className="report">
          <div className="mh"><h3>Record this call?</h3></div>
          <div className="mb">
            <p>EA Meet records the <b>sound</b> of the call from now on, not the video. Everyone in the call sees that it is being recorded.</p>
            <p>When you stop, or when you leave, the recording is saved in the chat of this call. The members of that chat can listen to it.</p>
            <p className="hint">Keep EA Meet open until it says the recording is saved.</p>
          </div>
          <div className="mf">
            <button type="button" className="btn btn-ghost" onClick={() => setAsking(false)}>Cancel</button>
            <button type="button" className="btn btn-primary" onClick={() => { setAsking(false); on.toggleRecording(); }}><Icon name="rec" size={16} />Start recording</button>
          </div>
        </Modal>,
        document.body, // above the tiles of the call
      ) : null}
    </>
  );
}

function ReportCall({ details }: { details(): string }) {
  return <button type="button" className="link-btn" onClick={() => reportProblem({ topic: 'call', call: details() })}>Report a problem</button>;
}

/** Copies the call's connection details, for troubleshooting. */
function CopyDetails({ details }: { details(): string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className="link-btn"
      onClick={() => {
        const text = details();
        console.info('[call details]\n' + text);
        void navigator.clipboard?.writeText(text).then(() => setDone(true), () => window.prompt('Copy these call details:', text));
      }}
    >
      {done ? 'Copied ✓' : 'Copy call details'}
    </button>
  );
}

/** Shows a stream. Phones pause videos when the app goes to the back or the screen locks, and iPhones don't start them again by themselves. */
function usePlaying(stream: MediaStream) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.srcObject = stream;
    const again = () => { if (!document.hidden) void ref.current?.play()?.catch(() => {}); };
    document.addEventListener('visibilitychange', again);
    return () => document.removeEventListener('visibilitychange', again);
  }, [stream]);
  return ref;
}

/** Someone's camera, filling their tile. Your own is mirrored, like a mirror. */
export function CamVideo({ stream, mirror, label }: { stream: MediaStream; mirror: boolean; label: string }) {
  const ref = usePlaying(stream);
  return <video ref={ref} className={`cam-video ${mirror ? 'mirror' : ''}`} autoPlay playsInline muted aria-label={label} />;
}

/** On your own picture: blur what is behind you, or show it again. */
export function BlurButton({ on, phone = false }: { on: MediaControls; phone?: boolean }) {
  const { blur } = usePrefs();
  const [busy, setBusy] = useState(false);
  if (!on.cameraOn || !canBlur()) return null;
  const text = busy ? 'One moment…' : blur ? 'Show background' : 'Blur background';
  return (
    <button type="button" className={`blur-btn ${phone ? 'round-s' : ''} ${blur ? 'act' : ''}`} aria-label={phone ? text : undefined} aria-pressed={blur} disabled={busy} onClick={() => { setBusy(true); void on.setBlur(!blur).finally(() => setBusy(false)); }}>
      <Icon name="user" size={14} />{phone ? null : text}
    </button>
  );
}

/** Plays a shared screen. */
function ScreenVideo({ stream, label }: { stream: MediaStream; label: string }) {
  const ref = usePlaying(stream);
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
function shareLabel(screen: ScreenShare, meId: string, people: CallPerson[]): string {
  if (screen.userId === meId) return `You’re sharing${screen.title ? ` · ${screen.title}` : ' your screen'}`;
  const first = people.find((p) => p.id === screen.userId)?.fullName.split(' ')[0] ?? 'Someone';
  return `${first} is sharing ${screen.title ? `“${screen.title}”` : 'their screen'}`;
}

/** The shared screen with the design's presenter pill. Full screen on request. */
export function SharedScreen({ on, meId, people, compact = false }: { on: MediaControls; meId: string; people: CallPerson[]; compact?: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  const screen = on.media?.screen;
  if (!screen) return null;
  const label = shareLabel(screen, meId, people);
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
        {screen.userId === meId ? (
          <>
            {on.media?.screenSound !== undefined ? (
              <button type="button" className={`sound ${on.media.screenSound ? 'on' : ''}`} aria-pressed={on.media.screenSound} onClick={() => void on.toggleShareSound()}
                title={on.media.screenSound ? 'Others hear what your computer plays' : 'Others don’t hear what your computer plays, such as a video'}>
                <Icon name="vol" size={14} />{on.media.screenSound ? 'Stop sound' : 'Include sound'}
              </button>
            ) : null}
            <button type="button" onClick={() => void on.toggleShare()}>Stop sharing</button>
          </>
        ) : (
          <button type="button" onClick={full} aria-label="Full screen"><Icon name="max" size={14} /></button>
        )}
      </div>
      {screen.stream ? <ScreenVideo stream={screen.stream} label={label} /> : <DemoDashboard />}
    </div>
  );
}

export interface Tile extends LiveParticipant { ringing?: boolean }

/** Everyone in the call as the design's tiles. `roleOf` is the small line under a name. */
export function CallTiles({ on, tiles, meId, person, hands, roleOf }: { on: MediaControls; tiles: Tile[]; meId: string; person(id: string): CallPerson | undefined; hands: string[]; roleOf(t: Tile): ReactNode }) {
  const cols = tiles.length <= 1 ? 1 : tiles.length <= 4 ? 2 : 3;
  return (
    <div className="tiles" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }} role="list" aria-label="People in the call">
      {tiles.map((t) => {
        const p = person(t.userId);
        const isMe = t.userId === meId;
        const name = p?.fullName ?? 'Someone';
        return (
          <div key={t.userId} role="listitem" className={`tile ${t.speaking ? 'speaking' : ''} ${t.ringing ? 'ringing' : ''}`} aria-label={`${name}${isMe ? ' (you)' : p?.guest ? ', guest' : ''}${t.ringing ? ', ringing' : ''}${t.muted ? ', muted' : ''}${t.speaking ? ', speaking' : ''}${t.hand ? ', hand up' : ''}`}>
            <Signs id={t.userId} hands={hands} reaction={t.reaction} />
            {t.video ? <CamVideo stream={t.video} mirror={isMe} label={`${name}’s camera`} /> : null}
            {isMe && t.video ? <BlurButton on={on} /> : null}
            {t.muted ? <span className="muted"><Icon name="micoff" /></span> : null}
            {p && !t.video ? <Avatar person={p} size={92} /> : null}
            <div className="nm">{name}{t.speaking ? <Wave /> : null}</div>
            <div className="role">{t.ringing ? 'Ringing…' : t.link === 'connecting' ? 'Connecting…' : t.link === 'failed' ? 'Can’t connect' : t.away ? 'Using another app: can’t hear you for now' : t.videoPaused ? 'Video paused: slow connection' : t.speaking ? 'Speaking…' : roleOf(t)}</div>
          </div>
        );
      })}
    </div>
  );
}

/** The design's screen-share view (d-share): people as a row, above the shared screen. */
export function PeopleRow({ tiles, meId, person, hands, presenter, children }: { tiles: Tile[]; meId: string; person(id: string): CallPerson | undefined; hands: string[]; presenter: string; children: ReactNode }) {
  return (
    <div className="ptiles" role="list" aria-label="People in the call">
      {tiles.filter((t) => !t.ringing).map((t) => {
        const p = person(t.userId);
        const presenting = presenter === t.userId;
        return (
          <div key={t.userId} role="listitem" className={`ptile ${t.speaking ? 'speaking' : ''}`} aria-label={`${p?.fullName ?? 'Someone'}${t.userId === meId ? ' (you)' : p?.guest ? ', guest' : ''}${presenting ? ', presenting' : ''}${t.muted ? ', muted' : ''}`}>
            {p ? <Avatar person={p} size={30} /> : null}
            {t.userId === meId ? 'You' : (p?.fullName.split(' ')[0] ?? '')}
            {presenting ? <small className="ptile-pres">Presenting</small> : p?.guest && t.userId !== meId ? <small className="ptile-pres">Guest</small> : null}
            {t.speaking ? <Wave /> : null}
            {t.muted ? <Icon name="micoff" /> : null}
            <Signs id={t.userId} hands={hands} reaction={t.reaction} />
          </div>
        );
      })}
      <div style={{ flex: 1 }} />
      {children}
    </div>
  );
}

/** Mute, camera, speaker, screen, hand and reactions: the first buttons of the control bar. */
export function MediaButtons({ on, canShare }: { on: MediaControls; canShare: boolean }) {
  return (
    <>
      <button type="button" className={`cb ${on.muted ? 'off' : ''}`} onClick={on.toggleMute} aria-pressed={on.muted}>
        <span><Icon name={on.muted ? 'micoff' : 'mic'} /></span>{on.muted ? 'Unmute' : 'Mute'}
      </button>
      <button type="button" className={`cb ${on.cameraOn ? 'act' : ''}`} onClick={() => void on.toggleCamera()} aria-pressed={on.cameraOn} disabled={!on.media}>
        <span><Icon name={on.cameraOn ? 'video' : 'videooff'} /></span>{on.cameraOn ? 'Stop video' : 'Start video'}
      </button>
      <button type="button" className={`cb ${on.speaker ? '' : 'off'}`} onClick={on.toggleSpeaker} aria-pressed={!on.speaker}>
        <span><Icon name="vol" /></span>{on.speaker ? 'Speaker' : 'Speaker off'}
      </button>
      {canShare ? (
        <button type="button" className={`cb ${on.sharing ? 'act' : ''}`} onClick={() => void on.toggleShare()} aria-pressed={on.sharing}
          disabled={!on.media || !canShareScreen()} title={canShareScreen() ? undefined : 'This browser can’t share screens'}>
          <span><Icon name="share" /></span>{on.sharing ? 'Stop sharing' : 'Share screen'}
        </button>
      ) : null}
      <HandAndReact on={on} />
    </>
  );
}
