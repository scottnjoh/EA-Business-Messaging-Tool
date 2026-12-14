-- Module 8 fix: opening a direct message with someone failed with
-- "Cannot coerce the result to a single JSON object" when the DM already existed but
-- one of the two people had been taken out of it (for example removed from the workspace
-- and added back). open_dm() returned the old conversation, which the caller could no
-- longer see. Now it always puts both people back in.
create or replace function public.open_dm(ws uuid, other uuid) returns uuid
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
  end if;
  insert into public.conversation_members (conversation_id, user_id)
  select cid, u from (select me as u union select other) s
  on conflict do nothing;
  return cid;
end $$;

-- Admins tidy up: a message can be deleted by its author or by an admin of its
-- conversation or workspace; a shared file by whoever shared it or by those admins.
-- Deleted files can no longer be read (can_read_file checks deleted_at).
-- (In a direct message only the sender can delete: is_conv_admin is false for DMs.)
create or replace function public.can_moderate(conv uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.is_conv_admin(conv);
$$;

create or replace function public.delete_message(mid uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare m public.messages;
begin
  select * into m from public.messages where id = mid;
  if m.id is null or not public.is_member(m.conversation_id) then raise exception 'No such message'; end if;
  if m.deleted_at is not null then return; end if;
  if m.author_id <> auth.uid() and not public.can_moderate(m.conversation_id) then
    raise exception 'Only the sender or an admin can delete this message';
  end if;
  update public.messages set deleted_at = now() where id = mid;
end $$;

create or replace function public.delete_file(fid uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare f public.files;
begin
  select * into f from public.files where id = fid and deleted_at is null;
  if f.id is null or not public.is_member(f.conversation_id) then raise exception 'No such file'; end if;
  if f.uploader_id <> auth.uid() and not public.can_moderate(f.conversation_id) then
    raise exception 'Only the person who shared it or an admin can delete this file';
  end if;
  update public.files set deleted_at = now() where id = fid;
end $$;

revoke execute on function public.can_moderate(uuid), public.delete_message(uuid), public.delete_file(uuid) from public, anon;
grant execute on function public.can_moderate(uuid), public.delete_message(uuid), public.delete_file(uuid) to authenticated;
