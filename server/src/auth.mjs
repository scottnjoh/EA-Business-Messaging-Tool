// Accounts, passwords and sign-in sessions.
//
// Passwords are bcrypt hashes made and checked inside PostgreSQL (pgcrypto), the same kind
// the app used before, so existing passwords keep working after the move. A session is a
// long random token; only its SHA-256 is stored. Email links carry a one-time token.
import crypto from 'node:crypto';
import { HttpError, limiter } from './http.mjs';
import { base32, matchStep } from './totp.mjs';
import { passwordProblem } from './passwords.mjs';

const DAY = 86_400_000;
const SESSION_DAYS = 30; // signed out after this long without using the app
const TTL = { invite: 7 * DAY, recovery: 60 * 60_000, signin: 60 * 60_000 };

export const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');
const newToken = () => crypto.randomBytes(32).toString('base64url');
export const cleanEmail = (s) => String(s ?? '').trim().toLowerCase();
export const validEmail = (e) => e.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e);

export { passwordProblem };

/** `secret` (FILE_SECRET) locks the authenticator keys, so a copy of the database alone doesn't hold them. */
export function createAuth(db, secret = '') {
  const cache = new Map(); // token hash -> { user, until }: saves a database look-up per request
  const signInTries = limiter(10, 10 * 60_000); // per email and address
  const wrongForAccount = limiter(50, 60 * 60_000); // per email, from all addresses together
  const wrongFromAddress = limiter(100, 10 * 60_000); // per address, over all accounts: an office shares one
  const emailSends = limiter(1, 60_000); // one email a minute per address, like before
  const emailSendsHour = limiter(6, 60 * 60_000);
  const toUser = (r) => ({ id: r.id, email: r.email, needsPassword: !!r.invited_at && !r.password_set });

  async function startSession(userId, userAgent, c = db.pool, byEmail = false) {
    const token = newToken();
    await c.query(
      `insert into app.sessions (token_hash, user_id, expires_at, user_agent, email_proof_at) values ($1, $2, now() + $3::interval, $4, case when $5::boolean then now() end)`,
      [sha256(token), userId, `${SESSION_DAYS} days`, String(userAgent ?? '').slice(0, 300) || null, byEmail],
    );
    await c.query('update app.users set last_sign_in_at = now() where id = $1', [userId]);
    const u = (await c.query('select id, email, invited_at, password_set from app.users where id = $1', [userId])).rows[0];
    return { token, user: toUser(u) };
  }

  // ---- Two-step sign-in ----
  const key = Buffer.from(crypto.hkdfSync('sha256', secret, '', 'ea-meet two-step sign-in', 32));
  const lock = (text) => {
    const iv = crypto.randomBytes(12);
    const c = crypto.createCipheriv('aes-256-gcm', key, iv);
    return Buffer.concat([iv, c.update(text, 'utf8'), c.final(), c.getAuthTag()]).toString('base64');
  };
  const unlock = (stored) => {
    const b = Buffer.from(stored, 'base64');
    const d = crypto.createDecipheriv('aes-256-gcm', key, b.subarray(0, 12));
    d.setAuthTag(b.subarray(-16));
    return Buffer.concat([d.update(b.subarray(12, -16)), d.final()]).toString('utf8');
  };
  const tickets = new Map(); // first step done, waiting for the code: hash of ticket -> { userId, until, tries }
  const settingUp = new Map(); // user id -> { secret, until }: shown, not turned on yet
  const codeTries = limiter(10, 15 * 60_000); // per person, across all their sign-ins
  const tidy = (map) => {
    for (const [k, v] of map) if (v.until < Date.now()) map.delete(k);
  };
  const cleanCode = (code) => String(code ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');

  /** Is this a good code for the person: from their authenticator app, or an unused recovery code? Uses it up. */
  async function useCode(userId, given) {
    if (!codeTries.hit(userId)) throw new HttpError(429, 'Too many tries. Wait 15 minutes and try again.');
    const code = cleanCode(given);
    if (/^\d{6}$/.test(code)) {
      const r = await db.one('select secret from app.two_step where user_id = $1', [userId]);
      const step = r && matchStep(unlock(r.secret), code);
      if (!step || !(await db.one('update app.two_step set last_step = $2 where user_id = $1 and last_step < $2 returning user_id', [userId, step]))) return false;
    } else {
      const h = sha256(`${userId}:${code}`);
      if (!(await db.one('update app.two_step set codes = array_remove(codes, $2) where user_id = $1 and $2 = any(codes) returning user_id', [userId, h]))) return false;
    }
    codeTries.reset(userId);
    return true;
  }

  /**
   * The person proved who they are once (password, emailed link or code): signs them in, or
   * hands back a ticket for the second step when they turned that on. `byEmail`: with an
   * emailed link or code, so they may choose a new password without the old one.
   */
  async function signedInOnce(userId, userAgent, knowsTwoStep, byEmail = false) {
    if (!(await db.one('select 1 as x from app.two_step where user_id = $1', [userId]))) return startSession(userId, userAgent, db.pool, byEmail);
    // An app from before two-step sign-in existed can't ask for the code.
    if (!knowsTwoStep) throw new HttpError(400, 'This account uses two-step sign-in. Update EA Meet, then sign in again.');
    tidy(tickets);
    const ticket = newToken();
    tickets.set(sha256(ticket), { userId, byEmail, until: Date.now() + 10 * 60_000, tries: 0 });
    return { twoStep: ticket };
  }

  let seen = { day: '', users: new Set() };
  return {
    /** Who a token belongs to, or null. */
    async userFor(token) {
      if (!token || token.length > 200) return null;
      const h = sha256(token);
      const hit = cache.get(h);
      if (hit && hit.until > Date.now()) return hit.user;
      const r = await db.one(
        `select u.id, u.email, u.invited_at, u.password_set, s.last_used_at < now() - interval '1 hour' as stale
         from app.sessions s join app.users u on u.id = s.user_id where s.token_hash = $1 and s.expires_at > now()`, [h]);
      if (!r) {
        cache.delete(h);
        return null;
      }
      // Using the app keeps you signed in.
      const today = new Date().toISOString().slice(0, 10);
      if (seen.day !== today) seen = { day: today, users: new Set() };
      if (!seen.users.has(r.id)) {
        // Counted once a day, for the console's "active people".
        await db.q('insert into app.active_days (day, user_id) values ($1::date, $2) on conflict do nothing', [today, r.id]);
        seen.users.add(r.id);
      }
      if (r.stale) await db.q(`update app.sessions set last_used_at = now(), expires_at = now() + $2::interval where token_hash = $1`, [h, `${SESSION_DAYS} days`]);
      const user = { ...toUser(r), tokenHash: h };
      cache.set(h, { user, until: Date.now() + 30_000 });
      if (cache.size > 5000) cache.clear();
      return user;
    },
    fromRequest(req) {
      const m = /^Bearer\s+(.+)$/i.exec(req.headers.authorization ?? '');
      return m ? this.userFor(m[1].trim()) : Promise.resolve(null);
    },
    /** The account changed (password chosen): forget what was remembered about its sessions. */
    forget(userId) {
      for (const [h, v] of cache) if (v.user.id === userId) cache.delete(h);
    },

    async signIn(email, password, ip, userAgent, knowsTwoStep) {
      const e = cleanEmail(email);
      // All three count every try, so many at the same moment can't slip through; a good one is taken back.
      const allowed = [signInTries.hit(`${e}|${ip}`), wrongForAccount.hit(e), wrongFromAddress.hit(ip)];
      if (allowed.includes(false)) throw new HttpError(429, 'Too many tries. Wait a few minutes and try again.');
      // One bcrypt check is always run, so a wrong email takes as long as a wrong password.
      const r = await db.one(
        `select u.id, u.password_hash as stored, crypt($2, coalesce(u.password_hash, $3)) as given
         from (select $1::text as email) x left join app.users u on u.email = x.email`,
        [e, String(password ?? '').slice(0, 200), '$2a$10$abcdefghijklmnopqrstuuJ4/2xwt6Qqv8ACq6hWsyUL8zrZFxZq6']);
      if (!r?.id || !r.stored || r.stored !== r.given) throw new HttpError(400, 'Wrong email or password.');
      signInTries.reset(`${e}|${ip}`);
      wrongForAccount.undo(e);
      wrongFromAddress.undo(ip);
      return signedInOnce(r.id, userAgent, knowsTwoStep);
    },
    async signOut(tokenHash) {
      cache.delete(tokenHash);
      await db.q('delete from app.sessions where token_hash = $1', [tokenHash]);
    },
    async signOutEverywhere(userId) {
      this.forget(userId);
      await db.q('delete from app.sessions where user_id = $1', [userId]);
    },

    /**
     * Someone changes their own password. They give the current one, unless they have none yet
     * or have just come in through an email. Every other device is signed out. Answers
     * whether there was a password before.
     */
    async changePassword(user, password, current) {
      const problem = passwordProblem(password, await this.about(user.id));
      if (problem) throw new HttpError(400, problem);
      const r = await db.one(
        `select u.password_hash as stored, crypt($2, u.password_hash) as given, s.email_proof_at > now() - interval '1 hour' as by_email
         from app.users u join app.sessions s on s.user_id = u.id and s.token_hash = $3 where u.id = $1`,
        [user.id, String(current ?? '').slice(0, 200), user.tokenHash]);
      if (!r) throw new HttpError(401, 'Sign in again.');
      if (r.stored && !r.by_email) {
        if (!current) throw new HttpError(400, 'Type your current password too. If EA Meet doesn’t ask for it, update the app first.');
        if (!signInTries.hit(`password|${user.id}`)) throw new HttpError(429, 'Too many tries. Wait a few minutes and try again.');
        if (r.stored !== r.given) throw new HttpError(400, 'That is not your password.');
        signInTries.reset(`password|${user.id}`);
      }
      await this.setPassword(user.id, password);
      await db.q('delete from app.sessions where user_id = $1 and token_hash <> $2', [user.id, user.tokenHash]);
      await db.q('update app.sessions set email_proof_at = null where token_hash = $1', [user.tokenHash]);
      this.forget(user.id);
      return !!r.stored;
    },
    /** Whose password it is: a new one may not be their own name or email address. */
    async about(userId) {
      return (await db.one('select u.email, p.full_name as name from app.users u left join public.profiles p on p.id = u.id where u.id = $1', [userId])) ?? {};
    },
    /** Stores a new password, without questions (changePassword above asks them). */
    async setPassword(userId, password) {
      const problem = passwordProblem(password, await this.about(userId));
      if (problem) throw new HttpError(400, problem);
      await db.q(`update app.users set password_hash = crypt($2, gen_salt('bf', 10)), password_set = true where id = $1`, [userId, password]);
      // Links emailed before the change stop working.
      await db.q(`update app.email_tokens set used_at = now() where user_id = $1 and used_at is null`, [userId]);
      this.forget(userId);
    },

    /** May another email go to this address now? (One a minute, six an hour.) */
    maySend(email) {
      return emailSends.hit(email) && emailSendsHour.hit(email);
    },
    /** A one-time token for an email link; sign-in emails also get a 6-digit code. */
    async emailToken(userId, kind, c = db.pool) {
      const token = newToken();
      const code = kind === 'signin' ? String(crypto.randomInt(0, 1_000_000)).padStart(6, '0') : null;
      // Asking again replaces the earlier link of the same kind.
      await c.query('update app.email_tokens set used_at = now() where user_id = $1 and kind = $2 and used_at is null', [userId, kind]);
      await c.query(
        `insert into app.email_tokens (token_hash, user_id, kind, code_hash, expires_at) values ($1, $2, $3, $4, now() + $5::interval)`,
        [sha256(token), userId, kind, code ? sha256(`${userId}:${code}`) : null, `${TTL[kind]} milliseconds`]);
      return { token, code };
    },
    /** Uses up the token from an email link and signs the person in. Works once. */
    async openLink(token, kinds, userAgent, knowsTwoStep) {
      const r = await db.one(
        `update app.email_tokens set used_at = now() where token_hash = $1 and used_at is null and expires_at > now() and kind = any($2::text[])
         returning user_id, kind`, [sha256(String(token ?? '')), kinds]);
      if (!r) throw new HttpError(400, 'This link has expired or was already used.');
      return signedInOnce(r.user_id, userAgent, knowsTwoStep, true);
    },
    /** Signs in with the 6-digit code from a sign-in email. Five wrong tries cancel the code. */
    async verifyCode(email, code, userAgent, knowsTwoStep) {
      const fail = new HttpError(400, 'That code is wrong or has expired. Ask for a new email.');
      const t = await db.one(
        // The try is counted before it is checked, so many at the same moment get five in all.
        `update app.email_tokens set attempts = attempts + 1 where attempts < 5 and used_at is null and token_hash =
           (select t.token_hash from app.email_tokens t join app.users u on u.id = t.user_id
            where u.email = $1 and t.kind = 'signin' and t.used_at is null and t.expires_at > now() order by t.created_at desc limit 1)
         returning token_hash, user_id, code_hash`,
        [cleanEmail(email)]);
      if (!t || !t.code_hash) throw fail;
      const given = sha256(`${t.user_id}:${String(code ?? '').trim()}`);
      if (!crypto.timingSafeEqual(Buffer.from(given), Buffer.from(t.code_hash))) throw fail;
      const used = await db.one('update app.email_tokens set used_at = now() where token_hash = $1 and used_at is null returning user_id', [t.token_hash]);
      if (!used) throw fail;
      return signedInOnce(t.user_id, userAgent, knowsTwoStep, true);
    },
    signedInOnce,

    /** The second step: the code finishes the sign-in the ticket is for. */
    async secondStep(ticket, code, userAgent) {
      const h = sha256(String(ticket ?? ''));
      const t = tickets.get(h);
      if (!t || t.until < Date.now()) throw new HttpError(400, 'That took too long. Cancel, then sign in again.');
      t.tries += 1;
      if (t.tries > 5) {
        tickets.delete(h);
        throw new HttpError(429, 'Too many wrong codes. Cancel, then sign in again.');
      }
      if (!(await useCode(t.userId, code))) throw new HttpError(400, 'That code is wrong. Use the newest one your app shows.');
      tickets.delete(h);
      return startSession(t.userId, userAgent, db.pool, t.byEmail);
    },
    /** Before something important: is it really them, and not someone at their open computer? */
    async confirmPassword(userId, password) {
      if (!signInTries.hit(`confirm|${userId}`)) throw new HttpError(429, 'Too many tries. Wait a few minutes and try again.');
      const r = await db.one('select password_hash as stored, crypt($2, password_hash) as given from app.users where id = $1', [userId, String(password ?? '').slice(0, 200)]);
      if (!r?.stored) throw new HttpError(400, 'Choose a password first (above), then turn this on.');
      if (r.stored !== r.given) throw new HttpError(400, 'That is not your password.');
      signInTries.reset(`confirm|${userId}`);
    },
    async twoStepStatus(userId) {
      const r = await db.one('select cardinality(codes) as n from app.two_step where user_id = $1', [userId]);
      return { on: !!r, codes_left: r?.n ?? 0 };
    },
    /** Starts turning it on: the key for the authenticator app. Nothing changes until a code from the app comes back. */
    async twoStepStart(user, password) {
      await this.confirmPassword(user.id, password);
      if ((await this.twoStepStatus(user.id)).on) throw new HttpError(400, 'Two-step sign-in is already on.');
      tidy(settingUp);
      const secretKey = base32(crypto.randomBytes(20));
      settingUp.set(user.id, { secret: secretKey, until: Date.now() + 20 * 60_000 });
      return { secret: secretKey, uri: `otpauth://totp/EA%20Meet:${encodeURIComponent(user.email.slice(0, 60))}?secret=${secretKey}&issuer=EA%20Meet` };
    },
    /** Turns it on, once a code shows that the app has the key. Returns the recovery codes, shown once. */
    async twoStepOn(userId, code) {
      const s = settingUp.get(userId);
      if (!s || s.until < Date.now()) throw new HttpError(400, 'That took too long. Start again.');
      if (!codeTries.hit(userId)) throw new HttpError(429, 'Too many tries. Wait 15 minutes and try again.');
      const given = cleanCode(code);
      const step = /^\d{6}$/.test(given) ? matchStep(s.secret, given) : null;
      if (!step) throw new HttpError(400, 'That code is wrong. Use the newest one your app shows, and check that your phone’s clock is right.');
      const codes = Array.from({ length: 10 }, () => base32(crypto.randomBytes(7)).slice(0, 10));
      await db.q(
        `insert into app.two_step (user_id, secret, last_step, codes) values ($1, $2, $3, $4::text[]) on conflict (user_id) do nothing`,
        [userId, lock(s.secret), step, codes.map((c) => sha256(`${userId}:${c}`))]);
      settingUp.delete(userId);
      codeTries.reset(userId);
      return { codes: codes.map((c) => `${c.slice(0, 5)}-${c.slice(5)}`) };
    },
    /** Turns it off. The person gives a code; the owner's server command (cli.mjs two-step-off) needs none. */
    async twoStepOff(userId, code, byServer = false) {
      if (!byServer && !(await useCode(userId, code))) throw new HttpError(400, 'That code is wrong. Use the newest one your app shows, or a recovery code.');
      return !!(await db.one('delete from app.two_step where user_id = $1 returning user_id', [userId]));
    },
    startSession,
    /** Tidies away expired sessions and old links (run now and then). */
    async cleanUp() {
      await db.q('delete from app.sessions where expires_at < now()');
      await db.q(`delete from app.email_tokens where expires_at < now() - interval '7 days'`);
    },
  };
}
