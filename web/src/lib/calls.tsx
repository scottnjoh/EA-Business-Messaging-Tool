import { setInCall } from './desktop';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { backend } from './backend';
import { useAuth } from './auth';
import type { Call, CallApi, CallNote, GuestTarget, MediaSession, MediaState } from './types';
import { shareCancelled } from './screenShare';
import { getPrefs, setPrefs } from './prefs';
import { steadyInterval } from './steadyTimer';
import { tr } from './i18n';
import { recordingLength, recordingName, type RecordedPart } from './callRecorder';

/** How often we tell the server we're still in the call. */
const HEARTBEAT_MS = 30_000;

interface Current {
  callId: string;
  conversationId: string;
}

/** The buttons for your own sound, picture and signs. The same for members and guests. */
export interface MediaControls {
  /** What the audio connection reports (who is connected, speaking, muted). */
  media: MediaState | null;
  /** Technical details of the current call's connection, for troubleshooting. */
  details(): string;
  muted: boolean;
  speaker: boolean;
  toggleMute(): void;
  toggleSpeaker(): void;
  /** You're sharing your screen right now. */
  sharing: boolean;
  /** Start sharing (the browser asks what to share), or stop. */
  toggleShare(): Promise<void>;
  /** While you share your screen: include the computer's sound, or stop including it. */
  toggleShareSound(): Promise<void>;
  /** Your camera is on. */
  cameraOn: boolean;
  /** Camera on or off (the browser asks for permission the first time). */
  toggleCamera(): Promise<void>;
  /** Blurs what is behind you on camera, or stops blurring it. Remembered for the next call. */
  setBlur(on: boolean): Promise<void>;
  /** Your hand is up. */
  hand: boolean;
  toggleHand(): void;
  /** Shows an emoji to everyone in the call for a few seconds. */
  react(emoji: string): void;
  /** You are recording this call's sound, since when (ms). */
  recording: number | null;
  /** The others who are recording it. */
  recordingBy: string[];
  /** This device can record, and you may (guests can't). */
  canRecord: boolean;
  toggleRecording(): void;
}

/** A recording on its way to the chat of its call. The sound stays here until it is saved. */
export interface RecordingSave {
  id: string;
  name: string;
  state: 'saving' | 'saved' | 'failed';
  /** Why it failed, in words. */
  error?: string;
}

interface CallsState extends MediaControls {
  /** Live calls first, then history, newest first. */
  calls: Call[];
  /** The call you're in, if any. */
  current: Current | null;
  /** The live call record for `current`. */
  currentCall: Call | null;
  /** The call you just left (or that ended), so the app can show your notes from it. */
  ended: Call | null;
  clearEnded(): void;
  connecting: boolean;
  /** A call ringing for you (and you're not in it). */
  incoming: Call | null;
  /** Goes up each time you start or join a call, so the app can show the call screen. */
  showSeq: number;
  error: string | null;
  clearError(): void;
  /** Recordings being saved, or that couldn't be. */
  recordings: RecordingSave[];
  retryRecording(id: string): void;
  /** Saves it on this device instead (the browser's downloads). */
  downloadRecording(id: string): void;
  dismissRecording(id: string): void;
  /** The live call in a conversation, if there is one. */
  liveIn(conversationId: string): Call | null;
  start(conversationId: string): Promise<void>;
  join(callId: string): Promise<void>;
  leave(): Promise<void>;
  /** Decline a ring; with `reply`, also send that message to the caller. */
  decline(callId: string): Promise<void>;
  /** The link for people without an account. Fails with a message when there can't be one. */
  guestLink(target: GuestTarget): Promise<string>;
  stopGuestLink(target: GuestTarget): Promise<void>;
  /** Let a waiting guest in, or refuse. */
  answerGuest(guestId: string, letIn: boolean): Promise<void>;
  removeGuest(guestId: string): Promise<void>;
  ring(userIds: string[]): Promise<void>;
  /** Remove finished calls from your history, or all of them. */
  hideCalls(callIds: string[]): Promise<void>;
  clearHistory(): Promise<void>;
  listNotes(callId: string): Promise<CallNote[]>;
  saveNote(callId: string, noteId: string | null, body: string): Promise<CallNote>;
  deleteNote(noteId: string): Promise<void>;
  shareNote(noteId: string): Promise<boolean>;
}

const Ctx = createContext<CallsState | null>(null);

export function CallsProvider({ children }: { children: ReactNode }) {
  const { session, workspace } = useAuth();
  const me = session?.userId ?? '';
  const wsRef = useRef('');
  wsRef.current = workspace?.id ?? '';
  const api = useMemo<CallApi | null>(() => (session ? backend.calls(session.userId) : null), [session]);
  const [calls, setCalls] = useState<Call[]>([]);
  const [current, setCurrent] = useState<Current | null>(null);
  const [media, setMedia] = useState<MediaState | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [muted, setMuted] = useState(false);
  const [speaker, setSpeaker] = useState(true);
  const [showSeq, setShowSeq] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [endedId, setEndedId] = useState<string | null>(null);
  const session$ = useRef<MediaSession | null>(null);
  const currentRef = useRef(current);
  currentRef.current = current;

  const fail = (e: unknown) => setError(e instanceof Error ? e.message : 'Something went wrong with the call.');

  // Recordings: each finished part goes into the chat of its call as a file, so it is kept with
  // the company's other files and only the people of that chat can listen to it.
  const [recordings, setRecordings] = useState<RecordingSave[]>([]);
  const parts = useRef(new Map<string, { conversationId: string; part: RecordedPart; name: string }>());
  const setSave = (id: string, to: Partial<RecordingSave>) => setRecordings((l) => l.map((r) => (r.id === id ? { ...r, ...to } : r)));
  const saveRecording = useCallback(async (id: string) => {
    const kept = parts.current.get(id);
    if (!kept) return;
    setSave(id, { state: 'saving', error: undefined });
    try {
      const { part, name, conversationId } = kept;
      const chat = backend.chat(me, wsRef.current);
      const file = await chat.uploadFile(conversationId, new File([part.blob], name, { type: part.blob.type || 'audio/webm' }));
      const which = part.part > 1 || !part.last ? `${tr('Recording of the call')} (${part.part})` : tr('Recording of the call');
      await chat.sendMessage(conversationId, `${which} · ${recordingLength(part.seconds)}`, null, [file.id]);
      parts.current.delete(id);
      setSave(id, { state: 'saved' });
    } catch (e) {
      setSave(id, { state: 'failed', error: e instanceof Error ? e.message : undefined });
    }
  }, [me]);
  const keepRecording = useCallback((conversationId: string, part: RecordedPart) => {
    const id = `${part.since}-${part.part}`;
    const name = recordingName(part, part.blob.type, tr('Call recording'));
    parts.current.set(id, { conversationId, part, name });
    setRecordings((l) => [...l.filter((r) => r.id !== id), { id, name, state: 'saving' }]);
    void saveRecording(id);
  }, [saveRecording]);
  // Closing the page would lose a recording that isn't saved yet: the browser asks first.
  const unsaved = recordings.some((r) => r.state !== 'saved') || !!media?.recording;
  useEffect(() => {
    if (!unsaved) return;
    const ask = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    window.addEventListener('beforeunload', ask);
    return () => window.removeEventListener('beforeunload', ask);
  }, [unsaved]);

  const reload = useCallback(() => {
    if (!api) return;
    api.listCalls().then(setCalls, () => {});
  }, [api]);

  useEffect(() => {
    if (!api) {
      setCalls([]);
      return;
    }
    reload();
    return api.subscribe(reload);
  }, [api, reload]);

  /** Drop the audio connection and forget the current call (no server call). */
  const hangUpLocally = useCallback(() => {
    if (currentRef.current) setEndedId(currentRef.current.callId);
    session$.current?.disconnect();
    session$.current = null;
    currentRef.current = null;
    setCurrent(null);
    setMedia(null);
    setConnecting(false);
    setMuted(false);
    setSpeaker(true);
  }, []);

  /** Joined on the server: now connect the audio. */
  const connect = useCallback(
    async (callId: string, conversationId: string) => {
      if (!api) return;
      // Set the ref now too: the connection can finish before React re-renders.
      currentRef.current = { callId, conversationId };
      setCurrent(currentRef.current);
      setShowSeq((n) => n + 1);
      setConnecting(true);
      reload();
      try {
        const s = await api.connect(callId);
        if (currentRef.current?.callId !== callId) {
          s.disconnect(); // you hung up while it was connecting
          return;
        }
        session$.current = s;
        setMedia(s.state());
        s.onChange(setMedia);
        // Settings -> "Join calls muted".
        if (getPrefs().joinMuted) {
          setMuted(true);
          await s.setMuted(true).catch(() => {});
        }
      } catch (e) {
        fail(e);
        api.leaveCall(callId).catch(() => {});
        hangUpLocally();
      } finally {
        setConnecting(false);
      }
    },
    [api, reload, hangUpLocally],
  );

  const leave = useCallback(async () => {
    const c = currentRef.current;
    if (!c || !api) return;
    hangUpLocally();
    try {
      await api.leaveCall(c.callId);
    } catch (e) {
      fail(e);
    }
    reload();
  }, [api, hangUpLocally, reload]);

  const start = useCallback(
    async (conversationId: string) => {
      if (!api) return;
      if (currentRef.current?.conversationId === conversationId) {
        setShowSeq((n) => n + 1);
        return;
      }
      if (currentRef.current) await leave();
      try {
        const id = await api.startCall(conversationId);
        await connect(id, conversationId);
      } catch (e) {
        fail(e);
      }
    },
    [api, connect, leave],
  );

  const join = useCallback(
    async (callId: string) => {
      if (!api) return;
      if (currentRef.current?.callId === callId) {
        setShowSeq((n) => n + 1);
        return;
      }
      const c = calls.find((x) => x.id === callId);
      if (currentRef.current) await leave();
      try {
        await api.joinCall(callId);
        await connect(callId, c?.conversationId ?? '');
      } catch (e) {
        fail(e);
        reload();
      }
    },
    [api, calls, connect, leave, reload],
  );

  const decline = useCallback(
    async (callId: string) => {
      if (!api) return;
      try {
        await api.declineCall(callId);
      } catch (e) {
        fail(e);
      }
      reload();
    },
    [api, reload],
  );

  // While in a call: check in regularly, and hang up if the call ended elsewhere.
  useEffect(() => {
    if (!api || !current) return;
    const beat = () => api.heartbeat(current.callId).catch(() => {});
    const stop = steadyInterval(beat, HEARTBEAT_MS);
    // Phones pause pages in the background: check in as soon as you're back.
    const onShow = () => document.visibilityState === 'visible' && beat();
    const onHide = () => api.leaveCall(current.callId).catch(() => {});
    window.addEventListener('pagehide', onHide);
    document.addEventListener('visibilitychange', onShow);
    return () => {
      stop();
      window.removeEventListener('pagehide', onHide);
      document.removeEventListener('visibilitychange', onShow);
    };
  }, [api, current]);
  const currentCall = current ? (calls.find((c) => c.id === current.callId) ?? null) : null;
  useEffect(() => {
    if (!current || connecting || !currentCall) return;
    const mine = currentCall.participants.find((p) => p.userId === me);
    if (currentCall.endedAt || (mine && mine.state !== 'joined')) {
      hangUpLocally();
      setError('The call has ended.');
    }
  }, [current, currentCall, connecting, me, hangUpLocally]);

  // Sign-out ends the call.
  useEffect(() => () => session$.current?.disconnect(), [api]);

  const incoming =
    calls.find((c) => !c.endedAt && c.id !== current?.callId && c.participants.some((p) => p.userId === me && p.state === 'ringing')) ?? null;

  // The desktop app doesn't update itself while a call is on or ringing.
  const busy = !!current || !!incoming;
  useEffect(() => {
    setInCall(busy);
    return () => setInCall(false);
  }, [busy]);

  const recordingsApi = {
    recordings,
    retryRecording: (id: string) => void saveRecording(id),
    downloadRecording(id: string) {
      const kept = parts.current.get(id);
      if (!kept) return;
      const url = URL.createObjectURL(kept.part.blob);
      const a = Object.assign(document.createElement('a'), { href: url, download: kept.name });
      document.body.append(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    },
    dismissRecording(id: string) {
      parts.current.delete(id);
      setRecordings((l) => l.filter((r) => r.id !== id));
    },
  };
  const value: CallsState = {
    ...recordingsApi,
    calls,
    current,
    currentCall,
    ended: endedId && !current ? (calls.find((c) => c.id === endedId) ?? null) : null,
    clearEnded: () => setEndedId(null),
    ...mediaControls({ session: session$, media, me, muted, setMuted, speaker, setSpeaker, fail, keep: current?.conversationId ? (p) => keepRecording(current.conversationId, p) : null }),
    connecting,
    incoming,
    showSeq,
    error,
    clearError: () => setError(null),
    liveIn: (conversationId) => calls.find((c) => c.conversationId === conversationId && !c.endedAt && c.participants.some((p) => p.state === 'joined')) ?? null,
    start,
    join,
    leave,
    decline,
    guestLink: (t) => (api ? api.guestLink(t) : Promise.reject(new Error('Not signed in'))),
    async stopGuestLink(t) {
      await api?.stopGuestLink(t).catch(fail);
    },
    async answerGuest(id, letIn) {
      await api?.answerGuest(id, letIn).catch(fail);
      reload();
    },
    async removeGuest(id) {
      await api?.removeGuest(id).catch(fail);
      reload();
    },
    async ring(userIds) {
      if (!api || !current) return;
      try {
        await api.ring(current.callId, userIds);
        reload();
      } catch (e) {
        fail(e);
      }
    },
    async hideCalls(ids) {
      if (!api) return;
      setCalls((all) => all.filter((c) => !c.endedAt || !ids.includes(c.id)));
      try {
        await api.hideCalls(ids);
      } catch (e) {
        fail(e);
      }
      reload();
    },
    async clearHistory() {
      if (!api) return;
      setCalls((all) => all.filter((c) => !c.endedAt));
      try {
        await api.clearCallHistory();
      } catch (e) {
        fail(e);
      }
      reload();
    },
    listNotes: (callId) => (api ? api.listNotes(callId) : Promise.resolve([])),
    saveNote: (callId, noteId, body) => {
      if (!api) return Promise.reject(new Error('Not signed in'));
      return api.saveNote(callId, noteId, body);
    },
    deleteNote: async (noteId) => {
      try {
        await api?.deleteNote(noteId);
      } catch (e) {
        fail(e);
      }
    },
    shareNote: async (noteId) => {
      try {
        await api?.shareNote(noteId);
        return true;
      } catch (e) {
        fail(e);
        return false;
      }
    },
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

/** What the call buttons do, for whoever is connected (see MediaControls). */
export function mediaControls({ session, media, me, muted, setMuted, speaker, setSpeaker, fail, keep }: {
  session: { readonly current: MediaSession | null }; media: MediaState | null; me: string;
  muted: boolean; setMuted(on: boolean): void; speaker: boolean; setSpeaker(on: boolean): void; fail(e: unknown): void;
  /** Where a finished recording goes. Without it (guests), there is no recording. */
  keep?: ((p: RecordedPart) => void) | null;
}): MediaControls {
  const hand = !!media?.participants.find((p) => p.userId === me)?.hand;
  return {
    media, muted, speaker, hand,
    details: () => session.current?.details?.() ?? '',
    toggleMute() {
      setMuted(!muted);
      session.current?.setMuted(!muted).catch(fail);
    },
    toggleSpeaker() {
      setSpeaker(!speaker);
      session.current?.setSpeaker(!speaker);
    },
    sharing: !!media?.screen && media.screen.userId === me,
    async toggleShare() {
      const s = session.current;
      if (!s) return;
      try {
        if (media?.screen?.userId === me) await s.stopScreenShare();
        else await s.startScreenShare();
      } catch (e) {
        // Closing the browser's "choose what to share" window isn't an error.
        if (!shareCancelled(e)) fail(e);
      }
    },
    async toggleShareSound() {
      try {
        await session.current?.setShareSound?.(!media?.screenSound);
      } catch (e) {
        if (!shareCancelled(e)) fail(e);
      }
    },
    toggleHand: () => session.current?.setHand?.(!hand),
    recording: media?.recording?.since ?? null,
    recordingBy: (media?.participants ?? []).filter((p) => p.recording && p.userId !== me).map((p) => p.userId),
    canRecord: !!keep && !!media?.canRecord && !!session.current?.startRecording,
    toggleRecording() {
      const s = session.current;
      if (!s || !keep) return;
      if (media?.recording) return void s.stopRecording?.();
      try {
        s.startRecording?.(keep);
      } catch (e) {
        fail(e);
      }
    },
    react: (emoji) => session.current?.react?.(emoji),
    cameraOn: !!media?.cameraOn,
    async toggleCamera() {
      const s = session.current;
      if (!s) return;
      try {
        await s.setCamera(!media?.cameraOn);
      } catch (e) {
        const name = (e as { name?: string })?.name;
        fail(name === 'NotAllowedError' ? new Error('Camera blocked. Allow the camera for this site in your browser, then try again.')
          : name === 'NotFoundError' ? new Error('No camera found on this device.') : e);
      }
    },
    async setBlur(on) {
      try {
        await session.current?.setBlur?.(on);
        setPrefs({ blur: on });
      } catch {
        setPrefs({ blur: false });
        fail(new Error('Background blur doesn’t work on this device.'));
      }
    },
  };
}

export function useCalls(): CallsState {
  const v = useContext(Ctx);
  if (!v) throw new Error('useCalls must be used inside CallsProvider');
  return v;
}

/** "12:47" or "1:02:05" since `since`. */
export function callClock(since: string, now = Date.now()): string {
  const s = Math.max(0, Math.floor((now - Date.parse(since)) / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return h ? `${h}:${pad(m)}:${pad(sec)}` : `${m}:${pad(sec)}`;
}

/** "14 min", "1 h 5 min", "under a minute" for a finished call. */
export function callLength(from: string, to: string): string {
  const min = Math.round((Date.parse(to) - Date.parse(from)) / 60_000);
  if (min < 1) return tr('under a minute');
  if (min < 60) return `${min} min`;
  return `${Math.floor(min / 60)} h${min % 60 ? ` ${min % 60} min` : ''}`;
}

/** Ticks every second while mounted, for live timers. */
export function useNow(every = 1000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), every);
    return () => window.clearInterval(t);
  }, [every]);
  return now;
}
