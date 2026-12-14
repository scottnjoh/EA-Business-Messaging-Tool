import type { ConnectionQuality, LiveParticipant, MediaSession, MediaState, ScreenShare } from './types';
import { surfaceTitle } from './screenShare';
import { getPrefs } from './prefs';

/**
 * Direct calls: audio, video and screens go straight between the people in a call
 * (WebRTC, a "mesh": everyone connects to everyone, which suits up to about 6 people).
 * Nothing goes through a media server, so there is no call service to pay for.
 *
 * The browsers find each other by swapping short messages over a signalling channel
 * (a private Supabase Realtime channel per call; only members of the call's
 * conversation can join it, see migration 10). The media itself is encrypted
 * between the browsers (DTLS-SRTP).
 */

/** What a call needs from the signalling channel. */
export interface Signaling {
  /** Joins; `onPeers` gets everyone else connected, `onMessage` messages meant for everyone or for you. */
  join(onPeers: (ids: string[]) => void, onMessage: (m: Signal) => void): Promise<void>;
  send(m: Signal): void;
  leave(): void;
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
}

export type Signal =
  | { kind: 'state'; from: string; info: PeerInfo }
  | { kind: 'sdp'; from: string; to: string; type: RTCSdpType; sdp: string }
  | { kind: 'ice'; from: string; to: string; candidate: RTCIceCandidateInit };

interface Peer {
  pc: RTCPeerConnection;
  /** The "polite" side gives way when both offer at once (WebRTC "perfect negotiation"). */
  polite: boolean;
  makingOffer: boolean;
  ignoreOffer: boolean;
  /** Messages are handled one at a time, in order. */
  queue: Promise<void>;
  audio: HTMLAudioElement;
  streams: Map<string, MediaStream>;
  senders: { cam?: RTCRtpSender; screen?: RTCRtpSender };
  info: PeerInfo;
}

const STUN: RTCIceServer[] = [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun.cloudflare.com:3478'] }];

export async function p2pMedia(sig: Signaling, userId: string, relays: RTCIceServer[] = []): Promise<MediaSession> {
  const { micId, speakerId, camId } = getPrefs();
  const iceServers = [...STUN, ...relays];
  const subs = new Set<(s: MediaState) => void>();
  const peers = new Map<string, Peer>();
  const box = document.createElement('div');
  box.hidden = true;
  document.body.appendChild(box);

  let micError: string | null = null;
  let mic: MediaStream | null = null;
  try {
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('unsupported');
    mic = await navigator.mediaDevices.getUserMedia({
      audio: { deviceId: micId ? { ideal: micId } : undefined, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
  } catch {
    micError = 'Your microphone isn’t available, so others can’t hear you. Check your browser’s microphone permission.';
  }
  const micTrack = mic?.getAudioTracks()[0] ?? null;

  let muted = false;
  let speaker = true;
  let speaking = false;
  /** Your camera and screen. Their stream ids stay the same while you turn them on and off. */
  const camStream = new MediaStream();
  const screenStream = new MediaStream();
  let camTrack: MediaStreamTrack | null = null;
  let screenTrack: MediaStreamTrack | null = null;
  let screenTitle = '';
  let screenAt = 0;

  const myInfo = (): PeerInfo => ({
    muted, speaking: speaking && !muted,
    cam: camTrack ? camStream.id : null,
    screen: screenTrack ? screenStream.id : null,
    screenTitle, screenAt,
  });

  const quality = (): ConnectionQuality => {
    const states = [...peers.values()].map((p) => p.pc.connectionState);
    if (states.some((s) => s === 'failed')) return 'lost';
    if (states.some((s) => s === 'disconnected')) return 'poor';
    if (states.some((s) => s === 'new' || s === 'connecting')) return 'connecting';
    return 'excellent';
  };

  const state = (): MediaState => {
    const others = [...peers.entries()];
    const video = (p: Peer) => (p.info.cam ? p.streams.get(p.info.cam) ?? null : null);
    const theirScreens = others
      .filter(([, p]) => p.info.screen && p.streams.has(p.info.screen))
      .sort(([, a], [, b]) => a.info.screenAt - b.info.screenAt)
      .map(([id, p]): ScreenShare => ({ userId: id, stream: p.streams.get(p.info.screen!)!, title: p.info.screenTitle }));
    const mine: ScreenShare | null = screenTrack ? { userId, stream: new MediaStream([screenTrack]), title: screenTitle } : null;
    return {
      quality: quality(),
      micError,
      cameraOn: !!camTrack,
      screen: mine ?? theirScreens[theirScreens.length - 1] ?? null,
      participants: [
        { userId, speaking: speaking && !muted, muted, video: camTrack ? new MediaStream([camTrack]) : null },
        ...others.map(([id, p]): LiveParticipant => ({ userId: id, speaking: p.info.speaking, muted: p.info.muted, video: video(p) })),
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
  const sendState = () => sig.send({ kind: 'state', from: userId, info: myInfo() });

  const addPeer = (id: string): Peer => {
    const existing = peers.get(id);
    if (existing) return existing;
    const pc = new RTCPeerConnection({ iceServers });
    const audio = document.createElement('audio');
    audio.autoplay = true;
    audio.muted = !speaker;
    box.appendChild(audio);
    if (speakerId) (audio as HTMLAudioElement & { setSinkId?: (id: string) => Promise<void> }).setSinkId?.(speakerId).catch(() => {});
    const p: Peer = {
      pc, polite: userId > id, makingOffer: false, ignoreOffer: false, queue: Promise.resolve(), audio, streams: new Map(), senders: {},
      info: { muted: false, speaking: false, cam: null, screen: null, screenTitle: '', screenAt: 0 },
    };
    peers.set(id, p);

    if (micTrack && mic) pc.addTrack(micTrack, mic);
    else pc.addTransceiver('audio', { direction: 'recvonly' }); // still hear the others
    if (camTrack) p.senders.cam = pc.addTrack(camTrack, camStream);
    if (screenTrack) p.senders.screen = pc.addTrack(screenTrack, screenStream);

    pc.onnegotiationneeded = async () => {
      try {
        p.makingOffer = true;
        await pc.setLocalDescription();
        const d = pc.localDescription;
        if (d) sig.send({ kind: 'sdp', from: userId, to: id, type: d.type, sdp: d.sdp });
      } catch {
        /* a newer negotiation replaces this one */
      } finally {
        p.makingOffer = false;
      }
    };
    pc.onicecandidate = (e) => {
      if (e.candidate) sig.send({ kind: 'ice', from: userId, to: id, candidate: e.candidate.toJSON() });
    };
    pc.ontrack = (e) => {
      const stream = e.streams[0] ?? new MediaStream([e.track]);
      p.streams.set(stream.id, stream);
      if (e.track.kind === 'audio') {
        audio.srcObject = stream;
        void audio.play().catch(() => {});
      }
      publish();
    };
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'failed') pc.restartIce();
      publish();
    };
    sendState(); // tell the newcomer what you're sharing
    return p;
  };

  const removePeer = (id: string) => {
    const p = peers.get(id);
    if (!p) return;
    p.pc.close();
    p.audio.remove();
    peers.delete(id);
  };

  const handle = async (m: Signal) => {
    if (m.from === userId) return;
    if (m.kind === 'state') {
      addPeer(m.from).info = m.info;
      publish();
      return;
    }
    if (m.to !== userId) return;
    const p = addPeer(m.from);
    p.queue = p.queue.then(async () => {
      const { pc } = p;
      if (m.kind === 'sdp') {
        const collision = m.type === 'offer' && (p.makingOffer || pc.signalingState !== 'stable');
        p.ignoreOffer = !p.polite && collision;
        if (p.ignoreOffer) return;
        await pc.setRemoteDescription({ type: m.type, sdp: m.sdp });
        if (m.type === 'offer') {
          await pc.setLocalDescription();
          const d = pc.localDescription;
          if (d) sig.send({ kind: 'sdp', from: userId, to: m.from, type: d.type, sdp: d.sdp });
        }
      } else {
        try {
          await pc.addIceCandidate(m.candidate);
        } catch (e) {
          if (!p.ignoreOffer) throw e;
        }
      }
    }).catch(() => {});
  };

  // Your own speaking ring (and the others' through your state messages).
  let stopLevel = () => {};
  if (mic) {
    try {
      const ctx = new AudioContext();
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 512;
      ctx.createMediaStreamSource(mic).connect(analyser);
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
  }

  await sig.join((ids) => {
    for (const id of ids) if (id !== userId) addPeer(id);
    for (const id of [...peers.keys()]) if (!ids.includes(id)) removePeer(id);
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
    }
  };

  async function stopScreen() {
    if (!screenTrack) return;
    screenTrack.stop();
    screenTrack = null;
    screenTitle = '';
    await setVideo('screen', null);
    sendState();
    publish();
  }

  return {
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
    async startScreenShare() {
      if (!navigator.mediaDevices?.getDisplayMedia) throw new Error('This browser can’t share screens. Try Chrome, Edge or Firefox on a computer.');
      const s = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 15 }, audio: false });
      const track = s.getVideoTracks()[0];
      track.contentHint = 'detail';
      // Also fires when you press the browser's own "Stop sharing" button.
      track.addEventListener('ended', () => void stopScreen());
      screenTrack?.stop();
      screenTrack = track;
      screenTitle = surfaceTitle(track);
      screenAt = Date.now();
      await setVideo('screen', track);
      sendState();
      publish();
    },
    stopScreenShare: stopScreen,
    async setCamera(on) {
      if (on && !camTrack) {
        if (!navigator.mediaDevices?.getUserMedia) throw new Error('This browser can’t use a camera.');
        // 360p keeps a call with several cameras light on everyone's connection.
        const s = await navigator.mediaDevices.getUserMedia({
          video: { deviceId: camId ? { ideal: camId } : undefined, facingMode: 'user', width: { ideal: 640 }, height: { ideal: 360 }, frameRate: { ideal: 24 } },
        });
        camTrack = s.getVideoTracks()[0];
        await setVideo('cam', camTrack);
      } else if (!on && camTrack) {
        camTrack.stop();
        camTrack = null;
        await setVideo('cam', null);
      }
      sendState();
      publish();
    },
    disconnect() {
      sig.leave();
      for (const id of [...peers.keys()]) removePeer(id);
      stopLevel();
      mic?.getTracks().forEach((t) => t.stop());
      camTrack?.stop();
      screenTrack?.stop();
      box.remove();
      subs.clear();
    },
  };
}
