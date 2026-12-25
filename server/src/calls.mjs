// What a call needs from the server besides signalling (see realtime.mjs):
//   * relay (TURN) addresses and short-lived passwords, for networks that block direct calls;
//   * a LiveKit token, only when the app is built to use LiveKit instead of direct calls.
import crypto from 'node:crypto';
import { HttpError, isUuid } from './http.mjs';

/** Signs in to your own relay (coturn with "use-auth-secret"): works for 12 hours. */
export function relayLogin(secret, id) {
  const username = `${Math.floor(Date.now() / 1000) + 12 * 3600}:${id}`;
  return { username, credential: crypto.createHmac('sha1', secret).update(username).digest('base64') };
}

export function createCalls(db, cfg, fetchImpl = fetch) {
  let turnix = { servers: [], expiresAt: 0 };

  /** Relays from Turnix, kept until two hours before they expire. */
  async function turnixServers() {
    if (!cfg.turn.turnixToken) return [];
    if (turnix.expiresAt > Date.now() + 2 * 3_600_000) return turnix.servers;
    try {
      const res = await fetchImpl('https://turnix.io/api/v1/credentials/ice', {
        method: 'POST',
        headers: { Authorization: `Bearer ${cfg.turn.turnixToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ ttl: 43200, room: 'ea-meet' }),
        signal: AbortSignal.timeout(6000),
      });
      if (!res.ok) throw new Error(`Turnix answered ${res.status}`);
      const body = await res.json();
      turnix = { servers: body.iceServers ?? [], expiresAt: Date.parse(body.expiresAt) || Date.now() + 6 * 3_600_000 };
    } catch (e) {
      console.warn('Could not get relay servers:', e.message); // keep using the last ones if they still work
      if (turnix.expiresAt < Date.now()) return [];
    }
    return turnix.servers;
  }

  function ownRelay(userId) {
    if (!cfg.turn.urls.length || !cfg.turn.secret) return [];
    return [{ urls: cfg.turn.urls, ...relayLogin(cfg.turn.secret, userId) }];
  }

  return {
    /** GET /api/ice */
    async iceServers(user) {
      const { rows } = await db.asUser(user.id, (c) => c.query('select public.call_ice_servers() as manual'));
      const stun = cfg.turn.stun.length ? [{ urls: cfg.turn.stun }] : [];
      return [...stun, ...ownRelay(user.id), ...(await turnixServers()), ...(rows[0]?.manual ?? [])];
    },

    /** POST /api/call-token { callId } -> { url, token } (LiveKit only). */
    async livekitToken(user, callId) {
      const k = cfg.livekit;
      if (!k.url || !k.key || !k.secret) throw new HttpError(503, 'Calls aren’t set up yet: the call service isn’t reachable.');
      if (!isUuid(callId)) throw new HttpError(400, 'Bad call id');
      // Read as the caller, so only members of the call's conversation get a token.
      const { rows } = await db.asUser(user.id, (c) => c.query('select public.call_access($1) as call', [callId]));
      const call = rows[0]?.call;
      if (!call || call.ended_at) throw new HttpError(404, 'This call has ended.');
      if (!call.allow_calls) throw new HttpError(403, 'Calls are turned off here.');
      const sources = ['microphone', 'camera', ...(call.allow_screen_share ? ['screen_share', 'screen_share_audio'] : [])];
      const now = Math.floor(Date.now() / 1000);
      const part = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
      const unsigned = `${part({ alg: 'HS256', typ: 'JWT' })}.${part({
        name: call.full_name ?? '',
        video: { room: call.id, roomJoin: true, canPublish: true, canSubscribe: true, canPublishData: true, canPublishSources: sources },
        iss: k.key, sub: user.id, nbf: now - 10, exp: now + 2 * 3600,
      })}`;
      return { url: k.url, token: `${unsigned}.${crypto.createHmac('sha256', k.secret).update(unsigned).digest('base64url')}` };
    },
  };
}
