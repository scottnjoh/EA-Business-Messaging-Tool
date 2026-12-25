// Accounts, passwords and sign-in sessions.
//
// Passwords are bcrypt hashes made and checked inside PostgreSQL (pgcrypto), the same kind
// the app used before, so existing passwords keep working after the move. A session is a
// long random token; only its SHA-256 is stored. Email links carry a one-time token.
import crypto from 'node:crypto';
import { HttpError, limiter } from './http.mjs';

const DAY = 86_400_000;
const SESSION_DAYS = 30; // signed out after this long without using the app
const TTL = { invite: 7 * DAY, recovery: 60 * 60_000, signin: 60 * 60_000 };

export const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');
const newToken = () => crypto.randomBytes(32).toString('base64url');
export const cleanEmail = (s) => String(s ?? '').trim().toLowerCase();
export const validEmail = (e) => e.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e);

/** The same rule the app's forms use (web/src/lib/validation.ts). */
export function passwordProblem(pw) {
  if (typeof pw !== 'string' || pw.length < 6) return 'Use at least 6 characters.';
  if (pw.length > 72) return 'Use 72 characters or fewer.';
  if (!/[A-Z]/.test(pw) || !/[a-z]/.test(pw) || !/\d/.test(pw)) return 'Include a capital letter, a small letter and a number.';
  return null;
}

export function createAuth(db) {
  const cache = new Map(); // token hash -> { user, until }: saves a database look-up per request
  const signInTries = limiter(10, 10 * 60_000); // per email and address
  const emailSends = limiter(1, 60_000); // one email a minute per address, like before
  const emailSendsHour = limiter(6, 60 * 60_000);
  const toUser = (r) => ({ id: r.id, email: r.email, needsPassword: !!r.invited_at && !r.password_set });

  async function startSession(userId, userAgent, c = db.pool) {
    const token = newToken();
    await c.query(
      `insert into app.sessions (token_hash, user_id, expires_at, user_agent) values ($1, $2, now() + $3::interval, $4)`,
      [sha256(token), userId, `${SESSION_DAYS} days`, String(userAgent ?? '').slice(0, 300) || null],
    );
    await c.query('update app.users set last_sign_in_at = now() where id = $1', [userId]);
    const u = (await c.query('select id, email, invited_at, password_set from app.users where id = $1', [userId])).rows[0];
    return { token, user: toUser(u) };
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

    async signIn(email, password, ip, userAgent) {
      const e = cleanEmail(email);
      if (!signInTries.hit(`${e}|${ip}`)) throw new HttpError(429, 'Too many tries. Wait a few minutes and try again.');
      // One bcrypt check is always run, so a wrong email takes as long as a wrong password.
      const r = await db.one(
        `select u.id, u.password_hash as stored, crypt($2, coalesce(u.password_hash, $3)) as given
         from (select $1::text as email) x left join app.users u on u.email = x.email`,
        [e, String(password ?? '').slice(0, 200), '$2a$10$abcdefghijklmnopqrstuuJ4/2xwt6Qqv8ACq6hWsyUL8zrZFxZq6']);
      if (!r?.id || !r.stored || r.stored !== r.given) throw new HttpError(400, 'Wrong email or password.');
      signInTries.reset(`${e}|${ip}`);
      return startSession(r.id, userAgent);
    },
    async signOut(tokenHash) {
      cache.delete(tokenHash);
      await db.q('delete from app.sessions where token_hash = $1', [tokenHash]);
    },
    async signOutEverywhere(userId) {
      this.forget(userId);
      await db.q('delete from app.sessions where user_id = $1', [userId]);
    },

    async setPassword(userId, password) {
      const problem = passwordProblem(password);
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
    async openLink(token, kinds, userAgent) {
      const r = await db.one(
        `update app.email_tokens set used_at = now() where token_hash = $1 and used_at is null and expires_at > now() and kind = any($2::text[])
         returning user_id, kind`, [sha256(String(token ?? '')), kinds]);
      if (!r) throw new HttpError(400, 'This link has expired or was already used.');
      return { ...(await startSession(r.user_id, userAgent)), kind: r.kind };
    },
    /** Signs in with the 6-digit code from a sign-in email. Five wrong tries cancel the code. */
    async verifyCode(email, code, userAgent) {
      const fail = new HttpError(400, 'That code is wrong or has expired. Ask for a new email.');
      const t = await db.one(
        `select t.token_hash, t.user_id, t.code_hash, t.attempts from app.email_tokens t join app.users u on u.id = t.user_id
         where u.email = $1 and t.kind = 'signin' and t.used_at is null and t.expires_at > now() order by t.created_at desc limit 1`,
        [cleanEmail(email)]);
      if (!t || !t.code_hash || t.attempts >= 5) throw fail;
      const given = sha256(`${t.user_id}:${String(code ?? '').trim()}`);
      if (!crypto.timingSafeEqual(Buffer.from(given), Buffer.from(t.code_hash))) {
        await db.q('update app.email_tokens set attempts = attempts + 1 where token_hash = $1', [t.token_hash]);
        throw fail;
      }
      const used = await db.one('update app.email_tokens set used_at = now() where token_hash = $1 and used_at is null returning user_id', [t.token_hash]);
      if (!used) throw fail;
      return startSession(t.user_id, userAgent);
    },
    startSession,
    /** Tidies away expired sessions and old links (run now and then). */
    async cleanUp() {
      await db.q('delete from app.sessions where expires_at < now()');
      await db.q(`delete from app.email_tokens where expires_at < now() - interval '7 days'`);
    },
  };
}
