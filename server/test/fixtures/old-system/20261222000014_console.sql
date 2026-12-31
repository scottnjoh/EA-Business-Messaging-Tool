-- Module 14: the platform console's release history.
--
-- Every time the owner moves code from Development to Staging, or Staging to Production, or rolls a
-- lane back, the "console" Edge Function writes a row here. Only the owner can read it, and only the
-- function (with the server key) can write it.

create table if not exists public.releases (
  id               uuid primary key default gen_random_uuid(),
  version          text not null,
  kind             text not null check (kind in ('promote', 'rollback')),
  from_lane        text not null check (from_lane in ('dev', 'staging', 'main')),
  to_lane          text not null check (to_lane in ('dev', 'staging', 'main')),
  before_sha       text,
  after_sha        text,
  commits          jsonb not null default '[]'::jsonb,
  db_changes       text[] not null default '{}',
  function_changes text[] not null default '{}',
  by_user          uuid references public.profiles (id) on delete set null,
  by_name          text,
  status           text not null default 'done' check (status in ('done', 'failed', 'rolled_back')),
  error            text,
  note             text,
  created_at       timestamptz not null default now()
);
create index if not exists releases_created on public.releases (created_at desc);

alter table public.releases enable row level security;

drop policy if exists releases_owner_read on public.releases;
create policy releases_owner_read on public.releases for select to authenticated using (public.is_owner());

revoke insert, update, delete on public.releases from anon, authenticated;
grant select on public.releases to authenticated;
