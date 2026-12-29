// Joining a call by link, without an account (server/db/migrations/0021_guests.sql).
//
//   POST /api/guest/look   { token }         what the link opens
//   POST /api/guest/ask    { token, name }   ask to join; answers with a pass for this one call
//   With the pass:
//   GET  /api/guest/status, /api/guest/events, /api/guest/ice, POST /api/guest/leave
//   POST /api/guest/realtime/call-join, call-leave, call-signal, call-report
//   POST /api/guest/problem                  "Report a problem"
//
// The pass opens nothing else on the server, and the call itself only after someone in it
// has let the guest in.
import crypto from 'node:crypto';
import { HttpError, limiter, readJson } from './http.mjs';

const hashOf = (secret) => crypto.createHash('sha256').update(secret).digest('hex');
const GONE = 'This link doesn’t work any more. Ask the person who sent it for a new one.';

/** A name as others will see it: one line, no invisible characters, up to 60 letters. */
export function guestName(v) {
  const name = typeof v === 'string' ? v.normalize('NFC').replace(/[\p{C}\p{Zl}\p{Zp}]/gu, ' ').replace(/\s+/g, ' ').trim() : '';
  if (!name) throw new HttpError(400, 'Type your name first.');
  if ([...name].length > 60) throw new HttpError(400, 'That name is too long.');
  return name;
}

export function createGuests({ db, hub, calls, ipOf, agents, problems }) {
  const looks = limiter(240, 60_000);
  const asks = limiter(30, 10 * 60_000);

  const look = async (req, token) => {
    if (!looks.hit(ipOf(req))) throw new HttpError(429, 'Too many tries. Wait a minute and try again.');
    const r = typeof token === 'string' && /^[0-9a-f]{32}$/.test(token) ? (await db.one('select app.guest_look($1) as r', [token]))?.r : null;
    if (!r) throw new HttpError(404, GONE);
    return r;
  };
  const status = async (id) => (await db.one('select app.guest_status($1) as r', [id])).r;
  /** The guest whose pass came with this request, with where they stand right now. */
  const needGuest = async (req, inCall = false) => {
    const secret = /^Bearer (g_[\w-]{43})$/.exec(req.headers.authorization ?? '')?.[1];
    const row = secret && (await db.one('select id from app.call_guests where secret_hash = $1', [hashOf(secret)]));
    if (!row) throw new HttpError(401, GONE);
    const g = await status(row.id);
    if (inCall && g.state !== 'in') throw new HttpError(403, 'You’re not in this call.');
    return g;
  };
  /** The call always comes from the pass, never from what the page sends. */
  const inRoom = (then) => async (req) => {
    const g = await needGuest(req, true);
    await then(g, await readJson(req));
    return { ok: true };
  };

  return {
    routes: {
      'POST /api/guest/look': async (req) => {
        const { call, ...r } = await look(req, (await readJson(req)).token);
        return { ...r, live: !!call };
      },
      'POST /api/guest/ask': async (req) => {
        const b = await readJson(req);
        const name = guestName(b.name);
        await look(req, b.token);
        if (!asks.hit(ipOf(req))) throw new HttpError(429, 'Too many tries. Wait a few minutes and try again.');
        const secret = `g_${crypto.randomBytes(32).toString('base64url')}`;
        const { id } = await db.one('select app.guest_ask($1, $2, $3) as id', [b.token, name, hashOf(secret)]);
        return { token: secret, id };
      },
      'GET /api/guest/status': (req) => needGuest(req),
      'POST /api/guest/leave': async (req) => {
        await db.q('select app.guest_leave($1)', [(await needGuest(req)).id]);
        return { ok: true };
      },
      'GET /api/guest/ice': async (req) => calls.iceServers(await needGuest(req, true)),
      'POST /api/guest/realtime/call-join': inRoom((g, b) => hub.enterCall(g, b.cid, g.call)),
      'POST /api/guest/realtime/call-leave': inRoom((g, b) => hub.leaveCall(g, b.cid, g.call)),
      'POST /api/guest/realtime/call-signal': inRoom((g, b) => hub.signal(g, b.cid, g.call, b.m)),
      // Also for someone nobody let in, or after the call: that may be the problem.
      'POST /api/guest/problem': async (req) => {
        const g = await needGuest(req);
        return problems.report(req, { id: g.id, guest: true, name: (await db.one('select name from app.call_guests where id = $1', [g.id])).name, call: g.call }, await readJson(req));
      },
      // Sent on the way out, so the guest may just have left. Only someone who was let in has a call to tell about.
      'POST /api/guest/realtime/call-report': async (req) => {
        const g = await needGuest(req);
        if (!(await db.one('select 1 as ok from app.call_guests where id = $1 and let_in_at is not null', [g.id]))) throw new HttpError(403, 'You’re not in this call.');
        return agents.callReport(req, { id: g.id, guest: true }, g.call, (await readJson(req)).r);
      },
    },
    /** GET /api/guest/events */
    async events(req, res, cors) {
      const g = await needGuest(req);
      if (g.state !== 'waiting' && g.state !== 'in') throw new HttpError(401, GONE);
      return hub.open(req, res, { id: g.id, guest: true }, cors);
    },
    /** Notices guests who closed the page. */
    tidy: () => db.q('select app.tidy_guests($1::uuid[])', [`{${hub.guests().join(',')}}`]),
  };
}
