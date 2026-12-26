// Companies joining EA Meet: confirming an email address, invitations between companies,
// and the emails around orders. The rules themselves (limits, who may do what) are in the
// database: server/db/migrations/0015_companies.sql.
import crypto from 'node:crypto';
import { cleanEmail, sha256, validEmail } from './auth.mjs';
import { templates } from './mail.mjs';
import { HttpError, langOf, isUuid, limiter, readJson } from './http.mjs';

const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;

export function createCompanies({ db, cfg, auth, mail, writeIn, needUser, ipOf, log }) {
  // Anyone on the internet can reach these, and each one sends an email.
  const codesPerAddress = limiter(20, HOUR); // an office shares one address
  const codesPerDay = limiter(100, DAY);
  const tries = limiter(30, 10 * 60_000);
  const referencesPerPerson = limiter(10, 10 * 60_000);
  const invitesPerPerson = limiter(60, HOUR);
  const invitesPerCompany = limiter(200, DAY);
  const invitesPerTarget = limiter(5, DAY);

  const asUser = async (user, sql, params) => (await db.asUser(user.id, (c) => c.query(sql, params))).rows[0];
  const invoiceLink = (o) => (o.seller ? `${cfg.appUrl}/#/invoice/${o.id}` : `${cfg.appUrl}/#/company`);
  const sendQuietly = (message) => mail.send(message).catch((e) => log('mail: failed:', e.message));

  /** An invitation email may be sent now? Throws in plain words if not. */
  async function checkInvite(user, workspaceId, email) {
    const ws = await db.one('select company_id from public.workspaces where id = $1', [workspaceId]);
    if (!invitesPerPerson.hit(user.id) || !invitesPerCompany.hit(ws.company_id) || !invitesPerTarget.hit(email)) {
      throw new HttpError(429, 'Too many invites for now. Try again later.');
    }
    return ws.company_id;
  }

  /** Asks someone who uses EA Meet with another company whether they want to join this workspace too. */
  async function askToJoin(user, workspaceId, person, email) {
    if (await db.one('select 1 as x from public.workspace_members where workspace_id = $1 and user_id = $2', [workspaceId, person.id])) {
      throw new HttpError(409, 'That person is already in this workspace.');
    }
    const token = crypto.randomBytes(32).toString('base64url');
    await db.q(
      `insert into app.workspace_invites (token_hash, workspace_id, user_id, invited_by, expires_at) values ($1, $2, $3, $4, now() + interval '7 days')
       on conflict (workspace_id, user_id) do update set token_hash = excluded.token_hash, invited_by = excluded.invited_by, expires_at = excluded.expires_at`,
      [sha256(token), workspaceId, person.id, user.id]);
    const n = await db.one('select (select name from public.workspaces where id = $1) as workspace, (select company_id from public.workspaces where id = $1) as company, (select full_name from public.profiles where id = $2) as inviter, (select lang from app.users where id = $2) as lang', [workspaceId, user.id]);
    await mail.send({ to: email, company: n.company, ...(await writeIn(email, n.lang)).join({ link: `${cfg.appUrl}/#/join?token=${encodeURIComponent(token)}`, ...n }) });
  }
  const findInvite = async (user, token) => {
    const r = await db.one(
      `select i.token_hash, i.workspace_id, i.user_id, w.name as workspace, p.full_name as inviter from app.workspace_invites i
       join public.workspaces w on w.id = i.workspace_id left join public.profiles p on p.id = i.invited_by
       where i.token_hash = $1 and i.expires_at > now()`, [sha256(String(token ?? ''))]);
    if (!r) throw new HttpError(400, 'This invitation has expired or was already used. Ask for a new one.');
    if (r.user_id !== user.id) throw new HttpError(403, 'This invitation is for a different email address. Sign in with the address it was sent to.');
    return r;
  };

  const orderEmails = async (order) => db.one(
    `select c.id, c.name as company, p.email, s.payment_instructions as instructions, s.contact_email as contact
     from public.orders o join public.companies c on c.id = o.company_id left join public.profiles p on p.id = o.created_by, app.platform_settings s where o.id = $1`, [order.id]);

  const routes = {
    // What the public website shows: plans, prices, whether companies can register.
    'GET /api/site': async () => {
      const site = (await db.one('select app.site_info() as r')).r;
      return { ...site, signup_open: site.signup_open && mail.ready };
    },

    // Registering, step 1: email a code. Answers the same whether or not the address has an account.
    'POST /api/signup/code': async (req) => {
      const email = cleanEmail((await readJson(req)).email);
      if (!validEmail(email)) throw new HttpError(400, 'Enter a valid email address.');
      if (!mail.ready || !(await db.one('select app.site_info() as r')).r.signup_open) throw new HttpError(403, 'New companies can’t register at the moment.');
      if (!codesPerAddress.hit(ipOf(req)) || !auth.maySend(email)) throw new HttpError(429, 'Too many emails. Wait a minute and try again.');
      if (!codesPerDay.hit('all')) throw new HttpError(429, 'Too many new registrations today. Try again tomorrow.');
      const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
      await db.q(
        `insert into app.signup_codes (email, code_hash, expires_at) values ($1, $2, now() + interval '30 minutes')
         on conflict (email) do update set code_hash = excluded.code_hash, attempts = 0, expires_at = excluded.expires_at`, [email, sha256(`${email}:${code}`)]);
      await db.q('delete from app.signup_codes where expires_at < now()');
      try {
        await mail.send({ to: email, ...templates(langOf(req)).signup({ code }) });
      } catch (e) {
        log('mail: sign-up code failed:', e.message);
        throw new HttpError(502, 'Could not send the email. Try again in a few minutes.');
      }
      return { ok: true };
    },
    // Step 2: the code proves the address is theirs. Signs them in, making the account if it's new.
    'POST /api/signup/verify': async (req) => {
      const b = await readJson(req);
      const email = cleanEmail(b.email);
      const wrong = new HttpError(400, 'That code is wrong or has expired. Ask for a new one.');
      if (!tries.hit(ipOf(req))) throw new HttpError(429, 'Too many tries. Wait a few minutes.');
      // Counts the try first, so guessing in parallel doesn't get extra tries.
      const row = await db.one('update app.signup_codes set attempts = attempts + 1 where email = $1 and expires_at > now() and attempts < 5 returning code_hash', [email]);
      if (!row || row.code_hash !== sha256(`${email}:${String(b.code ?? '').trim()}`)) throw wrong;
      const used = await db.one('delete from app.signup_codes where email = $1 and code_hash = $2 returning email', [email, row.code_hash]);
      if (!used) throw wrong;
      // "invited_at" marks an account that still has to choose its password.
      await db.q('insert into app.users (email, invited_at) values ($1, now()) on conflict (email) do nothing', [email]);
      const u = await db.one('select id from app.users where email = $1', [email]);
      return auth.signedInOnce(u.id, req.headers['user-agent'], b.twoStep === true);
    },

    // An invitation to a second company: look at it, then accept it.
    'POST /api/invite/look': async (req) => {
      const i = await findInvite(await needUser(req), (await readJson(req)).token);
      return { workspace: i.workspace, inviter: i.inviter };
    },
    'POST /api/invite/accept': async (req) => {
      const user = await needUser(req);
      const i = await findInvite(user, (await readJson(req)).token);
      await db.tx(async (c) => {
        await c.query('delete from app.workspace_invites where token_hash = $1', [i.token_hash]);
        await c.query('insert into public.workspace_members (workspace_id, user_id) values ($1, $2) on conflict do nothing', [i.workspace_id, user.id]);
      });
      return { workspaceId: i.workspace_id };
    },

    // Orders: the database checks and saves them; the emails go out from here.
    'POST /api/billing/order': async (req) => {
      const user = await needUser(req);
      const b = await readJson(req);
      if (!isUuid(b.workspaceId) || !Number.isInteger(b.months) || (b.people != null && !(Number.isInteger(b.people) && b.people > 0 && b.people <= 100_000))) throw new HttpError(400, 'Check the number of people and months.');
      if (b.billing) await asUser(user, 'select public.set_billing_details($1, $2::jsonb) as r', [b.workspaceId, JSON.stringify(b.billing)]);
      const order = (await asUser(user, 'select public.place_order($1, $2, $3, $4) as r', [b.workspaceId, String(b.plan ?? ''), b.people ?? null, b.months])).r;
      const info = await orderEmails(order);
      if (mail.ready) {
        const values = { order, company: info.company, instructions: info.instructions, link: invoiceLink(order) };
        void sendQuietly({ to: user.email, company: info.id, ...(await writeIn(user.email)).order(values) });
        if (validEmail(info.contact) && info.contact !== user.email) void sendQuietly({ to: info.contact, company: info.id, ...(await writeIn(info.contact)).order(values) });
      }
      return order;
    },
    // "I have paid", with the reference. The platform owner is told at once; nothing starts yet.
    'POST /api/billing/reference': async (req) => {
      const user = await needUser(req);
      const b = await readJson(req);
      if (!isUuid(b.workspaceId) || !isUuid(b.orderId)) throw new HttpError(400, 'Bad request');
      if (!referencesPerPerson.hit(user.id)) throw new HttpError(429, 'Too many tries. Wait a few minutes.');
      const order = (await asUser(user, 'select public.report_payment($1, $2, $3, $4) as r', [b.workspaceId, b.orderId, String(b.reference ?? ''), String(b.paidFrom ?? '')])).r;
      const info = await orderEmails(order);
      const owners = validEmail(info.contact) ? [info.contact] : (await db.q("select email from public.profiles where role = 'admin'")).rows.map((r) => r.email);
      if (mail.ready) for (const to of owners) void sendQuietly({ to, company: info.id, ...(await writeIn(to)).toCheck({ order, company: info.company, link: cfg.consoleUrl || `${cfg.appUrl}/#/platform` }) });
      return order;
    },
    'POST /api/billing/paid': async (req) => {
      const user = await needUser(req);
      const b = await readJson(req);
      if (!isUuid(b.orderId)) throw new HttpError(400, 'Bad request');
      const order = (await asUser(user, 'select public.platform_mark_paid($1, $2) as r', [b.orderId, String(b.reference ?? '').slice(0, 120)])).r;
      const info = await orderEmails(order);
      if (mail.ready && info.email) void sendQuietly({ to: info.email, company: info.id, ...(await writeIn(info.email)).paid({ order, company: info.company, link: invoiceLink(order) }) });
      return order;
    },
  };
  return { routes, checkInvite, askToJoin };
}
