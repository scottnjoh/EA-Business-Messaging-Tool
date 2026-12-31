-- Module 3: groups. Members create groups (private or public); workspace admins create
-- channels. Group admins manage members, roles and settings. Everything that changes
-- membership goes through the functions below, which check permissions; members can't
-- insert or delete membership rows directly.

-- ---------- Schema ----------
alter table public.conversations drop constraint conversations_kind_check;
alter table public.conversations add constraint conversations_kind_check check (kind in ('channel', 'group', 'dm'));
-- Drop the old channel-name rule from the chat migration (found by its definition, not its generated name).
do $$
declare r record;
begin
  for r in select conname from pg_constraint
           where conrelid = 'public.conversations'::regclass and contype = 'c'
             and pg_get_constraintdef(oid) like '%name ~%'
  loop
    execute format('alter table public.conversations drop constraint %I', r.conname);
  end loop;
end $$;
alter table public.conversations add constraint conversations_name_rule check (
  kind = 'dm'
  or (kind = 'channel' and name ~ '^[a-z0-9][a-z0-9_-]{0,79}$')
  or (kind = 'group' and char_length(btrim(name)) between 1 and 40)
);

alter table public.conversations
  add column allow_calls        boolean not null default true,
  add column allow_screen_share boolean not null default true,
  add column allow_files        boolean not null default true,
  -- Who can post: everyone, or admins only (announcement style).
  add column posting            text not null default 'everyone' check (posting in ('everyone', 'admins'));

alter table public.conversation_members
  add column muted boolean not null default false;

-- ---------- Helpers ----------

-- Can the current user manage this conversation? Group/channel admins can;
-- workspace admins can manage any channel or group (never DMs).
create function public.is_conv_admin(conv uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.conversations c
    where c.id = conv and c.kind <> 'dm' and (
      exists (select 1 from public.conversation_members m
              where m.conversation_id = c.id and m.user_id = (select auth.uid()) and m.role = 'admin')
      or public.is_workspace_admin()
    )
  );
$$;

-- Number of admins left in a conversation.
create function public.admin_count(conv uuid) returns integer
language sql stable security definer set search_path = '' as $$
  select count(*)::int from public.conversation_members where conversation_id = conv and role = 'admin';
$$;

-- ---------- Creating ----------

-- Create a group. You become its admin; member_ids are added as members.
create function public.create_group(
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
  insert into public.conversations (kind, name, topic, is_private, created_by, allow_calls, allow_screen_share, allow_files)
  values ('group', btrim(group_name), nullif(btrim(description), ''), is_private, me, allow_calls, allow_screen_share, allow_files)
  returning id into cid;
  insert into public.conversation_members (conversation_id, user_id, role) values (cid, me, 'admin');
  insert into public.conversation_members (conversation_id, user_id)
  select cid, p.id from public.profiles p where p.id = any (member_ids) and p.id <> me
  on conflict do nothing;
  return cid;
end $$;

-- Create a channel (workspace admins only). Names are lower-case, like "product-launch".
create function public.create_channel(channel_name text, is_private boolean, description text default null) returns uuid
language plpgsql security definer set search_path = '' as $$
declare cid uuid;
begin
  if not public.is_workspace_admin() then raise exception 'Only workspace admins can create channels'; end if;
  insert into public.conversations (kind, name, topic, is_private, created_by)
  values ('channel', lower(btrim(channel_name)), nullif(btrim(description), ''), is_private, auth.uid())
  returning id into cid;
  insert into public.conversation_members (conversation_id, user_id, role) values (cid, auth.uid(), 'admin');
  -- Public channels: everyone joins.
  if not is_private then
    insert into public.conversation_members (conversation_id, user_id)
    select cid, id from public.profiles on conflict do nothing;
  end if;
  return cid;
end $$;

-- ---------- Joining and leaving ----------

-- Join a public channel or group.
create function public.join_conversation(conv uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.conversations where id = conv and kind <> 'dm' and not is_private) then
    raise exception 'You can only join public channels and groups';
  end if;
  insert into public.conversation_members (conversation_id, user_id) values (conv, auth.uid())
  on conflict do nothing;
end $$;

-- Leave a channel or group. The last admin leaving hands admin to the longest-standing
-- member; a group nobody is left in is deleted. #general can't be left.
create function public.leave_conversation(conv uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  c  public.conversations;
  heir uuid;
begin
  select * into c from public.conversations where id = conv;
  if c.id is null or c.kind = 'dm' then raise exception 'You can’t leave this conversation'; end if;
  if c.kind = 'channel' and c.name = 'general' then raise exception 'Everyone stays in #general'; end if;
  delete from public.conversation_members where conversation_id = conv and user_id = me;
  if not found then return; end if;
  if public.admin_count(conv) = 0 then
    select user_id into heir from public.conversation_members where conversation_id = conv order by joined_at limit 1;
    if heir is not null then
      update public.conversation_members set role = 'admin' where conversation_id = conv and user_id = heir;
    elsif c.kind = 'group' then
      delete from public.conversations where id = conv;
    end if;
  end if;
end $$;

-- ---------- Managing members (admins) ----------

create function public.add_members(conv uuid, user_ids uuid[]) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_conv_admin(conv) then raise exception 'Only admins can add people'; end if;
  insert into public.conversation_members (conversation_id, user_id)
  select conv, p.id from public.profiles p where p.id = any (user_ids)
  on conflict do nothing;
end $$;

create function public.remove_member(conv uuid, member uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_conv_admin(conv) then raise exception 'Only admins can remove people'; end if;
  if member = auth.uid() then raise exception 'Use Leave to remove yourself'; end if;
  if exists (select 1 from public.conversations where id = conv and kind = 'channel' and name = 'general') then
    raise exception 'Everyone stays in #general';
  end if;
  delete from public.conversation_members where conversation_id = conv and user_id = member;
end $$;

create function public.set_member_role(conv uuid, member uuid, new_role text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_conv_admin(conv) then raise exception 'Only admins can change roles'; end if;
  if new_role not in ('member', 'admin') then raise exception 'Unknown role'; end if;
  if new_role = 'member' and public.admin_count(conv) <= 1
     and exists (select 1 from public.conversation_members where conversation_id = conv and user_id = member and role = 'admin') then
    raise exception 'A group needs at least one admin';
  end if;
  update public.conversation_members set role = new_role where conversation_id = conv and user_id = member;
  if not found then raise exception 'That person isn’t a member'; end if;
end $$;

-- Rename, describe and set permissions (admins). Pass null to leave a field unchanged.
create function public.update_conversation(
  conv uuid,
  new_name text default null,
  new_topic text default null,
  new_is_private boolean default null,
  new_allow_calls boolean default null,
  new_allow_screen_share boolean default null,
  new_allow_files boolean default null,
  new_posting text default null
) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_conv_admin(conv) then raise exception 'Only admins can change settings'; end if;
  update public.conversations set
    name = case when new_name is null then name when kind = 'channel' then lower(btrim(new_name)) else btrim(new_name) end,
    topic = case when new_topic is null then topic else nullif(btrim(new_topic), '') end,
    -- #general always stays public
    is_private = case when name = 'general' and kind = 'channel' then false else coalesce(new_is_private, is_private) end,
    allow_calls = coalesce(new_allow_calls, allow_calls),
    allow_screen_share = coalesce(new_allow_screen_share, allow_screen_share),
    allow_files = coalesce(new_allow_files, allow_files),
    posting = coalesce(new_posting, posting)
  where id = conv and kind <> 'dm';
end $$;

-- Mute or unmute notifications for yourself.
create function public.set_muted(conv uuid, is_muted boolean) returns void
language sql security definer set search_path = '' as $$
  update public.conversation_members set muted = is_muted where conversation_id = conv and user_id = auth.uid();
$$;

-- ---------- Row level security changes ----------

-- Anyone signed in can see who is in public channels and groups (for browsing),
-- and members see their own conversations' member lists.
drop policy "see members of my conversations" on public.conversation_members;
create policy "see members of my or public conversations" on public.conversation_members
  for select to authenticated
  using (
    public.is_member(conversation_id)
    or exists (select 1 from public.conversations c where c.id = conversation_id and c.kind <> 'dm' and not c.is_private)
  );

-- Posting respects "admins only" conversations.
drop policy "members post messages" on public.messages;
create policy "members post messages" on public.messages
  for insert to authenticated
  with check (
    author_id = (select auth.uid())
    and public.is_member(conversation_id)
    and (
      parent_id is not null -- anyone may reply in threads
      or exists (select 1 from public.conversations c where c.id = conversation_id and c.posting = 'everyone')
      or public.is_conv_admin(conversation_id)
    )
  );

-- ---------- Privileges ----------
revoke execute on function
  public.is_conv_admin(uuid), public.admin_count(uuid),
  public.create_group(text, boolean, uuid[], text, boolean, boolean, boolean),
  public.create_channel(text, boolean, text),
  public.join_conversation(uuid), public.leave_conversation(uuid),
  public.add_members(uuid, uuid[]), public.remove_member(uuid, uuid),
  public.set_member_role(uuid, uuid, text),
  public.update_conversation(uuid, text, text, boolean, boolean, boolean, boolean, text),
  public.set_muted(uuid, boolean)
from public, anon;
grant execute on function
  public.is_conv_admin(uuid), public.admin_count(uuid),
  public.create_group(text, boolean, uuid[], text, boolean, boolean, boolean),
  public.create_channel(text, boolean, text),
  public.join_conversation(uuid), public.leave_conversation(uuid),
  public.add_members(uuid, uuid[]), public.remove_member(uuid, uuid),
  public.set_member_role(uuid, uuid, text),
  public.update_conversation(uuid, text, text, boolean, boolean, boolean, boolean, text),
  public.set_muted(uuid, boolean)
to authenticated;

-- Live updates: removals (so people drop a group they left or were removed from)
-- and renames / setting changes.
alter table public.conversation_members replica identity full;
