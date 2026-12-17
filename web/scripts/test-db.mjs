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
create schema realtime;
create table realtime.messages (id bigserial primary key, topic text, extension text, payload jsonb);
create function realtime.topic() returns text language sql stable as $$ select nullif(current_setting('realtime.topic', true), '') $$;
grant usage on schema realtime to authenticated; grant select, insert on realtime.messages to authenticated; grant usage on sequence realtime.messages_id_seq to authenticated;
grant execute on function realtime.topic() to public;
alter table realtime.messages enable row level security;
`);
// Modules 1-7 first, tested as they were; module 8 (workspaces) is applied on top of that
// data further down, the same way it is applied to the live database.
const files = readdirSync(dir).sort();
const LATER = (f) => f >= '20261216000008';
for (const f of files.filter((f) => !LATER(f))) { await q(readFileSync(`${dir}/${f}`, 'utf8')); console.log('applied', f); }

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

// ---------- Module 8: workspaces ----------
for (const f of files.filter(LATER)) { await q(readFileSync(`${dir}/${f}`, 'utf8')); console.log('applied', f); }
const W1 = (await ok('existing data moved into one workspace', A, `select id, name from public.workspaces`)).rows[0].id;
await ok('everyone is in it, D (old admin) is its admin', A, `select count(*) filter (where role='admin') as admins, count(*) as all from public.workspace_members where workspace_id='${W1}'`);
await ok('every conversation belongs to it (0 without)', D, `select count(*) from public.conversations where workspace_id is null`);
await expectFail('A (not owner) creates a workspace', A, `select public.create_workspace('Side project')`);
const W2 = (await as(D, `select public.create_workspace('Elite Advisors Ghana') as id`)).rows[0].id;
await ok('owner D is admin of the new workspace', D, `select role from public.workspace_members where workspace_id='${W2}' and user_id='${D}'`);
await ok('new workspace has #general, D is its admin', D, `select c.name, m.role from public.conversations c join public.conversation_members m on m.conversation_id=c.id where c.workspace_id='${W2}' and m.user_id='${D}'`);
await ok('A cannot see W2 (0)', A, `select count(*) from public.workspaces where id='${W2}'`);
await ok('A cannot see W2 #general (0)', A, `select count(*) from public.conversations where workspace_id='${W2}'`);
await expectFail('A adds people to W2', A, `select public.add_workspace_member('${W2}', 'b@x.com')`);
await ok('D adds B to W2', D, `select public.add_workspace_member('${W2}', 'B@X.com ')`);
await ok('unknown email returns false (invite instead)', D, `select public.add_workspace_member('${W2}', 'nobody@x.com') as added`);
await expectFail('add B twice', D, `select public.add_workspace_member('${W2}', 'b@x.com')`);
await ok('B joined W2 #general automatically', B, `select count(*) from public.conversation_members m join public.conversations c on c.id=m.conversation_id where c.workspace_id='${W2}' and m.user_id='${B}'`);
await ok('channel names can repeat across workspaces', D, `select public.create_channel('${W2}', 'random', false) is not null as ok`);
await expectFail('B (member) creates a channel in W2', B, `select public.create_channel('${W2}', 'ideas', false)`);
await expectFail('C opens a DM in W2 (not a member)', C, `select public.open_dm('${W2}', '${D}')`);
await expectFail('B opens a DM in W2 with C (not in W2)', B, `select public.open_dm('${W2}', '${C}')`);
const dmW2 = (await as(B, `select public.open_dm('${W2}', '${D}') as id`)).rows[0].id;
await ok('a separate B/D DM per workspace', B, `select count(*) from public.conversations where kind='dm' and dm_key like '%${B}%' and dm_key like '%${D}%'`);
const gW2 = (await as(B, `select public.create_group('${W2}', 'Accra team', false, array['${C}','${D}']::uuid[]) as id`)).rows[0].id;
await ok('C (not in W2) is not added to its group', B, `select user_id from public.conversation_members where conversation_id='${gW2}' order by user_id`);
await expectFail('C joins a W2 public group', C, `select public.join_conversation('${gW2}')`);
await ok('B does not see C’s profile through W2 only... but shares W1 (1)', B, `select count(*) from public.profiles where id='${C}'`);
const E = '55555555-5555-5555-5555-555555555555';
await q(`insert into auth.users (id,email) values ('${E}','e@x.com')`);
await ok('new account E is in no workspace and sees only itself', E, `select count(*) from public.profiles`);
await ok('E sees no conversations (0)', E, `select count(*) from public.conversations`);
await ok('D adds E to W2', D, `select public.add_workspace_member('${W2}', 'e@x.com')`);
await ok('E now sees W2 people only (B, D, E)', E, `select email from public.profiles order by email`);
await expectFail('B (member) makes self admin', B, `select public.set_workspace_role('${W2}', '${B}', 'admin')`);
await ok('D makes B a W2 admin', D, `select public.set_workspace_role('${W2}', '${B}', 'admin')`);
await ok('B renames W2', B, `select public.update_workspace('${W2}', 'EA Ghana')`);
await ok('B sets a logo', B, `select public.update_workspace('${W2}', null, 'https://x.supabase.co/storage/v1/object/public/avatars/workspaces/${W2}/logo.png')`);
await expectFail('logo must be https', B, `select public.update_workspace('${W2}', null, 'javascript:alert(1)')`);
await expectFail('E (member) renames W2', E, `select public.update_workspace('${W2}', 'Mine')`);
await ok('B uploads a W2 logo file', B, `insert into storage.objects (bucket_id, name) values ('avatars', 'workspaces/${W2}/logo-1.png')`);
await expectFail('E uploads a W2 logo file', E, `insert into storage.objects (bucket_id, name) values ('avatars', 'workspaces/${W2}/logo-2.png')`);
await expectFail('A uploads a W2 logo file', A, `insert into storage.objects (bucket_id, name) values ('avatars', 'workspaces/${W2}/logo-3.png')`);
await ok('B removes E from W2', B, `select public.remove_workspace_member('${W2}', '${E}')`);
await ok('E sees nothing again (0)', E, `select count(*) from public.conversations`);
await ok('D steps down; B is still admin', D, `select public.set_workspace_role('${W2}', '${D}', 'member')`);
await expectFail('last admin B steps down', B, `select public.set_workspace_role('${W2}', '${B}', 'member')`);
await expectFail('write workspaces directly', D, `insert into public.workspaces (name) values ('x')`);
await expectFail('join a workspace directly', E, `insert into public.workspace_members (workspace_id, user_id) values ('${W2}', '${E}')`);
await ok('storage used per workspace', A, `select public.storage_used('${W1}')`);
await ok('no storage figure for others’ workspaces (0)', A, `select public.storage_used('${W2}')`);

// ---------- Fix: DM after being removed and added back ----------
await ok('B adds E to W2 again', B, `select public.add_workspace_member('${W2}', 'e@x.com')`);
const dmBE = (await as(E, `select public.open_dm('${W2}', '${B}') as id`)).rows[0].id;
await ok('B removes E again', B, `select public.remove_workspace_member('${W2}', '${E}')`);
await ok('B adds E back', B, `select public.add_workspace_member('${W2}', 'e@x.com')`);
const dmBE2 = (await as(E, `select public.open_dm('${W2}', '${B}') as id`)).rows[0].id;
if (dmBE !== dmBE2) { console.log('FAIL  same DM reopened'); process.exitCode = 1; } else console.log('ok    same DM reopened');
await ok('E can see the reopened DM (1)', E, `select count(*) from public.conversations where id='${dmBE2}'`);

// ---------- Fix: admins delete messages and files ----------
// In W2, B is a workspace admin and E a plain member.
const genW2 = (await as(B, `select id from public.conversations where workspace_id='${W2}' and name='general'`)).rows[0].id;
const upload = async (who, name) => {
  const id = (await as(who, `select public.begin_upload('${genW2}', '${name}', 'application/pdf', 100) as id`)).rows[0].id;
  await as(who, `insert into storage.objects (bucket_id, name, metadata) values ('files', '${genW2}/${id}', '{"size":100}')`);
  await as(who, `select public.finish_upload('${id}')`);
  await as(who, `select public.send_message('${genW2}', '', null, array['${id}']::uuid[])`);
  return id;
};
const mB = (await as(B, `select public.send_message('${genW2}', 'from B', null, '{}'::uuid[]) as id`)).rows[0].id;
await expectFail('E (member) deletes B’s message', E, `select public.delete_message('${mB}')`);
const mE = (await as(E, `select public.send_message('${genW2}', 'hello', null, '{}'::uuid[]) as id`)).rows[0].id;
await ok('B (workspace admin) deletes E’s message', B, `select public.delete_message('${mE}')`);
await ok('it is deleted', E, `select body, deleted_at is not null as gone from public.messages where id='${mE}'`);
const fB = await upload(B, 'b.pdf');
await expectFail('E (member) deletes B’s file', E, `select public.delete_file('${fB}')`);
const fE = await upload(E, 'plan.pdf');
await ok('B (admin) deletes E’s file', B, `select public.delete_file('${fE}')`);
await ok('nobody sees the deleted file (0)', E, `select count(*) from public.files where id='${fE}'`);
await ok('its bytes can’t be read (0)', E, `select count(*) from storage.objects where name='${genW2}/${fE}'`);
await ok('E deletes own file', E, `select public.delete_file('${await upload(E, 'mine.pdf')}')`);
const mE2 = (await as(E, `select public.send_message('${genW2}', 'oops', null, '{}'::uuid[]) as id`)).rows[0].id;
await ok('E deletes own message', E, `select public.delete_message('${mE2}')`);

// ---------- Direct calls: who may use a call's Realtime channel ----------
const gcall = (await as(B, `select public.start_call('${genW2}') as id`)).rows[0].id;
const canJoin = async (who, topic) => (await as(who, `select public.can_join_call_channel('${topic}') as ok`)).rows[0].ok;
const check = (name, got, want) => { if (got !== want) { console.log(`FAIL  ${name}: got ${got}`); process.exitCode = 1; } else console.log(`ok    ${name}`); };
check('E (member) may join the call channel', await canJoin(E, `call:${gcall}`), true);
check('C (not in the workspace) may not', await canJoin(C, `call:${gcall}`), false);
check('a made-up topic is refused', await canJoin(E, 'call:not-a-call'), false);
check('another topic is refused', await canJoin(E, `chat:${genW2}`), false);
// The policy itself, as Realtime checks it.
const viaPolicy = async (who, topic) => {
  await db.exec(`set realtime.topic = '${topic}'`);
  try { await as(who, `insert into realtime.messages (topic, extension) values ('${topic}', 'broadcast')`); return true; } catch (e) { console.log('      (' + e.message.split('\n')[0] + ')'); return false; } finally { await db.exec(`reset realtime.topic`); }
};
check('E can send on the channel', await viaPolicy(E, `call:${gcall}`), true);
check('C cannot send on the channel', await viaPolicy(C, `call:${gcall}`), false);
await ok('relay list is readable and empty', E, `select public.call_ice_servers()`);
await expectFail('members cannot read relay passwords directly', E, `select * from public.call_ice_servers`);

// ---------- Delete / clear call history ----------
await ok('B ends the group call', B, `select public.leave_call('${gcall}')`);
await ok('E sees the finished call (1)', E, `select count(*) from public.calls where id='${gcall}' and ended_at is not null`);
await ok('E hides it', E, `select public.hide_calls(array['${gcall}']::uuid[])`);
await ok('E’s hidden list has it (1)', E, `select count(*) from public.hidden_calls where call_id='${gcall}'`);
await ok('B still has it in history (0 hidden)', B, `select count(*) from public.hidden_calls where call_id='${gcall}'`);
await ok('B clears history', B, `select public.clear_call_history()`);
await ok('B’s history is hidden (>0)', B, `select count(*) from public.hidden_calls`);
await expectFail('E hides calls for B directly', E, `insert into public.hidden_calls (user_id, call_id) values ('${B}', '${gcall}')`);
const live2 = (await as(B, `select public.start_call('${genW2}') as id`)).rows[0].id;
await ok('a live call can’t be hidden (0)', B, `select public.hide_calls(array['${live2}']::uuid[]), (select count(*) from public.hidden_calls where call_id='${live2}') as n`);
await ok('C (not a member) hides nothing (0)', C, `select public.hide_calls(array['${gcall}']::uuid[]), (select count(*) from public.hidden_calls where call_id='${gcall}') as n`);

// ---------- #ea-meet-updates ----------
await expectFail('members cannot post app updates', E, `select public.post_app_update('fake news', 'x1')`);
await q(`set role service_role`);
const welcome = (await db.query(`select count(*)::int as n from public.messages m join public.conversations c on c.id = m.conversation_id where c.name = 'ea-meet-updates' and m.body like '%Welcome%'`)).rows[0].n;
const n1 = (await db.query(`select public.post_app_update('New: calls fixed', 'abc123') as n`)).rows[0].n;
const n2 = (await db.query(`select public.post_app_update('New: calls fixed', 'abc123') as n`)).rows[0].n;
const nws = (await db.query(`select count(*)::int as n from public.workspaces`)).rows[0].n;
await q('reset role');
check('running the migration made the channel with a welcome post', welcome > 0, true);
check('server key posts an update to every workspace', n1 === nws, true);
check('the same update is not posted twice', n2, 0);
await ok('E sees the update in an admins-only channel', E, `select c.posting, m.body from public.messages m join public.conversations c on c.id = m.conversation_id where c.name = 'ea-meet-updates' and m.body = 'New: calls fixed'`);
await expectFail('E (member) cannot post in it', E, `insert into public.messages (conversation_id, body) select c.id, 'hi' from public.conversations c join public.conversation_members cm on cm.conversation_id = c.id and cm.user_id = '${E}' where c.name = 'ea-meet-updates'`);
