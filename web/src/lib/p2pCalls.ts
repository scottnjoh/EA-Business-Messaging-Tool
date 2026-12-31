import { appNote } from './desktop';
import { iphoneApp } from './phoneCall';
import { canRecord, startRecorder, type CallRecorder } from './callRecorder';
import type { ConnectionQuality, LiveParticipant, MediaSession, MediaState, ScreenShare } from './types';
import { NO_SOUND_MESSAGE, PHONE_SHARE_MESSAGE, canShareSound, isPhoneBrowser, shareOptions, surfaceTitle } from './screenShare';
import { noteCall } from './problems';
import { openCamera, type Camera } from './camera';
import { getPrefs } from './prefs';
import { preferVp8, sending } from './codecs';
import { LINE_MS, keepLastCall, limitSender, limits, lineGuard, lineQuality, lineReader, quietWhenSilent, type LineReading } from './callLine';

/**
 * Direct calls: audio, video and screens go straight between the people in a call
 * (WebRTC, a "mesh": everyone connects to everyone, which suits up to about 6 people).
 * Nothing goes through a media server, so there is no call service to pay for.
 *
 * The browsers find each other by swapping short messages over a signalling channel
 * (a private room per call on the EA Meet server; only members of the call's
 * conversation can join it, see server/src/realtime.mjs). The media itself is encrypted
 * between the browsers (DTLS-SRTP).
 */

/** What a call needs from the signalling channel. */
export interface Signaling {
  /** Joins; `onPeers` gets everyone else connected (and who was taken out for good), `onMessage` messages meant for everyone or for you. */
  join(onPeers: (ids: string[], gone?: string[]) => void, onMessage: (m: Signal) => void): Promise<void>;
  /** May report whether the message went out ('ok'), for the call details. */
  send(m: Signal): void | Promise<string>;
  /** Tells the server how the call went, once, when it is over for you. */
  report?(r: CallReport): void;
  leave(): void;
}

/** For the owner's console (server/src/agents.mjs): numbers only, nothing about who or what was said. Times in seconds. */
export interface CallReport {
  seconds: number;
  /** How many others you met, and with how many of them it never connected. */
  people: number;
  failed: number;
  /** The longest time without a connection that had worked before. */
  cut: number;
  /** How long the line was poor. */
  rough: number;
  noMic: boolean;
}

/** Your mic/camera/screen state, sent to the others whenever it changes. */
interface PeerInfo {
  muted: boolean;
  speaking: boolean;
  /** Stream ids of your camera and screen while they're on. */
  cam: string | null;
  screen: string | null;
  screenTitle: string;
  /** When the screen share started, so everyone shows the newest presenter. */
  screenAt: number;
  /** When the hand went up, or 0. Missing from older apps. */
  hand?: number;
  /** Since when you record the call's sound, or 0. Everyone is told. */
  rec?: number;
  /** Your phone has another app in front and has turned the microphone off (phoneCall.ts). */
  away?: boolean;
  /** Who doesn't get your camera for now, because the line to them is too slow. */
  paused?: string[];
}

/** `sid` is new each time someone joins, so a rejoin (reload, reconnect) is told apart from the old connection. */
export type Signal = { from: string; sid: string } & (
  | { kind: 'state'; info: PeerInfo }
  | { kind: 'bye' }
  | { kind: 'react'; emoji: string }
  | { kind: 'sdp'; to: string; type: RTCSdpType; sdp: string }
  | { kind: 'ice'; to: string; candidate: RTCIceCandidateInit }
);
type Outgoing = Signal extends infer S ? (S extends Signal ? Omit<S, 'from' | 'sid'> : never) : never;

/** What people can send during a call. Anything else that arrives is ignored. */
export const REACTIONS = ['👍', '👏', '❤️', '😂', '🎉', '😮'];
/** How long a reaction shows. */
export const REACTION_MS = 4000;

/** Someone missing from the channel for this long (and not connected to you) has left. Short gaps are network blips. */
const GONE_MS = 20_000;

interface Peer {
  pc: RTCPeerConnection;
  /** When this connection was started, to tell "still connecting" from "can't connect". */
  since: number;
  /** For the call details: what kinds of connection routes we found, ICE errors, candidates received. */
  localTypes: Record<string, number>;
  iceErrors: string[];
  remoteCands: number;
  /** Their join id (see Signal). */
  sid: string;
  /** When they dropped off the channel, while we wait to see if they come back. */
  goneTimer: number;
  /** The "polite" side gives way when both offer at once (WebRTC "perfect negotiation"). */
  polite: boolean;
  makingOffer: boolean;
  ignoreOffer: boolean;
  /** Messages are handled one at a time, in order. */
  queue: Promise<void>;
  audio: HTMLAudioElement;
  streams: Map<string, MediaStream>;
  senders: { mic?: RTCRtpSender; cam?: RTCRtpSender; screen?: RTCRtpSender };
  info: PeerInfo;
  reaction: string | null;
  reactionTimer: number;
  read: () => Promise<LineReading>;
  line: LineReading | null;
  guard: ReturnType<typeof lineGuard>;
  /** When the connection last stopped working (0 while it works), and when it was last tried again. */
  downSince: number;
  triedAt: number;
  /** For the call details: how bad it got. */
  worst: { loss: number; rtt: number; slow: number; drops: number };
  /** When they were last in the call's channel, if they are missing now. */
  goneAt: number;
}

/** Not connected after this long means the network is blocking the direct connection. */
const CONNECT_MS = 15_000;
/** Without sound this long, the connection is made again, and again after each further wait. */
const REDIAL_MS = 4000;
const REDIAL_AGAIN_MS = 5000;
/** One side makes the first offer; the other only does so when none came in this time. */
const FIRST_OFFER_MS = 3000;

const STUN: RTCIceServer[] = [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun.cloudflare.com:3478'] }];

export async function p2pMedia(sig: Signaling, userId: string, relays: RTCIceServer[] = []): Promise<MediaSession> {
  const { micId, speakerId, camId } = getPrefs();
  const iceServers = [...STUN, ...relays];
  const subs = new Set<(s: MediaState) => void>();
  const peers = new Map<string, Peer>();
  // Starts with the join time, so a newer join sorts after an older one.
  const sid = String(Date.now()).padStart(15, '0') + Math.random().toString(36).slice(2, 8);
  // Counters for "Copy call details", to see where a call that won't connect gets stuck.
  const log = { sent: {} as Record<string, number>, sendFailed: {} as Record<string, number>, got: {} as Record<string, number>, rejoins: 0, presence: '' };
  const bump = (o: Record<string, number>, k: string) => { o[k] = (o[k] ?? 0) + 1; };
  const send = (m: Outgoing) => {
    bump(log.sent, m.kind);
    const r = sig.send({ ...m, from: userId, sid } as Signal);
    if (r) void r.then((status) => { if (status !== 'ok') bump(log.sendFailed, `${m.kind}:${status}`); });
  };
  // How the call went, over everyone who was in it (see CallReport).
  const met = new Map<string, boolean>(); // whether it ever connected; only people who were there long enough to tell
  const went = { cut: 0, rough: 0, told: false };
  /** Time without a connection that had worked. Someone who left the call is no cut. */
  const noteCut = (p: Peer, until: number) => {
    if (p.line && p.downSince) went.cut = Math.max(went.cut, (p.goneAt || until) - p.downSince);
  };
  const noteEnd = (id: string, p: Peer) => {
    noteCut(p, Date.now());
    const ok = met.get(id) || p.pc.connectionState === 'connected';
    if (ok || (p.goneAt || Date.now()) - p.since > CONNECT_MS) met.set(id, ok);
  };
  const report = () => {
    if (went.told) return;
    for (const [id, p] of peers) noteEnd(id, p);
    if (!met.size) return; // nobody else came
    went.told = true;
    const s = (ms: number) => Math.round(ms / 1000);
    const r = {
      seconds: s(Date.now() - Number(sid.slice(0, 15))), people: met.size, failed: [...met.values()].filter((ok) => !ok).length,
      cut: s(went.cut), rough: s(went.rough), noMic: !!micError,
    };
    sig.report?.(r);
    noteCall(r);
  };
  const box = document.createElement('div');
  box.hidden = true;
  document.body.appendChild(box);

  let micError: string | null = null;
  let mic: MediaStream | null = null;
  const openMic = () => navigator.mediaDevices.getUserMedia({
    // "all": take out everything the computer plays (a video, music), not only the call's voices.
    // Browsers that don't know it read it as "true".
    audio: { deviceId: micId ? { ideal: micId } : undefined, echoCancellation: { ideal: 'all' } as unknown as boolean, noiseSuppression: true, autoGainControl: true },
  });
  if (!navigator.mediaDevices?.getUserMedia) {
    // For example the small browser inside some phone apps.
    micError = 'This browser can’t use a microphone, so others can’t hear you. Open EA Meet in Safari or Chrome instead.';
  } else {
    try {
      mic = await openMic();
    } catch {
      micError = 'Your microphone isn’t available, so others can’t hear you. Check your browser’s microphone permission.';
    }
  }
  let micTrack = mic?.getAudioTracks()[0] ?? null;

  let muted = false;
  let speaker = true;
  let speaking = false;
  /** Your camera and screen. Their stream ids stay the same while you turn them on and off. */
  const camStream = new MediaStream();
  const screenStream = new MediaStream();
  let camera: Camera | null = null;
  let left = false;
  let camTrack: MediaStreamTrack | null = null;
  let screenTrack: MediaStreamTrack | null = null;
  let screenTitle = '';
  /** What the computer plays, mixed with your voice into the one sound the others get, so every version of the app hears it. */
  let sound: { ctx: AudioContext; track: MediaStreamTrack; voice: MediaStreamAudioSourceNode | null; out: MediaStreamAudioDestinationNode } | null = null;
  const voiceStream = new MediaStream();
  let screenAt = 0;
  let hand = 0;
  let recorder: CallRecorder | null = null;
  /** What the others get from you: your voice, with the computer's sound while you share it. */
  const heardTrack = () => sound?.out.stream.getAudioTracks()[0] ?? micTrack;
  const recordMe = () => { const t = heardTrack(); recorder?.hear(userId, t ? new MediaStream([t]) : null); };
  let reaction: string | null = null;
  let reactionTimer = 0;

  const myInfo = (): PeerInfo => ({
    muted, speaking: speaking && !muted,
    cam: camTrack ? camStream.id : null,
    screen: screenTrack ? screenStream.id : null,
    screenTitle, screenAt, hand, rec: recorder?.since ?? 0, away: iphoneApp() && document.hidden,
    paused: [...peers].filter(([, p]) => p.guard.paused).map(([id]) => id),
  });

  let soundBlocked = false;
  const link = (p: Peer): 'connecting' | 'connected' | 'failed' => {
    const s = p.pc.connectionState;
    if (s === 'connected') return 'connected';
    if (s === 'failed' || Date.now() - p.since > CONNECT_MS) return 'failed';
    return 'connecting';
  };
  /** Browsers may refuse to play sound until you touch the page: try again on the next tap or key. */
  const playAll = () => {
    let blocked = false;
    const tries = [...peers.values()].filter((p) => p.audio.srcObject).map((p) => p.audio.play().catch(() => { blocked = true; }));
    void Promise.all(tries).then(() => {
      if (blocked !== soundBlocked) {
        soundBlocked = blocked;
        publish();
      }
      if (blocked) {
        document.addEventListener('pointerdown', playAll, { once: true });
        document.addEventListener('keydown', playAll, { once: true });
      }
    });
  };

  const quality = (): ConnectionQuality => {
    const states = [...peers.values()].map((p) => p.pc.connectionState);
    if (states.some((s) => s === 'failed')) return 'lost';
    if (states.some((s) => s === 'disconnected')) return 'poor';
    if (states.some((s) => s === 'new' || s === 'connecting')) return 'connecting';
    const order: ConnectionQuality[] = ['excellent', 'good', 'poor'];
    return order[Math.max(0, ...[...peers.values()].map((p) => order.indexOf(lineQuality(p.line, p.guard.paused))))];
  };
  /** They stopped sending you their camera because the line is too slow. */
  const pausedByThem = (p: Peer) => !!p.info.cam && !!p.info.paused?.includes(userId);

  const state = (): MediaState => {
    const others = [...peers.entries()];
    const video = (p: Peer) => (p.info.cam && !pausedByThem(p) ? p.streams.get(p.info.cam) ?? null : null);
    const theirScreens = others
      .filter(([, p]) => p.info.screen && p.streams.has(p.info.screen))
      .sort(([, a], [, b]) => a.info.screenAt - b.info.screenAt)
      .map(([id, p]): ScreenShare => ({ userId: id, stream: p.streams.get(p.info.screen!)!, title: p.info.screenTitle }));
    const mine: ScreenShare | null = screenTrack ? { userId, stream: new MediaStream([screenTrack]), title: screenTitle } : null;
    const failed = others.filter(([, p]) => link(p) === 'failed');
    return {
      quality: quality(),
      micError,
      soundBlocked,
      linkError: failed.length
        ? 'The call can’t connect, so you won’t hear each other yet. Try another network (for example mobile data). If it keeps happening, press “Report a problem”.'
        : null,
      screenSound: canShareSound() ? !!sound : undefined,
      cameraOn: !!camTrack,
      recording: recorder ? { since: recorder.since } : null,
      canRecord: canRecord(),
      videoPaused: others.some(([, p]) => pausedByThem(p) || (camTrack && p.guard.paused)),
      screen: mine ?? theirScreens[theirScreens.length - 1] ?? null,
      participants: [
        { userId, speaking: speaking && !muted, muted, video: camTrack ? new MediaStream([camTrack]) : null, hand: hand || null, reaction, recording: !!recorder },
        ...others.map(([id, p]): LiveParticipant => ({ userId: id, speaking: p.info.speaking, muted: p.info.muted, video: video(p), link: link(p), away: !!p.info.away, videoPaused: pausedByThem(p), hand: p.info.hand || null, reaction: p.reaction, recording: !!p.info.rec })),
      ],
    };
  };
  let last: MediaState | null = null;
  const publish = () => {
    // Keep the same MediaStream objects between updates, so videos don't restart.
    const s = state();
    if (last) {
      for (const p of s.participants) {
        const old = last.participants.find((o) => o.userId === p.userId);
        if (old?.video && p.video && old.video.getTracks()[0] === p.video.getTracks()[0]) p.video = old.video;
      }
      if (last.screen?.stream && s.screen?.stream && last.screen.stream.getTracks()[0] === s.screen.stream.getTracks()[0]) s.screen = last.screen;
    }
    last = s;
    subs.forEach((f) => f(s));
  };
  const sendState = () => send({ kind: 'state', info: myInfo() });
  const sendSdp = (id: string, d: RTCSessionDescription | null) => { if (d) send({ kind: 'sdp', to: id, type: d.type, sdp: quietWhenSilent(d.sdp) }); };

  /** Sound first: how much of the line the microphone, camera and screen may use. */
  const tune = (p: Peer) => {
    const max = limits(peers.size, p.guard.camera);
    void limitSender(p.senders.mic, max.mic, true, true);
    void limitSender(p.senders.cam, max.cam, !p.guard.paused);
    void limitSender(p.senders.screen, max.screen);
  };

  /** A connection that stopped, or never came up: set it up again. The first try may itself have got lost. */
  const redial = (id: string, p: Peer) => {
    p.triedAt = Date.now();
    if (p.pc.signalingState === 'closed') return;
    if (p.pc.signalingState === 'have-local-offer') sendSdp(id, p.pc.localDescription);
    else p.pc.restartIce();
  };

  const lookAtLines = async () => {
    const before = quality() + myInfo().paused!.join();
    let poor = false;
    await Promise.all([...peers].map(async ([id, p]) => {
      const now = Date.now();
      if (p.pc.connectionState === 'connected') {
        noteCut(p, now);
        p.downSince = 0;
        met.set(id, true);
        p.line = await p.read().catch(() => null);
        if (!p.line) return;
        const was = p.guard.paused;
        if (p.guard.feed(p.line, now) === 'paused' && !was) p.worst.slow++;
        p.worst.loss = Math.max(p.worst.loss, p.line.lossIn, p.line.lossOut);
        p.worst.rtt = Math.max(p.worst.rtt, p.line.rtt);
        poor ||= lineQuality(p.line, p.guard.paused) === 'poor';
        tune(p);
      } else if (p.pc.connectionState !== 'closed') {
        if (!p.downSince) p.downSince = p.line ? now : p.since;
        // The first set-up gets longer than one that already worked. One side waits a little more, so they don't both try at once.
        if (now - p.downSince > (p.line ? REDIAL_MS : REDIAL_AGAIN_MS) && now - p.triedAt > REDIAL_AGAIN_MS + (p.polite ? 1500 : 0)) redial(id, p);
      }
    }));
    if (left) return;
    if (poor) went.rough += LINE_MS;
    keepLastCall(session.details!());
    if (before !== quality() + myInfo().paused!.join()) {
      sendState();
      publish();
    }
  };
  const lineTimer = window.setInterval(() => void lookAtLines(), LINE_MS);

  const addPeer = (id: string, theirSid = ''): Peer | null => {
    const existing = peers.get(id);
    if (existing && (!theirSid || !existing.sid || existing.sid === theirSid)) {
      if (theirSid) existing.sid = theirSid;
      return existing;
    }
    // Someone with the call open twice (two tabs or devices): talk to their newest one only,
    // instead of starting over each time a message comes from the other.
    if (existing && theirSid < existing.sid) return null;
    // They rejoined: their old connection is gone, start a fresh one.
    if (existing) {
      log.rejoins++;
      removePeer(id);
    }
    const pc = new RTCPeerConnection({ iceServers });
    const audio = document.createElement('audio');
    audio.autoplay = true;
    audio.muted = !speaker;
    box.appendChild(audio);
    // A pause key on the keyboard, or another program taking the speaker, may pause it: a call goes on.
    audio.addEventListener('pause', () => window.setTimeout(() => { if (peers.get(id)?.audio === audio && audio.paused) playAll(); }, 300));
    if (speakerId) (audio as HTMLAudioElement & { setSinkId?: (id: string) => Promise<void> }).setSinkId?.(speakerId).catch(() => {});
    const p: Peer = {
      pc, since: Date.now(), localTypes: {}, iceErrors: [], remoteCands: 0, sid: theirSid, goneTimer: 0, polite: userId > id, makingOffer: false, ignoreOffer: false, queue: Promise.resolve(), audio, streams: new Map(), senders: {},
      info: { muted: false, speaking: false, cam: null, screen: null, screenTitle: '', screenAt: 0 },
      reaction: null, reactionTimer: 0,
      read: lineReader(pc), line: null, guard: lineGuard(), downSince: 0, triedAt: Date.now(), worst: { loss: 0, rtt: 0, slow: 0, drops: 0 }, goneAt: 0,
    };
    peers.set(id, p);

    const heard = sound?.out.stream.getAudioTracks()[0] ?? micTrack;
    if (heard) p.senders.mic = pc.addTrack(heard, mic ?? voiceStream);
    else pc.addTransceiver('audio', { direction: 'recvonly' }); // still hear the others
    if (camTrack) p.senders.cam = pc.addTrack(camTrack, camStream);
    if (screenTrack) p.senders.screen = pc.addTrack(screenTrack, screenStream);

    const offer = async () => {
      try {
        p.makingOffer = true;
        preferVp8(pc);
        await pc.setLocalDescription();
        sendSdp(id, pc.localDescription);
      } catch {
        /* a newer negotiation replaces this one */
      } finally {
        p.makingOffer = false;
      }
    };
    // Two first offers at the same moment: one side has to take its own back, and Chrome then sometimes
    // never looks for a route again, so the two never hear each other. So one side waits for the other's.
    let waited = !p.polite;
    pc.onnegotiationneeded = () => {
      if (waited || pc.remoteDescription) return void offer();
      window.setTimeout(() => {
        waited = true;
        if (pc.signalingState === 'stable' && !pc.remoteDescription) void offer();
      }, FIRST_OFFER_MS);
    };
    pc.onicecandidateerror = (e) => {
      const ev = e as RTCPeerConnectionIceErrorEvent;
      if (p.iceErrors.length < 6) p.iceErrors.push(`${ev.url ?? ''} ${ev.errorCode} ${ev.errorText ?? ''}`.trim());
    };
    pc.onicecandidate = (e) => {
      if (e.candidate) bump(p.localTypes, e.candidate.type ?? '?');
      if (e.candidate) send({ kind: 'ice', to: id, candidate: e.candidate.toJSON() });
    };
    pc.ontrack = (e) => {
      const stream = e.streams[0] ?? new MediaStream([e.track]);
      p.streams.set(stream.id, stream);
      if (e.track.kind === 'audio') {
        audio.srcObject = stream;
        recorder?.hear(id, stream);
        playAll();
      }
      publish();
    };
    pc.onconnectionstatechange = () => {
      // A dropped connection reconnects by itself where it can.
      if (pc.connectionState === 'failed') redial(id, p);
      if (pc.connectionState === 'disconnected') p.worst.drops++;
      if (pc.connectionState === 'connected') tune(p);
      publish();
    };
    window.setTimeout(publish, CONNECT_MS + 500); // show "can't connect" if it's still not up
    sendState(); // tell the newcomer what you're sharing
    return p;
  };

  function removePeer(id: string) {
    const p = peers.get(id);
    if (!p) return;
    noteEnd(id, p);
    window.clearTimeout(p.goneTimer);
    window.clearTimeout(p.reactionTimer);
    p.pc.close();
    p.audio.remove();
    recorder?.hear(id, null);
    peers.delete(id);
  }

  const handle = async (m: Signal) => {
    if (m.from !== userId) bump(log.got, m.kind === 'sdp' ? `sdp-${m.type}` : m.kind);
    if (m.from === userId) return;
    if (m.kind === 'bye') {
      if (peers.get(m.from)?.sid === m.sid) removePeer(m.from);
      publish();
      return;
    }
    if (m.kind === 'state') {
      const p = addPeer(m.from, m.sid);
      if (p) p.info = m.info;
      publish();
      return;
    }
    if (m.kind === 'react') {
      const p = peers.get(m.from);
      if (!p || !REACTIONS.includes(m.emoji)) return;
      window.clearTimeout(p.reactionTimer);
      p.reaction = m.emoji;
      p.reactionTimer = window.setTimeout(() => { p.reaction = null; publish(); }, REACTION_MS);
      publish();
      return;
    }
    if (m.to !== userId) return;
    const p = addPeer(m.from, m.sid);
    if (!p) return;
    p.queue = p.queue.then(async () => {
      const { pc } = p;
      if (m.kind === 'sdp') {
        const collision = m.type === 'offer' && (p.makingOffer || pc.signalingState !== 'stable');
        p.ignoreOffer = !p.polite && collision;
        if (p.ignoreOffer) return;
        await pc.setRemoteDescription({ type: m.type, sdp: m.sdp });
        if (m.type === 'offer') {
          preferVp8(pc);
          await pc.setLocalDescription();
          sendSdp(m.from, pc.localDescription);
        }
      } else {
        try {
          p.remoteCands++;
          await pc.addIceCandidate(m.candidate);
        } catch (e) {
          if (!p.ignoreOffer) throw e;
        }
      }
    }).catch(() => {});
  };

  // Your own speaking ring (and the others' through your state messages).
  let stopLevel = () => {};
  let wakeLevel = () => {}; // iPhones pause it during a phone call
  const watchLevel = (heard: MediaStream) => {
    stopLevel();
    stopLevel = wakeLevel = () => {};
    try {
      const ctx = new AudioContext();
      wakeLevel = () => void ctx.resume?.().catch(() => {});
      wakeLevel();
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 512;
      ctx.createMediaStreamSource(heard).connect(analyser);
      const buf = new Uint8Array(analyser.fftSize);
      let quietSince = 0;
      const t = window.setInterval(() => {
        analyser.getByteTimeDomainData(buf);
        let peak = 0;
        for (const v of buf) peak = Math.max(peak, Math.abs(v - 128));
        const loud = peak > 12 && !muted;
        // Stay "speaking" through short pauses, so the ring doesn't flicker.
        const now = loud || (speaking && Date.now() - quietSince < 600);
        if (loud) quietSince = Date.now();
        if (now !== speaking) {
          speaking = now;
          sendState();
          publish();
        }
      }, 150);
      stopLevel = () => {
        window.clearInterval(t);
        void ctx.close();
      };
    } catch {
      /* no speaking ring, the call still works */
    }
  };

  // A phone call, or unplugged headphones, can end the microphone for good in the middle of a call.
  // It is opened again at once, or when you come back to EA Meet.
  /** What the microphone really got: "echo all" means the computer's own sound is taken out too. */
  const micNote = () => {
    if (!micTrack) return 'none';
    const t = micTrack as MediaStreamTrack & { getCapabilities?(): { echoCancellation?: unknown } };
    const s = t.getSettings?.() ?? {};
    return `echo ${String(s.echoCancellation)} (can ${JSON.stringify(t.getCapabilities?.().echoCancellation ?? '?')}), noise ${String(s.noiseSuppression)}, level ${String(s.autoGainControl)}, ${micTrack.readyState}, muted ${String(muted)}, computer sound ${String(!!sound)}`;
  };
  let reopening = false;
  async function micAgain() {
    if (left || reopening || micTrack?.readyState !== 'ended') return;
    reopening = true;
    try {
      const fresh = await openMic();
      if (left) return fresh.getTracks().forEach((t) => t.stop());
      mic = fresh;
      micTrack = fresh.getAudioTracks()[0];
      micTrack.enabled = !muted;
      micTrack.addEventListener?.('ended', () => void micAgain());
      micError = null;
      if (sound) mixVoice();
      else await sendHeard(micTrack);
      watchLevel(fresh);
    } catch {
      micError = 'Your microphone stopped, so others can’t hear you. Close other apps that use it, then come back to EA Meet.';
    } finally {
      reopening = false;
      if (!left) publish();
    }
  }
  if (mic) {
    watchLevel(mic);
    micTrack?.addEventListener?.('ended', () => void micAgain());
  }
  const back = () => {
    if (document.hidden || left) return;
    playAll();
    if (micTrack?.readyState === 'ended') void micAgain();
    else wakeLevel();
  };
  document.addEventListener('visibilitychange', back);
  // An iPhone stops an app on its home screen in the background: the others are told, if there is time.
  const awayOrBack = () => { if (!left && iphoneApp()) sendState(); };
  document.addEventListener('visibilitychange', awayOrBack);
  // The chosen speaker or headset was unplugged: carry on with the computer's own.
  const devices = navigator.mediaDevices as MediaDevices | undefined;
  const speakersChanged = async () => {
    const all = await devices!.enumerateDevices().catch(() => []);
    if (left || !all.length) return;
    const id = all.some((d) => d.kind === 'audiooutput' && d.deviceId === speakerId) ? speakerId : '';
    for (const p of peers.values()) await (p.audio as HTMLAudioElement & { setSinkId?: (id: string) => Promise<void> }).setSinkId?.(id).catch(() => {});
    if (!left) playAll();
  };
  devices?.addEventListener?.('devicechange', speakersChanged);
  window.addEventListener('pagehide', report); // the page was closed during the call

  await sig.join((ids, gone = []) => {
    gone.forEach(removePeer);
    log.presence = `${ids.length} here (${ids.map((i) => i.slice(0, 8)).join(', ')})`;
    for (const id of ids) {
      if (id === userId) continue;
      const p = addPeer(id);
      if (!p) continue;
      window.clearTimeout(p.goneTimer);
      p.goneTimer = 0;
      p.goneAt = 0;
    }
    // Someone missing from the channel may only have lost their connection to it for a
    // moment (a phone switching networks, a hidden browser tab): wait before dropping them.
    for (const [id, p] of peers) {
      if (ids.includes(id) || p.goneTimer) continue;
      p.goneAt = Date.now();
      p.goneTimer = window.setTimeout(() => {
        p.goneTimer = 0;
        if (p.pc.connectionState === 'connected') return; // still talking directly: keep them
        removePeer(id);
        publish();
      }, GONE_MS);
    }
    publish();
  }, (m) => void handle(m));
  sendState();
  publish();

  /** Sends a camera or screen track to everyone (null stops it). */
  const setVideo = async (which: 'cam' | 'screen', track: MediaStreamTrack | null) => {
    for (const p of peers.values()) {
      const sender = p.senders[which];
      if (sender) await sender.replaceTrack(track);
      else if (track) p.senders[which] = p.pc.addTrack(track, which === 'cam' ? camStream : screenStream);
      tune(p);
    }
  };

  /** Changes what the others hear from you (null = nothing). */
  async function sendHeard(track: MediaStreamTrack | null) {
    recorder?.hear(userId, track ? new MediaStream([track]) : null);
    for (const p of peers.values()) {
      if (p.senders.mic) await p.senders.mic.replaceTrack(track).catch(() => {}); // they may just have left
      else if (track) p.senders.mic = p.pc.addTrack(track, voiceStream);
    }
  }
  function mixVoice() {
    if (!sound) return;
    sound.voice?.disconnect();
    sound.voice = micTrack ? sound.ctx.createMediaStreamSource(new MediaStream([micTrack])) : null;
    sound.voice?.connect(sound.out);
  }
  async function startSound(track: MediaStreamTrack) {
    const ctx = new AudioContext();
    void ctx.resume?.().catch(() => {});
    sound = { ctx, track, voice: null, out: ctx.createMediaStreamDestination() };
    ctx.createMediaStreamSource(new MediaStream([track])).connect(sound.out);
    mixVoice();
    track.addEventListener('ended', () => { if (sound?.track === track) void stopSound().then(publish); });
    await sendHeard(sound.out.stream.getAudioTracks()[0]);
  }
  async function stopSound() {
    if (!sound) return;
    const s = sound;
    sound = null;
    s.track.stop();
    await sendHeard(micTrack);
    void s.ctx.close();
  }

  /** Asks what to share and shares it. */
  async function share(withSound: boolean) {
    if (isPhoneBrowser()) throw new Error(PHONE_SHARE_MESSAGE);
    if (!navigator.mediaDevices?.getDisplayMedia) throw new Error('This browser can’t share screens. Try Chrome, Edge or Firefox on a computer.');
    const s = await navigator.mediaDevices.getDisplayMedia(shareOptions(withSound));
    if (left) return s.getTracks().forEach((t) => t.stop());
    const track = s.getVideoTracks()[0];
    track.contentHint = 'detail';
    // Also fires when you press the browser's own "Stop sharing" button.
    track.addEventListener('ended', () => { if (screenTrack === track) void stopScreen(); });
    screenTrack?.stop();
    screenTrack = track;
    screenTitle = surfaceTitle(track);
    screenAt = Date.now();
    await stopSound();
    await setVideo('screen', track);
    const played = withSound ? s.getAudioTracks()[0] : undefined;
    if (played) await startSound(played);
    sendState();
    publish();
    if (withSound && !played) throw new Error(NO_SOUND_MESSAGE);
  }

  async function stopScreen() {
    if (!screenTrack) return;
    await stopSound();
    if (!screenTrack) return;
    screenTrack.stop();
    screenTrack = null;
    screenTitle = '';
    await setVideo('screen', null);
    sendState();
    publish();
  }

  const session: MediaSession = {
    state,
    onChange(cb) {
      subs.add(cb);
      return () => subs.delete(cb);
    },
    async setMuted(m) {
      muted = m;
      if (micTrack) micTrack.enabled = !m;
      if (m) speaking = false;
      sendState();
      publish();
    },
    setSpeaker(on) {
      speaker = on;
      for (const p of peers.values()) p.audio.muted = !on;
      publish();
    },
    setHand(up) {
      hand = up ? hand || Date.now() : 0;
      sendState();
      publish();
    },
    startRecording(deliver) {
      if (recorder || left) return;
      recorder = startRecorder(deliver);
      recordMe();
      for (const [id, p] of peers) if (p.audio.srcObject) recorder.hear(id, p.audio.srcObject as MediaStream);
      sendState();
      publish();
    },
    async stopRecording() {
      const r = recorder;
      if (!r) return;
      recorder = null;
      if (!left) { sendState(); publish(); }
      await r.stop();
    },
    react(emoji) {
      if (!REACTIONS.includes(emoji)) return;
      window.clearTimeout(reactionTimer);
      reaction = emoji;
      reactionTimer = window.setTimeout(() => { reaction = null; publish(); }, REACTION_MS);
      send({ kind: 'react', emoji });
      publish();
    },
    startScreenShare: () => share(false),
    stopScreenShare: stopScreen,
    async setShareSound(on) {
      if (!screenTrack || on === !!sound) return;
      if (on) return share(true); // the browser only gives the sound together with a new choice
      await stopSound();
      publish();
    },
    async setCamera(on) {
      if (on && !camTrack) {
        // 360p keeps a call with several cameras light on everyone's connection.
        const opened = await openCamera({ deviceId: camId ? { ideal: camId } : undefined, facingMode: 'user', width: { ideal: 640 }, height: { ideal: 360 }, frameRate: { ideal: 24 } }, () => void session.setCamera(false));
        if (left || camera) return opened.stop(); // hung up, or pressed twice, while it was starting
        camera = opened;
        camTrack = camera.track;
        await setVideo('cam', camTrack);
      } else if (!on && camTrack) {
        camera?.stop();
        camera = null;
        camTrack = null;
        await setVideo('cam', null);
      }
      sendState();
      publish();
    },
    async setBlur(on) {
      const c = camera;
      if (!c) return;
      await c.setBlur(on);
      if (camera !== c) return; // turned off meanwhile
      camTrack = c.track;
      await setVideo('cam', camTrack);
      publish();
    },
    details() {
      const lines = [
        `${new Date().toISOString().slice(0, 16)}Z · in the call ${Math.round((Date.now() - Number(sid.slice(0, 15))) / 60_000)} min · ${navigator.userAgent.replace(/^Mozilla\/5\.0 /, '').slice(0, 90)}`,
        `${appNote()} · small window setting ${String(getPrefs().miniCall)}`,
        `microphone: ${micNote()}`,
        `me ${userId.slice(0, 8)} · relays ${relays.length} (${relays.flatMap((r) => [r.urls].flat()).filter((u) => /^turns?:/.test(u)).length} turn urls)`,
        `channel: ${log.presence || '?'}`,
        `sent ${JSON.stringify(log.sent)} failed ${JSON.stringify(log.sendFailed)}`,
        `got ${JSON.stringify(log.got)} · rejoins ${log.rejoins}`,
      ];
      for (const [id, p] of peers) {
        lines.push(
          `peer ${id.slice(0, 8)}: ${p.pc.connectionState}/${p.pc.iceConnectionState}/${p.pc.signalingState}, ${Math.round((Date.now() - p.since) / 1000)}s, ` +
            `mine ${JSON.stringify(p.localTypes)}, theirs ${p.remoteCands}, tracks ${p.streams.size}, audio ${p.audio.paused ? 'paused' : 'playing'}, sending ${sending(p.pc)}`,
        );
        const pct = (n: number) => `${Math.round(n * 100)}%`;
        const l = p.line;
        lines.push(`  line: ${l ? `can send ${l.kbps ?? '?'} kbps, lost ${pct(l.lossIn)} in ${pct(l.lossOut)} out, ${l.rtt} ms` : 'not known yet'} · worst: lost ${pct(p.worst.loss)}, ${p.worst.rtt} ms, video paused ${p.worst.slow}x, dropped ${p.worst.drops}x`);
        if (p.iceErrors.length) lines.push(`  ice errors: ${p.iceErrors.join(' | ')}`);
      }
      return lines.join('\n');
    },
    disconnect() {
      if (peers.size) keepLastCall(session.details!());
      report();
      window.removeEventListener('pagehide', report);
      left = true;
      window.clearInterval(lineTimer);
      document.removeEventListener('visibilitychange', back);
      document.removeEventListener('visibilitychange', awayOrBack);
      devices?.removeEventListener?.('devicechange', speakersChanged);
      void recorder?.stop(); // the last part is still handed over
      recorder = null;
      send({ kind: 'bye' });
      sig.leave();
      for (const id of [...peers.keys()]) removePeer(id);
      stopLevel();
      window.clearTimeout(reactionTimer);
      mic?.getTracks().forEach((t) => t.stop());
      camera?.stop();
      screenTrack?.stop();
      sound?.track.stop();
      void sound?.ctx.close();
      box.remove();
      subs.clear();
    },
  };
  return session;
}
