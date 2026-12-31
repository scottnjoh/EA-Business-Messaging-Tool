-- No limit on file storage for paying clients, once files are kept outside this server (docs/FILES.md).

-- When the file's bytes were copied to the bucket (null = only on this server's disk).
alter table public.files add column bucket_at timestamptz;
create index files_to_copy on public.files (created_at) where bucket_at is null and stored_size is not null and deleted_at is null;

-- Set by the server when it starts: is a bucket (Wasabi) connected? Only then is storage unlimited,
-- and only then does the website say so: this server's own disk would fill up.
alter table app.platform_settings add column files_elsewhere boolean not null default false;

-- How many GB of files it may keep (null = no limit). A trial costs nothing, so it keeps its limit.
create or replace function app.storage_limit(c public.companies) returns integer
language sql stable security definer set search_path = '' as $$
  select case when c.house then null
    when c.paid_until > now() then (select case when s.files_elsewhere then null else p.storage_gb end from public.plans p, app.platform_settings s where p.id = c.plan_id)
    else (select least(p.storage_gb, s.trial_gb) from public.plans p, app.platform_settings s where p.id = c.plan_id) end;
$$;

revoke execute on function app.storage_limit(public.companies) from public;
