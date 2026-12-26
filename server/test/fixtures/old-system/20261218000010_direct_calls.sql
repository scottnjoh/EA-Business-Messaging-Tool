-- Parley migration 10: direct (peer-to-peer) calls, no LiveKit needed.
--
-- Audio, video and screens go straight between the people in a call (WebRTC).
-- To find each other, their browsers swap short messages over a private Supabase
-- Realtime channel named "call:<call id>". These rules let only members of the
-- call's conversation join that channel, and only while the call is live.
--
-- Safe to run more than once.

-- Is the current user allowed on the Realtime topic "call:<id>"?
create or replace function public.can_join_call_channel(topic text) returns boolean
language plpgsql stable security definer set search_path = '' as $$
declare cid uuid;
begin
  if topic is null or topic !~ '^call:[0-9a-fA-F-]{36}$' then
    return false;
  end if;
  cid := substring(topic from 6)::uuid;
  return exists (
    select 1 from public.calls c
    where c.id = cid and c.ended_at is null and public.is_member(c.conversation_id)
  );
end;
$$;
revoke execute on function public.can_join_call_channel(text) from public, anon;
grant execute on function public.can_join_call_channel(text) to authenticated;

drop policy if exists "call members receive call signals" on realtime.messages;
create policy "call members receive call signals" on realtime.messages
  for select to authenticated
  using (realtime.messages.extension in ('broadcast', 'presence') and public.can_join_call_channel((select realtime.topic())));

drop policy if exists "call members send call signals" on realtime.messages;
create policy "call members send call signals" on realtime.messages
  for insert to authenticated
  with check (realtime.messages.extension in ('broadcast', 'presence') and public.can_join_call_channel((select realtime.topic())));

-- Optional relay (TURN) servers, for people behind strict office firewalls.
-- Empty by default: most networks connect without one. Only an admin adds rows,
-- in the SQL Editor; signed-in people can read them through call_ice_servers().
create table if not exists public.call_ice_servers (
  id         serial primary key,
  urls       text[] not null,
  username   text,
  credential text
);
alter table public.call_ice_servers enable row level security;

create or replace function public.call_ice_servers() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object('urls', urls, 'username', username, 'credential', credential)) order by id), '[]'::jsonb)
  from public.call_ice_servers;
$$;
revoke execute on function public.call_ice_servers() from public, anon;
grant execute on function public.call_ice_servers() to authenticated;
