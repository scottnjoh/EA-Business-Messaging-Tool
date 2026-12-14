-- Files are stored in Supabase Storage (the private "files" bucket) instead of Cloudflare R2.
-- No Edge Function is needed: these storage rules use the same checks as the files table.
--
-- Upload:   begin_upload() reserves a row -> the browser uploads to files/<conversation>/<file id>
--           (allowed only for your own pending row) -> finish_upload() checks the size, marks it ready.
-- Download: a 5-minute signed link, which Storage only gives to people who can see the file's row.

-- The bucket: private, 25 MB per file. (Created in the dashboard already; this makes sure.)
insert into storage.buckets (id, name, public, file_size_limit)
values ('files', 'files', false, 26214400)
on conflict (id) do update set public = false, file_size_limit = 26214400;

-- Can the signed-in person upload this object? Only to their own pending upload's key.
create function public.can_upload_file(object_name text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.files f
    where f.storage_key = object_name and f.uploader_id = (select auth.uid())
      and f.status = 'pending' and f.deleted_at is null and public.is_member(f.conversation_id)
  );
$$;

-- Can the signed-in person read this object? Same rule as seeing the file's row.
create function public.can_read_file(object_name text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.files f
    where f.storage_key = object_name and f.deleted_at is null and public.is_member(f.conversation_id)
      and (f.status = 'ready' and f.message_id is not null or f.uploader_id = (select auth.uid()))
  );
$$;

create policy "upload own pending file" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'files' and public.can_upload_file(name));

create policy "members read shared files" on storage.objects
  for select to authenticated
  using (bucket_id = 'files' and public.can_read_file(name));
-- No update or delete rules: files can't be replaced, and deleting is done on the row.

-- After uploading: check the stored size matches, then mark the file ready.
create function public.finish_upload(fid uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  f public.files;
  stored bigint;
begin
  select * into f from public.files where id = fid and uploader_id = auth.uid() and status = 'pending' and deleted_at is null;
  if f.id is null then raise exception 'Upload not found'; end if;
  select (o.metadata ->> 'size')::bigint into stored from storage.objects o where o.bucket_id = 'files' and o.name = f.storage_key;
  if stored is null then raise exception 'The upload didn''t finish. Please try again.'; end if;
  if stored <> f.size then raise exception 'The upload didn''t finish. Please try again.'; end if;
  update public.files set status = 'ready' where id = f.id;
end $$;

revoke execute on function public.can_upload_file(text), public.can_read_file(text), public.finish_upload(uuid) from public, anon;
grant execute on function public.can_upload_file(text), public.can_read_file(text), public.finish_upload(uuid) to authenticated;
