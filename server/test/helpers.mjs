// Shared by the server tests: a throwaway PostgreSQL database, a running server, and small
// clients for its web addresses and its live-update stream.
//
// The tests need PostgreSQL's own programs (initdb, pg_ctl) on this machine. They start a
// private, temporary database server, so nothing real is touched. To use a server that is
// already running instead, set TEST_PG_ADMIN_URL=postgres://postgres:password@127.0.0.1:5432/postgres
import { execFileSync, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Client, parseUrl } from '../src/pg.mjs';
import { createApp } from '../src/app.mjs';
import { createDb, migrate } from '../src/db.mjs';
import { loadConfig } from '../src/config.mjs';

const PORT = 54000 + (process.pid % 900);
let cluster = null;

function pgBin(name) {
  const dirs = [...(process.env.PATH ?? '').split(path.delimiter)];
  for (const base of ['/usr/lib/postgresql', '/usr/local/opt', '/opt/homebrew/opt']) {
    try {
      for (const v of fs.readdirSync(base).sort().reverse()) dirs.push(path.join(base, v, 'bin'));
    } catch { /* not there */ }
  }
  const hit = dirs.map((d) => path.join(d, name)).find((p) => fs.existsSync(p));
  if (!hit) throw new Error(`PostgreSQL's "${name}" was not found. Install PostgreSQL, or set TEST_PG_ADMIN_URL.`);
  return hit;
}

/** Starts a private PostgreSQL server in a temporary folder (as "postgres" when run as root). */
function startCluster() {
  const root = typeof process.getuid === 'function' && process.getuid() === 0;
  const base = root ? '/var/lib/postgresql' : os.tmpdir();
  const dir = path.join(base, `ea-meet-test-${process.pid}-${crypto.randomBytes(3).toString('hex')}`);
  const run = (cmd, args) => {
    const r = root ? spawnSync('runuser', ['-u', 'postgres', '--', cmd, ...args], { cwd: '/', encoding: 'utf8' }) : spawnSync(cmd, args, { encoding: 'utf8' });
    if (r.status !== 0) throw new Error(`${path.basename(cmd)} failed: ${r.stderr || r.stdout}`);
  };
  if (root) run('mkdir', ['-p', dir]);
  else fs.mkdirSync(dir, { recursive: true });
  const pw = path.join(dir, 'pw');
  if (root) run('sh', ['-c', `echo adminpw > ${pw}`]);
  else fs.writeFileSync(pw, 'adminpw\n');
  run(pgBin('initdb'), ['-D', path.join(dir, 'data'), '-A', 'scram-sha-256', '-U', 'postgres', '-E', 'UTF8', '--locale=C', `--pwfile=${pw}`]);
  run(pgBin('pg_ctl'), ['-D', path.join(dir, 'data'), '-o', `-p ${PORT} -k ${dir} -c listen_addresses=127.0.0.1 -c fsync=off`, '-l', path.join(dir, 'log'), '-w', 'start']);
  return {
    adminUrl: `postgres://postgres:adminpw@127.0.0.1:${PORT}/postgres`,
    stop() {
      try {
        run(pgBin('pg_ctl'), ['-D', path.join(dir, 'data'), '-m', 'immediate', 'stop']);
      } catch { /* already stopped */ }
      if (root) spawnSync('runuser', ['-u', 'postgres', '--', 'rm', '-rf', dir]);
      else fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

export function adminUrl() {
  if (process.env.TEST_PG_ADMIN_URL) return process.env.TEST_PG_ADMIN_URL;
  cluster ??= startCluster();
  return cluster.adminUrl;
}
export function stopCluster() {
  cluster?.stop();
  cluster = null;
}

/** A new empty database owned by the ea_meet login role. Returns its address and the admin's. */
export async function freshDatabase(prefix = 'ea_t') {
  const admin = parseUrl(adminUrl());
  const c = await new Client(admin).connect();
  const name = `${prefix}_${crypto.randomBytes(5).toString('hex')}`;
  await c.exec(`
    do $$ begin
      if not exists (select 1 from pg_roles where rolname = 'ea_user') then create role ea_user nologin; end if;
      if not exists (select 1 from pg_roles where rolname = 'ea_meet') then create role ea_meet login password 'testpw' in role ea_user; end if;
    end $$;`);
  await c.exec(`create database ${name} owner ea_meet encoding 'UTF8' template template0`);
  c.end();
  const at = (user, pw) => `postgres://${user}:${pw}@${admin.host}:${admin.port}/${name}`;
  return { name, url: at('ea_meet', 'testpw'), adminUrl: at(admin.user, encodeURIComponent(admin.password)) };
}

/** A running server on a fresh database, with emails written to a folder instead of sent. */
export async function startServer(extraEnv = {}, opts = {}) {
  const database = await freshDatabase();
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ea-meet-data-'));
  const cfg = loadConfig({
    DATABASE_URL: database.url, PUBLIC_URL: 'https://meet.test', APP_URL: 'https://app.meet.test', PORT: '0', DATA_DIR: dataDir,
    FILE_SECRET: crypto.randomBytes(32).toString('hex'), MAIL_MODE: 'file', TRUST_PROXY: '1', ...extraEnv,
  });
  const setup = createDb(cfg.databaseUrl, 1);
  await migrate(setup);
  await setup.end();
  const logs = [];
  const app = await createApp(cfg, { log: (...a) => logs.push(a.join(' ')), ...opts });
  const { port } = await app.start();
  const base = `http://127.0.0.1:${port}`;

  /** Calls the server. Returns { status, body }. */
  const call = async (method, p, { token, json, raw, headers = {}, ip } = {}) => {
    const res = await fetch(base + p, {
      method,
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(json !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(ip ? { 'X-Forwarded-For': ip } : {}),
        ...headers,
      },
      body: json !== undefined ? JSON.stringify(json) : raw,
    });
    const text = await res.text();
    await app.idle(); // emails that the answer didn't wait for
    let body = text;
    try {
      body = JSON.parse(text);
    } catch { /* not JSON */ }
    return { status: res.status, body, headers: res.headers };
  };
  /** Calls a database function as the person with this token; throws the server's message if refused. */
  const rpc = async (token, name, args = {}) => {
    const r = await call('POST', `/api/rpc/${name}`, { token, json: args });
    if (r.status !== 200) throw Object.assign(new Error(r.body?.error ?? String(r.body)), { status: r.status });
    return r.body;
  };
  /** Makes an account with a password, and signs it in. */
  const person = async (email, name, password = 'Sunny4days') => {
    const u = await app.db.one('insert into app.users (email, full_name) values ($1, $2) returning id', [email, name]);
    await app.auth.setPassword(u.id, password);
    const r = await call('POST', '/api/auth/sign-in', { json: { email, password }, ip: `10.0.0.${Math.floor(Math.random() * 250)}` });
    if (r.status !== 200) throw new Error(`sign-in failed: ${JSON.stringify(r.body)}`);
    return { id: u.id, email, token: r.body.token };
  };
  /** Opens the live-update stream. `events` fills up; `next(test)` waits for a matching one. */
  const live = async (token, at = '/api/events') => {
    const ctl = new AbortController();
    const res = await fetch(base + at, { headers: { Authorization: `Bearer ${token}` }, signal: ctl.signal });
    if (res.status !== 200) throw new Error(`live stream refused: ${res.status}`);
    const events = [];
    const waiters = [];
    let closed = false;
    (async () => {
      const dec = new TextDecoder();
      let buf = '';
      try {
        for await (const chunk of res.body) {
          buf += dec.decode(chunk, { stream: true });
          let i;
          while ((i = buf.indexOf('\n\n')) >= 0) {
            const block = buf.slice(0, i);
            buf = buf.slice(i + 2);
            if (!block.startsWith('data: ')) continue;
            const ev = JSON.parse(block.slice(6));
            events.push(ev);
            for (const w of [...waiters]) if (w.test(ev)) (waiters.splice(waiters.indexOf(w), 1), w.resolve(ev));
          }
        }
      } catch { /* aborted */ }
      closed = true;
      for (const w of waiters) w.reject(new Error('stream closed'));
    })();
    const next = (test, ms = 3000) => {
      const seen = events.find(test);
      if (seen) return Promise.resolve(seen);
      return new Promise((resolve, reject) => {
        const w = { test, resolve, reject };
        waiters.push(w);
        setTimeout(() => {
          if (waiters.includes(w)) (waiters.splice(waiters.indexOf(w), 1), reject(new Error('no such live event arrived in time')));
        }, ms);
      });
    };
    const hello = await next((e) => e.k === 'hello');
    return { events, next, cid: hello.cid, hello, close: () => ctl.abort(), isClosed: () => closed };
  };
  /** Emails written so far (newest last). */
  const outbox = () => {
    const dir = path.join(dataDir, 'outbox');
    if (!fs.existsSync(dir)) return [];
    return fs.readdirSync(dir).sort().map((f) => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')));
  };
  return {
    app, cfg, base, call, rpc, person, live, outbox, logs, dataDir, database,
    async stop() {
      await app.stop();
      fs.rmSync(dataDir, { recursive: true, force: true });
    },
  };
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** Runs psql's sibling programs from the same PostgreSQL the tests use. */
export const bin = pgBin;
export { execFileSync };
