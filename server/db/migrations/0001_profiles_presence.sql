-- Module 1: profiles and workspace roles.
-- Accounts, passwords (bcrypt) and sign-in sessions live in the app schema (0000_base.sql)
-- and are handled by the EA Meet server. Live presence (online/away) is kept in the
-- server's memory, so it needs no table; last_seen_at is kept for "last active" display later.

create table public.profiles (
  id           uuid primary key references app.users (id) on delete cascade,
  email        text not null,
  full_name    text not null check (char_length(btrim(full_name)) between 1 and 80),
  title        text check (char_length(title) <= 80),
  department   text check (char_length(department) <= 80),
  avatar_url   text check (char_length(avatar_url) <= 500),
  color        smallint not null default 0 check (color between 0 and 8),
  status_text  text check (char_length(status_text) <= 100),
  role         text not null default 'member' check (role in ('member', 'admin')),
  last_seen_at timestamptz,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

comment on table public.profiles is 'One row per workspace member. Created automatically when an account is created (invite).';

-- Keep updated_at fresh.
create function public.touch_updated_at() returns trigger
language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end $$;

create trigger profiles_touch before update on public.profiles
  for each row execute function public.touch_updated_at();

-- Create a profile whenever someone is invited / signs up.
create function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id, email, full_name, color)
  values (
    new.id,
    new.email,
    coalesce(nullif(btrim(new.full_name), ''), split_part(new.email, '@', 1)),
    (abs(hashtext(new.id::text)) % 9)::smallint
  );
  return new;
end $$;

create trigger on_auth_user_created after insert on app.users
  for each row execute function public.handle_new_user();

-- Keep the profile email in step if a user changes theirs.
create function public.handle_user_email_change() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.profiles set email = new.email where id = new.id;
  return new;
end $$;

create trigger on_auth_user_email_changed after update of email on app.users
  for each row when (old.email is distinct from new.email)
  execute function public.handle_user_email_change();

-- ---------- Row level security ----------
alter table public.profiles enable row level security;

-- Every signed-in member can see the directory.
create policy "members read profiles" on public.profiles
  for select to ea_user using (true);

-- You can update only your own row ...
create policy "update own profile" on public.profiles
  for update to ea_user
  using (id = (select app.uid()))
  with check (id = (select app.uid()));

-- Table privileges are granted explicitly (the project does not grant API access to new
-- tables automatically). Signed-in members may read the directory and update only these
-- columns of their own row, so nobody can make themselves admin or change their email.
revoke all on public.profiles from ea_user;
grant select on public.profiles to ea_user;
grant update (full_name, title, department, avatar_url, color, status_text, last_seen_at)
  on public.profiles to ea_user;

-- Helper for later modules: is the current user a workspace admin?
create function public.is_workspace_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profiles where id = (select app.uid()) and role = 'admin');
$$;
revoke execute on function public.is_workspace_admin() from public;
grant execute on function public.is_workspace_admin() to ea_user;
-- Trigger functions are not callable through the API.
revoke execute on function public.handle_new_user(), public.handle_user_email_change(), public.touch_updated_at() from public, ea_user;

-- ---------- Avatars ----------
-- Profile pictures are image files kept by the EA Meet server (2 MB, PNG/JPEG/WebP) and are
-- public to read, as avatars are shown to everyone in the workspace. The server only lets
-- you upload your own (server/src/files.mjs).
