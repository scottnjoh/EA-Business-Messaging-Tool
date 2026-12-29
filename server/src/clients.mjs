// The console's client side: watching clients, bringing new ones on board, and activating or
// pausing them. The rules are in the database (server/db/migrations/0015 and 0016); the
// emails go out from here. The platform owner sees names, numbers and orders, never messages.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { administratorActions } from './administrators.mjs';
import { cleanEmail, validEmail } from './auth.mjs';
import { templates } from './mail.mjs';
import { HttpError, isUuid } from './http.mjs';

const MAX_COLLEAGUES = 20;
const CHANNEL = /^[a-z0-9][a-z0-9_-]{0,79}$/;
const num = (v) => (v === null || v === undefined || v === '' ? null : Number(v));

/**
 * Which version is this? Read from the code folder's own Git files when the server starts, so
 * it is the version that is running, not one that was fetched since.
 */
export function readVersion(root) {
  try {
    const git = path.join(root, '.git');
    const head = fs.readFileSync(path.join(git, 'HEAD'), 'utf8').trim();
    const ref = /^ref: (refs\/heads\/(.+))$/.exec(head);
    if (!ref) return { commit: /^[0-9a-f]{40}$/.test(head) ? head : null, branch: null };
    let commit = null;
    try {
      commit = fs.readFileSync(path.join(git, ref[1]), 'utf8').trim();
    } catch {
      const line = fs.readFileSync(path.join(git, 'packed-refs'), 'utf8').split('\n').find((l) => l.endsWith(` ${ref[1]}`));
      commit = line?.slice(0, 40) ?? null;
    }
    return { commit, branch: ref[2] };
  } catch {
    return { commit: null, branch: null };
  }
}

// Where clients' answers and problem reports go until the owner sets a contact email; the website shows the same (web/src/lib/config.ts).
const CONTACT_EMAIL = 'contact@cm-ea.com';
export const contactAddress = (db) => async () => (await db.one('select contact_email as e from app.platform_settings'))?.e || CONTACT_EMAIL;

export function createClients({ db, cfg, auth, mail, writeIn, sendInvite, askToJoin, stats, log, agents, problems, fetchImpl = fetch }) {
  const one = async (sql, params) => (await db.one(sql, params))?.r;
  /** As the owner: the database functions check once more that it is the owner. */
  const asOwner = async (user, sql, params) => (await db.asUser(user.id, (c) => c.query(sql, params))).rows[0]?.r;
  const billingLink = `${cfg.appUrl}/#/company`;
  const invoiceLink = (o) => (o.seller ? `${cfg.appUrl}/#/invoice/${o.id}` : billingLink);
  /** `which` is the email's name in mail.mjs. It is written in the person's language. `co`: the client it is about. */
  const mailTo = async (co, to, which, values, replyTo) => {
    if (!mail.ready || !to) return false;
    try {
      await mail.send({ to, company: co, replyTo: replyTo || undefined, ...(await writeIn(to))[which](values) });
      return true;
    } catch (e) {
      log('mail: failed:', e.message);
      return false;
    }
  };
  const needClient = async (id) => {
    const c = isUuid(id) ? await db.one('select id, name, house from public.companies where id = $1', [id]) : null;
    if (!c) throw new HttpError(400, 'That company no longer exists.');
    return c;
  };

  async function system() {
    const size = Number((await db.one('select pg_database_size(current_database())::text as n')).n);
    let disk = null;
    try {
      const s = fs.statfsSync(cfg.dataDir);
      disk = { total: s.blocks * s.bsize, free: s.bavail * s.bsize };
    } catch { /* not available on this system */ }
    // Files at Wasabi: how much is there, and what should have been copied by now but wasn't.
    const f = await db.one(`select coalesce(sum(stored_size) filter (where bucket_at is not null), 0)::text as there,
      count(*) filter (where bucket_at is null and message_id is not null and deleted_at is null and created_at < now() - interval '1 hour')::int as waiting,
      (select count(*) from app.client_buckets)::int as buckets
      from public.files where stored_size is not null`);
    const bucket = cfg.bucket ? { name: cfg.bucket.name, bytes: Number(f.there), waiting: f.waiting, buckets: f.buckets } : null;
    let lastBackup = null;
    try {
      const at = new Date(fs.readFileSync(cfg.backupStamp, 'utf8').trim());
      if (!Number.isNaN(at.getTime())) lastBackup = at.toISOString();
    } catch { /* no backup yet, or made before backups wrote this down */ }
    return {
      memory: { total: os.totalmem(), free: availableMemory() }, disk, bucket, database: size, load: os.loadavg()[0], cpus: os.cpus().length,
      startedAt: new Date(Date.now() - process.uptime() * 1000).toISOString(), lastBackup, mail: mail.mode, relay: !!(cfg.turn.urls.length || cfg.turn.turnixToken), ...stats(),
    };
  }

  /** Asks each online version how it is. Never throws: an instance that doesn't answer is "down". */
  async function instances() {
    const ask = async ([lane, name, url]) => {
      if (!url) return { lane, name, url: null, up: null };
      const t = Date.now();
      try {
        const res = await fetchImpl(`${url}/api/health`, { signal: AbortSignal.timeout(6000), redirect: 'error' });
        const h = await res.json();
        if (!res.ok || !h.ok) throw new Error('not healthy');
        return { lane, name, url, up: true, ms: Date.now() - t, commit: h.commit ?? null, branch: h.branch ?? null, people: h.people ?? 0, calls: h.calls ?? 0, startedAt: h.started_at ?? null };
      } catch {
        return { lane, name, url, up: false };
      }
    };
    return Promise.all([['dev', 'Development', cfg.console.developmentUrl], ['staging', 'Staging', cfg.console.stagingUrl], ['main', 'Production', cfg.console.productionUrl]].map(ask));
  }

  async function onboard(user, b) {
    if (!mail.ready) throw new HttpError(503, 'Set up email on the server first: the new client gets their way in by email.');
    const adminEmail = cleanEmail(b.admin?.email);
    const adminName = String(b.admin?.name ?? '').replace(/\s+/g, ' ').trim();
    if (!validEmail(adminEmail)) throw new HttpError(400, 'Enter the admin’s email address.');
    if (adminName.length < 1 || adminName.length > 80) throw new HttpError(400, 'Enter the admin’s name (up to 80 characters).');
    if (adminEmail === cleanEmail(user.email)) throw new HttpError(400, 'Use the client’s own email address, not yours: the admin sees the client’s messages.');
    if ([b.colleagues, b.channels].some((x) => x !== undefined && (!Array.isArray(x) || x.some((v) => typeof v !== 'string')))) throw new HttpError(400, 'Bad request');
    const colleagues = [...new Set((b.colleagues ?? []).map(cleanEmail))].filter((e) => e && e !== adminEmail);
    const wrong = colleagues.find((e) => !validEmail(e));
    if (wrong) throw new HttpError(400, `“${wrong.slice(0, 80)}” is not a valid email address.`);
    if (colleagues.length > MAX_COLLEAGUES) throw new HttpError(400, `Add up to ${MAX_COLLEAGUES} colleagues here. The client’s admin can invite the rest.`);
    const channels = [...new Set(b.channels ?? [])];
    if (channels.length > 10 || channels.some((c) => !CHANNEL.test(c))) throw new HttpError(400, 'Channel names use small letters, numbers and dashes, up to 10 channels.');
    const pay = b.payment ? { people: num(b.payment.people), months: num(b.payment.months), amount: num(b.payment.amount), reference: String(b.payment.reference ?? '').slice(0, 120) } : null;
    const trial = pay ? 0 : num(b.trialDays);
    if (![trial, ...(pay ? [pay.people ?? 1, pay.months] : [])].every((n) => Number.isInteger(n) && n >= 0 && n <= 100_000) || (pay && !(pay.amount >= 0))) throw new HttpError(400, 'Check the numbers.');

    // Everything or nothing: a problem halfway leaves no half-made client behind.
    const made = await db.tx(async (c) => {
      await c.query(`select set_config('app.user_id', $1, true)`, [user.id]);
      const account = async (email, name) => {
        const old = (await c.query('select id, (password_set or last_sign_in_at is not null) as known from app.users where email = $1', [email])).rows[0];
        if (old) return old;
        return { id: (await c.query('insert into app.users (email, full_name, invited_at) values ($1, $2, now()) returning id', [email, name])).rows[0].id, known: false };
      };
      const admin = await account(adminEmail, adminName);
      const ws = (await c.query('select app.onboard_company($1, $2, $3, $4, $5, $6, $7::text[]) as r',
        [admin.id, String(b.name ?? ''), String(b.country ?? '').slice(0, 60), String(b.size ?? '').slice(0, 20), String(b.plan ?? ''), trial, channels])).rows[0].r;
      const co = (await c.query('select company_id as r from public.workspaces where id = $1', [ws])).rows[0].r;
      const order = pay ? (await c.query('select public.platform_record_payment($1, $2, $3, $4, $5, $6) as r', [co, String(b.plan ?? ''), pay.people, pay.months, pay.amount, pay.reference])).rows[0].r : null;
      const team = [];
      for (const email of colleagues) {
        const who = await account(email, null);
        // Someone who already uses EA Meet with another company is asked first, as always.
        if (!who.known) {
          await c.query('select app.check_room($1, $2)', [co, who.id]);
          await c.query('insert into public.workspace_members (workspace_id, user_id) values ($1, $2) on conflict do nothing', [ws, who.id]);
        }
        team.push({ ...who, email });
      }
      return { admin, ws, co, order, team };
    });

    const name = (await db.one('select name from public.companies where id = $1', [made.co])).name;
    const emails = [];
    const post = async (email, send) => {
      try {
        await send();
        emails.push({ email, sent: true });
      } catch (e) {
        log('mail: invite failed:', e.message);
        emails.push({ email, sent: false });
      }
    };
    await post(adminEmail, () => (made.admin.known
      ? writeIn(adminEmail).then((t) => mail.send({ to: adminEmail, company: made.co, ...t.companyReady({ company: name, link: `${cfg.appUrl}/#/app` }) }))
      : sendInvite(made.admin.id, adminEmail, made.ws, user.id)));
    if (made.order) await mailTo(made.co, adminEmail, 'paid', { order: made.order, company: name, link: invoiceLink(made.order) });
    for (const p of made.team) await post(p.email, () => (p.known ? askToJoin(user, made.ws, p, p.email) : sendInvite(p.id, p.email, made.ws, user.id)));
    return { companyId: made.co, name, emails };
  }

  const actions = {
    ...administratorActions({ db, cfg, auth, mailTo }),
    async overview(user) {
      const [clients, days, s, plans, sys, room, two, reports] = await Promise.all([
        one('select app.console_clients() as r'), one('select app.console_days() as r'),
        one('select to_jsonb(s) - $1::text as r from app.platform_settings s', ['only_one']),
        one('select jsonb_agg(to_jsonb(p) order by p.sort) as r from public.plans p'), system(), one('select app.server_room() as r'), auth.twoStepStatus(user.id), problems.open()]);
      return { clients, days, settings: s, plans, system: sys, room, my_two_step: two.on, reports };
    },
    async instances() {
      return { instances: await instances() };
    },
    async client(_user, b) {
      await needClient(b.id);
      const [people, orders, days] = await Promise.all([
        one('select app.console_people($1) as r', [b.id]), one('select app.console_orders($1) as r', [b.id]), one('select app.console_days($1) as r', [b.id])]);
      return { people, orders, days, bucket: cfg.bucket ? (await one('select name as r from app.client_buckets where company_id = $1', [b.id])) ?? '' : null,
        trial_people: await one('select trial_people as r from public.companies where id = $1', [b.id]) };
    },
    /** What the automatic helpers did, for everyone or for one client (agents.mjs). */
    async agents(_user, b) {
      const id = b.id ? (await needClient(b.id)).id : null;
      const [page, reports] = await Promise.all([agents.page(id), problems.list(id, `now() - interval '30 days'`)]);
      return { ...page, reports };
    },
    /** A problem someone reported is dealt with, or not after all. */
    reportDone: (_user, b) => problems.settle(b.id, b.done),
    onboard,
    /** Sends the invitation again to someone who hasn't signed in yet. */
    async resend(user, b) {
      await needClient(b.id);
      const p = isUuid(b.userId) ? await db.one(
        `select u.id, u.email, (u.password_set or u.last_sign_in_at is not null) as known, m.workspace_id as ws
         from app.users u join public.workspace_members m on m.user_id = u.id join public.workspaces w on w.id = m.workspace_id
         where u.id = $1 and w.company_id = $2 order by m.joined_at limit 1`, [b.userId, b.id]) : null;
      if (!p) throw new HttpError(400, 'That person is no longer with this company.');
      if (p.known) throw new HttpError(409, 'That person has already signed in.');
      try {
        await sendInvite(p.id, p.email, p.ws, user.id);
      } catch (e) {
        log('mail: invite failed:', e.message);
        throw new HttpError(502, 'Could not send the invite email. Check the server’s email settings, then try again.');
      }
      return { ok: true };
    },
    async company(user, b) {
      const c = await needClient(b.id);
      await asOwner(user, 'select public.platform_company_action($1, $2) as r', [b.id, String(b.do ?? '')]);
      const to = await contact(c.id);
      if (b.do === 'pause') await mailTo(c.id, to, 'paused', { company: c.name, unpaid: false, link: billingLink });
      if (b.do === 'resume') await mailTo(c.id, to, 'active', { company: c.name, link: `${cfg.appUrl}/#/app` });
      return { ok: true };
    },
    async payment(user, b) {
      const c = await needClient(b.id);
      const order = await asOwner(user, 'select public.platform_record_payment($1, $2, $3, $4, $5, $6) as r',
        [b.id, String(b.plan ?? ''), b.people == null ? null : whole(b.people), whole(b.months), num(b.amount), String(b.reference ?? '').slice(0, 120)]);
      await mailTo(c.id, await contact(c.id), 'paid', { order, company: c.name, link: invoiceLink(order) });
      return { order };
    },
    async paid(user, b) {
      if (!isUuid(b.orderId)) throw new HttpError(400, 'Bad request');
      const order = await asOwner(user, 'select public.platform_mark_paid($1, $2) as r', [b.orderId, String(b.reference ?? '').slice(0, 120)]);
      const c = await db.one('select c.id, c.name, p.email from public.orders o join public.companies c on c.id = o.company_id left join public.profiles p on p.id = o.created_by where o.id = $1', [order.id]);
      await mailTo(c.id, c.email, 'paid', { order, company: c.name, link: invoiceLink(order) });
      return { order };
    },
    /** The money for the reference a client gave isn't there: they are asked to check it. */
    async notfound(user, b) {
      if (!isUuid(b.orderId)) throw new HttpError(400, 'Bad request');
      const said = await db.one('select client_reference as r, company_id as co from public.orders where id = $1', [b.orderId]);
      const order = await asOwner(user, 'select public.platform_payment_not_found($1) as r', [b.orderId]);
      const c = await needClient(said.co);
      await mailTo(c.id, await contact(c.id), 'notFound', { order, reference: said.r, company: c.name, link: invoiceLink(order) });
      return { order };
    },
    async seller(user, b) {
      await asOwner(user, 'select public.platform_save_seller($1::jsonb, $2) as r', [JSON.stringify(b.seller ?? {}), num(b.vatRate)]);
      return { ok: true };
    },
    async notes(_user, b) {
      await needClient(b.id);
      await db.q('update public.companies set notes = $2 where id = $1', [b.id, String(b.notes ?? '').slice(0, 2000)]);
      return { ok: true };
    },
    /** Places in one client's free trial. null: the usual number. People who are already in stay in. */
    async places(_user, b) {
      await needClient(b.id);
      const n = num(b.people);
      if (n !== null && !(Number.isInteger(n) && n >= 1 && n <= 100_000)) throw new HttpError(400, 'Enter a whole number of people, at least 1.');
      const done = await db.one('update public.companies set trial_people = $2 where id = $1 and not house and coalesce(paid_until <= now(), true) returning id', [b.id, n]);
      if (!done) throw new HttpError(409, 'This client is not on a free trial. Its places follow what it paid for.');
      return { ok: true };
    },
    async rule(user, b) {
      await asOwner(user, 'select public.platform_set_auto_pause($1, $2) as r', [b.on === true, whole(b.days)]);
      return { ok: true };
    },
    async plan(user, b) {
      await asOwner(user, 'select public.platform_save_plan($1::jsonb) as r', [JSON.stringify(b.plan ?? {})]);
      return { ok: true };
    },
    async settings(user, b) {
      await asOwner(user, 'select public.platform_save_settings($1::jsonb) as r', [JSON.stringify(b.settings ?? {})]);
      return { ok: true };
    },
  };
  const contact = async (co) => (await db.one('select email from public.profiles where id = app.company_contact($1)', [co]))?.email;

  return {
    actions,
    /** Every hour: tells clients their plan ends soon, and pauses those that stayed unpaid (only if that is turned on). */
    async checkPayments() {
      for (const c of (await db.q('select * from app.ending_soon()')).rows) {
        await mailTo(c.company_id, c.email, 'ending', { company: c.name, endsAt: c.ends_at, trial: c.trial, link: billingLink });
      }
      const paused = (await db.q('select * from app.pause_unpaid()')).rows;
      for (const c of paused) {
        log(`clients: paused ${c.company_id} (plan ended, not renewed)`);
        await mailTo(c.company_id, c.email, 'paused', { company: c.name, unpaid: true, link: billingLink });
      }
      return paused.length;
    },
    /** Every few minutes: tells the owner about new companies, and sends the letters around a free trial. */
    async sendLetters() {
      if (!mail.ready) return 0; // nothing is marked as sent
      const due = (await db.q('select * from app.letters_due()')).rows;
      if (!due.length) return 0;
      const contactEmail = await contactAddress(db)();
      for (const l of due) {
        if (l.letter === 'arrived') {
          await mailTo(l.company_id, contactEmail, 'arrived', { company: l.name, person: l.person, email: l.email, country: l.country, size: l.size, endsAt: l.ends_at, link: cfg.consoleUrl || `${cfg.appUrl}/#/platform` }, l.email);
        } else {
          await mailTo(l.company_id, l.email, l.letter, { company: l.name, link: l.letter === 'after' ? billingLink : `${cfg.appUrl}/#/app`, stop: `${cfg.appUrl}/api/letters/stop?c=${l.company_id}&k=${l.key}` }, contactEmail);
        }
      }
      return due.length;
    },
  };
}

function whole(v) {
  const n = num(v);
  if (n === null || !Number.isInteger(n) || Math.abs(n) > 1_000_000) throw new HttpError(400, 'Check the numbers.');
  return n;
}

/** Memory programs can still get. (os.freemem leaves out what Linux only borrows for caching.) */
function availableMemory() {
  try {
    const kb = /^MemAvailable:\s+(\d+)/m.exec(fs.readFileSync('/proc/meminfo', 'utf8'))?.[1];
    if (kb) return Number(kb) * 1024;
  } catch { /* not Linux */ }
  return os.freemem();
}
