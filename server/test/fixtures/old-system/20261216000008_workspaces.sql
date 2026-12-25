-- Module 8: workspaces.
--
-- The owner (profiles.role = 'admin', the first account) can create any number of
-- workspaces. Each workspace has its own name, logo, members and admins, and its own
-- channels, groups, DMs and meetings. People only see the workspaces they belong to,
-- and only the people who share a workspace with them.
--
-- Existing data moves into one workspace called "Elite Advisors" (rename it in the app).
-- Everything below goes through functions that check the caller's rights; nobody can
-- write the workspace tables directly.

-- ---------- Tables ----------

create table public.workspaces (
  id         uuid primary key default gen_random_uuid(),
  name       text not null check (char_length(btrim(name)) between 1 and 60),
  logo_url   text check (logo_url ~ '^https://' and char_length(logo_url) <= 500),
  created_by uuid references public.profiles (id) on delete set null default auth.uid(),
  created_at timestamptz not null default now()
);

create table public.workspace_members (
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  user_id      uuid not null references public.profiles (id) on delete cascade,
  role         text not null default 'member' check (role in ('member', 'admin')),
  joined_at    timestamptz not null default now(),
  primary key (workspace_id, user_id)
);
create index workspace_members_user on public.workspace_members (user_id);

comment on column public.profiles.role is 'admin = owner: may create workspaces. Workspace roles live in workspace_members.';

-- ---------- Helpers ----------

-- The owner: may create workspaces.
create function public.is_owner() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profiles where id = (select auth.uid()) and role = 'admin');
$$;

create function public.is_ws_member(ws uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.workspace_members where workspace_id = ws and user_id = (select auth.uid()));
$$;

create function public.is_ws_admin(ws uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.workspace_members where workspace_id = ws and user_id = (select auth.uid()) and role = 'admin');
$$;

-- Do I share at least one workspace with this person?
create function public.shares_workspace(other uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.workspace_members a join public.workspace_members b using (workspace_id)
    where a.user_id = (select auth.uid()) and b.user_id = other
  );
$$;

-- Kept for older callers: am I an admin of any workspace?
create or replace function public.is_workspace_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.workspace_members where user_id = (select auth.uid()) and role = 'admin');
$$;

-- ---------- Conversations belong to a workspace ----------

alter table public.conversations add column workspace_id uuid references public.workspaces (id) on delete cascade;

-- Move what exists into the first workspace.
do $$
declare ws uuid;
begin
  insert into public.workspaces (name, created_by)
  values ('Elite Advisors', (select id from public.profiles where role = 'admin' order by created_at limit 1))
  returning id into ws;
  insert into public.workspace_members (workspace_id, user_id, role)
  select ws, id, role from public.profiles;
  update public.conversations set workspace_id = ws;
end $$;

alter table public.conversations alter column workspace_id set not null;
create index conversations_workspace on public.conversations (workspace_id);

-- Channel names and DM pairs are unique inside a workspace (not across all of them).
drop index public.conversations_channel_name;
create unique index conversations_channel_name on public.conversations (workspace_id, name) where kind = 'channel';
do $$
declare c text;
begin
  select conname into c from pg_constraint
  where conrelid = 'public.conversations'::regclass and contype = 'u' and pg_get_constraintdef(oid) like '%dm_key%';
  if c is not null then execute format('alter table public.conversations drop constraint %I', c); end if;
end $$;
create unique index conversations_dm_pair on public.conversations (workspace_id, dm_key) where dm_key is not null;

-- New accounts no longer join a global #general; they join a workspace's public channels
-- when they're added to that workspace.
drop trigger profiles_join_general on public.profiles;
drop function public.join_general();

create function public.on_workspace_member_added() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.conversation_members (conversation_id, user_id)
  select id, new.user_id from public.conversations
  where workspace_id = new.workspace_id and kind = 'channel' and not is_private
  on conflict do nothing;
  return new;
end $$;
create trigger workspace_member_added after insert on public.workspace_members
  for each row execute function public.on_workspace_member_added();

-- The very first account is the owner, and takes over any workspace that has nobody in it.
create function public.on_first_profile() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if (select count(*) from public.profiles) = 1 then
    update public.profiles set role = 'admin' where id = new.id;
    insert into public.workspace_members (workspace_id, user_id, role)
    select w.id, new.id, 'admin' from public.workspaces w
    where not exists (select 1 from public.workspace_members m where m.workspace_id = w.id);
  end if;
  return new;
end $$;
create trigger profiles_first_owner after insert on public.profiles
  for each row execute function public.on_first_profile();

-- ---------- Workspace functions ----------

-- Create a workspace (owner only). You become its admin, and it starts with #general.
create function public.create_workspace(ws_name text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  ws uuid;
begin
  if not public.is_owner() then raise exception 'Only the owner can create workspaces'; end if;
  insert into public.workspaces (name, created_by) values (btrim(ws_name), me) returning id into ws;
  insert into public.conversations (workspace_id, kind, name, topic, created_by)
  values (ws, 'channel', 'general', 'Announcements and chat for everyone here.', me);
  insert into public.workspace_members (workspace_id, user_id, role) values (ws, me, 'admin');
  update public.conversation_members set role = 'admin'
  where user_id = me and conversation_id = (select id from public.conversations where workspace_id = ws and name = 'general' and kind = 'channel');
  return ws;
end $$;

-- Rename a workspace or change its logo (workspace admins). Pass null to leave a field unchanged,
-- or '' as the logo to remove it.
create function public.update_workspace(ws uuid, new_name text default null, new_logo_url text default null) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_ws_admin(ws) then raise exception 'Only workspace admins can change the workspace'; end if;
  update public.workspaces set
    name = coalesce(nullif(btrim(new_name), ''), name),
    logo_url = case when new_logo_url is null then logo_url else nullif(btrim(new_logo_url), '') end
  where id = ws;
end $$;

-- Add someone who already has an account (workspace admins). Returns false if no account
-- has that email; the app then sends them an email invite instead.
create function public.add_workspace_member(ws uuid, member_email text) returns boolean
language plpgsql security definer set search_path = '' as $$
declare uid uuid;
begin
  if not public.is_ws_admin(ws) then raise exception 'Only workspace admins can add people'; end if;
  select id into uid from public.profiles where lower(email) = lower(btrim(member_email));
  if uid is null then return false; end if;
  if exists (select 1 from public.workspace_members where workspace_id = ws and user_id = uid) then
    raise exception 'That person is already in this workspace';
  end if;
  insert into public.workspace_members (workspace_id, user_id) values (ws, uid);
  return true;
end $$;

-- Remove someone from a workspace (workspace admins). They leave its conversations too.
create function public.remove_workspace_member(ws uuid, member uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_ws_admin(ws) then raise exception 'Only workspace admins can remove people'; end if;
  if member = auth.uid() then raise exception 'You can’t remove yourself'; end if;
  if exists (select 1 from public.workspace_members where workspace_id = ws and user_id = member and role = 'admin')
     and (select count(*) from public.workspace_members where workspace_id = ws and role = 'admin') <= 1 then
    raise exception 'The workspace needs at least one admin';
  end if;
  delete from public.conversation_members m using public.conversations c
  where m.conversation_id = c.id and c.workspace_id = ws and m.user_id = member;
  delete from public.workspace_members where workspace_id = ws and user_id = member;
end $$;

-- Make someone a workspace admin or member. The last admin can't step down.
drop function public.set_workspace_role(uuid, text);
create function public.set_workspace_role(ws uuid, member uuid, new_role text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_ws_admin(ws) then raise exception 'Only workspace admins can change roles'; end if;
  if new_role not in ('member', 'admin') then raise exception 'Unknown role'; end if;
  if new_role = 'member'
     and exists (select 1 from public.workspace_members where workspace_id = ws and user_id = member and role = 'admin')
     and (select count(*) from public.workspace_members where workspace_id = ws and role = 'admin') <= 1 then
    raise exception 'The workspace needs at least one admin';
  end if;
  update public.workspace_members set role = new_role where workspace_id = ws and user_id = member;
  if not found then raise exception 'That person isn’t in this workspace'; end if;
end $$;

-- ---------- Chat functions, now inside a workspace ----------

-- Conversation admins, or admins of the conversation's workspace (never DMs).
create or replace function public.is_conv_admin(conv uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.conversations c
    where c.id = conv and c.kind <> 'dm' and (
      exists (select 1 from public.conversation_members m
              where m.conversation_id = c.id and m.user_id = (select auth.uid()) and m.role = 'admin')
      or public.is_ws_admin(c.workspace_id)
    )
  );
$$;

drop function public.open_dm(uuid);
create function public.open_dm(ws uuid, other uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  me  uuid := auth.uid();
  key text;
  cid uuid;
begin
  if me is null then raise exception 'Not signed in'; end if;
  if not public.is_ws_member(ws) then raise exception 'Not in this workspace'; end if;
  if not exists (select 1 from public.workspace_members where workspace_id = ws and user_id = other) then
    raise exception 'No such person';
  end if;
  key := least(me::text, other::text) || ':' || greatest(me::text, other::text);
  select id into cid from public.conversations where workspace_id = ws and dm_key = key;
  if cid is null then
    insert into public.conversations (workspace_id, kind, is_private, dm_key, created_by)
    values (ws, 'dm', true, key, me) returning id into cid;
    insert into public.conversation_members (conversation_id, user_id)
    select cid, u from (select me as u union select other) s;
  end if;
  return cid;
end $$;

drop function public.create_group(text, boolean, uuid[], text, boolean, boolean, boolean);
create function public.create_group(
  ws uuid,
  group_name text,
  is_private boolean,
  member_ids uuid[] default '{}',
  description text default null,
  allow_calls boolean default true,
  allow_screen_share boolean default true,
  allow_files boolean default true
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  me  uuid := auth.uid();
  cid uuid;
begin
  if me is null then raise exception 'Not signed in'; end if;
  if not public.is_ws_member(ws) then raise exception 'Not in this workspace'; end if;
  insert into public.conversations (workspace_id, kind, name, topic, is_private, created_by, allow_calls, allow_screen_share, allow_files)
  values (ws, 'group', btrim(group_name), nullif(btrim(description), ''), is_private, me, allow_calls, allow_screen_share, allow_files)
  returning id into cid;
  insert into public.conversation_members (conversation_id, user_id, role) values (cid, me, 'admin');
  insert into public.conversation_members (conversation_id, user_id)
  select cid, m.user_id from public.workspace_members m
  where m.workspace_id = ws and m.user_id = any (member_ids) and m.user_id <> me
  on conflict do nothing;
  return cid;
end $$;

drop function public.create_channel(text, boolean, text);
create function public.create_channel(ws uuid, channel_name text, is_private boolean, description text default null) returns uuid
language plpgsql security definer set search_path = '' as $$
declare cid uuid;
begin
  if not public.is_ws_admin(ws) then raise exception 'Only workspace admins can create channels'; end if;
  insert into public.conversations (workspace_id, kind, name, topic, is_private, created_by)
  values (ws, 'channel', lower(btrim(channel_name)), nullif(btrim(description), ''), is_private, auth.uid())
  returning id into cid;
  insert into public.conversation_members (conversation_id, user_id, role) values (cid, auth.uid(), 'admin');
  -- Public channels: everyone in the workspace joins.
  if not is_private then
    insert into public.conversation_members (conversation_id, user_id)
    select cid, user_id from public.workspace_members where workspace_id = ws on conflict do nothing;
  end if;
  return cid;
end $$;

create or replace function public.join_conversation(conv uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.conversations
                 where id = conv and kind <> 'dm' and not is_private and public.is_ws_member(workspace_id)) then
    raise exception 'You can only join public channels and groups in your workspace';
  end if;
  insert into public.conversation_members (conversation_id, user_id) values (conv, auth.uid())
  on conflict do nothing;
end $$;

-- Only people in the conversation's workspace can be added.
create or replace function public.add_members(conv uuid, user_ids uuid[]) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_conv_admin(conv) then raise exception 'Only admins can add people'; end if;
  insert into public.conversation_members (conversation_id, user_id)
  select conv, m.user_id from public.workspace_members m
  where m.workspace_id = (select workspace_id from public.conversations where id = conv) and m.user_id = any (user_ids)
  on conflict do nothing;
end $$;

-- Storage used by one workspace's files (members only).
drop function public.storage_used();
create function public.storage_used(ws uuid) returns bigint
language sql stable security definer set search_path = '' as $$
  select case when public.is_ws_member(ws) then (
    select coalesce(sum(f.size), 0)::bigint from public.files f join public.conversations c on c.id = f.conversation_id
    where c.workspace_id = ws and f.deleted_at is null and f.status = 'ready'
  ) else 0 end;
$$;

-- ---------- Row level security ----------

alter table public.workspaces enable row level security;
alter table public.workspace_members enable row level security;

create policy "members see their workspaces" on public.workspaces
  for select to authenticated using (public.is_ws_member(id));
create policy "members see workspace members" on public.workspace_members
  for select to authenticated using (public.is_ws_member(workspace_id));

-- You see your own profile and the people you share a workspace with.
drop policy "members read profiles" on public.profiles;
create policy "read profiles in my workspaces" on public.profiles
  for select to authenticated using (id = (select auth.uid()) or public.shares_workspace(id));

-- Public channels and groups are visible only inside their workspace.
drop policy "see own or public conversations" on public.conversations;
create policy "see own or public conversations" on public.conversations
  for select to authenticated
  using (public.is_member(id) or (kind <> 'dm' and not is_private and public.is_ws_member(workspace_id)));

drop policy "see members of my or public conversations" on public.conversation_members;
create policy "see members of my or public conversations" on public.conversation_members
  for select to authenticated
  using (
    public.is_member(conversation_id)
    or exists (select 1 from public.conversations c
               where c.id = conversation_id and c.kind <> 'dm' and not c.is_private and public.is_ws_member(c.workspace_id))
  );

-- Workspace logos live in the public avatars bucket at workspaces/<workspace id>/...
create function public.can_edit_workspace_logo(object_name text) returns boolean
language sql stable security definer set search_path = '' as $$
  select (storage.foldername(object_name))[1] = 'workspaces' and exists (
    select 1 from public.workspace_members
    where workspace_id::text = (storage.foldername(object_name))[2] and user_id = (select auth.uid()) and role = 'admin'
  );
$$;
create policy "workspace admins upload logos" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'avatars' and public.can_edit_workspace_logo(name));

-- ---------- Access ----------

revoke all on public.workspaces, public.workspace_members from anon, authenticated;
grant select on public.workspaces, public.workspace_members to authenticated;
grant all on public.workspaces, public.workspace_members to service_role;

revoke execute on function public.on_workspace_member_added(), public.on_first_profile() from public, anon, authenticated;
revoke execute on function
  public.is_owner(), public.is_ws_member(uuid), public.is_ws_admin(uuid), public.shares_workspace(uuid),
  public.create_workspace(text), public.update_workspace(uuid, text, text),
  public.add_workspace_member(uuid, text), public.remove_workspace_member(uuid, uuid),
  public.set_workspace_role(uuid, uuid, text), public.open_dm(uuid, uuid),
  public.create_group(uuid, text, boolean, uuid[], text, boolean, boolean, boolean),
  public.create_channel(uuid, text, boolean, text), public.storage_used(uuid), public.can_edit_workspace_logo(text)
from public, anon;
grant execute on function
  public.is_owner(), public.is_ws_member(uuid), public.is_ws_admin(uuid), public.shares_workspace(uuid),
  public.create_workspace(text), public.update_workspace(uuid, text, text),
  public.add_workspace_member(uuid, text), public.remove_workspace_member(uuid, uuid),
  public.set_workspace_role(uuid, uuid, text), public.open_dm(uuid, uuid),
  public.create_group(uuid, text, boolean, uuid[], text, boolean, boolean, boolean),
  public.create_channel(uuid, text, boolean, text), public.storage_used(uuid), public.can_edit_workspace_logo(text)
to authenticated;

alter table public.workspace_members replica identity full;
alter publication supabase_realtime add table public.workspaces, public.workspace_members;
