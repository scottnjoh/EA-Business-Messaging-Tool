#!/usr/bin/env node
// Makes a copy of everything EA Meet keeps in Supabase, in a folder, ready for
// "node cli.mjs import-supabase <folder>". It only READS: the database connection is
// opened read-only, and files are fetched, never changed or deleted. Run it as often as
// you like; a second run skips files it already has. Steps: docs/MOVING-FROM-SUPABASE.md
//
//   SUPABASE_DB_URL=...  SUPABASE_URL=https://<project>.supabase.co  SUPABASE_SERVICE_ROLE_KEY=... \
//   node export-from-supabase.mjs --out /root/ea-meet-export
//
//   SUPABASE_DB_URL             Supabase -> Connect -> "Session pooler" connection string, with the database password
//   SUPABASE_URL                the project's address
//   SUPABASE_SERVICE_ROLE_KEY   Supabase -> Project Settings -> API keys -> the secret / service_role key
//
// The folder holds people's (scrambled) passwords and every shared file: keep it private,
// and delete it once the move is done and checked.
import fs from 'node:fs';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { Readable } from 'node:stream';
import { Client, parseUrl } from './src/pg.mjs';

// What is copied from the database. "users" is Supabase's own accounts table; the rest are EA Meet's.
const USERS = `select id, email, encrypted_password, raw_user_meta_data, invited_at, last_sign_in_at, created_at
  from auth.users where email is not null`;
export const TABLES = ['profiles', 'workspaces', 'workspace_members', 'conversations', 'conversation_members', 'messages', 'reactions',
  'files', 'calls', 'call_participants', 'call_notes', 'hidden_calls', 'meetings', 'call_ice_servers', 'app_updates', 'releases'];
/** Tables of the old system that are deliberately left behind. */
const LEFT_BEHIND = new Set(['turn_cache']); // a cache of relay passwords; the new server asks for its own

const SAFE = /^[A-Za-z0-9._-]+$/;
const safePath = (p) => p.split('/').every((x) => SAFE.test(x) && x !== '.' && x !== '..');

export async function exportSupabase({ dbUrl, url, key, out, log = console.log, fetchImpl = fetch }) {
  const base = url.replace(/\/+$/, '');
  fs.mkdirSync(path.join(out, 'db'), { recursive: true, mode: 0o700 });
  fs.chmodSync(out, 0o700);

  // ---- The database, as it is at one moment, read-only.
  const opts = parseUrl(dbUrl);
  // Outside this machine the connection is always encrypted.
  if (!opts.ssl && !['localhost', '127.0.0.1', '::1'].includes(opts.host) && !opts.host.startsWith('/')) opts.ssl = 'require';
  const db = await new Client({ ...opts, name: 'ea-meet-export' }).connect();
  const manifest = { exportedAt: new Date().toISOString(), from: base, tables: {}, skippedTables: [], files: {}, avatars: {} };
  let fileRows;
  let pictureUrls;
  try {
    await db.exec('begin transaction isolation level repeatable read read only');
    const dump = async (name, select) => {
      const file = fs.createWriteStream(path.join(out, 'db', `${name}.csv`), { mode: 0o600 });
      const r = await db.copyOut(`copy (${select}) to stdout (format csv, header)`, (d) => file.write(d));
      await new Promise((resolve, reject) => file.end((e) => (e ? reject(e) : resolve())));
      manifest.tables[name] = r.rowCount;
      log(`  ${name}: ${r.rowCount}`);
    };
    log('Copying the database (read-only):');
    await dump('users', USERS);
    for (const t of TABLES) {
      const there = (await db.query('select to_regclass($1) as t', [`public.${t}`])).rows[0].t;
      if (!there) {
        manifest.skippedTables.push(t);
        log(`  ${t}: not in this project (its database update was never run there); skipped`);
        continue;
      }
      await dump(t, `select * from public.${t}`);
    }
    const others = (await db.query(`select tablename from pg_tables where schemaname = 'public' and not (tablename = any($1::text[]))`, [TABLES])).rows.map((r) => r.tablename);
    manifest.otherTables = others.filter((t) => !LEFT_BEHIND.has(t));
    if (manifest.otherTables.length) log(`  NOTE: tables EA Meet doesn't know, not copied: ${manifest.otherTables.join(', ')}`);

    fileRows = (await db.query(`select id, storage_key, size::text as size from public.files where status = 'ready' and deleted_at is null order by created_at`)).rows;
    pictureUrls = [
      ...(await db.query(`select avatar_url as u from public.profiles where avatar_url is not null`)).rows,
      ...(manifest.tables.workspaces !== undefined ? (await db.query(`select logo_url as u from public.workspaces where logo_url is not null`)).rows : []),
    ].map((r) => r.u);
    await db.exec('commit');
  } finally {
    db.end();
  }

  // ---- Shared files (private: needs the service key) and pictures (public).
  const fetchTo = async (address, dest, headers, expectSize) => {
    if (fs.existsSync(dest) && (expectSize === undefined || fs.statSync(dest).size === expectSize)) return 'had';
    let lastError;
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        const res = await fetchImpl(address, { headers });
        if (res.status === 404 || res.status === 400) return `missing (${res.status})`;
        if (!res.ok) throw new Error(`the server answered ${res.status}`);
        fs.mkdirSync(path.dirname(dest), { recursive: true, mode: 0o700 });
        await pipeline(Readable.fromWeb(res.body), fs.createWriteStream(`${dest}.part`, { mode: 0o600 }));
        const size = fs.statSync(`${dest}.part`).size;
        if (expectSize !== undefined && size !== expectSize) {
          fs.rmSync(`${dest}.part`);
          return `wrong size (${size} bytes, expected ${expectSize})`;
        }
        fs.renameSync(`${dest}.part`, dest);
        return 'ok';
      } catch (e) {
        lastError = e;
        fs.rmSync(`${dest}.part`, { force: true });
        await new Promise((r) => setTimeout(r, attempt * 1000));
      }
    }
    return `failed (${lastError.message})`;
  };
  const enc = (p) => p.split('/').map(encodeURIComponent).join('/');

  log(`Copying ${fileRows.length} shared file(s):`);
  const f = (manifest.files = { expected: fileRows.length, copied: 0, bytes: 0, problems: [] });
  for (const row of fileRows) {
    if (!safePath(row.storage_key)) {
      f.problems.push({ id: row.id, key: row.storage_key, problem: 'unexpected name' });
      continue;
    }
    const r = await fetchTo(`${base}/storage/v1/object/files/${enc(row.storage_key)}`, path.join(out, 'files', row.storage_key), { Authorization: `Bearer ${key}`, apikey: key }, Number(row.size));
    if (r === 'ok' || r === 'had') {
      f.copied++;
      f.bytes += Number(row.size);
    } else f.problems.push({ id: row.id, key: row.storage_key, problem: r });
    if ((f.copied + f.problems.length) % 25 === 0) log(`  ${f.copied + f.problems.length} of ${fileRows.length}`);
  }
  log(`  ${f.copied} copied (${(f.bytes / 1048576).toFixed(1)} MB), ${f.problems.length} problem(s)`);

  const marker = '/storage/v1/object/public/avatars/';
  const pictures = [...new Set(pictureUrls)];
  log(`Copying ${pictures.length} picture(s):`);
  const a = (manifest.avatars = { expected: pictures.length, copied: 0, prefix: `${base}${marker}`, problems: [] });
  for (const u of pictures) {
    const i = u.indexOf(marker);
    const rel = i >= 0 ? decodeURIComponent(u.slice(i + marker.length).split('?')[0]) : null;
    if (!rel || !u.startsWith(base) || !safePath(rel)) {
      a.problems.push({ url: u, problem: 'not a picture stored in this project; left as it is' });
      continue;
    }
    const r = await fetchTo(`${base}${marker}${enc(rel)}`, path.join(out, 'avatars', rel), {});
    if (r === 'ok' || r === 'had') a.copied++;
    else a.problems.push({ url: u, problem: r });
  }
  log(`  ${a.copied} copied, ${a.problems.length} problem(s)`);

  fs.writeFileSync(path.join(out, 'manifest.json'), JSON.stringify(manifest, null, 2), { mode: 0o600 });
  const trouble = f.problems.length + a.problems.length;
  log(trouble
    ? `Done, with ${trouble} problem(s): see "problems" in ${path.join(out, 'manifest.json')}. Run this again to retry them.`
    : `Done. Everything is in ${out}`);
  return manifest;
}

// Run from the command line.
if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith('export-from-supabase.mjs')) {
  const i = process.argv.indexOf('--out');
  const out = i > 0 ? process.argv[i + 1] : null;
  const { SUPABASE_DB_URL: dbUrl, SUPABASE_URL: url, SUPABASE_SERVICE_ROLE_KEY: key } = process.env;
  if (!out || !dbUrl || !url || !key) {
    console.error('Set SUPABASE_DB_URL, SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY, and give --out <folder>. See the top of this file.');
    process.exit(1);
  }
  try {
    const m = await exportSupabase({ dbUrl, url, key, out });
    process.exit(m.files.problems.length + m.avatars.problems.length ? 2 : 0);
  } catch (e) {
    console.error(`Failed: ${e.message}`);
    process.exit(1);
  }
}
