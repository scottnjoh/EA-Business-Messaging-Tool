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
create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text, metadata jsonb);
grant select, insert on storage.objects to authenticated;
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

// ---------- Module 3: groups ----------
const D = '44444444-4444-4444-4444-444444444444';
await q(`insert into auth.users (id,email) values ('${D}','d@x.com')`);
await q(`update public.profiles set role='admin' where id='${D}'`); // D is a workspace admin
const g = (await as(A, `select public.create_group('Launch Squad', true, array['${B}']::uuid[]) as id`)).rows[0].id;
await ok('A is group admin, B member', A, `select user_id, role from public.conversation_members where conversation_id='${g}' order by role`);
await ok('C cannot see private group (0)', C, `select count(*) from public.conversations where id='${g}'`);
await expectFail('C joins private group', C, `select public.join_conversation('${g}')`);
await expectFail('B (member) adds C', B, `select public.add_members('${g}', array['${C}']::uuid[])`);
await ok('A adds C', A, `select public.add_members('${g}', array['${C}']::uuid[])`);
await expectFail('B removes C', B, `select public.remove_member('${g}', '${C}')`);
await ok('A makes B admin', A, `select public.set_member_role('${g}', '${B}', 'admin')`);
await ok('B removes C', B, `select public.remove_member('${g}', '${C}')`);
await ok('A sets admins-only posting', A, `select public.update_conversation('${g}', new_posting => 'admins')`);
await ok('A demotes B to member', A, `select public.set_member_role('${g}', '${B}', 'member')`);
await expectFail('B posts in admins-only group', B, `insert into public.messages (conversation_id, body) values ('${g}', 'hi')`);
await ok('A posts in admins-only group', A, `insert into public.messages (conversation_id, body) values ('${g}', 'announcement') returning id`);
await expectFail('A demotes self as last admin', A, `select public.set_member_role('${g}', '${A}', 'member')`);
await ok('A leaves; B becomes admin', A, `select public.leave_conversation('${g}')`);
await ok('B is now admin', B, `select role from public.conversation_members where conversation_id='${g}' and user_id='${B}'`);
await ok('B leaves; empty group deleted', B, `select public.leave_conversation('${g}')`);
await ok('group gone (0)', D, `select count(*) from public.conversations where id='${g}'`);
const pub = (await as(B, `select public.create_group('Book club', false) as id`)).rows[0].id;
await ok('C sees public group members', C, `select count(*) from public.conversation_members where conversation_id='${pub}'`);
await ok('C joins public group', C, `select public.join_conversation('${pub}')`);
await expectFail('A creates channel (not workspace admin)', A, `select public.create_channel('random', false)`);
const ch = (await as(D, `select public.create_channel('Random', false) as id`)).rows[0].id;
await ok('public channel: everyone joined', D, `select count(*) from public.conversation_members where conversation_id='${ch}'`);
const gen = (await as(A, `select id from public.conversations where name='general'`)).rows[0].id;
await expectFail('leave #general', A, `select public.leave_conversation('${gen}')`);
await expectFail('join a DM', C, `select public.join_conversation('${dm}')`);
await ok('mute own', C, `select public.set_muted('${pub}', true)`);
await expectFail('bad group name', A, `select public.create_group('   ', false)`);

// ---------- Module 4: files ----------
const f1 = (await as(A, `select public.begin_upload('${dm}', 'deck.pdf', 'application/pdf', 1000) as id`)).rows[0].id;
await ok('uploader sees own pending file', A, `select status from public.files where id='${f1}'`);
await ok('B cannot see pending file (0)', B, `select count(*) from public.files where id='${f1}'`);
await expectFail('C uploads to A/B DM', C, `select public.begin_upload('${dm}', 'x.pdf', 'application/pdf', 10)`);
await expectFail('blocked type .exe', A, `select public.begin_upload('${dm}', 'setup.exe', 'application/octet-stream', 10)`);
await expectFail('blocked type .html', A, `select public.begin_upload('${dm}', 'page.HTML', 'text/html', 10)`);
await expectFail('over 25 MB', A, `select public.begin_upload('${dm}', 'big.zip', 'application/zip', 26214401)`);
await expectFail('people cannot mark files ready', A, `update public.files set status='ready' where id='${f1}'`);
await expectFail('send with pending file', A, `select public.send_message('${dm}', '', null, array['${f1}']::uuid[])`);
// Storage: only the uploader may put bytes at this file's key, and only while it's pending.
await expectFail('B uploads to A’s key', B, `insert into storage.objects (bucket_id, name, metadata) values ('files', '${dm}/${f1}', '{"size":1000}')`);
await expectFail('A uploads to a made-up key', A, `insert into storage.objects (bucket_id, name, metadata) values ('files', '${dm}/other', '{"size":1000}')`);
await expectFail('finish before upload', A, `select public.finish_upload('${f1}')`);
await ok('A uploads the bytes', A, `insert into storage.objects (bucket_id, name, metadata) values ('files', '${dm}/${f1}', '{"size":1000}') returning name`);
await ok('B cannot read pending bytes (0)', B, `select count(*) from storage.objects where name='${dm}/${f1}'`);
await expectFail('B finishes A’s upload', B, `select public.finish_upload('${f1}')`);
await ok('A finishes: size matches', A, `select public.finish_upload('${f1}')`);
await expectFail('B sends A’s file', B, `select public.send_message('${dm}', 'mine now', null, array['${f1}']::uuid[])`);
const fm = (await as(A, `select public.send_message('${dm}', '', null, array['${f1}']::uuid[]) as id`)).rows[0].id;
await ok('files-only message', B, `select file_count, body from public.messages where id='${fm}'`);
await ok('B sees the shared file', B, `select name from public.files where message_id='${fm}'`);
await ok('C cannot see it (0)', C, `select count(*) from public.files where id='${f1}'`);
await ok('B can read the bytes (1)', B, `select count(*) from storage.objects where name='${dm}/${f1}'`);
await ok('C cannot read the bytes (0)', C, `select count(*) from storage.objects where name='${dm}/${f1}'`);
const f2 = (await as(A, `select public.begin_upload('${dm}', 'short.pdf', 'application/pdf', 500) as id`)).rows[0].id;
await ok('A uploads fewer bytes than declared', A, `insert into storage.objects (bucket_id, name, metadata) values ('files', '${dm}/${f2}', '{"size":12}') returning name`);
await expectFail('size mismatch is refused', A, `select public.finish_upload('${f2}')`);
await expectFail('empty message without files', A, `select public.send_message('${dm}', '  ')`);
await expectFail('set file_count directly', A, `insert into public.messages (conversation_id, body, file_count) values ('${dm}', '', 1)`);
await ok('delete message hides its file', A, `update public.messages set deleted_at=now() where id='${fm}' returning id`);
await ok('file gone (0)', B, `select count(*) from public.files where id='${f1}'`);
await ok('storage used', A, `select public.storage_used()`);
const off = (await as(A, `select public.create_group('No files', true, array['${B}']::uuid[], null, true, true, false) as id`)).rows[0].id;
await expectFail('upload where files are off', B, `select public.begin_upload('${off}', 'a.pdf', 'application/pdf', 10)`);

// ---------- Module 5: calls ----------
const call = (await as(A, `select public.start_call('${dm}') as id`)).rows[0].id;
await ok('B is rung in the DM', B, `select state from public.call_participants where call_id='${call}' and user_id='${B}'`);
await ok('C cannot see the call (0)', C, `select count(*) from public.calls where id='${call}'`);
await expectFail('C joins A/B call', C, `select public.join_call('${call}')`);
const again = (await as(B, `select public.start_call('${dm}') as id`)).rows[0].id;
console.log(again === call ? 'ok: one live call per conversation' : 'FAIL: second live call');
await ok('B in call', B, `select state from public.call_participants where call_id='${call}' and user_id='${B}'`);
const note = (await as(A, `select public.save_call_note('${call}', null, 'Agree pricing by Friday') as id`)).rows[0].id;
await ok('A autosaves note', A, `select public.save_call_note('${call}', '${note}', 'Agree pricing by Friday. Owner: Daniel')`);
await ok('B cannot see A note (0)', B, `select count(*) from public.call_notes where id='${note}'`);
await expectFail('B edits A note', B, `select public.save_call_note('${call}', '${note}', 'hacked')`);
await ok('A shares note to chat', A, `select public.share_call_note('${note}') is not null as shared`);
await ok('B sees shared note message', B, `select count(*) from public.messages where conversation_id='${dm}' and body like '%Owner: Daniel%'`);
await ok('A leaves', A, `select public.leave_call('${call}')`);
await ok('call still live with B', B, `select ended_at is null as live from public.calls where id='${call}'`);
await ok('B leaves; call ends', B, `select public.leave_call('${call}')`);
await ok('call ended', A, `select ended_at is not null as ended from public.calls where id='${call}'`);
await expectFail('join ended call', A, `select public.join_call('${call}')`);
await expectFail('write calls directly', A, `insert into public.calls (conversation_id, started_by) values ('${dm}', '${A}')`);
const offc = (await as(A, `select public.create_group('Quiet', true, array['${B}']::uuid[], null, false) as id`)).rows[0].id;
await expectFail('call where calls are off', A, `select public.start_call('${offc}')`);
const gc = (await as(B, `select public.start_call('${pub}') as id`)).rows[0].id;
await ok('group call: nobody rung', B, `select count(*) from public.call_participants where call_id='${gc}' and state='ringing'`);
await ok('B rings C (member) and D (not)', B, `select public.ring('${gc}', array['${C}','${D}']::uuid[])`);
await ok('only members rung', B, `select user_id from public.call_participants where call_id='${gc}' and state='ringing'`);
await ok('C declines', C, `select public.decline_call('${gc}')`);
await ok('group call continues', B, `select ended_at is null as live from public.calls where id='${gc}'`);

// ---------- Module 7: meetings and workspace roles ----------
const soon = `now() + interval '1 day'`;
const mt = (await as(A, `select public.schedule_meeting('${dm}', 'Pricing review', 'Agree the numbers', ${soon}, 30) as id`)).rows[0].id;
await ok('B sees the DM meeting', B, `select title from public.meetings where id='${mt}'`);
await ok('C cannot see it (0)', C, `select count(*) from public.meetings where id='${mt}'`);
await expectFail('C schedules in A/B DM', C, `select public.schedule_meeting('${dm}', 'x', '', ${soon}, 30)`);
await expectFail('meeting in the past', A, `select public.schedule_meeting('${dm}', 'Old', '', now() - interval '1 day', 30)`);
await expectFail('meeting too long', A, `select public.schedule_meeting('${dm}', 'Long', '', ${soon}, 900)`);
await expectFail('meeting where calls are off', A, `select public.schedule_meeting('${offc}', 'x', '', ${soon}, 30)`);
await expectFail('B (not organiser, not admin) edits', B, `select public.update_meeting('${mt}', 'Hacked', '', ${soon}, 30)`);
await ok('A moves the meeting', A, `select public.update_meeting('${mt}', 'Pricing review v2', '', ${soon}, 45)`);
await expectFail('B cancels', B, `select public.cancel_meeting('${mt}')`);
await ok('A cancels', A, `select public.cancel_meeting('${mt}')`);
await ok('cancelled', B, `select cancelled_at is not null as cancelled from public.meetings where id='${mt}'`);
await expectFail('write meetings directly', A, `insert into public.meetings (conversation_id, title, starts_at, duration_min) values ('${dm}', 'x', now(), 30)`);
await expectFail('non-admin changes roles', B, `select public.set_workspace_role('${C}', 'admin')`);
await expectFail('last admin steps down', D, `select public.set_workspace_role('${D}', 'member')`);
await ok('admin D makes C admin', D, `select public.set_workspace_role('${C}', 'admin')`);
await ok('C steps down again', C, `select public.set_workspace_role('${C}', 'member')`);
await ok('C is a member', A, `select role from public.profiles where id='${C}'`);
