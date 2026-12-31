import type { ConnectionQuality, LiveParticipant, MediaSession, MediaState, ScreenShare } from './types';
import { surfaceTitle } from './screenShare';
import { getPrefs } from './prefs';

/**
 * Calls through a LiveKit server instead of directly between people. Only used when the app
 * is built with VITE_CALL_MEDIA=livekit; the EA Meet server hands out the room token.
 */

/** Connects to a LiveKit room. livekit-client is loaded only when a call starts, to keep the app small. */
export async function livekitMedia(url: string, token: string, userId: string): Promise<MediaSession> {
  const { Room, RoomEvent, Track } = await import('livekit-client');
  const { micId, speakerId } = getPrefs(); // Settings -> Calls and audio
  const room = new Room({
    adaptiveStream: true,
    dynacast: true,
    audioCaptureDefaults: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, deviceId: micId || undefined },
    audioOutput: speakerId ? { deviceId: speakerId } : undefined,
    // 540p keeps video light on phones and inside LiveKit's free monthly allowance.
    videoCaptureDefaults: { resolution: { width: 960, height: 540, frameRate: 24 }, facingMode: 'user' },
  });
  const subs = new Set<(s: MediaState) => void>();
  const audio = document.createElement('div');
  audio.hidden = true;
  document.body.appendChild(audio);
  let speaker = true;
  let micError: string | null = null;
  let quality: ConnectionQuality = 'connecting';
  /** Your own share, and other people's (newest last: the newest presenter is shown). */
  let mine: ScreenShare | null = null;
  let theirs: ScreenShare[] = [];
  /** Cameras: other people's (by identity) and your own. */
  const cams = new Map<string, MediaStream>();
  let myCam: MediaStream | null = null;

  const state = (): MediaState => {
    const people = [room.localParticipant, ...room.remoteParticipants.values()];
    return {
      quality,
      micError,
      screen: mine ?? theirs[theirs.length - 1] ?? null,
      cameraOn: !!myCam,
      participants: people.map((p): LiveParticipant => {
        const id = p.identity || userId;
        const isMe = p === room.localParticipant;
        return { userId: id, speaking: p.isSpeaking, muted: !p.isMicrophoneEnabled, video: isMe ? myCam : (p.isCameraEnabled ? cams.get(id) ?? null : null) };
      }),
    };
  };
  const publish = () => {
    const s = state();
    subs.forEach((f) => f(s));
  };
  const setVolumes = () => {
    for (const p of room.remoteParticipants.values()) {
      for (const pub of p.audioTrackPublications.values()) {
        const t = pub.audioTrack as { setVolume?: (v: number) => void } | undefined;
        t?.setVolume?.(speaker ? 1 : 0);
      }
    }
  };

  room
    .on(RoomEvent.TrackSubscribed, (track, _pub, p) => {
      if (track.kind === Track.Kind.Audio) {
        audio.appendChild(track.attach());
        setVolumes();
      } else if (track.source === Track.Source.ScreenShare) {
        theirs = [...theirs.filter((s) => s.userId !== p.identity), { userId: p.identity, stream: new MediaStream([track.mediaStreamTrack]), title: '' }];
      } else if (track.source === Track.Source.Camera) {
        cams.set(p.identity, new MediaStream([track.mediaStreamTrack]));
      }
      publish();
    })
    .on(RoomEvent.TrackUnsubscribed, (track, _pub, p) => {
      if (track.kind === Track.Kind.Audio) track.detach().forEach((el) => el.remove());
      if (track.source === Track.Source.ScreenShare) theirs = theirs.filter((s) => s.userId !== p.identity);
      if (track.source === Track.Source.Camera) cams.delete(p.identity);
      publish();
    })
    .on(RoomEvent.LocalTrackUnpublished, (pub) => {
      // Also fires when you press the browser's own "Stop sharing" button.
      if (pub.source === Track.Source.ScreenShare) mine = null;
      if (pub.source === Track.Source.Camera) myCam = null;
      publish();
    })
    .on(RoomEvent.ParticipantDisconnected, (p) => {
      theirs = theirs.filter((s) => s.userId !== p.identity);
      cams.delete(p.identity);
    })
    .on(RoomEvent.ConnectionQualityChanged, (q, p) => {
      if (p.identity === room.localParticipant.identity) {
        quality = q === 'unknown' ? 'good' : (q as ConnectionQuality);
        publish();
      }
    })
    .on(RoomEvent.Reconnecting, () => {
      quality = 'lost';
      publish();
    })
    .on(RoomEvent.Reconnected, () => {
      quality = 'good';
      publish();
    })
    .on(RoomEvent.ParticipantConnected, publish)
    .on(RoomEvent.ParticipantDisconnected, publish)
    .on(RoomEvent.ActiveSpeakersChanged, publish)
    .on(RoomEvent.TrackMuted, publish)
    .on(RoomEvent.TrackUnmuted, publish)
    .on(RoomEvent.LocalTrackPublished, publish);

  await room.connect(url, token);
  quality = 'excellent';
  // Browsers only play sound after a click; joining a call is one.
  await room.startAudio().catch(() => {});
  try {
    await room.localParticipant.setMicrophoneEnabled(true);
  } catch {
    micError = 'Your microphone isn’t available, so others can’t hear you. Check your browser’s microphone permission.';
  }
  publish();

  return {
    state,
    onChange(cb) {
      subs.add(cb);
      return () => subs.delete(cb);
    },
    async setMuted(m) {
      await room.localParticipant.setMicrophoneEnabled(!m);
      publish();
    },
    setSpeaker(on) {
      speaker = on;
      setVolumes();
      publish();
    },
    async startScreenShare() {
      // The server refuses this where screen sharing is turned off (see the call-token function).
      const pub = await room.localParticipant.setScreenShareEnabled(true, { audio: false, selfBrowserSurface: 'exclude', surfaceSwitching: 'include' });
      const track = pub?.track?.mediaStreamTrack;
      mine = track ? { userId: room.localParticipant.identity || userId, stream: new MediaStream([track]), title: surfaceTitle(track) } : null;
      publish();
    },
    async stopScreenShare() {
      await room.localParticipant.setScreenShareEnabled(false);
      mine = null;
      publish();
    },
    async setCamera(on) {
      // The server refuses this where calls are audio only (see the call-token function).
      const pub = await room.localParticipant.setCameraEnabled(on, { deviceId: getPrefs().camId || undefined });
      const track = on ? pub?.track?.mediaStreamTrack : undefined;
      myCam = track ? new MediaStream([track]) : null;
      publish();
    },
    disconnect() {
      void room.disconnect();
      audio.remove();
      subs.clear();
    },
  };
}
