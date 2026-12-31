-- Module 4: files.
--
-- How an upload works (the file bytes never pass through the database):
--   1. begin_upload(): checks you're a member, files are allowed there, the size and the
--      file type. Adds a "pending" row and returns its id.
--   2. The "files" Edge Function gives a short-lived upload link to Cloudflare R2.
--   3. The browser uploads straight to R2.
--   4. The Edge Function checks the stored size and marks the file "ready".
--   5. send_message() posts the message and attaches your ready files to it.
-- Downloads also go through the Edge Function, which reads the row as you (so these
-- row level security rules decide who can download) and returns a 5-minute link.

-- ---------- Messages may now be files only (no text) ----------

alter table public.messages add column file_count smallint not null default 0;

do $$
declare c text;
begin
  select conname into c from pg_constraint
  where conrelid = 'public.messages'::regclass and contype = 'c' and pg_get_constraintdef(oid) like '%char_length(btrim(body))%';
  if c is not null then execute format('alter table public.messages drop constraint %I', c); end if;
end $$;
alter table public.messages add constraint messages_body_rule check (
  deleted_at is not null
  or char_length(btrim(body)) between 1 and 4000
  or (file_count > 0 and char_length(body) <= 4000)
);
-- file_count is set only by send_message(), never by people directly.
revoke insert on public.messages from authenticated;
grant insert (conversation_id, parent_id, body) on public.messages to authenticated;

-- ---------- Files ----------

create table public.files (
  id              uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations (id) on delete cascade,
  message_id      uuid references public.messages (id) on delete cascade,
  uploader_id     uuid not null references public.profiles (id) on delete cascade,
  name            text not null check (char_length(name) between 1 and 200),
  mime            text not null check (char_length(mime) between 1 and 200),
  size            bigint not null check (size between 1 and 26214400), -- 25 MB
  storage_key     text not null unique,
  status          text not null default 'pending' check (status in ('pending', 'ready')),
  created_at      timestamptz not null default now(),
  deleted_at      timestamptz
);
create index files_conversation on public.files (conversation_id, created_at desc);
create index files_message on public.files (message_id) where message_id is not null;

alter table public.files enable row level security;

-- Members see files shared in their conversations; you also see your own uploads in progress.
create policy "members see shared files" on public.files
  for select to authenticated
  using (
    deleted_at is null
    and public.is_member(conversation_id)
    and (status = 'ready' and message_id is not null or uploader_id = (select auth.uid()))
  );

-- Blocked file types: programs, scripts and installers (checked on the name's last extension).
create function public.file_type_allowed(file_name text) returns boolean
language sql immutable set search_path = '' as $$
  select lower(coalesce(substring(file_name from '\.([A-Za-z0-9]+)$'), '')) not in (
    'exe','msi','msix','msp','com','scr','pif','bat','cmd','ps1','psm1','vbs','vbe','js','jse','mjs',
    'wsf','wsh','hta','cpl','jar','dll','sys','lnk','reg','app','dmg','pkg','apk','sh','deb','rpm',
    'html','htm','xhtml','svg','iso','img'
  );
$$;

-- Step 1: reserve a file row. Returns the new file's id.
create function public.begin_upload(conv uuid, file_name text, file_mime text, file_size bigint) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  me  uuid := auth.uid();
  fid uuid := gen_random_uuid();
  clean text := btrim(regexp_replace(file_name, '[\/\\:*?"<>|[:cntrl:]]', '_', 'g'));
begin
  if me is null then raise exception 'Not signed in'; end if;
  if not public.is_member(conv) then raise exception 'Not a member'; end if;
  if not (select allow_files from public.conversations where id = conv) then
    raise exception 'File sharing is turned off here';
  end if;
  if file_size < 1 or file_size > 26214400 then raise exception 'Files can be up to 25 MB'; end if;
  if clean = '' or not public.file_type_allowed(clean) then
    raise exception 'That file type isn''t allowed';
  end if;
  -- Don't let one person pile up unsent uploads.
  if (select count(*) from public.files where uploader_id = me and status = 'pending' and created_at > now() - interval '1 hour') >= 50 then
    raise exception 'Too many uploads at once. Try again soon.';
  end if;
  insert into public.files (id, conversation_id, uploader_id, name, mime, size, storage_key)
  values (fid, conv, me, left(clean, 200), left(coalesce(nullif(file_mime, ''), 'application/octet-stream'), 200), file_size,
          conv::text || '/' || fid::text);
  return fid;
end $$;

-- Step 5: post a message with text and/or ready files of yours. Returns the message id.
create function public.send_message(conv uuid, body text default '', parent uuid default null, file_ids uuid[] default '{}')
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  me  uuid := auth.uid();
  mid uuid;
  n   int := coalesce(array_length(file_ids, 1), 0);
  c   public.conversations;
begin
  if me is null then raise exception 'Not signed in'; end if;
  if not public.is_member(conv) then raise exception 'Not a member'; end if;
  select * into c from public.conversations where id = conv;
  if parent is null and c.posting = 'admins' and not public.is_conv_admin(conv) then
    raise exception 'Only admins can post here';
  end if;
  if n > 10 then raise exception 'Up to 10 files per message'; end if;
  if n > 0 and not c.allow_files then raise exception 'File sharing is turned off here'; end if;
  if n > 0 and (select count(*) from public.files
                where id = any(file_ids) and conversation_id = conv and uploader_id = me
                  and status = 'ready' and message_id is null and deleted_at is null) <> n then
    raise exception 'Some files are not ready';
  end if;
  insert into public.messages (conversation_id, author_id, parent_id, body, file_count)
  values (conv, me, parent, btrim(coalesce(body, '')), n)
  returning id into mid;
  if n > 0 then
    update public.files set message_id = mid where id = any(file_ids);
  end if;
  return mid;
end $$;

-- Deleting a message deletes its files too (the storage objects are removed by the clean-up job).
create function public.on_message_delete_files() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.deleted_at is not null and old.deleted_at is null then
    update public.files set deleted_at = now() where message_id = new.id;
  end if;
  return new;
end $$;
create trigger messages_delete_files after update of deleted_at on public.messages
  for each row execute function public.on_message_delete_files();

-- Workspace storage used, for the storage bar (only counts files you can see).
create function public.storage_used() returns bigint
language sql stable security definer set search_path = '' as $$
  select coalesce(sum(size), 0)::bigint from public.files where deleted_at is null and status = 'ready';
$$;

-- ---------- Access ----------

revoke all on public.files from anon, authenticated;
grant select on public.files to authenticated;
grant all on public.files to service_role;

revoke execute on function public.on_message_delete_files() from public, anon, authenticated;
revoke execute on function public.begin_upload(uuid, text, text, bigint), public.send_message(uuid, text, uuid, uuid[]),
  public.storage_used(), public.file_type_allowed(text) from public, anon;
grant execute on function public.begin_upload(uuid, text, text, bigint), public.send_message(uuid, text, uuid, uuid[]),
  public.storage_used(), public.file_type_allowed(text) to authenticated;

alter publication supabase_realtime add table public.files;
