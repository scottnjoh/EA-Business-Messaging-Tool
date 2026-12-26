-- Direct (peer-to-peer) calls.
--
-- Audio, video and screens go straight between the people in a call (WebRTC).
-- To find each other, their apps swap short messages through the EA Meet server, on a
-- private channel named "call:<call id>". The server asks can_join_call_channel() so that
-- only members of the call's conversation can use that channel, and only while the call is live.
--
-- Safe to run more than once.

-- Is the current user allowed on the channel "call:<id>"?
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
revoke execute on function public.can_join_call_channel(text) from public;
grant execute on function public.can_join_call_channel(text) to ea_user;

-- Optional relay (TURN) servers, for people behind strict office firewalls.
-- Empty by default: the usual relay is set in the server's settings (TURN_* in its .env
-- file, see docs/CALLS.md). Rows added here by hand are offered as well.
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
revoke execute on function public.call_ice_servers() from public;
grant execute on function public.call_ice_servers() to ea_user;
