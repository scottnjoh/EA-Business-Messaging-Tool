// Live updates: one long-lived connection per open app (Server-Sent Events).
//
// Through it the app hears about:
//   * database changes it may see (new messages, read receipts, calls ringing, ...),
//   * who is typing, and who is online or away,
//   * call signalling: the short messages two apps swap to connect a call directly.
// Nothing here is stored. The app sends its own part with ordinary POST requests.
import crypto from 'node:crypto';
import { HttpError, isUuid } from './http.mjs';

const RANK = { online: 0, away: 1, offline: 2 };

export function createHub(db, log = () => {}) {
  const conns = new Map(); // connection id -> { userId, res, status, tokenHash }
  const byUser = new Map(); // user id -> Set of connection ids
  const rooms = new Map(); // call id -> Map(connection id -> user id)
  const cached = new Map(); // short-lived answers to "who is in this conversation / workspace"

  const remember = async (key, ms, load) => {
    const hit = cached.get(key);
    if (hit && hit.until > Date.now()) return hit.value;
    const value = await load();
    cached.set(key, { value, until: Date.now() + ms });
    if (cached.size > 2000) cached.clear();
    return value;
  };
  const write = (c, event) => {
    if (c.res.writableLength > 1_000_000) return c.res.destroy(); // too far behind: let it reconnect
    c.res.write(`data: ${JSON.stringify(event)}\n\n`);
  };
  const toUsers = (userIds, event, exceptCid) => {
    for (const uid of userIds) for (const cid of byUser.get(uid) ?? []) if (cid !== exceptCid) write(conns.get(cid), event);
  };
  /** A person's status: the most active of their open apps. */
  const statusOf = (uid) => {
    let best = 'offline';
    for (const cid of byUser.get(uid) ?? []) if (RANK[conns.get(cid).status] < RANK[best]) best = conns.get(cid).status;
    return best;
  };
  const presenceAudience = (uid) =>
    remember(`p:${uid}`, 30_000, async () => (await db.one('select to_jsonb(app.presence_audience($1)) as ids', [uid])).ids);
  const tellPresence = async (uid) => {
    try {
      toUsers(await presenceAudience(uid), { k: 'presence', userId: uid, status: statusOf(uid) });
    } catch (e) {
      log('presence', e.message);
    }
  };
  /** "gone" tells the others to hang up on someone at once, instead of waiting for them to come back. */
  const tellPeers = (callId, gone) => {
    const room = rooms.get(callId);
    if (!room) return;
    const ids = [...new Set(room.values())];
    for (const cid of room.keys()) write(conns.get(cid), { k: 'peers', call: callId, ids, ...(gone && !ids.includes(gone) ? { gone: [gone] } : {}) });
  };
  const leaveRoom = (cid, callId, gone) => {
    const room = rooms.get(callId);
    if (!room?.delete(cid)) return;
    if (!room.size) rooms.delete(callId);
    else tellPeers(callId, gone);
  };
  const close = (cid) => {
    const c = conns.get(cid);
    if (!c) return;
    conns.delete(cid);
    const set = byUser.get(c.userId);
    set?.delete(cid);
    if (set && !set.size) byUser.delete(c.userId);
    for (const callId of [...rooms.keys()]) leaveRoom(cid, callId);
    void tellPresence(c.userId);
  };
  /** Takes someone out of a call at once. */
  const kick = (userId, callId) => {
    const room = rooms.get(callId);
    if (!room || ![...room.values()].includes(userId)) return;
    for (const [cid, uid] of [...room]) if (uid === userId) room.delete(cid);
    if (!room.size) rooms.delete(callId);
    else tellPeers(callId, userId);
  };
  const enterCall = (user, cid, callId) => {
    own(user, cid);
    if (!rooms.has(callId)) rooms.set(callId, new Map());
    rooms.get(callId).set(cid, user.id);
    tellPeers(callId);
  };
  const own = (user, cid) => {
    const c = conns.get(cid);
    if (!c || c.userId !== user.id) throw new HttpError(409, 'The live connection was lost. It reconnects by itself; try again in a moment.');
    return c;
  };

  const keepAlive = setInterval(() => {
    for (const c of conns.values()) c.res.write(': ping\n\n');
  }, 20_000);
  keepAlive.unref();

  return {
    /** GET /api/events */
    async open(req, res, user, corsHeaders) {
      const cid = crypto.randomBytes(12).toString('base64url');
      res.writeHead(200, {
        ...corsHeaders,
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-store, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      });
      const c = { userId: user.id, res, status: 'online', tokenHash: user.tokenHash, guest: user.guest === true };
      conns.set(cid, c);
      if (!byUser.has(user.id)) byUser.set(user.id, new Set());
      byUser.get(user.id).add(cid);
      req.on('close', () => close(cid));
      // Who is around right now, then tell them about you.
      const map = {};
      try {
        for (const uid of await presenceAudience(user.id)) if (byUser.has(uid)) map[uid] = statusOf(uid);
      } catch (e) {
        log('presence', e.message);
      }
      write(c, { k: 'hello', cid, presence: map });
      void tellPresence(user.id);
    },

    /** A change announced by the database (see 0014_server_api.sql). */
    async onDatabaseEvent(payload) {
      let ev;
      try {
        ev = JSON.parse(payload);
      } catch {
        return;
      }
      if (ev.t === 'conversation_members') cached.delete(`c:${(ev.new ?? ev.old).conversation_id}`);
      if (!conns.size) return;
      if (ev.t === 'call_guests' && ev.new?.state !== 'in') kick((ev.new ?? ev.old).id, (ev.new ?? ev.old).call_id);
      try {
        const { ids } = await db.one('select to_jsonb(app.event_audience($1, $2::jsonb)) as ids', [ev.t, JSON.stringify(ev.new ?? ev.old)]);
        // Someone just removed is no longer in the list, but must hear that they were removed.
        const gone = ev.op === 'DELETE' && ev.old?.user_id ? [ev.old.user_id] : [];
        toUsers(new Set([...ids, ...gone]), { k: 'db', t: ev.t, op: ev.op, new: ev.new ?? {}, old: ev.old ?? {} });
      } catch (e) {
        log('event', e.message);
      }
    },
    /** The database listener was away for a moment: apps should re-read what they show. */
    resync() {
      for (const c of conns.values()) write(c, { k: 'resync' });
    },

    async typing(user, conversationId) {
      if (!isUuid(conversationId)) throw new HttpError(400, 'Bad request');
      const members = await remember(`c:${conversationId}`, 10_000, async () =>
        (await db.q('select user_id from public.conversation_members where conversation_id = $1', [conversationId])).rows.map((r) => r.user_id));
      if (!members.includes(user.id)) return;
      toUsers(members.filter((m) => m !== user.id), { k: 'typing', conversationId, userId: user.id });
    },
    /** Is the person at EA Meet right now? A phone with EA Meet in the background doesn't count. */
    isActive: (uid) => [...(byUser.get(uid) ?? [])].some((cid) => conns.get(cid).status === 'online' && !conns.get(cid).hidden),
    setStatus(user, cid, status, hidden) {
      if (!(status in RANK) || status === 'offline') throw new HttpError(400, 'Bad request');
      Object.assign(own(user, cid), { status, hidden: hidden === true });
      void tellPresence(user.id);
    },

    /** Joins the private channel of a live call (only members of its conversation may). */
    async joinCall(user, cid, callId) {
      own(user, cid);
      if (!isUuid(callId)) throw new HttpError(400, 'Bad request');
      const { rows } = await db.asUser(user.id, (c) => c.query('select public.can_join_call_channel($1) as ok', [`call:${callId}`]));
      if (!rows[0]?.ok) throw new HttpError(403, 'You can’t join this call’s connection.');
      enterCall(user, cid, callId);
    },
    /** The same for a guest, whom guests.mjs has checked. */
    enterCall,
    guests: () => [...new Set([...conns.values()].filter((c) => c.guest).map((c) => c.userId))],
    leaveCall(user, cid, callId) {
      if (conns.get(cid)?.userId === user.id) leaveRoom(cid, callId, user.id);
    },
    /** Passes a signalling message to the others in the call (or only to the one it is for). */
    signal(user, cid, callId, m) {
      own(user, cid);
      const room = rooms.get(callId);
      if (!room?.has(cid)) throw new HttpError(409, 'Not connected to this call.');
      if (m === null || typeof m !== 'object' || JSON.stringify(m).length > 64_000) throw new HttpError(400, 'Bad request');
      const event = { k: 'signal', call: callId, m: { ...m, from: user.id } };
      for (const [other, uid] of room) {
        if (other === cid || (typeof m.to === 'string' && m.to !== uid)) continue;
        write(conns.get(other), event);
      }
    },

    /** Ends this person's live connections (signed out everywhere), or one session's. */
    /** Ends a person's live connections: all, or one session's; or all except `keep`'s. */
    drop(userId, tokenHash, keep) {
      for (const cid of [...(byUser.get(userId) ?? [])]) {
        const c = conns.get(cid);
        if ((tokenHash && c.tokenHash !== tokenHash) || (keep && c.tokenHash === keep)) continue;
        write(c, { k: 'signed-out' });
        c.res.end();
        close(cid);
      }
    },
    stats: () => ({ connections: conns.size, people: byUser.size, calls: rooms.size }),
    stop() {
      clearInterval(keepAlive);
      for (const c of conns.values()) c.res.end();
      conns.clear();
      byUser.clear();
      rooms.clear();
    },
  };
}
