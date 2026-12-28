-- More than one administrator of EA Meet itself (profiles.role = 'admin'): colleagues in the
-- house company who may open the console. As soon as there are two, each one needs two-step
-- sign-in. A single owner without it still gets in, so that nobody is ever locked out.

-- Who gave or took access, and when.
create table app.administrator_changes (
  id      bigint generated always as identity primary key,
  at      timestamptz not null default now(),
  what    text not null check (what in ('added', 'removed', 'left')),
  name    text not null,
  email   text not null,
  by_name text                            -- null when leaving the house company ended it
);
revoke all on app.administrator_changes from public, ea_user;

-- 'yes', 'no', or 'two-step': an administrator who has to turn two-step sign-in on first.
create function app.administrator_state(who uuid) returns text
language sql stable security definer set search_path = '' as $$
  select case
    when not exists (select 1 from public.profiles where id = who and role = 'admin') then 'no'
    when exists (select 1 from app.two_step where user_id = who)
      or not exists (select 1 from public.profiles where role = 'admin' and id <> who) then 'yes'
    else 'two-step' end;
$$;
revoke all on function app.administrator_state(uuid) from public;

create or replace function public.is_owner() returns boolean
language sql stable security definer set search_path = '' as $$
  select app.administrator_state((select app.uid())) = 'yes';
$$;

create or replace function app.must_be_owner() returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if app.administrator_state(app.uid()) = 'two-step' then raise exception 'Administrators need two-step sign-in. Turn it on in Settings, under Privacy and security.'; end if;
  if not public.is_owner() then raise exception 'Only the platform owner can do that'; end if;
end $$;

-- Gives access to a colleague. Answers 'ok' or why not (server/src/administrators.mjs has the words).
create function app.add_administrator(by_user uuid, who uuid) returns text
language plpgsql security definer set search_path = '' as $$
begin
  perform 1 from app.platform_settings for update; -- one change at a time
  if app.administrator_state(by_user) <> 'yes' then return 'not_you'; end if;
  if not exists (select 1 from app.two_step where user_id = by_user) then return 'own_two_step'; end if;
  if not app.in_company(app.house_company(), who) then return 'not_colleague'; end if;
  if exists (select 1 from public.profiles where id = who and role = 'admin') then return 'already'; end if;
  if not exists (select 1 from app.users where id = who and (password_set or last_sign_in_at is not null)) then return 'not_joined'; end if;
  update public.profiles set role = 'admin' where id = who;
  insert into app.administrator_changes (what, name, email, by_name)
  select 'added', p.full_name, p.email, b.full_name from public.profiles p, public.profiles b where p.id = who and b.id = by_user;
  return 'ok';
end $$;

create function app.remove_administrator(by_user uuid, who uuid) returns text
language plpgsql security definer set search_path = '' as $$
begin
  perform 1 from app.platform_settings for update;
  if app.administrator_state(by_user) <> 'yes' then return 'not_you'; end if;
  if by_user = who then return 'yourself'; end if; -- so one always stays
  update public.profiles set role = 'member' where id = who and role = 'admin';
  if not found then return 'gone'; end if;
  insert into app.administrator_changes (what, name, email, by_name)
  select 'removed', p.full_name, p.email, b.full_name from public.profiles p, public.profiles b where p.id = who and b.id = by_user;
  return 'ok';
end $$;
revoke all on function app.add_administrator(uuid, uuid), app.remove_administrator(uuid, uuid) from public;

-- Whoever leaves the house company is no administrator any more (the last one stays).
create function app.on_house_member_left() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.profiles where id = old.user_id and role = 'admin') then return null; end if;
  perform 1 from app.platform_settings for update;
  if app.in_company(app.house_company(), old.user_id)
     or not exists (select 1 from public.profiles where role = 'admin' and id <> old.user_id) then return null; end if;
  update public.profiles set role = 'member' where id = old.user_id;
  insert into app.administrator_changes (what, name, email) select 'left', full_name, email from public.profiles where id = old.user_id;
  return null;
end $$;
revoke all on function app.on_house_member_left() from public;
create trigger workspace_member_left after delete on public.workspace_members
  for each row execute function app.on_house_member_left();
