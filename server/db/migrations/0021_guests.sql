-- Joining a call by link, without an account.
--
-- A member makes a link for the call they are in, or for a meeting. Whoever opens it types
-- a name and waits; someone in the call lets them in or refuses. A guest only ever gets that
-- one call: sound, video, shared screens and the names of the people in it. They have no
-- account, so none of the "public" functions or tables are open to them; the server uses the
-- app.guest_* functions below on their behalf (server/src/guests.mjs).

create table app.guest_links (
  token      text primary key,
  -- One of the two: a link to a call ends with the call, a link to a meeting some hours after it.
  call_id    uuid references public.calls (id) on delete cascade,
  meeting_id uuid references public.meetings (id) on delete cascade,
  created_by uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  stopped_at timestamptz,
  check ((call_id is null) <> (meeting_id is null))
);
create index guest_links_call on app.guest_links (call_id);
create index guest_links_meeting on app.guest_links (meeting_id);

create table app.call_guests (
  id          uuid primary key default gen_random_uuid(),
  call_id     uuid not null references public.calls (id) on delete cascade,
  name        text not null check (char_length(name) between 1 and 60),
  secret_hash text not null unique,
  -- waiting: asked to join; in: let in; left; refused: not let in; removed: taken out of the call
  state       text not null default 'waiting' check (state in ('waiting', 'in', 'left', 'refused', 'removed')),
  asked_at    timestamptz not null default now(),
  let_in_at   timestamptz,
  left_at     timestamptz,
  answered_by uuid references public.profiles (id) on delete set null,
  seen_at     timestamptz not null default now()
);
create index call_guests_call on app.call_guests (call_id);

-- Only when someone asks, is answered or leaves (not for every "still here").
create trigger live_call_guests after insert or update of state or delete on app.call_guests
  for each row execute function app.notify_change('id', 'call_id', 'state');

-- As before, and: the people in a call hear about its guests, and guests about their call.
create or replace function app.event_audience(tbl text, r jsonb) returns uuid[]
language plpgsql stable security definer set search_path = '' as $$
declare
  conv uuid;
  guests_of uuid;
  extra uuid := nullif(r ->> 'user_id', '')::uuid;
begin
  if tbl in ('messages', 'calls', 'meetings', 'conversation_members') then
    conv := (r ->> 'conversation_id')::uuid;
    if tbl = 'calls' then guests_of := (r ->> 'id')::uuid; end if;
  elsif tbl = 'conversations' then
    conv := (r ->> 'id')::uuid;
  elsif tbl = 'reactions' then
    select conversation_id into conv from public.messages where id = (r ->> 'message_id')::uuid;
  elsif tbl in ('call_participants', 'call_guests') then
    guests_of := (r ->> 'call_id')::uuid;
    select conversation_id into conv from public.calls where id = guests_of;
    if tbl = 'call_guests' then extra := (r ->> 'id')::uuid; end if;
  end if;
  return array(
    select user_id from public.conversation_members where conversation_id = conv
    union select extra where extra is not null
    union select id from app.call_guests where call_id = guests_of and state in ('waiting', 'in')
  );
end $$;

-- ---------------------------------------------------------------- For members

-- Is this person in the call right now?
create function app.is_in_call(call uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.call_participants p join public.calls c on c.id = p.call_id
    where p.call_id = call and p.user_id = app.uid() and p.state = 'joined' and c.ended_at is null and public.is_member(c.conversation_id));
$$;

-- The link to a call you are in, or to a meeting of yours that isn't over. The same one each
-- time, until someone stops it.
create function public.guest_link(target_call uuid, target_meeting uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare
  conv uuid;
  tok  text;
begin
  if (target_call is null) = (target_meeting is null) then raise exception 'Choose a call or a meeting'; end if;
  if target_call is not null then
    if not app.is_in_call(target_call) then raise exception 'Join the call first'; end if;
    select conversation_id into conv from public.calls where id = target_call;
  else
    select conversation_id into conv from public.meetings
    where id = target_meeting and cancelled_at is null and starts_at + make_interval(mins => duration_min) > now() and public.is_member(conversation_id);
    if conv is null then raise exception 'This meeting is over or was cancelled'; end if;
  end if;
  if not (select allow_calls from public.conversations where id = conv) then raise exception 'Calls are turned off here'; end if;
  if (app.company_of_conversation(conv)).suspended_at is not null then raise exception '%', app.paused_text(app.company_of_conversation(conv)); end if;
  select l.token into tok from app.guest_links l
  join public.conversation_members m on m.conversation_id = conv and m.user_id = l.created_by
  where l.stopped_at is null and (l.call_id = target_call or l.meeting_id = target_meeting)
  order by l.created_at limit 1;
  if tok is null then
    tok := replace(gen_random_uuid()::text, '-', '');
    insert into app.guest_links (token, call_id, meeting_id, created_by) values (tok, target_call, target_meeting, app.uid());
  end if;
  return tok;
end $$;

-- Stops the link to a call or meeting. Guests already in the call stay; nobody new can ask.
create function public.stop_guest_link(target_call uuid, target_meeting uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if target_call is not null and not app.is_in_call(target_call) then raise exception 'Join the call first'; end if;
  if target_meeting is not null and not exists (select 1 from public.meetings where id = target_meeting and public.is_member(conversation_id)) then
    raise exception 'Not a member';
  end if;
  update app.guest_links set stopped_at = now()
  where stopped_at is null and (call_id = target_call or meeting_id = target_meeting);
end $$;

-- Lets a waiting guest in, or refuses. Anyone in the call may.
create function public.answer_guest(guest uuid, let_in boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare k uuid;
begin
  select call_id into k from app.call_guests where id = guest;
  if k is null or not app.is_in_call(k) then raise exception 'Join the call first'; end if;
  update app.call_guests set state = case when let_in then 'in' else 'refused' end, answered_by = app.uid(), seen_at = now(),
    let_in_at = case when let_in then now() end, left_at = case when let_in then null else now() end
  where id = guest and state = 'waiting';
end $$;

-- Takes a guest out of the call.
create function public.remove_guest(guest uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare k uuid;
begin
  select call_id into k from app.call_guests where id = guest;
  if k is null or not app.is_in_call(k) then raise exception 'Join the call first'; end if;
  update app.call_guests set state = 'removed', left_at = now() where id = guest and state = 'in';
end $$;

-- A call's guests, for the list of calls: those waiting or in it, and in history those who were in it.
create function app.guests_json(call uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', g.id, 'name', g.name, 'state', case when c.ended_at is not null then 'left' else g.state end) order by g.asked_at), '[]'::jsonb)
  from app.call_guests g join public.calls c on c.id = g.call_id
  where g.call_id = call and (g.let_in_at is not null or (g.state = 'waiting' and c.ended_at is null));
$$;

create or replace function public.list_calls() returns jsonb
language sql stable set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'conversation_id', c.conversation_id, 'started_by', c.started_by,
      'started_at', c.started_at, 'ended_at', c.ended_at, 'guests', app.guests_json(c.id),
      'call_participants', coalesce((select jsonb_agg(jsonb_build_object('user_id', p.user_id, 'state', p.state, 'invited_by', p.invited_by,
          'joined_at', p.joined_at, 'left_at', p.left_at, 'updated_at', p.updated_at))
        from public.call_participants p where p.call_id = c.id), '[]'::jsonb)) order by c.started_at desc), '[]'::jsonb)
  from (select * from public.calls order by started_at desc limit 100) c
  where c.ended_at is null or not exists (select 1 from public.hidden_calls h where h.call_id = c.id and h.user_id = app.uid());
$$;

-- ---------------------------------------------------------------- For guests (run by the server only)

-- What a link opens, or null when it no longer works. "call" is the live call to ask to join,
-- if there is one. A meeting's link starts to work an hour before it, so that it can't be
-- used to look in on other calls of that chat.
create function app.guest_look(tok text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'workspace', w.name, 'inviter', p.full_name, 'title', m.title, 'starts_at', m.starts_at, 'duration_min', m.duration_min,
    'call', case when m.id is null or now() > m.starts_at - interval '1 hour' then (
      select k.id from public.calls k
      where k.conversation_id = v.id and k.ended_at is null and (l.call_id is null or k.id = l.call_id)
        and exists (select 1 from public.call_participants x where x.call_id = k.id and x.state = 'joined' and x.updated_at > now() - interval '3 minutes')) end)
  from app.guest_links l
  left join public.calls c on c.id = l.call_id
  left join public.meetings m on m.id = l.meeting_id
  join public.conversations v on v.id = coalesce(c.conversation_id, m.conversation_id)
  join public.workspaces w on w.id = v.workspace_id
  join public.profiles p on p.id = l.created_by
  where l.token = tok and l.stopped_at is null and v.allow_calls
    and (c.id is null or c.ended_at is null)
    and (m.id is null or (m.cancelled_at is null and now() < m.starts_at + make_interval(mins => m.duration_min) + interval '4 hours'))
    -- The person who made it must still be in the chat, and the company's account in order.
    and exists (select 1 from public.conversation_members x where x.conversation_id = v.id and x.user_id = l.created_by)
    and (app.company_of_conversation(v.id)).suspended_at is null;
$$;

create function app.guest_ask(tok text, guest_name text, hash text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  k  uuid := (app.guest_look(tok) ->> 'call')::uuid;
  id uuid;
begin
  if k is null then raise exception 'The call hasn’t started, or it has ended.'; end if;
  perform 1 from public.calls c where c.id = k for update; -- one at a time, so the limit holds
  if (select count(*) from app.call_guests g where g.call_id = k and g.state in ('waiting', 'in')) >= 10 then
    raise exception 'This call has no room for more guests. Try again later.';
  end if;
  insert into app.call_guests (call_id, name, secret_hash) values (k, guest_name, hash) returning call_guests.id into id;
  return id;
end $$;

-- Where a guest stands. The names of the people in the call only once they are let in.
create function app.guest_status(guest uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', g.id, 'name', g.name, 'call', c.id, 'state', s.state)
    || case when s.state = 'in' then jsonb_build_object('started_at', c.started_at, 'allow_screen_share', v.allow_screen_share, 'people',
      coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.full_name, 'color', p.color, 'avatar_url', p.avatar_url))
        from public.call_participants x join public.profiles p on p.id = x.user_id where x.call_id = c.id and x.state = 'joined'), '[]'::jsonb)
      || coalesce((select jsonb_agg(jsonb_build_object('id', o.id, 'name', o.name, 'guest', true))
        from app.call_guests o where o.call_id = c.id and o.state = 'in'), '[]'::jsonb)) else '{}'::jsonb end
  from app.call_guests g join public.calls c on c.id = g.call_id join public.conversations v on v.id = c.conversation_id
  cross join lateral (select case when c.ended_at is not null and g.state in ('waiting', 'in') then 'ended' else g.state end as state) s
  where g.id = guest;
$$;

create function app.guest_leave(guest uuid) returns void
language sql security definer set search_path = '' as $$
  update app.call_guests set state = 'left', left_at = now() where id = guest and state in ('waiting', 'in');
$$;

-- Every few seconds: "connected" are still here; the others have closed the page.
create function app.tidy_guests(connected uuid[]) returns void
language sql security definer set search_path = '' as $$
  update app.call_guests set seen_at = now() where id = any(connected) and state in ('waiting', 'in');
  update app.call_guests set state = 'left', left_at = now()
  where (state = 'waiting' and seen_at < now() - interval '1 minute') or (state = 'in' and seen_at < now() - interval '3 minutes');
  -- Guests are never left in a call by themselves (say, the last member's computer went off).
  select public.end_call_if_empty(c.id) from public.calls c
  where c.ended_at is null and exists (select 1 from app.call_guests g where g.call_id = c.id and g.state in ('waiting', 'in'));
$$;

revoke execute on all functions in schema app from public;
grant execute on function app.uid() to public;
grant execute on function app.guests_json(uuid) to ea_user;
revoke execute on function public.guest_link(uuid, uuid), public.stop_guest_link(uuid, uuid), public.answer_guest(uuid, boolean), public.remove_guest(uuid) from public;
grant execute on function public.guest_link(uuid, uuid), public.stop_guest_link(uuid, uuid), public.answer_guest(uuid, boolean), public.remove_guest(uuid) to ea_user;
