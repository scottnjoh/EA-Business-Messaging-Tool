-- Files are kept on the EA Meet server's own disk, at <data folder>/files/<conversation>/<file id>.
--
-- Upload:   begin_upload() reserves a row -> the browser sends the bytes to the server, which
--           accepts them only for your own pending row and records how many bytes arrived
--           -> finish_upload() checks the size and marks it ready.
-- Download: a 5-minute signed link, which the server only gives to people who can see the file's row.

-- How many bytes the server stored for this file (set by the server, never by the app).
alter table public.files add column stored_size bigint;

-- Can the signed-in person upload this object? Only to their own pending upload's key.
create function public.can_upload_file(object_name text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.files f
    where f.storage_key = object_name and f.uploader_id = (select app.uid())
      and f.status = 'pending' and f.deleted_at is null and public.is_member(f.conversation_id)
  );
$$;

-- Can the signed-in person read this object? Same rule as seeing the file's row.
create function public.can_read_file(object_name text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.files f
    where f.storage_key = object_name and f.deleted_at is null and public.is_member(f.conversation_id)
      and (f.status = 'ready' and f.message_id is not null or f.uploader_id = (select app.uid()))
  );
$$;
-- Files can't be replaced, and deleting is done on the row.

-- After uploading: check the stored size matches, then mark the file ready.
create function public.finish_upload(fid uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  f public.files;
begin
  select * into f from public.files where id = fid and uploader_id = app.uid() and status = 'pending' and deleted_at is null;
  if f.id is null then raise exception 'Upload not found'; end if;
  if f.stored_size is null or f.stored_size <> f.size then raise exception 'The upload didn''t finish. Please try again.'; end if;
  update public.files set status = 'ready' where id = f.id;
end $$;

revoke execute on function public.can_upload_file(text), public.can_read_file(text), public.finish_upload(uuid) from public;
grant execute on function public.can_upload_file(text), public.can_read_file(text), public.finish_upload(uuid) to ea_user;
