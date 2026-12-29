import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { MediaControls } from '../../lib/calls';
import { callWindow, inDesktopApp, onFrontChange, showEaMeet } from '../../lib/desktop';
import { canFloat, miniChannel, miniPicture, openFloating, sendPictures, type MiniAction, type MiniMessage, type MiniView } from '../../lib/miniCall';
import { canFloatVideo, keepScreenOn, videoFloat, type VideoFloat } from '../../lib/phoneCall';
import { usePrefs } from '../../lib/prefs';
import type { CallPerson } from '../../lib/types';
import { said } from '../../lib/i18n';
import { Icon } from '../../ui/Icon';
import { CamVideo, QUALITY, type Tile } from './CallParts';
import { MiniCall } from './MiniCall';

interface Props {
  on: MediaControls;
  tiles: Tile[];
  meId: string;
  person(id: string): CallPerson | undefined;
  title: string;
  startedAt: string | null;
  onEnd(): void;
  /** Show the call screen (the window itself is brought forward here). */
  onOpen?(): void;
}

/**
 * Keeps a call in sight while you use another program, for as long as this is on the page:
 * the Windows app opens its small window by itself when EA Meet is no longer in front; Chrome
 * and Edge do so when you go to another tab, and the button on the call screen does it at any time.
 */
export function FloatingCall(p: Props) {
  const { miniCall } = usePrefs();
  useEffect(() => keepScreenOn(), []); // a phone that locks by itself would cut the call
  const picture = miniPicture(p.on.media, p.meId);
  const quality = p.on.media?.quality ?? 'connecting';
  const view: MiniView = {
    title: p.title,
    startedAt: p.startedAt,
    people: p.tiles.filter((t) => !t.ringing).map((t) => {
      const who = p.person(t.userId);
      return { id: t.userId, fullName: who?.fullName ?? 'Someone', color: who?.color ?? 0, avatarUrl: who?.avatarUrl ?? null, speaking: t.speaking, muted: t.muted };
    }),
    muted: p.on.muted,
    sharing: p.on.sharing,
    trouble: p.on.media?.linkError ? 'Can’t connect' : quality === 'lost' || quality === 'connecting' ? QUALITY[quality] : null,
    picture: picture?.of ?? null,
  };
  if (inDesktopApp()) return miniCall ? <InOwnWindow {...p} view={view} stream={picture?.stream ?? null} /> : null;
  if (canFloat()) return <InBrowserWindow {...p} view={view} stream={picture?.stream ?? null} auto={miniCall} />;
  return canFloatVideo() ? <InPicture {...p} view={view} stream={picture?.stream ?? null} /> : null;
}

type Inner = Props & { view: MiniView; stream: MediaStream | null };

/** The Windows app. */
function InOwnWindow({ view, stream, on, onEnd, onOpen }: Inner) {
  const [away, setAway] = useState(false);
  const [hidden, setHidden] = useState(false); // closed by hand: not again in this call
  const open = away && !hidden;
  const channel = useRef<BroadcastChannel | null>(null);
  const say = (m: MiniMessage) => channel.current?.postMessage(m);

  useEffect(() => {
    let wait = 0;
    const stop = onFrontChange((front) => {
      window.clearTimeout(wait);
      if (front) setAway(false);
      else wait = window.setTimeout(() => setAway(true), 400); // not for a click that passes by
    });
    return () => { window.clearTimeout(wait); stop(); };
  }, []);

  useEffect(() => {
    callWindow(open);
    return () => { if (open) callWindow(false); };
  }, [open]);

  const act = (a: MiniAction) => {
    if (a === 'mute') on.toggleMute();
    else if (a === 'end') onEnd();
    else if (a === 'close') setHidden(true);
    else { showEaMeet(); onOpen?.(); }
  };
  const latest = useRef({ view, act });
  latest.current = { view, act };
  useEffect(() => {
    const ch = (channel.current = miniChannel());
    ch.onmessage = ({ data }: MessageEvent<MiniMessage>) => {
      if (data.t === 'hello') ch.postMessage({ t: 'view', view: latest.current.view } satisfies MiniMessage);
      if (data.t === 'do') latest.current.act(data.action);
    };
    return () => { channel.current = null; ch.close(); };
  }, []);

  const text = JSON.stringify(view);
  useEffect(() => { if (open) say({ t: 'view', view: JSON.parse(text) as MiniView }); }, [open, text]);
  useEffect(() => {
    if (!open || !stream) return;
    const stop = sendPictures(stream, (image) => say({ t: 'frame', image }));
    return () => { stop(); say({ t: 'frame', image: null }); };
  }, [open, stream]);
  return null;
}

/** Chrome and Edge. */
function InBrowserWindow({ view, stream, on, onEnd, onOpen, auto }: Inner & { auto: boolean }) {
  const [win, setWin] = useState<Window | null>(null);
  const opened = useRef<Window | null>(null);
  const open = useCallback(async () => {
    if (opened.current) return opened.current.focus();
    try {
      const w = await openFloating();
      opened.current = w;
      w.addEventListener('pagehide', () => { opened.current = null; setWin(null); });
      setWin(w);
    } catch { /* the browser refused: the call goes on as before */ }
  }, []);
  useEffect(() => () => opened.current?.close(), []);
  useEffect(() => {
    floatNow = open;
    return () => { floatNow = null; };
  }, [open]);

  // The browser asks for the small window when you go to another tab during a call.
  useEffect(() => {
    if (!auto) return;
    const ms = navigator.mediaSession as { setActionHandler(a: string, f: (() => void) | null): void } | undefined;
    const set = (f: (() => void) | null) => { try { ms?.setActionHandler('enterpictureinpicture', f); } catch { /* not in this browser */ } };
    set(() => void open());
    return () => set(null);
  }, [auto, open]);

  if (!win) return null;
  const act = (a: MiniAction) => {
    if (a === 'mute') on.toggleMute();
    else if (a === 'end') onEnd();
    else { window.focus(); onOpen?.(); win.close(); }
  };
  return createPortal(<MiniCall view={view} picture={stream ? <div className="mini-pic"><CamVideo stream={stream} mirror={false} label={view.title} /></div> : null} act={act} />, win.document.body);
}

/** Phones (Chrome on Android, Safari): the phone's own small picture, which only shows a video. */
function InPicture({ view, stream, on, onEnd }: Inner) {
  const float = useRef<VideoFloat | null>(null);
  const act = useRef({ mute: on.toggleMute, end: onEnd });
  act.current = { mute: on.toggleMute, end: onEnd };
  useEffect(() => {
    const f = (float.current = videoFloat({ mute: () => act.current.mute(), end: () => act.current.end() }));
    floatNow = () => f.open();
    return () => { floatNow = null; float.current = null; f.close(); };
  }, []);
  const text = JSON.stringify(view);
  useEffect(() => { float.current?.update(JSON.parse(text) as MiniView, stream); }, [text, stream]);
  return null;
}

let floatNow: (() => Promise<void>) | null = null;
const floatFails = new Set<(why: string) => void>();

/** Says why the small window didn't open, where the call screen has room for it. */
export function FloatNotice() {
  const [why, setWhy] = useState('');
  useEffect(() => { floatFails.add(setWhy); return () => { floatFails.delete(setWhy); }; }, []);
  return why ? <p className="call-warn slow" role="alert"><span>{said(why)}</span><button type="button" className="link-btn" onClick={() => setWhy('')}>OK</button></p> : null;
}

/** On the call screen, in Chrome and Edge: put the call in a small window on top of everything else. */
export function FloatButton({ phone = false }: { phone?: boolean }) {
  if (inDesktopApp() || !(canFloat() || canFloatVideo())) return null;
  const open = () => void floatNow?.().catch((e: unknown) => floatFails.forEach((f) => f(e instanceof Error ? e.message : 'This browser can’t show the small window.')));
  if (phone) return <button type="button" onClick={open} aria-label="Small window on top of your other apps"><span><Icon name="external" /></span></button>;
  if (!canFloat()) return <button type="button" className="chip chip-btn" onClick={open} title="Keep the call on top of your other apps" aria-label="Small window on top of your other apps"><Icon name="external" size={13} /></button>;
  return (
    <button type="button" className="chip chip-btn" onClick={() => void floatNow?.()} title="Keep the call on top of your other programs" aria-label="Small window on top of your other programs">
      <Icon name="external" size={13} />
    </button>
  );
}
