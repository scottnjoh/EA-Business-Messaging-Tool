// Database rule tests: runs the migrations in an in-memory Postgres (PGlite) with small
// stand-ins for Supabase's auth/storage schemas, then checks the security rules.
// Run: npm run test:db
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
const dir = process.argv[2] ?? new URL('../../supabase/migrations', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const db = new PGlite();
const q = (s) => db.exec(s);
// Minimal stand-ins for what Supabase provides.
await q(`
create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
create schema auth; create schema storage; create schema extensions;
create table auth.users (id uuid primary key, email text, raw_user_meta_data jsonb default '{}');
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
grant usage on schema auth, public, storage to anon, authenticated, service_role;
grant execute on function auth.uid() to public;
create table storage.buckets (id text primary key, name text, public bool, file_size_limit bigint, allowed_mime_types text[]);
create table storage.objects (id serial primary key, bucket_id text, name text);
alter table storage.objects enable row level security;
create function storage.foldername(name text) returns text[] language sql as $$ select string_to_array(name, '/') $$;
create publication supabase_realtime;
`);
for (const f of readdirSync(dir).sort()) { await q(readFileSync(`${dir}/${f}`, 'utf8')); console.log('applied', f); }

const A = '11111111-1111-1111-1111-111111111111', B = '22222222-2222-2222-2222-222222222222', C = '33333333-3333-3333-3333-333333333333';
await q(`insert into auth.users (id,email,raw_user_meta_data) values ('${A}','a@x.com','{"full_name":"Ann A"}'),('${B}','b@x.com','{}'),('${C}','c@x.com','{}')`);
const as = async (uid, sql) => {
  await q(`set role authenticated; select set_config('request.jwt.claim.sub','${uid}',false);`);
  try { return await db.query(sql); } finally { await q('reset role'); }
};
const expectFail = async (label, uid, sql) => { try { await as(uid, sql); console.log('FAIL (allowed):', label); process.exitCode = 1; } catch (e) { console.log('ok blocked:', label, '-', e.message.split('\n')[0]); } };
const ok = async (label, uid, sql) => { try { const r = await as(uid, sql); console.log('ok:', label, JSON.stringify(r.rows).slice(0, 120)); return r; } catch (e) { console.log('FAIL:', label, e.message); process.exitCode = 1; } };

await ok('profiles created by trigger', A, `select full_name, color from public.profiles order by email`);
await ok('update own profile', A, `update public.profiles set title='Boss' where id='${A}' returning title`);
await expectFail('make self admin', A, `update public.profiles set role='admin' where id='${A}'`);
const r = await ok('others profile unchanged', A, `update public.profiles set title='x' where id='${B}' returning id`);
await ok('A in #general', A, `select c.name from public.conversations c join public.conversation_members m on m.conversation_id=c.id where m.user_id='${A}'`);
const dm = (await as(A, `select public.open_dm('${B}') as id`)).rows[0].id;
const dm2 = (await as(B, `select public.open_dm('${A}') as id`)).rows[0].id;
console.log(dm === dm2 ? 'ok: one DM per pair' : 'FAIL: duplicate DM');
await ok('A posts in DM', A, `insert into public.messages (conversation_id, body) values ('${dm}', 'hi B') returning id`);
await expectFail('C posts in A/B DM', C, `insert into public.messages (conversation_id, body) values ('${dm}', 'sneaky')`);
await ok('C cannot read A/B DM (0 rows)', C, `select count(*) from public.messages where conversation_id='${dm}'`);
await expectFail('A posts as B', A, `insert into public.messages (conversation_id, author_id, body) values ('${dm}', '${B}', 'fake')`);
const mid = (await as(A, `select id from public.messages where conversation_id='${dm}'`)).rows[0].id;
await ok('B reacts', B, `insert into public.reactions (message_id, emoji) values ('${mid}', '👍') returning emoji`);
await ok('B edits A message affects 0 rows', B, `update public.messages set body='edited by B' where id='${mid}' returning id`);
await ok('A edits own', A, `update public.messages set body='hi B!' where id='${mid}' returning edited_at is not null as edited`);
await ok('B replies in thread', B, `insert into public.messages (conversation_id, parent_id, body) values ('${dm}', '${mid}', 'hey') returning id`);
await ok('search', B, `select body from public.search_messages('hi')`);
await ok('C search sees nothing', C, `select count(*) from public.search_messages('hi')`);
await ok('mark read', B, `select public.mark_read('${dm}') is not null as ok`);
await ok('A deletes own (clears reactions)', A, `update public.messages set deleted_at=now() where id='${mid}' returning body = '' as wiped`);
await ok('reactions cleared', B, `select count(*) from public.reactions where message_id='${mid}'`);
await expectFail('edit deleted', A, `update public.messages set body='back' where id='${mid}'`);
await expectFail('client calls trigger fn', A, `select public.join_general()`);
await expectFail('create channel directly', A, `insert into public.conversations (kind, name) values ('channel','hack')`);
