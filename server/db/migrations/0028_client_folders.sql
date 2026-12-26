-- Files at Wasabi under names a person can read: a bucket named after each client, and inside it
-- <kind>/<month>/<day>/<time> (docs/FILES.md).

-- Each client's bucket. Its name is chosen once: a bucket can't be renamed when the client is.
create table app.client_buckets (
  company_id uuid primary key references public.companies (id) on delete cascade,
  name       text not null unique,
  profile    text                    -- fingerprint of the profile last written there, to write it only when it changed
);

-- Where each file is. No key: it is still under its first name (<name>-<company number>, files/<chat>/<file>).
create table app.file_places (
  file_id uuid primary key references public.files (id) on delete cascade,
  bucket  text,
  key     text,
  check ((bucket is null) = (key is null))
);

-- Files copied before today: the server moves them to their new name within a minute of starting.
insert into app.file_places (file_id) select id from public.files where bucket_at is not null;
update public.files set bucket_at = null where bucket_at is not null and deleted_at is null;
