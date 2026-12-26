import type { Call, CallApi, CallGuest, CallNote, CallParticipant, GuestTarget, MediaSession } from './types';
import { p2pMedia, type Signal, type Signaling } from './p2pCalls';
import { ApiError, type ServerApi } from './serverApi';

/**
 * Calls on the EA Meet server. The database keeps who is in which call, rings people and
 * stores notes (server/db/migrations/0005_calls.sql). Sound and picture go directly between
 * the people in the call; the server only passes the short messages they need to find each
 * other, and only between members of that call's conversation.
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
  /** Missing from servers that haven't been updated yet. */
  guests?: CallGuest[];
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
  guests: r.guests ?? [],
});
const toNote = (r: NoteRow): CallNote => ({
  id: r.id, callId: r.call_id, body: r.body, createdAt: r.created_at, updatedAt: r.updated_at, sharedMessageId: r.shared_message_id,
});

const target = (t: GuestTarget) => ({ target_call: 'callId' in t ? t.callId : null, target_meeting: 'meetingId' in t ? t.meetingId : null });

export function createServerCalls(api: ServerApi, userId: string): CallApi {
  return {
    async listCalls() {
      // The newest 100 you may see, without the finished ones you removed from your history.
      const rows = await api.rpc<CallRow[]>('list_calls');
      return rows.map((r) => toCall(r, userId)).sort((a, b) => (a.endedAt ? 1 : 0) - (b.endedAt ? 1 : 0) || b.startedAt.localeCompare(a.startedAt));
    },
    startCall: (conversationId) => api.rpc<string>('start_call', { conv: conversationId }),
    async joinCall(callId) {
      await api.rpc('join_call', { call: callId });
    },
    async leaveCall(callId) {
      await api.rpc('leave_call', { call: callId });
    },
    async declineCall(callId) {
      await api.rpc('decline_call', { call: callId });
    },
    async ring(callId, userIds) {
      await api.rpc('ring', { call: callId, user_ids: userIds });
    },
    async heartbeat(callId) {
      await api.rpc('call_heartbeat', { call: callId });
    },
    async hideCalls(callIds) {
      await api.rpc('hide_calls', { call_ids: callIds });
    },
    async clearCallHistory() {
      await api.rpc('clear_call_history');
    },
    async listNotes(callId) {
      return (await api.rpc<NoteRow[]>('list_call_notes', { call: callId })).map(toNote);
    },
    async saveNote(callId, noteId, body) {
      const id = await api.rpc<string>('save_call_note', { call: callId, note_id: noteId, note_body: body });
      const row = await api.rpc<NoteRow | null>('get_call_note', { note: id });
      if (!row) throw new Error('That note isn’t available.');
      return toNote(row);
    },
    async deleteNote(noteId) {
      await api.rpc('delete_call_note', { note_id: noteId });
    },
    guestLink: (t) => api.rpc<string>('guest_link', target(t)),
    async stopGuestLink(t) {
      await api.rpc('stop_guest_link', target(t));
    },
    async answerGuest(guestId, letIn) {
      await api.rpc('answer_guest', { guest: guestId, let_in: letIn });
    },
    async removeGuest(guestId) {
      await api.rpc('remove_guest', { guest: guestId });
    },
    shareNote: (noteId) => api.rpc<string>('share_call_note', { note_id: noteId }),
    async connect(callId) {
      if (import.meta.env.VITE_CALL_MEDIA !== 'livekit') {
        return connectDirect(api, callId, userId);
      }
      let room: { url?: string; token?: string };
      try {
        room = await api.post<{ url: string; token: string }>('/call-token', { callId });
      } catch (e) {
        throw new Error(e instanceof ApiError && e.status !== 0 ? e.message : 'Calls aren’t set up yet: the call service isn’t reachable.');
      }
      if (!room.token || !room.url) throw new Error('Calls aren’t set up yet: the call service isn’t reachable.');
      // Loaded only when a call starts, to keep the app small.
      const { livekitMedia } = await import('./livekitMedia');
      return livekitMedia(room.url, room.token, userId);
    },
    subscribe(onChange) {
      // Changes arrive only for calls you may see.
      let t = 0;
      const soon = () => {
        window.clearTimeout(t);
        t = window.setTimeout(onChange, 150);
      };
      const off = api.live((e) => {
        if ((e.k === 'db' && ['calls', 'call_participants', 'call_guests'].includes(e.t)) || e.k === 'resync' || (e.k === 'hello' && e.again)) soon();
      });
      return () => {
        window.clearTimeout(t);
        off();
      };
    },
  };
}

/** Joins the sound and picture of a call, as a member or as a guest. */
export async function connectDirect(api: ServerApi, callId: string, userId: string): Promise<MediaSession> {
  let relays: RTCIceServer[] = [];
  try {
    const list = await api.get<RTCIceServer[]>('/ice');
    if (Array.isArray(list)) relays = list;
  } catch {
    /* no relays: most networks connect without one */
  }
  return p2pMedia(serverSignaling(api, callId), userId, relays);
}

/**
 * Call signalling through the server: who else is connected to this call, and the messages
 * two apps exchange to set up their direct connection. The server lets only the members of
 * a live call's conversation in, and stamps every message with who really sent it.
 */
function serverSignaling(api: ServerApi, callId: string): Signaling {
  let off: (() => void) | null = null;
  let left = false;
  // Messages go out one after the other, so they arrive in the order they were made.
  let queue: Promise<unknown> = Promise.resolve();
  const enter = async () => {
    const cid = await api.connectionId();
    if (!left) await api.post('/realtime/call-join', { cid, callId });
  };
  return {
    async join(onPeers, onMessage) {
      off = api.live((e) => {
        if (e.k === 'peers' && e.call === callId) onPeers(e.ids, e.gone);
        else if (e.k === 'signal' && e.call === callId) onMessage(e.m as Signal);
        // The line dropped and came back (sleep, network change): step into the call's room again.
        else if (e.k === 'hello' && e.again) void enter().catch(() => {});
      });
      try {
        await Promise.race([
          enter(),
          new Promise((_, reject) => window.setTimeout(() => reject(new ApiError(0, 'timeout')), 15_000)),
        ]);
      } catch (e) {
        off();
        off = null;
        throw new Error(e instanceof ApiError && e.status === 403
          ? 'You can’t join this call’s connection: it has ended, or you’re not in its conversation.'
          : 'Couldn’t reach the call connection. Check your internet and try again.');
      }
    },
    send(m) {
      const sent = queue.then(async () => {
        // On a patchy line a message may not get out at once, and a lost one can leave two people unconnected.
        for (let tries = 0; !left && tries < 4; tries++) {
          if (tries) await new Promise((r) => window.setTimeout(r, 400 * 2 ** tries));
          const cid = api.currentConnectionId();
          if (!cid) continue;
          try {
            await api.post('/realtime/call-signal', { cid, callId, m });
            return 'ok';
          } catch (e) {
            if (e instanceof ApiError && [400, 401].includes(e.status)) return 'error'; // trying again won't help
          }
        }
        return 'error';
      });
      queue = sent;
      return sent;
    },
    report: (r) => void api.post('/realtime/call-report', { callId, r }, { keepalive: true }).catch(() => {}), // also gets out while the page closes
    leave() {
      left = true;
      const cid = api.currentConnectionId();
      if (cid) void api.post('/realtime/call-leave', { cid, callId }).catch(() => {});
      off?.();
      off = null;
    },
  };
}
