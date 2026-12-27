// Small helpers for answering web requests.
import { PgError } from './pg.mjs';

/** An error whose message is safe to show to the person using the app. */
/** The language of the app that sent this request: it says exactly "fr" or "en"; a browser's own header also works. */
export const langOf = (req) => (/^fr\b/i.test(String(req.headers['accept-language'] ?? '')) ? 'fr' : 'en');

export class HttpError extends Error {
  constructor(status, message, extra) {
    super(message);
    this.status = status;
    this.extra = extra;
  }
}

/** Reads a request body, refusing anything over the limit. */
export function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (d) => {
      size += d.length;
      if (size > limit) {
        // Answer straight away; Node throws the rest of the body away by itself.
        req.removeAllListeners('data');
        req.resume();
        reject(new HttpError(413, 'That is too large.'));
      } else chunks.push(d);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

export async function readJson(req, limit = 256 * 1024) {
  const raw = await readBody(req, limit);
  if (!raw.length) return {};
  try {
    const v = JSON.parse(raw.toString('utf8'));
    if (v === null || typeof v !== 'object' || Array.isArray(v)) throw new Error('not an object');
    return v;
  } catch {
    throw new HttpError(400, 'Bad request');
  }
}

/**
 * What to tell the app when the database refuses something. Messages written in the
 * database's own rules ("Only admins can ...") are meant for people and are passed on;
 * anything else is logged and answered with a general message.
 */
export function fromDatabase(e) {
  if (!(e instanceof PgError)) return null;
  if (e.code === 'P0001') return new HttpError(400, e.message); // raise exception '...'
  if (e.code === '42501') return new HttpError(403, e.message); // not allowed by a grant or a rule
  if (e.code.startsWith('23')) return new HttpError(400, e.message); // a check on the data failed
  if (e.code.startsWith('22')) return new HttpError(400, 'Bad request'); // e.g. not a valid id
  return null;
}

export const isUuid = (s) => typeof s === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s);

/** Allows so many tries per key in a period (kept in memory; fine for one small server). */
export function limiter(max, windowMs) {
  const hits = new Map();
  const timer = setInterval(() => {
    const now = Date.now();
    for (const [k, v] of hits) if (v.until <= now) hits.delete(k);
  }, 60_000);
  timer.unref();
  return {
    /** True if this try is allowed. */
    hit(key) {
      const now = Date.now();
      const h = hits.get(key);
      if (!h || h.until <= now) {
        hits.set(key, { n: 1, until: now + windowMs });
        return true;
      }
      h.n += 1;
      return h.n <= max;
    },
    reset: (key) => hits.delete(key),
    /** This try doesn't count after all (it was a good one). */
    undo(key) {
      const h = hits.get(key);
      if (h && h.n > 0) h.n -= 1;
    },
  };
}
