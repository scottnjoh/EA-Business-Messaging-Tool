-- What the EA Meet server needs on top of the modules before it:
--   1. Live updates: every change to a watched table is announced on the "ea_meet" channel
--      (Postgres LISTEN/NOTIFY). The server passes it on to the people allowed to see it.
--   2. Read functions: each returns exactly what one screen of the app needs, as JSON.
--      They run as the person asking, so the row level security rules decide what comes back.
--
-- Safe to run more than once.

-- ---------------------------------------------------------------- 1. Live updates

-- Announces a row change with only the columns named in the trigger (never message text).
create or replace function app.notify_change() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  n jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) end;
  o jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) end;
  cols text[] := tg_argv::text[];
begin
  perform pg_notify('ea_meet', jsonb_build_object(
    't', tg_table_name, 'op', tg_op,
    'new', case when n is not null then (select jsonb_object_agg(k, n -> k) from unnest(cols) k) end,
    'old', case when o is not null then (select jsonb_object_agg(k, o -> k) from unnest(cols) k) end
  )::text);
  return null;
end $$;
revoke execute on function app.notify_change() from public;

drop trigger if exists live_messages on public.messages;
create trigger live_messages after insert or update or delete on public.messages
  for each row execute function app.notify_change('id', 'conversation_id');
drop trigger if exists live_reactions on public.reactions;
create trigger live_reactions after insert or update or delete on public.reactions
  for each row execute function app.notify_change('message_id', 'user_id');
drop trigger if exists live_conversations on public.conversations;
create trigger live_conversations after insert or update or delete on public.conversations
  for each row execute function app.notify_change('id', 'workspace_id');
drop trigger if exists live_conversation_members on public.conversation_members;
create trigger live_conversation_members after insert or update or delete on public.conversation_members
  for each row execute function app.notify_change('conversation_id', 'user_id', 'last_read_at', 'role', 'muted');
drop trigger if exists live_calls on public.calls;
create trigger live_calls after insert or update or delete on public.calls
  for each row execute function app.notify_change('id', 'conversation_id');
drop trigger if exists live_call_participants on public.call_participants;
create trigger live_call_participants after insert or update or delete on public.call_participants
  for each row execute function app.notify_change('call_id', 'user_id');
drop trigger if exists live_meetings on public.meetings;
create trigger live_meetings after insert or update or delete on public.meetings
  for each row execute function app.notify_change('id', 'conversation_id');

-- Who should hear about a change: the members of its conversation, plus the person the row is about.
create or replace function app.event_audience(tbl text, r jsonb) returns uuid[]
language plpgsql stable security definer set search_path = '' as $$
declare
  conv uuid;
  extra uuid := nullif(r ->> 'user_id', '')::uuid;
begin
  if tbl in ('messages', 'calls', 'meetings', 'conversation_members') then
    conv := (r ->> 'conversation_id')::uuid;
  elsif tbl = 'conversations' then
    conv := (r ->> 'id')::uuid;
  elsif tbl = 'reactions' then
    select conversation_id into conv from public.messages where id = (r ->> 'message_id')::uuid;
  elsif tbl = 'call_participants' then
    select conversation_id into conv from public.calls where id = (r ->> 'call_id')::uuid;
  end if;
  return array(
    select user_id from public.conversation_members where conversation_id = conv
    union select extra where extra is not null
  );
end $$;
revoke execute on function app.event_audience(text, jsonb) from public;

-- Everyone who shares a workspace with this person (for online/away dots), including them.
create or replace function app.presence_audience(who uuid) returns uuid[]
language sql stable security definer set search_path = '' as $$
  select array(
    select distinct m2.user_id from public.workspace_members m1
    join public.workspace_members m2 on m2.workspace_id = m1.workspace_id
    where m1.user_id = who
    union select who
  );
$$;
revoke execute on function app.presence_audience(uuid) from public;

-- ---------------------------------------------------------------- 2. Read functions

create or replace function public.file_json(f public.files) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object('id', f.id, 'conversation_id', f.conversation_id, 'message_id', f.message_id,
    'uploader_id', f.uploader_id, 'name', f.name, 'mime', f.mime, 'size', f.size, 'created_at', f.created_at);
$$;

create or replace function public.message_json(m public.messages) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object('id', m.id, 'conversation_id', m.conversation_id, 'author_id', m.author_id,
    'parent_id', m.parent_id, 'body', m.body, 'created_at', m.created_at, 'edited_at', m.edited_at, 'deleted_at', m.deleted_at,
    'reactions', coalesce((select jsonb_agg(jsonb_build_object('emoji', r.emoji, 'user_id', r.user_id)) from public.reactions r where r.message_id = m.id), '[]'::jsonb),
    'files', coalesce((select jsonb_agg(public.file_json(f) order by f.created_at) from public.files f where f.message_id = m.id), '[]'::jsonb));
$$;

create or replace function public.conversation_json(c public.conversations) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object('id', c.id, 'workspace_id', c.workspace_id, 'kind', c.kind, 'name', c.name, 'topic', c.topic,
    'is_private', c.is_private, 'pinned_message_id', c.pinned_message_id, 'allow_calls', c.allow_calls,
    'allow_screen_share', c.allow_screen_share, 'allow_files', c.allow_files, 'posting', c.posting,
    'conversation_members', coalesce((select jsonb_agg(jsonb_build_object('user_id', cm.user_id, 'last_read_at', cm.last_read_at, 'role', cm.role, 'muted', cm.muted))
      from public.conversation_members cm where cm.conversation_id = c.id), '[]'::jsonb));
$$;

create or replace function public.profile_json(p public.profiles) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object('id', p.id, 'email', p.email, 'full_name', p.full_name, 'title', p.title, 'department', p.department,
    'avatar_url', p.avatar_url, 'color', p.color, 'status_text', p.status_text, 'role', p.role);
$$;

-- ---- Chat

create or replace function public.get_message(mid uuid) returns jsonb
language sql stable set search_path = '' as $$
  select public.message_json(m) from public.messages m where m.id = mid;
$$;

-- The newest 1000 messages of a conversation, oldest first.
create or replace function public.list_messages(conv uuid) returns jsonb
language sql stable set search_path = '' as $$
  select coalesce(jsonb_agg(public.message_json(s.m) order by (s.m).created_at), '[]'::jsonb)
  from (select m from public.messages m where m.conversation_id = conv order by m.created_at desc limit 1000) s;
$$;

-- Messages written, edited or deleted since a moment ago, in any of your conversations.
-- The app asks for this after its live connection was away (sleep, lost network).
create or replace function public.messages_since(since timestamptz) returns jsonb
language sql stable set search_path = '' as $$
  select coalesce(jsonb_agg(public.message_json(s.m) order by (s.m).created_at), '[]'::jsonb)
  from (
    select m from public.messages m
    where greatest(m.created_at, coalesce(m.edited_at, m.created_at), coalesce(m.deleted_at, m.created_at)) > since
    order by m.created_at desc limit 500
  ) s;
$$;

create or replace function public.post_message(conv uuid, body text, parent uuid default null) returns uuid
language plpgsql set search_path = '' as $$
declare mid uuid;
begin
  insert into public.messages (conversation_id, body, parent_id) values (conv, post_message.body, parent) returning id into mid;
  return mid;
end $$;

create or replace function public.edit_message(mid uuid, new_body text) returns void
language sql set search_path = '' as $$
  update public.messages set body = new_body where id = mid;
$$;

create or replace function public.toggle_reaction(mid uuid, reaction text) returns void
language plpgsql set search_path = '' as $$
begin
  delete from public.reactions where message_id = mid and user_id = app.uid() and emoji = reaction;
  if not found then
    insert into public.reactions (message_id, emoji) values (mid, reaction);
  end if;
end $$;

create or replace function public.get_conversation(cid uuid) returns jsonb
language sql stable set search_path = '' as $$
  select public.conversation_json(c) from public.conversations c where c.id = cid;
$$;

-- Every conversation of a workspace that you may see (yours, and public ones you could join).
create or replace function public.list_conversations(ws uuid) returns jsonb
language sql stable set search_path = '' as $$
  select coalesce(jsonb_agg(public.conversation_json(c)), '[]'::jsonb) from public.conversations c where c.workspace_id = ws;
$$;

create or replace function public.get_file(fid uuid) returns jsonb
language sql stable set search_path = '' as $$
  select public.file_json(f) from public.files f where f.id = fid;
$$;

-- Files shared in a workspace, newest first.
create or replace function public.list_files(ws uuid) returns jsonb
language sql stable set search_path = '' as $$
  select coalesce(jsonb_agg(public.file_json(s.f) order by (s.f).created_at desc), '[]'::jsonb)
  from (
    select f from public.files f join public.conversations c on c.id = f.conversation_id
    where c.workspace_id = ws and f.message_id is not null
    order by f.created_at desc limit 500
  ) s;
$$;

-- ---- People and workspaces

create or replace function public.my_profile() returns jsonb
language sql stable set search_path = '' as $$
  select public.profile_json(p) from public.profiles p where p.id = app.uid();
$$;

-- Everyone in a workspace, each with "ws_role": their role there (profiles.role means "owner").
create or replace function public.list_profiles(ws uuid) returns jsonb
language sql stable set search_path = '' as $$
  select coalesce(jsonb_agg(public.profile_json(p) || jsonb_build_object('ws_role', m.role)), '[]'::jsonb)
  from public.workspace_members m join public.profiles p on p.id = m.user_id
  where m.workspace_id = ws;
$$;

create or replace function public.list_workspaces() returns jsonb
language sql stable set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('role', m.role, 'workspaces', jsonb_build_object('id', w.id, 'name', w.name, 'logo_url', w.logo_url))), '[]'::jsonb)
  from public.workspace_members m join public.workspaces w on w.id = m.workspace_id
  where m.user_id = app.uid();
$$;

-- Change your own profile. Only the keys present in "patch" are changed.
create or replace function public.update_my_profile(patch jsonb) returns jsonb
language plpgsql set search_path = '' as $$
declare p public.profiles;
begin
  update public.profiles set
    full_name   = case when patch ? 'full_name'   then patch ->> 'full_name'   else full_name end,
    title       = case when patch ? 'title'       then patch ->> 'title'       else title end,
    department  = case when patch ? 'department'  then patch ->> 'department'  else department end,
    status_text = case when patch ? 'status_text' then patch ->> 'status_text' else status_text end,
    avatar_url  = case when patch ? 'avatar_url'  then patch ->> 'avatar_url'  else avatar_url end,
    color       = case when patch ? 'color'       then (patch ->> 'color')::smallint else color end
  where id = app.uid()
  returning * into p;
  if p.id is null then raise exception 'Profile not found'; end if;
  return public.profile_json(p);
end $$;

-- ---- Calls and meetings

-- Your latest 100 calls, without finished ones you removed from your history.
create or replace function public.list_calls() returns jsonb
language sql stable set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'conversation_id', c.conversation_id, 'started_by', c.started_by,
      'started_at', c.started_at, 'ended_at', c.ended_at,
      'call_participants', coalesce((select jsonb_agg(jsonb_build_object('user_id', p.user_id, 'state', p.state, 'invited_by', p.invited_by,
          'joined_at', p.joined_at, 'left_at', p.left_at, 'updated_at', p.updated_at))
        from public.call_participants p where p.call_id = c.id), '[]'::jsonb)) order by c.started_at desc), '[]'::jsonb)
  from (select * from public.calls order by started_at desc limit 100) c
  where c.ended_at is null or not exists (select 1 from public.hidden_calls h where h.call_id = c.id and h.user_id = app.uid());
$$;

create or replace function public.call_note_json(n public.call_notes) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object('id', n.id, 'call_id', n.call_id, 'body', n.body, 'created_at', n.created_at,
    'updated_at', n.updated_at, 'shared_message_id', n.shared_message_id);
$$;

create or replace function public.list_call_notes(call uuid) returns jsonb
language sql stable set search_path = '' as $$
  select coalesce(jsonb_agg(public.call_note_json(n) order by n.created_at), '[]'::jsonb) from public.call_notes n where n.call_id = call;
$$;

create or replace function public.get_call_note(note uuid) returns jsonb
language sql stable set search_path = '' as $$
  select public.call_note_json(n) from public.call_notes n where n.id = note;
$$;

-- What the server checks before it hands out a LiveKit token (only used when calls are set to LiveKit).
create or replace function public.call_access(call uuid) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object('id', c.id, 'ended_at', c.ended_at, 'allow_calls', v.allow_calls, 'allow_screen_share', v.allow_screen_share,
    'full_name', (select full_name from public.profiles where id = app.uid()))
  from public.calls c join public.conversations v on v.id = c.conversation_id where c.id = call;
$$;

create or replace function public.list_meetings(since timestamptz) returns jsonb
language sql stable set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'conversation_id', m.conversation_id, 'title', m.title, 'agenda', m.agenda,
      'starts_at', m.starts_at, 'duration_min', m.duration_min, 'created_by', m.created_by, 'cancelled_at', m.cancelled_at) order by m.starts_at), '[]'::jsonb)
  from (select * from public.meetings where starts_at >= since order by starts_at limit 500) m;
$$;

revoke execute on function
  public.file_json(public.files), public.message_json(public.messages), public.conversation_json(public.conversations),
  public.profile_json(public.profiles), public.call_note_json(public.call_notes),
  public.get_message(uuid), public.list_messages(uuid), public.messages_since(timestamptz), public.post_message(uuid, text, uuid), public.edit_message(uuid, text),
  public.toggle_reaction(uuid, text), public.get_conversation(uuid), public.list_conversations(uuid), public.get_file(uuid),
  public.list_files(uuid), public.my_profile(), public.list_profiles(uuid), public.list_workspaces(), public.update_my_profile(jsonb),
  public.list_calls(), public.list_call_notes(uuid), public.get_call_note(uuid), public.call_access(uuid), public.list_meetings(timestamptz)
from public;
grant execute on function
  public.file_json(public.files), public.message_json(public.messages), public.conversation_json(public.conversations),
  public.profile_json(public.profiles), public.call_note_json(public.call_notes),
  public.get_message(uuid), public.list_messages(uuid), public.messages_since(timestamptz), public.post_message(uuid, text, uuid), public.edit_message(uuid, text),
  public.toggle_reaction(uuid, text), public.get_conversation(uuid), public.list_conversations(uuid), public.get_file(uuid),
  public.list_files(uuid), public.my_profile(), public.list_profiles(uuid), public.list_workspaces(), public.update_my_profile(jsonb),
  public.list_calls(), public.list_call_notes(uuid), public.get_call_note(uuid), public.call_access(uuid), public.list_meetings(timestamptz)
to ea_user;
