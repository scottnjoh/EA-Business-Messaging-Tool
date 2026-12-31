import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { backend } from '../lib/backend';
import { useAuth } from '../lib/auth';
import { useCalls } from '../lib/calls';
import { LastCallDetails } from './calls/CallParts';
import { canBlur } from '../lib/camera';
import { canFloat } from '../lib/miniCall';
import { useChat } from '../lib/chat';
import { lang, LANGUAGES, setLanguage, type Lang } from '../lib/i18n';
import { conversationTitle } from '../lib/chatRules';
import { formatBytes, noLimit, STORAGE_QUOTA_BYTES } from '../lib/files';
import { useInstallOffer } from '../lib/install';
import { checkForUpdate, inDesktopApp, installUpdate, useAutostart, useDesktopUpdate, useDesktopVersion } from '../lib/desktop';
import { reportProblem } from '../lib/problems';
import { setPrefs, usePrefs, type NotifyLevel, type TextSize } from '../lib/prefs';
import type { Profile } from '../lib/types';
import { validateAvatar, validateEmail, validateNewPassword } from '../lib/validation';
import { PasswordHelp, ShowHide } from '../ui/PasswordHelp';
import { canCreateWorkspace, CreateWorkspaceModal, WorkspaceLogo } from './Workspaces';
import { Avatar } from '../ui/Avatar';
import { Icon } from '../ui/Icon';
import type { IconName } from '../ui/iconPaths';
import { Toggle } from './chat/Groups';
import { EditProfile } from './ProfilePanel';
import { useAvailable } from './GetApp';
import { PhoneSteps } from './PhoneSteps';
import { alertsOn, alertSupport, turnAlertsOff, turnAlertsOn } from '../lib/phoneAlerts';
import { TwoStepSettings } from './TwoStep';

export type SettingsSection = 'profile' | 'notifications' | 'audio' | 'appearance' | 'privacy' | 'workspace' | 'app' | 'help';

const SECTIONS: [SettingsSection, IconName, string, string][] = [
  ['profile', 'user', 'Profile', 'Name, photo and status'],
  ['notifications', 'bell', 'Notifications', 'Alerts, sounds and muted chats'],
  ['audio', 'mic', 'Calls and audio', 'Microphone, camera, speaker and joining calls'],
  ['appearance', 'type', 'Appearance', 'Language, text size, motion and sending'],
  ['privacy', 'shield', 'Privacy and security', 'Password and signed-in devices'],
  ['workspace', 'users', 'Workspace', 'Name, picture, people and admins'],
  ['app', 'download', 'Get the app', 'Desktop app and phone install'],
  ['help', 'help', 'Help', 'User manual and reporting a problem'],
];

/** NEW SCREEN (not in the design): Settings, in the design's main area style with a section list. */
export function SettingsPage({ mobile = false, onBack, initial, onManual }: { mobile?: boolean; onBack?(): void; initial?: SettingsSection; onManual(): void }) {
  const [section, setSection] = useState<SettingsSection | null>(initial ?? (mobile ? null : 'profile'));
  const current = SECTIONS.find((s) => s[0] === section);
  const { workspace } = useAuth();

  if (mobile && !current) {
    return (
      <div className="mob-settings">
        <div className="mh2">
          {onBack ? <button type="button" className="round" onClick={onBack} aria-label="Back"><Icon name="left" /></button> : null}
          <h1>Settings</h1>
        </div>
        <nav className="set-list" aria-label="Settings sections">
          {SECTIONS.map(([id, icon, label, sub]) => (
            <button key={id} type="button" onClick={() => setSection(id)}>
              <span className="set-ic"><Icon name={icon} size={18} /></span>
              <span><b>{label}</b><small>{sub}</small></span>
              <Icon name="right" size={16} />
            </button>
          ))}
        </nav>
      </div>
    );
  }

  const body = current ? <Section id={current[0]} onManual={onManual} /> : null;
  if (mobile) {
    return (
      <div className="mob-settings">
        <div className="mh2">
          <button type="button" className="round" onClick={() => setSection(null)} aria-label="Back to settings"><Icon name="left" /></button>
          <h1 style={{ fontSize: 22 }}>{current?.[2]}</h1>
        </div>
        <div className="set-body">{body}</div>
      </div>
    );
  }
  return (
    <main className="main settings-page">
      <div className="top">
        <div>
          <h2><Icon name="settings" size={20} />Settings</h2>
          <div className="sub">Your account, this device and the {workspace?.name} workspace</div>
        </div>
      </div>
      <div className="set-wrap">
        <nav className="set-nav" aria-label="Settings sections">
          {SECTIONS.map(([id, icon, label]) => (
            <button key={id} type="button" className={section === id ? 'on' : ''} aria-current={section === id ? 'page' : undefined} onClick={() => setSection(id)}>
              <Icon name={icon} size={17} />{label}
            </button>
          ))}
        </nav>
        <div className="set-body" key={section}>
          <h3>{current?.[2]}</h3>
          <p className="set-sub">{current?.[3]}</p>
          {body}
        </div>
      </div>
    </main>
  );
}

function Section({ id, onManual }: { id: SettingsSection; onManual(): void }) {
  switch (id) {
    case 'profile': return <ProfileSettings />;
    case 'notifications': return <NotificationSettings />;
    case 'audio': return <AudioSettings />;
    case 'appearance': return <AppearanceSettings />;
    case 'privacy': return <PrivacySettings />;
    case 'workspace': return <WorkspaceSettings />;
    case 'app': return <AppSettings />;
    case 'help': return <HelpSettings onManual={onManual} />;
  }
}

function HelpSettings({ onManual }: { onManual(): void }) {
  return (
    <>
      <Card title="User manual">
        <p className="set-p">How EA Meet works, step by step, with pictures.</p>
        <div className="set-btns"><button type="button" className="btn btn-primary" onClick={onManual}><Icon name="help" size={16} />Open the user manual</button></div>
      </Card>
      <Card title="Something doesn’t work?">
        <p className="set-p">Tell the technical team what happened. They answer by email.</p>
        <div className="set-btns"><button type="button" className="btn btn-ghost" onClick={() => reportProblem()}><Icon name="alert" size={16} />Report a problem</button></div>
      </Card>
    </>
  );
}

function Card({ title, children, note }: { title: string; children: ReactNode; note?: ReactNode }) {
  return (
    <section className="set-card" aria-label={title}>
      <h4>{title}</h4>
      {children}
      {note ? <p className="hint">{note}</p> : null}
    </section>
  );
}

function Choice<T extends string>({ name, value, options, onChange }: { name: string; value: T; options: [T, string, string?][]; onChange(v: T): void }) {
  return (
    <div className="set-choices" role="radiogroup" aria-label={name}>
      {options.map(([v, label, sub]) => (
        <label key={v} className={`set-choice ${value === v ? 'on' : ''}`}>
          <input type="radio" name={name} className="sr-only" checked={value === v} onChange={() => onChange(v)} />
          <span className="rdot" aria-hidden="true" />
          <span><b>{label}</b>{sub ? <small>{sub}</small> : null}</span>
        </label>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------- Profile

function ProfileSettings() {
  const { me, statusChoice, setStatusChoice } = useAuth();
  const [saved, setSaved] = useState(0);
  if (!me) return null;
  return (
    <>
      <Card title="Status">
        <Choice name="Status" value={statusChoice} onChange={setStatusChoice}
          options={[['auto', 'Active', 'Switches to Away after 5 minutes without activity'], ['away', 'Away', 'Stay Away until you change it']]} />
      </Card>
      <div className="set-card set-profile">
        <div className="set-me"><Avatar person={me} size={56} radius={18} /><div><b>{me.fullName}</b><small>{me.email}{me.role === 'admin' ? ' · Workspace admin' : ''}</small></div></div>
        <EditProfile key={saved} person={me} title="Details" onDone={() => setSaved((n) => n + 1)} />
      </div>
    </>
  );
}

// ---------------------------------------------------------------- Notifications

function permission(): NotificationPermission | 'unsupported' {
  if (inDesktopApp()) return 'granted'; // the desktop app shows Windows alerts; there's nothing to allow
  return typeof Notification === 'undefined' ? 'unsupported' : Notification.permission;
}

/** On a phone: turn alerts on for this phone. On a computer: where to do that. */
function PhoneAlerts() {
  const support = alertSupport();
  const [on, setOn] = useState(alertsOn);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const flip = async () => {
    setBusy(true);
    setErr(null);
    try {
      await (on ? turnAlertsOff() : turnAlertsOn());
      setOn(alertsOn());
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not change phone alerts. Try again.');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card title="Phone alerts" note="Messages and calls show on your phone’s lock screen, even when EA Meet is closed. While you’re using EA Meet on a computer, your phone stays quiet.">
      {support === 'not-a-phone' ? <p className="set-p">Open EA Meet on your phone, then turn this on here in its Settings.</p>
        : support === 'unsupported' ? <p className="set-p">This phone’s browser can’t receive alerts. Update your phone, or try Chrome on Android or Safari on iPhone.</p>
          : support === 'add-to-home-first' ? <p className="set-p"><b>First put EA Meet on your home screen:</b> open it in Safari, tap <b>Share</b>, then <b>Add to Home Screen</b>. Open EA Meet from there and come back to this page.</p>
            : (
              <div className="set-acts">
                <span className="set-p"><b>{on ? 'On for this phone.' : 'Off.'}</b></span>
                <button type="button" className={`btn btn-sm ${on ? 'btn-ghost' : 'btn-primary'}`} disabled={busy} onClick={() => void flip()}>{busy ? 'One moment…' : on ? 'Turn off' : 'Turn on phone alerts'}</button>
              </div>
            )}
      {err ? <p className="form-err" role="alert">{err}</p> : null}
    </Card>
  );
}

function NotificationSettings() {
  const phoneHere = alertSupport() !== 'not-a-phone';
  const prefs = usePrefs();
  const chat = useChat();
  const { me, people } = useAuth();
  const [perm, setPerm] = useState(permission);
  const muted = chat.conversations.filter((c) => me && c.mutedBy.includes(me.id));
  const ask = async () => {
    if (typeof Notification === 'undefined') return;
    setPerm(await Notification.requestPermission());
  };
  const pick = (v: NotifyLevel) => {
    setPrefs({ notify: v });
    if (v !== 'none' && perm === 'default') void ask();
  };
  return (
    <>
      <PhoneAlerts />
      <Card title={phoneHere ? 'What to alert me about' : 'Desktop alerts'} note="Alerts show when EA Meet is in the background. Muted chats never alert.">
        <Choice name="Alerts" value={prefs.notify} onChange={pick} options={[
          ['all', 'Every new message'],
          ['mentions', 'Direct messages and @mentions', 'Recommended'],
          ['none', 'Nothing'],
        ]} />
        {prefs.notify !== 'none' && perm !== 'granted' && !phoneHere ? (
          <div className="set-warn">
            {perm === 'denied' ? 'Your browser is blocking alerts from EA Meet. Allow them in the browser’s site settings (the lock icon by the address).'
              : perm === 'unsupported' ? 'This browser can’t show alerts. EA Meet still shows a badge and plays sounds.'
                : <>Your browser needs your OK to show alerts. <button type="button" className="btn btn-primary btn-sm" onClick={() => void ask()}>Allow alerts</button></>}
          </div>
        ) : null}
      </Card>
      <Card title="Sounds">
        <div className="toggles one">
          <Toggle icon="music" label="Play sounds for new messages and incoming calls" on={prefs.sounds} onChange={(v) => setPrefs({ sounds: v })} />
          <Toggle icon="phone" label="Play sounds during calls, such as when someone joins or leaves" on={prefs.callSounds} onChange={(v) => setPrefs({ callSounds: v })} />
        </div>
      </Card>
      <Card title={`Muted chats · ${muted.length}`} note="Mute a chat from its details panel.">
        {muted.length ? muted.map((c) => (
          <div className="set-row" key={c.id}>
            <Icon name={c.kind === 'channel' ? 'hash' : c.kind === 'group' ? 'users' : 'user'} size={16} />
            <span>{conversationTitle(c, me?.id ?? '', people)}</span>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => void chat.setMuted(c.id, false)}>Unmute</button>
          </div>
        )) : <p className="muted">No muted chats.</p>}
      </Card>
    </>
  );
}

// ---------------------------------------------------------------- Calls and audio

function useDevices() {
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const refresh = () => navigator.mediaDevices?.enumerateDevices?.().then(setDevices, () => setDevices([]));
  useEffect(() => {
    void refresh();
    navigator.mediaDevices?.addEventListener?.('devicechange', refresh);
    return () => navigator.mediaDevices?.removeEventListener?.('devicechange', refresh);
  }, []);
  return { devices, refresh };
}

function AudioSettings() {
  const calls = useCalls();
  const prefs = usePrefs();
  const { devices, refresh } = useDevices();
  const [level, setLevel] = useState<number | null>(null);
  const [err, setErr] = useState('');
  const stop = useRef<() => void>(() => {});
  const mics = devices.filter((d) => d.kind === 'audioinput');
  const cams = devices.filter((d) => d.kind === 'videoinput' && d.deviceId);
  const speakers = devices.filter((d) => d.kind === 'audiooutput');
  const named = devices.some((d) => d.label);
  const canPickSpeaker = typeof HTMLMediaElement !== 'undefined' && 'setSinkId' in HTMLMediaElement.prototype;

  useEffect(() => () => stop.current(), []);

  const testMic = async () => {
    if (level !== null) {
      stop.current();
      return;
    }
    setErr('');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: prefs.micId ? { deviceId: { ideal: prefs.micId } } : true });
      void refresh(); // labels appear once the microphone is allowed
      const ctx = new AudioContext();
      const an = ctx.createAnalyser();
      an.fftSize = 512;
      ctx.createMediaStreamSource(stream).connect(an);
      const buf = new Uint8Array(an.fftSize);
      const t = window.setInterval(() => {
        an.getByteTimeDomainData(buf);
        let peak = 0;
        for (const v of buf) peak = Math.max(peak, Math.abs(v - 128));
        setLevel(Math.min(1, peak / 64));
      }, 80);
      stop.current = () => {
        window.clearInterval(t);
        stream.getTracks().forEach((x) => x.stop());
        void ctx.close();
        setLevel(null);
        stop.current = () => {};
      };
    } catch {
      setErr('EA Meet can’t use your microphone. Allow it in your browser’s site settings, and check one is plugged in.');
    }
  };

  const testSpeaker = async () => {
    const ctx = new AudioContext();
    const dest = ctx.createMediaStreamDestination();
    const audio = new Audio();
    audio.srcObject = dest.stream;
    if (prefs.speakerId && canPickSpeaker) await (audio as HTMLAudioElement & { setSinkId(id: string): Promise<void> }).setSinkId(prefs.speakerId).catch(() => {});
    void audio.play();
    [0, 0.25, 0.5].forEach((at, i) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.frequency.value = [523, 659, 784][i];
      g.gain.setValueAtTime(0.0001, ctx.currentTime + at);
      g.gain.exponentialRampToValueAtTime(0.2, ctx.currentTime + at + 0.03);
      g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + at + 0.22);
      o.connect(g).connect(dest);
      o.start(ctx.currentTime + at);
      o.stop(ctx.currentTime + at + 0.24);
    });
    window.setTimeout(() => { audio.pause(); void ctx.close(); }, 1000);
  };

  return (
    <>
      <Card title="Microphone" note={named ? 'Applies to your next call.' : 'Press “Test microphone” once so your browser shows the device names.'}>
        <div className="inp">
          <Icon name="mic" size={16} />
          <select aria-label="Microphone" value={prefs.micId} onChange={(e) => { stop.current(); setPrefs({ micId: e.target.value }); }}>
            <option value="">System default</option>
            {mics.filter((d) => d.deviceId && d.deviceId !== 'default').map((d, i) => <option key={d.deviceId} value={d.deviceId}>{d.label || `Microphone ${i + 1}`}</option>)}
          </select>
        </div>
        <div className="set-test">
          <button type="button" className="btn btn-ghost btn-sm" disabled={!!calls.media} onClick={() => void testMic()}>{level === null ? 'Test microphone' : 'Stop test'}</button>
          {level !== null ? <span className="meter" role="meter" aria-label="Microphone level" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(level * 100)}><i style={{ width: `${Math.round(level * 100)}%` }} /></span> : <span className="muted">{calls.media ? 'Not during a call.' : 'Speak and watch the bar move.'}</span>}
        </div>
        {err ? <p className="form-err" role="alert">{err}</p> : null}
      </Card>
      {cams.length > 1 ? (
        <Card title="Camera" note="Used when you press Start video in a call.">
          <div className="inp">
            <Icon name="video" size={16} />
            <select aria-label="Camera" value={prefs.camId} onChange={(e) => setPrefs({ camId: e.target.value })}>
              <option value="">System default</option>
              {cams.map((d, i) => <option key={d.deviceId} value={d.deviceId}>{d.label || `Camera ${i + 1}`}</option>)}
            </select>
          </div>
        </Card>
      ) : null}
      <Card title="Speaker" note={canPickSpeaker ? 'Applies to your next call.' : 'This browser always uses the system speaker. Change it in your computer’s sound settings.'}>
        {canPickSpeaker ? (
          <div className="inp">
            <Icon name="vol" size={16} />
            <select aria-label="Speaker" value={prefs.speakerId} onChange={(e) => setPrefs({ speakerId: e.target.value })}>
              <option value="">System default</option>
              {speakers.filter((d) => d.deviceId && d.deviceId !== 'default').map((d, i) => <option key={d.deviceId} value={d.deviceId}>{d.label || `Speaker ${i + 1}`}</option>)}
            </select>
          </div>
        ) : null}
        <div className="set-test"><button type="button" className="btn btn-ghost btn-sm" onClick={() => void testSpeaker()}>Play a test sound</button></div>
      </Card>
      {canBlur() ? (
        <Card title="Video" note="The blur is made on this device, which works a little harder. If your calls get slow, turn it off.">
          <div className="toggles one">
            <Toggle icon="user" label="Blur my background in video calls" on={prefs.blur} onChange={(v) => { setPrefs({ blur: v }); if (calls.cameraOn) void calls.setBlur(v); }} />
          </div>
        </Card>
      ) : null}
      <Card title="Joining calls">
        <div className="toggles one">
          <Toggle icon="micoff" label="Join calls with my microphone off" on={prefs.joinMuted} onChange={(v) => setPrefs({ joinMuted: v })} />
          {inDesktopApp() || canFloat() ? <Toggle icon="external" label="Show a small call window when I leave EA Meet during a call" on={prefs.miniCall} onChange={(v) => setPrefs({ miniCall: v })} /> : null}
        </div>
        <LastCallDetails />
      </Card>
    </>
  );
}

// ---------------------------------------------------------------- Appearance

function AppearanceSettings() {
  const prefs = usePrefs();
  const calls = useCalls();
  return (
    <>
      <Card title="Language" note="Changes EA Meet on this device. Messages stay in the language they were written in.">
        {calls.current ? <p className="set-p">You can change the language after your call.</p> : (
          <Choice<Lang> name="Language" value={lang} onChange={setLanguage} options={LANGUAGES.map((l) => [l.id, l.name])} />
        )}
      </Card>
      <Card title="Text size" note="Makes everything in EA Meet bigger on this device.">
        <Choice<TextSize> name="Text size" value={prefs.textSize} onChange={(v) => setPrefs({ textSize: v })}
          options={[['normal', 'Normal'], ['large', 'Large'], ['larger', 'Larger']]} />
      </Card>
      <Card title="Motion">
        <div className="toggles one">
          <Toggle icon="sparkle" label="Reduce animations" on={prefs.reduceMotion} onChange={(v) => setPrefs({ reduceMotion: v })} />
        </div>
      </Card>
      <Card title="Sending messages">
        <Choice name="Sending messages" value={prefs.enterSends ? 'enter' : 'ctrl'} onChange={(v) => setPrefs({ enterSends: v === 'enter' })}
          options={[['enter', 'Enter sends', 'Shift+Enter starts a new line'], ['ctrl', 'Ctrl+Enter sends', 'Enter starts a new line (⌘+Enter on Mac)']]} />
      </Card>
    </>
  );
}

// ---------------------------------------------------------------- Privacy and security

function PrivacySettings() {
  const [old, setOld] = useState('');
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmAll, setConfirmAll] = useState(false);
  const [show, setShow] = useState(false);
  const { me } = useAuth();
  const about = { email: me?.email, name: me?.fullName };
  const change = async (e: FormEvent) => {
    e.preventDefault();
    const v = validateNewPassword(pw, about);
    if (v) return setMsg({ ok: false, text: v });
    if (pw !== pw2) return setMsg({ ok: false, text: 'The two passwords don’t match.' });
    setBusy(true);
    try {
      await backend.setPassword(pw, old);
      setOld('');
      setPw('');
      setPw2('');
      setMsg({ ok: true, text: 'Password changed. Your other devices were signed out.' });
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : 'Could not change the password.' });
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <Card title="Change password" note="Your other devices are signed out when you change it. Never had a password? Leave the first box empty.">
        <form onSubmit={change} noValidate className="set-form">
          <div className="field"><label htmlFor="pw-old">Current password</label><div className="inp"><Icon name="lock" size={16} /><input id="pw-old" type="password" autoComplete="current-password" value={old} onChange={(e) => { setOld(e.target.value); setMsg(null); }} /></div></div>
          <div className="field"><label htmlFor="pw-new">New password</label><div className="inp"><Icon name="lock" size={16} /><input id="pw-new" type={show ? 'text' : 'password'} autoComplete="new-password" value={pw} onChange={(e) => { setPw(e.target.value); setMsg(null); }} /><ShowHide shown={show} onToggle={() => setShow((x) => !x)} /></div></div>
          <PasswordHelp pw={pw} about={about} />
          <div className="field"><label htmlFor="pw-again">Type it again</label><div className="inp"><Icon name="lock" size={16} /><input id="pw-again" type="password" autoComplete="new-password" value={pw2} onChange={(e) => { setPw2(e.target.value); setMsg(null); }} /></div></div>
          {msg ? <p className={msg.ok ? 'set-ok' : 'form-err'} role={msg.ok ? 'status' : 'alert'}>{msg.text}</p> : null}
          <button type="submit" className="btn btn-primary btn-sm" disabled={busy}>{busy ? 'Saving…' : 'Change password'}</button>
        </form>
      </Card>
      <Card title="Two-step sign-in" note="After your password, EA Meet also asks for a code from your phone. Someone who learns your password still can’t get in.">
        <TwoStepSettings />
      </Card>
      <Card title="Signed-in devices" note="Lost a laptop or phone? Sign out everywhere, then sign in again here.">
        <div className="set-acts">
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => void backend.signOut()}><Icon name="logout" size={15} />Sign out on this device</button>
          {confirmAll ? (
            <>
              <span>Sign out of EA Meet on every device?</span>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setConfirmAll(false)}>Cancel</button>
              <button type="button" className="btn btn-danger btn-sm" onClick={() => void backend.signOutEverywhere()}>Sign out everywhere</button>
            </>
          ) : <button type="button" className="btn btn-ghost btn-sm danger-text" onClick={() => setConfirmAll(true)}>Sign out everywhere</button>}
        </div>
      </Card>
      <Card title="Your data">
        <p className="set-p">Messages, files and call notes are stored in your workspace’s own database and file storage, and travel encrypted (HTTPS and WebRTC). Call audio is never recorded. Call notes stay private to you unless you share them.</p>
      </Card>
    </>
  );
}

// ---------------------------------------------------------------- Workspace

function WorkspaceSettings() {
  const { me, people, refreshPeople, workspace, workspaces, refreshWorkspaces } = useAuth();
  const chat = useChat();
  const isAdmin = workspace?.myRole === 'admin';
  const [email, setEmail] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [used, setUsed] = useState<number | null>(null);
  const [q, setQ] = useState('');
  const [name, setName] = useState(workspace?.name ?? '');
  const [creating, setCreating] = useState(false);
  const logoInput = useRef<HTMLInputElement>(null);
  useEffect(() => {
    void chat.storageUsed().then(setUsed, () => setUsed(null));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  if (!workspace) return null;
  const ws = workspace;
  const say = (ok: boolean, text: string) => setMsg({ ok, text });
  const errText = (err: unknown, fallback: string) => (err instanceof Error ? err.message : fallback);

  const rename = async (e: FormEvent) => {
    e.preventDefault();
    const n = name.trim();
    if (!n || n === ws.name) return;
    try {
      await backend.updateWorkspace(ws.id, { name: n });
      await refreshWorkspaces();
      say(true, `The workspace is now called ${n}.`);
    } catch (err) {
      say(false, errText(err, 'Could not rename the workspace.'));
    }
  };
  const setLogo = async (file: File | undefined) => {
    if (!file) return;
    const v = validateAvatar(file);
    if (v) return say(false, v);
    try {
      const url = await backend.uploadWorkspaceLogo(ws.id, file);
      await backend.updateWorkspace(ws.id, { logoUrl: url });
      await refreshWorkspaces();
      say(true, 'Workspace picture updated.');
    } catch (err) {
      say(false, errText(err, 'Could not upload the picture.'));
    }
  };
  const removeLogo = async () => {
    try {
      await backend.updateWorkspace(ws.id, { logoUrl: '' });
      await refreshWorkspaces();
      say(true, 'Workspace picture removed.');
    } catch (err) {
      say(false, errText(err, 'Could not remove the picture.'));
    }
  };
  const invite = async (e: FormEvent) => {
    e.preventDefault();
    const v = validateEmail(email);
    if (v) return say(false, v);
    setBusy(true);
    try {
      const how = await backend.invite(ws.id, email);
      say(true, how === 'added'
        ? `${email.trim()} is now in ${ws.name}.`
        : `Invite sent to ${email.trim()}. They join from the email.`);
      setEmail('');
      await refreshPeople();
    } catch (err) {
      say(false, errText(err, 'Could not send the invite.'));
    } finally {
      setBusy(false);
    }
  };
  const setRole = async (p: Profile, role: Profile['role']) => {
    try {
      await backend.setWorkspaceRole(ws.id, p.id, role);
      await refreshPeople();
      say(true, `${p.fullName} is now ${role === 'admin' ? 'an admin' : 'a member'} of ${ws.name}.`);
    } catch (err) {
      say(false, errText(err, 'Could not change the role.'));
    }
  };
  const remove = async (p: Profile) => {
    if (!window.confirm(`Remove ${p.fullName} from ${ws.name}? They leave its channels and groups. Their account stays.`)) return;
    try {
      await backend.removeFromWorkspace(ws.id, p.id);
      await refreshPeople();
      say(true, `${p.fullName} was removed from ${ws.name}.`);
    } catch (err) {
      say(false, errText(err, 'Could not remove them.'));
    }
  };
  const term = q.trim().toLowerCase();
  const shown = people.filter((p) => !term || p.fullName.toLowerCase().includes(term) || p.email.toLowerCase().includes(term));

  return (
    <>
      <Card title="This workspace">
        <div className="ws-head">
          <WorkspaceLogo ws={ws} size={64} />
          <div className="wstats">
            <div><b>{people.length}</b><span>Members</span></div>
            <div><b>{people.filter((p) => p.role === 'admin').length}</b><span>Admins</span></div>
            <div><b>{used === null ? '—' : formatBytes(used)}</b><span>{noLimit(ws.company) ? 'Files, no limit' : <>of {formatBytes(ws.company?.storageGb ? ws.company.storageGb * 1024 ** 3 : STORAGE_QUOTA_BYTES)} files</>}</span></div>
          </div>
        </div>
        {isAdmin ? (
          <>
            <form className="set-inline" onSubmit={rename} noValidate style={{ marginTop: 12 }}>
              <div className="inp"><Icon name="edit" size={16} /><input aria-label="Workspace name" maxLength={60} value={name} onChange={(e) => { setName(e.target.value); setMsg(null); }} /></div>
              <button type="submit" className="btn btn-primary btn-sm" disabled={!name.trim() || name.trim() === ws.name}>Rename</button>
            </form>
            <div className="set-inline" style={{ marginTop: 10 }}>
              <input ref={logoInput} type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={(e) => { void setLogo(e.target.files?.[0]); e.target.value = ''; }} />
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => logoInput.current?.click()}><Icon name="camera" size={15} />{ws.logoUrl ? 'Change picture' : 'Add a picture'}</button>
              {ws.logoUrl ? <button type="button" className="btn btn-ghost btn-sm" onClick={() => void removeLogo()}>Remove picture</button> : null}
            </div>
          </>
        ) : null}
      </Card>
      <Card title="Your workspaces" note={me?.owner ? 'As the owner, you can create as many workspaces as you need.' : undefined}>
        {(workspaces ?? []).map((w) => (
          <div className="set-row" key={w.id}>
            <WorkspaceLogo ws={w} size={32} className="logo ws-mini" />
            <span><b>{w.name}{w.id === ws.id ? ' (open)' : ''}</b><small>{w.myRole === 'admin' ? 'Admin' : 'Member'}</small></span>
          </div>
        ))}
        <div className="set-btns">
          {canCreateWorkspace(me, ws) ? <button type="button" className="btn btn-primary btn-sm" onClick={() => setCreating(true)}><Icon name="plus" size={15} />New workspace</button> : null}
          {isAdmin ? <Link to="/company" className="btn btn-ghost btn-sm"><Icon name="grid" size={15} />Company and billing</Link> : null}
          {me?.owner ? <Link to="/platform" className="btn btn-ghost btn-sm"><Icon name="globe" size={15} />Platform</Link> : null}
        </div>
        {creating ? <CreateWorkspaceModal onClose={() => setCreating(false)} /> : null}
      </Card>
      {isAdmin ? (
        <Card title="Add people" note="New people get an email to set their own password. Someone who uses EA Meet with another company is asked first.">
          <form className="set-inline" onSubmit={invite} noValidate>
            <div className="inp"><Icon name="mail" size={16} /><input type="email" aria-label="Email to invite" placeholder="name@company.com" value={email} onChange={(e) => { setEmail(e.target.value); setMsg(null); }} /></div>
            <button type="submit" className="btn btn-primary btn-sm" disabled={busy}><Icon name="userplus" size={15} />{busy ? 'Adding…' : 'Add'}</button>
          </form>
        </Card>
      ) : null}
      {msg ? <p className={msg.ok ? 'set-ok' : 'form-err'} role={msg.ok ? 'status' : 'alert'}>{msg.text}</p> : null}
      <Card title={`Members · ${people.length}`} note={isAdmin ? 'Admins can add and remove people, create channels and change roles in this workspace.' : 'Ask a workspace admin to add people or change roles.'}>
        <div className="inp" style={{ marginBottom: 10 }}><Icon name="search" size={16} /><input aria-label="Search members" placeholder="Search members" value={q} onChange={(e) => setQ(e.target.value)} /></div>
        <div className="set-members">
          {shown.map((p) => (
            <div className="set-row" key={p.id}>
              <Avatar person={p} size={32} />
              <span><b>{p.fullName}{p.id === me?.id ? ' (you)' : ''}{p.owner ? ' · Owner' : ''}</b><small>{p.email}</small></span>
              {isAdmin ? (
                <>
                  <select aria-label={`Role for ${p.fullName}`} value={p.role} onChange={(e) => void setRole(p, e.target.value as Profile['role'])}>
                    <option value="member">Member</option>
                    <option value="admin">Admin</option>
                  </select>
                  {p.id !== me?.id ? <button type="button" className="icon-btn" onClick={() => void remove(p)} aria-label={`Remove ${p.fullName} from the workspace`} title="Remove from workspace"><Icon name="x" size={15} /></button> : null}
                </>
              ) : <span className={`role-tag ${p.role}`}>{p.role === 'admin' ? 'Admin' : 'Member'}</span>}
            </div>
          ))}
        </div>
      </Card>
    </>
  );
}

// ---------------------------------------------------------------- Get the app

function AppSettings() {
  return (
    <>
      {inDesktopApp() ? <ThisDesktopApp /> : <DesktopDownload />}
      <PhoneInstall />
    </>
  );
}

/** Inside the desktop app: its version, updates, and starting with Windows. */
function ThisDesktopApp() {
  const version = useDesktopVersion();
  const update = useDesktopUpdate();
  const autostart = useAutostart();
  const busy = update.status === 'checking' || update.status === 'installing';
  return (
    <>
      <Card title="EA Meet for Windows" note="EA Meet updates itself while you’re not using it. You can also update straight away here.">
        <p className="set-p">
          {version ? `Version ${version}. ` : null}
          {update.status === 'ready' ? `Version ${update.version} is ready to install.`
            : update.status === 'installing' ? `Updating…${update.percent ? ` ${update.percent}%` : ''}`
              : update.status === 'current' ? 'You have the latest version.'
                : update.status === 'error' ? update.message
                  : update.status === 'checking' ? 'Checking…' : null}
        </p>
        {update.status === 'ready' || (update.status === 'error' && update.version) ? (
          <button type="button" className="btn btn-primary btn-sm" onClick={() => void installUpdate()}><Icon name="download" size={15} />Update and restart</button>
        ) : (
          <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => void checkForUpdate(true)}>Check for updates</button>
        )}
      </Card>
      <Card title="Start-up" note="Closing the window keeps EA Meet running next to the clock, so calls and alerts still arrive. To close it completely, right-click its icon there and choose Quit EA Meet.">
        <div className="toggles one">
          <Toggle icon="monitor" label="Start EA Meet when I sign in to Windows" on={autostart.on === true} disabled={autostart.on === null} onChange={(v) => void autostart.set(v).catch(() => {})} />
        </div>
      </Card>
    </>
  );
}

/** In a browser: the download for this computer. */
function DesktopDownload() {
  const offer = useInstallOffer();
  const available = useAvailable(offer.desktopUrl);
  return (
    <Card title="Desktop app" note="Calls and alerts keep working when your browser is closed. Sign in with your password or an emailed link.">
      {offer.desktopUrl && available !== false ? (
        <a className="btn btn-primary btn-sm" href={offer.desktopUrl} download><Icon name="download" size={15} />Download for {offer.platform === 'mac' ? 'Mac' : 'Windows'}</a>
      ) : offer.desktopUrl ? <p className="set-p">The desktop app isn’t ready to download yet. Your admin will share it soon.</p>
        : <Link className="btn btn-ghost btn-sm" to="/download"><Icon name="download" size={15} />See every download</Link>}
    </Card>
  );
}

function PhoneInstall() {
  const offer = useInstallOffer();
  return (
    <Card title="Phone" note="It opens full screen, like any other app.">
      {offer.canPrompt ? <button type="button" className="btn btn-primary btn-sm" onClick={() => void offer.prompt()}><Icon name="download" size={15} />Install EA Meet</button>
        : offer.platform === 'ios' || offer.platform === 'android' ? <PhoneSteps platform={offer.platform} />
          : <Link className="btn btn-ghost btn-sm" to="/download"><Icon name="download" size={15} />Get it on your phone</Link>}
    </Card>
  );
}
