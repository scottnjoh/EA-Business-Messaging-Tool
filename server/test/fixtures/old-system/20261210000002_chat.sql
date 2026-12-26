-- Module 2: chat. Conversations (channels and 1:1 DMs), members with read receipts,
-- messages with threads, soft delete and full-text search, and emoji reactions.
-- Every table is protected by row level security: you can only read or write
-- conversations you are a member of.

create table public.conversations (
  id                uuid primary key default gen_random_uuid(),
  kind              text not null check (kind in ('channel', 'dm')),
  name              text not null default '' check (char_length(name) <= 80),
  topic             text check (char_length(topic) <= 500),
  is_private        boolean not null default false,
  -- For DMs: "<smaller uuid>:<larger uuid>", so each pair has exactly one DM.
  dm_key            text unique,
  pinned_message_id uuid,
  created_by        uuid references public.profiles (id) on delete set null default auth.uid(),
  created_at        timestamptz not null default now(),
  check ((kind = 'dm') = (dm_key is not null)),
  check (kind = 'dm' or name ~ '^[a-z0-9][a-z0-9_-]{0,79}$')
);
create unique index conversations_channel_name on public.conversations (name) where kind = 'channel';

create table public.conversation_members (
  conversation_id uuid not null references public.conversations (id) on delete cascade,
  user_id         uuid not null references public.profiles (id) on delete cascade,
  role            text not null default 'member' check (role in ('member', 'admin')),
  last_read_at    timestamptz not null default now(),
  joined_at       timestamptz not null default now(),
  primary key (conversation_id, user_id)
);
create index conversation_members_user on public.conversation_members (user_id);

create table public.messages (
  id              uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations (id) on delete cascade,
  author_id       uuid not null references public.profiles (id) on delete cascade default auth.uid(),
  parent_id       uuid references public.messages (id) on delete cascade,
  body            text not null,
  created_at      timestamptz not null default now(),
  edited_at       timestamptz,
  deleted_at      timestamptz,
  search          tsvector generated always as (to_tsvector('simple', body)) stored,
  check (deleted_at is not null or char_length(btrim(body)) between 1 and 4000)
);
create index messages_conversation_time on public.messages (conversation_id, created_at);
create index messages_parent on public.messages (parent_id) where parent_id is not null;
create index messages_search on public.messages using gin (search);

alter table public.conversations
  add constraint conversations_pinned_fk foreign key (pinned_message_id) references public.messages (id) on delete set null;

create table public.reactions (
  message_id uuid not null references public.messages (id) on delete cascade,
  user_id    uuid not null references public.profiles (id) on delete cascade default auth.uid(),
  emoji      text not null check (char_length(emoji) between 1 and 16),
  created_at timestamptz not null default now(),
  primary key (message_id, user_id, emoji)
);

-- ---------- Helpers ----------

-- Is the current user a member of the conversation? (security definer avoids RLS recursion)
create function public.is_member(conv uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.conversation_members
    where conversation_id = conv and user_id = (select auth.uid())
  );
$$;

-- Thread replies must be in the same conversation as their parent, and only one level deep.
create function public.check_message_parent() returns trigger
language plpgsql as $$
declare p public.messages;
begin
  if new.parent_id is not null then
    select * into p from public.messages where id = new.parent_id;
    if p.id is null or p.conversation_id <> new.conversation_id then
      raise exception 'Reply must be in the same conversation as its thread';
    end if;
    if p.parent_id is not null then
      raise exception 'Replies to replies are not allowed; reply in the thread';
    end if;
  end if;
  return new;
end $$;
create trigger messages_parent_check before insert on public.messages
  for each row execute function public.check_message_parent();

-- Edits stamp edited_at; deletes wipe the text and reactions. Nobody can move a message.
-- security definer so a delete can also clear other people's reactions on that message.
create function public.on_message_update() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.conversation_id <> old.conversation_id or new.author_id <> old.author_id
     or new.parent_id is distinct from old.parent_id or new.created_at <> old.created_at then
    raise exception 'Only the text of a message can change';
  end if;
  if old.deleted_at is not null then
    raise exception 'Deleted messages cannot be changed';
  end if;
  if new.deleted_at is not null then
    new.body := '';
    delete from public.reactions where message_id = new.id;
  elsif new.body <> old.body then
    new.edited_at := now();
  end if;
  return new;
end $$;
create trigger messages_update before update on public.messages
  for each row execute function public.on_message_update();

-- Open (or create) the 1:1 DM with another member. Returns the conversation id.
create function public.open_dm(other uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  me  uuid := auth.uid();
  key text;
  cid uuid;
begin
  if me is null then raise exception 'Not signed in'; end if;
  if not exists (select 1 from public.profiles where id = other) then
    raise exception 'No such person';
  end if;
  key := least(me::text, other::text) || ':' || greatest(me::text, other::text);
  select id into cid from public.conversations where dm_key = key;
  if cid is null then
    insert into public.conversations (kind, is_private, dm_key, created_by)
    values ('dm', true, key, me) returning id into cid;
    insert into public.conversation_members (conversation_id, user_id)
    select cid, u from (select me as u union select other) s;
  end if;
  return cid;
end $$;

-- Mark a conversation read up to now (read receipts).
create function public.mark_read(conv uuid) returns timestamptz
language sql security invoker set search_path = '' as $$
  update public.conversation_members set last_read_at = now()
  where conversation_id = conv and user_id = (select auth.uid())
  returning last_read_at;
$$;

-- Full-text search across conversations you belong to (RLS applies: security invoker).
create function public.search_messages(q text) returns setof public.messages
language sql stable security invoker set search_path = '' as $$
  select m.* from public.messages m
  where m.deleted_at is null
    and m.search @@ websearch_to_tsquery('simple', q)
  order by m.created_at desc
  limit 50;
$$;

-- ---------- Row level security ----------

alter table public.conversations enable row level security;
alter table public.conversation_members enable row level security;
alter table public.messages enable row level security;
alter table public.reactions enable row level security;

-- Conversations: members see theirs; everyone sees public channels (to browse and join, module 3).
create policy "see own or public conversations" on public.conversations
  for select to authenticated
  using (public.is_member(id) or (kind = 'channel' and not is_private));

-- Members: you see the member lists of conversations you're in.
create policy "see members of my conversations" on public.conversation_members
  for select to authenticated using (public.is_member(conversation_id));

-- You may update only your own membership row, and only last_read_at.
create policy "update own read marker" on public.conversation_members
  for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- Messages: members read; members post as themselves; authors edit/delete their own.
create policy "members read messages" on public.messages
  for select to authenticated using (public.is_member(conversation_id));
create policy "members post messages" on public.messages
  for insert to authenticated
  with check (author_id = (select auth.uid()) and public.is_member(conversation_id));
create policy "authors change own messages" on public.messages
  for update to authenticated
  using (author_id = (select auth.uid()) and public.is_member(conversation_id))
  with check (author_id = (select auth.uid()));

-- Reactions: members read; you add or remove your own.
create policy "members read reactions" on public.reactions
  for select to authenticated
  using (exists (select 1 from public.messages m where m.id = message_id and public.is_member(m.conversation_id)));
create policy "react as yourself" on public.reactions
  for insert to authenticated
  with check (user_id = (select auth.uid())
    and exists (select 1 from public.messages m where m.id = message_id and m.deleted_at is null and public.is_member(m.conversation_id)));
create policy "remove own reaction" on public.reactions
  for delete to authenticated using (user_id = (select auth.uid()));

-- ---------- Table privileges ----------
-- Granted explicitly (API access is not granted to new tables automatically).
-- RLS above still decides which rows each person can touch.
revoke all on public.conversations, public.conversation_members, public.messages, public.reactions from anon, authenticated;
grant select on public.conversations to authenticated;          -- created via open_dm() or by admins
grant select on public.conversation_members to authenticated;
grant update (last_read_at) on public.conversation_members to authenticated;
grant select, insert on public.messages to authenticated;
grant update (body, deleted_at) on public.messages to authenticated;
grant select, insert, delete on public.reactions to authenticated;
grant all on public.conversations, public.conversation_members, public.messages, public.reactions to service_role;

-- Functions: callable by signed-in members only; trigger functions not at all.
revoke execute on function public.is_member(uuid), public.open_dm(uuid), public.mark_read(uuid), public.search_messages(text) from public, anon;
grant execute on function public.is_member(uuid), public.open_dm(uuid), public.mark_read(uuid), public.search_messages(text) to authenticated;
revoke execute on function public.check_message_parent(), public.on_message_update() from public, anon, authenticated;

-- ---------- Live updates ----------
-- Realtime sends row changes only to people the RLS policies above allow to read them.
alter table public.reactions replica identity full; -- so deletes carry message_id
alter publication supabase_realtime add table public.messages, public.reactions, public.conversation_members, public.conversations;

-- ---------- Starter channels ----------
insert into public.conversations (kind, name, topic, created_by)
values ('channel', 'general', 'Company-wide announcements and chat.', null)
on conflict do nothing;

-- Everyone joins #general automatically when their profile is created.
create function public.join_general() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.conversation_members (conversation_id, user_id)
  select id, new.id from public.conversations where kind = 'channel' and name = 'general'
  on conflict do nothing;
  return new;
end $$;
create trigger profiles_join_general after insert on public.profiles
  for each row execute function public.join_general();
revoke execute on function public.join_general() from public, anon, authenticated;

-- Existing members join #general too.
insert into public.conversation_members (conversation_id, user_id)
select c.id, p.id from public.conversations c cross join public.profiles p
where c.kind = 'channel' and c.name = 'general'
on conflict do nothing;
