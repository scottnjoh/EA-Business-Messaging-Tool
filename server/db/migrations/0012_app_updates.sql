-- The #ea-meet-updates channel.
--
-- Every workspace gets a channel where "what's new in EA Meet" is posted. Only admins can
-- post in it; everyone in the workspace is in it and gets the usual new-message alerts.
-- New posts are made by the EA Meet server each time an update goes live (server/deploy/update.sh),
-- through post_app_update(), which only the server itself may call. Posts appear as the owner.
--
-- Safe to run more than once.

create table if not exists public.app_updates (
  ref       text primary key,   -- e.g. the commit it announces, so nothing is posted twice
  posted_at timestamptz not null default now()
);
alter table public.app_updates enable row level security; -- no policies: only the function below uses it

create or replace function public.post_app_update(body text, ref text default null) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  author uuid;
  ws uuid;
  conv uuid;
  posted integer := 0;
begin
  if body is null or btrim(body) = '' then raise exception 'Nothing to post'; end if;
  if ref is not null then
    insert into public.app_updates (ref) values (ref) on conflict do nothing;
    if not found then return 0; end if; -- already posted
  end if;
  select id into author from public.profiles where role = 'admin' order by created_at limit 1;
  if author is null then raise exception 'No owner account to post as'; end if;

  for ws in select id from public.workspaces loop
    select id into conv from public.conversations
      where workspace_id = ws and kind = 'channel' and name = 'ea-meet-updates';
    if conv is null then
      insert into public.conversations (workspace_id, kind, name, topic, posting, created_by)
      values (ws, 'channel', 'ea-meet-updates', 'What''s new in EA Meet: every update, as it goes live.', 'admins', author)
      returning id into conv;
      insert into public.conversation_members (conversation_id, user_id, role)
      select conv, m.user_id, case when m.user_id = author or m.role = 'admin' then 'admin' else 'member' end
      from public.workspace_members m where m.workspace_id = ws
      on conflict do nothing;
      insert into public.conversation_members (conversation_id, user_id, role)
      values (conv, author, 'admin') on conflict (conversation_id, user_id) do update set role = 'admin';
    end if;
    insert into public.messages (conversation_id, author_id, body) values (conv, author, left(body, 4000));
    posted := posted + 1;
  end loop;
  return posted;
end $$;
revoke execute on function public.post_app_update(text, text) from public, ea_user;

-- Create the channel now, with a first post (once there is an owner account to post as).
do $$ begin
  if exists (select 1 from public.profiles where role = 'admin') then
    perform public.post_app_update(
      E'👋 Welcome to #ea-meet-updates\n\nEach time EA Meet gets an update, a note about what''s new appears here.',
      'welcome');
  end if;
end $$;
