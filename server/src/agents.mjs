// The console's Agents page: what EA Meet's automatic helpers did, and what went wrong, for
// everyone or for one client (server/db/migrations/0031_agents.sql). It keeps which email was
// sent and how calls went, never what anyone wrote, said or shared.
import fs from 'node:fs';
import { HttpError, isUuid, limiter } from './http.mjs';

const KEEP_DAYS = 90;
const SHOW_DAYS = 30;
/** Lines on the page; there is no paging, the newest matter. */
const SHOW = 100;

/** Why an email didn't go out, for someone who doesn't read server logs. */
export function whyNotSent(e) {
  const m = String(e?.message ?? '');
  const code = Number(/refused the email \((\d{3})/.exec(m)?.[1] ?? 0);
  if (code === 401 || code === 403) return 'MailerSend refused the server’s key';
  if (code === 422) return 'MailerSend refused the address';
  if (code === 429) return 'MailerSend’s sending limit is reached';
  if (code >= 500 || /timeout|took too long|ECONN|ENOTFOUND|EAI_AGAIN|fetch failed|closed the connection/i.test(`${m} ${e?.name ?? ''} ${e?.cause?.code ?? ''}`)) return 'The email service did not answer';
  return 'The email service refused it';
}

/** The kind of device, and nothing more precise. */
export function deviceOf(agent = '', origin = '') {
  if (/^https?:\/\/tauri\.localhost$|^tauri:/.test(origin)) return 'Windows app';
  if (/iPhone|iPad|iPod/.test(agent)) return 'iPhone or iPad';
  if (/Android/.test(agent)) return 'Android';
  if (/Windows/.test(agent)) return 'Windows browser';
  if (/Macintosh|Mac OS X/.test(agent)) return 'Mac';
  return 'Other device';
}

export function createAgents({ db, cfg, log }) {
  const reports = limiter(60, 10 * 60_000); // per person
  const quietly = (p) => p.catch((e) => log('agents: could not note this down:', e.message));

  const event = (helper, ok, { company = null, kind = '', note = '' } = {}) =>
    db.q('insert into app.helper_events (helper, company_id, ok, kind, note) select $1, (select id from public.companies where id = $2), $3, $4, $5', [helper, company, ok, kind, note.slice(0, 300)]);

  /** Notes a run; when a helper stops working or works again, that is a line of its own. */
  async function ran(helper, ok, note = '') {
    const was = await db.one('select ok from app.helper_runs where helper = $1', [helper]);
    await db.q(`insert into app.helper_runs (helper, ok, note, ok_at) values ($1, $2, $3, case when $2 then now() end)
      on conflict (helper) do update set at = now(), ok = excluded.ok, note = excluded.note, ok_at = coalesce(excluded.ok_at, app.helper_runs.ok_at)`, [helper, ok, note]);
    if (was ? was.ok !== ok : !ok) await event(helper, ok, { kind: ok ? 'again' : 'stopped', note });
  }

  /** The company an email is about: the one given, else the one the person belongs to. */
  const companyOf = async (to) => (await db.one(
    `select w.company_id as id from app.users u join public.workspace_members m on m.user_id = u.id join public.workspaces w on w.id = m.workspace_id
     where u.email = $1 order by m.joined_at limit 1`, [to]))?.id ?? null;

  const lineOf = (file) => {
    try {
      return fs.readFileSync(file, 'utf8').trim().split('\n')[0].slice(0, 300) || null;
    } catch {
      return null;
    }
  };

  return {
    /** The same mailer, noting whether each email went out. */
    watchMail: (mail) => ({
      ...mail,
      async send({ kind = '', company, ...message }) {
        const about = async () => company ?? companyOf(message.to);
        try {
          await mail.send(message);
        } catch (e) {
          await quietly(about().then((co) => event('emails', false, { company: co, kind, note: `${message.to}: ${whyNotSent(e)}` })));
          throw e;
        }
        await quietly(about().then((co) => event('emails', true, { company: co, kind })));
      },
    }),

    /** Runs a timed job and notes how it went. `judge` may find fault with what it returns. */
    watch: (helper, job, judge = () => '') => async () => {
      let note = '';
      let ok = true;
      try {
        note = judge(await job()) || '';
        ok = !note;
      } catch (e) {
        log(`${helper}:`, e.message);
        ok = false;
        note = 'It stopped with an error. The server’s log says more.';
      }
      await quietly(ran(helper, ok, note));
    },

    /** How a call went, from the app of someone who was in it. */
    async callReport(req, who, callId, r) {
      if (!isUuid(callId) || !r || typeof r !== 'object') throw new HttpError(400, 'Bad request');
      if (!reports.hit(who.id)) throw new HttpError(429, 'Too many requests. Wait a moment.');
      const n = (v, most) => (Number.isFinite(v) ? Math.min(most, Math.max(0, Math.round(v))) : 0);
      const day = 86_400;
      const people = n(r.people, 100);
      await db.q(`insert into app.call_reports (call_id, company_id, guest, device, seconds, people, failed, cut, rough, no_mic)
        select c.id, w.company_id, $3, $4, $5, $6, $7, $8, $9, $10
        from public.calls c join public.conversations v on v.id = c.conversation_id join public.workspaces w on w.id = v.workspace_id
        where c.id = $1 and ($3 or exists (select 1 from public.call_participants p where p.call_id = c.id and p.user_id = $2 and p.joined_at is not null))`,
      [callId, who.id, who.guest === true, deviceOf(req.headers['user-agent'], req.headers.origin), n(r.seconds, day), people, Math.min(people, n(r.failed, 100)), n(r.cut, day), n(r.rough, day), r.noMic === true]);
      return { ok: true };
    },

    /** Everything on the page. `id`: one client, or everyone. */
    async page(id) {
      const since = `now() - interval '${SHOW_DAYS} days'`;
      const [runs, events, emails, calls, bad, guests, waiting] = await Promise.all([
        db.q('select helper, at, ok, note, ok_at from app.helper_runs'),
        db.q(`select id::text, at, helper, company_id, ok, kind, note from app.helper_events
          where at > ${since} and not ok and ($1::uuid is null or company_id = $1) order by at desc limit ${SHOW}`, [id]),
        db.one(`select count(*) filter (where ok)::int as sent, count(*) filter (where not ok)::int as failed, max(at) filter (where ok) as last_at
          from app.helper_events where helper = 'emails' and at > ${since} and ($1::uuid is null or company_id = $1)`, [id]),
        db.one(`select count(distinct call_id)::int as calls, max(at) as last_at from app.call_reports where at > ${since} and ($1::uuid is null or company_id = $1)`, [id]),
        // One line per call, however many people in it had trouble.
        db.q(`select r.call_id as id, max(r.at) as at, r.company_id, bool_or(r.guest) as guest, jsonb_agg(distinct r.device) as devices,
            max(r.failed) as failed, max(r.cut) as cut, max(r.rough) as rough, bool_or(r.no_mic) as no_mic
          from app.call_reports r where r.at > ${since} and ($1::uuid is null or r.company_id = $1)
            and (r.failed > 0 or r.cut >= 5 or (r.rough >= 10 and r.rough * 10 >= r.seconds) or r.no_mic)
          group by r.call_id, r.company_id order by 2 desc limit ${SHOW}`, [id]),
        db.q(`select g.id, g.asked_at as at, w.company_id from app.call_guests g join public.calls c on c.id = g.call_id
            join public.conversations v on v.id = c.conversation_id join public.workspaces w on w.id = v.workspace_id
          where g.state = 'left' and g.let_in_at is null and g.asked_at > ${since} and ($1::uuid is null or w.company_id = $1) order by 2 desc limit ${SHOW}`, [id]),
        cfg.bucket ? db.q(`select w.company_id, count(*)::int as files from public.files f join public.conversations v on v.id = f.conversation_id join public.workspaces w on w.id = v.workspace_id
          where f.stored_size is not null and f.bucket_at is null and f.message_id is not null and f.deleted_at is null and f.created_at < now() - interval '1 hour'
            and ($1::uuid is null or w.company_id = $1) group by 1`, [id]) : { rows: [] },
      ]);
      return {
        at: new Date().toISOString(), days: SHOW_DAYS,
        runs: runs.rows, events: events.rows, emails, calls: { ...calls, bad: bad.rows, unanswered: guests.rows }, waiting: waiting.rows,
        update: lineOf(cfg.updateNote),
      };
    },

    async tidy() {
      for (const t of ['helper_events', 'call_reports']) await db.q(`delete from app.${t} where at < now() - interval '${KEEP_DAYS} days'`);
    },
  };
}
