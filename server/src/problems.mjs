// "Report a problem": people in the app, and guests in a call, write to the people who run
// EA Meet. The report is kept for the console's Agents page and sent by email.
import { deviceOf } from './agents.mjs';
import { HttpError, isUuid, limiter } from './http.mjs';

const TOPICS = ['call', 'sound', 'video', 'messages', 'files', 'alerts', 'signin', 'other'];
const KEEP_DAYS = 90;

/** What someone typed: line breaks stay, other invisible characters go. */
const tidyText = (v, most) => (typeof v === 'string' ? v.normalize('NFC').replace(/\r\n?/g, '\n').replace(/[^\P{C}\n]/gu, ' ').replace(/\n{3,}/g, '\n\n').trim().slice(0, most) : '');

export function createProblems({ db, cfg, mail, writeIn, contactEmail, log }) {
  const perPerson = limiter(6, 60 * 60_000);

  return {
    /** `who`: { id, email } for someone with an account, { id, guest: true, name, call } for a guest. */
    async report(req, who, b) {
      if (!TOPICS.includes(b.topic)) throw new HttpError(400, 'Choose what it is about.');
      const words = tidyText(b.words, 2000);
      if (words.length < 3) throw new HttpError(400, 'Write in a few words what happened.');
      if (!perPerson.hit(who.id)) throw new HttpError(429, 'You already sent several reports. Wait an hour and try again.');
      // The company comes from the server's own records, never just from what the app says.
      const from = who.guest
        ? await db.one(`select c.id, c.name from public.calls k join public.conversations v on v.id = k.conversation_id
            join public.workspaces w on w.id = v.workspace_id join public.companies c on c.id = w.company_id where k.id = $1`, [who.call])
        : await db.one(`select c.id, c.name from public.workspace_members m join public.workspaces w on w.id = m.workspace_id join public.companies c on c.id = w.company_id
            where m.user_id = $1 order by (w.id = $2) desc nulls last, m.joined_at limit 1`, [who.id, isUuid(b.workspaceId) ? b.workspaceId : null]);
      const person = who.guest ? who.name : (await db.one('select full_name as n from public.profiles where id = $1', [who.id]))?.n || who.email;
      const device = deviceOf(req.headers['user-agent'], req.headers.origin);
      const details = tidyText(b.details, 8000);
      const { id } = await db.one(
        `insert into app.problem_reports (company_id, user_id, guest_name, topic, words, device, details) values ($1, $2, $3, $4, $5, $6, $7) returning id`,
        [from?.id ?? null, who.guest ? null : who.id, who.guest ? who.name : null, b.topic, words, device, details]);
      // Kept already, so a refused email loses nothing: it shows on the Agents page.
      if (mail.ready) {
        const to = await contactEmail();
        void writeIn(to).then((t) => mail.send({
          to, company: from?.id, replyTo: who.guest ? undefined : who.email,
          ...t.problem({ person, guest: !!who.guest, email: who.guest ? '' : who.email, company: from?.name, topic: b.topic, words, device, details, link: `${cfg.consoleUrl || cfg.publicUrl}/#/agents${from ? `/${from.id}` : ''}`, console: !!cfg.consoleUrl }),
        })).catch((e) => log('mail: problem report failed:', e.message));
      }
      return { ok: true, id };
    },

    /** For the Agents page: everything still open, and what was settled lately. */
    async list(company, since) {
      return (await db.q(
        `select r.id, r.at, r.company_id, coalesce(p.full_name, r.guest_name, '') as person, p.email, (r.guest_name is not null) as guest, r.topic, r.words, r.device, r.details, r.done_at
         from app.problem_reports r left join public.profiles p on p.id = r.user_id
         where ($1::uuid is null or r.company_id = $1) and (r.done_at is null or r.at > ${since}) order by (r.done_at is not null), r.at desc limit 100`, [company])).rows;
    },
    open: async () => (await db.one('select count(*)::int as n from app.problem_reports where done_at is null')).n,
    async settle(id, done) {
      const r = isUuid(id) && (await db.one('update app.problem_reports set done_at = case when $2 then now() end where id = $1 returning id', [id, done === true]));
      if (!r) throw new HttpError(400, 'That report no longer exists.');
      return { ok: true };
    },
    tidy: () => db.q(`delete from app.problem_reports where at < now() - interval '${KEEP_DAYS} days'`),
  };
}
