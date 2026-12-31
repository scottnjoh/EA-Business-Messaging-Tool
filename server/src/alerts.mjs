// Who gets an alert on their phone, and what it says: new messages, calls, reminders and meetings.
import { HttpError } from './http.mjs';
import { goodEndpoint, goodKeys, sendPush, serverKey } from './webpush.mjs';

const LEVELS = ['all', 'mentions', 'none'];

/** Does this message mention the person? The same rule as mentionsMe in web/src/lib/notify.tsx. */
export function mentions(body, fullName) {
  const first = String(fullName ?? '').split(' ')[0];
  if (/@(everyone|here|channel)\b/i.test(body)) return true;
  return !!first && new RegExp(`@${first.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(body);
}
/** The message as one short plain line. */
export const plain = (body) => {
  const t = String(body ?? '').replace(/```/g, '').replace(/\*\*|`/g, '').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').replace(/\s+/g, ' ').trim();
  return t.length > 160 ? `${t.slice(0, 159)}…` : t;
};

/** What the alerts say around people's own words, by language. */
const WORDS = {
  en: {
    from: (who, place) => `${who} in ${place}`, files: (n) => `📎 ${n} files`, newMessage: 'New message',
    calling: (who) => `${who} is calling`, answer: 'Tap to answer', missed: (who) => `Missed call from ${who}`, openChat: 'Tap to open the chat',
    soon: 'Starts in 10 minutes', reminder: 'Reminder', saved: 'A message you saved',
  },
  fr: {
    from: (who, place) => `${who} dans ${place}`, files: (n) => `📎 ${n} fichiers`, newMessage: 'Nouveau message',
    calling: (who) => `${who} vous appelle`, answer: 'Touchez pour répondre', missed: (who) => `Appel manqué de ${who}`, openChat: 'Touchez pour ouvrir la discussion',
    soon: 'Commence dans 10 minutes', reminder: 'Rappel', saved: 'Un message que vous avez enregistré',
  },
};
const say = (row) => WORDS[row.lang] ?? WORDS.en;

export function createAlerts({ db, cfg, hub, fetchImpl, log }) {
  const key = serverKey(cfg.fileSecret);
  const ringing = new Map(); // "call:person" -> when we alerted, so a call rings once and "missed" can replace it
  let checkedTo = Date.now();

  const send = (sub, message, o = {}) =>
    sendPush({ sub, message, key, contact: cfg.publicUrl.startsWith('https:') ? cfg.publicUrl : 'https://example.com', ttl: o.ttl ?? 24 * 3600, urgent: !!o.urgent, fetchImpl })
      .then((r) => (r === 'gone' ? db.q('delete from app.push_subs where endpoint = $1', [sub.endpoint]) : r === 'failed' ? log('alerts: a phone alert was refused') : null))
      .catch((e) => log('alerts: a phone alert could not be sent:', e.name));
  /** Someone using EA Meet right now sees it there. */
  const away = (rows) => rows.filter((r) => !hub.isActive(r.user_id));

  const TITLE = `case when c.kind = 'dm' then null when c.kind = 'channel' then '#' || c.name else c.name end as place, c.id as conv, c.workspace_id as ws`;
  const SUBS = `join app.push_subs s on s.user_id = cm.user_id join app.sessions ss on ss.token_hash = s.session and ss.expires_at > now() join app.users au on au.id = cm.user_id`;

  async function message(id) {
    const { rows } = await db.q(
      `select s.*, au.lang, me.full_name as my_name, m.body, a.full_name as author, ${TITLE}, c.kind,
         (select jsonb_agg(f.name) from public.files f where f.message_id = m.id) as files
       from public.messages m join public.conversations c on c.id = m.conversation_id join public.profiles a on a.id = m.author_id
       join public.conversation_members cm on cm.conversation_id = c.id and cm.user_id <> m.author_id and not cm.muted
       ${SUBS} join public.profiles me on me.id = cm.user_id
       where m.id = $1 and m.deleted_at is null and m.created_at > now() - interval '5 minutes' and s.level <> 'none'`, [id]);
    await Promise.all(away(rows).filter((r) => r.level === 'all' || r.kind === 'dm' || mentions(r.body, r.my_name)).map((r) => send(r, {
      title: r.place ? say(r).from(r.author, r.place) : r.author,
      body: plain(r.body) || (r.files?.length === 1 ? `📎 ${r.files[0]}` : r.files ? say(r).files(r.files.length) : say(r).newMessage),
      tag: `msg-${r.conv}`, ws: r.ws, conv: r.conv,
    })));
  }

  async function call(callId, userId) {
    const { rows } = await db.q(
      `select s.*, au.lang, p.state, a.full_name as caller, ${TITLE}
       from public.call_participants p join public.calls k on k.id = p.call_id join public.conversations c on c.id = k.conversation_id
       join public.profiles a on a.id = coalesce(p.invited_by, k.started_by)
       join public.conversation_members cm on cm.conversation_id = c.id and cm.user_id = p.user_id ${SUBS}
       where p.call_id = $1 and p.user_id = $2 and p.state in ('ringing', 'missed') and s.level <> 'none'`, [callId, userId]);
    const id = `${callId}:${userId}`;
    for (const [k, at] of ringing) if (Date.now() - at > 3_600_000) ringing.delete(k);
    if (!rows.length) return;
    const missed = rows[0].state === 'missed';
    if (missed ? !ringing.delete(id) : ringing.has(id)) return;
    if (!missed && !away(rows).length) return;
    if (!missed) ringing.set(id, Date.now());
    await Promise.all(rows.map((r) => send(r, {
      title: say(r)[missed ? 'missed' : 'calling'](r.caller), body: r.place ?? say(r)[missed ? 'openChat' : 'answer'],
      tag: `call-${callId}`, ws: r.ws, conv: r.conv, call: !missed,
    }, { urgent: true, ttl: missed ? undefined : 40 })));
  }

  return {
    routes: (needUser, readJson) => ({
      'GET /api/push/key': async (req) => {
        await needUser(req);
        return { key: key.publicKey };
      },
      // Also sent each time EA Meet opens on the phone, so changes of address or level are followed.
      'POST /api/push/on': async (req) => {
        const u = await needUser(req);
        const b = await readJson(req);
        if (!goodEndpoint(b.endpoint) || !goodKeys(b.keys) || !LEVELS.includes(b.level)) throw new HttpError(400, 'This browser’s alerts are not supported.');
        await db.tx(async (c) => {
          await c.query('delete from app.push_subs where session = $1 and endpoint <> $2', [u.tokenHash, b.endpoint]);
          await c.query(
            `insert into app.push_subs (endpoint, user_id, session, p256dh, auth, level) values ($1, $2, $3, $4, $5, $6)
             on conflict (endpoint) do update set user_id = excluded.user_id, session = excluded.session, p256dh = excluded.p256dh, auth = excluded.auth, level = excluded.level`,
            [b.endpoint, u.id, u.tokenHash, b.keys.p256dh, b.keys.auth, b.level]);
        });
        return { ok: true };
      },
      'POST /api/push/off': async (req) => {
        await db.q('delete from app.push_subs where session = $1', [(await needUser(req)).tokenHash]);
        return { ok: true };
      },
    }),

    /** A change announced by the database (the same ones the open apps hear about). */
    async onDatabaseEvent(payload) {
      try {
        const ev = JSON.parse(payload);
        if (ev.t === 'messages' && ev.op === 'INSERT') await message(ev.new.id);
        else if (ev.t === 'call_participants' && ev.op !== 'DELETE') await call(ev.new.call_id, ev.new.user_id);
      } catch (e) {
        log('alerts:', e.message);
      }
    },

    /** Reminders that are due, and meetings that start in ten minutes. Looks at the time since last asked. */
    async checkTimes(now = Date.now()) {
      const span = [new Date(checkedTo).toISOString(), new Date(now).toISOString()];
      const due = await db.q(
        `select s.*, au.lang, m.body, ${TITLE}, 'reminder' as what, null as title, m.id::text as id
         from app.saved_messages v join public.messages m on m.id = v.message_id and m.deleted_at is null join public.conversations c on c.id = m.conversation_id
         join public.conversation_members cm on cm.conversation_id = c.id and cm.user_id = v.user_id ${SUBS}
         where v.remind_at > $1 and v.remind_at <= $2 and s.level <> 'none'
         union all
         select s.*, au.lang, null, ${TITLE}, 'meeting', m.title, m.id::text
         from public.meetings m join public.conversations c on c.id = m.conversation_id
         join public.conversation_members cm on cm.conversation_id = c.id and not cm.muted ${SUBS}
         where m.starts_at > $1::timestamptz + interval '10 minutes' and m.starts_at <= $2::timestamptz + interval '10 minutes' and m.cancelled_at is null and s.level <> 'none'`, span);
      checkedTo = now;
      await Promise.all(away(due.rows).map((r) => send(r, {
        title: r.what === 'meeting' ? r.title : say(r).reminder,
        body: r.what === 'meeting' ? `${say(r).soon}${r.place ? ` · ${r.place}` : ''}` : plain(r.body) || say(r).saved,
        tag: `${r.what}-${r.id}`, ws: r.ws, conv: r.conv,
      }, { urgent: true, ttl: 3600 })));
    },
  };
}
