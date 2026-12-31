// The EA Meet server: every web address it answers, in one place.
//
//   /api/auth/...       sign in, sign out, email links, passwords
//   /api/rpc/<name>     everything the app reads and changes (database functions, run as you)
//   /api/events         live updates (one connection per open app)
//   /api/realtime/...   typing, online/away, call signalling
//   /api/files/...      shared files      /api/avatars, /api/media/...   pictures
//   /api/invite         admins invite someone by email
//   /api/site, /api/signup/..., /api/billing/...   companies registering and paying (companies.mjs)
//   /api/guest/...      joining a call by link, without an account (guests.mjs)
//   /api/ice            relay servers for calls      /api/console   the owner's console
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createDb, migrate } from './db.mjs';
import { listen } from './pg.mjs';
import { createAuth, cleanEmail, validEmail } from './auth.mjs';
import { createMailer, templates } from './mail.mjs';
import { createHub } from './realtime.mjs';
import { createStorage } from './bucket.mjs';
import { createFiles } from './files.mjs';
import { createCalls } from './calls.mjs';
import { createConsole } from './console.mjs';
import { createCompanies } from './companies.mjs';
import { contactAddress, createClients, readVersion } from './clients.mjs';
import { createAgents } from './agents.mjs';
import { createProblems } from './problems.mjs';
import { createAlerts } from './alerts.mjs';
import { createGuests } from './guests.mjs';
import { sendDue } from './later.mjs';
import { loadFunctions, callFunction } from './rpc.mjs';
import { HttpError, fromDatabase, isUuid, langOf, limiter, readJson } from './http.mjs';

const CODE_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

export async function createApp(cfg, { log = console.log, fetchImpl = fetch, mailer } = {}) {
  const db = createDb(cfg.databaseUrl, cfg.poolSize);
  const auth = createAuth(db, cfg.fileSecret);
  const agents = createAgents({ db, cfg, log });
  const mail = agents.watchMail(mailer ?? createMailer(cfg.mail, cfg.dataDir));
  const hub = createHub(db, (...a) => log('live:', ...a));
  const alerts = createAlerts({ db, cfg, hub, fetchImpl, log });
  const storage = cfg.bucket ? createStorage(cfg.bucket) : null;
  const files = createFiles(db, cfg, { storage, log });
  // The database lets paying companies store without a limit, and the website says so, only while Wasabi is connected.
  await db.q('update app.platform_settings set files_elsewhere = $1 where files_elsewhere <> $1', [!!storage]);
  if (!storage && (await db.one('select 1 as n from public.files where bucket_at is not null and deleted_at is null limit 1'))) {
    log('warning: some shared files are only at Wasabi, but Wasabi is not set up, so they can’t be opened (deploy/setup-storage.sh)');
  }
  const calls = createCalls(db, cfg, fetchImpl);
  let functions = await loadFunctions(db);
  const listener = listen(db.opts, 'ea_meet', (p) => { void hub.onDatabaseEvent(p); void alerts.onDatabaseEvent(p); }, () => hub.resync());
  await listener.ready;
  const anyTries = limiter(600, 60_000); // per address, across everything (a runaway script, not a person)
  // A few times a day: forget expired sign-ins and links, and clear deleted files from disk.
  const tidyUp = async () => {
    await auth.cleanUp().catch(() => {});
    await agents.tidy().catch((e) => void log('tidy: could not clear old notes:', e.message));
    await problems.tidy().catch((e) => void log('tidy: could not clear old reports:', e.message));
    const done = await files.tidy().catch((e) => void log('tidy: could not clear old files:', e.message));
    if (done && done.files + done.pictures + done.leftovers) log(`tidy: cleared ${done.files} deleted file(s), ${done.pictures} old picture(s), ${done.leftovers} unfinished upload(s)`);
  };
  const tidy = setInterval(() => void tidyUp(), 6 * 3_600_000);
  tidy.unref();
  setTimeout(() => void tidyUp(), 60_000).unref();

  const copyFiles = agents.watch('files', () => files.toBucket(), (r) => (r?.failed ? 'Some shared files could not be copied to Wasabi. They stay on this server and are tried again every minute.' : ''));
  const copying = storage ? setInterval(() => void copyFiles(), 60_000) : null;
  copying?.unref();

  const ipOf = (req) => {
    const fwd = cfg.trustProxy ? String(req.headers['x-forwarded-for'] ?? '').split(',').pop().trim() : '';
    return fwd || req.socket.remoteAddress || '';
  };
  const cors = (req) => {
    const origin = req.headers.origin;
    return origin && cfg.allowedOrigins.includes(origin)
      ? { 'Access-Control-Allow-Origin': origin, Vary: 'Origin', 'Access-Control-Allow-Headers': 'authorization, content-type', 'Access-Control-Allow-Methods': 'GET, POST, PUT, OPTIONS', 'Access-Control-Max-Age': '600' }
      : { Vary: 'Origin' };
  };
  const send = (req, res, status, body) => {
    const text = JSON.stringify(body ?? null);
    res.writeHead(status, { ...cors(req), 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Length': Buffer.byteLength(text) });
    res.end(text);
  };
  const needUser = async (req) => {
    const user = await auth.fromRequest(req);
    if (!user) throw new HttpError(401, 'Please sign in again.');
    return user;
  };
  /** The language to write someone in: the one they use, else the one given (such as their inviter's). */
  const writeIn = async (email, otherwise) =>
    templates((await db.one('select lang from app.users where email = $1', [email]))?.lang ?? otherwise ?? 'en');
  const problems = createProblems({ db, cfg, mail, writeIn, contactEmail: contactAddress(db), log });
  const guests = createGuests({ db, hub, calls, ipOf, agents, problems });
  const link = (route, token) => `${cfg.appUrl}/#${route}?token_hash=${encodeURIComponent(token)}`;

  /** Emails an invite link to an account that has not chosen a password yet. */
  async function sendInvite(userId, email, workspaceId, inviterId) {
    const { token } = await auth.emailToken(userId, 'invite');
    const names = await db.one(
      'select (select name from public.workspaces where id = $1) as workspace, (select company_id from public.workspaces where id = $1) as company, (select full_name from public.profiles where id = $2) as inviter, (select lang from app.users where id = $2) as lang',
      [workspaceId, inviterId]);
    await mail.send({ to: email, company: names?.company, ...(await writeIn(email, names?.lang)).invite({ link: link('/accept-invite', token), workspace: names?.workspace, inviter: names?.inviter }) });
  }

  const companies = createCompanies({ db, cfg, auth, mail, writeIn, needUser, ipOf, log });
  const clients = createClients({ db, cfg, auth, mail, writeIn, sendInvite, askToJoin: companies.askToJoin, stats: () => hub.stats(), log, fetchImpl, agents, problems });
  const consoleApi = createConsole(db, cfg, fetchImpl, clients);
  const checkPayments = agents.watch('payments', () => clients.checkPayments());
  const hourly = setInterval(() => void checkPayments(), 3_600_000);
  hourly.unref();
  // Messages written to be sent later: posted within 15 seconds of their time.
  let sending = null;
  const sendLater = () => (sending ??= sendDue(db, log).catch((e) => void log('later: could not check:', e.message)).finally(() => { sending = null; }));
  const laterTimer = setInterval(() => {
    void sendLater();
    void guests.tidy().catch((e) => void log('guests: could not tidy:', e.message));
    void alerts.checkTimes().catch((e) => void log('alerts: could not check:', e.message));
  }, 15_000);
  laterTimer.unref();
  setTimeout(() => void checkPayments(), 90_000).unref();
  const sendLetters = agents.watch('letters', () => clients.sendLetters());
  const letters = setInterval(() => void sendLetters(), 5 * 60_000);
  letters.unref();
  // Work the answer doesn't wait for, so its time doesn't tell a stranger whether an email has an account.
  const pending = new Set();
  const later = (work) => {
    const p = work().catch((e) => void log('later:', e.message)).finally(() => pending.delete(p));
    pending.add(p);
  };
  const running = { ...readVersion(CODE_DIR), started_at: new Date().toISOString() };

  const routes = {
    ...companies.routes,
    ...alerts.routes(needUser, readJson),
    ...guests.routes,
    // ---------------------------------------------------------------- Sign-in
    'POST /api/auth/sign-in': async (req) => {
      const b = await readJson(req);
      return auth.signIn(b.email, b.password, ipOf(req), req.headers['user-agent'], b.twoStep === true);
    },
    // Two-step sign-in: the code after the password, and turning it on or off.
    'POST /api/auth/second-step': async (req) => {
      const b = await readJson(req);
      return auth.secondStep(b.ticket, b.code, req.headers['user-agent']);
    },
    'GET /api/auth/two-step': async (req) => auth.twoStepStatus((await needUser(req)).id),
    'POST /api/auth/two-step/start': async (req) => auth.twoStepStart(await needUser(req), (await readJson(req)).password),
    'POST /api/auth/two-step/on': async (req) => auth.twoStepOn((await needUser(req)).id, (await readJson(req)).code),
    'POST /api/auth/two-step/off': async (req) => ({ ok: await auth.twoStepOff((await needUser(req)).id, (await readJson(req)).code) }),
    'GET /api/auth/session': async (req) => {
      const u = await needUser(req);
      return { user: { id: u.id, email: u.email, needsPassword: u.needsPassword } };
    },
    'POST /api/auth/sign-out': async (req) => {
      const u = await needUser(req);
      await auth.signOut(u.tokenHash);
      hub.drop(u.id, u.tokenHash);
      return { ok: true };
    },
    'POST /api/auth/sign-out-everywhere': async (req) => {
      const u = await needUser(req);
      await auth.signOutEverywhere(u.id);
      hub.drop(u.id);
      return { ok: true };
    },
    // Emails a one-time sign-in link and code. Says the same whether or not the email has an account.
    'POST /api/auth/email-link': async (req) => {
      const email = cleanEmail((await readJson(req)).email);
      if (!validEmail(email)) return { ok: true };
      if (!auth.maySend(email)) throw new HttpError(429, 'Too many sign-in emails. Wait a minute and try again.');
      later(async () => {
        const u = await db.one('select id from app.users where email = $1', [email]);
        if (!u) return;
        const { token, code } = await auth.emailToken(u.id, 'signin');
        await mail.send({ to: email, ...templates(langOf(req)).signin({ link: `${cfg.appUrl}/#access_token=${encodeURIComponent(token)}&type=magiclink`, code }) })
          .catch((e) => log('mail: sign-in link failed:', e.message));
      });
      return { ok: true };
    },
    'POST /api/auth/verify-code': async (req) => {
      const b = await readJson(req);
      return auth.verifyCode(b.email, b.code, req.headers['user-agent'], b.twoStep === true);
    },
    // Emails a password-reset link. Always answers the same.
    'POST /api/auth/recover': async (req) => {
      const b = await readJson(req);
      const email = cleanEmail(b.email);
      if (!validEmail(email) || !auth.maySend(email)) return { ok: true };
      later(async () => {
        const u = await db.one(`select u.id, coalesce(p.role = 'admin', false) as admin from app.users u left join public.profiles p on p.id = u.id where u.email = $1`, [email]);
        if (!u) return;
        const { token } = await auth.emailToken(u.id, 'recovery');
        // Asked from the console's own sign-in page by an administrator: the link leads back there (web/src/console/Setup.tsx).
        const to = b.console === true && u.admin && cfg.consoleUrl ? `${cfg.consoleUrl}/#/setup?token_hash=${encodeURIComponent(token)}` : link('/reset-password', token);
        await mail.send({ to: email, ...templates(langOf(req)).recovery({ link: to }) }).catch((e) => log('mail: reset link failed:', e.message));
      });
      return { ok: true };
    },
    // The person pressed the button on an invite or reset page (or arrived from a sign-in link).
    'POST /api/auth/open-link': async (req) => {
      const b = await readJson(req);
      const kinds = b.type === 'invite' ? ['invite'] : b.type === 'recovery' ? ['recovery'] : b.type === 'signin' ? ['signin'] : [];
      return auth.openLink(b.token, kinds, req.headers['user-agent'], b.twoStep === true);
    },
    'POST /api/auth/password': async (req) => {
      const u = await needUser(req);
      const b = await readJson(req);
      const had = await auth.changePassword(u, b.password, b.current);
      hub.drop(u.id, null, u.tokenHash);
      if (had) later(async () => mail.send({ to: u.email, ...(await writeIn(u.email, langOf(req))).changed({ link: `${cfg.appUrl}/#/forgot-password` }) }).catch((e) => log('mail: password notice failed:', e.message)));
      return { ok: true };
    },

    // ---------------------------------------------------------------- Live updates
    'POST /api/realtime/typing': async (req) => {
      const u = await needUser(req);
      await hub.typing(u, (await readJson(req)).conversationId);
      return { ok: true };
    },
    'POST /api/realtime/presence': async (req) => {
      const u = await needUser(req);
      const b = await readJson(req);
      hub.setStatus(u, b.cid, b.status, b.hidden);
      return { ok: true };
    },
    'POST /api/realtime/call-join': async (req) => {
      const u = await needUser(req);
      const b = await readJson(req);
      await hub.joinCall(u, b.cid, b.callId);
      return { ok: true };
    },
    'POST /api/realtime/call-leave': async (req) => {
      const u = await needUser(req);
      const b = await readJson(req);
      hub.leaveCall(u, b.cid, b.callId);
      return { ok: true };
    },
    'POST /api/realtime/call-signal': async (req) => {
      const u = await needUser(req);
      const b = await readJson(req);
      hub.signal(u, b.cid, b.callId, b.m);
      return { ok: true };
    },
    // How the call went, once it is over (agents.mjs).
    'POST /api/realtime/call-report': async (req) => {
      const u = await needUser(req);
      const b = await readJson(req);
      return agents.callReport(req, { id: u.id }, b.callId, b.r);
    },

    // "Report a problem", to the people who run EA Meet (problems.mjs).
    'POST /api/problem': async (req) => problems.report(req, await needUser(req), await readJson(req)),

    // ---------------------------------------------------------------- People
    'POST /api/avatars': async (req) => ({ url: await files.avatar(req, await needUser(req)) }),
    // Workspace admins add someone by email who has no account yet.
    'POST /api/invite': async (req) => {
      const u = await needUser(req);
      const b = await readJson(req);
      const email = cleanEmail(b.email);
      if (!isUuid(b.workspaceId)) throw new HttpError(400, 'Bad workspace');
      const { rows } = await db.asUser(u.id, (c) => c.query('select public.is_ws_admin($1) as ok', [b.workspaceId]));
      if (!rows[0]?.ok) throw new HttpError(403, 'Only workspace admins can invite people');
      if (!validEmail(email)) throw new HttpError(400, 'Enter a valid email address');
      if (!mail.ready) throw new HttpError(503, 'Email is not set up on the server yet, so invites can’t be sent.');
      const companyId = await companies.checkInvite(u, b.workspaceId, email);
      const existing = await db.one('select id, password_set, last_sign_in_at from app.users where email = $1', [email]);
      await db.q('select app.check_room($1, $2)', [companyId, existing?.id ?? null]); // before any email goes out
      if (existing && (existing.password_set || existing.last_sign_in_at)) {
        // They have an account, with another company: they decide.
        try {
          await companies.askToJoin(u, b.workspaceId, existing, email);
        } catch (e) {
          if (e instanceof HttpError) throw e;
          log('mail: invite failed:', e.message);
          throw new HttpError(502, 'Could not send the invite email. Check the server’s email settings, then invite them again.');
        }
        return { ok: true };
      }
      // Their profile is made by the database when the account is added; then put them in the workspace.
      const id = await db.tx(async (c) => {
        const uid = existing?.id ?? (await c.query('insert into app.users (email, invited_at) values ($1, now()) returning id', [email])).rows[0].id;
        await c.query('insert into public.workspace_members (workspace_id, user_id) values ($1, $2) on conflict do nothing', [b.workspaceId, uid]);
        return uid;
      });
      try {
        await sendInvite(id, email, b.workspaceId, u.id);
      } catch (e) {
        log('mail: invite failed:', e.message);
        throw new HttpError(502, 'Could not send the invite email. Check the server’s email settings, then invite them again.');
      }
      return { ok: true };
    },

    // ---------------------------------------------------------------- Calls, console
    'GET /api/ice': async (req) => calls.iceServers(await needUser(req)),
    'POST /api/call-token': async (req) => calls.livekitToken(await needUser(req), (await readJson(req)).callId),
    'POST /api/console': async (req) => consoleApi(await needUser(req), await readJson(req)),
    'GET /api/health': async () => {
      await db.q('select 1');
      return { ok: true, ...hub.stats(), ...running };
    },
  };

  async function handle(req, res) {
    const url = new URL(req.url, 'http://x');
    const p = url.pathname;
    if (req.method === 'OPTIONS') {
      res.writeHead(204, cors(req));
      return void res.end();
    }
    if (!anyTries.hit(ipOf(req))) throw new HttpError(429, 'Too many requests. Wait a moment.');
    let m;
    // Public pictures and signed file links need no sign-in.
    if ((req.method === 'GET' || req.method === 'HEAD') && (m = /^\/api\/media\/avatars\/(.+)$/.exec(p))) return files.media(req, res, m[1]);
    if ((req.method === 'GET' || req.method === 'HEAD') && (m = /^\/api\/files\/([^/]+)\/content$/.exec(p))) return files.serve(req, res, m[1], url.searchParams);

    // From a link in an email, opened in any browser. Opening it changes nothing: some mail programs open links by themselves.
    if (p === '/api/letters/stop' && (req.method === 'GET' || req.method === 'POST')) {
      const [c, k] = [url.searchParams.get('c'), url.searchParams.get('k')];
      const fr = langOf(req) === 'fr';
      const stopped = req.method === 'POST' && isUuid(c) && isUuid(k) && (await db.one('select app.stop_letters($1, $2) as ok', [c, k])).ok;
      const say = req.method === 'GET' ? (fr ? 'Ne plus recevoir les conseils d’EA Meet ?' : 'Stop getting tips from EA Meet?')
        : stopped ? (fr ? 'C’est fait. Vous ne recevrez plus ces conseils.' : 'Done. You won’t get these tips any more.') : (fr ? 'Ce lien n’est plus valable.' : 'This link doesn’t work any more.');
      const page = `<!doctype html><html lang="${fr ? 'fr' : 'en'}"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>EA Meet</title><body style="font-family:Segoe UI,Arial,sans-serif;background:#FAF8F5;color:#2B2F36;text-align:center;padding:15vh 20px"><h1 style="font-size:22px">${say}</h1>${req.method === 'GET' ? `<form method="post"><button style="background:#C2473B;color:#fff;border:0;border-radius:8px;padding:12px 22px;font-size:16px;cursor:pointer">${fr ? 'Ne plus en recevoir' : 'Stop them'}</button></form>` : ''}</body></html>`;
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'" });
      return void res.end(page);
    }

    const route = routes[`${req.method} ${p}`];
    if (route) return send(req, res, 200, await route(req));

    if (req.method === 'GET' && p === '/api/events') {
      const user = await needUser(req);
      // Every open app connects here, so this is where we learn which language someone uses.
      await db.q('update app.users set lang = $2 where id = $1 and lang is distinct from $2', [user.id, langOf(req)]);
      return hub.open(req, res, user, cors(req));
    }
    if (req.method === 'GET' && p === '/api/guest/events') return guests.events(req, res, cors(req));
    if (req.method === 'POST' && (m = /^\/api\/rpc\/([a-z_][a-z0-9_]*)$/.exec(p))) {
      const user = await needUser(req);
      return send(req, res, 200, await callFunction(db, functions, user.id, m[1], await readJson(req)));
    }
    if (req.method === 'PUT' && (m = /^\/api\/files\/([^/]+)\/content$/.exec(p))) {
      await files.upload(req, await needUser(req), m[1]);
      return send(req, res, 200, { ok: true });
    }
    if (req.method === 'POST' && (m = /^\/api\/files\/([^/]+)\/url$/.exec(p))) {
      const user = await needUser(req);
      return send(req, res, 200, { url: await files.link(user, m[1], (await readJson(req)).inline) });
    }
    if (req.method === 'POST' && (m = /^\/api\/workspaces\/([^/]+)\/logo$/.exec(p))) {
      return send(req, res, 200, { url: await files.logo(req, await needUser(req), m[1]) });
    }
    throw new HttpError(404, 'Not found');
  }

  const server = http.createServer((req, res) => {
    handle(req, res).catch((e) => {
      const known = e instanceof HttpError ? e : fromDatabase(e);
      if (!known) log('error:', req.method, req.url.split('?')[0], e.stack || e.message);
      else if (e !== known && known.message === 'Bad request') log('refused:', req.url.split('?')[0], e.message); // malformed input, or a bug
      if (res.headersSent) return void res.destroy();
      send(req, res, known?.status ?? 500, { error: known?.message ?? 'Something went wrong on the server. Try again.', ...(known?.extra ?? {}) });
    });
  });
  server.requestTimeout = 120_000; // uploads on slow lines
  server.headersTimeout = 30_000;
  server.keepAliveTimeout = 65_000;

  return {
    server,
    db,
    auth,
    hub,
    mail,
    agents,
    files,
    alerts,
    guests,
    sendInvite,
    clients,
    /** After new database files were run: pick up new functions. */
    async reloadFunctions() {
      functions = await loadFunctions(db);
    },
    start: () => new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(cfg.port, cfg.host, () => resolve(server.address()));
    }),
    /** Waits for work that answers didn't wait for, such as emails. */
    idle: () => Promise.all(pending),
    async stop() {
      clearInterval(tidy);
      clearInterval(hourly);
      clearInterval(letters);
      clearInterval(laterTimer);
      if (copying) clearInterval(copying);
      await sending;
      await Promise.all(pending);
      listener.stop();
      hub.stop();
      const closed = new Promise((r) => server.close(r));
      server.closeAllConnections?.();
      await closed;
      await db.end();
    },
  };
}

/** Makes sure the data folder exists and can be written, before anything else relies on it. */
export function checkDataDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
  fs.accessSync(dir, fs.constants.W_OK);
}

export { migrate };
