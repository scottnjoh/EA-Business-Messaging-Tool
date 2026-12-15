import type { SupabaseClient } from '@supabase/supabase-js';
import type { Call, CallApi, CallNote, CallParticipant, ConnectionQuality, LiveParticipant, MediaSession, MediaState, ScreenShare } from './types';
import { surfaceTitle } from './screenShare';
import { getPrefs } from './prefs';
import { p2pMedia, type Signal, type Signaling } from './p2pCalls';

/**
 * Calls against Supabase. The database keeps who is in which call, rings people
 * and stores notes (see supabase/migrations/..._calls.sql). The audio goes
 * through LiveKit: the "call-token" Edge Function hands out a token for a call's
 * room only to members of its conversation.
 */

/** Someone who hasn't checked in for this long has dropped out (closed the tab, lost network). */
const STALE_MS = 3 * 60_000;

interface ParticipantRow {
  user_id: string;
  state: CallParticipant['state'];
  invited_by: string | null;
  joined_at: string | null;
  left_at: string | null;
  updated_at: string;
}
interface CallRow {
  id: string;
  conversation_id: string;
  started_by: string;
  started_at: string;
  ended_at: string | null;
  call_participants: ParticipantRow[];
}
interface NoteRow {
  id: string;
  call_id: string;
  body: string;
  created_at: string;
  updated_at: string;
  shared_message_id: string | null;
}

const toCall = (r: CallRow, me = ''): Call => ({
  id: r.id,
  conversationId: r.conversation_id,
  startedBy: r.started_by,
  startedAt: r.started_at,
  endedAt: r.ended_at,
  participants: r.call_participants.map((p) => ({
    userId: p.user_id,
    // A "joined" person who stopped checking in has really left.
    // (Not you: you know you're still here, even if a paused phone missed a check-in.)
    state: p.state === 'joined' && p.user_id !== me && !r.ended_at && Date.now() - Date.parse(p.updated_at) > STALE_MS ? 'left' : p.state,
    invitedBy: p.invited_by,
    joinedAt: p.joined_at,
    leftAt: p.left_at,
  })),
});
const toNote = (r: NoteRow): CallNote => ({
  id: r.id, callId: r.call_id, body: r.body, createdAt: r.created_at, updatedAt: r.updated_at, sharedMessageId: r.shared_message_id,
});

function check<T>(res: { data: T | null; error: { message: string } | null }): T {
  if (res.error) throw new Error(res.error.message);
  return res.data as T;
}

/** Deleting call history needs migration 11; say so plainly if it hasn't been run. */
async function historyUpdate(run: () => Promise<unknown>) {
  try {
    await run();
  } catch (e) {
    if (e instanceof Error && /schema cache|Could not find the function/i.test(e.message)) {
      throw new Error('Deleting call history needs a quick database update. Ask your admin to run migration 11 in Supabase, then try again.');
    }
    throw e;
  }
}

export function createSupabaseCalls(sb: SupabaseClient, userId: string): CallApi {
  const rpc = async <T = unknown>(fn: string, args: Record<string, unknown>) => check<T>(await sb.rpc(fn, args));
  const NOTE_COLS = 'id, call_id, body, created_at, updated_at, shared_message_id';

  return {
    async listCalls() {
      const rows = check(
        await sb
          .from('calls')
          .select('id, conversation_id, started_by, started_at, ended_at, call_participants(user_id, state, invited_by, joined_at, left_at, updated_at)')
          .order('started_at', { ascending: false })
          .limit(100)
          .returns<CallRow[]>(),
      );
      // Calls you removed from your history (migration 11; skipped if it isn't there yet).
      const hidden = await sb.from('hidden_calls').select('call_id').returns<{ call_id: string }[]>();
      const gone = new Set((hidden.error ? [] : hidden.data ?? []).map((h) => h.call_id));
      return rows.filter((r) => !r.ended_at || !gone.has(r.id)).map((r) => toCall(r, userId)).sort((a, b) => (a.endedAt ? 1 : 0) - (b.endedAt ? 1 : 0) || b.startedAt.localeCompare(a.startedAt));
    },
    startCall: (conversationId) => rpc<string>('start_call', { conv: conversationId }),
    async joinCall(callId) {
      await rpc('join_call', { call: callId });
    },
    async leaveCall(callId) {
      await rpc('leave_call', { call: callId });
    },
    async declineCall(callId) {
      await rpc('decline_call', { call: callId });
    },
    async ring(callId, userIds) {
      await rpc('ring', { call: callId, user_ids: userIds });
    },
    async heartbeat(callId) {
      await rpc('call_heartbeat', { call: callId });
    },
    async hideCalls(callIds) {
      await historyUpdate(() => rpc('hide_calls', { call_ids: callIds }));
    },
    async clearCallHistory() {
      await historyUpdate(() => rpc('clear_call_history', {}));
    },
    async listNotes(callId) {
      const rows = check(await sb.from('call_notes').select(NOTE_COLS).eq('call_id', callId).order('created_at').returns<NoteRow[]>());
      return rows.map(toNote);
    },
    async saveNote(callId, noteId, body) {
      const id = await rpc<string>('save_call_note', { call: callId, note_id: noteId, note_body: body });
      return toNote(check(await sb.from('call_notes').select(NOTE_COLS).eq('id', id).single<NoteRow>()));
    },
    async deleteNote(noteId) {
      await rpc('delete_call_note', { note_id: noteId });
    },
    shareNote: (noteId) => rpc<string>('share_call_note', { note_id: noteId }),
    async connect(callId) {
      if (import.meta.env.VITE_CALL_MEDIA !== 'livekit') {
        let relays: RTCIceServer[] = [];
        try {
          const { data } = await sb.rpc('call_ice_servers');
          if (Array.isArray(data)) relays = data as RTCIceServer[];
        } catch {
          /* no relays: most networks connect without one */
        }
        return p2pMedia(realtimeSignaling(sb, callId, userId), userId, relays);
      }
      const { data, error } = await sb.functions.invoke('call-token', { body: { callId } });
      if (error || !data?.token || !data?.url) {
        let msg = 'Calls aren’t set up yet: the call service isn’t reachable.';
        try {
          const j = await (error as { context?: Response } | null)?.context?.json();
          if (j?.error) msg = j.error;
        } catch {
          /* keep the general message */
        }
        throw new Error(msg);
      }
      return livekitMedia(data.url as string, data.token as string, userId);
    },
    subscribe(onChange) {
      // Row changes arrive only for calls RLS lets you see.
      let t = 0;
      const soon = () => {
        window.clearTimeout(t);
        t = window.setTimeout(onChange, 150);
      };
      const ch = sb
        .channel(`calls:${userId}`)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'calls' }, soon)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'call_participants' }, soon)
        .subscribe();
      return () => {
        window.clearTimeout(t);
        void sb.removeChannel(ch);
      };
    },
  };
}

/** Call signalling over a private Realtime channel; only the call's members may join it (migration 10). */
function realtimeSignaling(sb: SupabaseClient, callId: string, userId: string): Signaling {
  const ch = sb.channel(`call:${callId}`, { config: { private: true, broadcast: { self: false }, presence: { key: userId } } });
  return {
    async join(onPeers, onMessage) {
      ch.on('presence', { event: 'sync' }, () => onPeers(Object.keys(ch.presenceState())))
        .on('broadcast', { event: 'signal' }, ({ payload }) => onMessage(payload as Signal));
      await sb.realtime.setAuth(); // private channels check who you are
      await new Promise<void>((resolve, reject) => {
        ch.subscribe((status, err) => {
          if (status === 'SUBSCRIBED') {
            void ch.track({ at: Date.now() });
            resolve();
          } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
            reject(new Error(err?.message?.includes('nauthorized')
              ? 'You can’t join this call’s connection. Ask an admin to run the latest database update (migration 10).'
              : 'Couldn’t reach the call connection. Check your internet and try again.'));
          }
        });
      });
    },
    send(m) {
      return ch.send({ type: 'broadcast', event: 'signal', payload: m }).then(String, () => 'error');
    },
    leave() {
      void ch.untrack();
      void sb.removeChannel(ch);
    },
  };
}

/** Connects to a LiveKit room. livekit-client is loaded only when a call starts, to keep the app small. */
async function livekitMedia(url: string, token: string, userId: string): Promise<MediaSession> {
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
