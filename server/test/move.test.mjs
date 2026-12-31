// The data move, end to end: build a small copy of the OLD system (its real database files,
// with small stand-ins for the hosted services), fill it the way people used it, export it,
// import it into a new EA Meet server, and check that people, passwords, messages, files and
// pictures all arrive and that the server keeps working afterwards.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { Client, parseUrl } from '../src/pg.mjs';
import { exportSupabase, TABLES } from '../export-from-supabase.mjs';
import { importSupabase } from '../src/import.mjs';
import { freshDatabase, startServer, stopCluster } from './helpers.mjs';

const OLD = new URL('./fixtures/old-system/', import.meta.url);
// What the hosted system provided around the database.
const STANDINS = `
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin bypassrls; end if;
end $$;
create extension if not exists pgcrypto;
create schema auth; create schema storage; create schema extensions; create schema realtime;
create table auth.users (id uuid primary key default gen_random_uuid(), email text, encrypted_password text, raw_user_meta_data jsonb default '{}',
  invited_at timestamptz, last_sign_in_at timestamptz, created_at timestamptz default now(), deleted_at timestamptz, phone text, banned_until timestamptz);
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
grant usage on schema auth, public, storage, realtime to anon, authenticated, service_role;
grant execute on function auth.uid() to public;
create table storage.buckets (id text primary key, name text, public bool, file_size_limit bigint, allowed_mime_types text[]);
create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text, metadata jsonb);
grant select, insert on storage.objects to authenticated;
alter table storage.objects enable row level security;
create function storage.foldername(name text) returns text[] language sql as $$ select string_to_array(name, '/') $$;
create publication supabase_realtime;
create table realtime.messages (id bigserial primary key, topic text, extension text, payload jsonb);
create function realtime.topic() returns text language sql stable as $$ select nullif(current_setting('realtime.topic', true), '') $$;
grant select, insert on realtime.messages to authenticated; grant usage on sequence realtime.messages_id_seq to authenticated;
grant execute on function realtime.topic() to public;
alter table realtime.messages enable row level security;`;

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');
const SERVICE_KEY = 'sb_secret_test-service-key';
const TRICKY = 'Line one, "quoted" and a comma\nLine two; \'single\' \\ backslash\n\ttab — é ü 日本語 🚀';

let src; // the old system: { db, url, storage, bytes, ids }
let out; // the folder the export writes
let s; // the new server
const tmp = [];

/** Runs SQL in the old system as one of its people. */
async function as(uid, sql, params = []) {
  await src.db.query(`select set_config('request.jwt.claim.sub', $1, false)`, [uid]);
  await src.db.exec('set role authenticated');
  try {
    return (await src.db.query(sql, params)).rows;
  } finally {
    await src.db.exec('reset role');
  }
}

before(async () => {
  // ---- The old system's database
  const d = await freshDatabase('ea_old');
  const db = await new Client(parseUrl(d.adminUrl)).connect();
  src = { db, dbUrl: d.adminUrl, ids: {}, seen: { withoutKey: 0 }, bytes: new Map() };
  const { ids, bytes, seen } = src;
  await db.exec(STANDINS);
  // The old system grew in steps, as the real one did: the first database files, then the
  // first people, then the later files (workspaces, updates channel...) on top of their data.
  const steps = fs.readdirSync(OLD).filter((x) => x.endsWith('.sql')).sort();
  const run = async (list) => {
    for (const f of list) await db.exec(fs.readFileSync(new URL(f, OLD), 'utf8'));
  };
  await run(steps.filter((f) => f < '20261216000008'));
  const person = async (email, name, { password = null, invited = false, passwordSet = false } = {}) =>
    (await db.query(
      `insert into auth.users (email, encrypted_password, raw_user_meta_data, invited_at, last_sign_in_at)
       values ($1, case when $2::text is null then '' else crypt($2, gen_salt('bf', 10)) end, $3::jsonb,
         case when $4 then now() - interval '9 days' end, case when $2::text is not null then now() - interval '1 day' end) returning id`,
      [email, password, JSON.stringify({ full_name: name, ...(passwordSet ? { password_set: true } : {}) }), invited])).rows[0].id;
  ids.owner = await person('Owner@EA.example', 'Olive Owner', { password: 'OwnerPass1' });
  await db.query(`update public.profiles set role = 'admin' where id = $1`, [ids.owner]); // made the owner by hand, as it was done
  await run(steps.filter((f) => f >= '20261216000008'));
  // The stand-in file store answers on http://127.0.0.1, which the old "https only" rule for logos would refuse.
  await db.exec(`alter table public.workspaces drop constraint if exists workspaces_logo_url_check`);

  // ---- Its file store: private shared files (need the service key) and public pictures.
  const storage = http.createServer((req, res) => {
    const p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    const priv = '/storage/v1/object/files/';
    const pub = '/storage/v1/object/public/avatars/';
    if (req.method !== 'GET') return void res.writeHead(405).end();
    if (p.startsWith(priv)) {
      if (req.headers.authorization !== `Bearer ${SERVICE_KEY}`) {
        seen.withoutKey++;
        return void res.writeHead(401).end('{"error":"no"}');
      }
      const b = bytes.get(`files/${p.slice(priv.length)}`);
      return b ? void res.writeHead(200, { 'Content-Length': b.length }).end(b) : void res.writeHead(404).end('{}');
    }
    if (p.startsWith(pub)) {
      const b = bytes.get(`avatars/${p.slice(pub.length)}`);
      return b ? void res.writeHead(200).end(b) : void res.writeHead(404).end('{}');
    }
    return void res.writeHead(404).end();
  });
  await new Promise((r) => storage.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${storage.address().port}`;
  Object.assign(src, { url, storage });

  // ---- More people, invited later.
  ids.ben = await person('ben@ea.example', 'Ben Member', { password: 'BenPass22', invited: true, passwordSet: true });
  ids.cat = await person('cat@ea.example', 'Cat Invited', { invited: true });
  ids.ws = (await db.query(`select workspace_id as id from public.workspace_members where user_id = $1`, [ids.owner])).rows[0].id;
  for (const who of [ids.ben, ids.cat]) await db.query(`insert into public.workspace_members (workspace_id, user_id) values ($1, $2) on conflict do nothing`, [ids.ws, who]);

  // ---- Chat: a direct conversation with a reply, a reaction, a pinned message, an edit and a deleted message.
  ids.dm = (await as(ids.owner, `select public.open_dm($1, $2) as id`, [ids.ws, ids.ben]))[0].id;
  const say = async (who, conv, body, parent = null, files = []) =>
    (await as(who, `select public.send_message($1, $2, $3, $4::uuid[]) as id`, [conv, body, parent, `{${files.join(',')}}`]))[0].id;
  ids.m1 = await say(ids.owner, ids.dm, TRICKY);
  ids.m2 = await say(ids.ben, ids.dm, 'Got it, thanks', ids.m1);
  await as(ids.ben, `insert into public.reactions (message_id, emoji) values ($1, '🎉')`, [ids.m1]);
  await db.query(`update public.conversations set pinned_message_id = $1 where id = $2`, [ids.m1, ids.dm]);
  const gone = await say(ids.ben, ids.dm, 'oops, wrong chat');
  await as(ids.ben, `select public.delete_message($1)`, [gone]);
  ids.group = (await as(ids.owner, `select public.create_group($1, 'Deal team', true, array[$2]::uuid[], 'Private deals', true, true, true) as id`, [ids.ws, ids.ben]))[0].id;
  await say(ids.owner, ids.group, 'Kick-off on Monday');

  // ---- Files: one shared, one whose bytes were lost in the old store, one deleted.
  const share = async (name, mime, content, { keepBytes = true } = {}) => {
    const id = (await as(ids.owner, `select public.begin_upload($1, $2, $3, $4) as id`, [ids.dm, name, mime, content.length]))[0].id;
    const key = `${ids.dm}/${id}`;
    await as(ids.owner, `insert into storage.objects (bucket_id, name, metadata) values ('files', $1, $2::jsonb)`, [key, JSON.stringify({ size: content.length })]);
    await as(ids.owner, `select public.finish_upload($1)`, [id]);
    await say(ids.owner, ids.dm, `Here: ${name}`, null, [id]);
    if (keepBytes) bytes.set(`files/${key}`, content);
    return id;
  };
  src.report = Buffer.concat([Buffer.from('%PDF-1.4\n'), crypto.randomBytes(200_000)]);
  ids.f1 = await share('Q4 report — final.pdf', 'application/pdf', src.report);
  ids.fLost = await share('lost.pdf', 'application/pdf', Buffer.from('%PDF-1.4 lost'), { keepBytes: false });
  ids.fDeleted = await share('old.pdf', 'application/pdf', Buffer.from('%PDF-1.4 old'));
  await as(ids.owner, `select public.delete_file($1)`, [ids.fDeleted]);

  // ---- A call with a shared note, hidden from Ben's history; a meeting; an update post.
  ids.call = (await as(ids.owner, `select public.start_call($1) as id`, [ids.dm]))[0].id;
  await as(ids.ben, `select public.join_call($1)`, [ids.call]);
  const noteId = (await as(ids.owner, `select public.save_call_note($1, null, 'Ben sends the figures by Friday') as id`, [ids.call]))[0].id;
  await as(ids.owner, `select public.share_call_note($1)`, [noteId]);
  await as(ids.owner, `select public.leave_call($1)`, [ids.call]);
  await as(ids.ben, `select public.leave_call($1)`, [ids.call]);
  await as(ids.ben, `select public.hide_calls(array[$1]::uuid[])`, [ids.call]);
  await as(ids.owner, `select public.schedule_meeting($1, 'Quarterly review', 'Numbers, then plans', now() + interval '3 days', 45)`, [ids.group]);
  await db.query(`select public.post_app_update('New: calls reconnect by themselves', 'rel-1')`);

  // ---- Pictures: the owner's and the workspace's are in the old store; Ben's points somewhere else.
  const pic = (rel) => `${url}/storage/v1/object/public/avatars/${rel}`;
  bytes.set(`avatars/${ids.owner}/avatar-1766000000000.png`, PNG);
  bytes.set(`avatars/workspaces/${ids.ws}/logo-1766000000001.png`, PNG);
  await db.query(`update public.profiles set avatar_url = $1 where id = $2`, [pic(`${ids.owner}/avatar-1766000000000.png`), ids.owner]);
  await db.query(`update public.profiles set avatar_url = 'https://pictures.example/ben.png' where id = $1`, [ids.ben]);
  await db.query(`update public.workspaces set logo_url = $1 where id = $2`, [pic(`workspaces/${ids.ws}/logo-1766000000001.png`), ids.ws]);

  out = fs.mkdtempSync(path.join(os.tmpdir(), 'ea-meet-export-'));
  tmp.push(out);
});

after(async () => {
  src?.db.end();
  src?.storage?.close();
  await s?.stop();
  for (const d of tmp) fs.rmSync(d, { recursive: true, force: true });
  stopCluster();
});

/** A fingerprint of a table's rows, leaving out what the move changes on purpose and what the old system didn't have. */
const fingerprint = async (q, table) => {
  const r = await q(`select count(*)::int as n, md5(coalesce(string_agg(x::text, '|' order by x::text), '')) as sum
    from (select to_jsonb(t) - 'avatar_url' - 'logo_url' - 'stored_size' - 'company_id' - 'series_id' - 'bucket_at' ${table === 'profiles' ? "|| jsonb_build_object('email', lower(t.email))" : ''} as x from public.${table} t) s`);
  return `${r.rows[0].n}:${r.rows[0].sum}`;
};

test('the export only reads, and takes everything', async () => {
  const before = (await src.db.query(`select sum(xact_rollback + tup_inserted + tup_updated + tup_deleted)::text as n from pg_stat_database where datname = current_database()`)).rows[0].n;
  const m = await exportSupabase({ dbUrl: src.dbUrl, url: src.url, key: SERVICE_KEY, out, log: () => {} });
  assert.equal(m.tables.users, 3);
  assert.deepEqual(m.skippedTables, []);
  assert.deepEqual(m.otherTables, [], 'no table of the old system is forgotten');
  for (const t of TABLES) assert.equal(typeof m.tables[t], 'number', t);
  assert.ok(m.tables.messages >= 8);
  // Shared files: the deleted one is not taken; the lost one is reported, not invented.
  assert.equal(m.files.expected, 2);
  assert.equal(m.files.copied, 1);
  assert.deepEqual(m.files.problems.map((p) => [p.id, p.problem]), [[src.ids.fLost, 'missing (404)']]);
  assert.deepEqual(fs.readFileSync(path.join(out, 'files', src.ids.dm, src.ids.f1)), src.report);
  assert.equal(src.seen.withoutKey, 0);
  assert.deepEqual([m.avatars.expected, m.avatars.copied, m.avatars.problems.length], [3, 2, 1]);
  assert.match(m.avatars.problems[0].problem, /not a picture stored in this project/);
  // Private: only the person who ran it can read the folder.
  assert.equal(fs.statSync(out).mode & 0o077, 0);
  assert.equal(fs.statSync(path.join(out, 'db', 'users.csv')).mode & 0o077, 0);
  // Running it again fetches nothing twice and gives the same result.
  const again = await exportSupabase({ dbUrl: src.dbUrl, url: src.url, key: SERVICE_KEY, out, log: () => {} });
  assert.deepEqual(again.tables, m.tables);
  // The old system wasn't written to.
  await new Promise((r) => setTimeout(r, 700)); // statistics are reported with a short delay
  const afterwards = (await src.db.query(`select sum(xact_rollback + tup_inserted + tup_updated + tup_deleted)::text as n from pg_stat_database where datname = current_database()`)).rows[0].n;
  assert.equal(afterwards, before);
});

test('a wrong key copies no private file and says so', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ea-meet-export-bad-'));
  tmp.push(dir);
  const m = await exportSupabase({ dbUrl: src.dbUrl, url: src.url, key: 'wrong', out: dir, log: () => {} });
  assert.equal(m.files.copied, 0);
  assert.equal(m.files.problems.length, 2);
  assert.match(m.files.problems[0].problem, /failed \(the server answered 401\)|missing/);
});

test('a rehearsal loads and checks everything, then leaves the new database untouched', async () => {
  s = await startServer();
  const starter = await s.app.db.one('select (select count(*)::int from public.workspaces) as ws, (select count(*)::int from public.conversations) as conv');
  const report = await importSupabase({ cfg: s.cfg, dir: out, rehearse: true, log: () => {} });
  assert.equal(report.rehearsal, true);
  assert.equal(report.tables.users, 3);
  assert.deepEqual(await s.app.db.one('select (select count(*)::int from app.users) as users, (select count(*)::int from public.messages) as messages'), { users: 0, messages: 0 });
  assert.deepEqual(await s.app.db.one('select (select count(*)::int from public.workspaces) as ws, (select count(*)::int from public.conversations) as conv'), starter);
  // The rules that react to new rows are back on (a rehearsal must not leave them off).
  assert.equal((await s.app.db.one(`select count(*)::int as n from pg_trigger where tgenabled = 'D' and not tgisinternal`)).n, 0);
});

test('a damaged copy is refused and nothing is loaded', async () => {
  const bad = fs.mkdtempSync(path.join(os.tmpdir(), 'ea-meet-export-cut-'));
  tmp.push(bad);
  fs.cpSync(out, bad, { recursive: true });
  const f = path.join(bad, 'db', 'messages.csv');
  const lines = fs.readFileSync(f, 'utf8');
  fs.writeFileSync(f, lines.slice(0, lines.lastIndexOf('\n', lines.length - 2) + 1)); // lose the last row
  await assert.rejects(importSupabase({ cfg: s.cfg, dir: bad, log: () => {} }), /messages: the copy says \d+ rows but its file holds \d+[\s\S]*Nothing was changed/);
  // A row that points at something that isn't there (here: a reaction to a message that is not in the copy).
  fs.cpSync(path.join(out, 'db', 'messages.csv'), f);
  fs.appendFileSync(path.join(bad, 'db', 'reactions.csv'), `${crypto.randomUUID()},${src.ids.ben},👍,2026-12-01 10:00:00+00\n`);
  const m = JSON.parse(fs.readFileSync(path.join(bad, 'manifest.json'), 'utf8'));
  m.tables.reactions++;
  fs.writeFileSync(path.join(bad, 'manifest.json'), JSON.stringify(m));
  await assert.rejects(importSupabase({ cfg: s.cfg, dir: bad, log: () => {} }), /foreign key[\s\S]*Nothing was changed/);
  assert.equal((await s.app.db.one('select count(*)::int as n from app.users')).n, 0);
  assert.equal((await s.app.db.one(`select count(*)::int as n from pg_trigger where tgenabled = 'D' and not tgisinternal`)).n, 0);
});

test('the real import: every row arrives, identical', async () => {
  const report = await importSupabase({ cfg: s.cfg, dir: out, log: () => {} });
  assert.deepEqual(report.people, { accounts: 3, keepTheirPassword: 2, invitedNotFinished: 1, needForgotPassword: 0, owners: 1 });
  assert.deepEqual([report.files.expected, report.files.arrived, report.files.missing], [2, 1, [`${src.ids.dm}/${src.ids.fLost}`]]);
  assert.deepEqual(report.pictures, { copied: 2, stillElsewhere: 1 });
  for (const t of TABLES) {
    assert.equal(await fingerprint((q) => s.app.db.q(q), t), await fingerprint((q) => src.db.query(q), t), `${t} differs between the old and the new system`);
  }
  assert.equal((await s.app.db.one('select count(*)::int as n from public.workspaces w join public.companies c on c.id = w.company_id where not c.house')).n, 0, 'moved workspaces belong to the company that runs EA Meet');
  assert.equal((await s.app.db.one('select count(*)::int as n from public.meetings where series_id is not null')).n, 0, 'moved meetings are single ones');
  // Doing it twice is refused: nothing can be loaded on top of real data.
  await assert.rejects(importSupabase({ cfg: s.cfg, dir: out, log: () => {} }), /already has 3 account\(s\)/);
});

test('people sign in with the password they already had', async () => {
  const signIn = (email, password) => s.call('POST', '/api/auth/sign-in', { json: { email, password }, ip: `10.9.0.${Math.floor(Math.random() * 250)}` });
  const owner = await signIn('owner@ea.example', 'OwnerPass1');
  assert.equal(owner.status, 200);
  assert.deepEqual([owner.body.user.id, owner.body.user.needsPassword], [src.ids.owner, false]);
  assert.equal((await signIn('OWNER@ea.example', 'OwnerPass1')).status, 200, 'capital letters in the email don’t matter');
  assert.equal((await signIn('owner@ea.example', 'wrong')).status, 400);
  const ben = await signIn('ben@ea.example', 'BenPass22');
  assert.deepEqual([ben.status, ben.body.user.needsPassword], [200, false]);
  // Invited in the old system but never finished: no password works; a fresh invite does.
  assert.equal((await signIn('cat@ea.example', '')).status, 400);
  assert.equal((await s.call('POST', '/api/invite', { token: owner.body.token, json: { email: 'cat@ea.example', workspaceId: src.ids.ws } })).status, 200);
  const link = decodeURIComponent(/token_hash=([^\s"&<]+)/.exec(s.outbox().at(-1).text)[1]);
  const cat = await s.call('POST', '/api/auth/open-link', { json: { token: link, type: 'invite' } });
  assert.deepEqual([cat.body.user.id, cat.body.user.needsPassword], [src.ids.cat, true]);
  src.tokens = { owner: owner.body.token, ben: ben.body.token };
});

test('the app shows what it showed before', async () => {
  const { owner, ben } = src.tokens;
  const me = await s.rpc(owner, 'my_profile');
  assert.deepEqual([me.full_name, me.role, me.email], ['Olive Owner', 'admin', 'owner@ea.example']);
  assert.deepEqual((await s.rpc(ben, 'list_workspaces')).map((w) => w.workspaces.name), ['Elite Advisors']);
  const convs = await s.rpc(ben, 'list_conversations', { ws: src.ids.ws });
  assert.deepEqual(convs.filter((c) => c.conversation_members.some((m) => m.user_id === src.ids.ben)).map((c) => c.kind === 'dm' ? 'dm' : c.name).sort(), ['Deal team', 'dm', 'ea-meet-updates', 'general']);
  assert.equal(convs.find((c) => c.id === src.ids.dm).pinned_message_id, src.ids.m1);
  const msgs = await s.rpc(ben, 'list_messages', { conv: src.ids.dm });
  const m1 = msgs.find((m) => m.id === src.ids.m1);
  assert.equal(m1.body, TRICKY);
  assert.deepEqual(m1.reactions, [{ emoji: '🎉', user_id: src.ids.ben }]);
  assert.equal(msgs.find((m) => m.id === src.ids.m2).parent_id, src.ids.m1);
  assert.equal(msgs.filter((m) => m.deleted_at).length, 1);
  assert.ok((await s.rpc(ben, 'search_messages', { q: 'backslash' })).some((m) => m.id === src.ids.m1), 'search finds old messages');
  // Calls: Olive still has the call in her history, Ben hid it; the shared note is there.
  assert.deepEqual((await s.rpc(owner, 'list_calls')).map((c) => c.id), [src.ids.call]);
  assert.deepEqual(await s.rpc(ben, 'list_calls'), []);
  assert.deepEqual((await s.rpc(owner, 'list_call_notes', { call: src.ids.call })).map((n) => n.body), ['Ben sends the figures by Friday']);
  assert.deepEqual((await s.rpc(ben, 'list_meetings', { since: new Date().toISOString() })).map((m) => [m.title, m.duration_min]), [['Quarterly review', 45]]);
});

test('shared files and pictures are served from the new server', async () => {
  const { owner, ben } = src.tokens;
  const local = (u) => u.replace('https://meet.test', s.base);
  const files = await s.rpc(ben, 'list_files', { ws: src.ids.ws });
  assert.deepEqual(files.map((f) => f.name).sort(), ['Q4 report — final.pdf', 'lost.pdf']);
  const link = await s.call('POST', `/api/files/${src.ids.f1}/url`, { token: ben, json: { inline: false } });
  assert.deepEqual(Buffer.from(await (await fetch(local(link.body.url))).arrayBuffer()), src.report);
  assert.equal(fs.statSync(path.join(s.dataDir, 'files', src.ids.dm, src.ids.f1)).mode & 0o007, 0, 'not readable by other users of the machine');
  // The file whose bytes the old system had lost: listed, and plainly unavailable.
  const lost = await s.call('POST', `/api/files/${src.ids.fLost}/url`, { token: ben, json: { inline: false } });
  assert.equal(lost.status === 404 || (await fetch(local(lost.body.url))).status === 404, true);
  assert.equal((await s.call('POST', `/api/files/${src.ids.fDeleted}/url`, { token: ben, json: { inline: false } })).status, 404);
  // Pictures.
  const me = await s.rpc(owner, 'my_profile');
  assert.equal(me.avatar_url, `https://meet.test/api/media/avatars/${src.ids.owner}/avatar-1766000000000.png`);
  const pic = await fetch(local(me.avatar_url));
  assert.deepEqual([pic.status, pic.headers.get('content-type')], [200, 'image/png']);
  assert.deepEqual(Buffer.from(await pic.arrayBuffer()), PNG);
  const logo = (await s.rpc(ben, 'list_workspaces'))[0].workspaces.logo_url;
  assert.equal(logo, `https://meet.test/api/media/avatars/workspaces/${src.ids.ws}/logo-1766000000001.png`);
  assert.equal((await fetch(local(logo))).status, 200);
  assert.equal((await s.rpc(ben, 'my_profile')).avatar_url, 'https://pictures.example/ben.png', 'a picture kept elsewhere is left alone');
});

test('after the move everything keeps working: new messages, new people, new calls', async () => {
  const { owner, ben } = src.tokens;
  const live = await s.live(ben);
  const id = await s.rpc(owner, 'post_message', { conv: src.ids.dm, body: 'First message on the new server', parent: src.ids.m1 });
  await live.next((e) => e.k === 'db' && e.t === 'messages' && e.new.id === id);
  live.close();
  assert.equal((await s.rpc(ben, 'get_conversation', { cid: src.ids.dm })).conversation_members.length, 2);
  // A brand-new person: the "new account" rules run again (profile, #general).
  assert.equal((await s.call('POST', '/api/invite', { token: owner, json: { email: 'new@ea.example', workspaceId: src.ids.ws } })).status, 200);
  const profiles = await s.rpc(owner, 'list_profiles', { ws: src.ids.ws });
  assert.equal(profiles.length, 4);
  assert.equal(profiles.find((p) => p.email === 'new@ea.example').role, 'member', 'the owner stays the only owner');
  const call = await s.rpc(ben, 'start_call', { conv: src.ids.dm });
  await s.rpc(owner, 'join_call', { call });
  assert.equal(await s.rpc(owner, 'storage_used', { ws: src.ids.ws }) >= src.report.length, true);
  assert.equal(await s.app.db.one(`select public.post_app_update('New: moved to our own server', 'rel-2') as n`).then((r) => r.n), 1);
  assert.equal(await s.app.db.one(`select public.post_app_update('New: calls reconnect by themselves', 'rel-1') as n`).then((r) => r.n), 0, 'an update announced before the move isn’t announced again');
});
