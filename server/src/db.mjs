// The database: a small pool, "run this as that person", and the database files runner.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Pool, parseUrl } from './pg.mjs';

export const MIGRATIONS_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'db', 'migrations');

export function createDb(url, poolSize = 5) {
  const opts = parseUrl(url);
  const pool = new Pool(opts, poolSize);
  return {
    opts,
    pool,
    /** As the server itself: not limited by the row level security rules. */
    q: (text, params) => pool.query(text, params),
    async one(text, params) {
      return (await pool.query(text, params)).rows[0] ?? null;
    },
    tx: (fn) => pool.tx(fn),
    /**
     * As a signed-in person: inside one transaction the database role becomes ea_user and
     * app.uid() is that person, so every grant and row level security rule applies.
     */
    asUser: (userId, fn) =>
      pool.tx(async (c) => {
        await c.query("select set_config('role', 'ea_user', true), set_config('app.user_id', $1, true)", [userId]);
        return fn(c);
      }),
    end: () => pool.end(),
  };
}

/** Runs the database files that have not been run yet, each in its own transaction. */
export async function migrate(db, dir = MIGRATIONS_DIR, log = () => {}) {
  const c = await db.pool.acquire();
  try {
    await c.query('select pg_advisory_lock(736600)');
    await c.exec('create schema if not exists app; create table if not exists app.migrations (name text primary key, applied_at timestamptz not null default now())');
    const done = new Set((await c.query('select name from app.migrations')).rows.map((r) => r.name));
    const files = fs.readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();
    const ran = [];
    for (const f of files) {
      if (done.has(f)) continue;
      await c.exec('begin');
      try {
        await c.exec(fs.readFileSync(path.join(dir, f), 'utf8'));
        await c.query('insert into app.migrations (name) values ($1)', [f]);
        await c.exec('commit');
      } catch (e) {
        await c.exec('rollback').catch(() => {});
        e.message = `${f}: ${e.message}`;
        throw e;
      }
      log(`applied ${f}`);
      ran.push(f);
    }
    return ran;
  } finally {
    if (!c.dead) await c.query('select pg_advisory_unlock(736600)').catch(() => {});
    db.pool.release(c);
  }
}
